"""Build the KiCad PCB from design.py.

    python3 make_board.py place    -> m50-pmu-rev-a.kicad_pcb (placed, zones, no tracks) + .dsn
    python3 make_board.py finish   -> imports the Freerouting .ses, adds stitching vias,
                                      fills zones, writes the routed board
"""
import math
import sys

import pcbnew
from pcbnew import FromMM as mm, VECTOR2I

import check
import design as D

NAME = D.BOARD["name"]
W, H = D.BOARD["w"], D.BOARD["h"]
PCB = f"{NAME}.kicad_pcb"


def V(x, y):
    return VECTOR2I(mm(x), mm(y))


def add_line(board, layer, pts, width=0.1):
    for a, b in zip(pts, pts[1:]):
        s = pcbnew.PCB_SHAPE(board)
        s.SetShape(pcbnew.SHAPE_T_SEGMENT)
        s.SetStart(V(*a))
        s.SetEnd(V(*b))
        s.SetLayer(layer)
        s.SetWidth(mm(width))
        board.Add(s)


def add_text(board, text, x, y, size=1.2, layer=pcbnew.F_SilkS, rot=0):
    t = pcbnew.PCB_TEXT(board)
    t.SetText(text)
    t.SetPosition(V(x, y))
    t.SetLayer(layer)
    t.SetTextSize(V(size, size))
    t.SetTextThickness(mm(size * 0.15))
    t.SetTextAngleDegrees(rot)
    board.Add(t)


def add_zone(board, net, layer, poly, priority=0, full=True, clearance=0.3, min_width=0.25):
    z = pcbnew.ZONE(board)
    z.SetLayer(layer)
    z.SetNet(net)
    o = z.Outline()
    o.NewOutline()
    for x, y in poly:
        o.Append(mm(x), mm(y))
    z.SetAssignedPriority(priority)
    z.SetLocalClearance(mm(clearance))
    z.SetMinThickness(mm(min_width))
    z.SetPadConnection(pcbnew.ZONE_CONNECTION_FULL if full else pcbnew.ZONE_CONNECTION_THT_THERMAL)
    z.SetThermalReliefGap(mm(0.4))
    z.SetThermalReliefSpokeWidth(mm(0.5))
    z.SetIslandRemovalMode(pcbnew.ISLAND_REMOVAL_MODE_ALWAYS)
    board.Add(z)
    return z


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def add_via(board, net, x, y, dia=0.6, drill=0.3):
    v = pcbnew.PCB_VIA(board)
    v.SetPosition(V(x, y))
    v.SetWidth(mm(dia))
    v.SetDrill(mm(drill))
    v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
    v.SetNet(net)
    board.Add(v)
    return v


# ------------------------------------------------------------------ zone geometry
# Channel bands (y ranges) for the output copper between each PROFET and J2.
BANDS = D.BANDS
OUT_X0, OUT_X1 = D.OUT_X0, D.OUT_X1
PX = D.PX
PROFETS = [r for r in D.SYMBOL if D.SYMBOL[r].endswith("BTS7004-1EPP")]


