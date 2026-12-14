# Virtual test of the M50 PMU (rev F board + `firmware/pmu_rev_e`)

A "fake bench" for the board before any hardware exists. It runs in three layers:

```
sh sim/run_all.sh        # all three layers, then a pass/fail summary (about 1 minute)
```

Each layer can also run on its own:

```
python3 sim/trace_netlist.py                 # layer 1
sh sim/bench/build.sh && sim/bench/build/bench sim/bench/build/libfw.so sim/bench/build/can.log
python3 sim/bench/decode_can.py sim/bench/build/can.log
python3 sim/spice/run_spice.py               # layer 3 (needs ngspice: apt-get install -y ngspice)
```

Full output goes to `sim/results/`. `sim/signal_table.md` lists every firmware signal and where it leaves the board.

## What each layer proves

**1. Wiring trace (`trace_netlist.py`)** takes the rev F netlist from `hw/pmu-rev-f/design.py`, plus the routed board
when it exists. For every signal the firmware drives or reads, it walks the path pin by pin: ESP32 pin, net,
series resistor, chip pin, output net, connector pin. It checks that the trace matches:
- the pin numbers in `config.h`;
- the I2C addresses set by the address pins;
- the scaling constants against the resistor values;
- the pin tables in `docs/HARNESS.md`.

It also checks that every pad on `m50-pmu-rev-f-routed.kicad_pcb` carries the net the design says.

**2. Virtual bench (`bench/`)** compiles the real firmware sources, unchanged, for the PC.
- **What's modelled:** each chip at register level:
  - the four PCA9555 expanders, the PCA9685 and the four ADS1115s;
  - the LSM6DSL motion sensor and the u-blox GPS over DDC;
  - the MCP2515 on SPI and the TWAI controller.
- **The board around them:** the 74HC74 ignition latch (C33 included), the kill FETs, and the PROFET outputs with
  their current sense. Also the input dividers and switchable pull-ups, the H-bridges, and the sleep / wake supply logic.
- **The car:** an engine model (cranking, idle, full throttle against the fuel cut), wheel speeds, coolant NTC and
  board temperatures.
- **Resets:** a watchdog reset reloads the firmware library with fresh variables while the chips keep their state,
  as on the real board.
- **Scenarios:**
  - power-up, ignition on, cranking with the clutch interlock and the 5 s limit, hold to switch off;
  - ESP32 reset with the engine running, and with the ignition off;
  - kill switch, launch control with the per-cylinder cut, tach loss, the 15 s limit;
  - fan stage 1 to stage 2 hand-over, thermal cut-back;
  - over-current trip and retries, current readings, H-bridge forward / reverse / brake / stall;
  - configuration over CAN, sleep after 10 minutes, wake on start.
- **CAN check:** every CAN frame is logged and decoded with `out/m50-can.dbc`.

**3. SPICE (`spice/`)** uses ngspice with values from `design.py`. It covers:
- **Input protection:** the input divider and clamp at 0 / 12 / 18 / −12 V, plus the tach logic level.
- **Sensor input:** a 0–5 V sensor input with 12 V applied.
- **Wheel speed:** VR conditioning at 0.3 V / 20 Hz and 50 V / 2 kHz.
- **Injector cut:** the cut MOSFET switching off a live 12 Ω / 2.5 mH injector, with the SMBJ58A clamp.
- **Sleep circuit:** the BUCK_OFF level in every state at 9 / 12 / 14.4 / 30 V.
- **Current sense:** scaling at 1 / 10 / 21 A, and the switch-fault level.

## What it cannot prove

- **Heat:** copper temperature rise, switch-chip heating and the enclosure. Measure these on the bench (30 min per channel).
- **RF and noise:** GPS and Wi-Fi antennas, CAN signal quality, ignition noise on the inputs, ground bounce.
- **Real chip timing:** I2C bus speed and clock stretching, ADC settling, PROFET switching and current-limit behaviour, the
  ESP32 boot ROM. The models are ideal; the PROFET sense ratios are the placeholders from `config.h`.
- **Assembly:** wrong or rotated parts, solder faults, wrong JLCPCB substitutions.
- **The DME:** how the Motronic reacts to injector cut (fault codes, fuel trims) and to the extra loading.
- **Wi-Fi web app and SD logging:** these are stubbed out of the bench.

## Latest results

Firmware tested: `firmware/pmu_rev_e` with the configuration system and the fixes below. Board: rev F, routed and final.

| Layer | Passed | Failed |
|---|---|---|
| Wiring trace | 192 | 0 |
| Virtual bench | 106 | 0 |
| CAN decode | 9 | 0 |
| SPICE | 55 | 2 |

The 2 SPICE failures are wiring-fault cases kept as known limits: 12 V on a 5 V sensor pin, and the current-sense line
during an output short. See `hw/pmu-rev-f/REVIEW.md`.

### Fixes made after the first run

- **Firmware:**
  - Ignition-latch pins set high before `pinMode()`, using `gpio_set_level()`.
  - PCA9685 cleared correctly after a reset.
  - Stale comments updated.
- **Rev F parts list:**
  - R3053 (coolant pull-up) fitted.
  - R3002 (tach) 4.7k to 6.8k.
  - R70 (sleep) 100k to 22k.
  - R61–R64 (wheel speed) 10k to 22k.
- **Bench model:** now models `gpio_set_level()`, and ignores `digitalWrite()` on a pin `pinMode()` has not set up, as the real core does. It also models rev F as built, with R3053 fitted.

