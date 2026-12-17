# M50 PMU rev E firmware

Firmware for the rev E board (`hw/pmu-rev-e`). It is the rev D firmware plus PWM on outputs
5–18 (PCA9685), two H-bridges, switchable 5 V pull-ups on all 15 inputs, sleep mode,
board temperature cut-back and the battery-side voltage. Rev D added two 40 A outputs
(17–18), eight low-side outputs, eight 0–5 V sensor inputs, the motion sensor and the GPS
(`sensors.cpp`). Rev C added the radio feed, amp turn-on and six spare AUX outputs. Push-button start/stop, fan
control, outputs 5–16 from a phone or CAN dash, per-cylinder fuel cut for launch
control and flat shift, shift light, wheel speed, current monitoring, two CAN
buses, microSD logging and a Wi-Fi dashboard. Most settings can now be changed without editing code: from the
phone setup page, from the touchscreen (`firmware/dash_display`) or over CAN (see **Configuration** below).

**Not tested on hardware yet.** It compiles cleanly for the ESP32-S3
(Arduino-ESP32 3.3), and the start/stop, launch, flat-shift and kill logic passes
a 60-check simulation (`sh test/run.sh`), including the configuration rules and the two-stage fan hand-over. Follow the bench test below before it goes near the car.

## Build and flash

1. Arduino IDE 2 with **esp32 by Espressif** board support (3.x).
2. Board **ESP32S3 Dev Module**, **USB CDC On Boot: Enabled**, Flash size 8 MB.
3. Open `pmu_rev_e.ino` and upload over the board's USB-C (hold BOOT, tap RESET if it doesn't connect).
4. Serial monitor at 115200 prints a status line every second.
5. Change `WIFI_PASS` in `config.h` first.

No extra libraries are needed. CAN2 uses a small built-in MCP2515 driver.

## Updates and logs over Wi-Fi (rev F)

After the first USB flash, the lid can stay on. The phone setup page (`/config`, **Files** tab) does both jobs:

- **Firmware update:**
  - In the Arduino IDE, use **Sketch > Export Compiled Binary**. This makes `pmu_rev_e.ino.bin`; with arduino-cli, add `--output-dir`.
  - Pick that file on the Files tab, enter the PIN and press **Install update**.
  - The board restarts on the new firmware by itself.
- **Logs:** each SD log (`LOGnnn.CSV`, one per power-up) has a **Download** button. **Delete all old logs** keeps only the one being written.

**Rules built into the firmware (`webfiles.inc`):**
- **When it works:** only with the PIN, the ignition **off**, the engine stopped and the car still. While a file goes up or down, the control loop pauses, which is harmless when parked.
- **Before an update:** every output switches off, logging stops and the watchdog is relaxed to 20 s.
- **Safe writing:** the new firmware goes into the second app slot and is only booted once it's complete and passes the image check (size, checksum, chip type).
- **Right firmware only:** the image must contain the marker `M50-PMU-FIRMWARE/rev-e-f/1`, so the dash display's firmware or a random file is refused.
- **Interrupted upload:** the old firmware keeps running.
- **Rollback:** if the bootloader has rollback enabled, the new firmware is marked good only after it has run for 30 s.
- **Partition scheme:** keep one with two app slots, such as the default or "8M with spiffs (3MB APP/1.5MB SPIFFS)". A no-OTA scheme can't update over Wi-Fi. The firmware uses about 81% of a default slot.

**How it was tested:**
- **Marker check:** the real compiled image was fed through it in 300 random chunkings and accepted every time. The marker split across a chunk boundary at every offset was found every time. Images without the marker were refused every time.
- **Browser test:** `test/web/run.sh` (needs `FW_BIN=<path to the .bin>`) checks the Files tab against a mock board:
  - wrong PIN refused, for both download and update
  - a non-PMU file refused
  - the real image accepted, with the progress bar reaching 100%
  - log download and delete
  - everything locked with the ignition on

**Not yet tried on a real ESP32:** the actual flash write, the reboot and rollback, and how fast SD downloads run over Wi-Fi.

## Launch control from a CAN button (rev F)

Launch control can be armed by the **LAUNCH** switch input (IN2) **or** by a button on CAN. The button can be on a keypad, a steering-wheel button box, or your own ESP32/Teensy node.

- **Frame:** `0x305 Driver_Buttons`, 1 byte, on either CAN bus. Byte 0 bit 0 = **launch arm** (1 = armed). The other bits are reserved: send them as 0.
- **Send it every 50-100 ms while the button is held.** The PMU treats the button as released **300 ms** after the last frame (`CAN_BUTTON_TIMEOUT_MS`), so a dead or unplugged node can't leave launch armed. Sending `0` releases it at once.
- **Everything else is the same as with the switch:** launch only works with the clutch in, below 5 km/h, with a tach signal, and never for more than 15 s.
- **Reporting:** `PMU_Inputs` (0x101) reports launch as armed whichever one armed it.

