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
OUT_POLY = D.OUT_POLY     # rev F: output copper per channel (trapezoid from chip to terminal pin)


def as_poly(k):
    """A keep-out / zone shape: rectangle (x0, y0, x1, y1) or list of points."""
    if isinstance(k, (list, tuple)) and len(k) == 4 and not isinstance(k[0], (list, tuple)):
        x0, y0, x1, y1 = k
        return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return list(k)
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
            if ref in ("J1", "J6", "J5", "J12", "J13", "J17") or (ref in ("J20", "J21", "J22", "J23") and pad.GetNetname() == "GND"):
                pad.SetZoneConnection(pcbnew.ZONE_CONNECTION_FULL)
        if p["fp"].split(":")[1].startswith(("R_0805", "C_0805", "C_1206", "LED_0805", "Fuse_1206", "D_SOD-123", "SOT-23", "C_0603", "L_0603", "L_0805", "TestPoint")) or ref.startswith("H") or ref in ("U7", "J3", "J4", "JP1"):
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
    vin = nets["VBAT_IN"]
    add_zone(board, vin, pcbnew.In2_Cu, rect(*D.VBIN_RECT), 3, full=True)     # rev E: battery side of the FETs
    add_zone(board, vin, pcbnew.F_Cu, rect(*D.VBIN_RECT), 3, full=True)
    add_zone(board, g, pcbnew.In2_Cu, full, 0, full=False)
    # top layer: battery strip along the top edge and down the switch column
    add_zone(board, vb, pcbnew.F_Cu, D.VBAT_F, 3, full=True)
    # bottom layer: wide battery area under the switch column
    add_zone(board, vb, pcbnew.B_Cu, D.VBAT_B, 3, full=True)
    # output copper on top and bottom
    for k, poly in OUT_POLY.items():
        for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
            add_zone(board, nets[f"OUT{k}"], layer, poly, 4, full=True)
    add_zone(board, vb, pcbnew.F_Cu, D.VBAT_ROW_F, 3, full=True)          # rev F: battery strip under outputs 9-16
    # rev D: battery copper under the high-current switch tabs, and each HC output's copper to its stud
    add_zone(board, vb, pcbnew.F_Cu, D.VBAT_F2, 3, full=True)
    for k, (x0, y0, x1, y1) in D.HC_OUT.items():
        for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
            add_zone(board, nets[f"OUT{k}"], layer, rect(x0, y0, x1, y1), 4, full=True)
    for net, r in D.HB_OUT.items():                                         # rev E: H-bridge outputs to J14
        for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
            add_zone(board, nets[net], layer, as_poly(r), 4, full=True)
    for i in D.HB_VS:                                                       # supply and ground pads above each half-bridge
        add_zone(board, vb, pcbnew.F_Cu, rect(*D.HB_VS[i]), 4, full=True)
        add_zone(board, g, pcbnew.F_Cu, rect(*D.HB_GND[i]), 4, full=True)
    # ground pour on both outer layers fills what's left
    add_zone(board, g, pcbnew.F_Cu, full, 0, full=False)
    add_zone(board, g, pcbnew.B_Cu, full, 0, full=False)

    # thermal vias in each PROFET exposed pad (VS = VBAT)
    for u in PROFETS:                                  # rev F: column chips upright, row chips turned
        f = board.FindFootprintByReference(u)
        c = [p for p in f.Pads() if p.GetNumber() == "15"][0].GetPosition()
        turned = round(f.GetOrientationDegrees()) % 180 != 0
        for a in (-0.65, 0.65):
            for b_ in (-1.35, -0.45, 0.45, 1.35):
                dx, dy = (b_, a) if turned else (a, b_)
                add_via(board, vb, pcbnew.ToMM(c.x) + dx, pcbnew.ToMM(c.y) + dy)

    # rev D: pre-routed short tracks the router must not improvise
    def pad_xy(ref, num, biggest=False):
        f = board.FindFootprintByReference(ref)
        ps = [p for p in f.Pads() if p.GetNumber() == num]
        p = max(ps, key=lambda q: q.GetSize().x * q.GetSize().y) if biggest else min(ps, key=lambda q: q.GetSize().x * q.GetSize().y)
        return p.GetPosition()

    def fixed(net, a, b, w):
        t = pcbnew.PCB_TRACK(board)
        t.SetStart(a)
        t.SetEnd(b)
        t.SetWidth(mm(w))
        t.SetLayer(pcbnew.F_Cu)
        t.SetNet(nets[net])
        t.SetLocked(True)
        board.Add(t)
    # GPS RF path: module RF_IN -> DC-block cap -> u.FL centre -> bias inductor, about 50 ohm on JLCPCB's 4-layer stack
    fixed("GPS_RF", pad_xy("U18", "11"), pad_xy("C182", "1"), 0.35)
    fixed("GPS_ANT", pad_xy("C182", "2"), pad_xy("J17", "1"), 0.35)
    fixed("GPS_ANT", pad_xy("C182", "2"), pad_xy("L18", "2"), 0.35)
    # rev E: H-bridges - OUT lead into the tab, supply and ground leads up into their via pads
    for i, x in D.HB_X.items():
        u = f"U7{i}"
        fixed(f"HB{(i + 1) // 2}{'A' if i % 2 else 'B'}", pad_xy(u, "4"), VECTOR2I(pad_xy(u, "4").x, mm(D.HB_Y - 2.4)), 0.8)
        vs, gl = pad_xy(u, "7"), pad_xy(u, "1")
        fixed("VBAT", vs, VECTOR2I(vs.x, mm(D.HB_VS_Y[-1] + 0.7)), 0.8)
        fixed("GND", gl, VECTOR2I(gl.x, mm(D.HB_VS_Y[-1] + 0.7)), 0.8)
        for vx in (-5.3, -4.1):
            for vy in D.HB_VS_Y:
                add_via(board, vb, x + vx, vy)
                add_via(board, g, x - vx, vy)
    # rev E: battery FET gates - short stub to a via; the router joins the vias on the bottom layer
    for i in range(1, 7):
        gp = pad_xy(f"Q6{i}", "4")
        gx, gy = pcbnew.ToMM(gp.x), pcbnew.ToMM(gp.y)
        fixed("FET_G", gp, V(gx + 2.3, gy), 0.3)
        add_via(board, nets["FET_G"], gx + 2.3, gy)
    # BTS50010 middle lead (Vbb) straight into its own tab
    for u in ("U41", "U42"):
        lead = min((p for p in board.FindFootprintByReference(u).Pads() if p.GetNumber() == "4"), key=lambda q: q.GetPosition().x)
        tab = pad_xy(u, "4", biggest=True)
        fixed("VBAT", lead.GetPosition(), VECTOR2I(tab.x - mm(4.0), lead.GetPosition().y), 0.8)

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
    for text, x, y, size, rot in getattr(D, "BACK_LABELS", []):
        add_text(board, text, x, y, size, layer=pcbnew.B_SilkS, rot=rot)
    j4 = board.FindFootprintByReference("J4")
    for i, lab in enumerate(D.IO_PINS if j4 else []):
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
    txt = "".join(out)
    # keep every other net's tracks and vias out of the output copper (rev C: the router once ran two
    # input signals straight down through OUT4-OUT7, splitting them and putting logic under load current)
    keep = ""
    for i, ko in enumerate(getattr(D, "KEEPOUTS", [])):
        pl = as_poly(ko)
        kp = " ".join(f"{round(x * 1000)} {round(-y * 1000)}" for x, y in pl + [pl[0]])
        keep += "".join(f'    (keepout "ko{i}_{lay}" (polygon {lay} 0  {kp}))\n' for lay in ("F.Cu", "B.Cu"))
    j = txt.index("    (plane ")
    txt = txt[:j] + keep + txt[j:]
    open(path, "w").write(txt)
    print("removed", removed, "In2 GND plane(s) from the DSN; added output-copper keepouts")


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
            if not via_ok(board, x, y, net.GetNetCode()) or (name == "VBAT" and not inside_vbat_plane(x, y)):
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


