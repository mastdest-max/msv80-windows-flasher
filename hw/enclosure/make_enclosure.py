"""Sealed (IP67-style) enclosure for the M50 PMU rev F: SendCutSend cut files, drawings and a check report.

Design: one welded aluminium tub (floor + 4 walls + an outward lid flange all round), a flat lid on a silicone
sponge gasket, and a flat heat-spreader plate inside that carries the board.
  - The three AMPSEAL 23 headers seal straight onto the tub's LEFT wall with their own silicone flange gaskets,
    through TE's recommended panel cutouts, held by TE's 4 thread-forming screws each.
  - Power wires leave through IP68 cable glands, the antennas through IP67 bulkheads; a membrane vent stops the
    box breathing water in through its seals as it heats and cools.
  - Nothing goes through the floor except 8 PEM flush-head studs (press-fit, sealed with a drop of sealant).
  - Assembly: the board + spreader are lowered in SLIDE mm to the right of their final place, then slid left so
    the header shrouds pass through the left wall (slotted spreader holes allow it).

Sources for the connector numbers (all in mm):
  TE customer drawing C-776087 rev E12 (header 776087 / 1-776087, 23 pos, right angle), sheets 1-2
  TE application specification 114-16016 rev S3, figures 13a, 14 and 15

Outputs (this folder):
  tub_flat.dxf               5052-H32 0.080" flat pattern, layer CUT only (upload this)
  tub_bends_reference.dxf    same + BEND lines, bend directions, hardware and weld notes (reference only)
  lid.dxf                    5052-H32 0.080", flat
  spreader_plate.dxf         6061-T6 0.250", flat, M3 holes to be tapped
  lid_gasket.dxf             closed-cell silicone sponge 1/8" (3.2 mm), cut by a gasket shop or by hand
  *.png                      previews and drawings
  enclosure_summary.json     every position and check result

Re-run after any board change:  python3 hw/enclosure/make_enclosure.py
"""
import json
import math
import os
import sys

import ezdxf
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import Circle as MCircle, Polygon as MPoly, Rectangle  # noqa: E402
from shapely.geometry import LineString, Point, Polygon as SP, box as SB  # noqa: E402
from shapely.ops import unary_union  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
# Which board: python3 make_enclosure.py [pmu-rev-f | pmu-rev-g | input-module-rev-a]   (default pmu-rev-f)
BOARDS = {
    "pmu-rev-f": dict(pcb="m50-pmu-rev-f", rev="F", title="M50 PMU rev F", headers=("J20", "J21", "J22"), dy=0.0,
                      antennas=(("U1", 30.0), ("J17", 52.0)), studs=("J1", "J6", "J12", "J13"), power=True, pigtail=200),
    "pmu-rev-g": dict(pcb="m50-pmu-rev-g", rev="G", title="M50 PMU rev G", headers=("J23", "J20", "J21", "J22"), dy=64.5,
                      # the radio parts sit 64.5 mm further from the front wall than on rev F: 300 mm pigtails
                      antennas=(("U1", 30.0), ("J17", 52.0)), studs=("J1", "J6", "J12", "J13"), power=True, pigtail=300),
    "input-module-rev-a": dict(pcb="m50-inmod-rev-a", rev="A", title="M50 input module rev A", headers=("J20",), dy=0.0,
                               antennas=(), studs=(), power=False),
}
BOARD_KEY = sys.argv[1] if len(sys.argv) > 1 else "pmu-rev-f"
BC = BOARDS[BOARD_KEY]
BOARD_DIR = os.path.join(HERE, "..", BOARD_KEY)
sys.path.insert(0, BOARD_DIR)
import pcbnew  # noqa: E402

_cwd = os.getcwd()
os.chdir(BOARD_DIR)
import design as D  # noqa: E402,F401
os.chdir(_cwd)

board = pcbnew.LoadBoard(os.path.join(BOARD_DIR, BC["pcb"] + "-routed.kicad_pcb"))
REV = BC["rev"]
TITLE = BC["title"]
PKG = os.path.join(BOARD_DIR, "sendcutsend")             # everything to order, for this board revision
# rev F keeps its images next to this script (older docs link them); other boards write straight into reference/
IMG = HERE if BOARD_KEY == "pmu-rev-f" else os.path.join(PKG, "reference")
REF = os.path.join(PKG, "reference")
os.makedirs(REF, exist_ok=True)
mh = json.load(open(os.path.join(BOARD_DIR, "mount_holes.json")))
BW, BH = mh["board_mm"]
M3_HOLES = [(r, x, y) for r, x, y in mh["m3_holes"]]
mm = pcbnew.ToMM

# ================================================================== sheet metal (SendCutSend 5052-H32 0.080")
IN = 25.4
T = 0.080 * IN                 # 0.080"
# SendCutSend's own bending specs for 5052 .080" (sendcutsend.com/bending-calculator, "bend specs" table):
# K .48, bend deduction .116" at 90 deg, effective bend radius .038", die width .472", min formed flange .313"
R_IN = 0.038 * IN
K = 0.48
BA = math.pi / 2 * (R_IN + K * T)       # bend allowance, 90 deg
OSSB = R_IN + T                         # outside set-back
assert abs((2 * OSSB - BA) - 0.116 * IN) < 0.01, "bend deduction must match SendCutSend's .116 in"
HALF_DIE = 0.472 * IN / 2               # cut features at least half the die width from every bend centreline
MIN_FLANGE = 0.313 * IN
WELD_GAP = 0.15                         # butt gap left at each corner seam for the weld

# ================================================================== AMPSEAL 23 header, TE C-776087 E12 / 114-16016 S3
TE = {
    "cut_w": 44.25,       # panel cutout width 44.0-44.5 (C-776087 sheet 2)
    "cut_h": 24.45,       # panel cutout height 24.2-24.7 (sheet 2; 114-16016 fig. 14 says 24.8-25.2: the drawing wins, sec. 2.3)
    "cut_r": 6.70,        # corner radius 6.60-6.80
    "hole_d": 3.05,       # 4 x 3.00-3.30 (low end: widens TE's 1.6 mm web to the cutout a little)
    "top_pitch": 47.4,    # top screw pair (latch side, away from the PCB)
    "bot_pitch": 50.4,    # bottom screw pair (PCB side)
    "bot_above_cut": 5.0,  # bottom holes above the cutout's lower edge
    "row_pitch": 18.1,    # bottom to top screw rows
    "shroud_h": 23.6,     # shroud sits ON the PCB top surface and is 23.6 tall (sheet 1 front view + section A-A)
    "flange_w": 60.8, "flange_h": 32.1,
    "panel_to_tip": 19.3,  # panel inner face to shroud tip (section A-A)
    "flange_gap": 0.75,   # panel inner face to the flange's sealing face, silicone bead compressed (section A-A)
    "seal_to_row": 7.8,   # sealing face to the nearest pin row: 2.0 flange + 5.8 (section A-A)
    "row_to_edge": 5.5,   # nearest pin row to the PCB edge: 2.85 hole 0.5 behind row 2, 9.0 to the edge (fig. 13a)
    "panel_t": (2.0, 5.0),  # panel thickness; >2.0 needs a latch relief we can't machine, so 0.080" (2.03)
    "screw": "2.5 mm thread-forming (EJOT DELTA PT 25x10 or WN 5451 2.5x10), 0.6-0.8 N-m, cross pattern",
}
HDR_ZC = TE["shroud_h"] / 2                                    # cutout centre above the PCB top: 11.8
PANEL_TO_EDGE = TE["seal_to_row"] - TE["row_to_edge"] + TE["flange_gap"]   # wall inner face to PCB edge: 3.05