## More inputs: rev G and the CAN input module

The settings now hold **46 inputs**. Each input's number is what you type in an output's **Input** source.

| Config inputs | What | Where |
|---|---|---|
| 1–7 | IN1–IN7 | J20, every board |
| 8–15 | Sensors 1–8 | J21, every board |
| 16–30 | IN8–IN22 | J23, **rev G boards only** |
| 31–46 | CAN input module, inputs 1–16 | The separate module (`hw/input-module-rev-a`), on CAN1 |

- **Rev G:** set `HAS_INPUT_MUX = true` in `config.h` before building. Rev G reads IN7 and IN8–IN22 through a 16:1 mux
  on IO10, 4 channels every 5 ms (the whole set every 20 ms). It switches their pull-ups through a fifth expander at
  0x24. On rev E/F boards leave it `false`: inputs 16–30 then always read off.
- **CAN input module:** works with any board. The module sends its 16 input voltages on CAN; the PMU applies each
  input's type, threshold and calibration, and sends the module its pull-up settings (`InMod_Config`, 5 Hz). If the
  module's frames stop for 300 ms, all its inputs read off.
- **Settings stored by older firmware:** the settings layout changed (version 2), so a board upgraded from older
  firmware starts from the defaults. Back up your settings from the Backup tab first and re-enter them.
- **Dashboard:** an **IN8–IN22** card (rev G) and an **Input module** card list every input with on/off and volts.
  The module shows as "not connected" until its frames arrive.

## Seeing what's connected (rev F)

The dashboard has a card for each input, a **Launch control** card and a card for each CAN bus, plus **CAN devices**.

- **Inputs:** IN1–IN7 show on/off and the voltage at the pin, with the job the firmware gives each (IN1 clutch, IN2 launch arm, IN3 start button, IN4 throttle, IN5 coolant, IN6 fan button, IN7 spare). Renaming an input in Setup doesn't change its job.
- **Launch control:** HOLDING (with the target and how many cylinders are being cut), ARMED, or off, with what's still missing (arm, clutch in, under 5 km/h, ignition, over 1500 rpm).
- **CAN bus cards:** **OK** means another device is acknowledging the PMU's frames, so something is connected and wired right, even a dash that only listens. **No reply** (transmit error counter stuck at 128) means nothing else is answering: no device, a CAN H/L swap, or missing termination. **Errors** usually means termination is wrong (you want one 120 Ω at each end of the bus: the PMU's JP1/JP2 if it's at an end). **Bus off** means a wiring fault.
- **CAN devices:** every message ID another device has sent, by bus, with a name where the PMU knows it (0x300–0x304 dash commands, 0x305 launch button, 0x310 dash display) and "live" if seen in the last 2 s.
- **Defined in** `out/m50-can.dbc` (message `Driver_Buttons`).
- **Tested** in `test/run.sh`: arms with the clutch in, stays armed while frames keep coming, disarms when they stop or on 0, and does nothing without the clutch or while moving.

## Clickable preview of the phone app

`preview/` builds a browser preview of the dashboard and setup pages, straight from `web.cpp` and `webconfig.inc`, with a simulated car (`mock.js`): `python3 firmware/pmu_rev_e/preview/build_preview.py`, then open `preview/dist/index.html` through any local web server. Change the look in the firmware pages, rebuild, and the preview matches the board. Published copy: https://claude.ai/artifact/WY71YYrbQcX8oaPpKD769j

## Modules

| File | What it does |
|---|---|
| `config.h` | Pins, input assignments, limits and every value to calibrate |
| `io.cpp` | Expanders, outputs, ignition latch (open-drain pulses), inputs, coolant and throttle maths, current sense, software over-current trips |
| `speed.cpp` | Tach and wheel speed by interrupt timing, speedometer output |
| `control.cpp` | Start/stop, fan, outputs, launch control, flat shift, shift light, kill |
| `can.cpp` | CAN1 (TWAI) and CAN2 (MCP2515): messages in `data/network.py` / `m50-can.dbc` |
| `logger.cpp` | microSD CSV log, one file per power-up, 20 lines per second |
| `sensors.cpp` | Rev D: ADS1115 inputs and HC current sense, LSM6DSL motion sensor, MAX-M10S GPS (UBX-NAV-PVT over I2C) |
| `web.cpp` | Wi-Fi access point `M50-PMU` and a phone dashboard at 192.168.4.1 |
| `settings.h`, `settings_core.cpp` | The configuration: defaults, range checks, parameter IDs (shared by the web page and CAN) |
| `settings_store.cpp` | Saves the configuration to flash, keeps the previous good copy, factory reset |
| `webconfig.inc` | The phone setup page at 192.168.4.1/config |
| `CAN_CONFIG.md` | The CAN configuration protocol (0x310–0x312) used by the touchscreen |