def fanout(board, netnames=("GND", "VBAT"), only=None):
    """Give every top-side SMD pad on a plane net its own via (and stub) down to the planes.
    only: optional set of (ref, pad number) to limit it to (used after routing for pads left unconnected)."""
    nets = board.GetNetsByName()
    done = missing = 0
    for f in board.GetFootprints():
        for pad in f.Pads():
            name = pad.GetNetname()
            if name not in netnames or pad.GetAttribute() != pcbnew.PAD_ATTRIB_SMD or not pad.IsOnLayer(pcbnew.F_Cu):
                continue
            if only is not None and (f.GetReference(), pad.GetNumber()) not in only:
                continue
            if (f.GetReference() == "U1" and pad.GetNumber() == "41") or \
                    (f.GetReference() in PROFETS and pad.GetNumber() == "15") or \
                    (f.GetReference() == "U5" and pad.GetNumber() == "3" and pad.GetSize().x > mm(2)) or \
                    (f.GetReference() in ("U41", "U42") and pad.GetNumber() == "4") or f.GetReference() == "J17" or \
                    f.GetReference() in ("U71", "U72", "U73", "U74") or (f.GetReference().startswith("Q6") and pad.GetNumber() == "5"):
                continue  # exposed pads already have via arrays; HC tabs sit on the battery pour; u.FL shield joins the top pour
            c = pad.GetPosition()
            cx, cy = pcbnew.ToMM(c.x), pcbnew.ToMM(c.y)
            placed = False
            for r in (1.1, 1.4, 1.8, 2.3, 2.8, 3.4, 4.0, 4.6, 5.2):
                for ang in range(0, 360, 15):
                    x = cx + r * math.cos(math.radians(ang))
                    y = cy + r * math.sin(math.radians(ang))
                    if not via_ok(board, x, y, pad.GetNetCode()):
                        continue
                    if name == "VBAT" and not inside_vbat_plane(x, y):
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


