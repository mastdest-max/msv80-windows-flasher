# M50 PMU rev G: board files

Rev F plus **15 more universal inputs** (IN8–IN22) on a fourth sealed AMPSEAL
connector (J23), so inputs and outputs are closer to even: **30 assignable inputs**
(IN1–IN22 + 8 sensor inputs) against 28 switched outputs. Each new input takes a
ground switch, a 12 V switch or a 0–5 V sensor, with a firmware-switchable 4.7 kΩ
pull-up to 5 V, the same as IN1–IN7. Everything else is rev F's circuit, in the same
place, moved down 64.5 mm to make room. 198 × 260.5 mm, 4 layers.
Firmware: `firmware/pmu_rev_e` with **`HAS_INPUT_MUX = true`** in `config.h`.

Need even more? The CAN input module (`hw/input-module-rev-a`) adds 16 more over
two CAN wires, for 46 in total.

Read **SPEC.md** for connectors, pin maps and what changed, and **REVIEW.md** for
what was checked and what to confirm before ordering.

## Order it from JLCPCB

1. Upload `fab/m50-pmu-rev-g-gerbers.zip` under **Order now**.
2. Board options: **Layers 4**, **1.6 mm**, **outer copper 2 oz**, LeadFree HASL or ENIG.
3. Turn on **PCB Assembly**, top side.
4. Upload `fab/bom_jlc.csv` (BOM) and `fab/cpl_jlc.csv` (placement).
5. The parts list leaves out the hand-soldered parts (step 7). Parts without an LCSC number: the six **BTS7002-1EPP** (use JLCPCB Global Sourcing, or fit BTS7004-1EPP for 15 A), the resettable fuses (pick any Bourns MF-NSMF050-2 / MF-NSMF035-2 equivalent in 1206) and the MCP9700A sensors.
6. In the placement preview, **check every part's rotation** against its pin-1 mark.
7. Solder yourself (through-hole, not assembled by JLCPCB):
   - J20, J21, J22, J23: TE AMPSEAL 23-way PCB headers **1-776087-1** (gold, 17 A per pin), plus 4 × plug 770680-1 and contacts for the harness
   - J2, J10: Phoenix **MKDS 3/8-5,08** screw terminals (24 A per pin); J14: **MKDS 3/4-5,08**
   - J1, J6, J12, J13: M5 studs (bolt + nut, or press-in studs)
   - C790: GPS backup supercapacitor (0.22–1 F, 5.5 V, radial, D ≤ 12.5 mm, 5 mm pitch)
8. Also buy a u.FL 2.4 GHz antenna for the ESP32-S3-WROOM-1U-N8 and an active GPS antenna, with **300 mm** u.FL pigtails (RP-SMA for Wi-Fi, SMA for GPS): the radio parts sit further from the case wall than on rev F.

## Mounting

- **Case:** `sendcutsend/` has the sealed welded case for this board (four AMPSEAL cutouts), ready to upload; `sendcutsend/ORDER.md` lists the settings.
- **Thermal pad:** put an insulating thermal pad (silicone gap pad, about 1 mm) between the board's underside and the case under the switch column and power block. **Never let bare copper touch the case:** the switch tabs are at battery voltage.
- **Screws:** bolt down through every M3 hole listed in `mount_holes.json`; the case's heat-spreader plate is tapped to match.
- **Coating:** apply conformal coating after testing (keep it out of the connectors).

## Rebuild after a change

Needs KiCad 7+, Java 17+, Xvfb, and Freerouting **1.9.0** (see rev B README).

    python3 check.py         # netlist checks (must print 0 errors)
    ./run_all.sh             # place -> route -> finish + DRC (2+ hours from scratch)
    # faster (about 40 minutes): in ../pmu-rev-f run `python3 make_board.py place` once, then here
    # python3 make_board.py place; python3 seed.py   (reuses rev F's routing for the unchanged area)
    # Freerouting 1.9 on m50-pmu-rev-g.dsn with -mp 10 -mt 0; python3 make_board.py finish
    python3 verify_board.py  # board vs design, copper widths, fab limits
    python3 export.py        # fab/ files

Open `m50-pmu-rev-g-routed.kicad_pcb` in KiCad 7 or later, with its `.kicad_pro`
next to it (that file holds the design rules).
