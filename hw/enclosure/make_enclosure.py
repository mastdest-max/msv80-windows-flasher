"""Enclosure for the M50 PMU rev F: SendCutSend cut files + a mounting map.

Outputs (all in this folder):
  base_plate.dxf            6061-T6, 0.250" (6.35 mm)  - cut file, layer CUT only
  cover_flat.dxf            5052-H32, 0.080" (2.03 mm) - flat pattern of the bent lid, layer CUT only
  cover_bends_reference.dxf the cover's bend lines (reference only; enter bends in SendCutSend's uploader)
  mounting_map.svg / .png   top view: where the board, thermal pads, screws and windows go
  enclosure_summary.json    the numbers the README quotes

Reads, at run time: ../pmu-rev-f/mount_holes.json and the routed board if it exists (else the placed board).
Re-run after any board change:  python3 hw/enclosure/make_enclosure.py
"""
import json
import math
import os
import sys

import ezdxf
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Circle, Polygon, Rectangle

HERE = os.path.dirname(os.path.abspath(__file__))
BOARD_DIR = os.path.join(HERE, "..", "pmu-rev-f")
sys.path.insert(0, BOARD_DIR)
import pcbnew  # noqa: E402

_cwd = os.getcwd()
os.chdir(BOARD_DIR)
import design as D  # noqa: E402
os.chdir(_cwd)

# ------------------------------------------------------------------ inputs
routed = os.path.join(BOARD_DIR, "m50-pmu-rev-f-routed.kicad_pcb")
placed = os.path.join(BOARD_DIR, "m50-pmu-rev-f.kicad_pcb")
BOARD_FILE = routed if os.path.exists(routed) else placed
board = pcbnew.LoadBoard(BOARD_FILE)
mh = json.load(open(os.path.join(BOARD_DIR, "mount_holes.json")))
BW, BH = mh["board_mm"]
M3_HOLES = [(r, x, y) for r, x, y in mh["m3_holes"]]
mm = pcbnew.ToMM

# ------------------------------------------------------------------ geometry constants
T_PLATE = 6.35          # 0.250" 6061-T6
T_COVER = 2.032         # 0.080" 5052-H32
MARGIN = 21.0           # plate margin around the board: room for the M6 corner bolts and the lid flange screws
PW, PH = BW + 2 * MARGIN, BH + 2 * MARGIN
OX, OY = MARGIN, MARGIN  # board origin on the plate (plate coords: origin top-left, y down)
GAP = 4.0               # board edge to cover inner wall
INNER_H = 50.0          # cover inside height (plate top to lid underside)
FLANGE = 14.0           # cover flange width (outward, screws to the plate margin)
MIN_BRIDGE = 3.5        # SendCutSend fiber-laser guide: min hole / bridge about 50 % of thickness -> 3.2 mm at 0.250"
CLEAR = 2.0             # window clearance around through-hole pads
STUD_WIN = 14.0         # round window under each M5 stud (nut + ring terminal)
STUDS = ("J1", "J6", "J12", "J13")
# SendCutSend 0.080" 5052 bend data: their blog example uses K = 0.43 and an inside radius of 0.050" (1.27 mm).
# Their published tables disagree slightly (K 0.43-0.48); check the live bending calculator before ordering.
K = 0.43
R_IN = 1.27
BA = math.pi / 2 * (R_IN + K * T_COVER)          # bend allowance, 90 deg
OSSB = R_IN + T_COVER
BD = 2 * OSSB - BA                                # bend deduction per 90 deg bend


def P(x, y):
    """Board coords -> plate coords."""
    return x + OX, y + OY