# ================================================================== stack-up and placement (box coords, mm)
# X: from the left wall's inner face to the right; Y: from the front wall's inner face toward the back;
# Z: up from the floor's top surface. Board coords map as X = XB0 + x, Y = YB0 + y.
T_SPREAD = 6.35                # 6061-T6 0.250"
PAD = 1.0                      # insulating thermal gap pad between spreader and board (as in rev F docs)
T_PCB = 1.6
Z_PCB = T_SPREAD + PAD + T_PCB  # board top surface
XB0 = PANEL_TO_EDGE
YB0 = 15.0                     # front strip: room for two spreader studs and nuts, clear of the floor bend
G_RIGHT = 25.0                 # wire bending room at the right (outputs 1-8, battery, 40 A studs); also the assembly slide
G_BACK = 25.0 if BC["power"] else 18.0   # and at the back (outputs 9-16, H-bridges, ground); the module only needs stud room
XIN = round(XB0 + BW + G_RIGHT, 2)
YIN = round(YB0 + BH + G_BACK, 2)
ZTF = 46.0                     # top of the lid flange above the floor top
FLW = 20.0                     # flange: wall inner face to flange edge
GASKET = (4.0, 10.0)           # lid gasket band, measured out from the wall inner faces (flat land starts at OSSB)
SCREW_D = 13.5                 # lid screws: wall inner face to hole centre (6.5 mm to the flange edge: S-M3-0 needs .250")
GASKET_COMPRESSED = 2.2        # 3.2 mm sponge at about 30 %
SLIDE = TE["panel_to_tip"] + 1.0   # sideways travel during assembly so the shroud tips clear the wall
SPREAD_X = (3.5, round(XB0 + BW + 3.0, 2))
SPREAD_Y = (1.5, round(YB0 + BH + 14.0, 2))
LW = (ZTF - OSSB) - R_IN       # flat wall length between the two bends
FL = FLW - OSSB                # flat flange length after its bend
U_L0, U_R0, V_F0, V_B0 = R_IN, XIN - R_IN, R_IN, YIN - R_IN   # floor's flat region in the flat pattern

# ================================================================== wall features (wall, along-wall coord, Z, kind, size)
# Gland holes: metric ISO thread + 0.5 (M12 12.5, M16 16.5, M20 20.5). Keep-out = locknut / gland body across corners.
GLAND = {"M12": (12.5, 18.0), "M16": (16.5, 24.0), "M20": (20.5, 30.0), "SMA": (6.5, 12.0)}
Z_GLAND = 24.0
DYB = BC["dy"]                 # rev G: the board is rev F with a 64.5 mm band added at the top, so its right-edge parts sit lower
if BC["power"]:
    WALL_FEATURES = [
        # right wall (X = XIN), along-wall coord = Y
        ("right", 36.0 + DYB, Z_GLAND, "M20", "outputs 1-4 (4-hole seal insert, 12 AWG)"),
        ("right", 70.0 + DYB, Z_GLAND, "M20", "outputs 5-8 (4-hole seal insert, 12 AWG)"),
        ("right", 104.0 + DYB, Z_GLAND, "M20", "battery + (single, 6-12 mm cable)"),
        ("right", 134.0 + DYB, Z_GLAND, "M16", "OUT17 / HC1 40 A (single, 8 AWG)"),
        ("right", 160.0 + DYB, Z_GLAND, "M16", "OUT18 / HC2 40 A (single, 8 AWG)"),
        # back wall (Y = YIN), along-wall coord = X
        ("back", 60.0, Z_GLAND, "M20", "ground (single, 6-12 mm cable)"),
        ("back", 100.0, Z_GLAND, "M20", "H-bridge 1A/1B/2A/2B (4-hole insert)"),
        ("back", 145.0, Z_GLAND, "M20", "outputs 9-12 (4-hole insert)"),
        ("back", 178.0, Z_GLAND, "M20", "outputs 13-16 (4-hole insert)"),
        # front wall (Y = 0), along-wall coord = X
        ("front", 30.0, 34.0, "SMA", f"Wi-Fi antenna bulkhead (RP-SMA, IP67, {BC.get('pigtail', 200)} mm u.FL pigtail)"),
        ("front", 52.0, 34.0, "SMA", f"GPS antenna bulkhead (SMA, IP67, {BC.get('pigtail', 200)} mm u.FL pigtail)"),
        ("front", 200.0, 30.0, "M12", "pressure-equalising vent (M12x1.5 membrane, IP67/IP68)"),
    ]
else:                          # input module: everything goes through its one sealed connector; only the vent
    WALL_FEATURES = [("right", round(YB0 + BH / 2, 1), 24.0, "M12", "pressure-equalising vent (M12x1.5 membrane, IP67/IP68)")]
# floor studs (PEM flush-head, press-fit): spreader hold-down M4 (pointing up), car mounting M5 (pointing down)
_SX = (50.0, 150.0) if BC["power"] else (35.0, round(XIN - 30.0, 1))
STUD_UP = [(_SX[0], 9.0), (_SX[1], 9.0), (_SX[0], round(YB0 + BH + 7.0, 2)), (_SX[1], round(YB0 + BH + 7.0, 2))]
STUD_DOWN = [(15.0, 15.0), (XIN - 15.0, 15.0), (15.0, YIN - 15.0), (XIN - 15.0, YIN - 15.0)]
# PEM hardware that SendCutSend stocks (sendcutsend.com/guidelines/hardware/catalog): hole H, minimum distance from the
# hole centre to a cut edge or to the bend allowance area (K/N), minimum centre-to-centre for the same SKU (M), inches
PEM = {"S-M3-0": (0.168, 0.250, 0.336), "FH-M4-12": (0.159, 0.283, 0.364), "FH-M5-12": (0.198, 0.283, 0.384)}
PEM_MM = {k: tuple(round(v * IN, 3) for v in t) for k, t in PEM.items()}


# ================================================================== geometry helpers
def headers():
    out = []
    for ref in BC["headers"]:
        f = board.FindFootprintByReference(ref)
        ys = [mm(p.GetPosition().y) for p in f.Pads() if p.GetNumber() in ("1", "8")]
        out.append((ref, f.GetValue(), YB0 + sum(ys) / 2))
    return out


HEADERS = headers()
Z_HDR = Z_PCB + HDR_ZC


def wall_uv(wall, a, z):
    s = z - R_IN
    return {"left": (U_L0 - BA - s, a), "right": (U_R0 + BA + s, a),
            "front": (a, V_F0 - BA - s), "back": (a, V_B0 + BA + s)}[wall]


def flange_uv(wall, a, d):
    t = d - OSSB
    return {"left": (U_L0 - 2 * BA - LW - t, a), "right": (U_R0 + 2 * BA + LW + t, a),
            "front": (a, V_F0 - 2 * BA - LW - t), "back": (a, V_B0 + 2 * BA + LW + t)}[wall]


def rrect_pts(cx, cy, w, h, r, n=10):
    """Rounded rectangle as a point list (for shapely and plots)."""
    pts = []
    for (qx, qy, a0) in ((cx + w / 2 - r, cy + h / 2 - r, 0), (cx - w / 2 + r, cy + h / 2 - r, 90),
                         (cx - w / 2 + r, cy - h / 2 + r, 180), (cx + w / 2 - r, cy - h / 2 + r, 270)):
        for i in range(n + 1):
            t = math.radians(a0 + 90 * i / n)
            pts.append((qx + r * math.cos(t), qy + r * math.sin(t)))
    return pts


# ================================================================== tub flat pattern
def tub_panels():
    g = WELD_GAP
    P = {
        "floor": SB(U_L0, V_F0, U_R0, V_B0),
        "bend floor-left": SB(U_L0 - BA, V_F0, U_L0, V_B0), "bend floor-right": SB(U_R0, V_F0, U_R0 + BA, V_B0),
        "bend floor-front": SB(U_L0, V_F0 - BA, U_R0, V_F0), "bend floor-back": SB(U_L0, V_B0, U_R0, V_B0 + BA),
        # left/right walls run the full outside depth; front/back walls butt between them (weld gap g)
        "wall left": SB(U_L0 - BA - LW, -T, U_L0 - BA, YIN + T),
        "wall right": SB(U_R0 + BA, -T, U_R0 + BA + LW, YIN + T),
        "wall front": SB(g, V_F0 - BA - LW, XIN - g, V_F0 - BA),
        "wall back": SB(g, V_B0 + BA, XIN - g, V_B0 + BA + LW),
        "bend left-flange": SB(U_L0 - 2 * BA - LW, -T, U_L0 - BA - LW, YIN + T),
        "bend right-flange": SB(U_R0 + BA + LW, -T, U_R0 + 2 * BA + LW, YIN + T),
        "bend front-flange": SB(g, V_F0 - 2 * BA - LW, XIN - g, V_F0 - BA - LW),
        "bend back-flange": SB(g, V_B0 + BA + LW, XIN - g, V_B0 + 2 * BA + LW),
        # flange ring: left/right flanges own the corner squares; front/back flanges reach into the bend corners
        "flange left": SB(U_L0 - 2 * BA - LW - FL, -FLW, U_L0 - 2 * BA - LW, YIN + FLW),
        "flange right": SB(U_R0 + 2 * BA + LW, -FLW, U_R0 + 2 * BA + LW + FL, YIN + FLW),
        "flange front": SB(-OSSB + g, V_F0 - 2 * BA - LW - FL, XIN + OSSB - g, V_F0 - 2 * BA - LW),
        "flange back": SB(-OSSB + g, V_B0 + 2 * BA + LW, XIN + OSSB - g, V_B0 + 2 * BA + LW + FL),
    }
    return P


