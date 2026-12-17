"""Checks on the finished board beyond KiCad's DRC:
1. every pad's net on the routed board matches design.py
2. copper width available for load current on each output and the battery path
3. thermal vias per switch chip, and fab limits used vs JLCPCB 4-layer capabilities
"""
import sys
import pcbnew
import check
import design as D

P = pcbnew.ToMM
b = pcbnew.LoadBoard(f"{D.BOARD['name']}-routed.kicad_pcb")
pcbnew.ZONE_FILLER(b).Fill(b.Zones())
nl, owner = check.netlist()
problems = []

# 1. netlist match
seen = 0
for f in b.GetFootprints():
    ref = f.GetReference()
    for pad in f.Pads():
        n = pad.GetNumber()
        if not n:
            continue
        want = owner.get((ref, n), "")
        got = pad.GetNetname()
        if want != got and not (want == "" and got == ""):
            problems.append(f"{ref}.{n}: board net '{got}' but design says '{want}'")
        seen += 1
print(f"1. netlist: {seen} pads compared, {len(problems)} mismatches")


# 2. copper cross-section on each output band and the battery feed
def copper_span(layer, net, x=None, y=None):
    """Total copper length of `net` zone fill along a vertical (x=) or horizontal (y=) cut line."""
    tot = 0.0
    for z in b.Zones():
        if z.GetNetname() != net or z.GetLayer() != layer:
            continue
        fill = z.GetFilledPolysList(layer)
        steps = 2000
        lo, hi = (0, D.BOARD["h"]) if x is not None else (0, D.BOARD["w"])
        inside = 0
        for i in range(steps):
            t = lo + (hi - lo) * (i + 0.5) / steps
            pt = pcbnew.VECTOR2I(pcbnew.FromMM(x if x is not None else t), pcbnew.FromMM(t if x is not None else y))
            if fill.Contains(pt):
                inside += 1
        tot += inside * (hi - lo) / steps
    return tot


print("2. copper width for load current (top + bottom layers, mm):")


def span_in(layer, net, x=None, y=None, lo=None, hi=None):
    tot = 0.0
    for z in b.Zones():
        if z.GetNetname() != net or z.GetLayer() != layer:
            continue
        fill = z.GetFilledPolysList(layer)
        steps = 1500
        for i in range(steps):
            t = lo + (hi - lo) * (i + 0.5) / steps
            pt = pcbnew.VECTOR2I(pcbnew.FromMM(x if x is not None else t), pcbnew.FromMM(t if x is not None else y))
            if fill.Contains(pt):
                tot += (hi - lo) / steps
    return tot


FB = (pcbnew.F_Cu, pcbnew.B_Cu)
LAYERS = (pcbnew.F_Cu, pcbnew.In2_Cu, pcbnew.B_Cu)
for k, poly in D.OUT_POLY.items():
    xs, ys = [p[0] for p in poly], [p[1] for p in poly]
    if k <= 8:   # runs left to right: cut across with vertical lines
        cuts = [min(xs) + 2.0, (min(xs) + max(xs)) / 2, max(xs) - 2.5]
        m = min(sum(span_in(l, f"OUT{k}", x=c, lo=min(ys) - 1, hi=max(ys) + 1) for l in FB) for c in cuts)
    else:        # runs top to bottom: horizontal cut lines
        cuts = [min(ys) + 2.0, (min(ys) + max(ys)) / 2, max(ys) - 2.5]
        m = min(sum(span_in(l, f"OUT{k}", y=c, lo=min(xs) - 1, hi=max(xs) + 1) for l in FB) for c in cuts)
    ok = m >= 7.0      # 21 A on 2 oz outer copper needs about 6.5 mm for a 20 C rise (IPC-2221)
    print(f"   OUT{k}: narrowest {m:.1f} mm of copper across the output path " + ("OK" if ok else "LOW"))
    if not ok:
        problems.append(f"OUT{k} copper only {m:.1f} mm wide")
vr = D.VBIN_RECT
vin = sum(span_in(l, "VBAT_IN", x=(vr[0] + vr[2]) / 2, lo=vr[1], hi=vr[3]) for l in (pcbnew.F_Cu, pcbnew.In2_Cu))
print(f"   battery side (VBAT_IN) beside the FET sources: {vin:.1f} mm of copper (top + inner 2)")
tb = D.TABS
drain = sum(span_in(l, "VBAT", x=tb[2] - 6.0, lo=tb[1], hi=tb[3]) for l in LAYERS)
print(f"   protected side beside the FET drains: {drain:.1f} mm of copper (top + inner 2 + bottom)")
up = sum(span_in(l, "VBAT", y=64.0 + D.DY, lo=D.PX - 16, hi=D.PX + 3) for l in LAYERS)
print(f"   protected side into the outputs 1-8 column: {up:.1f} mm of copper")
row = sum(span_in(l, "VBAT", x=D.CH_X[9] - 2.0, lo=120 + D.DY, hi=190 + D.DY) for l in LAYERS)
print(f"   protected side into the outputs 9-16 row: {row:.1f} mm of copper")
for net, poly in D.HB_OUT.items():
    xs = [p[0] for p in poly]
    w = min(sum(span_in(l, net, y=yc, lo=min(xs) - 1, hi=max(xs) + 1) for l in FB) for yc in (D.HB_Y + 2, D.H_ - 5))
    print(f"   {net}: narrowest {w:.1f} mm of copper (top + bottom)")
for k, (x0, y0, x1, y1) in D.HC_OUT.items():
    w = min(sum(span_in(l, f"OUT{k}", x=xc, lo=y0 - 1, hi=y1 + 1) for l in FB) for xc in (x1 - 4, x1 - 1.5))
    print(f"   OUT{k} (40 A): narrowest {w:.1f} mm of copper (top + bottom)")

# 3. thermal vias and fab limits
for k in range(1, 17):
    u = b.FindFootprintByReference(f"U2{k}" if k <= 8 else f"U3{k - 8}")
    ep = [p for p in u.Pads() if p.GetNumber() == "15"][0]
    bb = ep.GetBoundingBox()
    nv = sum(1 for t in b.GetTracks() if t.Type() == pcbnew.PCB_VIA_T and bb.Contains(t.GetPosition()))
    print(f"3. channel {k}: {nv} thermal vias in the exposed pad")
    if nv < 8:
        problems.append(f"channel {k} has only {nv} thermal vias")
tracks = [t for t in b.GetTracks() if t.Type() == pcbnew.PCB_TRACE_T]
vias = [t for t in b.GetTracks() if t.Type() == pcbnew.PCB_VIA_T]
print(f"   min track {min(P(t.GetWidth()) for t in tracks):.2f} mm (JLCPCB 4-layer min 0.09)")
print(f"   min via {min(P(v.GetWidth()) for v in vias):.2f}/{min(P(v.GetDrillValue()) for v in vias):.2f} mm (JLCPCB min 0.25/0.15; 0.3 drill avoids surcharges)")
print(f"   min annular ring {min((P(v.GetWidth()) - P(v.GetDrillValue())) / 2 for v in vias):.2f} mm (JLCPCB min 0.13)")
print(f"   tracks {len(tracks)}, vias {len(vias)}")
for p_ in problems:
    print("PROBLEM", p_)
sys.exit(1 if problems else 0)
