# M50 PMU rev E firmware

Firmware for the rev E board (`hw/pmu-rev-e`). It is the rev D firmware plus PWM on outputs
5–18 (PCA9685), two H-bridges, switchable 5 V pull-ups on all 15 inputs, sleep mode,
board temperature cut-back and the battery-side voltage. Rev D added two 40 A outputs
(17–18), eight low-side outputs, eight 0–5 V sensor inputs, the motion sensor and the GPS
(`sensors.cpp`). Rev C added the radio feed, amp turn-on and six spare AUX outputs. Push-button start/stop, fan
control, outputs 5–16 from a phone or CAN dash, per-cylinder fuel cut for launch
control and flat shift, shift light, wheel speed, current monitoring, two CAN
buses, microSD logging and a Wi-Fi dashboard.

**Not tested on hardware yet.** It compiles cleanly for the ESP32-S3
(Arduino-ESP32 3.3), and the start/stop, launch, flat-shift and kill logic passes
a 34-scenario simulation (`sh test/run.sh`). Follow the bench test below before it goes near the car.

## Build and flash

1. Arduino IDE 2 with **esp32 by Espressif** board support (3.x).
2. Board **ESP32S3 Dev Module**, **USB CDC On Boot: Enabled**, Flash size 8 MB.
3. Open `pmu_rev_e.ino` and upload over the board's USB-C (hold BOOT, tap RESET if it doesn't connect).
4. Serial monitor at 115200 prints a status line every second.
5. Change `WIFI_PASS` in `config.h` first.

No extra libraries are needed. CAN2 uses a small built-in MCP2515 driver.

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

## How it drives

- **Start/stop (IN3):**
  - Press with ignition off: ignition on.
  - Hold with the clutch in (IN1): crank. Cranking stops when the engine catches or after 5 s.
  - Hold 1 s with the engine running, or without the clutch: ignition off.
- **Kill (J4 pin 9 to ground):** the hardware turns ignition and injectors off; the firmware also turns everything else off.
- **Launch control:** launch arm (IN2) on, clutch in, under 5 km/h. Holds `launchRpm` (default 4500) by cutting whole engine cycles on 1–6 cylinders, rotating in firing order. Release the clutch to go.
- **Flat shift:** above 15 km/h with more than 80 % throttle, pressing the clutch holds the rpm from the moment of the shift until the clutch comes up.
- **Fuel-cut safety:** no cut below 1500 rpm, without a tach signal, with the ignition off, with kill active, or for longer than 15 s at a time.
- **Fan:** on above 92 °C, off below 88 °C, on if the sensor fails, plus an override button (IN6) and dashboard switch.
- **Radio (output 9):** on with the ignition, or forced on from the dashboard or CAN.
- **Amp turn-on (output 10):** follows the radio, turning on 1 s after it (`AMP_ON_DELAY_MS`) so the speakers don't thump. It has no switch of its own. Feed the amplifier's power straight from the battery through its own fuse, never through the PMU.
- **PWM (outputs 5–18):** each output can run plain on/off or at a duty from 1–99 % (200 Hz) via CAN `Dash_Command5` (0x304). Useful for lamp soft-start, fan or pump speed and dimming.
- **H-bridges 1–2:** forward/reverse speed −100…100 %, 0 = brake, from the dashboard or CAN `Dash_Command4` (0x303). Tripped at 12 A for 100 ms, retried 3 times.
- **Pull-ups:** 4.7 kΩ to 5 V per input, on by default for the switch inputs wired to ground (clutch, launch arm, start, fan override). Change `PULLUP_DEFAULT` in `config.h`.
- **Thermal cut-back:** above 85 °C a warning; above 100 °C the AUX outputs, radio/amp, HC2, low-side outputs and H-bridges switch off until the board cools 10 °C. Ignition, injectors, fan, starter, lights, dash and HC1 stay on.
- **Sleep:** 10 minutes after the ignition goes off with nothing happening, the board switches its own supply off. The start button wakes it.
- **HC1/HC2 (outputs 17–18, 40 A):** off until switched on from the dashboard or CAN (`Dash_Command3`, 0x302).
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

## Calibrate (config.h)

Everything marked `CALIBRATE`:
- `KILIS`: current-sense ratio
- the coolant sensor beta model
- throttle closed and wide-open volts
- `TACH_PULSES_PER_REV`: check on a scope
- `TIRE_CIRC_M`: measure your tire's rollout
- `SPEEDO_HZ_PER_KMH`: feed the cluster a known frequency and read the speedometer
