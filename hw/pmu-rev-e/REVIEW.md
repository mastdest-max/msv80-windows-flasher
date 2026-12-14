# Design review: M50 PMU rev E

Rev E re-lays out rev D (sealed signal connectors on the left, power on the right)
and adds reverse-battery protection, PWM on every switched output, 21 A outputs,
switchable 5 V pull-ups, sleep mode, two H-bridges, a GPS backup supply and more
protection. Nothing here has been built or powered yet.

## Automated checks on the final files

| Check | Result |
|---|---|
| Netlist check (`check.py`) | 515 parts, 308 nets, 1,637 connections, 0 errors. Warnings are spare expander pins and unused chip outputs only |
| KiCad design rule check on a fresh load of the final board | 0 errors, 0 unconnected pads, no silkscreen problems. Only note: "footprint not compared to library" |
| Board vs design (`verify_board.py`) | 1,835 pads, 0 mismatches |
| Copper for load current | Outputs 1–16 at least 19 mm (top + bottom); 40 A outputs 18.7 mm; H-bridge outputs 20.6–25.5 mm. Battery side of the FETs 84.8 mm (top + inner 2); protected side 127 mm beside the FETs, 54.5 mm into the switch column |
| Fab limits vs JLCPCB 4-layer | Min track 0.25 mm, min clearance 0.13 mm, vias 0.6/0.3 mm, ring 0.15 mm |
| Gerbers re-read by an independent reader (gerbonara) | 11 layers, outline 192 × 260 mm, 3,654 drill hits. Renders in `fab/` |
| Firmware (`firmware/pmu_rev_e`) | Compiles for the ESP32-S3 (78 % of flash); 34/34 control simulation scenarios pass, including thermal cut-back, H-bridge over-current and sleep. The CAN database decodes the new messages exactly as the firmware packs them |

## Mistakes found and fixed during rev E

1. **Fuse footprint (also in rev B–D):** the 0.5 A sensor-supply fuse was listed as Bourns MF-MSMF050-2, an 1812-size part, on a 1206 footprint. Rev E uses the 1206 MF-NSMF050-2. **If you order rev D, ask JLCPCB to fit MF-NSMF050-2 instead.**
2. **Obsolete driver and stock checks:** parts were checked against LCSC. BTS7002-1EPP isn't stocked there (JLCPCB Global Sourcing, or fit BTS7004 for 15 A).
3. **Sealed connectors for power were rejected on purpose:** a 23-pin AMPSEAL would leave only about 2 mm of copper per 15–21 A output. Power outputs stay on screw terminals; all signals moved to AMPSEAL.
4. **Input threshold:** with the new 5 V pull-ups, an open switch reads about 4.3 V, under the old 5.0 V threshold, so every switch would have read as pressed. The firmware threshold is now 2.5 V.
5. **Reference clashes:** new sleep and GPS parts reused existing names (R71, R72, C72). Renamed.
6. **Overlaps on first placement:** sensor pull-up rows, the low-side fuses and the H-bridge terminal overlapping the bridges. Respaced and moved.
7. **Router left seven connections:** the board is larger and denser than rev D (33 minutes to route). The finish step now:
   - gives supply pads the router missed a via to their plane (the H-bridge bulk capacitors were joined to each other but not to the battery plane);
   - extends the battery plane under the FET controller;
   - retries leftovers with a whole-board search, starting exactly on fine-pitch pins and using real pad shapes and hole clearances.
   All seven are now routed and checked.
8. **Ground vias too close to the sealed connectors' locating holes:** ground stitching is now kept off the connector strip.
9. **Silkscreen:** labels collided with the H-bridge terminal and the connector pins, and the connectors' outlines ran past the board edge. Moved and tidied.

## Open items: check these before ordering

1. **Everything from rev B–D:** BTS7004 support values, injector clamp, the ESP32-S3-WROOM-1U-**N8**, part rotations in JLCPCB's preview.
2. **BTS7002-1EPP pinout and sense ratio:** same family and package as the BTS7004-1EPP, but confirm against its datasheet before ordering. `KILIS_7002` in the firmware is a placeholder.
3. **BTN8982TA:** slew-rate resistor value (5.1 kΩ fitted) and `KILIS_HB` (placeholder).
4. **LM74700-Q1:** VCAP capacitor (100 nF fitted, from VCAP to the battery side) and EN tied to the anode. Check both against the datasheet's typical application.
5. **PCA9555 I/O 5 V tolerance:** the pull-up switches hold the expander pins at 5 V when off. NXP lists 5 V tolerant I/O; confirm for the exact part.
6. **Sleep:** the LM2596 ON/OFF pin is pulled to the logic supply through 100 kΩ, with a 15 V zener. Check the start-button wake on the bench before relying on it.
7. **H-bridge current:** each bridge's supply and ground run through 8 vias, so about 10 A continuous. Fine for wipers and actuators, not for big motors.
8. **Heat:** test each output at its real load and watch the board temperatures (`TEMP_WARN_C` / `TEMP_CUT_C`) with the board in its case on the thermal pad.
9. **Cost:** 192 × 260 mm with 515 parts, so the JLCPCB quote will be well above rev D's. The AMPSEAL headers and plugs are about $10–15 each set.

## Get a second opinion

Post the renders and SPEC.md on r/PrintedCircuitBoard or the EEVblog forum before ordering.