def end_layers(board, code, P, layers=(pcbnew.F_Cu, pcbnew.B_Cu)):
    """Indexes into layers that a connection may leave point P on: the pad or via there, else the track ending there."""
    on = set()
    for f in board.GetFootprints():
        for pd in f.Pads():
            if pd.GetNetCode() == code and pd.HitTest(P):
                on |= {i for i, l in enumerate(layers) if pd.IsOnLayer(l)}
    for t in board.GetTracks():
        if t.GetNetCode() != code:
            continue
        if t.GetClass() == "PCB_VIA" and (t.GetStart() - P).EuclideanNorm() < mm(0.05):
            on |= {0, 1}
        elif t.GetClass() != "PCB_VIA" and t.GetLayer() in layers and \
                min((t.GetStart() - P).EuclideanNorm(), (t.GetEnd() - P).EuclideanNorm()) < mm(0.05):
            on.add(layers.index(t.GetLayer()))
    return on or {0, 1}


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
        la, lb = end_layers(board, net.GetNetCode(), A), end_layers(board, net.GetNetCode(), B)
        for li, layer in enumerate((pcbnew.F_Cu, pcbnew.B_Cu)):
            if done:
                break
            if li not in la or li not in lb:
                continue   # a straight path is only valid on a layer both ends are on
            for path in ([A, B], [A, VECTOR2I(A.x, B.y), B], [A, VECTOR2I(B.x, A.y), B]):
                segs = [seg_ok(board, net, p, q, layer) for p, q in zip(path, path[1:])]
                if all(segs):
                    done = segs
                    break
        if not done and 0 in la and 0 in lb:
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