PANELS = tub_panels()
FLAT_OUTLINE = unary_union(list(PANELS.values()))
BEND_LINES = [  # (label, (u0, v0, u1, v1), direction seen from the inside face)
    ("floor-left 90 UP", (U_L0 - BA / 2, V_F0, U_L0 - BA / 2, V_B0)),
    ("floor-right 90 UP", (U_R0 + BA / 2, V_F0, U_R0 + BA / 2, V_B0)),
    ("floor-front 90 UP", (U_L0, V_F0 - BA / 2, U_R0, V_F0 - BA / 2)),
    ("floor-back 90 UP", (U_L0, V_B0 + BA / 2, U_R0, V_B0 + BA / 2)),
    ("left flange 90 DOWN", (U_L0 - 1.5 * BA - LW, -T, U_L0 - 1.5 * BA - LW, YIN + T)),
    ("right flange 90 DOWN", (U_R0 + 1.5 * BA + LW, -T, U_R0 + 1.5 * BA + LW, YIN + T)),
    ("front flange 90 DOWN", (WELD_GAP, V_F0 - 1.5 * BA - LW, XIN - WELD_GAP, V_F0 - 1.5 * BA - LW)),
    ("back flange 90 DOWN", (WELD_GAP, V_B0 + 1.5 * BA + LW, XIN - WELD_GAP, V_B0 + 1.5 * BA + LW)),
]

# ---------------------------------------------------------------- features (flat coords) for the tub
FEATURES = []   # dicts: name, shape ('circle'|'rrect'), u, v, d | (w, h, r), panel, kind, note


def add_circle(name, uv, d, panel, kind, note="", sku=""):
    FEATURES.append({"name": name, "shape": "circle", "u": uv[0], "v": uv[1], "d": d, "panel": panel,
                     "kind": kind, "note": note, "sku": sku})


# TE header cutouts + screw holes on the left wall
for ref, val, yc in HEADERS:
    u, v = wall_uv("left", yc, Z_HDR)
    FEATURES.append({"name": f"{ref} cutout", "shape": "rrect", "u": u, "v": v,
                     "w": TE["cut_h"], "h": TE["cut_w"], "r": TE["cut_r"], "panel": "wall left", "kind": "TE cutout",
                     "note": f"{ref} {val}: 44.25 x 24.45 R6.7, centre Y {yc:.2f} Z {Z_HDR:.2f}"})
    z_bot = Z_HDR - TE["cut_h"] / 2 + TE["bot_above_cut"]
    z_top = z_bot + TE["row_pitch"]
    for s in (-1, 1):
        add_circle(f"{ref} screw top", wall_uv("left", yc + s * TE["top_pitch"] / 2, z_top), TE["hole_d"], "wall left", "TE screw")
        add_circle(f"{ref} screw bottom", wall_uv("left", yc + s * TE["bot_pitch"] / 2, z_bot), TE["hole_d"], "wall left", "TE screw")

for wall, a, z, kind, note in WALL_FEATURES:
    add_circle(f"{wall} {kind} @{a:g}", wall_uv(wall, a, z), GLAND[kind][0], f"wall {wall}", kind, note)


def lid_screws():
    """Lid screw positions (box X, Y) around the flange ring, at most 50 mm apart, corners included."""
    pts = []
    x0, x1, y0, y1 = -SCREW_D, XIN + SCREW_D, -SCREW_D, YIN + SCREW_D
    nx = math.ceil((x1 - x0) / 50.0)
    ny = math.ceil((y1 - y0) / 50.0)
    for i in range(nx + 1):
        x = x0 + (x1 - x0) * i / nx
        pts += [(x, y0), (x, y1)]
    for j in range(1, ny):
        y = y0 + (y1 - y0) * j / ny
        pts += [(x0, y), (x1, y)]
    return pts


LID_SCREWS = lid_screws()


def screw_flange(x, y):
    """Which flange a lid screw sits on, and its flange coords."""
    if x < 0:
        return "left", y, -x
    if x > XIN:
        return "right", y, x - XIN
    if y < 0:
        return "front", x, -y
    return "back", x, y - YIN


for (x, y) in LID_SCREWS:
    w, a, d = screw_flange(x, y)
    add_circle("lid screw PEM S-M3-0", flange_uv(w, a, d), PEM_MM["S-M3-0"][0], f"flange {w}", "PEM nut", sku="S-M3-0")

for (x, y) in STUD_UP:
    add_circle("spreader stud PEM FH-M4-12 (up)", (x, y), PEM_MM["FH-M4-12"][0], "floor", "PEM stud up", sku="FH-M4-12")
for (x, y) in STUD_DOWN:
    add_circle("mounting stud PEM FH-M5-12 (down)", (x, y), PEM_MM["FH-M5-12"][0], "floor", "PEM stud down", sku="FH-M5-12")


def feature_geom(f):
    if f["shape"] == "circle":
        return Point(f["u"], f["v"]).buffer(f["d"] / 2, 32)
    from shapely.geometry import Polygon
    return Polygon(rrect_pts(f["u"], f["v"], f["w"], f["h"], f["r"]))


# ================================================================== checks
def check_tub():
    issues = []
    panels = list(PANELS.items())
    for i, (na, a) in enumerate(panels):          # panels must not overlap in the flat (only touch)
        for nb, b in panels[i + 1:]:
            ov = a.intersection(b).area
            if ov > 1e-6:
                issues.append(f"flat overlap {na} / {nb}: {ov:.3f} mm2")
    bends = unary_union([p for n, p in PANELS.items() if n.startswith("bend")])
    for f in FEATURES:
        g = feature_geom(f)
        pan = PANELS[f["panel"]]
        if not pan.buffer(-T).contains(g):        # at least one material thickness to the panel edge
            issues.append(f"{f['name']}: closer than {T:.2f} mm to the edge of {f['panel']}")
        dist_bend = min(g.distance(LineString([(u0, v0), (u1, v1)])) for _, (u0, v0, u1, v1) in BEND_LINES)
        if dist_bend < HALF_DIE + 0.2:            # SendCutSend: cut features >= half the die width from each bend line
            issues.append(f"{f['name']}: {dist_bend:.1f} mm from a bend line (SendCutSend wants {HALF_DIE:.1f})")
        f["dist_bend"] = round(dist_bend, 2)
        if f.get("sku"):                          # hardware: K to any cut edge, N to the bend allowance area
            h, kn, mm_ = PEM_MM[f["sku"]]
            c = Point(f["u"], f["v"])
            others = [feature_geom(o) for o in FEATURES if o is not f]
            dk = min([FLAT_OUTLINE.exterior.distance(c)] + [c.distance(o) for o in others])
            dn = c.distance(bends)
            if dk < kn or dn < kn:
                issues.append(f"{f['name']}: centre {dk:.1f} mm from a cut edge, {dn:.1f} mm from a bend area (needs {kn:.1f})")
            for o in FEATURES:
                if o is not f and o.get("sku") == f["sku"] and Point(o["u"], o["v"]).distance(c) < mm_ - 1e-6:
                    issues.append(f"{f['name']}: closer than {mm_:.1f} mm to another {f['sku']}")
    for name, p in PANELS.items():                # SendCutSend minimum formed flange length
        if name.startswith("flange") or name.startswith("wall"):
            x0, y0, x1, y1 = p.bounds
            if min(x1 - x0, y1 - y0) + BA / 2 < MIN_FLANGE:
                issues.append(f"{name}: shorter than SendCutSend's minimum flange {MIN_FLANGE:.1f} mm")
    for i, fa in enumerate(FEATURES):             # web between holes >= thickness
        ga = feature_geom(fa)
        for fb in FEATURES[i + 1:]:
            d = ga.distance(feature_geom(fb))
            if d < T and {fa["kind"], fb["kind"]} != {"TE screw", "TE cutout"}:
                issues.append(f"{fa['name']} / {fb['name']}: web {d:.2f} mm")
    # TE screw to cutout webs are TE's own layout (about 1.7-2.1 mm); report them separately
    te_webs = []
    for fa in FEATURES:
        if fa["kind"] == "TE screw":
            te_webs.append(min(feature_geom(fa).distance(feature_geom(fb)) for fb in FEATURES if fb["kind"] == "TE cutout"))
    return issues, (round(min(te_webs), 2) if te_webs else None)


