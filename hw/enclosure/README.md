# Sealed enclosure for the M50 PMU rev F

This is a watertight aluminium box. It has one welded tub, a flat lid on a silicone gasket, and a heat-spreader plate inside that carries the board.
- **Connectors:** the three AMPSEAL 23 connectors seal straight onto the tub's left wall with their own silicone flange gaskets. They pass through TE's recommended panel cutouts.
- **Power wires:** leave through IP68 cable glands.
- **Antennas:** go through IP67 bulkheads.
- **Vent:** a membrane vent stops the box pulling in damp air as it heats and cools.

**What makes it watertight:**
- Every seal is squeezed straight together, never slid.
- Every seam is welded.
- The only holes in the floor are press-fit studs, which are sealed.

![Assembly](assembly_view.png)

**To order, use the rev F package: [`hw/pmu-rev-f/sendcutsend/`](../pmu-rev-f/sendcutsend/).** It holds only what you upload, an order sheet (`ORDER.md`), the reference files, and the whole lot as one zip (`M50-PMU-rev-F-SendCutSend.zip`). Every board revision from F on gets its own `sendcutsend/` folder like it.

| File (in `hw/pmu-rev-f/sendcutsend/`) | What it is |
|---|---|
| `tub_flat.dxf` | **Upload to SendCutSend.** Flat pattern of the tub, layer CUT only |
| `lid.dxf` | **Upload.** Flat lid |
| `spreader_plate.dxf` | **Upload.** Heat-spreader plate (13 holes to be tapped M3) |
| `reference/tub_bends_reference.dxf` | The tub flat plus the 8 bend lines, bend directions, hardware and weld notes (reference, don't upload) |
| `reference/lid_gasket.dxf` | Lid gasket outline, for a gasket or waterjet shop, or to cut by hand |

| File (here, in `hw/enclosure/`) | What it is |
|---|---|
| `tub_flat_preview.png` | The flat pattern with every hole labelled |
| `left_wall_connectors.png` | The left wall from outside, with the connector cutouts dimensioned |
| `mounting_map.png` | Top view: board, spreader, thermal pads, studs, glands, gasket and lid screws |
| `enclosure_summary.json` | Every position and every check result |
| `make_enclosure.py` | Regenerates all of the above from the routed board: `python3 hw/enclosure/make_enclosure.py` |

## Size

| | mm |
|---|---|
| Inside | 226 × 236 × 48 high |
| Outside, including the lid flange | 264 × 274 × 52 high, plus the 15 mm mounting studs underneath |
| Room needed beside the connector side | About 100 mm left of the box for the three AMPSEAL plugs and their wire bends |

**Measure the glove box space before ordering.** If it's too big, tell me the space and I'll shrink it: the wire-bending gaps at the back and right are 25 mm each.

## Connector cutouts (exact, from TE)

**Sources:**
- TE customer drawing **C-776087 rev E12** (header 1-776087-1), sheet 2: "recommended mounting hole layout".
- TE application spec **114-16016 rev S3**, figures 14–15.

Where they differ, the customer drawing wins (spec section 2.3).

**Per connector, on the left wall:**
- **Cutout:** 44.25 × 24.45 mm with R6.7 corners. TE allows 44.0–44.5 × 24.2–24.7, R6.6–6.8.
- **Screw holes:** 4 × Ø3.05 (TE allows 3.00–3.30).
  - The **narrow pair, 47.4 apart, is on top**, away from the board.
  - The **wide pair, 50.4 apart, is nearest the board**, 5.0 above the cutout's lower edge.
  - The two rows are 18.1 apart.
- **Height:** the header's 23.6 mm shroud sits directly on the board's top surface, so the cutout centre is 11.8 mm above the board. That's 20.75 mm above the floor (spreader 6.35 + pad 1.0 + board 1.6 + 11.8).
- **Depth:** the wall's inner face is 3.05 mm past the board edge (the flange sealing face 2.3 + its compressed gasket 0.75).
- **Wall thickness:** 0.080" (2.03 mm). TE allows 2–5 mm, but above 2.0 mm the plug latch needs a stepped relief that SendCutSend can't machine, so the wall stays at 2.03.
- **Gasket:** the header's own silicone bead on its flange (C-776087 note 3). No extra gasket is needed.
- **Screws:** 2.5 mm thread-forming, e.g. **EJOT DELTA PT 25×10**, into the header's 8 mm deep bosses. Torque them to 0.3–0.4 N·m in a cross pattern, then to 0.6–0.8 N·m.

These were checked by reading `tub_flat.dxf` back and unfolding the left wall:
- Each cutout's centre lands on its header's real position on the routed board (J20 47.90, J21 112.40, J22 176.90 mm along the wall).
- Every centre is 11.80 mm above the board.
- The hole pitches are 47.4 and 50.4, with rows 5.0 and 23.1 above the cutout bottom.

**The one tight spot:** TE's layout leaves a 1.65 mm web between each screw hole and the cutout corner. That's less than one sheet thickness. If SendCutSend's checker refuses it, leave the 12 screw holes off and drill them yourself at 3.0–3.2 mm, using `left_wall_connectors.png`.

## 1. Order from SendCutSend

**The exact settings for each upload are in [`hw/pmu-rev-f/sendcutsend/ORDER.md`](../pmu-rev-f/sendcutsend/ORDER.md).** The files follow SendCutSend's own rules (sendcutsend.com bending, tapping and hardware pages, read December 2026):
- **One layer per file.** In the tub file, cuts are solid lines and the 8 bends are **dashed lines on each bend's centre line, edge to edge**. SendCutSend needs those dashed lines to offer bending on a DXF.
- **Their 5052 .080" bend specs:** K .48, bend deduction .116" at 90°, radius .038". The script checks that its own bend deduction equals theirs.
- **Bend-line clearance:** every hole is at least 7.3 mm from a bend line. They ask for half the .472" die width, 6.0 mm.
- **Hardware from their catalog,** drawn at their hole sizes, each meeting its minimum distance to edges, bend areas and the next part:
  - **S-M3-0** nuts: 24, 0.168" holes, at least .250" from edges and bend areas. They replace the CLS-M3-1 used earlier, which they don't stock.
  - **FH-M4-12** studs: 4, 0.159" holes.
  - **FH-M5-12** studs: 4, 0.198" holes.
- **Tapping:** 13 holes drawn at **2.60 mm (0.102")**, SendCutSend's size for **M3 × 0.5**. In their tapping dialog: M3 × 0.5, all holes of this size, through. Each tapped hole is at least 7.0 mm from any other cut; the pin windows were pulled back from them wherever the pins allow.

Summary of the order:
- **Tub** (`tub_flat.dxf`, 5052 H32 .080"): bending (walls up 90°, flanges out 90°), hardware (24 S-M3-0, 4 FH-M4-12 studs up, 4 FH-M5-12 studs down), and welding (8 corner seams, flange-top welds ground flush). Bare finish, or powder coat the outside only: the inside of the connector wall is a sealing face (TE: flat within 0.5, Ra ≤ 0.4 µm).
- **Lid** (`lid.dxf`, 5052 H32 .080"): no services.
- **Heat spreader** (`spreader_plate.dxf`, 6061 T6 .250"): tapping only.

The **gasket isn't a SendCutSend part.** Have `lid_gasket.dxf` waterjet-cut from 1/8" (3.2 mm) closed-cell silicone sponge sheet, or cut it by hand. Or lay a 6 mm wide self-adhesive closed-cell silicone sponge strip around the flange (see the orange band in `mounting_map.png`), with one 45° scarf joint at the back.

## 2. Buy

| Qty | Part | Notes |
|---|---|---|
| 12 | EJOT DELTA PT 25×10 (or WN 5451 2.5×10) thread-forming screws | AMPSEAL header screws |
| 24 | M3×10 stainless button-head screws | Lid (through the lid, the squeezed gasket and the flange into the S-M3-0 nuts) |
| 13 | M3×8 pan-head screws + washers | Board to spreader (through the 1 mm pad) |
| 4 | M4 nyloc nuts + washers | Spreader to the floor studs |
| 4 | M5 nyloc nuts + washers | Box to your bracket |
| 6 | **M20×1.5 IP68 cable gland, nylon, with locknut** | 4 with a **4-hole seal insert**: outputs 1–4, 5–8, 9–12, 13–16. 1 more with a 4-hole insert for the H-bridge outputs. 1 single-hole (6–12 mm) for the battery cable. **Match the insert holes to your wire's outside diameter:** each hole only seals about ±0.5 mm. 12 AWG TXL is about 3.0 mm, 12 AWG GXL about 3.4 mm, so measure your wire and buy inserts with 3 mm or 3.5 mm holes to suit |
| 1 | M20×1.5 IP68 gland, single-hole (6–12 mm) | Ground cable |
| 2 | **M16×1.5 IP68 gland**, single (4–8 mm) | OUT17 / OUT18, 40 A, 8 AWG |
| 1 | **M12×1.5 IP68 pressure-equalising vent** (membrane type) | Front wall |
| 2 | **u.FL to SMA / RP-SMA bulkhead pigtail, IP67 with O-ring, 200 mm** | Wi-Fi (RP-SMA) and GPS (SMA). Fits a 6.5 mm hole. The routes inside are about 160 mm (Wi-Fi) and 190 mm (GPS); 150 mm pigtails are too short |
| 1 | 2.4 GHz antenna, RP-SMA | Screws onto the Wi-Fi bulkhead. Outside the metal box, or the Wi-Fi won't reach your phone |
| 1 | Active GPS antenna (3.3 V), SMA, magnetic or stick-on, 3–5 m cable | On the dash top under the windscreen; the board powers it through the coax |
| 3 | Nylon M5 cap nuts or 10 mm heat-shrink end caps | Over the bolt ends under the board at J1, J12 and J13 (see step 3) |
| 1 | Closed-cell silicone sponge, 1/8" (3.2 mm) sheet, or a 6 mm self-adhesive strip | Lid gasket |
| 1 | Insulating silicone gap pad, 1.0 mm, 3–6 W/m·K | Board to spreader (hatched areas on the map) |
| 1 | Thermal paste | Spreader to the tub floor |
| 1 | Neutral-cure RTV sealant | A dab over the 8 floor stud heads |

Glands in that thread size sell under several brands (Lapp, Jacob, Hummel and generic). What matters is the M20×1.5, M16×1.5 or M12×1.5 thread, an IP68 rating, the seal insert to match your wire, and a locknut.

## 3. Assembly

The board goes in **about 20 mm to the right** of its final position, then **slides left** so the three AMPSEAL shrouds pass through the left wall. The spreader's four slots let it slide over the studs. In `mounting_map.png` the dashed green outline is the lowering position. Fit the glands after the slide: their locknuts would block it.

1. **Leak-test the bare tub:**
   - Seal the cutouts and gland holes with tape from outside.
   - Stand it on paper towel, fill it with 30 mm of water, and leave it for 30 minutes.
   - Any damp spot means a weld or stud to fix now.
   - Dry it fully.
2. **Seal the studs:** put a dab of RTV over the 8 stud heads (inside for the down-studs, underneath for the up-studs). Let it cure.
3. **Board on spreader:**
   - The power "studs" J1 (battery), J12 and J13 (40 A outputs) and J6 (ground) are M5 bolts through plated holes, with the cable lug and nut on top. Under the board, the bolt end of J1, J12 and J13 is at battery voltage and sits in a spreader window only about 2–3 mm from the spreader and the floor. Put the bolt head **on top** (lug under the head) and cover the short thread end underneath with a nylon cap nut or a heat-shrink end cap.
   - Cut the gap pad to the hatched areas and lay it on the spreader.
   - Put the board on top and fit the 13 M3×8 screws.
   - Tighten evenly from the middle outwards, just enough to compress the pad by about 25%.
4. **Paste and lower:** spread a thin layer of thermal paste on the floor under the spreader, keeping it off the studs. Lower the board and spreader in at the **right-hand** end, with the slots over the studs and the shroud tips clear of the left wall.
5. **Slide left:**
   - Slide until all three header flanges sit flat on the left wall's inside face.
   - Look through the cutouts: each shroud should be centred, with its silicone bead seated, not pinched.
6. **Header screws:** fit the 12 from outside. Snug all four on a header to 0.3–0.4 N·m in a cross pattern, check it's flush all round, then torque to **0.6–0.8 N·m**.
7. **Spreader nuts:** fit and tighten the four M4 nuts with washers.
8. **Glands, vent and bulkheads:**
   - Fit them with their O-rings on the **outside** face.
   - Tighten the locknuts inside.
   - Route the wires and tighten the gland domes around them.
9. **Lid:**
   - Put the gasket on the flange.
   - Fit the 24 M3 screws and tighten them in a criss-cross, a little at a time, until the gasket is about 2.2 mm thick (about 30% squeezed). Don't crush it flat.
10. **Final check:** with all three plugs mated, the lid on and all glands closed, hose the box gently from 30 cm away for a few minutes. Open it and check it's dry inside. Repeat after the first few weeks of driving.

## 4. Heat

```
switch chip -> thermal vias -> insulating 1 mm pad -> 6.35 mm aluminium spreader -> paste -> 2 mm tub floor -> bracket / air
```

- **How the heat leaves:** the spreader spreads the heat sideways, and the tub floor carries it out.
- **Mounting:** bolt the box flat to a metal bracket on its four M5 studs. That's the best heat path, and it keeps the motion sensor rigid.
- **If it runs hot:** `docs/LOADS_AND_THERMAL.md` explains when you'd need more cooling. The board's two temperature sensors warn at 85 °C and shed non-essential outputs at 100 °C.

## 5. Checks the script runs

The latest run (`enclosure_summary.json`, under `checks`) passed every one:
- **Flat pattern:** no two panels overlap.
- **Hole spacing:** every hole keeps at least one sheet thickness from a panel edge, and 2.5 × thickness from a bend. The only exception is TE's own 1.65 mm screw web, reported separately.
- **Webs:** at least one sheet thickness between holes.
- **Glands and vent:** each one's nut fits on the flat part of its wall, without touching a corner or another gland.
- **Headers:** each flange clears the corners and bends.
- **Assembly slide:** the board has room for it (1.7 mm spare at the right wall at the lowering position).
- **Spreader:** its studs sit outside the board.
- **Spreader plate:** every hole keeps its bridge to the edge, and the M3 holes are clear of the windows.

**Pigtail lengths:** the script measures each antenna route from its u.FL connector on the board to its bulkhead and checks it's under 200 mm (Wi-Fi about 160 mm, GPS about 190 mm).

**Things that need the lid off:** the USB-C port (firmware flashing) and the microSD card (logs) are inside the sealed box. The firmware can't yet update itself or hand out its logs over Wi-Fi, so each firmware update or log download means removing the 24 lid screws. Adding Wi-Fi updates and log download to the phone page would fix that without another hole.

**What it can't check:**
- The real bend springback.
- Weld quality.
- Whether SendCutSend accepts the box bend sequence. Their uploader decides that.
- Whether the box fits your glove box.
- Tall parts on the board, other than the headers and the stud estimate (about 20 mm).
