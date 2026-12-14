# M50 PMU rev F: board files

Power module + piggyback controller for the M50, re-laid out with sealed signal
connectors on the left edge and all power on the right. 16 smart outputs (six at
21 A), 2 × 40 A outputs, 2 H-bridges, 8 low-side outputs, PWM on every switched
output, 15 inputs with switchable 5 V pull-ups, 8 extra 0–5 V inputs, reverse-battery
protection, sleep mode, motion sensor, GPS, two CAN buses, microSD logging and Wi-Fi.
198 × 196 mm, 4 layers (rev E circuit on a 22 % smaller board). Firmware: `firmware/pmu_rev_e` (unchanged).

Read **SPEC.md** for connectors, pin maps and what changed, and **REVIEW.md** for
what was checked and what to confirm before ordering.

## Order it from JLCPCB

1. Upload `fab/m50-pmu-rev-f-gerbers.zip` under **Order now**.
2. Board options: **Layers 4**, **1.6 mm**, **outer copper 2 oz**, LeadFree HASL or ENIG.
3. Turn on **PCB Assembly**, top side.
4. Upload `fab/bom_jlc.csv` (BOM) and `fab/cpl_jlc.csv` (placement).
5. The parts list leaves out the hand-soldered parts (step 7). Parts without an LCSC number: the six **BTS7002-1EPP** (use JLCPCB Global Sourcing, or fit BTS7004-1EPP for 15 A), the resettable fuses (pick any Bourns MF-NSMF050-2 / MF-NSMF035-2 equivalent in 1206) and the MCP9700A sensors.
6. In the placement preview, **check every part's rotation** against its pin-1 mark.
7. Solder yourself (through-hole, not assembled by JLCPCB):
   - J20, J21, J22: TE AMPSEAL 23-way PCB headers **1-776087-1** (gold, 17 A per pin), plus 3 × plug 770680-1 and contacts for the harness
   - J2, J10: Phoenix **MKDS 3/8-5,08** screw terminals (24 A per pin); J14: **MKDS 3/4-5,08**
   - J1, J6, J12, J13: M5 studs (bolt + nut, or press-in studs)
   - C790: GPS backup supercapacitor (0.22–1 F, 5.5 V, radial, D ≤ 12.5 mm, 5 mm pitch)
8. Also buy a u.FL 2.4 GHz antenna for the ESP32-S3-WROOM-1U-N8 and an active GPS antenna with a u.FL-to-SMA pigtail.

## Mounting

- **Case:** an aluminium enclosure, with sealed cable glands where the power wires leave it.
- **Thermal pad:** put an insulating thermal pad (silicone gap pad, about 1 mm) between the board's underside and the case under the switch column and power block. **Never let bare copper touch the case:** the switch tabs are at battery voltage.
- **Screws:** bolt down through all seven M3 holes. H5 sits next to the motion sensor; H6 and H7 press the hot areas onto the pad.
- **Coating:** apply conformal coating after testing (keep it out of the connectors).

## Rebuild after a change

Needs KiCad 7+, Java 17+, Xvfb, and Freerouting **1.9.0** (see rev B README).

    python3 check.py         # netlist checks (must print 0 errors)
    ./run_all.sh             # place -> route -> finish + DRC
    python3 verify_board.py  # board vs design, copper widths, fab limits
    python3 export.py        # fab/ files

Open `m50-pmu-rev-f-routed.kicad_pcb` in KiCad 7 or later, with its `.kicad_pro`
next to it (that file holds the design rules).