def maze_route(board, net, A, B, margin=18.0, step=0.2, width=0.25, clr=0.2):
    """Grid A* on the two outer layers, for a connection the autorouter and repair() both missed.
    Obstacles are every other net's tracks, vias and pads (by bounding box, conservatively); zones refill around the result."""
    import heapq
    import numpy as np
    ax, ay, bx, by = (pcbnew.ToMM(v) for v in (A.x, A.y, B.x, B.y))
    x0, x1 = max(1.0, min(ax, bx) - margin), min(W - 1.0, max(ax, bx) + margin)
    y0, y1 = max(1.0, min(ay, by) - margin), min(H - 1.0, max(ay, by) + margin)
    # align the grid on A, so a path can leave a fine-pitch pin exactly along its centre line
    x0 = ax - math.ceil((ax - x0) / step) * step
    y0 = ay - math.ceil((ay - y0) / step) * step
    nx, ny = int((x1 - x0) / step) + 1, int((y1 - y0) / step) + 1
    gx, gy = np.meshgrid(x0 + np.arange(nx) * step, y0 + np.arange(ny) * step)
    layers = (pcbnew.F_Cu, pcbnew.B_Cu)
    track_bad = {l: np.zeros((ny, nx), bool) for l in layers}
    via_bad = np.zeros((ny, nx), bool)
    half = width / 2

    def capsule(mask, sx, sy, ex, ey, r):
        lo_x, hi_x = min(sx, ex) - r, max(sx, ex) + r
        lo_y, hi_y = min(sy, ey) - r, max(sy, ey) + r
        i0, i1 = max(0, int((lo_x - x0) / step)), min(nx, int((hi_x - x0) / step) + 2)
        j0, j1 = max(0, int((lo_y - y0) / step)), min(ny, int((hi_y - y0) / step) + 2)
        if i0 >= i1 or j0 >= j1:
            return
        px, py = gx[j0:j1, i0:i1], gy[j0:j1, i0:i1]
        dx, dy = ex - sx, ey - sy
        L = dx * dx + dy * dy
        t = np.clip(((px - sx) * dx + (py - sy) * dy) / L, 0, 1) if L > 0 else 0
        d = np.hypot(px - (sx + t * dx), py - (sy + t * dy))
        mask[j0:j1, i0:i1] |= d < r

    def box(mask, bb, r):
        lx, ty, rx, by_ = (pcbnew.ToMM(v) for v in (bb.GetLeft(), bb.GetTop(), bb.GetRight(), bb.GetBottom()))
        mask |= (gx > lx - r) & (gx < rx + r) & (gy > ty - r) & (gy < by_ + r)

    code = net.GetNetCode()
    for t in board.GetTracks():
        if t.GetNetCode() == code:
            continue
        s, e = t.GetStart(), t.GetEnd()
        sx, sy, ex, ey = (pcbnew.ToMM(v) for v in (s.x, s.y, e.x, e.y))
        w = pcbnew.ToMM(t.GetWidth()) / 2
        if t.GetClass() == "PCB_VIA":
            for l in layers:
                capsule(track_bad[l], sx, sy, sx, sy, w + clr + half)
            capsule(via_bad, sx, sy, sx, sy, w + 0.3 + 0.3)
        elif t.GetLayer() in layers:
            capsule(track_bad[t.GetLayer()], sx, sy, ex, ey, w + clr + half)
            capsule(via_bad, sx, sy, ex, ey, w + clr + 0.3)
    for f in board.GetFootprints():
        for pd in f.Pads():
            if pd.GetNetCode() == code and code > 0:
                continue
            bb = pd.GetBoundingBox()
            on = [l for l in layers if pd.IsOnLayer(l)]
            r_pad = max(clr, 0.27) if pd.GetDrillSize().x > 0 else clr    # holes need 0.25 mm hole clearance
            for l in on:
                box(track_bad[l], bb, r_pad + half)
            if on or pd.GetDrillSize().x > 0:
                box(via_bad, bb, clr + 0.3 if on else 0.3 + 0.3)
    edge = (gx < 1.0) | (gx > W - 1.0) | (gy < 1.0) | (gy > H - 1.0)
    out = inside_out_grid(gx, gy) if not net.GetNetname().startswith("OUT") else np.zeros_like(edge)
    for l in layers:
        track_bad[l] |= edge | out
    via_bad |= edge | out | track_bad[pcbnew.F_Cu] | track_bad[pcbnew.B_Cu]

    def cell(x, y):
        return int(round((y - y0) / step)), int(round((x - x0) / step))
    start, goal = cell(ax, ay), cell(bx, by)

    def own_copper(P):
        """Cells (per layer) well inside the net's own copper at P: the pad or the track ending there."""
        m = {l: np.zeros((ny, nx), bool) for l in layers}
        for f in board.GetFootprints():
            for pd in f.Pads():
                if pd.GetNetCode() == code and pd.HitTest(P):
                    bb = pd.GetBoundingBox()
                    i0, i1 = max(0, int((pcbnew.ToMM(bb.GetLeft()) - x0) / step)), min(nx, int((pcbnew.ToMM(bb.GetRight()) - x0) / step) + 2)
                    j0, j1 = max(0, int((pcbnew.ToMM(bb.GetTop()) - y0) / step)), min(ny, int((pcbnew.ToMM(bb.GetBottom()) - y0) / step) + 2)
                    inset = mm(half + 0.02)
                    for jj in range(j0, j1):
                        for ii in range(i0, i1):
                            cx_, cy_ = x0 + ii * step, y0 + jj * step
                            # inside the real pad shape, with a track's half-width to spare in every direction
                            if all(pd.HitTest(V(cx_ + dx, cy_ + dy)) for dx, dy in ((0, 0), (half + 0.02, 0), (-half - 0.02, 0),
                                                                                    (0, half + 0.02), (0, -half - 0.02))):
                                for l in layers:
                                    if pd.IsOnLayer(l):
                                        m[l][jj, ii] = True
        for t in board.GetTracks():
            if t.GetNetCode() != code or t.GetClass() == "PCB_VIA" or t.GetLayer() not in layers:
                continue
            if min((t.GetStart() - P).EuclideanNorm(), (t.GetEnd() - P).EuclideanNorm()) < mm(0.05):
                s_, e_ = t.GetStart(), t.GetEnd()
                capsule(m[t.GetLayer()], pcbnew.ToMM(s_.x), pcbnew.ToMM(s_.y), pcbnew.ToMM(e_.x), pcbnew.ToMM(e_.y),
                        max(pcbnew.ToMM(t.GetWidth()) / 2 - half, 0.06))
        return m
    own_a, own_b = own_copper(A), own_copper(B)
    start_layers = sorted(end_layers(board, code, A))
    goal_layers = end_layers(board, code, B)
    # the endpoints' own copper is not an obstacle; the search may start and finish anywhere inside it
    for l in layers:
        track_bad[l] &= ~(own_a[l] | own_b[l])
        track_bad[l][start] = track_bad[l][start] and not (l in [layers[i] for i in start_layers])
    bad = [track_bad[l] for l in layers]
    VIA_COST = 30.0
    h = lambda j, k: math.hypot(j - goal[0], k - goal[1])
    seeds = [(j, k, li) for li in range(2) for j, k in zip(*np.nonzero(own_a[layers[li]]))]
    if not seeds:
        seeds = [(start[0], start[1], li) for li in start_layers]
    goal_cells = {(j, k, li) for li in range(2) for j, k in zip(*np.nonzero(own_b[layers[li]]))}
    if not goal_cells:
        goal_cells = {(goal[0], goal[1], li) for li in goal_layers}
    openq = [(h(j, k), 0.0, j, k, li, None) for j, k, li in seeds]
    came, best = {}, {}
    for _, g, j, k, li, _p in openq:
        best[(j, k, li)] = 0.0
    heapq.heapify(openq)
    found = None
    while openq:
        f_, g, j, k, li, prev = heapq.heappop(openq)
        key = (j, k, li)
        if key in came:
            continue
        came[key] = prev
        if key in goal_cells:
            found = key
            break
        moves = [(j + dj, k + dk, li, math.hypot(dj, dk)) for dj in (-1, 0, 1) for dk in (-1, 0, 1) if dj or dk]
        if not via_bad[j, k]:
            moves.append((j, k, 1 - li, VIA_COST))
        for nj, nk, nl, c in moves:
            if not (0 <= nj < ny and 0 <= nk < nx) or bad[nl][nj, nk]:
                continue
            ng = g + c
            if ng < best.get((nj, nk, nl), 1e18):
                best[(nj, nk, nl)] = ng
                heapq.heappush(openq, (ng + h(nj, nk), ng, nj, nk, nl, key))
    if not found:
        return False
    path = []
    while found:
        path.append(found)
        found = came[found]
    path.reverse()
    pts = [(float(x0 + k * step), float(y0 + j * step), int(l)) for j, k, l in path]   # first/last points lie on own copper
    # split into one run per layer, place vias where the layer changes, drop points on straight lines
    runs, vias = [[pts[0]]], 0
    for p in pts[1:]:
        if p[2] != runs[-1][-1][2]:
            near = any(t.GetClass() == "PCB_VIA" and t.GetNetCode() == code and (t.GetPosition() - V(p[0], p[1])).EuclideanNorm() < mm(0.6)
                       for t in board.GetTracks())
            if not near:                   # an overlapping via of the same net already joins the layers
                add_via(board, net, p[0], p[1])
                vias += 1
            runs.append([p])
        else:
            runs[-1].append(p)
    added = []
    for run in runs:
        keep = [run[0]]
        for a_, b_, c_ in zip(run, run[1:], run[2:]):
            if abs((b_[0] - a_[0]) * (c_[1] - b_[1]) - (b_[1] - a_[1]) * (c_[0] - b_[0])) > 1e-6:
                keep.append(b_)
        keep.append(run[-1])
        added += list(zip(keep, keep[1:]))
    for (xa, ya, la), (xb, yb, _) in added:
        if math.hypot(xb - xa, yb - ya) < 1e-6:
            continue
        t = pcbnew.PCB_TRACK(board)
        t.SetStart(V(xa, ya))
        t.SetEnd(V(xb, yb))
        t.SetWidth(pcbnew.FromMM(width))
        t.SetLayer(layers[la])
        t.SetNet(net)
        board.Add(t)
    print(f"   maze-routed {net.GetNetname()}: {len(added)} segments, {vias} vias")
    return True


