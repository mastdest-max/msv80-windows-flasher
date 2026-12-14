# Design review: M50 PMU rev D

Rev D is rev C plus: two 40 A outputs (17–18) on M5 studs, eight low-side
outputs (J15), eight more 0–5 V sensor inputs (J16), a motion sensor (U17) and
a GPS (U18). Everything from rev C is unchanged and in the same place, so the rev
B and rev C reviews still apply. Nothing here has been built or powered yet.

## Automated checks on the final files

| Check | Result |
|---|---|
| Netlist check (`check.py`) | 403 parts, 240 nets, 1,294 connections, 0 errors. Warnings are spare expander pins and unused chip outputs only |
| KiCad design rule check on a fresh load of the final board | 0 errors, 0 unconnected pads, no silkscreen problems. Only note: "footprint not compared to library" |
| Board vs design (`verify_board.py`) | 1,490 pads, 0 mismatches |
| Copper for load current | Outputs 1–16: at least 19.1 mm (top + bottom). Outputs 17–18: 18.8 mm, one solid area per layer, about 10 mm from switch to stud. Battery feed from J1: narrowest 23.9 mm |
| GPS RF path | Pre-routed 0.35 mm (about 50 Ω on JLCPCB's 4-layer stack), 5 mm long, solid ground on the layer below |
| Fab limits vs JLCPCB 4-layer | Min track 0.25 mm, min clearance 0.13 mm, vias 0.6/0.3 mm. No surcharge sizes |
| Gerbers re-read by an independent reader (gerbonara) | 11 layers, outline 174 × 180 mm, 2,335 drill hits. Renders in `fab/` |
| Firmware (`firmware/pmu_rev_d`) | Compiles for the ESP32-S3 (78 % of flash); 24/24 control simulation scenarios pass. The CAN database decodes the new messages exactly as the firmware packs them |

## Mistakes found and fixed during rev D

1. **Pull-down resistors on top of the motion sensor:** the first placement put the low-side pull-downs over the IMU and its capacitor. Moved up a row.
2. **Antenna bias through the u.FL keep-out:** the u.FL footprint forbids copper between its pins. The bias inductor now joins the antenna line on the other side of the DC-block capacitor.
3. **Ground via inside the u.FL keep-out:** the automatic ground fan-out put a via under the connector. The u.FL is now excluded; its shield joins the top ground pour directly.
4. **Repair step bridging layers without a via:** when the autorouter left two gaps (a VBAT feed and sensor input 2), the repair step joined top-layer pads with a bottom-layer track and no via. The rule check caught it. Repairs now only use a layer both ends are on, and the maze router (with vias) handles the rest.
5. **Obsolete driver chip:** TI's ULN2803A showed no stock and is listed as obsolete. Rev D uses Toshiba's TBD62083AFWG (same pinout, made for 3.3 V logic, about 36,000 at LCSC).
6. **Unsafe GPS pins avoided:** only IO3, IO45 and IO46 were free, and IO45/IO46 are boot-strapping pins that a GPS output could upset. The GPS shares the I2C bus instead, and only its time pulse uses a pin (IO3).

## Open items: check these before ordering

1. **Everything in rev B's and rev C's open items** (datasheet values, injector clamp, DME fault codes, the N8 ESP32 variant, part rotations).
2. **BTS50010-1TAD current sense ratio (kILIS):** the firmware uses a placeholder (`KILIS_HC`). Read it from the Infineon datasheet and check with a known load. One user report says the IS voltage can rise well above 3.3 V on a fault; the board's 10 kΩ + clamp diode protect the ADC.
3. **GPS details from the u-blox integration manual:** VIO_SEL left open selects 3.3 V I/O (checked). Confirm the active-antenna bias arrangement (10 Ω + 27 nH from VCC_RF, with a series DC-block capacitor) and the internal pull-up on RESET.
4. **Low-side outputs are not short-circuit protected:** feed their loads from a PMU output so a short trips that output.
5. **Motion sensor orientation:** set `IMU_AXIS` in `config.h` after mounting (README explains).
6. **I2C bus:** ten devices on one bus at 400 kHz with 2.2 kΩ pull-ups. If the bench test shows errors, drop to 100 kHz in `ioBegin()`.
7. **Cost:** rev D adds about 40 parts. The GPS module (about $10–15 at LCSC, more at quantity 1) and the two BTS50010 switches are the main additions.

## Get a second opinion

Post the renders and SPEC.md on r/PrintedCircuitBoard or the EEVblog forum before ordering.
