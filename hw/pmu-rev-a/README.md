# M50 PMU rev A: board files

A 4-channel digital power module (4 × 15 A smart outputs, 4 inputs, CAN, ESP32-S3)
on a 100 × 100 mm, 4-layer board. Read **SPEC.md** for what it does and
**REVIEW.md** for what was checked and what to confirm before ordering.

## Order it from JLCPCB

1. Go to jlcpcb.com, choose **Order now**, and upload `fab/m50-pmu-rev-a-gerbers.zip`.
2. Board options: **Layers 4**, thickness **1.6 mm**, **outer copper 2 oz** (needed for the output current), any color, surface finish **LeadFree HASL** or **ENIG**. Leave "Remove order number" as you like.
3. Turn on **PCB Assembly**, top side, quantity 2 (5 bare boards, 2 assembled is a cheap first run).
4. Upload `fab/bom_jlc.csv` as the BOM and `fab/cpl_jlc.csv` as the placement (CPL) file.
5. On the parts page, resistors and capacitors match automatically (exact part numbers). For any line that shows a shortfall or no match, pick an in-stock equivalent using the rules in REVIEW.md item 8, or click "Pre-order" for parts with no substitute.
6. On the placement preview, **check every part's rotation**. Pin-1 dots must line up with the pin-1 marks (REVIEW.md item 7).
7. Not assembled by JLCPCB: J2, J3, J4 screw terminals (Phoenix MKDS 1,5 / 5.08 mm, 8-, 7- and 3-way) and the optional J7 header. Solder those yourself; they're big through-hole parts.
8. Also buy a u.FL 2.4 GHz antenna for the ESP32 module.

JLCPCB shows the exact price as you go. The 2 oz copper and the switch chips are the main costs.

## Rebuild after a change

Everything comes from `design.py`. On a machine with KiCad 7, Java 21 and the
Freerouting jar:

    python3 check.py                      # netlist checks (must print 0 errors)
    python3 make_board.py place           # place parts, zones, fanout -> .kicad_pcb + .dsn
    java -jar freerouting.jar -de m50-pmu-rev-a.dsn -do m50-pmu-rev-a.ses -mp 40 --gui.enabled=false
    python3 make_board.py finish          # import routes, stitch, fill, DRC -> -routed.kicad_pcb
    python3 verify_board.py               # board vs design, copper widths, fab limits
    python3 export.py                     # fab/ files

Open `m50-pmu-rev-a-routed.kicad_pcb` in KiCad 7 or later to view or edit the board.
Keep the matching `.kicad_pro` next to it: it holds the design rules.
