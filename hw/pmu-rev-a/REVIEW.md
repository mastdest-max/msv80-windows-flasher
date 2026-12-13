# Design review: M50 PMU rev A

What was checked, what was found and fixed, and what still needs a person to
look at before ordering. Nothing here has been built or powered yet.

## Automated checks (all passing on the final files)

| Check | Result |
|---|---|
| Netlist check (`check.py`): every IC pin resolved by name against KiCad's verified symbol library, no pad on two nets, no single-ended nets, every power pin connected | 114 parts, 66 nets, 327 connections, 0 errors. One expected warning: CAN chip Vref (pin 5) is unused by design |
| KiCad design rule check on a fresh load of the final board | 0 errors, 0 unconnected pads. The only notes are "footprint not compared to library" (no library table on the design machine; no effect on manufacturing) |
| Board vs design (`verify_board.py`): every pad's net on the routed board compared to `design.py` | 386 pads, 0 mismatches |
| Copper width for load current | Narrowest output path 19.0 mm of copper (top + bottom); battery path 36–43 mm (inner + outer layers). About 9.5 mm is enough for 15 A on 1 oz copper |
| Thermal vias | 8 per switch chip into the battery planes |
| Fab limits vs JLCPCB 4-layer | Min track 0.25 mm, min clearance 0.15 mm, vias 0.6/0.3 mm, annular ring 0.15 mm. All standard, no surcharge sizes |
| Gerbers re-read by an independent Gerber reader (gerbonara) | 11 layers recognised (4 copper, masks, paste, silk, outline), outline 100 × 100 mm, drill files readable. Renders in `fab/` |

## Mistakes found and fixed during the design

1. **Duplicate part references:** channel parts named C11/C12 collided with the ESP32's decoupling caps. Switched to three-digit channel references.
2. **Parts overlapping:** the first placement had 21 overlapping parts, including the bottom connectors on a mounting hole. Fixed, and the board grew to 100 × 100 mm (still the cheapest JLCPCB size band).
3. **Output connector off the board:** J2's pins ran off the top edge when rotated to face the edge. Fixed by reversing its pin order, so OUT1 is at the top.
4. **Undersized vias:** the ESP32 module footprint came with 0.2 mm vias, a surcharge size at JLCPCB. Replaced with 0.3 mm vias.
5. **Made-up part numbers:** the parts list had placeholder resistor manufacturer numbers. Replaced with value, tolerance and size so JLCPCB's matcher picks real parts.
6. **Tracks on the inner planes:** the autorouter ran tracks on the inner ground and battery planes. The inner layers are now set as planes.
7. **Doubled vias:** the router echoed pre-placed vias and tracks back, which were imported twice. Now de-duplicated.
8. **Track widening broke clearance:** widening supply tracks caused clearance errors. Replaced with a true geometric collision check.
9. **Stranded ground pads:** some ground pads were cut off on small copper islands. Fixed by fanning out every ground and battery pad to the planes **before** routing.
10. **Regulator center pin cut off:** the router ran the LM2596 switch track between its center ground pin and ground tab. Fixed with a locked pin-to-tab link.
11. **Silent unrouted pin:** in one routing run the autorouter left the USB 5 V pin unconnected while reporting zero unrouted. Caught by the design rule check; the final board has 0 unconnected.
12. **Surge path through a thin track:** the TVS diode faced the wrong way for layout, so its battery pin sat outside the battery copper. Rotated.
13. **Capacitor in the wrong channel's copper:** channel 3's output capacitor sat inside channel 4's output copper. Moved.
14. **Design rules not saved with the board:** KiCad 7 keeps design rules in the project file, so the board reloaded with the wrong clearance and showed 294 false errors. Added `m50-pmu-rev-a-routed.kicad_pro`, and a fresh load is now clean.
15. **Silkscreen overlaps:** fixed, so every connector pin is labelled readably.
16. **C1 rated too low:** C1 (battery-side capacitor) was 35 V, below the surge diode's ~39 V clamp. Now 47 µF 50 V, the same part as C2.
17. **Parts list text JLCPCB couldn't read:** descriptions like "2.2k 1% 0805 thick film" made JLCPCB's matcher pick obscure zero-stock parts, and the 0 Ω line matched nothing. Every resistor and capacitor now carries an exact JLCPCB Basic-library part number (UNI-ROYAL 0805W8F series, YAGEO and Samsung capacitors).

