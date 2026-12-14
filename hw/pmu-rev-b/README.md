# M50 PMU rev B: board files

Power module + piggyback controller for the M50: 8 × 15 A smart outputs, hardware
ignition latch and kill, per-cylinder fuel cut for launch control and flat-shift,
4 wheel-speed inputs, 7 analog inputs, tach, 2 CAN buses, microSD logging, dash
connector, ESP32-S3 with Wi-Fi. 174 × 100 mm, 4 layers.

Read **SPEC.md** for connectors, pin maps and fail-safe behaviour, and
**REVIEW.md** for what was checked and what to confirm before ordering.

## Order it from JLCPCB

1. Upload `fab/m50-pmu-rev-b-gerbers.zip` under **Order now**.
2. Board options: **Layers 4**, **1.6 mm**, **outer copper 2 oz**, LeadFree HASL or ENIG.
3. Turn on **PCB Assembly**, top side.
4. Upload `fab/bom_jlc.csv` (BOM) and `fab/cpl_jlc.csv` (placement).
5. Check the matches. Resistors and capacitors use exact JLCPCB Basic part numbers. For any line short of stock, pick an equivalent with the same package and ratings (REVIEW.md has the rules), or use **Pre-order**.
6. In the placement preview, **check every part's rotation** against its pin-1 mark.
7. Solder yourself (through-hole, not assembled by JLCPCB):
   - J2: Phoenix MKDS 1,5/16-5,08 screw terminal (or two MKDS 1,5/8-5,08 butted together)
   - J3, J4, J9: Molex Micro-Fit 3.0 vertical headers 43045-1412, 43045-1812 and 43045-0812, plus matching plugs and crimp terminals for the harness side
8. Also buy a u.FL 2.4 GHz antenna for the ESP32-S3-WROOM-1U-N8.

## Rebuild after a change

Everything comes from `design.py`. Needs KiCad 7+, Java 17+, Xvfb, and
Freerouting **1.9.0** (`freerouting-1.9.0.jar` next to `run_all.sh`, or set
`FREEROUTING=/path/to/jar`). Freerouting 2.x never stops when a connection is
left unrouted, so it isn't used here.

    python3 check.py         # netlist checks (must print 0 errors)
    ./run_all.sh             # place -> route (optimiser off, about 4 minutes) -> finish + DRC
    python3 verify_board.py  # board vs design, copper widths, fab limits
    python3 export.py        # fab/ files

Open `m50-pmu-rev-b-routed.kicad_pcb` in KiCad 7 or later, with its `.kicad_pro`
next to it (that file holds the design rules).