## How it drives

- **Start/stop (IN3):**
  - Press with ignition off: ignition on.
  - Hold with the clutch in (IN1): crank. Cranking stops when the engine catches or after 5 s.
  - Hold 1 s with the engine running, or without the clutch: ignition off.
- **Kill (J4 pin 9 to ground):** the hardware turns ignition and injectors off; the firmware also turns everything else off.
- **Launch control:** launch arm (IN2 or the CAN button) on, clutch in, under 5 km/h, tach signal present, over 1500 rpm. Holds `launchRpm` (default 4500) by cutting whole engine cycles on 1–6 cylinders, rotating in firing order. Once per engine cycle it adds cylinders while the rpm is over the target (one, plus one per 150 rpm over), drops them while it is more than 30 rpm under, cuts at least 3 at once on a 600 rpm overshoot, and releases everything 200 rpm under. On simulated strong and weak engines it settles within about 35 rpm of the target, bouncing roughly ±300 rpm (`test/test.cpp`). Release the clutch to go. The stock DME never knows: it keeps firing its injectors, and the PMU's MOSFETs in the injector lines decide which of those pulses reach the injectors.
- **Flat shift:** above 15 km/h with more than 80 % throttle, pressing the clutch holds the rpm from the moment of the shift until the clutch comes up.
- **Fuel-cut safety:** no cut below 1500 rpm, without a tach signal, with the ignition off, with kill active, or for longer than 15 s at a time.
- **Fan, two stages:** the E36 auxiliary fan has a low stage (about 11 A) and a high stage (about 30 A). Wire **stage 1 to output 3 (FAN, 21 A)** and **stage 2 to HC1 (output 17, 40 A stud)**.
  - Stage 1: on above 92 °C, off below 88 °C, plus the override button (IN6) and dashboard switch.
  - Stage 2: on above 100 °C, off below 96 °C (HC1's source is *Fan stage 2*; temperature and hysteresis are settings).
  - Only one stage is ever on: going up, stage 1 switches off, both stay off for 200 ms, then stage 2 comes on; going down the same in reverse. Never feed both fan wires at once.
  - If the coolant sensor fails, stage 2 goes off and stage 1 runs. Manual requests can't switch stage 2 on.
  - Keep a fused stock fan temperature switch as the hardware backup for stage 1.
- **Radio (output 9):** on with the ignition, or forced on from the dashboard or CAN.
- **Amp turn-on (output 10):** follows the radio, turning on 1 s after it (`AMP_ON_DELAY_MS`) so the speakers don't thump. It has no switch of its own. Feed the amplifier's power straight from the battery through its own fuse, never through the PMU.
- **PWM (outputs 5–18):** each output can run plain on/off or at a duty from 1–99 % (200 Hz) via CAN `Dash_Command5` (0x304). Useful for lamp soft-start, fan or pump speed and dimming.
- **H-bridges 1–2:** forward/reverse speed −100…100 %, 0 = brake, from the dashboard or CAN `Dash_Command4` (0x303). Tripped at 12 A for 100 ms, retried 3 times.
- **Pull-ups:** 4.7 kΩ to 5 V per input, on by default for the switch inputs wired to ground (clutch, launch arm, start, fan override). Change `PULLUP_DEFAULT` in `config.h`.
- **Thermal cut-back:** above 85 °C a warning; above 100 °C the AUX outputs, radio/amp, HC2, low-side outputs and H-bridges switch off until the board cools 10 °C. Ignition, injectors, fan, starter, lights, dash and HC1 stay on.
- **Sleep:** 10 minutes after the ignition goes off with nothing happening, the board switches its own supply off. The start button wakes it.
- **HC1/HC2 (outputs 17–18, 40 A):** HC1 is fan stage 2 by default (above). HC2 is off until switched on from the dashboard or CAN (`Dash_Command3`, 0x302).
- **Low-side outputs 1–8:** off until switched on from the dashboard or CAN (0x302). Feed their loads from a PMU output.
- **Sensors:** inputs 1–8 in volts (0–5 V), the sensor supply, g-forces, yaw/roll/pitch rate and GPS go on CAN (0x210–0x232), the SD log and the dashboard.
- **AUX3–AUX8 (outputs 11–16):** off until switched on from the dashboard or CAN (`Dash_Command2`, 0x301).
- **Phone dashboard and CAN dash:** switch outputs 5–16 (except the amp turn-on), the fan override and the launch rpm. **Ignition and the starter can't be controlled from Wi-Fi or CAN.**

## Bench test before the car

Use a current-limited 12 V supply and test lamps on the outputs.

1. Power up: every output off, LED blinking slowly, status line on serial.
2. **Kill:** ground J4 pin 9; check the latch can't be set. Release it.
3. **Start/stop** with switches on IN1 and IN3, and a lamp on output 4: ignition on, crank only with the clutch, 5 s crank limit, hold-to-off.
4. **Reset test:** with ignition on, press RESET. Outputs 1 and 2 must stay on.
5. **Fuel cut:** put 6 test lamps (or LEDs with resistors) from the injector supply to the J3 injector-side pins, with the DME-side pins grounded through a switch. Feed a tach signal from a function generator (rpm × 3 / 60 Hz), arm launch, and watch lamps drop out above the launch rpm.
6. **Outputs 9–16:** lamp on each; check the radio follows ignition and the amp lamp comes on a second later.
7. **Current readings:** a known load on each of the 16 outputs, compared against a meter, sets `KILIS`.
8. **Sensor inputs:** a potentiometer between 5 V and ground on each input should read 0–5 V on the dashboard.
9. **Motion sensor:** with the board flat, Z should read about +1 g. Tilt the front edge down and X should go negative; adjust `IMU_AXIS` until the car axes match.
10. **Pull-ups:** with nothing connected, IN1–3 and IN6 read about 4.3 V; turn a pull-up off from the serial monitor and it drops to 0.
11. **H-bridges:** a 12 V lamp or small motor between 1A and 1B: forward, reverse, brake and the 12 A trip.
12. **Sleep:** with `SLEEP_AFTER_MS` shortened, the board should switch itself off and wake on the start button.
13. **GPS:** with the antenna outside, the serial line should show a 3D fix within a minute or two.
14. **CAN:** watch both buses in SavvyCAN with `m50-can.dbc`.

## Configuration

Outputs 5–18, the inputs and the main settings live in a configuration stored in the board's flash. Nothing in it
needs a code change.

**On a phone:** join the `M50-PMU` Wi-Fi, open 192.168.4.1 and tap **Setup** (or go straight to 192.168.4.1/config).
- **Outputs:** name, what switches it (off, always on, with ignition, an input, request only, coolant above,
  engine running, follow another output, fan stage 2), invert, current limit, PWM duty, soft start, flashing,
  follow delay and temperature hysteresis. Set the input/temperature/output number before choosing the source.
- **Inputs:** name, type (switch to ground, switch to 12 V, analog), 5 V pull-up, switch threshold, and a two-point
  scale so a sensor reads in its own unit (for example 0.5 V = 0 bar, 4.5 V = 10 bar).
- **Settings:** launch and shift-light rpm, fan stage 1 temperatures, sleep time, board temperature limits,
  tyre circumference, tach pulses per rev, motion sensor mounting, new PIN.
- **Backup:** download the configuration as a JSON file, restore one, or factory reset.

**PIN:** every change needs the PIN. **The default is 1234: change it on the Settings tab before the car is used.**
Five wrong PINs lock changes for 60 seconds.

**On the touchscreen:** see `firmware/dash_display/README.md`. It edits the main settings over CAN using the
protocol in `CAN_CONFIG.md`.

**How changes are kept safe:**
- Changes are accepted only with the **engine stopped (0 rpm) and the car still**. The page shows this and the
  touchscreen closes its settings when the engine starts.
- Every value is range-checked, and current limits are clamped to the output's hardware rating.
- **Apply and save** keeps the previous good copy in flash. If the saved copy is ever damaged, the board loads the
  previous one, and if both are bad, the built-in defaults.
- Restoring a file that fails the checks changes nothing.

**What can't be changed, and why:**
- **Outputs 1–4 (ignition, injectors, fan stage 1, starter):** only their current limit. Ignition and injector
  power sit on the hardware latch and kill circuit; the fan has the fail-safe above; the starter keeps its clutch
  interlock and crank time limit. These must work the same whatever a configuration file says.
- **IN3 (start button) stays a switch to ground, IN4 (throttle) and IN5 (coolant) stay analog,** because the
  start/stop, launch and fan logic depend on them.
- **The kill input always wins,** and ignition and the starter can't be switched from Wi-Fi or CAN.

## Calibrate (config.h)

Everything marked `CALIBRATE`:
- `KILIS`: current-sense ratio
- the coolant sensor beta model
- throttle closed and wide-open volts
- `TACH_PULSES_PER_REV`: check on a scope
- `TIRE_CIRC_M`: measure your tire's rollout
- `SPEEDO_HZ_PER_KMH`: feed the cluster a known frequency and read the speedometer
