# Design review: M50 PMU rev B

What was checked, what was found and fixed, and what still needs a person to
look at before ordering. Nothing here has been built or powered yet.

## Automated checks on the final files

| Check | Result |
|---|---|
| Netlist check (`check.py`): IC pins resolved against KiCad's verified symbols; dual-unit chips checked pad by pad | 262 parts, 148 nets, 808 connections, 0 errors. Warnings are spare expander pins and unused chip outputs only |
| KiCad design rule check on a fresh load of the final board | 0 errors, 0 unconnected pads. Remaining notes: Micro-Fit pin labels crossing the connector outline (cosmetic) and "footprint not compared to library" |
| Board vs design (`verify_board.py`) | 919 pads, 0 mismatches |
| Copper for load current | Every output path at least 19.1 mm of copper (top + bottom). Battery feed narrowest 18.8 mm between the studs and the switch column. **Keep the total board current under about 40 A**; a second battery stud next to the switch column would raise that in a rev C |
| Thermal vias | 8 per switch chip |
| Fab limits vs JLCPCB 4-layer | Min track 0.25 mm, min clearance 0.13 mm (JLCPCB about 0.09), vias 0.6/0.3 mm, ring 0.15 mm. No surcharge sizes |
| Gerbers re-read by an independent reader (gerbonara) | 11 layers, outline 174 × 100 mm, 1,272 drill hits. Renders in `fab/` |

## Mistakes found and fixed during the design

1. **Starter on a boot-noisy pin:** the starter output was first on the ESP32's TXD0, which prints the boot log at every reset, so the starter relay could have clicked on at every reset. Moved to RXD0 (an input until firmware sets it), held off by a pull-down.
2. **Kill fighting the firmware:** the hardware kill pulls the latch's clear line low, so the firmware could short against it if it drove IO40 high. The fix is a firmware rule: IO39/IO40 must be open-drain (SPEC.md, firmware rules).
3. **Expander pins float high at reset:** the PCA9555 has internal pull-ups, so a 100 kΩ pull-down would have left outputs half-on at power-up. All expander-driven lines use 10 kΩ pull-downs instead.
4. **Dual-unit chips wired by name:** the 74HC74 and LM2903 repeat pin names across their two halves, so wiring by name would have tied both halves together. They are wired by pin number, and the checker requires every pad to be used.
5. **Reference clashes:** input resistors (R101…) collided with output channel refs, and the CAN termination resistors collided with the SD pull-ups. Renumbered.
6. **Output terminal left behind:** when the board grew, the output terminal J2 was not moved with the switch column and sat on top of the chips. Moved.
7. **Parts overlapping:** the first placement had 35 overlapping parts, mostly because the injector MOSFETs (11 × 7 mm) and SD socket were bigger than allowed for. The board grew to 174 × 100 mm, and each injector channel has its own cell.
8. **Output filter capacitors touching the terminal:** with only 1.2 mm between the switch pins and the terminal, the capacitors overlapped it. Board widened 4 mm.
9. **Injector gate supply route impossible:** the six gate pull-ups were fed from output 2, which needed a long track across the board that couldn't be routed. They now feed from the protected 12 V logic supply. The fuel cut still fails safe (gates held on), and with output 2 off the injectors have no power anyway.
10. **Regulator tab vias added after routing:** they landed on a track routed under the regulator. They are now placed before routing, so the router avoids them.
11. **Routing stalls:** Freerouting 2.1 left 2–4 connections unrouted and ignored every pass limit, so it never wrote a result. Routing uses Freerouting 1.9, which honours its pass limit, plus a repair step that wires any leftover connection with collision-checked tracks.

## Open items: check these before ordering

1. **Datasheet values:** the BTS7004-1EPP support values and the surge clamp vs the chip's ratings, as rev A (rev A SPEC.md has the table).
2. **Injector clamp:** the SMBJ58A becomes the injectors' turn-off clamp (about 65–90 V). The injectors may close very slightly differently from stock. Check fuel trims and idle after install; a higher-voltage clamp (e.g. SMBJ70A, same footprint) is an option.
3. **DME fault codes:** while cutting fuel, the DME sees an open injector and may set a fault code. Expected and harmless, but don't be surprised by a check-engine light after launches.
4. **Speedometer output:** open-drain by default. Fit R21 if the E36 cluster needs a driven 12 V square wave. Bench test with the cluster first.
5. **ESP32 variant:** it must be ESP32-S3-WROOM-1U-**N8**. Versions with PSRAM (N8R2/N8R8) use IO35–IO37 internally, which this board uses for wheel speed.
6. **Placement rotations:** check every part in JLCPCB's preview, especially SOT-23, SOT-223, SOIC, TSSOP, TSDSO, TO-252, TO-263, diodes and electrolytics.
7. **microSD access:** the socket opening faces the top edge with about 6 mm to spare, so cards slide in over the board. Make sure the enclosure leaves room.
8. **Heat:** run each output at its real load for 30 minutes on the bench. Total board current is best kept under about 50 A.
9. **Firmware:** none for rev B yet. Follow the firmware rules in SPEC.md, and bench test the kill input and the ignition latch before connecting the car.

## Get a second opinion

Post the renders and SPEC.md on r/PrintedCircuitBoard or the EEVblog forum before ordering.