def remove_overlaps(board):
    """rev F: the router's output once had a signal crossing a supply track on the same layer (a short). Find copper
    overlaps between different nets and delete the signal-side segment; repair()/maze_leftovers() reconnect it."""
    power = set(getattr(D, "POWER_NETS", [])) | {"+5V", "+3V3", "VIN_LOG", "5V_OUT", "5V_F", "+3V3_GPS", "SW", "VBUS"}
    cell = mm(3)
    grid = {}
    items = [t for t in board.GetTracks() if t.GetClass() != "PCB_VIA"]
    for t in items:
        bb = t.GetBoundingBox()
        for gx in range(bb.GetLeft() // cell, bb.GetRight() // cell + 1):
            for gy in range(bb.GetTop() // cell, bb.GetBottom() // cell + 1):
                grid.setdefault((gx, gy, t.GetLayer()), []).append(t)
    doomed = set()
    for key, lst in grid.items():
        for i in range(len(lst)):
            for j in range(i + 1, len(lst)):
                a, b_ = lst[i], lst[j]
                if a.GetNetCode() == b_.GetNetCode():
                    continue
                if a.GetEffectiveShape(a.GetLayer()).Collide(b_.GetEffectiveShape(b_.GetLayer()), mm(0.05)):
                    loser = b_ if a.GetNetname() in power else a
                    doomed.add(loser.m_Uuid.AsString())
    for v in [t for t in board.GetTracks() if t.GetClass() == "PCB_VIA"]:
        for t in items:
            if t.GetNetCode() != v.GetNetCode() and t.GetBoundingBox().Intersects(v.GetBoundingBox()) and \
                    v.GetEffectiveShape(t.GetLayer()).Collide(t.GetEffectiveShape(t.GetLayer()), mm(0.05)):
                doomed.add((t if t.GetNetname() not in power else v).m_Uuid.AsString())
    losers = {t.GetNetname() for t in board.GetTracks() if t.m_Uuid.AsString() in doomed}
    # remove the whole route of each such signal (fragments left behind crowd the reroute), except locked pre-routes
    gone = [t for t in board.GetTracks() if t.GetNetname() in losers and not t.IsLocked()]
    for t in gone:
        board.Remove(t)
    if gone:
        print(f"   overlaps: {sorted(losers)} crossed other nets; removed its {len(gone)} track/via items for a clean reroute")


def plane_pads(board, rpt):
    """Pads on a plane net (VBAT, GND) that the router left unconnected get a via down to their plane."""
    import re
    only = set()
    for blk in re.split(r"\n(?=\[)", rpt):
        if blk.startswith("[unconnected_items]"):
            for ref_pad in re.findall(r"Pad (\S+) \[(?:VBAT|GND)\] of (\S+)", blk):
                only.add((ref_pad[1], ref_pad[0]))
    if only:
        print("   plane vias for", sorted(only))
        fanout(board, ("GND", "VBAT"), only=only)
    return bool(only)


def add_mount_holes(board, r_free=3.9):
    """rev F: extra M3 clamp holes where the routed board has room (no copper or part within r_free of the centre)."""
    import json
    cands = getattr(D, "MOUNT_CANDIDATES", [])
    used = []
    n = 1 + max(int(f.GetReference()[1:]) for f in board.GetFootprints() if f.GetReference()[:1] == "H" and f.GetReference()[1:].isdigit())
    for x, y in cands:
        c = V(x, y)
        R = mm(r_free)
        clear = all((t.GetStart() - c).EuclideanNorm() > R + t.GetWidth() // 2 and (t.GetEnd() - c).EuclideanNorm() > R + t.GetWidth() // 2
                    for t in board.GetTracks() if t.GetClass() == "PCB_VIA")
        if clear:
            for t in board.GetTracks():
                if t.GetClass() == "PCB_VIA":
                    continue
                s_, e_ = t.GetStart(), t.GetEnd()
                d = pcbnew.ToMM(_seg_dist(s_, e_, c))
                if d < r_free + pcbnew.ToMM(t.GetWidth()) / 2:
                    clear = False
                    break
        if clear:
            for f in board.GetFootprints():
                bb = f.GetCourtyard(pcbnew.F_CrtYd).BBox() if f.GetCourtyard(pcbnew.F_CrtYd).OutlineCount() else f.GetBoundingBox(False, False)
                bb.Inflate(mm(r_free - 0.5))
                if bb.Contains(c):
                    clear = False
                    break
        if clear and 4.0 <= x <= W - 4.0 and 4.0 <= y <= H - 2.5:
            h = pcbnew.FootprintLoad(f"{D.FP}/MountingHole.pretty", "MountingHole_3.2mm_M3")
            h.SetReference(f"H{n}")
            h.SetPosition(c)
            h.Reference().SetLayer(pcbnew.F_Fab)
            h.Value().SetVisible(False)
            board.Add(h)
            used.append((f"H{n}", x, y))
            n += 1
    holes = [(f.GetReference(), round(pcbnew.ToMM(f.GetPosition().x), 3), round(pcbnew.ToMM(f.GetPosition().y), 3))
             for f in board.GetFootprints() if f.GetReference()[:1] == "H" and f.GetReference()[1:].isdigit()]
    json.dump({"board_mm": [W, H], "m3_holes": holes}, open("mount_holes.json", "w"), indent=1)
    print(f"   mounting: {len(used)} extra M3 holes added, {len(holes)} in total -> mount_holes.json")


def _seg_dist(a, b, p):
    ax, ay, bx, by, px, py = a.x, a.y, b.x, b.y, p.x, p.y
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    return int(math.hypot(px - (ax + t * dx), py - (ay + t * dy)))


def drop_unused_gate_vias(board):
    """The battery FETs' gate stubs end in vias; remove any via the router didn't use on the bottom layer."""
    code = board.GetNetsByName()["FET_G"].GetNetCode()
    tracks = [t for t in board.GetTracks() if t.GetNetCode() == code]
    for v in [t for t in tracks if t.GetClass() == "PCB_VIA"]:
        p = v.GetPosition()
        used = any(t.GetClass() != "PCB_VIA" and t.GetLayer() == pcbnew.B_Cu and
                   min((t.GetStart() - p).EuclideanNorm(), (t.GetEnd() - p).EuclideanNorm()) < mm(0.05) for t in tracks)
        if not used:
            board.Remove(v)


def maze_leftovers(board, rpt):
    import re
    nets, n = board.GetNetsByName(), 0
    jobs = []
    for blk in re.split(r"\n(?=\[)", rpt):
        if not blk.startswith("[unconnected_items]"):
            continue
        pts = re.findall(r"@\(([\d.]+) mm, ([\d.]+) mm\): (?:Pad|Track|Via|PTH pad)[^\[]*\[([^\]]+)\]", blk)
        if len(pts) == 2 and pts[0][2] == pts[1][2] and pts[0][2] in nets:
            kinds = re.findall(r"\): (Pad|PTH pad|Track|Via)", blk)
            if len(kinds) == 2 and "Pad" in kinds[1] and "Pad" not in kinds[0]:
                pts = pts[::-1]          # start at the pad, so the grid lines up with a fine-pitch pin's centre line
            A, B = V(float(pts[0][0]), float(pts[0][1])), V(float(pts[1][0]), float(pts[1][1]))
            jobs.append((pts[0][2], A, B))
    # longest connections first: they need the most room, and a short hop can still squeeze in afterwards
    jobs.sort(key=lambda j: -(j[1] - j[2]).EuclideanNorm())
    for name, A, B in jobs:
        ok = False
        # widen the search window, then use a finer grid at the board's real minimum clearance (0.13 mm rule)
        for margin, step, clr in ((18.0, 0.2, 0.2), (45.0, 0.2, 0.2), (400.0, 0.25, 0.22), (30.0, 0.1, 0.18),
                                  (10.0, 0.1, 0.15), (20.0, 0.05, 0.14), (400.0, 0.2, 0.2)):
            ok = maze_route(board, nets[name], A, B, margin=margin, step=step, clr=clr)
            if ok:
                break
        n += ok
        if not ok:
            print(f"   maze router found no path for {name}")
    return n


def tidy_silk(board, rpt):
    """Silkscreen clean-up after routing: references that collide with copper or other silk go to the
    assembly (F.Fab) layer, and the J4 pin labels move clear of the connector outline."""
    import re
    refs = set(re.findall(r"Reference '([^']+)'", "\n".join(b for b in re.split(r"\n(?=\[)", rpt) if b.startswith("[silk"))))
    for f in board.GetFootprints():
        if f.GetReference() in refs:
            f.Reference().SetLayer(pcbnew.F_Fab)
    labels = {lab.replace("INPUT", "IN").replace("5V_OUT", "5V") for lab in D.IO_PINS}
    # sealed connectors: their footprint outline runs past the board edge (the connector overhangs it); keep that
    # part of the outline on the assembly layer instead of the silkscreen
    for f in board.GetFootprints():
        if f.GetReference() in ("J20", "J21", "J22", "J23"):
            for g in f.GraphicalItems():
                if g.GetLayer() == pcbnew.F_SilkS and pcbnew.ToMM(g.GetBoundingBox().GetLeft()) < 0.6:
                    g.SetLayer(pcbnew.F_Fab)
    # board labels: move the text, not the footprints
    for d in board.GetDrawings():
        if d.GetClass() == "PCB_TEXT":
            for text, x, y, size, rot in D.LABELS:
                if d.GetText() == text and d.GetLayer() == pcbnew.F_SilkS:
                    d.SetPosition(V(x, y))
    j4 = board.FindFootprintByReference("J4")
    if j4 is None:
        return len(refs)
    cy = pcbnew.ToMM(j4.GetPosition().y)
    pys = sorted({round(pcbnew.ToMM(p.GetPosition().y), 2) for p in j4.Pads()})
    for d in board.GetDrawings():
        if d.GetClass() == "PCB_TEXT" and d.GetText() in labels:
            pos = d.GetPosition()
            y = pcbnew.ToMM(pos.y)
            if abs(y - cy) < 8 and pys[0] - 4 < y < pys[-1] + 4:
                ny = pys[0] - 4.6 if y < (pys[0] + pys[-1]) / 2 else pys[-1] + 4.6
                d.SetPosition(VECTOR2I(pos.x, mm(ny)))
    return len(refs)


def stitch(board):
    g = board.GetNetsByName()["GND"]
    vb = board.GetNetsByName()["VBAT"]
    count = {"GND": 0, "VBAT": 0, "OUT": 0}
    # output bands: grid of vias so top and bottom copper share the current
    def grid_in(poly, net, pitch=2.4, margin=1.0):
        xs, ys = [p[0] for p in poly], [p[1] for p in poly]
        on = board.GetNetsByName()[net]
        y = min(ys) + margin
        while y < max(ys) - margin:
            x = min(xs) + margin
            while x < max(xs) - margin:
                inside = all(_in_poly(x + dx, y + dy, poly) for dx, dy in ((0, 0), (margin, 0), (-margin, 0), (0, margin), (0, -margin)))
                if inside and via_ok(board, x, y, on.GetNetCode()):
                    add_via(board, on, x, y)
                    count["OUT"] += 1
                x += pitch
            y += pitch
    for k, poly in OUT_POLY.items():
        grid_in(poly, f"OUT{k}")
    # rev D: high-current outputs
    for k, (x0, y0, x1, y1) in getattr(D, "HC_OUT", {}).items():
        on = board.GetNetsByName()[f"OUT{k}"]
        y = y0 + 1.2
        while y < y1 - 0.8:
            x = x0 + 1.2
            while x < x1 - 0.8:
                if via_ok(board, x, y, on.GetNetCode()):
                    add_via(board, on, x, y)
                    count["OUT"] += 1
                x += 2.2
            y += 2.2
    # rev E: H-bridge outputs and the battery side of the FETs
    for net, r in getattr(D, "HB_OUT", {}).items():
        grid_in(as_poly(r), net, pitch=2.2)
    vin = board.GetNetsByName()["VBAT_IN"]
    x0, y0, x1, y1 = D.VBIN_RECT
    y = y0 + 1.5
    while y < y1 - 1.0:
        x = x0 + 1.5
        while x < x1 - 1.0:
            if via_ok(board, x, y, vin.GetNetCode()):
                add_via(board, vin, x, y)
                count["VBAT"] += 1
            x += 3.0
        y += 3.0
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
    holes = [(pcbnew.ToMM(f.GetPosition().x), pcbnew.ToMM(f.GetPosition().y)) for f in board.GetFootprints()
             if f.GetReference()[:1] == "H" and f.GetReference()[1:].isdigit()]
    # ground stitching over the whole board
    y = 2.0
    while y < H - 1.5:
        x = 2.0
        while x < W - 1.5:
            vr = D.VBIN_RECT
            in_vbin = (vr[0] - 0.8 < x < vr[2] + 0.8 and vr[1] - 0.8 < y < vr[3] + 0.8) or x < 17.0 or \
                any(math.hypot(x - hx, y - hy) < 2.6 for hx, hy in holes)
            if not inside_vbat(x, y) and not inside_out(x, y) and not in_vbin and via_ok(board, x, y, g.GetNetCode()):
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


def inside_vbat_plane(x, y):
    """Inside the inner-2 battery plane (rev E: it covers more than the bottom-layer battery copper)."""
    poly = getattr(D, "VBAT_IN2", D.VBAT_B)
    return all(_in_poly(x + dx, y + dy, poly) for dx, dy in ((0, 0), (0.8, 0), (-0.8, 0), (0, 0.8), (0, -0.8)))


_KEEP_PATHS = None


def keep_paths():
    global _KEEP_PATHS
    if _KEEP_PATHS is None:
        from matplotlib.path import Path
        _KEEP_PATHS = [Path(as_poly(k) + [as_poly(k)[0]]) for k in getattr(D, "KEEPOUTS", [])]
    return _KEEP_PATHS


def inside_out(x, y):
    """Inside output copper or another router keep-out (output copper, HC outputs, H-bridges, battery tabs)."""
    return any(p.contains_point((x, y), radius=1.0) or p.contains_point((x, y), radius=-1.0) for p in keep_paths())


def inside_out_grid(gx, gy):
    """Vectorised inside_out for the maze router."""
    import numpy as np
    pts = np.column_stack([gx.ravel(), gy.ravel()])
    m = np.zeros(len(pts), bool)
    for p in keep_paths():
        m |= p.contains_points(pts, radius=1.0) | p.contains_points(pts, radius=-1.0)
    return m.reshape(gx.shape)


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


def set_in2_vbat(board):
    """Re-apply design.VBAT_IN2 to the inner-2 battery zone (the outline can change after routing)."""
    for z in board.Zones():
        if z.GetLayer() == pcbnew.In2_Cu and z.GetNetname() == "VBAT":
            o = z.Outline()
            o.RemoveAllContours()
            o.NewOutline()
            for x, y in D.VBAT_IN2:
                o.Append(mm(x), mm(y))


def battery_pad_vias(board):
    """Battery pads that sit over the inner-2 battery plane but off the top-layer battery copper, with no battery via
    nearby, get one (rev E: the H-bridge bulk capacitors were joined to each other but not to the plane)."""
    vb = board.GetNetsByName()["VBAT"].GetNetCode()
    vias = [t.GetPosition() for t in board.GetTracks() if t.GetClass() == "PCB_VIA" and t.GetNetCode() == vb]
    tabs = getattr(D, "TABS", None)
    only = set()
    for f in board.GetFootprints():
        for pd in f.Pads():
            if pd.GetNetCode() != vb or pd.GetAttribute() != pcbnew.PAD_ATTRIB_SMD or f.GetReference() in ("U41", "U42"):
                continue
            x, y = pcbnew.ToMM(pd.GetPosition().x), pcbnew.ToMM(pd.GetPosition().y)
            if not inside_vbat_plane(x, y) or (tabs and tabs[0] <= x <= tabs[2] and tabs[1] <= y <= tabs[3]):
                continue
            if any((v - pd.GetPosition()).EuclideanNorm() < mm(6) for v in vias):
                continue
            only.add((f.GetReference(), pd.GetNumber()))
    if only:
        print("   battery plane vias for", sorted(only))
        fanout(board, ("VBAT",), only=only)


def finish():
    board = pcbnew.LoadBoard(PCB)
    set_in2_vbat(board)
    n_t, n_v = import_ses(board, f"{NAME}.ses")
    print(f"SES import: {n_t} track segments, {n_v} vias")
    remove_overlaps(board)
    pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    if repair(board, drc_items(board, "drc_repair.rpt")):
        pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    battery_pad_vias(board)
    pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    for _ in range(3):
        if not plane_pads(board, drc_items(board, "drc_repair1b.rpt")):
            break
        pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    if maze_leftovers(board, drc_items(board, "drc_repair2.rpt")):
        pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    drop_unused_gate_vias(board)
    add_mount_holes(board)
    widen(board)
    c = stitch(board)
    print("stitching vias:", c)
    filler = pcbnew.ZONE_FILLER(board)
    filler.Fill(board.Zones())
    for _ in range(3):
        if not island_vias(board):
            break
        filler.Fill(board.Zones())
    n = tidy_silk(board, drc_items(board, "drc_silk.rpt"))
    print("moved", n, "references to the assembly layer; J4 labels moved clear of the connector")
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