def place():
    nl, owner = check.netlist()
    if check.errors:
        sys.exit("netlist errors: " + "; ".join(check.errors))
    board = pcbnew.BOARD()
    board.SetCopperLayerCount(D.BOARD["layers"])
    # inner layers are planes: the autorouter must not run tracks on them
    board.SetLayerType(pcbnew.In1_Cu, pcbnew.LT_POWER)
    board.SetLayerType(pcbnew.In2_Cu, pcbnew.LT_POWER)
    ds = board.GetDesignSettings()
    ds.SetBoardThickness(mm(1.6))
    nc = ds.m_NetSettings.m_DefaultNetClass
    nc.SetClearance(mm(0.13))
    nc.SetTrackWidth(mm(0.25))
    nc.SetViaDiameter(mm(0.6))
    nc.SetViaDrill(mm(0.3))
    ds.m_MinClearance = mm(0.11)
    ds.m_TrackMinWidth = mm(0.15)
    ds.m_ViasMinSize = mm(0.45)
    ds.m_MinThroughDrill = mm(0.3)
    ds.m_CopperEdgeClearance = mm(0.3)
    ds.m_HoleClearance = mm(0.25)
    ds.m_HoleToHoleMin = mm(0.25)

    nets = {}
    for name in nl:
        ni = pcbnew.NETINFO_ITEM(board, name)
        board.Add(ni)
        nets[name] = ni

    add_line(board, pcbnew.Edge_Cuts, [(0, 0), (W, 0), (W, H), (0, H), (0, 0)])

    for ref, p in D.PARTS.items():
        lib, name = p["fp"].split(":")
        f = pcbnew.FootprintLoad(f"{D.FP}/{lib}.pretty", name)
        f.SetReference(ref)
        f.SetValue(p["value"])
        f.SetPosition(V(p["x"], p["y"]))
        f.SetOrientationDegrees(p["rot"])
        if p["dnp"]:
            f.SetAttributes(f.GetAttributes() | pcbnew.FP_EXCLUDE_FROM_BOM | pcbnew.FP_EXCLUDE_FROM_POS_FILES)
        for pad in f.Pads():
            n = pad.GetNumber()
            if (ref, n) in owner:
                pad.SetNet(nets[owner[(ref, n)]])
            if ref in ("J1", "J6", "J5") or (ref in ("J3", "J4", "J9") and pad.GetNetname() == "GND"):
                pad.SetZoneConnection(pcbnew.ZONE_CONNECTION_FULL)
        if p["fp"].split(":")[1].startswith(("R_0805", "C_0805", "C_1206", "LED_0805", "Fuse_1206", "D_SOD-123", "SOT-23")) or ref.startswith("H") or ref in ("U7", "J3", "J4", "JP1"):
            f.Reference().SetLayer(pcbnew.F_Fab)
        f.Reference().SetTextSize(V(0.8, 0.8))
        f.Reference().SetTextThickness(mm(0.12))
        f.Value().SetVisible(False)
        if ref == "U1":
            # replace the module footprint's 0.2 mm via-pads with standard 0.3 mm vias (added below)
            for pad in list(f.Pads()):
                if pad.GetAttribute() == pcbnew.PAD_ATTRIB_PTH and pcbnew.ToMM(pad.GetDrillSize().x) < 0.3:
                    f.Remove(pad)
        board.Add(f)

    g, vb = nets["GND"], nets["VBAT"]
    full = rect(0.4, 0.4, W - 0.4, H - 0.4)
    # inner layer 1: solid ground plane
    add_zone(board, g, pcbnew.In1_Cu, full, 0, full=False)
    # inner layer 2: battery plane over the power section, ground elsewhere
    add_zone(board, vb, pcbnew.In2_Cu, D.VBAT_IN2, 2, full=True)
    add_zone(board, g, pcbnew.In2_Cu, full, 0, full=False)
    # top layer: battery strip along the top edge and down the switch column
    add_zone(board, vb, pcbnew.F_Cu, D.VBAT_F, 3, full=True)
    # bottom layer: wide battery area under the switch column
    add_zone(board, vb, pcbnew.B_Cu, D.VBAT_B, 3, full=True)
    # output copper on top and bottom
    for k, (y0, y1) in BANDS.items():
        for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
            add_zone(board, nets[f"OUT{k}"], layer, rect(OUT_X0, y0, OUT_X1, y1), 4, full=True)
    # ground pour on both outer layers fills what's left
    add_zone(board, g, pcbnew.F_Cu, full, 0, full=False)
    add_zone(board, g, pcbnew.B_Cu, full, 0, full=False)

    # thermal vias in each PROFET exposed pad (VS = VBAT)
    for k in D.CH_Y:
        y = D.CH_Y[k]
        for dx in (-0.65, 0.65):
            for dy in (-1.35, -0.45, 0.45, 1.35):
                add_via(board, vb, PX + dx, y + dy)

    # ground vias under the ESP32 module's exposed pad
    u1 = board.FindFootprintByReference("U1")
    ep = [p for p in u1.Pads() if p.GetNumber() == "41" and p.GetAttribute() == pcbnew.PAD_ATTRIB_SMD][0]
    c = ep.GetPosition()
    for dx in (-1.0, 0.0, 1.0):
        for dy in (-1.0, 0.0, 1.0):
            add_via(board, g, pcbnew.ToMM(c.x) + dx, pcbnew.ToMM(c.y) + dy)

    # LM2596 centre pin 3 to its ground tab (keep the router from running tracks between them)
    u5 = board.FindFootprintByReference("U5")
    pin3 = min((p for p in u5.Pads() if p.GetNumber() == "3"), key=lambda p: p.GetSize().x * p.GetSize().y)
    tab = max((p for p in u5.Pads() if p.GetNumber() == "3"), key=lambda p: p.GetSize().x * p.GetSize().y)
    t = pcbnew.PCB_TRACK(board)
    t.SetStart(pin3.GetPosition())
    t.SetEnd(VECTOR2I(tab.GetPosition().x - tab.GetSize().x // 2 + mm(0.5), pin3.GetPosition().y))
    t.SetWidth(mm(1.0))
    t.SetLayer(pcbnew.F_Cu)
    t.SetNet(g)
    board.Add(t)
    # LM2596 ground tab: via array for heat and ground (placed before routing so tracks avoid it)
    u5 = board.FindFootprintByReference("U5")
    tab = max((p for p in u5.Pads() if p.GetNumber() == "3"), key=lambda p: p.GetSize().x * p.GetSize().y)
    bb = tab.GetBoundingBox()
    x0, x1, y0, y1 = (pcbnew.ToMM(v) for v in (bb.GetLeft(), bb.GetRight(), bb.GetTop(), bb.GetBottom()))
    yy = y0 + 1.2
    while yy < y1 - 1.0:
        xx = x0 + 1.2
        while xx < x1 - 1.0:
            add_via(board, g, xx, yy)
            xx += 1.6
        yy += 1.6
    # fan out every ground and battery pad before routing, so the router has to work around the vias
    fanout(board)
    for t in board.GetTracks():
        t.SetLocked(True)

    # silkscreen labels
    for text, x, y, size, rot in D.LABELS:
        add_text(board, text, x, y, size, rot=rot)
    j4 = board.FindFootprintByReference("J4")
    for i, lab in enumerate(D.IO_PINS):
        pad = [p for p in j4.Pads() if p.GetNumber() == str(i + 1)][0]
        px, py = pcbnew.ToMM(pad.GetPosition().x), pcbnew.ToMM(pad.GetPosition().y)
        add_text(board, lab.replace("INPUT", "IN").replace("5V_OUT", "5V"), px, py + (-2.6 if i < 9 else 2.6), 0.8, rot=90)

    board.Save(PCB)
    return board


def export_dsn(board):
    """Export for Freerouting, with the ground planes removed so ground is routed as real tracks."""
    path = f"{NAME}.dsn"
    pcbnew.ExportSpecctraDSN(board, path)
    txt = open(path).read()
    out, i, removed = [], 0, 0
    while True:
        j = txt.find("(plane GND (polygon NONE", i)   # keep every plane
        if j < 0:
            out.append(txt[i:])
            break
        out.append(txt[i:j])
        depth, k = 0, j
        while True:
            if txt[k] == "(":
                depth += 1
            elif txt[k] == ")":
                depth -= 1
                if depth == 0:
                    break
            k += 1
        i, removed = k + 1, removed + 1
    open(path, "w").write("".join(out))
    print("removed", removed, "In2 GND plane(s) from the DSN")


def via_ok(board, x, y, netcode, dia=0.6, drill=0.3, clr=0.15, hole_clr=0.3):
    """True if a via here keeps clearance to every pad (any net), hole, and other-net track/via."""
    if not (1.2 < x < W - 1.2 and 1.2 < y < H - 1.2):
        return False
    v = pcbnew.PCB_VIA(board)
    v.SetPosition(V(x, y))
    v.SetWidth(mm(dia))
    v.SetDrill(mm(drill))
    v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
    vb = v.GetBoundingBox()
    vb.Inflate(mm(2))
    for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
        vs = v.GetEffectiveShape(layer)
        for f in board.GetFootprints():
            if not f.GetBoundingBox().Intersects(vb):
                continue
            for pad in f.Pads():
                if pad.IsOnLayer(layer) and pad.GetBoundingBox().Intersects(vb) and \
                        pad.GetEffectiveShape(layer).Collide(vs, mm(clr)):
                    return False
                if pad.HasHole() and pad.GetEffectiveHoleShape().Collide(v.GetEffectiveHoleShape(), mm(hole_clr)):
                    return False
        for t in board.GetTracks():
            if not t.GetBoundingBox().Intersects(vb):
                continue
            if t.Type() == pcbnew.PCB_VIA_T:
                if (t.GetPosition() - v.GetPosition()).EuclideanNorm() < mm(dia + hole_clr):
                    return False
            elif t.GetNetCode() != netcode and t.IsOnLayer(layer) and t.GetEffectiveShape(layer).Collide(vs, mm(clr)):
                return False
    return True


def stub_ok(board, net, a, b, width=0.4):
    t = pcbnew.PCB_TRACK(board)
    t.SetStart(a)
    t.SetEnd(b)
    t.SetWidth(mm(width))
    t.SetLayer(pcbnew.F_Cu)
    t.SetNet(net)
    return t if not collides(board, t) else None


def fanout_dogleg(board, net, c, cx, cy, name):
    """Two-segment stub: pad -> corner -> via, for pads boxed in by tracks."""
    for r in (1.5, 2.5, 3.5, 4.5, 5.5, 6.5):
        for ang in range(0, 360, 15):
            x = cx + r * math.cos(math.radians(ang))
            y = cy + r * math.sin(math.radians(ang))
            if not via_ok(board, x, y, net.GetNetCode()) or (name == "VBAT" and not inside_vbat(x, y)):
                continue
            for corner in ((cx, y), (x, cy), (cx + (x - cx) / 2, cy), (cx, cy + (y - cy) / 2)):
                s1 = stub_ok(board, net, c, V(*corner), width=0.3)
                if s1 is None:
                    continue
                board.Add(s1)
                s2 = stub_ok(board, net, V(*corner), V(x, y), width=0.3)
                if s2 is None:
                    board.Remove(s1)
                    continue
                board.Add(s2)
                add_via(board, net, x, y)
                return True
    return False


def fanout(board, netnames=("GND", "VBAT")):
    """Give every top-side SMD pad on a plane net its own via (and stub) down to the planes."""
    nets = board.GetNetsByName()
    done = missing = 0
    for f in board.GetFootprints():
        for pad in f.Pads():
            name = pad.GetNetname()
            if name not in netnames or pad.GetAttribute() != pcbnew.PAD_ATTRIB_SMD or not pad.IsOnLayer(pcbnew.F_Cu):
                continue
            if (f.GetReference() == "U1" and pad.GetNumber() == "41") or \
                    (f.GetReference() in PROFETS and pad.GetNumber() == "15") or \
                    (f.GetReference() == "U5" and pad.GetNumber() == "3" and pad.GetSize().x > mm(2)):
                continue  # exposed pads already have via arrays
            c = pad.GetPosition()
            cx, cy = pcbnew.ToMM(c.x), pcbnew.ToMM(c.y)
            placed = False
            for r in (1.1, 1.4, 1.8, 2.3, 2.8, 3.4, 4.0, 4.6, 5.2):
                for ang in range(0, 360, 15):
                    x = cx + r * math.cos(math.radians(ang))
                    y = cy + r * math.sin(math.radians(ang))
                    if not via_ok(board, x, y, pad.GetNetCode()):
                        continue
                    if name == "VBAT" and not inside_vbat(x, y):
                        continue
                    stub = stub_ok(board, nets[name], c, V(x, y), width=0.4 if r < 3.5 else 0.3)
                    if stub is None:
                        continue
                    board.Add(stub)
                    add_via(board, nets[name], x, y)
                    placed = True
                    break
                if placed:
                    break
            if not placed:
                placed = fanout_dogleg(board, nets[name], c, cx, cy, name)
            done += placed
            missing += not placed
            if not placed:
                print("   no fanout spot for", f.GetReference(), pad.GetNumber(), name)
    print(f"fanout vias: {done} placed, {missing} without a spot")


def seg_ok(board, net, a, b, layer, width=0.25):
    """A candidate track segment that clears everything of other nets (and stays out of output copper on B.Cu)."""
    t = pcbnew.PCB_TRACK(board)
    t.SetStart(a)
    t.SetEnd(b)
    t.SetWidth(mm(width))
    t.SetLayer(layer)
    t.SetNet(net)
    for f in (0.0, 0.25, 0.5, 0.75, 1.0):
        x = pcbnew.ToMM(a.x + (b.x - a.x) * f)
        y = pcbnew.ToMM(a.y + (b.y - a.y) * f)
        if not (0.6 < x < W - 0.6 and 0.6 < y < H - 0.6):
            return None
        if inside_out(x, y) and not net.GetNetname().startswith("OUT"):
            return None
    return None if collides(board, t) else t


def repair(board, rpt):
    """Connect any pad pairs the autorouter left unrouted, using checked 1-3 segment paths and via hops."""
    import re
    fixed = 0
    nets = board.GetNetsByName()
    for blk in re.split(r"\n(?=\[)", rpt):
        if not blk.startswith("[unconnected_items]"):
            continue
        pts = re.findall(r"@\(([\d.]+) mm, ([\d.]+) mm\): (?:Pad|Track|Via|PTH pad)[^\[]*\[([^\]]+)\]", blk)
        if len(pts) != 2 or pts[0][2] != pts[1][2] or pts[0][2] not in nets:
            continue
        net = nets[pts[0][2]]
        A = V(float(pts[0][0]), float(pts[0][1]))
        B = V(float(pts[1][0]), float(pts[1][1]))
        done = None
        for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
            if done:
                break
            for path in ([A, B], [A, VECTOR2I(A.x, B.y), B], [A, VECTOR2I(B.x, A.y), B]):
                segs = [seg_ok(board, net, p, q, layer) for p, q in zip(path, path[1:])]
                if all(segs):
                    done = segs
                    break
        if not done:
            # hop: short F.Cu stub to a via near A, B.Cu path, via near B, stub to B
            for ra in (1.0, 1.6, 2.4):
                if done:
                    break
                for ang_a in range(0, 360, 30):
                    va = V(pcbnew.ToMM(A.x) + ra * math.cos(math.radians(ang_a)), pcbnew.ToMM(A.y) + ra * math.sin(math.radians(ang_a)))
                    if not via_ok(board, pcbnew.ToMM(va.x), pcbnew.ToMM(va.y), net.GetNetCode()):
                        continue
                    s1 = seg_ok(board, net, A, va, pcbnew.F_Cu)
                    if not s1:
                        continue
                    for ang_b in range(0, 360, 30):
                        vb = V(pcbnew.ToMM(B.x) + ra * math.cos(math.radians(ang_b)), pcbnew.ToMM(B.y) + ra * math.sin(math.radians(ang_b)))
                        if not via_ok(board, pcbnew.ToMM(vb.x), pcbnew.ToMM(vb.y), net.GetNetCode()):
                            continue
                        s3 = seg_ok(board, net, vb, B, pcbnew.F_Cu)
                        if not s3:
                            continue
                        for path in ([va, vb], [va, VECTOR2I(va.x, vb.y), vb], [va, VECTOR2I(vb.x, va.y), vb]):
                            mid = [seg_ok(board, net, p, q, pcbnew.B_Cu) for p, q in zip(path, path[1:])]
                            if all(mid):
                                done = [s1] + mid + [s3]
                                add_via(board, net, pcbnew.ToMM(va.x), pcbnew.ToMM(va.y))
                                add_via(board, net, pcbnew.ToMM(vb.x), pcbnew.ToMM(vb.y))
                                break
                        if done:
                            break
                    if done:
                        break
        if done:
            for t in done:
                board.Add(t)
            fixed += 1
            print(f"   repaired {net.GetNetname()} ({pcbnew.ToMM(A.x):.1f},{pcbnew.ToMM(A.y):.1f}) -> ({pcbnew.ToMM(B.x):.1f},{pcbnew.ToMM(B.y):.1f}) with {len(done)} segments")
        else:
            print(f"   could not repair {net.GetNetname()} ({pcbnew.ToMM(A.x):.1f},{pcbnew.ToMM(A.y):.1f}) -> ({pcbnew.ToMM(B.x):.1f},{pcbnew.ToMM(B.y):.1f})")
    return fixed


def stitch(board):
    g = board.GetNetsByName()["GND"]
    vb = board.GetNetsByName()["VBAT"]
    count = {"GND": 0, "VBAT": 0, "OUT": 0}
    # output bands: grid of vias so top and bottom copper share the current
    for k, (y0, y1) in BANDS.items():
        on = board.GetNetsByName()[f"OUT{k}"]
        y = y0 + 1.5
        while y < y1 - 1.0:
            x = OUT_X0 + 4.0
            while x < OUT_X1 - 9.0:
                if via_ok(board, x, y, on.GetNetCode()):
                    add_via(board, on, x, y)
                    count["OUT"] += 1
                x += 2.6
            y += 2.6
    # battery column and top band
    for (x0, x1, y0, y1) in D.VBAT_STITCH:
        y = y0
        while y <= y1:
            x = x0
            while x <= x1:
                if inside_vbat(x, y) and via_ok(board, x, y, vb.GetNetCode()):
                    add_via(board, vb, x, y)
                    count["VBAT"] += 1
                x += 3.0
            y += 3.0
    # ground stitching over the whole board
    y = 2.0
    while y < H - 1.5:
        x = 2.0
        while x < W - 1.5:
            if not inside_vbat(x, y) and not inside_out(x, y) and via_ok(board, x, y, g.GetNetCode()):
                add_via(board, g, x, y)
                count["GND"] += 1
            x += 3.0
        y += 3.0
    return count


def island_vias(board):
    """Add a via to any outer-layer GND/VBAT fill island that has no via or through-hole pad in it."""
    added = 0
    holes = [t.GetPosition() for t in board.GetTracks() if t.Type() == pcbnew.PCB_VIA_T]
    holes += [p.GetPosition() for f in board.GetFootprints() for p in f.Pads() if p.HasHole()]
    for z in board.Zones():
        if z.GetNetname() not in ("GND", "VBAT", "OUT1", "OUT2", "OUT3", "OUT4") or z.GetLayer() not in (pcbnew.F_Cu, pcbnew.B_Cu):
            continue
        fill = z.GetFilledPolysList(z.GetLayer())
        for i in range(fill.OutlineCount()):
            poly = pcbnew.SHAPE_POLY_SET()
            poly.AddOutline(fill.Outline(i))
            if any(poly.Contains(h) for h in holes):
                continue
            bb = fill.Outline(i).BBox()
            x0, x1 = pcbnew.ToMM(bb.GetLeft()), pcbnew.ToMM(bb.GetRight())
            y0, y1 = pcbnew.ToMM(bb.GetTop()), pcbnew.ToMM(bb.GetBottom())
            done = False
            yy = y0 + 0.3
            while yy < y1 and not done:
                xx = x0 + 0.3
                while xx < x1 and not done:
                    if poly.Contains(V(xx, yy)) and poly.Contains(V(xx + 0.35, yy)) and poly.Contains(V(xx - 0.35, yy)) \
                            and poly.Contains(V(xx, yy + 0.35)) and poly.Contains(V(xx, yy - 0.35)) \
                            and via_ok(board, xx, yy, z.GetNetCode(), clr=0.15):
                        add_via(board, z.GetNet(), xx, yy)
                        added += 1
                        done = True
                        print(f"   island via {z.GetNetname()} {board.GetLayerName(z.GetLayer())} at ({xx:.2f},{yy:.2f})")
                    xx += 0.1
                yy += 0.1
            if not done:
                print(f"   island without via room: {z.GetNetname()} {board.GetLayerName(z.GetLayer())} bbox x[{x0:.1f},{x1:.1f}] y[{y0:.1f},{y1:.1f}]")
    return added


def _in_poly(x, y, poly):
    inside = False
    for (x0, y0), (x1, y1) in zip(poly, poly[1:] + poly[:1]):
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            inside = not inside
    return inside


def inside_vbat(x, y):
    """Inside the battery copper on the bottom layer (and inner 2), with a 0.8 mm margin."""
    return all(_in_poly(x + dx, y + dy, D.VBAT_B) for dx, dy in ((0, 0), (0.8, 0), (-0.8, 0), (0, 0.8), (0, -0.8)))


def inside_out(x, y):
    lo = min(b[0] for b in BANDS.values())
    hi = max(b[1] for b in BANDS.values())
    return x > OUT_X0 - 0.5 and lo - 0.5 < y < hi + 0.5


def sexp(text):
    """Tiny s-expression parser (strings in double quotes)."""
    import re
    toks = re.findall(r'"[^"]*"|\(|\)|[^\s()]+', text)
    stack, cur = [], []
    for t in toks:
        if t == "(":
            stack.append(cur)
            cur = []
        elif t == ")":
            done = cur
            cur = stack.pop()
            cur.append(done)
        else:
            cur.append(t.strip('"'))
    return cur[0]


def find(node, key):
    return [c for c in node if isinstance(c, list) and c and c[0] == key]


def import_ses(board, path):
    """Add the tracks and vias from a Freerouting session file (KiCad 7 has no headless importer)."""
    tree = sexp(open(path).read())
    routes = find(tree, "routes")[0]
    res = find(routes, "resolution")[0]
    scale = {"um": 1e-3, "mm": 1.0, "mil": 0.0254}[res[1]] / float(res[2])   # file units -> mm
    layers = {board.GetLayerName(l): l for l in (pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu, pcbnew.B_Cu)}
    nets = board.GetNetsByName()
    existing_vias = [t for t in board.GetTracks() if t.Type() == pcbnew.PCB_VIA_T]
    existing_segs = {(round(pcbnew.ToMM(t.GetStart().x), 3), round(pcbnew.ToMM(t.GetStart().y), 3),
                      round(pcbnew.ToMM(t.GetEnd().x), 3), round(pcbnew.ToMM(t.GetEnd().y), 3), t.GetLayer())
                     for t in board.GetTracks() if t.Type() == pcbnew.PCB_TRACE_T}
    n_t = n_v = 0
    for net in find(find(routes, "network_out")[0], "net"):
        ni = nets[net[1]]
        for w in find(net, "wire"):
            pth = find(w, "path")[0]
            layer, width = layers[pth[1]], float(pth[2]) * scale
            pts = [(float(pth[i]) * scale, -float(pth[i + 1]) * scale) for i in range(3, len(pth) - 1, 2)]
            for a, b in zip(pts, pts[1:]):
                key = (round(a[0], 3), round(a[1], 3), round(b[0], 3), round(b[1], 3), layer)
                rkey = (key[2], key[3], key[0], key[1], layer)
                if key in existing_segs or rkey in existing_segs:
                    continue
                t = pcbnew.PCB_TRACK(board)
                t.SetStart(V(*a))
                t.SetEnd(V(*b))
                t.SetWidth(mm(width))
                t.SetLayer(layer)
                t.SetNet(ni)
                board.Add(t)
                n_t += 1
        for v in find(net, "via"):
            x, y = float(v[2]) * scale, -float(v[3]) * scale
            if any(t.Type() == pcbnew.PCB_VIA_T and (t.GetPosition() - V(x, y)).EuclideanNorm() < mm(0.05)
                   for t in existing_vias):
                continue
            add_via(board, ni, x, y)
            n_v += 1
    return n_t, n_v


def finish():
    board = pcbnew.LoadBoard(PCB)
    n_t, n_v = import_ses(board, f"{NAME}.ses")
    print(f"SES import: {n_t} track segments, {n_v} vias")
    pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    if repair(board, drc_items(board, "drc_repair.rpt")):
        pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    widen(board)
    c = stitch(board)
    print("stitching vias:", c)
    filler = pcbnew.ZONE_FILLER(board)
    filler.Fill(board.Zones())
    for _ in range(3):
        if not island_vias(board):
            break
        filler.Fill(board.Zones())
    board.Save(f"{NAME}-routed.kicad_pcb")
    import subprocess
    subprocess.run([sys.executable, "write_project.py", f"{NAME}-routed"], check=True)
    summary(board, "drc.rpt")


WIDE = {"SW": 1.0, "VIN_LOG": 0.8, "+5V": 0.8, "VBAT_F": 0.8, "+3V3": 0.5, "VBUS": 0.5, "5V_OUT": 0.5}


def drc_items(board, path):
    pcbnew.WriteDRCReport(board, path, pcbnew.EDA_UNITS_MILLIMETRES, True)
    return open(path).read()


def collides(board, track, clearance=0.17):
    """True if track copper is closer than `clearance` to any pad/track/via of another net on its layer."""
    layer = track.GetLayer()
    shape = track.GetEffectiveShape(layer)
    clr = mm(clearance)
    bb = track.GetBoundingBox()
    bb.Inflate(clr + mm(2))
    for f in board.GetFootprints():
        if not f.GetBoundingBox().Intersects(bb):
            continue
        for pad in f.Pads():
            if pad.GetNetCode() == track.GetNetCode() or not pad.IsOnLayer(layer):
                continue
            if pad.GetBoundingBox().Intersects(bb) and pad.GetEffectiveShape(layer).Collide(shape, clr):
                return True
            if pad.HasHole() and pad.GetEffectiveHoleShape().Collide(shape, mm(0.25)):
                return True
    for t in board.GetTracks():
        if t is track or t.GetNetCode() == track.GetNetCode() or not t.IsOnLayer(layer):
            continue
        if t.GetBoundingBox().Intersects(bb) and t.GetEffectiveShape(layer).Collide(shape, clr):
            return True
    return False


def widen(board):
    """Widen supply tracks one segment at a time, only as far as clearance allows."""
    changed = 0
    for t in [t for t in board.GetTracks() if t.Type() == pcbnew.PCB_TRACE_T and t.GetNetname() in WIDE]:
        orig = t.GetWidth()
        for w in (WIDE[t.GetNetname()], 0.8, 0.6, 0.5, 0.4):
            if mm(w) <= orig or w > WIDE[t.GetNetname()]:
                continue
            t.SetWidth(mm(w))
            if collides(board, t):
                t.SetWidth(orig)
                continue
            changed += 1
            break
    print("widened", changed, "supply track segments")


def summary(board, path):
    import re, collections
    rpt = drc_items(board, path)
    kinds = collections.Counter(re.findall(r"^\[(\w+)\]", rpt, re.M))
    print("DRC:", dict(kinds))
    for kind in kinds:
        if kind in ("lib_footprint_issues",):
            continue
        ex = [" ".join(b.split())[:300] for b in re.split(r"\n(?=\[)", rpt) if b.startswith("[" + kind + "]")][:3]
        for e in ex:
            print("   ", e)
    m = re.search(r"\*\* Found (\d+) unconnected pads \*\*", rpt)
    print(m.group(0) if m else "")


if __name__ == "__main__":
    if sys.argv[1:] == ["place"]:
        b = place()
        export_dsn(b)
        print("placed", len(D.PARTS), "parts; DSN written")
    elif sys.argv[1:] == ["finish"]:
        finish()