# ------------------------------------------------------------------ through-hole windows in the base plate
def tht_windows():
    """One rectangle per footprint around its through-hole pads (studs get a round window)."""
    rects, circles = [], []
    for f in board.GetFootprints():
        ref = f.GetReference()
        if ref[:1] == "H" and ref[1:].isdigit():
            continue                                   # mounting holes are clamp screws, not pins
        pads = [p for p in f.Pads() if p.GetAttribute() in (pcbnew.PAD_ATTRIB_PTH, pcbnew.PAD_ATTRIB_NPTH)]
        if not pads:
            continue
        if ref in STUDS:
            c = f.GetPosition()
            circles.append((ref, *P(mm(c.x), mm(c.y)), STUD_WIN / 2))
            continue
        x0 = min(mm(p.GetPosition().x) - mm(max(p.GetSize().x, p.GetDrillSize().x)) / 2 for p in pads) - CLEAR
        x1 = max(mm(p.GetPosition().x) + mm(max(p.GetSize().x, p.GetDrillSize().x)) / 2 for p in pads) + CLEAR
        y0 = min(mm(p.GetPosition().y) - mm(max(p.GetSize().y, p.GetDrillSize().x)) / 2 for p in pads) - CLEAR
        y1 = max(mm(p.GetPosition().y) + mm(max(p.GetSize().y, p.GetDrillSize().x)) / 2 for p in pads) + CLEAR
        rects.append([ref, *P(x0, y0), *P(x1, y1), (*P(x0 + CLEAR, y0 + CLEAR), *P(x1 - CLEAR, y1 - CLEAR))])
    # merge windows that come closer than the minimum bridge
    merged = True
    while merged:
        merged = False
        for i in range(len(rects)):
            for j in range(i + 1, len(rects)):
                a, b = rects[i], rects[j]
                if a[1] - MIN_BRIDGE < b[3] and b[1] - MIN_BRIDGE < a[3] and a[2] - MIN_BRIDGE < b[4] and b[2] - MIN_BRIDGE < a[4]:
                    pa, pb = a[5], b[5]
                    rects[i] = [a[0] + "+" + b[0], min(a[1], b[1]), min(a[2], b[2]), max(a[3], b[3]), max(a[4], b[4]),
                                (min(pa[0], pb[0]), min(pa[1], pb[1]), max(pa[2], pb[2]), max(pa[3], pb[3]))]
                    rects.pop(j)
                    merged = True
                    break
            if merged:
                break
    return rects, circles


WIN_RECTS, WIN_CIRCLES = tht_windows()


def pull_in_windows(holes, r_hole):
    """Where a clamp hole sits closer than MIN_BRIDGE to a window, move that window edge in (keeping at least
    0.8 mm clearance to the pins)."""
    for w in WIN_RECTS:
        px0, py0, px1, py1 = w[5]
        for (hx, hy) in holes:
            for _ in range(2):
                dx = max(w[1] - hx, 0, hx - w[3])
                dy = max(w[2] - hy, 0, hy - w[4])
                if math.hypot(dx, dy) - r_hole >= MIN_BRIDGE:
                    break
                need = MIN_BRIDGE + r_hole
                if hx < w[1] and dy == 0:
                    w[1] = min(hx + need, px0 - 0.8)
                elif hx > w[3] and dy == 0:
                    w[3] = max(hx - need, px1 + 0.8)
                elif hy < w[2]:
                    w[2] = min(hy + need, py0 - 0.8)
                elif hy > w[4]:
                    w[4] = max(hy - need, py1 + 0.8)
                else:
                    break

# ------------------------------------------------------------------ plate holes
CAR_HOLES = [(7.5, 7.5), (PW - 7.5, 7.5), (7.5, PH - 7.5), (PW - 7.5, PH - 7.5)]   # M6 to the car: 6.5 mm
WALL_OUT = MARGIN - GAP - T_COVER                       # cover wall outer face, from the plate edge
FL_MID = WALL_OUT - (R_IN + T_COVER + FLANGE) / 2       # centre of the flange's flat part (after its bend), from the plate edge
# the left wall has notches for the three sealed connectors; keep lid screws in the gaps between them
SC_NOTCH = {r: (y0 - 8.7, y0 + 36.7) for r, y0 in D.SC_Y0.items()}   # shroud span along the edge, board y, +1 mm
lid_left = [(SC_NOTCH["J20"][1] + SC_NOTCH["J21"][0]) / 2, (SC_NOTCH["J21"][1] + SC_NOTCH["J22"][0]) / 2]
LID_HOLES = []
for xb in (55.0, 95.0, 135.0, 175.0):                   # top and bottom flanges (clear of the USB-C notch)
    LID_HOLES += [(OX + xb, FL_MID), (OX + xb, PH - FL_MID)]
for yb in (28.0, 76.0, 124.0, 172.0):                   # right flange
    LID_HOLES.append((PW - FL_MID, OY + yb))
for yb in lid_left:                                     # left flange: only between the connector notches
    LID_HOLES.append((FL_MID, OY + yb))
LID_TAP = 4.2                                           # M5 tap drill in the plate (SendCutSend tapping: M5x0.8)
LID_CLR = 5.5                                           # M5 clearance in the cover flange
M3_CLR = 3.4