def check_inside():
    """3-D clearance checks inside the box (box coords)."""
    issues, notes = [], []
    # gland / bulkhead keep-outs: inside the wall's flat part, apart from each other
    for wall, a, z, kind, note in WALL_FEATURES:
        r = GLAND[kind][1] / 2
        span = YIN if wall in ("left", "right") else XIN
        if z - r < OSSB or z + r > ZTF - OSSB:
            issues.append(f"{wall} {kind} @{a}: nut keep-out Z {z - r:.1f}-{z + r:.1f} outside the flat wall ({OSSB:.1f}-{ZTF - OSSB:.1f})")
        if a - r < OSSB or a + r > span - OSSB:
            issues.append(f"{wall} {kind} @{a}: too close to a corner")
    same = {}
    for wall, a, z, kind, note in WALL_FEATURES:
        same.setdefault(wall, []).append((a, z, GLAND[kind][1] / 2))
    for wall, lst in same.items():
        for i, (a1, z1, r1) in enumerate(lst):
            for a2, z2, r2 in lst[i + 1:]:
                if math.hypot(a1 - a2, z1 - z2) < r1 + r2 + 1.0:
                    issues.append(f"{wall}: glands at {a1} and {a2} overlap (keep-outs)")
    # header flanges inside the wall, clear of the corners and the floor bend
    for ref, val, yc in HEADERS:
        y0, y1 = yc - TE["flange_w"] / 2, yc + TE["flange_w"] / 2
        z0, z1 = Z_HDR - TE["flange_h"] / 2, Z_HDR + TE["flange_h"] / 2
        if y0 < OSSB + 1 or y1 > YIN - OSSB - 1:
            issues.append(f"{ref}: flange Y {y0:.1f}-{y1:.1f} runs into a corner")
        if z0 < OSSB:
            issues.append(f"{ref}: flange bottom Z {z0:.1f} in the floor bend")
        if z1 > ZTF - OSSB:
            issues.append(f"{ref}: flange top Z {z1:.1f} in the flange bend")
        notes.append(f"{ref}: flange Y {y0:.1f}-{y1:.1f}, Z {z0:.1f}-{z1:.1f}; cutout Z {Z_HDR - TE['cut_h'] / 2:.2f}-{Z_HDR + TE['cut_h'] / 2:.2f}")
        # spreader stays clear of the flange (flange is 0.75-2.75 mm from the wall, spreader starts SPREAD_X[0])
        if z0 < T_SPREAD and SPREAD_X[0] < TE["flange_gap"] + 2.0:
            issues.append(f"{ref}: flange hits the spreader")
    # assembly slide: at the lowering position the board + spreader must fit, and the shroud tips clear the wall
    right_at_lower = max(XB0 + BW, SPREAD_X[1]) + SLIDE
    if right_at_lower > XIN - 0.5:
        issues.append(f"slide: board/spreader reach X {right_at_lower:.1f} at the lowering position, wall at {XIN}")
    notes.append(f"slide {SLIDE:.1f} mm: at the lowering position the right edge is {XIN - right_at_lower:.1f} mm from the right wall")
    # antenna pigtails: u.FL position on the board -> bulkhead on the front wall
    for ref, bulk in BC["antennas"]:
        f = board.FindFootprintByReference(ref)
        if ref == "U1":                                   # module u.FL sits at the antenna end (top edge) of the module
            bb = f.GetBoundingBox(False, False)
            ux, uy = XB0 + mm(bb.GetRight()) - 3.0, YB0 + mm(bb.GetTop()) + 2.0
        else:
            ux, uy = XB0 + mm(f.GetPosition().x), YB0 + mm(f.GetPosition().y)
        run = abs(ux - bulk) + uy + abs(34.0 - Z_PCB) + 30.0
        notes.append(f"{'Wi-Fi' if ref == 'U1' else 'GPS'} pigtail: about {run:.0f} mm needed (u.FL at X {ux:.0f}, Y {uy:.0f})")
        if run > BC.get("pigtail", 200):
            issues.append(f"{ref} pigtail needs {run:.0f} mm, more than {BC.get('pigtail', 200)} mm")
    # tallest parts under the lid
    lid_under = ZTF + GASKET_COMPRESSED
    tall = Z_HDR + TE["flange_h"] / 2
    notes.append(f"inside height floor to lid {lid_under:.1f} mm; header flange top {tall:.1f} mm")
    if tall > ZTF - OSSB:
        issues.append("header flange reaches the lid flange bend")
    # board components: tallest courtyard height is not in the board file; check the known tall parts instead
    notes.append(f"board top at Z {Z_PCB:.2f}; M5 studs + ring terminal + nut need about 20 mm -> Z {Z_PCB + 20:.1f}")
    # spreader studs sit outside the board
    for (x, y) in STUD_UP:
        inside = XB0 <= x <= XB0 + BW and YB0 <= y <= YB0 + BH
        if inside:
            issues.append(f"spreader stud at {x},{y} is under the board")
    return issues, notes


# ================================================================== DXF writers
def new_doc():
    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.MM
    doc.header["$INSUNITS"] = 4
    for name, color in (("CUT", 7), ("BEND", 1), ("NOTES", 3), ("HARDWARE", 5)):
        if name not in doc.layers:
            doc.layers.add(name, color=color)
    return doc


def add_shapely(msp, geom, layer):
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    for p in polys:
        msp.add_lwpolyline(list(p.exterior.coords)[:-1], close=True, dxfattribs={"layer": layer})   # no repeated end point
        for ring in p.interiors:
            msp.add_lwpolyline(list(ring.coords)[:-1], close=True, dxfattribs={"layer": layer})


def add_rrect(msp, cx, cy, w, h, r, layer):
    """Rounded rectangle with true arcs (bulges)."""
    b = math.tan(math.radians(90) / 4)
    x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2
    pts = [(x0 + r, y0, 0), (x1 - r, y0, b), (x1, y0 + r, 0), (x1, y1 - r, b), (x1 - r, y1, 0), (x0 + r, y1, b),
           (x0, y1 - r, 0), (x0, y0 + r, b)]
    msp.add_lwpolyline([(x, y, 0, 0, bb) for x, y, bb in pts], format="xyseb", close=True, dxfattribs={"layer": layer})


def write_tub():
    outline = unary_union(list(PANELS.values()))
    assert outline.geom_type == "Polygon" and not outline.interiors, "tub flat is not one piece"
    for ref_layers, path in ((False, os.path.join(PKG, "tub_flat.dxf")), (True, os.path.join(REF, "tub_bends_reference.dxf"))):
        doc = new_doc()
        msp = doc.modelspace()
        L0 = "0" if not ref_layers else "CUT"          # SendCutSend: every object on ONE layer in the upload file
        add_shapely(msp, outline, L0)
        for f in FEATURES:
            if f["shape"] == "circle":
                msp.add_circle((f["u"], f["v"]), f["d"] / 2, dxfattribs={"layer": L0})
            else:
                add_rrect(msp, f["u"], f["v"], f["w"], f["h"], f["r"], L0)
        for label, (u0, v0, u1, v1) in BEND_LINES:      # dashed line on each bend's centre line, edge to edge
            msp.add_line((u0, v0), (u1, v1), dxfattribs={"layer": L0 if not ref_layers else "BEND", "linetype": "DASHED"})
        if ref_layers:
            for label, (u0, v0, u1, v1) in BEND_LINES:
                msp.add_text(label, height=3.0, dxfattribs={"layer": "BEND"}).set_placement(
                    ((u0 + u1) / 2 + 2, (v0 + v1) / 2 + 2))
            for f in FEATURES:
                if f["kind"].startswith("PEM"):
                    msp.add_text(f["name"].split(" (")[0].replace("lid screw ", ""), height=1.6,
                                 dxfattribs={"layer": "HARDWARE"}).set_placement((f["u"] + 3, f["v"]))
            y = outline.bounds[1] - 8
            for line in NOTES_TUB:
                msp.add_text(line, height=3.0, dxfattribs={"layer": "NOTES"}).set_placement((outline.bounds[0], y))
                y -= 5
        doc.saveas(path)
    return outline


