"""Generate every output file from network.py.

    python3 build.py            -> ../out/{wiring.csv, network.json, m50-can.dbc, harness-*.yml}
Then render the harness diagrams with WireViz:
    wireviz ../out/harness-*.yml
"""
import csv
import json
import os
import re

from network import CAN_BUSES, CAN_MESSAGES, CAN_NODES, COMPONENTS, WIRES

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "out")
os.makedirs(OUT, exist_ok=True)

TYPES = {  # type: (label, WireViz colour code, viewer colour)
    "power": ("Battery power", "RD", "#d7263d"),
    "switched": ("Switched power", "OG", "#f08a24"),
    "ground": ("Ground", "BK", "#6b7280"),
    "signal": ("Signal", "BU", "#2f6fdb"),
    "sensor": ("Sensor", "GN", "#1f9d55"),
    "can": ("CAN bus", "VT", "#8b5cf6"),
    "harness": ("Stock engine harness", "GY", "#9aa1ab"),
}


def check():
    ids = set()
    for w in WIRES:
        wid, a, _, b, _, t, *_ = w
        assert len(w) == 10, wid
        assert wid not in ids, f"duplicate wire {wid}"
        ids.add(wid)
        assert a in COMPONENTS and b in COMPONENTS, f"{wid}: unknown component"
        assert t in TYPES, f"{wid}: unknown type {t}"
    for mid, name, sender, length, *_rest, sigs in CAN_MESSAGES:
        used = set()
        for s in sigs:
            bits = set(range(s[1], s[1] + s[2]))
            assert not bits & used, f"{name}.{s[0]} overlaps"
            assert max(bits) < length * 8, f"{name}.{s[0]} past end of message"
            used |= bits


def write_csv():
    with open(os.path.join(OUT, "wiring.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Wire", "From", "From pin", "To", "To pin", "Type", "Gauge", "Fuse", "Circuit", "Notes", "Done"])
        for wid, a, ap, b, bp, t, g, fuse, circ, note in WIRES:
            w.writerow([wid, COMPONENTS[a][0], ap, COMPONENTS[b][0], bp, TYPES[t][0], g, fuse, circ, note, ""])


def num(x):
    return f"{x:g}"


def write_dbc():
    nodes = list(CAN_NODES.values())
    lines = ['VERSION ""', "", "", "NS_ :", "", "BS_:", "", "BU_: " + " ".join(nodes), "", ""]
    for mid, name, sender, length, period, desc, sigs in CAN_MESSAGES:
        rx = ",".join(n for n in nodes if n != sender) or "Vector__XXX"
        lines.append(f"BO_ {mid} {name}: {length} {sender}")
        for s in sigs:
            sname, start, ln, signed, fac, off, mn, mx, unit, _ = s
            lines.append(f' SG_ {sname} : {start}|{ln}@1{"-" if signed else "+"} ({num(fac)},{num(off)}) '
                         f'[{num(mn)}|{num(mx)}] "{unit}" {rx}')
        lines.append("")
    lines.append("")
    for mid, name, sender, length, period, desc, sigs in CAN_MESSAGES:
        lines.append(f'CM_ BO_ {mid} "{desc}";')
        for s in sigs:
            lines.append(f'CM_ SG_ {mid} {s[0]} "{s[9]}";')
    lines += ['BA_DEF_ BO_ "GenMsgCycleTime" INT 0 10000;', 'BA_DEF_DEF_ "GenMsgCycleTime" 0;']
    for mid, name, sender, length, period, *_ in CAN_MESSAGES:
        lines.append(f'BA_ "GenMsgCycleTime" BO_ {mid} {period};')
    with open(os.path.join(OUT, "m50-can.dbc"), "w") as f:
        f.write("\n".join(lines) + "\n")