def check_spacing():
    global OUTLINE
    from shapely.geometry import Point, Polygon as SP, box as SB
    OUTLINE = SP(plate_outline_cached)
    """Report any two plate cuts closer than MIN_BRIDGE (and cuts too close to the plate edge)."""
    feats = [("M3 " + r, *P(x, y), M3_CLR / 2) for r, x, y in M3_HOLES]
    feats += [("car", x, y, 3.25) for x, y in CAR_HOLES] + [("lid", x, y, LID_TAP / 2) for x, y in LID_HOLES]
    feats += [(f"stud {r}", x, y, rr) for r, x, y, rr in WIN_CIRCLES]
    issues = []

    def rect_dist(r, x, y):
        dx = max(r[1] - x, 0, x - r[3])
        dy = max(r[2] - y, 0, y - r[4])
        return math.hypot(dx, dy)
    for i, a in enumerate(feats):
        for b in feats[i + 1:]:
            d = math.hypot(a[1] - b[1], a[2] - b[2]) - a[3] - b[3]
            if d < MIN_BRIDGE:
                issues.append(f"{a[0]} / {b[0]}: {d:.1f} mm")
        for r in WIN_RECTS:
            d = rect_dist(r, a[1], a[2]) - a[3]
            if d < MIN_BRIDGE:
                issues.append(f"{a[0]} / window {r[0]}: {d:.1f} mm")
        edge = OUTLINE.exterior.distance(Point(a[1], a[2])) - a[3]
        if edge < MIN_BRIDGE:
            issues.append(f"{a[0]} / plate edge: {edge:.1f} mm")
    for i, a in enumerate(WIN_RECTS):
        for b in WIN_RECTS[i + 1:]:
            dx = max(a[1] - b[3], b[1] - a[3], 0)
            dy = max(a[2] - b[4], b[2] - a[4], 0)
            if max(dx, dy) < MIN_BRIDGE and math.hypot(dx, dy) < MIN_BRIDGE:
                issues.append(f"window {a[0]} / window {b[0]}")
        edge = OUTLINE.exterior.distance(SB(a[1], a[2], a[3], a[4]))
        if edge < MIN_BRIDGE:
            issues.append(f"window {a[0]} / plate edge: {edge:.1f} mm")
    return issues


def plate_outline():
    """Plate outline (plate coords): rounded rectangle with relief notches in the left margin under the three
    sealed connectors (room for the mating plug's skirt) and in the top margin under the USB-C plug."""
    from shapely.geometry import box as SB
    g = SB(3, 3, PW - 3, PH - 3).buffer(3, 16)
    for (y0, y1) in SC_NOTCH.values():
        g = g.difference(SB(-1, OY + y0, OX - 1.5, OY + y1))
    g = g.difference(SB(OX + 36.0 - 7.0, -1, OX + 36.0 + 7.0, OY - 1.5))
    # a pin window that would leave less than MIN_BRIDGE to the outline becomes part of the notch instead
    for w in list(WIN_RECTS):
        wb = SB(w[1], w[2], w[3], w[4])
        if g.exterior.distance(wb) < MIN_BRIDGE:
            g = g.difference(wb.union(SB(w[1], -1, w[3], w[2] + 0.1)) if w[2] < OY else wb)
            WIN_RECTS.remove(w)
            MERGED.append(w[0])
    return list(g.exterior.coords)[:-1]


MERGED = []


# ------------------------------------------------------------------ DXF helpers (DXF is y-up: flip)
def new_doc():
    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.MM
    doc.header["$INSUNITS"] = 4
    return doc


def rounded_rect(msp, x0, y0, x1, y1, r, layer, H):
    """Closed polyline with corner radius r (plate coords, y down -> DXF y up)."""
    b = math.tan(math.radians(90) / 4)          # bulge for a 90 deg arc
    pts = [(x0 + r, y0, 0), (x1 - r, y0, b), (x1, y0 + r, 0), (x1, y1 - r, b), (x1 - r, y1, 0), (x0 + r, y1, b),
           (x0, y1 - r, 0), (x0, y0 + r, b)]
    msp.add_lwpolyline([(x, H - y, 0, 0, -bb) for x, y, bb in pts], format="xyseb", close=True, dxfattribs={"layer": layer})


