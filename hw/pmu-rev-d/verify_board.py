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
for k in D.CH_Y:
    spans = []
    for xc in (D.OUT_X0 + 2.5, D.OUT_X0 + 9, D.OUT_X0 + 15, D.OUT_X1 - 7):
        spans.append(copper_span(pcbnew.F_Cu, f"OUT{k}", x=xc) + copper_span(pcbnew.B_Cu, f"OUT{k}", x=xc))
    m = min(spans)
    print(f"   OUT{k}: narrowest {m:.1f} mm of copper across the output path " + ("OK" if m >= 8 else "LOW"))
    if m < 8:
        problems.append(f"OUT{k} copper only {m:.1f} mm wide")
for xc in (30.0, 60.0, 100.0):
    s_ = copper_span(pcbnew.In2_Cu, "VBAT", x=xc) + copper_span(pcbnew.B_Cu, "VBAT", x=xc) + copper_span(pcbnew.F_Cu, "VBAT", x=xc)
    print(f"   VBAT feed at x={xc}: {s_:.1f} mm of copper across (inner 2 + bottom + top)")
for yc in (25.0, 80.0, 130.0, 165.0):
    s_ = copper_span(pcbnew.In2_Cu, "VBAT", y=yc) + copper_span(pcbnew.B_Cu, "VBAT", y=yc) + copper_span(pcbnew.F_Cu, "VBAT", y=yc)
    print(f"   VBAT column at y={yc}: {s_:.1f} mm of copper across")

# 3. thermal vias and fab limits
for k in D.CH_Y:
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
