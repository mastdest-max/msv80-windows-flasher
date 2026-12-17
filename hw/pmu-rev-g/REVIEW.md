# Design review: M50 PMU rev G

Rev G is rev F plus 15 universal inputs (IN8–IN22) on a fourth sealed AMPSEAL connector (J23).
- **Inputs:** 30 assignable (IN1–IN22 + 8 sensor inputs) against 28 switched outputs. With the CAN input module, 46.
- **How the new inputs work:** each has rev F's input circuit (22 kΩ / 4.7 kΩ divider, 10 nF, BAT54S clamp) and a firmware-switchable 4.7 kΩ pull-up to 5 V (AO3401 + resistor arrays, enabled by PCA9555 U19 at 0x24).
  - All 15, plus IN7, are read through one 16-channel analog mux (CD74HC4067, U20) on the ESP32 pin IN7 used before.
  - A small PCA9536 (U11, I2C 0x41) beside the mux drives its 4 select lines.
- **Layout:** everything from rev F is unchanged and in the same place, moved down 64.5 mm. The new circuits fill a band across the top. Board 198 × 260.5 mm.
- **Routing:** rev F's routing was reused for the unchanged area. Only the new band and the connections that changed were routed fresh.

## Automated checks on the final files

| Check | Result |
|---|---|
| Netlist (`check.py`) | 586 parts, 0 errors. Warnings are unused pins (U19 INT and P1.7, etc.) |
| Design rule check, on a fresh load of `m50-pmu-rev-g-routed.kicad_pcb` | **0 errors, 0 unconnected.** The 199 `lib_footprint_issues` only mean KiCad can't find its library table here |
| Board vs design (`verify_board.py`, `verify.txt`) | 2,148 pads, 0 mismatches. Output copper at least 9.3 mm on every 24 A output, 18.7 mm on the two 40 A outputs, 10 mm on the H-bridges. 8 thermal vias under every output switch |
| JLCPCB files (`fab/`) | 16 Gerber files. Parts list (78 lines) and placement file name the same 544 parts |
| Gerbers | Re-read with gerbonara, which drew `fab/render-top.png` |
| Case (`sendcutsend/`) | Generated from this board: four AMPSEAL cutouts, 20 M3 clamp holes, every fit check passes (with 300 mm antenna pigtails) |
| Firmware | Compiles with `HAS_INPUT_MUX = true` (82 % of the app slot). Logic tests, preview parity and the virtual bench pass as on rev F |

## Problems found and fixed during rev G

1. **Routing time.** Routing the whole board from scratch ran for over 2 hours without finishing. `seed.py` now copies rev F's routing into rev G (every net whose pads are unchanged), locks it, and leaves only the new work to the router: about 15 minutes.
2. **Mux select lines had no way out.** The first design drove the mux from U4's spare pins P0.1–P0.4. Those pins sit in a pocket fully enclosed by rev F's copper, so neither router could reach them. The select lines now come from **U11, a PCA9536** right next to the mux, on the I2C bus that already reaches the band. U4's pins are spare again, as on rev F.
3. **Sensor 5 V split in two.** After the reroute, the new band's 5V_OUT copper (with J21's upper 5 V pins and J23) was cut off from the main 5V_OUT. No outer-layer path was free, so a **0.35 mm track on inner layer 2** runs between J21's pin rows (5.5, 95.4) → (9.5, 105.4) mm. Inner layer 1 stays solid ground underneath. It only carries the sensor supply (fused at 0.5 A).
4. **USB connector moved** to the new top edge. Its ground stubs to the old position were cut, and its nets rerouted.
5. **J23 treated like J20–J22:** solid ground-pad connections, and the outline past the board edge moved to the assembly layer.
6. **14 dangling track stubs** left by the reroutes removed.

## Open items: check these before ordering

1. **Everything in rev F's REVIEW.md still applies:** datasheet values, BTS7002 sourcing, ESP32-S3-WROOM-1U-**N8**, part rotations, and hand-soldered parts. There's now a fourth AMPSEAL header and plug (J23).
2. **U11 PCA9536D,118 (LCSC C2688883):** check stock when ordering. TI's PCA9536DR is the same pinout in SOIC-8 if NXP's is short.
3. **Firmware:** set `HAS_INPUT_MUX = true` in `firmware/pmu_rev_e/config.h` for this board (false for rev E/F).
4. **The mux adds a little settling time:** each input is read every ~20 ms, which is fine for switches and slow sensors. Use IN1–IN6 or the 0–5 V sensor inputs for anything fast.
5. **Case:** 226 × 300.5 mm inside (266 × 340.5 mm with flanges). Measure the glove box first; rev G is 64.5 mm longer than rev F.
6. **Not tested on hardware:** as with every revision, no board has been built yet.