def rect(msp, x0, y0, x1, y1, layer, H, r=0.8):
    if r > 0:
        rounded_rect(msp, x0, y0, x1, y1, min(r, (x1 - x0) / 2.01, (y1 - y0) / 2.01), layer, H)
    else:
        msp.add_lwpolyline([(x0, H - y0), (x1, H - y0), (x1, H - y1), (x0, H - y1)], close=True, dxfattribs={"layer": layer})


def circle(msp, x, y, r, layer, H):
    msp.add_circle((x, H - y), r, dxfattribs={"layer": layer})


# ------------------------------------------------------------------ 1. base plate
def make_plate():
    doc = new_doc()
    doc.layers.add("CUT", color=7)
    msp = doc.modelspace()
    global plate_outline_cached
    plate_outline_cached = plate_outline()
    msp.add_lwpolyline([(x, PH - y) for x, y in plate_outline_cached], close=True, dxfattribs={"layer": "CUT"})
    for _, x, y in M3_HOLES:
        circle(msp, *P(x, y), M3_CLR / 2, "CUT", PH)
    for x, y in CAR_HOLES:
        circle(msp, x, y, 6.5 / 2, "CUT", PH)
    for x, y in LID_HOLES:
        circle(msp, x, y, LID_TAP / 2, "CUT", PH)
    for _, x0, y0, x1, y1, _ in WIN_RECTS:
        rect(msp, x0, y0, x1, y1, "CUT", PH, r=1.0)
    for _, x, y, r in WIN_CIRCLES:
        circle(msp, x, y, r, "CUT", PH)
    doc.saveas(os.path.join(HERE, "base_plate.dxf"))


# ------------------------------------------------------------------ 2. cover flat pattern
# Cover inside = board + GAP on every side. Sides: N (top edge of the board, y=0), S (bottom), W (left), E (right).
CI_X, CI_Y = BW + 2 * GAP, BH + 2 * GAP                 # inside length / width
CO_X, CO_Y = CI_X + 2 * T_COVER, CI_Y + 2 * T_COVER     # outside
CO_H = INNER_H + T_COVER                                 # wall outside height (plate to lid top)
# flat lengths (outside mold line minus bend deductions)
# Bend-line layout along one axis (flat pattern, outward from the centre):
#   top panel flat length  = CO - 2*OSSB          (between the two top bends' tangent lines)
#   each top bend          = BA
#   wall flat length       = CO_H - OSSB - OSSB_f (top bend and flange bend)
#   flange bend            = BA
#   flange flat length     = FLANGE + T_COVER - OSSB
TOP_FLAT_X = CO_X - 2 * OSSB
TOP_FLAT_Y = CO_Y - 2 * OSSB
WALL_FLAT = CO_H - 2 * OSSB
FL_FLAT = FLANGE - OSSB            # flange tip is FLANGE from the wall's outer face


def cover_axis(top_flat):
    """Positions (from the flat pattern's centre) of: top-panel edge, wall start, wall end, flange start, flange tip."""
    a = top_flat / 2
    b = a + BA                      # end of the top bend = start of the wall's flat
    c = b + WALL_FLAT               # end of the wall's flat
    d = c + BA                      # end of the flange bend = start of the flange's flat
    e = d + FL_FLAT                 # flange tip
    return a, b, c, d, e


