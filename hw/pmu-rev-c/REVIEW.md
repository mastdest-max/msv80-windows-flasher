# Design review: M50 PMU rev C

Rev C is rev B plus eight outputs (9–16), a third I/O expander (U14) and a second
battery stud (J11). Everything rev B had is unchanged and in the same place, so
rev B's review still applies (`../pmu-rev-b/REVIEW.md`). This page covers what
is new. Nothing here has been built or powered yet.

## Automated checks on the final files

| Check | Result |
|---|---|
| Netlist check (`check.py`) | 322 parts, 188 nets, 1,034 connections, 0 errors |
| KiCad design rule check on a fresh load of the final board | 0 errors, 0 unconnected pads, no silkscreen overlaps. Only remaining note: "footprint not compared to library" |
| Board vs design (`verify_board.py`) | 1,186 pads, 0 mismatches |
| Copper for load current | All 16 output paths at least 19.1 mm of copper (top + bottom), each a single unbroken area. Battery feed from J1: narrowest 24.9 mm. Switch column: about 40 mm all the way down, fed from both J1 (top) and J11 (bottom) |
| Thermal vias | 8 per switch chip, all 16 |
| Fab limits vs JLCPCB 4-layer | Min track 0.25 mm, min clearance 0.13 mm, vias 0.6/0.3 mm, ring 0.15 mm. No surcharge sizes |
| Gerbers re-read by an independent reader (gerbonara) | 11 layers, outline 174 × 180 mm, 2,604 drill hits. Renders in `fab/` |
| Firmware (`firmware/pmu_rev_c`) | Compiles for the ESP32-S3 (78 % of flash); 24/24 simulation scenarios pass |

## Mistakes found and fixed during rev C

1. **Signals routed through the output copper:** on the first route, the autorouter ran two input signals (GPIO_IN7 and IN8) straight down through the copper of outputs 4–7. That split those outputs' copper into pieces (the rule check caught it as 5 unconnected items), and would have put logic signals under 15 A of switching current. The router now gets keep-out areas over all output copper, so no other signal can pass through it.
2. **One connection left unrouted (WS3, wheel speed 3):** the autorouter and the simple repair step both failed on it, because it is boxed in by other wires on both outer layers. A grid maze router now runs in the finish step for anything left over. It found a clean 4-via path, checked against every other track, via and pad.
3. **Part labels on copper:** the 16 switch chips' reference labels sat on their own exposed pads and vias, and the J4 pin labels crossed the connector outline. References that collide now move to the assembly layer, and the J4 labels sit clear of the connector.
4. **CAN layout kept compatible:** instead of lengthening rev B's 0x103 message (which would have broken decoding for a rev B board), outputs 9–16 use their own messages: 0x104 (currents), 0x105 (on/fault) and 0x301 (dash commands). One `m50-can.dbc` covers both boards.

## Open items: check these before ordering

1. **Everything in rev B's open items** (datasheet values, injector clamp, DME fault codes, speedometer output, the N8 ESP32 variant, part rotations, microSD access).
2. **Total current:** connect **both** battery studs (J1 and J11) with equal cables from the same fused feed. Keep everything switched on at once under about 60 A, and still test each output at its real load for 30 minutes.
3. **Amplifier power:** a subwoofer amp's main power must come straight from the battery through its own fuse. Output 10 only switches its turn-on wire (under 1 A).
4. **Board size and cost:** the lower-left area is mostly empty because the switch column sets the height. It's 174 × 180 mm, so JLCPCB's quote will be noticeably higher than rev B's. A narrower rev D could save cost if that matters.
5. **Screw terminals:** J2 and J10 are both 16-way 5.08 mm. Each pair of pins carries one output, so use both pins per output for anything over about 8 A.

## Get a second opinion

Post the renders and SPEC.md on r/PrintedCircuitBoard or the EEVblog forum before ordering.
