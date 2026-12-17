"""Netlist checks for the PMU board. Run: python3 check.py  (exit code 1 on errors)."""
import sys
import pcbnew
import design as D
from symlib import pins as sympins

errors, warns = [], []
_fp_cache = {}


def fp_pads(fpid):
    if fpid not in _fp_cache:
        lib, name = fpid.split(":")
        f = pcbnew.FootprintLoad(f"{D.FP}/{lib}.pretty", name)
        assert f is not None, f"footprint not found: {fpid}"
        _fp_cache[fpid] = {p.GetNumber() for p in f.Pads() if p.GetNumber()}
    return _fp_cache[fpid]


_sym_cache = {}


def sym(ref):
    if ref not in _sym_cache:
        lib, name = D.SYMBOL[ref].split(":")
        _fp, pl = sympins(lib, name)
        assert pl, f"symbol not found {D.SYMBOL[ref]}"
        _sym_cache[ref] = pl
    return _sym_cache[ref]


def resolve(ref, pin):
    """Pin name or number -> list of pad numbers."""
    pads = fp_pads(D.PARTS[ref]["fp"])
    if ref in D.SYMBOL:
        pl = sym(ref)
        by_name = [n for n, nm, t in pl if nm == pin]
        if by_name:
            return by_name
        if any(n == pin for n, nm, t in pl):
            return [pin]
        errors.append(f"{ref}: pin '{pin}' not in symbol {D.SYMBOL[ref]}")
        return []
    if pin not in pads:
        errors.append(f"{ref}: pad '{pin}' not in footprint {D.PARTS[ref]['fp']}")
        return []
    return [pin]


def netlist():
    """{net: [(ref, pad)]} with names resolved; also records errors."""
    out = {}
    owner = {}
    for net, plist in D.NETS.items():
        for p in plist:
            ref, pin = p.split(".", 1)
            if ref not in D.PARTS:
                errors.append(f"net {net}: unknown ref {ref}")
                continue
            for pad in resolve(ref, pin):
                key = (ref, pad)
                if key in owner and owner[key] != net:
                    errors.append(f"{ref}.{pad} is on two nets: {owner[key]} and {net}")
                owner[key] = net
                out.setdefault(net, [])
                if key not in out[net]:
                    out[net].append(key)
    return out, owner


def run():
    nl, owner = netlist()
    for net, members in nl.items():
        if len(members) < 2:
            errors.append(f"net {net} has only one connection: {members}")
    # every non-NC symbol pin of each IC must be connected
    for ref in D.SYMBOL:
        for n, nm, t in sym(ref):
            if t == "no_connect":
                continue
            if (ref, n) not in owner:
                if ref == "U1" and nm.startswith("IO"):
                    continue  # spare GPIO is fine
                (errors if t.startswith("power") else warns).append(f"{ref} pin {n} ({nm}, {t}) not connected")
    # every pad of passives/connectors used, except intentional spares
    for ref, p in D.PARTS.items():
        if ref in D.SYMBOL or ref.startswith("H"):
            continue
        # (parts in D.NUMERIC, e.g. dual flip-flop / dual comparator, fall through: every pad must be used)
        for pad in fp_pads(p["fp"]):
            if (ref, pad) not in owner and not (ref == "J5" and pad in ("A8", "B8")):
                errors.append(f"{ref} pad {pad} unconnected")
    # power pins the design depends on
    must = {("U21", "15"): "VBAT", ("U28", "15"): "VBAT", ("U1", "2"): "+3V3", ("U5", "1"): "VIN_LOG",
            ("U6", "3"): "+5V", ("U6", "2"): "+3V3", ("U7", "3"): "+3V3", ("U13", "3"): "+3V3",
            ("U12", "18"): "+3V3", ("U2", "14"): "+3V3", ("U2", "7"): "GND", ("U9", "8"): "+5V",
            ("U10", "8"): "+5V", ("U9", "4"): "GND", ("U10", "4"): "GND", ("U3", "24"): "+3V3",
            ("U4", "24"): "+3V3", ("U3", "12"): "GND", ("U4", "12"): "GND",
            ("U14", "24"): "+3V3", ("U14", "12"): "GND", ("U38", "15"): "VBAT"}
    for k, v in must.items():
        if owner.get(k) != v:
            errors.append(f"{k} expected on {v}, is on {owner.get(k)}")
    return nl


if __name__ == "__main__":
    nl = run()
    print(f"{len(D.PARTS)} parts, {len(nl)} nets, {sum(len(v) for v in nl.values())} connections")
    for w in warns:
        print("WARN ", w)
    for e in errors:
        print("ERROR", e)
    sys.exit(1 if errors else 0)