def make_cover():
    """Hat-shaped lid as a flat pattern: top panel, 4 walls (up bends), 4 outward flanges (down bends)."""
    from shapely.geometry import Point, box as SB
    from shapely.ops import unary_union
    ax = cover_axis(TOP_FLAT_X)      # along x (W/E walls)
    ay = cover_axis(TOP_FLAT_Y)      # along y (N/S walls)
    hx, hy = ax[0], ay[0]            # half sizes of the top panel's flat
    fl_inset = FLANGE + 2.0          # flanges stop short of each wall end -> open corners for the M6 car bolts
    rel = T_COVER + R_IN             # corner relief radius at the bend intersections

    def z_to_flat(z, axis):
        """Height above the plate (0 = plate, CO_H = lid top) -> distance from the pattern centre along that axis."""
        a, b, c, d, e = axis
        frac = (z - OSSB) / (CO_H - 2 * OSSB)
        return c - frac * (c - b)

    shape = unary_union([
        SB(-hx, -ay[2], hx, ay[2]),                       # top + N/S bends + N/S walls
        SB(-ax[2], -hy, ax[2], hy),                       # W/E bends + W/E walls
        SB(-hx + fl_inset, ay[2], hx - fl_inset, ay[4]),  # S flange (incl. its bend)
        SB(-hx + fl_inset, -ay[4], hx - fl_inset, -ay[2]),
        SB(ax[2], -hy + fl_inset, ax[4], hy - fl_inset),  # E flange
        SB(-ax[4], -hy + fl_inset, -ax[2], hy - fl_inset),
    ])
    for sx in (-1, 1):                                    # bend relief at the 4 inside corners
        for sy in (-1, 1):
            shape = shape.difference(Point(sx * hx, sy * hy).buffer(rel, 32))

    def notch(side, a0, a1, ztop):
        """Slot open at the wall's bottom edge (through the flange) so the cover lowers over a connector."""
        axis = ay if side in ("N", "S") else ax
        near, far = z_to_flat(ztop, axis), axis[4] + 1.0
        if side in ("N", "S"):
            s = -1 if side == "N" else 1
            u0, u1 = a0 - BW / 2, a1 - BW / 2
            return SB(u0, min(s * near, s * far), u1, max(s * near, s * far))
        s = -1 if side == "W" else 1
        u0, u1 = a0 - BH / 2, a1 - BH / 2
        return SB(min(s * near, s * far), u0, max(s * near, s * far), u1)

    def on_wall(side, along_board, z):
        if side in ("N", "S"):
            return along_board - BW / 2, z_to_flat(z, ay) * (-1 if side == "N" else 1)
        return z_to_flat(z, ax) * (-1 if side == "W" else 1), along_board - BH / 2

    board_top = 1.0 + 1.6            # thermal pad + board thickness above the plate
    notches = []
    # left wall: the three AMPSEAL shrouds (header body assumed to rise 20 mm above the board, +1 mm clearance)
    for r, (y0, y1) in SC_NOTCH.items():
        notches.append(("W", y0, y1, board_top + 21.0, r))
    # top wall: USB-C (J5 at board x = 36): 14 mm wide, 10 mm high
    notches.append(("N", 36.0 - 7.0, 36.0 + 7.0, 10.0, "USB-C"))
    for side, a0, a1, zt, _ in notches:
        shape = shape.difference(notch(side, a0, a1, zt))
    if shape.geom_type != "Polygon":
        shape = max(shape.geoms, key=lambda q: q.area)

    holes = []   # (x, y, r, label) in flat coords
    holes += [(*on_wall("N", 62.0, 30.0), 6.5 / 2, "SMA GPS"), (*on_wall("N", 76.0, 30.0), 6.5 / 2, "SMA Wi-Fi")]
    for yb, d, lab in ((32.0, 25.5, "M25 outputs 1-8"), (70.0, 25.5, "M25 HC1+HC2 (2-hole insert)"),
                       (105.0, 20.5, "M20 battery")):
        holes.append((*on_wall("E", yb, 27.0), d / 2, lab))
    for xb, d, lab in ((68.5, 20.5, "M20 GND"), (96.5, 20.5, "M20 H-bridges"), (152.5, 25.5, "M25 outputs 9-16"),
                       (30.0, 12.3, "M12 breather")):
        holes.append((*on_wall("S", xb, 30.0 if "breather" in lab else 27.0), d / 2, lab))
    flange_mid_x, flange_mid_y = (ax[3] + ax[4]) / 2, (ay[3] + ay[4]) / 2
    for x, y in LID_HOLES:
        bx, by = x - OX, y - OY
        if by < -GAP:
            holes.append((bx - BW / 2, -flange_mid_y, LID_CLR / 2, "M5"))
        elif by > BH + GAP:
            holes.append((bx - BW / 2, flange_mid_y, LID_CLR / 2, "M5"))
        elif bx < -GAP:
            holes.append((-flange_mid_x, by - BH / 2, LID_CLR / 2, "M5"))
        else:
            holes.append((flange_mid_x, by - BH / 2, LID_CLR / 2, "M5"))
    # every hole must sit inside the outline with a bridge to the edge
    inner = shape.buffer(-MIN_BRIDGE)
    bad = [lab for x, y, r, lab in holes if not inner.buffer(0).contains(Point(x, y).buffer(r - MIN_BRIDGE / 2))]

    minx, miny, maxx, maxy = shape.bounds

    def to_dxf(x, y):                # flat coords (y down, centred) -> DXF (y up, origin at the pattern's corner)
        return (x - minx, maxy - y)
    doc = new_doc()
    doc.layers.add("CUT", color=7)
    msp = doc.modelspace()
    msp.add_lwpolyline([to_dxf(x, y) for x, y in list(shape.exterior.coords)[:-1]], close=True, dxfattribs={"layer": "CUT"})
    for x, y, r, _ in holes:
        msp.add_circle(to_dxf(x, y), r, dxfattribs={"layer": "CUT"})
    doc.saveas(os.path.join(HERE, "cover_flat.dxf"))

    # bend lines (reference only): centre of each bend zone
    ref = new_doc()
    ref.layers.add("BEND", color=1)
    ref.layers.add("OUTLINE", color=8)
    ref.layers.add("TEXT", color=3)
    rm = ref.modelspace()
    rm.add_lwpolyline([to_dxf(x, y) for x, y in list(shape.exterior.coords)[:-1]], close=True, dxfattribs={"layer": "OUTLINE"})
    bends = []
    for s in (-1, 1):
        bends.append(((-hx, s * (ay[0] + BA / 2)), (hx, s * (ay[0] + BA / 2)), "90 UP (wall)"))
        bends.append(((-hx + fl_inset, s * (ay[2] + BA / 2)), (hx - fl_inset, s * (ay[2] + BA / 2)), "90 DOWN (flange)"))
        bends.append(((s * (ax[0] + BA / 2), -hy), (s * (ax[0] + BA / 2), hy), "90 UP (wall)"))
        bends.append(((s * (ax[2] + BA / 2), -hy + fl_inset), (s * (ax[2] + BA / 2), hy - fl_inset), "90 DOWN (flange)"))
    for a, b, lab in bends:
        rm.add_line(to_dxf(*a), to_dxf(*b), dxfattribs={"layer": "BEND"})
        t = rm.add_text(lab, dxfattribs={"layer": "TEXT", "height": 3.5})
        t.set_placement(to_dxf((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))
    ref.saveas(os.path.join(HERE, "cover_bends_reference.dxf"))

    # preview of the flat pattern for the README
    fig, axc = plt.subplots(figsize=(10, 10 * (maxy - miny) / (maxx - minx)))
    xs, ys = shape.exterior.xy
    axc.fill(xs, ys, fc="#cfd5dc", ec="#222", lw=1)
    for x, y, r, lab in holes:
        axc.add_patch(Circle((x, y), r, fc="white", ec="#c00"))
        if lab != "M5":
            axc.text(x, y + r + 2, lab, ha="center", va="top", fontsize=6.5)
    for a, b, lab in bends:
        axc.plot([a[0], b[0]], [a[1], b[1]], color="#06c", ls="--", lw=0.9)
    for side, a0, a1, zt, lab in notches:
        xw, yw = on_wall(side, (a0 + a1) / 2, zt / 2)
        axc.text(xw, yw, lab + "\nnotch", ha="center", va="center", fontsize=6.5, rotation=90 if side in ("W", "E") else 0)
    axc.text(0, 0, "TOP (outside face up)", ha="center", va="center", fontsize=10)
    axc.set_aspect("equal")
    axc.invert_yaxis()
    axc.axis("off")
    axc.set_title(f"Cover flat pattern {maxx - minx:.0f} x {maxy - miny:.0f} mm, 0.080\" 5052-H32 - dashed = bend lines", fontsize=9)
    fig.tight_layout()
    fig.savefig(os.path.join(HERE, "cover_flat_preview.png"), dpi=130)
    return (maxx - minx, maxy - miny), holes, notches, bends, bad


# ------------------------------------------------------------------ 3. mounting map
def courtyards():
    out = []
    for f in board.GetFootprints():
        c = f.GetCourtyard(pcbnew.F_CrtYd)
        if c.OutlineCount():
            o = c.Outline(0)
            pts = [P(mm(o.CPoint(i).x), mm(o.CPoint(i).y)) for i in range(o.PointCount())]
            out.append((f.GetReference(), pts))
    return out


def pad_areas():
    """Thermal pad rectangles (plate coords) under the hot parts, trimmed clear of the pin windows."""
    def box(refs, grow=2.0):
        xs, ys = [], []
        for r in refs:
            f = board.FindFootprintByReference(r)
            if f is None:
                continue
            c = f.GetCourtyard(pcbnew.F_CrtYd)
            bb = c.BBox() if c.OutlineCount() else f.GetBoundingBox(False, False)
            xs += [mm(bb.GetLeft()), mm(bb.GetRight())]
            ys += [mm(bb.GetTop()), mm(bb.GetBottom())]
        return [*P(min(xs) - grow, min(ys) - grow), *P(max(xs) + grow, max(ys) + grow)]
    areas = {
        "outputs 1-8": box([f"U2{k}" for k in range(1, 9)]),
        "outputs 9-16": box([f"U3{k}" for k in range(1, 9)]),
        "HC switches + battery FETs": box(["U41", "U42"] + [f"Q6{i}" for i in range(1, 7)]),
        "H-bridges": box([f"U7{i}" for i in range(1, 5)]),
        "logic supply": box(["U5"]),
    }
    # trim: shrink each pad area away from any window it overlaps (keep 2 mm off the windows)
    obst = [(x0 - 2, y0 - 2, x1 + 2, y1 + 2) for _, x0, y0, x1, y1, _ in WIN_RECTS]
    obst += [(x - r - 2, y - r - 2, x + r + 2, y + r + 2) for _, x, y, r in WIN_CIRCLES]
    for name, a in areas.items():
        for (ox0, oy0, ox1, oy1) in obst:
            if a[0] < ox1 and ox0 < a[2] and a[1] < oy1 and oy0 < a[3]:
                # cut off the side with the smallest loss
                cands = [(ox0 - a[0], (a[0], a[1], ox0, a[3])), (a[2] - ox1, (ox1, a[1], a[2], a[3])),
                         (oy0 - a[1], (a[0], a[1], a[2], oy0)), (a[3] - oy1, (a[0], oy1, a[2], a[3]))]
                cands = [c for c in cands if c[1][2] - c[1][0] > 3 and c[1][3] - c[1][1] > 3]
                if cands:
                    a = list(max(cands, key=lambda c: (c[1][2] - c[1][0]) * (c[1][3] - c[1][1]))[1])
        areas[name] = a
    return areas


def make_map(cover):
    areas = pad_areas()
    fig, axp = plt.subplots(figsize=(12, 12 * PH / PW + 0.6))
    axp.add_patch(Polygon(plate_outline_cached, closed=True, fc="#d9dde3", ec="#333", lw=1.5))
    # cover footprint (inner wall) and flange
    wo = WALL_OUT
    axp.add_patch(Rectangle((wo, wo), PW - 2 * wo, PH - 2 * wo, fill=False, ec="#2a6", lw=1.2, ls="--"))
    axp.add_patch(Rectangle((OX, OY), BW, BH, fc="#2f6b3a", ec="#174d22", lw=1.2, alpha=0.85))
    for ref, pts in courtyards():
        axp.add_patch(Polygon(pts, closed=True, fill=False, ec="#c9d6c9", lw=0.4))
    for name, (x0, y0, x1, y1) in areas.items():
        axp.add_patch(Rectangle((x0, y0), x1 - x0, y1 - y0, fc="#e0a030", ec="#b06a00", alpha=0.55, hatch="///", lw=1))
        axp.text((x0 + x1) / 2, (y0 + y1) / 2, "PAD\n" + name, ha="center", va="center", fontsize=6.5, color="#4a2a00",
                 weight="bold")
    for name, x0, y0, x1, y1, _ in WIN_RECTS:
        axp.add_patch(Rectangle((x0, y0), x1 - x0, y1 - y0, fc="white", ec="#c00", lw=0.9))
        axp.text((x0 + x1) / 2, (y0 + y1) / 2, name, ha="center", va="center", fontsize=5.5, color="#a00", rotation=90 if y1 - y0 > x1 - x0 else 0)
    for name, x, y, r in WIN_CIRCLES:
        axp.add_patch(Circle((x, y), r, fc="white", ec="#c00", lw=0.9))
        axp.text(x, y, name, ha="center", va="center", fontsize=6, color="#a00")
    for ref, x, y in M3_HOLES:
        px, py = P(x, y)
        axp.add_patch(Circle((px, py), M3_CLR / 2, fc="#111", ec="#111"))
        axp.text(px + 2.4, py - 2.0, ref, fontsize=5.5, color="#111")
    for x, y in CAR_HOLES:
        axp.add_patch(Circle((x, y), 3.25, fc="#00f", ec="#00f"))
        axp.text(x, y + 6, "M6\ncar", ha="center", va="top", fontsize=6, color="#00a")
    for x, y in LID_HOLES:
        axp.add_patch(Circle((x, y), LID_TAP / 2, fc="#666", ec="#666"))
    # connector labels on the edges
    for name, (x, y), rot in (("J20 INPUTS (sealed)", (OX - 1.5, OY + D.SC_Y0["J20"] + 14), 90),
                              ("J21 SENSORS / CAN (sealed)", (OX - 1.5, OY + D.SC_Y0["J21"] + 14), 90),
                              ("J22 INJECTORS / LOW-SIDE (sealed)", (OX - 1.5, OY + D.SC_Y0["J22"] + 14), 90),
                              ("J2 outputs 1-8", (OX + BW + 1.5, OY + 33), 90), ("USB-C", (OX + 36, OY - 1.5), 0),
                              ("J14 H-bridges", (OX + 96.5, OY + BH + 2.5), 0), ("J10 outputs 9-16", (OX + 152.5, OY + BH + 2.5), 0)):
        axp.text(x, y, name, ha="center", va="center", fontsize=7.5, rotation=rot, color="#000", weight="bold")
    # scale bar
    axp.plot([10, 60], [PH + 6, PH + 6], color="k", lw=2)
    axp.text(35, PH + 9, "50 mm", ha="center", va="top", fontsize=8)
    axp.set_xlim(-6, PW + 6)
    axp.set_ylim(PH + 12, -8)
    axp.set_aspect("equal")
    axp.axis("off")
    axp.set_title(f"M50 PMU rev F - base plate {PW:.0f} x {PH:.0f} mm (6.35 mm 6061): board, thermal pads, screws, pin windows",
                  fontsize=10)
    legend = [Rectangle((0, 0), 1, 1, fc="#2f6b3a"), Rectangle((0, 0), 1, 1, fc="#e0a030", hatch="///"),
              Rectangle((0, 0), 1, 1, fc="white", ec="#c00"), Circle((0, 0), 1, fc="#111"), Circle((0, 0), 1, fc="#00f"),
              Circle((0, 0), 1, fc="#666"), Rectangle((0, 0), 1, 1, fill=False, ec="#2a6", ls="--")]
    axp.legend(legend, ["board (top view)", "insulating thermal pad", "pin window (cut through)", "M3 clamp screw",
                        "M6 car mount", "M5 lid screw (tapped)", "cover wall"], loc="upper center",
               bbox_to_anchor=(0.5, -0.01), ncol=4, fontsize=8, frameon=False)
    fig.tight_layout()
    fig.savefig(os.path.join(HERE, "mounting_map.svg"))
    fig.savefig(os.path.join(HERE, "mounting_map.png"), dpi=140)
    return areas


def main():
    pull_in_windows([P(x, y) for _, x, y in M3_HOLES], M3_CLR / 2)
    make_plate()
    cover = make_cover()
    areas = make_map(cover)
    issues = check_spacing()
    summary = {
        "board_file": os.path.basename(BOARD_FILE),
        "plate_mm": [round(PW, 2), round(PH, 2), T_PLATE],
        "cover_inside_mm": [round(CI_X, 2), round(CI_Y, 2), INNER_H],
        "cover_flat_mm": [round(cover[0][0], 1), round(cover[0][1], 1)],
        "m3_holes": len(M3_HOLES), "car_holes": len(CAR_HOLES), "lid_holes": len(LID_HOLES),
        "rect_windows": len(WIN_RECTS), "stud_windows": len(WIN_CIRCLES), "windows_merged_into_edge_notches": MERGED,
        "bend": {"K": K, "inside_radius_mm": R_IN, "bend_allowance_mm": round(BA, 3), "bend_deduction_mm": round(BD, 3)},
        "thermal_pad_areas_mm": {k: [round(v, 1) for v in a] for k, a in areas.items()},
        "spacing_issues": issues,
        "cover_holes_too_close_to_edge": cover[4],
        "cover_holes": len(cover[1]), "cover_notches": [n[4] for n in cover[2]],
    }
    json.dump(summary, open(os.path.join(HERE, "enclosure_summary.json"), "w"), indent=1)
    print(json.dumps({k: v for k, v in summary.items() if k != "thermal_pad_areas_mm"}, indent=1))


if __name__ == "__main__":
    main()