NOTES_TUB = [
    "TUB: 5052-H32 aluminium 0.080 in (2.03 mm). View = INSIDE face toward you.",
    "BENDS (dashed lines): 4 x floor-to-wall 90 UP (toward you), then 4 x wall-to-flange 90 DOWN (away). SendCutSend 5052 .080 specs.",
    "WELD (SendCutSend welding): all 4 vertical corner seams and all 4 flange corner seams, continuous, watertight;",
    "  close the corner relief gaps; grind the flange-top welds flush (the lid gasket sits there).",
    "HARDWARE: PEM S-M3-0 nuts in the 24 flange holes (.168 in), flush on the flange TOP (face toward you), body below;",
    "  PEM FH-M4-12 x4 (.159 in holes) threads UP into the box; PEM FH-M5-12 x4 (.198 in holes) threads DOWN, heads flush inside.",
    "Left wall: 3 x TE AMPSEAL 23 panel cutouts per TE C-776087 sheet 2 - do not powder coat the inside of that wall.",
]


def write_lid():
    doc = new_doc()
    msp = doc.modelspace()
    add_rrect(msp, XIN / 2, YIN / 2, XIN + 2 * FLW, YIN + 2 * FLW, 4.0, "0")
    for (x, y) in LID_SCREWS:
        msp.add_circle((x, y), 1.7, dxfattribs={"layer": "0"})            # M3 clearance 3.4
    doc.saveas(os.path.join(PKG, "lid.dxf"))


def write_gasket():
    doc = new_doc()
    msp = doc.modelspace()
    g0, g1 = GASKET
    add_rrect(msp, XIN / 2, YIN / 2, XIN + 2 * g1, YIN + 2 * g1, g1, "CUT")
    add_rrect(msp, XIN / 2, YIN / 2, XIN + 2 * g0, YIN + 2 * g0, g0, "CUT")
    doc.saveas(os.path.join(REF, "lid_gasket.dxf"))


# ---------------------------------------------------------------- spreader plate (6061-T6 0.250")
STUD_WIN = 14.0
STUDS_BOARD = BC["studs"]
CLEAR = 2.0
MIN_BRIDGE = 3.5


def tht_windows():
    """Pin windows under every through-hole part (box coords): the pins stick out ~2.4 mm below the board."""
    rects, circles = [], []
    for f in board.GetFootprints():
        ref = f.GetReference()
        if ref[:1] == "H" and ref[1:].isdigit():
            continue
        pads = [p for p in f.Pads() if p.GetAttribute() in (pcbnew.PAD_ATTRIB_PTH, pcbnew.PAD_ATTRIB_NPTH)]
        if not pads:
            continue
        if ref in STUDS_BOARD:
            c = f.GetPosition()
            circles.append((ref, XB0 + mm(c.x), YB0 + mm(c.y), STUD_WIN / 2))
            continue
        x0 = min(mm(p.GetPosition().x) - mm(max(p.GetSize().x, p.GetDrillSize().x)) / 2 for p in pads) - CLEAR
        x1 = max(mm(p.GetPosition().x) + mm(max(p.GetSize().x, p.GetDrillSize().x)) / 2 for p in pads) + CLEAR
        y0 = min(mm(p.GetPosition().y) - mm(max(p.GetSize().y, p.GetDrillSize().x)) / 2 for p in pads) - CLEAR
        y1 = max(mm(p.GetPosition().y) + mm(max(p.GetSize().y, p.GetDrillSize().x)) / 2 for p in pads) + CLEAR
        rects.append(SB(XB0 + x0, YB0 + y0, XB0 + x1, YB0 + y1))
    # merge windows closer than the minimum bridge
    merged = unary_union([r.buffer(MIN_BRIDGE / 2, join_style=2) for r in rects]).buffer(-MIN_BRIDGE / 2, join_style=2)
    wins = [merged] if merged.geom_type == "Polygon" else list(merged.geoms)
    return [w.envelope for w in wins], circles


TAP_D = 2.60             # SendCutSend's hole size for M3 x 0.5 tapping (0.102 in = 2.60 mm): draw exactly this
TAP_KEEP = 7.0           # aim: tapped-hole centre at least this far from any other cut (window, notch, slot, edge)


def tht_pins():
    """Every through-hole pin under the board (box coords) with the clearance the spreader must keep from it."""
    out = []
    for f in board.GetFootprints():
        ref = f.GetReference()
        if (ref[:1] == "H" and ref[1:].isdigit()) or ref in STUDS_BOARD:
            continue
        for p in f.Pads():
            if p.GetAttribute() in (pcbnew.PAD_ATTRIB_PTH, pcbnew.PAD_ATTRIB_NPTH):
                r = mm(max(p.GetSize().x, p.GetSize().y, p.GetDrillSize().x)) / 2 + 0.8
                out.append(Point(XB0 + mm(p.GetPosition().x), YB0 + mm(p.GetPosition().y)).buffer(r, 16))
    return unary_union(out)


def spreader():
    plate = SB(SPREAD_X[0], SPREAD_Y[0], SPREAD_X[1], SPREAD_Y[1])
    taps = [(r, XB0 + x, YB0 + y) for r, x, y in M3_HOLES]
    slots = [SB(x - SLIDE, y - 2.3, x, y + 2.3).buffer(2.3, 16) for (x, y) in STUD_UP]   # assembly-slide slots, 4.6 wide
    rects, circles = tht_windows()
    pins = tht_pins()
    keep = unary_union([Point(x, y).buffer(TAP_KEEP, 32) for _, x, y in taps])
    shrunk = []
    for w in rects:                                   # pull each pin window back from the tapped holes,
        w2 = w.difference(keep)                       # but never so far that a pin would touch the plate
        if w2.is_empty or not w2.buffer(1e-6).contains(pins.intersection(w)):
            w2 = w
        shrunk.append(w2)
    wins = shrunk + [Point(x, y).buffer(r, 32) for _, x, y, r in circles]
    # a window closer than MIN_BRIDGE to the plate edge is opened out to the edge (a notch: the spreader isn't a seal)
    px0, py0, px1, py1 = plate.bounds
    cut = []
    for w in wins:
        x0, y0, x1, y1 = w.bounds
        if x0 - px0 < MIN_BRIDGE:
            w = w.union(SB(px0 - 1, y0, x1, y1))
        if px1 - x1 < MIN_BRIDGE:
            w = w.union(SB(x0, y0, px1 + 1, y1))
        if y0 - py0 < MIN_BRIDGE:
            w = w.union(SB(x0, py0 - 1, x1, y1))
        if py1 - y1 < MIN_BRIDGE:
            w = w.union(SB(x0, y0, x1, py1 + 1))
        cut.append(w)
    body = plate.difference(unary_union(cut + slots))
    issues = []
    if body.geom_type != "Polygon":
        issues.append("spreader: windows split the plate into pieces")
        body = max(body.geoms, key=lambda g: g.area)
    if body.intersects(pins):
        issues.append("spreader: plate material under a through-hole pin")
    tap_clear = []
    for r, x, y in taps:
        c = Point(x, y)
        d = min([body.exterior.distance(c)] + [c.distance(SP(ri.coords)) for ri in body.interiors])
        tap_clear.append((r, round(d, 1)))
        if d < TAP_D / 2 + 3.0:
            issues.append(f"spreader: tapped hole {r} centre only {d:.1f} mm from another cut")
    doc = new_doc()
    msp = doc.modelspace()
    add_shapely(msp, body, "0")
    for r, x, y in taps:
        msp.add_circle((x, y), TAP_D / 2, dxfattribs={"layer": "0"})     # 2.60 mm: SendCutSend taps M3x0.5 at this size
    doc.saveas(os.path.join(PKG, "spreader_plate.dxf"))
    holes = [("body", body)] + [("M3 " + r, Point(x, y).buffer(TAP_D / 2, 16)) for r, x, y in taps]
    return plate, body, holes, issues, tap_clear