### Problems found in the first run (all fixed except the analog fault cases)


1. **Watchdog reset leaves PWM outputs on.** `io.cpp:31` (`pcaBegin`) writes the 4-byte ALL_LED block before
   auto-increment is on, so all four bytes land in one register and nothing is switched off.
   - **Effect:** after an ESP32 reset, outputs 5–18 that were on stay physically on, while the firmware thinks they're off.
     `io.cpp:171` starts `last[]` at 0, so a dash "off" request is never written to the chip.
   - **Bench result:** lights, dash, radio and amp all stayed on, and a "lights off" request did nothing.
   - **Fix:** set auto-increment (MODE1 = 0x30) before the ALL_LED write, and start `last[]` at −1.
2. **Every ESP32 boot can switch the ignition on.** `io.cpp:55-57` calls `pinMode(OUTPUT_OPEN_DRAIN)` before
   `digitalWrite(HIGH)`. The ESP32's output register starts at 0, so IGN_SET_N is driven low for microseconds.
   - **Why it matters:** IGN_SET_N has no filter capacitor (IGN_CLR_N has C33), so this sets the 74HC74.
   - **Bench result:** USB power-up, and a watchdog reset during the 10 minutes the board stays awake after
     switch-off, both turned the ignition on.
   - **Fix:** `gpio_set_level(pin, 1)` before `pinMode`, or keep the pins as inputs and switch to output only inside
     `pulse()`.
   - **Confirm on hardware:** this depends on how the Arduino core's `pinMode` behaves, so check with a scope on
     IGN_SET_N during a reset.
3. **Coolant temperature can never be read on rev F.**
   - **The mismatch:** `config.h:92-93` (`CLT_PULLUP`) and `io.cpp` assume a 2.2k pull-up to VIN_LOG on IN5. That's
     R3053, which is DNP in `design.py:423`. `settings_core.cpp:120` refuses the 5 V pull-up on IN5.
   - **Result:** coolant always reads NaN, so fan stage 1 always runs with the ignition on and stage 2 never runs.
   - **Same fault elsewhere:** the 5 V pull-up gives 172 °C at a true 90 °C, because the maths assumes the other network.
   - **Fix:** either fit R3053 (the bench then passes every fan-stage check), or rewrite the coolant maths for the
     4.7k / 5 V pull-up and allow it in the validator.
4. **The tach logic-high is below the ESP32-S3's guaranteed level.** The 22k / 4.7k divider gives 2.11 V at 12 V and
   2.46 V at 14 V on IO21. The ESP32-S3's guaranteed VIH is 2.48 V.
   - **Fix:** change R3002 to about 6.8k (2.8 V at 12 V, 3.3 V at 14 V; above that the clamp holds it).
5. **The board might not stay asleep on a low battery.** Asleep at 9 V, BUCK_OFF sits at only 1.6–1.7 V (LM2596
   OFF needs at least 2.0 V); at 12 V it's 2.1–2.3 V.
   - **Cause:** D71 loads BUCK_OFF through IN3's 26.7k divider and into the unpowered 3V3 rail.
   - **Effect:** a weak battery may wake the board, which then drains it further.
   - **Fix:** raise the IN3 divider impedance, or put a resistor in series with D71.
6. **Smaller analog margins:**
   - **Sensor inputs:** 12 V on a sensor input puts 3.95 V on the ADS1115 (abs max 3.6 V). There's no clamp on
     AN1–8, so that ADC's other channels read wrong during the fault.
   - **Switch faults:** a switch fault drives IO1 to 3.95 V through R11 (0.55 mA).
   - **VR sensors:** a 50 V VR signal pulls the LM2903 input to −0.31 V (abs max −0.3 V).
7. **Stale comments.** In `config.h:26-27` and `:86`, the comments still describe the rev D expander pins and the R30x3
   pull-ups.

### What passed

- **Wiring:** every firmware pin, address, scaling constant and harness pin traces correctly. The routed board's 1,819
  pads all match the design.
- **Ignition and starter:**
  - start/stop, the clutch interlock, the 5 s crank limit and lockout, and hold to switch off all behave;
  - with the engine running, a watchdog reset keeps IGN/INJ on through the hardware latch and never cranks.
- **Kill:** cuts IGN/INJ in hardware instantly, and everything else within 20 ms.
- **Launch control:**
  - the injector MOSFET pattern always equals the firmware's cut mask and follows the firing order;
  - it holds the engine at about 4,800 rpm against full throttle;
  - it releases the cut on tach loss and after 15 s.
- **Fans:** with R3053 fitted, the hand-over is break-before-make (200 ms) and the stages are never both on.
- **Thermal cut-back:** sheds the right outputs with 10 °C hysteresis.
- **Over-current:**
  - trips in under 300 ms and gives up after 3 retries;
  - a dead short trips in 130 ms;
  - IGN is reported but never cut.
- **Current readings:** within 1 %.
- **H-bridges:** forward, reverse and brake all correct, and the stall trips.
- **Config over CAN:** PIN unlock, lock while running, range check, saving to flash across a reboot, and the PIN lockout.
- **Sleep:** the logic supply switches off at 10.0 min and wakes on start.
- **CAN:** both buses carry the same 20 messages, and all of them decode with the DBC.
- **Injector cut (SPICE):** a cut mid-pulse closes the injector, and Vds peaks at 70 V (100 V part).
