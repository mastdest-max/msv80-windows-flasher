# M50 PMU dash and settings screen

Firmware for a 4.3" ESP32-S3 touchscreen on the PMU's CAN bus. It shows live data from the PMU and lets you change
its main settings from the driver's seat, with the engine stopped.

**Not tested on hardware yet.** The CAN, data and settings logic compiles for the ESP32-S3 (Arduino-ESP32 3.3;
24 % of flash). The screen and touch code could not be compiled here because the display libraries weren't
available, so expect to fix small things in `display_port.cpp` the first time you build it with them.

## Hardware

| Part | Notes | Rough cost |
|---|---|---|
| Sunton **ESP32-8048S043C** (4.3", 800×480, capacitive touch, ESP32-S3) | Sold as "ESP32-S3 4.3 inch display". Get the **C** (capacitive) version | $25–35 |
| SN65HVD230 CAN transceiver module (3.3 V) | One of the spares from the cart | $2–5 |
| 4-wire cable: 12 V, ground, CAN H, CAN L | From the PMU's dash connector | |
| 12 V → 5 V converter (2 A) | Feeds the board's 5 V input; take 12 V from the PMU's DASH output (8) | $5–10 |

Wiring:
- Transceiver **TX/D → GPIO 17**, **RX/R → GPIO 18**, 3V3 and GND from the board. **Check** that these two
  pins are free on your board's expansion header and change `board.h` if not.
- Transceiver CAN H/L to the PMU's CAN1 pins. The bus needs 120 Ω at each end: the PMU has one, so fit one at
  the screen if it's the last node on the cable.
- Run the screen at 500 kbit/s (the PMU's rate).

## Build

1. Arduino IDE 2, **esp32 by Espressif** 3.x, board **ESP32S3 Dev Module**, PSRAM **OPI PSRAM**, flash 16 MB (or
   what your board has).
2. Library Manager: install **GFX Library for Arduino** (Arduino_GFX, by Moon On Our Nation) and **TAMC_GT911**.
3. Open `dash_display.ino` and upload.

Without those two libraries it still builds, using a serial stand-in for the screen: type `t 700 20` in the
serial monitor (115200) to tap at x=700, y=20 (the SETUP button), and `v` to print what would be drawn. That
is enough to check the CAN wiring and the settings flow on the bench.

If the picture is shifted or the colours are wrong, the panel timings or pin map in `display_port.cpp` don't
match your board: copy them from the board seller's example for Arduino_GFX.

## Screens

**Dash** (always on):
- big rpm, speed, coolant, battery, throttle, board temperature, slip, lateral g, GPS satellites
- flags for ignition, launch armed, flat shift, kill and board temperature
- all 18 outputs: green when on (with amps), red on a fault
- "NO CAN" in place of the rpm if the PMU stops sending; coolant and battery tiles turn amber or red when high or low

**Settings** (tap **SETUP**, then the PMU's PIN, default 1234):

| Setting | PMU parameter |
|---|---|
| Launch rpm | 0x0001 |
| Shift light rpm | 0x0002 |
| Fan stage 1 on / off | 0x0003 / 0x0004 |
| Fan stage 2 on (output 17) / hysteresis | 0x0201 / 0x0209 |
| Sleep after | 0x0005 |
| Board temperature warning | 0x0006 |
| Tyre circumference | 0x000B |

- Tap − or + to change a value. It is sent to the PMU at once and works straight away, but is only kept after
  a power cycle once you tap **SAVE**.
- If the PMU refuses a value (out of range, or fan off above fan on), the screen shows why and reloads the
  PMU's value.
- **SETUP is refused with the engine running or the car moving, and the settings screen closes by itself if the
  engine starts.** The PMU enforces the same rule, so the screen can't get around it.
- Everything else (output sources, inputs, backups) is on the phone setup page.

## Files

| File | What it does |
|---|---|
| `board.h` | CAN pins, bit rate, screen size |
| `candata.cpp/.h` | CAN driver (TWAI) and decoding of the PMU's messages |
| `cfgclient.cpp/.h` | The CAN configuration protocol (`firmware/pmu_rev_e/CAN_CONFIG.md`): one request at a time, 3 tries |
| `display.h`, `display_port.cpp` | Drawing and touch. Change only this file for a different screen |
| `ui.cpp/.h` | The dash, PIN and settings screens. Boxes are redrawn only when their text changes, to avoid flicker |