def pad_areas():
    def bx(refs, grow=2.0):
        xs, ys = [], []
        for r in refs:
            f = board.FindFootprintByReference(r)
            if f is None:
                continue
            c = f.GetCourtyard(pcbnew.F_CrtYd)
            bb = c.BBox() if c.OutlineCount() else f.GetBoundingBox(False, False)
            xs += [mm(bb.GetLeft()), mm(bb.GetRight())]
            ys += [mm(bb.GetTop()), mm(bb.GetBottom())]
        if not xs:
            return None
        return [XB0 + min(xs) - grow, YB0 + min(ys) - grow, XB0 + max(xs) + grow, YB0 + max(ys) + grow]
    areas = {
        "outputs 1-8": bx([f"U2{k}" for k in range(1, 9)]),
        "outputs 9-16": bx([f"U3{k}" for k in range(1, 9)]),
        "HC switches + battery FETs": bx(["U41", "U42"] + [f"Q6{i}" for i in range(1, 7)]),
        "H-bridges": bx([f"U7{i}" for i in range(1, 5)]),
        "logic supply": bx(["U5"]),
    }
    return {k: v for k, v in areas.items() if v}


# ================================================================== drawings
def draw_flat(outline):
    fig, ax = plt.subplots(figsize=(13, 13))
    ax.add_patch(MPoly(list(outline.exterior.coords), closed=True, fc="#dfe6ee", ec="k", lw=1))
    for label, (u0, v0, u1, v1) in BEND_LINES:
        ax.plot([u0, u1], [v0, v1], "r--", lw=0.8)
    colors = {"TE cutout": "#c0392b", "TE screw": "#c0392b", "PEM nut": "#2c3e50", "PEM stud up": "#16a085",
              "PEM stud down": "#8e44ad"}
    for f in FEATURES:
        g = feature_geom(f)
        ax.add_patch(MPoly(list(g.exterior.coords), closed=True, fc="white", ec=colors.get(f["kind"], "#1f4e9a"), lw=1))
    for wall, a, z, kind, note in WALL_FEATURES:
        u, v = wall_uv(wall, a, z)
        ax.annotate(kind, (u, v), fontsize=6, ha="center", va="center")
    for ref, val, yc in HEADERS:
        u, v = wall_uv("left", yc, Z_HDR)
        ax.annotate(f"{ref}\n{val}", (u, v), fontsize=7, ha="center", va="center", rotation=90, color="#c0392b")
    for name, (cx, cy) in {"FLOOR (inside face up)": ((U_L0 + U_R0) / 2, (V_F0 + V_B0) / 2),
                           "LEFT wall (connectors)": wall_uv("left", YIN / 2, ZTF - 8),
                           "RIGHT wall": wall_uv("right", YIN / 2, ZTF - 8),
                           "FRONT wall": wall_uv("front", XIN / 2, ZTF - 6),
                           "BACK wall": wall_uv("back", XIN / 2, ZTF - 6)}.items():
        ax.annotate(name, (cx, cy), fontsize=9, ha="center", va="center", color="#555",
                    rotation=90 if "LEFT" in name or "RIGHT" in name else 0)
    ax.set_aspect("equal")
    b = outline.bounds
    ax.set_xlim(b[0] - 5, b[2] + 5)
    ax.set_ylim(b[1] - 5, b[3] + 5)
    ax.set_title(f"Tub flat pattern, 5052 0.080\" - {b[2] - b[0]:.0f} x {b[3] - b[1]:.0f} mm flat "
                 f"(red dashed = bend lines; view = inside face)", fontsize=10)
    fig.tight_layout()
    fig.savefig(os.path.join(IMG, "tub_flat_preview.png"), dpi=110)
    plt.close(fig)


def draw_left_wall():
    """Left wall seen from OUTSIDE, with the TE cutouts dimensioned (box Y runs right-to-left from outside)."""
    fig, ax = plt.subplots(figsize=(14, 5.2))
    # outside view: looking along +X, the front wall (Y=0) is on the RIGHT
    def P(y, z):
        return (YIN - y, z)
    ax.add_patch(Rectangle(P(YIN + T, -T), YIN + 2 * T, ZTF + T, fc="#e8edf2", ec="k"))
    ax.plot([P(YIN + T, ZTF)[0], P(-T, ZTF)[0]], [ZTF, ZTF], "r--", lw=0.8)
    ax.plot([P(YIN + T, 0)[0], P(-T, 0)[0]], [0, 0], "k:", lw=0.6)
    ax.plot([P(YIN, Z_PCB)[0], P(0, Z_PCB)[0]], [Z_PCB, Z_PCB], color="#2e7d32", lw=0.8, ls="--")
    ax.annotate(f"board top surface Z {Z_PCB:.2f}", P(YIN - 2, Z_PCB + 0.6), fontsize=7, color="#2e7d32")
    for ref, val, yc in HEADERS:
        cx, cy = P(yc, Z_HDR)
        ax.add_patch(MPoly(rrect_pts(cx, cy, TE["cut_w"], TE["cut_h"], TE["cut_r"]), closed=True, fc="white", ec="#c0392b"))
        ax.add_patch(MPoly(rrect_pts(cx, cy, TE["flange_w"], TE["flange_h"], 5.0), closed=True, fill=False,
                           ec="#999", ls=":", lw=0.8))
        zb = Z_HDR - TE["cut_h"] / 2 + TE["bot_above_cut"]
        for s in (-1, 1):
            ax.add_patch(MCircle(P(yc + s * TE["top_pitch"] / 2, zb + TE["row_pitch"]), TE["hole_d"] / 2, fc="white", ec="#c0392b"))
            ax.add_patch(MCircle(P(yc + s * TE["bot_pitch"] / 2, zb), TE["hole_d"] / 2, fc="white", ec="#c0392b"))
        ax.annotate(f"{ref} {val}\ncentre Y {yc:.2f}, Z {Z_HDR:.2f}\n44.25 x 24.45 R6.7\nholes 4x{TE['hole_d']:.2f}: top 47.4 apart,\nbottom 50.4 apart, 18.1 rows",
                    (cx, ZTF - 1), fontsize=6.5, ha="center", va="top")
    ax.set_aspect("equal")
    ax.set_xlim(-8, YIN + 8)
    ax.set_ylim(-6, ZTF + 4)
    ax.set_title("LEFT wall from OUTSIDE (Y measured from the front wall's inside face, Z from the floor's top). "
                 "Dotted = header flange (inside). Cutouts per TE C-776087 sheet 2.", fontsize=9)
    fig.tight_layout()
    fig.savefig(os.path.join(IMG, "left_wall_connectors.png"), dpi=130)
    plt.close(fig)