def write_json():
    data = {
        "types": {k: {"label": v[0], "color": v[2]} for k, v in TYPES.items()},
        "components": [{"id": k, "label": v[0], "group": v[1], "col": v[2], "row": v[3], "h": v[4], "desc": v[5]}
                       for k, v in COMPONENTS.items()],
        "wires": [dict(zip(["id", "from", "fromPin", "to", "toPin", "type", "gauge", "fuse", "circuit", "note"], w))
                  for w in WIRES],
        "buses": [{"id": b[0], "label": b[1], "rate": b[2], "nodes": b[3]} for b in CAN_BUSES],
        "nodes": CAN_NODES,
        "messages": [{"id": m[0], "name": m[1], "sender": m[2], "len": m[3], "period": m[4], "desc": m[5],
                      "signals": [dict(zip(["name", "start", "len", "signed", "factor", "offset", "min", "max",
                                            "unit", "desc"], s)) for s in m[6]]}
                     for m in CAN_MESSAGES],
    }
    with open(os.path.join(OUT, "network.json"), "w") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)


SECTIONS = {
    "harness-power-relays": ("Power, relay boxes and fuse blocks",
                             lambda w: w[0][0] in "PA" or w[0] in {"G01", "G02", "G03", "G04", "G10", "G11", "G12", "G13"}
                             or (w[0][0] == "B" and int(w[0][1:]) <= 16) or w[0] in {"T01", "T02", "T03", "T04"}),
    "harness-controller": ("ESP32 power box, buttons, sensors and cluster",
                           lambda w: w[0][0] == "S" or (w[0][0] == "B" and int(w[0][1:]) >= 17)
                           or w[0] in {"T05", "T06", "T07", "T08", "G05", "G06", "G07", "G09", "G14"}),
    "harness-wheels-can": ("Wheel speed and CAN", lambda w: w[0][0] in "WC" or w[0] in {"G15", "G16"}),
}


def gauge_fields(g):
    m = re.match(r"^(\d+(?:\.\d+)?) (AWG|mm2)(.*)$", g)
    if not m:
        return {}, g
    return {"gauge": f"{m.group(1)} {m.group(2)}"}, m.group(3).strip()


def write_wireviz():
    for fname, (title, pick) in SECTIONS.items():
        wires = [w for w in WIRES if pick(w)]
        pins = {}  # component -> ordered pin labels
        for wid, a, ap, b, bp, *_ in wires:
            for c, p in ((a, ap), (b, bp)):
                pins.setdefault(c, [])
                if p not in pins[c]:
                    pins[c].append(p)
        y = [f"# {title}", "# Generated from data/network.py. Render with: wireviz " + fname + ".yml", "",
             "metadata:", f"  title: {json.dumps(title)}", "", "connectors:"]
        for c, pl in pins.items():
            y.append(f"  {c}:")
            y.append(f"    type: {json.dumps(COMPONENTS[c][0])}")
            y.append(f"    pinlabels: [{', '.join(json.dumps(p) for p in pl)}]")
        y += ["", "cables:"]
        for wid, a, ap, b, bp, t, g, fuse, circ, note in wires:
            gf, extra = gauge_fields(g)
            notes = "; ".join(x for x in [circ, f"fuse {fuse}" if fuse else "", extra, note] if x)
            y.append(f"  {wid}:")
            y.append("    wirecount: 1")
            for k, v in gf.items():
                y.append(f"    {k}: {v}")
            y.append(f"    colors: [{TYPES[t][1]}]")
            y.append(f"    notes: {json.dumps(notes)}")
        y += ["", "connections:"]
        for wid, a, ap, b, bp, *_ in wires:
            y += ["  -", f"    - {a}: [{pins[a].index(ap) + 1}]", f"    - {wid}: [1]",
                  f"    - {b}: [{pins[b].index(bp) + 1}]"]
        with open(os.path.join(OUT, fname + ".yml"), "w") as f:
            f.write("\n".join(y) + "\n")


if __name__ == "__main__":
    check()
    write_csv()
    write_dbc()
    write_json()
    write_wireviz()
    print(f"{len(COMPONENTS)} components, {len(WIRES)} wires, {len(CAN_MESSAGES)} CAN messages -> {os.path.normpath(OUT)}")