## Open items: check these before ordering

1. **BTS7004-1EPP support values.** The datasheet hosts were blocked from the design machine. The pin map (from KiCad's verified library) and the footprint (Infineon's PG-TSDSO-14-22 outline) are right, but confirm the resistor and capacitor values against the datasheet application diagram. The table is in SPEC.md, and changes are parts-list only.
2. **Surge voltage vs the switch chips.** The SMCJ24A clamps at up to about 39 V at full surge current. Check the BTS7004-1EPP's maximum supply and load-dump rating in the datasheet. If it's lower, use a lower-voltage TVS (same footprint).
3. **Reversed battery.** There's no reverse-polarity protection on the high-current path. A reversed battery would conduct through the TVS and blow the 100 A main fuse, and the switch chips' own reverse-battery behaviour applies to the outputs (check the datasheet's "ReverSave" section). Wire carefully, or use keyed lugs.
4. **Current-sense pin in a fault.** In a fault the IS pin can push the ADC node above 3.3 V. The 4.7 kΩ series resistor limits the current into the ESP32 pin to well under 1 mA. Acceptable for a prototype; rev B could add a clamp diode.
5. **AMS1117 with a ceramic output capacitor.** Most AMS1117 versions are stable with the 22 µF ceramic. If 3.3 V is noisy on the bench, swap C7 for a 22 µF tantalum (same 1206 footprint).
6. **USB-only power.** With only USB connected, USB 5 V back-feeds the LM2596 output through D4. This is normally harmless for bench programming. Don't connect USB and 12 V while the board is in the car with a laptop on a different ground.
7. **Placement rotations.** JLCPCB's rotation conventions differ from KiCad's for some packages. Check every part in their placement preview: especially SOT-23, SOT-23-6, SOT-223, SOIC-8, TSDSO-14, TO-263, diodes and electrolytic capacitors.
8. **Parts JLCPCB may be short of.** Resistors and capacitors use exact Basic-library part numbers, which are always stocked. For anything that shows a shortfall, pick an in-stock equivalent in JLCPCB's search using these rules (all fit the existing footprints):
   - **C1, C2:** now set to SamYoung MVK 50V47 8×10 (LCSC C165625). Backups: Rubycon 50SKV47M8X10.5 (LCSC C2164312, 8 × 10.5 mm fits), or KEMET A767KN476M1HLAE029 polymer (LCSC C2161539, pricier). Any 47 µF, **50 V or higher**, 8 mm diameter SMD part rated to 105 °C works
   - **C4:** 220 µF, 10 V or higher, SMD aluminum electrolytic, 6.3 × 7.7 mm
   - **D1:** SMCJ24A or equivalent: SMC / DO-214AB package, **unidirectional** ("A", not "CA"), 24 V standoff, 1500 W
   - **D2, D3:** SS34 or equivalent: 3 A, 40 V Schottky, SMA / DO-214AC
   - **L1:** 33 µH, 3 A or more saturation current, shielded, 12 × 12 mm
   - **F1:** 1 A fast fuse, 1206, 32 V or higher. **F2:** 0.5 A hold resettable fuse, 1206
   - **D20:** NUP2105L (any maker), SOT-23. **LED2:** any blue 0805 LED
   - **U1 (ESP32-S3-WROOM-1U-N8), U11–U14 (BTS7004-1EPP):** no substitutes. If JLCPCB is short, use their "Pre-order" button on that line, or order from PCBWay, who buy parts from global distributors for you.
9. **Wi-Fi antenna.** The ESP32-S3-WROOM-1U needs an external 2.4 GHz antenna on its u.FL connector. It isn't in the parts list. Any u.FL 2.4 GHz antenna (about $3–5) works, mounted outside the enclosure.
10. **Terminal ratings.** Check the Phoenix MKDS 1,5/x-5,08 per-pin current rating in their datasheet. Each output uses two pins, which covers 15 A comfortably on paper.
11. **Heat.** Each channel should be run at its real load for 30 minutes on the bench and checked with a thermometer before it goes in the car.
12. **Board finish.** For a rally car, consider conformal coating after assembly, and mount the board in a sealed box away from the exhaust.

## Get a second opinion

Post `fab/render-top.png`, `fab/render-bottom-mirrored.png` and SPEC.md on
r/PrintedCircuitBoard or the EEVblog forum before ordering. Fresh eyes catch
things automated checks can't.