def draw_map(plate, holes, areas):
    fig, ax = plt.subplots(figsize=(11, 11))
    ax.add_patch(Rectangle((-FLW, -FLW), XIN + 2 * FLW, YIN + 2 * FLW, fc="#f3f3f3", ec="#999"))
    ax.add_patch(Rectangle((-T, -T), XIN + 2 * T, YIN + 2 * T, fc="#dfe6ee", ec="k"))
    ax.add_patch(Rectangle((0, 0), XIN, YIN, fc="white", ec="k"))
    g0, g1 = GASKET
    ax.add_patch(Rectangle((-g1, -g1), XIN + 2 * g1, YIN + 2 * g1, fill=False, ec="#e67e22", lw=2))
    ax.add_patch(Rectangle((-g0, -g0), XIN + 2 * g0, YIN + 2 * g0, fill=False, ec="#e67e22", lw=2))
    ax.add_patch(MPoly(list(plate.exterior.coords), closed=True, fc="#cfd8dc", ec="#455a64", lw=1))
    for ring in plate.interiors:
        ax.add_patch(MPoly(list(ring.coords), closed=True, fc="white", ec="#455a64", lw=0.6))
    for n, g in holes[1:]:
        ax.add_patch(MPoly(list(g.exterior.coords), closed=True, fc="white", ec="#455a64", lw=0.6))
    ax.add_patch(Rectangle((XB0, YB0), BW, BH, fill=False, ec="#2e7d32", lw=2))
    ax.add_patch(Rectangle((XB0 + SLIDE, YB0), BW, BH, fill=False, ec="#2e7d32", lw=1, ls="--"))
    for name, a in areas.items():
        ax.add_patch(Rectangle((a[0], a[1]), a[2] - a[0], a[3] - a[1], fill=False, hatch="///", ec="#c0392b", lw=0.8))
    for (x, y) in LID_SCREWS:
        ax.add_patch(MCircle((x, y), 1.7, fc="#2c3e50"))
    for (x, y) in STUD_UP:
        ax.add_patch(MCircle((x, y), 2.0, fc="#16a085"))
    for (x, y) in STUD_DOWN:
        ax.add_patch(MCircle((x, y), 2.5, fc="#8e44ad"))
    for ref, val, yc in HEADERS:
        ax.add_patch(Rectangle((-T - (TE["panel_to_tip"] - T), yc - 43.4 / 2), TE["panel_to_tip"] - T, 43.4, fc="#c0392b", alpha=0.5))
        ax.annotate(ref, (-12, yc), fontsize=8, rotation=90, va="center", ha="center")
    for wall, a, z, kind, note in WALL_FEATURES:
        d = GLAND[kind][0]
        if wall == "right":
            xy = (XIN + T, a)
            ax.add_patch(Rectangle((XIN, a - d / 2), T + 8, d, fc="#1f4e9a"))
        elif wall == "back":
            ax.add_patch(Rectangle((a - d / 2, YIN), d, T + 8, fc="#1f4e9a"))
            xy = (a, YIN + T)
        else:
            ax.add_patch(Rectangle((a - d / 2, -T - 8), d, T + 8, fc="#1f4e9a"))
            xy = (a, -T)
        ax.annotate(kind, xy, fontsize=6, color="#1f4e9a", ha="center", va="center")
    ax.set_aspect("equal")
    ax.set_xlim(-45, XIN + 30)
    ax.set_ylim(YIN + 30, -30)
    ax.set_title("Top view, lid off (front wall at top). Green = board (dashed: where it is lowered in, then slid left).\n"
                 "Grey = heat-spreader plate, hatched = thermal pads, orange = lid gasket band, dots = lid screws,\n"
                 "teal = spreader studs (up), purple = mounting studs (down), red = AMPSEAL shrouds through the left wall",
                 fontsize=8.5)
    fig.tight_layout()
    fig.savefig(os.path.join(IMG, "mounting_map.png"), dpi=110)
    plt.close(fig)


def draw_iso():
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection
    fig = plt.figure(figsize=(11, 8))
    ax = fig.add_subplot(111, projection="3d", computed_zorder=False)

    def quad(pts, fc, alpha=1.0, ec="k"):
        ax.add_collection3d(Poly3DCollection([pts], facecolors=fc, edgecolors=ec, linewidths=0.4, alpha=alpha))
    zt = ZTF

    def block(x0, y0, z0, x1, y1, z1, fc, alpha=1.0):
        for pts in ([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)],
                    [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)],
                    [(x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1)]):
            quad(pts, fc, alpha)
    # drawn back to front (camera looks from the front-left)
    quad([(0, YIN, 0), (XIN, YIN, 0), (XIN, YIN, zt), (0, YIN, zt)], "#dfe6ee")            # back wall
    quad([(XIN, 0, 0), (XIN, YIN, 0), (XIN, YIN, zt), (XIN, 0, zt)], "#d5dde5")            # right wall
    quad([(0, 0, 0), (XIN, 0, 0), (XIN, YIN, 0), (0, YIN, 0)], "#cfd8dc")                  # floor
    quad([(-FLW, YIN, zt), (XIN + FLW, YIN, zt), (XIN + FLW, YIN + FLW, zt), (-FLW, YIN + FLW, zt)], "#b0bec5")
    quad([(XIN, 0, zt), (XIN + FLW, 0, zt), (XIN + FLW, YIN, zt), (XIN, YIN, zt)], "#b0bec5")
    block(SPREAD_X[0], SPREAD_Y[0], 0, SPREAD_X[1], SPREAD_Y[1], T_SPREAD, "#90a4ae")
    block(XB0, YB0, Z_PCB - T_PCB, XB0 + BW, YB0 + BH, Z_PCB, "#2e7d32")
    for wall, a, z, kind, note in WALL_FEATURES:                                         # glands (stubs outside)
        r = GLAND[kind][0] / 2
        if wall == "right":
            block(XIN + T, a - r, z - r, XIN + T + 14, a + r, z + r, "#1f4e9a")
        elif wall == "back":
            block(a - r, YIN + T, z - r, a + r, YIN + T + 14, z + r, "#1f4e9a")
    for ref, val, yc in HEADERS:
        block(-TE["panel_to_tip"], yc - 43.4 / 2, Z_PCB, 0, yc + 43.4 / 2, Z_PCB + TE["shroud_h"], "#c0392b")
    quad([(0, 0, 0), (0, YIN, 0), (0, YIN, zt), (0, 0, zt)], "#dfe6ee", 0.45)              # left wall (see-through)
    quad([(0, 0, 0), (XIN, 0, 0), (XIN, 0, zt), (0, 0, zt)], "#dfe6ee", 0.3)               # front wall (see-through)
    quad([(-FLW, -FLW, zt), (XIN + FLW, -FLW, zt), (XIN + FLW, 0, zt), (-FLW, 0, zt)], "#b0bec5", 0.8)
    quad([(-FLW, 0, zt), (0, 0, zt), (0, YIN, zt), (-FLW, YIN, zt)], "#b0bec5", 0.8)
    ax.set_xlim(-30, XIN + 30)
    ax.set_ylim(-30, YIN + 30)
    ax.set_zlim(-60, 120)
    ax.view_init(elev=32, azim=-125)
    ax.set_box_aspect((XIN + 60, YIN + 60, 180))
    ax.set_axis_off()
    ax.set_title("Sealed tub, lid off: red = AMPSEAL shrouds through the left wall, green = board on the grey heat spreader,\nblue = cable glands", fontsize=10)
    fig.tight_layout()
    fig.savefig(os.path.join(IMG, "assembly_view.png"), dpi=110)
    plt.close(fig)


