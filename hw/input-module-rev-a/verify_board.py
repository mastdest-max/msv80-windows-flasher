"""Checks on the finished input module beyond KiCad's DRC: every pad's net matches design.py; fab limits vs JLCPCB."""
import sys
import pcbnew
import check
import design as D

P = pcbnew.ToMM
b = pcbnew.LoadBoard(f"{D.BOARD['name']}-routed.kicad_pcb")
nl, owner = check.netlist()
problems, seen = [], 0
for f in b.GetFootprints():
    ref = f.GetReference()
    for pad in f.Pads():
        n = pad.GetNumber()
        if not n:
            continue
        want, got = owner.get((ref, n), ""), pad.GetNetname()
        if want != got:
            problems.append(f"{ref}.{n}: board net '{got}' but design says '{want}'")
        seen += 1
print(f"1. netlist: {seen} pads compared, {len(problems)} mismatches")
tracks = [t for t in b.GetTracks() if t.Type() == pcbnew.PCB_TRACE_T]
vias = [t for t in b.GetTracks() if t.Type() == pcbnew.PCB_VIA_T]
print(f"2. min track {min(P(t.GetWidth()) for t in tracks):.2f} mm (JLCPCB 4-layer min 0.09)")
print(f"   min via {min(P(v.GetWidth()) for v in vias):.2f}/{min(P(v.GetDrillValue()) for v in vias):.2f} mm (JLCPCB min 0.25/0.15)")
print(f"   min annular ring {min((P(v.GetWidth()) - P(v.GetDrillValue())) / 2 for v in vias):.2f} mm (JLCPCB min 0.13)")
print(f"   tracks {len(tracks)}, vias {len(vias)}")
for p_ in problems:
    print("PROBLEM", p_)
sys.exit(1 if problems else 0)
