# Design review: M50 PMU rev F

Rev F is rev E's circuit on a smaller board: 198 × 196 mm instead of 192 × 260 mm (22 % less area).
- **Outputs:** outputs 1–8 leave on the right edge and outputs 9–16 on the bottom edge (option B, L-shaped). Each output has one 24 A terminal pin (option D).
- **Passives:** 0603 instead of 0805, and four-resistor arrays for the pull-ups.
- **Case mounting:** 13 M3 holes, 6 more than rev E, placed after routing wherever the copper left room. `mount_holes.json` lists them, and `hw/enclosure/` taps the heat-spreader plate to match.

## Automated checks on the final files

| Check | Result |
|---|---|
| Netlist (`check.py`) | 493 parts, 0 errors. Two warnings: the unused ALERT pins on U53/U54 |
| Design rule check, on a fresh load of `m50-pmu-rev-f-routed.kicad_pcb` | **0 errors, 0 unconnected.** The 199 `lib_footprint_issues` only mean KiCad can't find its library table here |
| Board vs design (`verify_board.py`, `verify.txt`) | 1,819 pads, 0 mismatches. Output copper is at least 9.1 mm wide on every 24 A output, 18.7 mm on the two 40 A outputs, and 10 mm on the H-bridges. Every output switch has 8 thermal vias |
| JLCPCB files (`fab/`) | 16 Gerber files. The parts list (75 lines) and placement file name the same 454 parts |
| Gerbers | Re-read with gerbonara (an independent reader), which produced `fab/render-top.png` and `fab/render-bottom-mirrored.png` |
| Enclosure (`hw/enclosure/`) | Sealed welded tub with TE's AMPSEAL panel cutouts, generated from this board and checked by reading the cut file back: every cutout is centred on its header, 11.80 mm above the board |
| Virtual test (`sim/run_all.sh`) | Wiring trace 192/192, virtual bench 106/106, CAN decode 9/9, SPICE 55/57 (the 2 remaining are wiring-fault cases, listed below) |

## Mistakes found and fixed during rev F

**Layout**
1. **The autorouter shorted two nets.** It ran SPI_MOSI across the +5 V track on the bottom layer. The finish step now finds any signal that crosses another net, removes its whole route and reroutes it.
2. **SD card data pin not reached.** J8 pin 3 (SPI_MOSI) sits in a 0.25 mm gap between its neighbours. The leftover router now starts at the pad, so its grid lines up with the pin, and it has finer passes.
3. **CAN2L left unrouted.** It was blocked by an earlier reroute. Leftover connections are now routed longest first.
4. **Ground vias too close to the new mounting holes, and stacked vias.** Stitching now keeps 2.6 mm from every hole, and the leftover router never stacks two vias of the same net.
5. **The battery-protection controller (U60) was outside the battery plane.** The inner-layer battery plane now reaches it.
6. **Supercap thermal spokes (C790).** A reroute left its ground lead with one spoke on the bottom layer. It also ties to the inner ground planes, and fewer spokes make hand-soldering easier, so `m50-pmu-rev-f-routed.kicad_dru` allows one spoke for that part only.
7. **Silkscreen.** The output 9–16 numbers overlapped the taller 24 A terminal's outline, so they moved to the free strip above it.

**Found by the virtual test, then fixed** (also in the rev B–E firmware where the code is shared)

8. **Ignition could switch on at every boot (firmware, all revisions).** `pinMode()` leaves the pin's output latch at 0, and `digitalWrite()` before `pinMode()` is ignored. So the ignition-set line was driven low (on) for a moment at every ESP32 boot, including the watchdog resets that can happen while the board stays awake after switch-off. The firmware now sets the latch high with `gpio_set_level()` before making the pin an output. **Still worth a scope check on IGN_SET_N during a reset on the real board.**
9. **PWM outputs stayed on after a reset (firmware, rev E/F).**
   - **Cause:** the PCA9685 keeps its registers through an ESP32 reset, and the "all off" write went out before auto-increment was on, so it didn't land. The firmware's "last value" cache also started at 0, so a later "off" was never sent.
   - **Fix:** auto-increment is set first, every channel is cleared, and the first request for each channel is always written.
10. **Coolant could never be read (BOM).** The coolant input's 2.2 kΩ pull-up (R3053) was marked "not fitted", so the reading was always missing and fan stage 2 could never run. **R3053 is now fitted.**
11. **Tach level too low (BOM).** The tach divider gave 2.1 V at 12 V, under the ESP32-S3's 2.48 V guaranteed-high level. **R3002 is now 6.8 kΩ** (2.8 V at 12 V).
12. **Board might not stay asleep on a weak battery (BOM).** The start-button wake diode loads the regulator's off line through the input divider. With 100 kΩ the line sat at 1.6 V at 9 V, below the 2.0 V the regulator needs to stay off. **R70 is now 22 kΩ** (4.2 V at 9 V). Sleep current rises to about 0.3 mA, still negligible for the battery.
13. **Wheel-speed input below the comparator's limit (BOM).** A 50 V variable-reluctance peak took the LM2903 input to −0.31 V. **R61–R64 are now 22 kΩ** (−0.29 V). The small 0.3 V signal at low speed still switches cleanly.
14. **Stale firmware comments** about expander pins and pull-ups, updated.

## Known limits (wiring faults only, not fixed)

- **12 V on a 5 V sensor pin** puts 3.95 V on the ADS1115 for that sensor (its limit is 3.6 V). The input resistors keep the current small, but the other three readings on that chip are wrong while the fault lasts.
- **A shorted output** can pull the current-sense line to 3.95 V at the ESP32 (0.55 mA into its protection diode through R11). The output switches off on the fault, which ends it.

The virtual test does not cover heat, radio, electrical noise, assembly faults or how the DME reacts.

## Open items: check these before ordering

1. **Rev E's list still applies:**
   - BTS7004/BTS7002 support values and sense ratios.
   - BTN8982TA slew resistor.
   - LM74700-Q1 VCAP and EN.
   - PCA9555 5 V tolerance.
   - The exact ESP32 module: ESP32-S3-WROOM-1U-**N8**.
   - Part rotations in JLCPCB's preview.
2. **Hand-soldered parts, bought separately:**
   - J2 and J10: Phoenix MKDS 3/8-5,08 (24 A per pin), 2 pieces.
   - J14: MKDS 3/4-5,08.
   - J20–J22: TE 1-776087-1 AMPSEAL 23-pin, gold. Add the 770680-1 plugs and gold contacts.
   - C790: 0.22–1 F, 5.5 V supercap.
3. **Lines without an LCSC number:** about 35 lines have only a manufacturer part number. If JLCPCB's matcher picks a different part or shows a shortfall, search that line by the part number shown, or send me a screenshot.
4. **BTS7002 stock:** not stocked at LCSC. Use JLCPCB Global Sourcing, or fit BTS7004 (15 A) on outputs 3, 5, 6, 7, 11 and 12.
5. **Case:** the AMPSEAL cutouts come from TE drawing C-776087 E12. Before ordering, measure your glove box against the 264 × 274 × 52 mm box, plus about 100 mm on the connector side.
6. **Heat:** in the closed case on its thermal pad, run each output at its real load for 30 minutes. Watch the board temperatures on the phone page; they should settle under about 70 °C.

## Get a second opinion

Post `fab/render-top.png`, `SPEC.md` and this file on r/PrintedCircuitBoard before ordering.