# ================================================================== order package
def write_package(summary):
    """sendcutsend/ in the board revision folder: the 3 upload files, an order sheet, references and one zip."""
    import shutil
    import zipfile
    for f in ("tub_flat_preview.png", "left_wall_connectors.png", "mounting_map.png", "assembly_view.png"):
        if IMG != REF:
            shutil.copy(os.path.join(IMG, f), os.path.join(REF, f))
    ins = summary["box_inside_mm"]
    out = summary["box_outside_mm"]
    tc = summary["spreader_tapped_hole_clearance_mm"]
    h = {k: v[0] for k, v in PEM.items()}
    lines = [
        f"# SendCutSend order: {TITLE} sealed case",
        "",
        "Upload the three DXF files in this folder; one of each makes one box. Each file has every line on one layer, as",
        "SendCutSend asks. `hw/enclosure/README.md` explains the design, the parts to buy and the assembly. Everything here",
        f"is regenerated by `hw/enclosure/make_enclosure.py` from the routed rev {REV} board and SendCutSend's own specs.",
        "",
        "| Upload | Material | Qty | Services to add |",
        "|---|---|---|---|",
        "| `tub_flat.dxf` | **5052 H32 Aluminum, .080\"** | 1 | Bending, Hardware, Welding |",
        "| `lid.dxf` | **5052 H32 Aluminum, .080\"** | 1 | None (deburring optional) |",
        "| `spreader_plate.dxf` | **6061 T6 Aluminum, .250\"** | 1 | Tapping |",
        "",
        "## tub_flat.dxf",
        "",
        "**Bending.** The 8 dashed lines are the bends (dashed = bend, solid = cut). In the 3D preview set them like this:",
        "",
        "| Bend | Where | Angle | Direction |",
        "|---|---|---|---|",
        "| 1-4 | The 4 dashed lines around the big centre rectangle (floor to walls) | 90 degrees | All the same way: the walls fold up to make an open box |",
        "| 5-8 | The 4 dashed lines near the outer edges (walls to lid flange) | 90 degrees | The **opposite** way to 1-4: each flange folds outward, like the brim of a hat |",
        "",
        "The flat already uses SendCutSend's 5052 .080\" bend specs (K .48, bend deduction .116\", radius .038\"), and every",
        f"hole is at least {summary['tub_feature_min_distance_to_bend_line_mm']:.1f} mm from a bend line (they ask for half the .472\" die width, 6.0 mm).",
        "",
        "**Hardware** (all from SendCutSend's catalog; the holes are drawn at their listed sizes):",
        "",
        "| SKU | Name in SendCutSend's list | Qty | Hole | Where | Which side |",
        "|---|---|---|---|---|---|",
        f"| **S-M3-0** | Nut, M3 | {summary['pem']['S-M3-0 (flanges)']} | {h['S-M3-0']:.3f}\" | All holes in the 4 outer flanges | Nut body on the **underside** of the flange; flush face on the flange top, where the lid sits |",
        f"| **FH-M4-12** | **Flush stud, M4 × 0.7, .472\"** | {summary['pem']['FH-M4-12 (spreader, up)']} | {h['FH-M4-12']:.3f}\" | 4 holes near the front and back edges of the floor | Head flush on the **outside** (bottom); stud points **up into** the box |",
        f"| **FH-M5-12** | **Flush stud, M5 × 0.8, .472\"** | {summary['pem']['FH-M5-12 (mounting, down)']} | {h['FH-M5-12']:.3f}\" | 4 holes near the floor's corners | Head flush on the **inside**; stud points **down** out of the box (mounting) |",
        "",
        "Every hardware hole meets SendCutSend's minimum distances (.250\" for S-M3-0, .283\" for the studs, to any edge or bend area).",
        "",
        "**Welding:** all 4 vertical corner seams and all 4 flange corner seams, continuous and watertight (this closes the",
        "small corner-relief gaps). Ask for the welds on top of the flange to be ground flush: the lid gasket sits there.",
        "",
        "**Finish:** bare, or powder coat the **outside only**. The inside of the connector wall is a sealing face.",
        "",
        "**If the checker refuses** the 1.65 mm web between each AMPSEAL screw hole and its cutout (TE's own layout): delete",
        f"those {4 * len(HEADERS)} small holes (3.05 mm) from the file and drill them by hand at 3.0-3.2 mm using `reference/left_wall_connectors.png`.",
        "",
        "## spreader_plate.dxf",
        "",
        "**Tapping:** in the tapping dialog choose **M3 x 0.5**, hole size **2.60 mm (0.102\")**, **tap all holes of this size**,",
        f"**through**. There are exactly {len(tc)} holes of that size and nothing else in the file is that size. M3 is the smallest metric",
        "tap SendCutSend offers in .250\" 6061.",
        "",
        f"Each tapped hole's centre is {min(tc.values()):.1f}-{max(tc.values()):.1f} mm from the nearest other cut. The pin windows were pulled back",
        "from the tapped holes wherever the pins under the board allow it.",
        "",
        "## lid.dxf",
        "",
        "Flat, no bends, no hardware: 24 clearance holes (3.4 mm) for M3 x 10 screws into the tub's S-M3-0 nuts.",
        "",
        "## Not from SendCutSend",
        "",
        "- `reference/lid_gasket.dxf`: 1/8\" closed-cell silicone sponge, from a gasket or waterjet shop (or cut by hand).",
        "- Glands, vent, antenna bulkheads, screws and thermal pad: the list in `hw/enclosure/README.md`.",
        "",
        "## Size",
        "",
        f"Inside {ins[0]:.0f} x {ins[1]:.0f} x {ins[2]:.0f} mm; outside {out['with_flanges'][0]:.0f} x {out['with_flanges'][1]:.0f} mm "
        f"(lid flange) x {out['height_floor_bottom_to_lid_top']:.0f} mm, plus about 100 mm beside the connector side for the plugs.",
        "",
        "## Reference (not to upload)",
        "",
        "| File | What |",
        "|---|---|",
        "| `reference/tub_bends_reference.dxf` | Flat pattern with labelled bend lines, directions, hardware and weld notes |",
        "| `reference/tub_flat_preview.png` | Flat pattern with every hole labelled |",
        "| `reference/left_wall_connectors.png` | AMPSEAL cutouts from outside, with TE dimensions |",
        "| `reference/mounting_map.png` | Top view: board, spreader, pads, studs, glands, gasket, screws |",
        "| `reference/assembly_view.png` | 3-D view of the tub with the board and glands |",
        "| `reference/lid_gasket.dxf` | Lid gasket outline |",
    ]
    open(os.path.join(PKG, "ORDER.md"), "w").write("\n".join(lines) + "\n")
    zpath = os.path.join(PKG, TITLE.replace(" ", "-") + "-SendCutSend.zip")
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for f in ("ORDER.md", "tub_flat.dxf", "lid.dxf", "spreader_plate.dxf"):
            z.write(os.path.join(PKG, f), f)
        for f in sorted(os.listdir(REF)):
            z.write(os.path.join(REF, f), "reference/" + f)


# ================================================================== main
def main():
    outline = write_tub()
    write_lid()
    write_gasket()
    plate, sbody, sholes, sp_issues, tap_clear = spreader()
    tub_issues, te_web = check_tub()
    in_issues, in_notes = check_inside()
    areas = pad_areas()
    draw_flat(outline)
    draw_left_wall()
    draw_map(sbody, sholes, areas)
    draw_iso()
    b = outline.bounds
    summary = {
        "box_inside_mm": [XIN, YIN, round(ZTF + GASKET_COMPRESSED, 2)],
        "box_outside_mm": {"with_flanges": [round(XIN + 2 * FLW, 1), round(YIN + 2 * FLW, 1)],
                           "height_floor_bottom_to_lid_top": round(T + ZTF + GASKET_COMPRESSED + T, 1),
                           "connector_side_clearance_needed": "about 100 mm left of the box for the AMPSEAL plugs and wire bends"},
        "tub_flat_mm": [round(b[2] - b[0], 1), round(b[3] - b[1], 1)],
        "bend": {"K": K, "inside_radius": R_IN, "bend_allowance": round(BA, 3), "flat_wall": round(LW, 3), "flat_flange": round(FL, 3)},
        "board_in_box": {"x0": XB0, "y0": YB0, "z_top": Z_PCB, "panel_to_pcb_edge": round(PANEL_TO_EDGE, 2), "slide": SLIDE},
        "headers": [{"ref": r, "use": v, "cutout_centre_Y": round(y, 2), "cutout_centre_Z": round(Z_HDR, 2)} for r, v, y in HEADERS],
        "te_screw_to_cutout_web_mm": te_web,
        "wall_features": [{"wall": w, "along": a, "Z": z, "type": k, "hole_d": GLAND[k][0], "use": n} for w, a, z, k, n in WALL_FEATURES],
        "lid_screws": len(LID_SCREWS),
        "pem": {"S-M3-0 (flanges)": len(LID_SCREWS), "FH-M4-12 (spreader, up)": len(STUD_UP), "FH-M5-12 (mounting, down)": len(STUD_DOWN)},
        "spreader_mm": [round(plate.bounds[2] - plate.bounds[0], 1), round(plate.bounds[3] - plate.bounds[1], 1)],
        "spreader_tapped_hole_clearance_mm": dict(tap_clear),
        "tub_feature_min_distance_to_bend_line_mm": round(min(f["dist_bend"] for f in FEATURES), 2),
        "sendcutsend_specs": {"K": K, "bend_radius_in": 0.038, "bend_deduction_in": 0.116, "half_die_mm": round(HALF_DIE, 2)},
        "thermal_pad_areas_mm": {k: [round(v, 1) for v in a] for k, a in areas.items()},
        "checks": {"tub": tub_issues, "inside": in_issues, "spreader": sp_issues},
        "notes": in_notes,
    }
    json.dump(summary, open(os.path.join(HERE, "enclosure_summary.json" if BOARD_KEY == "pmu-rev-f" else f"enclosure_summary_{BOARD_KEY}.json"), "w"), indent=1)
    write_package(summary)
    print(json.dumps({k: v for k, v in summary.items() if k not in ("thermal_pad_areas_mm", "wall_features")}, indent=1))


if __name__ == "__main__":
    main()
