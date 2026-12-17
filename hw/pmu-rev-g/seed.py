"""Seed rev G with rev F's routing: rev G is rev F moved down by DY plus a new top band, so every
rev F track whose net still connects the same pads at the same (shifted) places is reused, locked,
and only the new and changed connections are left for the router."""
import sys, os, re, collections
G = os.path.dirname(os.path.abspath(__file__))
F = os.path.join(G, "..", "pmu-rev-f")
os.chdir(G); sys.path.insert(0, G)
import pcbnew
import make_board as mb
import design as D
DY = D.DY
mm, toMM = pcbnew.FromMM, pcbnew.ToMM

fb = pcbnew.LoadBoard(f"{F}/m50-pmu-rev-f.kicad_pcb")
nt, nv = mb.import_ses(fb, f"{F}/m50-pmu-rev-f.ses")
print("rev F raw routing:", nt, "segments,", nv, "vias added to the placed board")

gb = pcbnew.LoadBoard("m50-pmu-rev-g.kicad_pcb")
fp = {(p.GetParent().GetReference(), p.GetNumber()): (p.GetNetname(), toMM(p.GetPosition().x), toMM(p.GetPosition().y))
      for p in fb.GetPads()}
gp = {(p.GetParent().GetReference(), p.GetNumber()): (p.GetNetname(), toMM(p.GetPosition().x), toMM(p.GetPosition().y))
      for p in gb.GetPads()}
bad, why = set(), {}
for k, (n, x, y) in fp.items():
    if not n:
        continue
    g = gp.get(k)
    if k[0] == "J5" and n == "GND":      # USB moved; keep ground, cut only its stubs to the old spot
        continue
    if g is None or g[0] != n or abs(g[1] - x) > 0.01 or abs(g[2] - (y + DY)) > 0.01:
        bad.add(n); why.setdefault(n, (k, g and g[0]))
print("nets re-routed (pads changed):", len(bad))
for n in sorted(bad):
    print("  ", n, why[n])

# drop rev G's own tracks/vias in the shifted region (its fanout of the rev F parts) - rev F's replace them
rm = [t for t in gb.GetTracks() if min(toMM(t.GetStart().y), toMM(t.GetEnd().y)) > DY - 0.3]
for t in rm:
    gb.Remove(t)
print("removed", len(rm), "rev G fanout items in the shifted area")

nets = gb.GetNetsByName()
added = collections.Counter()
for t in fb.GetTracks():
    n = t.GetNetname()
    if n in bad or n not in nets:
        added["skipped"] += 1
        continue
    if t.Type() == pcbnew.PCB_VIA_T:
        v = pcbnew.PCB_VIA(gb)
        v.SetPosition(pcbnew.VECTOR2I(t.GetPosition().x, t.GetPosition().y + mm(DY)))
        v.SetWidth(t.GetWidth()); v.SetDrill(t.GetDrillValue())
        v.SetViaType(t.GetViaType()); v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
        v.SetNet(nets[n]); v.SetLocked(True); gb.Add(v); added["vias"] += 1
    else:
        s = pcbnew.PCB_TRACK(gb)
        s.SetStart(pcbnew.VECTOR2I(t.GetStart().x, t.GetStart().y + mm(DY)))
        s.SetEnd(pcbnew.VECTOR2I(t.GetEnd().x, t.GetEnd().y + mm(DY)))
        s.SetWidth(t.GetWidth()); s.SetLayer(t.GetLayer())
        s.SetNet(nets[n]); s.SetLocked(True); gb.Add(s); added["segments"] += 1
print("copied:", dict(added))
j5 = fb.FindFootprintByReference("J5")
jx, jy = toMM(j5.GetPosition().x), toMM(j5.GetPosition().y) + DY
cut = 0
for tr in list(gb.GetTracks()):
    if tr.IsLocked() and tr.GetNetname() == "GND":
        pts = [tr.GetPosition()] if tr.Type() == pcbnew.PCB_VIA_T else [tr.GetStart(), tr.GetEnd()]
        if any(abs(toMM(q.x) - jx) < 7 and abs(toMM(q.y) - jy) < 6 for q in pts):
            gb.Remove(tr); cut += 1
print("cut", cut, "ground items that went to the old USB spot", (round(jx, 1), round(jy, 1)))

# anything the copy now shorts or crowds (new holes, new band parts, moved USB) -> drop that net's copy
for rnd in range(4):
    pcbnew.WriteDRCReport(gb, "drc_seed.rpt", pcbnew.EDA_UNITS_MILLIMETRES, False)
    t = open("drc_seed.rpt").read()
    hit = set()
    for blk in re.split(r'\n(?=\[)', t):
        k = blk.split(']')[0][1:]
        if k in ("clearance", "shorting_items", "hole_clearance", "tracks_crossing", "copper_edge_clearance", "items_not_allowed"):
            for n in re.findall(r"(?:Track|Via) \[([^\]]*)\]", blk):
                hit.add(n)
    hit -= {"", "+5V", "SPI_MOSI"}   # this pair overlaps in the raw rev F route too; finish removes it
    print("round", rnd, "nets with copied-copper problems:", sorted(hit))
    if not hit:
        break
    for tr in list(gb.GetTracks()):
        if tr.IsLocked() and tr.GetNetname() in hit:
            gb.Remove(tr)
    bad |= hit
# rev F's old top edge (now just under the new band) is a wall of long tracks on both layers; leave the
# copied copper there movable so the router can open gaps for the new band's connections
EDGE = DY + 12.0
free = 0
for tr in gb.GetTracks():
    if not tr.IsLocked():
        continue
    pts = [tr.GetPosition()] if tr.Type() == pcbnew.PCB_VIA_T else [tr.GetStart(), tr.GetEnd()]
    if min(toMM(q.y) for q in pts) < EDGE:
        tr.SetLocked(False); free += 1
print("left", free, "copied items near the old top edge movable for the router")
gb.Save("m50-pmu-rev-g.kicad_pcb")
mb.export_dsn(gb)
for tr in gb.GetTracks():
    tr.SetLocked(False)
gb.Save("m50-pmu-rev-g.kicad_pcb")
print("saved; DSN written with the copied copper protected")
