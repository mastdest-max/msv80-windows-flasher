# M50 PMU rev D: 18-output power module + piggyback controller with motion sensor and GPS

The stock Motronic 3.1 DME keeps running the engine. This board replaces the
relays and fuses for everything around it, and adds push-button start,
launch control and flat-shift (per-cylinder fuel cut), wheel speed, logging,
two CAN buses and a dash connection. Rev C added 8 outputs
(radio, amp turn-on, six spares) and a second battery stud. **Rev D** fills the
spare corner with two 40 A outputs on M5 studs, eight low-side outputs, eight
more 0–5 V sensor inputs, a motion sensor and a GPS. 174 × 180 mm, 4 layers.
Everything from rev C is unchanged and in the same place.

**Mounting:** the board is made to live in the cabin (planned: glove box). For
the motion sensor to be useful, bolt the board **flat and rigid** using all five
M3 holes (H5 is next to the sensor), and set its orientation in the firmware.

Everything is generated from `design.py`.

## What stays physical

- **Master kill switch and 100 A main fuse** in the battery cable.
- **DME main relay and fuel pump relay:** the DME still switches them, exactly as stock.
- **Starter relay:** a standard 40 A relay. Output 4 drives its coil, and the
  **clutch switch goes in series with that coil**, so the engine can only crank
  with the clutch in, whatever the firmware does.

## Outputs 1–8 (J2, 16-way 5.08 mm screw terminal, 2 pins per output)

All sixteen outputs are Infineon BTS7004-1EPP smart switches: 15 A nominal (Infineon's
rating at 85 °C ambient), with short-circuit, over-temperature and inductive-load
protection built in. Current is read through one shared sense resistor; the
firmware selects a channel with its DEN pin.

| Output | J2 pins | Use | Controlled by | On MCU reset |
|---|---|---|---|---|
| 1 IGN | 15, 16 (top) | Ignition (terminal 15): coils, DME T15, cluster | Hardware latch | **Holds its state** |
| 2 INJ | 13, 14 | Injector supply (all 6 injectors) | Same latch | **Holds its state** |
| 3 FAN | 11, 12 | Radiator fan (PWM capable) | ESP32 IO47 | Off (fit R305 instead of R304 for default ON) |
| 4 START | 9, 10 | Starter relay coil (via clutch switch) | ESP32 RXD0 | Off |
| 5 LIGHTS | 7, 8 | Lights | Expander U4 P0.0 | Holds (expander keeps its state) |
| 6 AUX1 | 5, 6 | Spare | U4 P0.1 | Holds |
| 7 AUX2 | 3, 4 | Spare | U4 P0.2 | Holds |
| 8 DASH | 1, 2 (bottom) | Dash / phone power | U4 P0.3 | Holds |

## Outputs 9–16 (J10, second 16-way 5.08 mm screw terminal, below J2)

Same BTS7004-1EPP switches and the same shared current sense, driven by a third
expander, **U14 (0x22)**.

| Output | J10 pins | Suggested use | Controlled by | On MCU reset |
|---|---|---|---|---|
| 9 RADIO | 15, 16 (top) | Radio / head unit accessory feed (its memory feed goes straight to the battery through a small fuse) | U14 P0.0 | Holds |
| 10 AMP REM | 13, 14 | Amplifier turn-on (remote) wire, under 1 A | U14 P0.1 | Holds |
| 11 AUX3 | 11, 12 | Spare | U14 P0.2 | Holds |
| 12 AUX4 | 9, 10 | Spare | U14 P0.3 | Holds |
| 13 AUX5 | 7, 8 | Spare | U14 P0.4 | Holds |
| 14 AUX6 | 5, 6 | Spare | U14 P0.5 | Holds |
| 15 AUX7 | 3, 4 | Spare | U14 P0.6 | Holds |
| 16 AUX8 | 1, 2 (bottom) | Spare | U14 P0.7 | Holds |

**Amplifier power never goes through this board.** An amp for subwoofers can pull
40–100 A: feed it from the battery with its own fuse within 30 cm of the battery.
The board only switches its turn-on wire (output 10).

**Total current:** each output is 15 A, but the board as a whole is limited by the
battery copper. Use **both battery studs (J1 and J11)** with equal-length cables,
and keep the total of everything switched on at once under about 60 A (see
REVIEW.md for the measured copper widths).

## High-current outputs 17–18 (M5 studs J12, J13)

Infineon **BTS50010-1TAD** (1 mΩ, TO-263-7) on the second battery stud's copper.
For a big radiator fan, the fuel pump later, or a light pod.

| Output | Stud | Controlled by | Current sense | On MCU reset |
|---|---|---|---|---|
| 17 HC1 | J12 | U15 P1.0 | IS → 1 kΩ → ADC U53 AIN0 | Holds |
| 18 HC2 | J13 | U15 P1.1 | IS → 1 kΩ → ADC U53 AIN1 | Holds |

- Feed **J11 (VBAT 2)** with its own cable sized for the load (6 AWG / 16 mm² for 2 × 40 A), fused at the battery.
- Use ring terminals on the M5 studs; screw terminals are not rated for these currents.
- Firmware trips each output at 40 A (`CH_LIMIT_A`); the switch also protects itself.

## Low-side outputs 1–8 (J15, Molex Micro-Fit 2 × 4)

Toshiba **TBD62083AFWG** (same pinout as a ULN2803A, but 3.3 V-logic friendly),
driven by expander **U15 (0x23)** P0.0–7. Each output switches to ground, up to
about **400 mA**, with clamp diodes to battery for relay coils and solenoids.

- Good for: warning lights, relays, small solenoids, LED strips, a shift light.
- **Not short-circuit protected.** Feed each load's +12 V from one of the PMU's
  outputs (an AUX output), so a short trips that output instead of burning the driver.

## Sensor inputs 1–8 (J16, Molex Micro-Fit 2 × 8)

Two **ADS1115** 16-bit ADCs (U51 0x48, U52 0x49). Each input: 10 kΩ series,
18 kΩ to ground, 100 nF, so 0–5 V reads as 0–3.2 V at the ADC; up to 12 V by
mistake won't damage it.

| J16 pins | Signal |
|---|---|
| 1–8 | Sensor inputs 1–8 |
| 9–12 | 5 V sensor supply (shared 0.5 A resettable fuse with J4) |
| 13–16 | Ground |

The third ADC (U53, 0x4A) measures the two high-current outputs and the sensor
supply itself, so ratiometric sensors (most pressure sensors) can be corrected
for supply drift.

Typical uses: oil pressure, oil temperature, fuel pressure, **front and rear brake
pressure** (for ABS and handbrake logic later), steering angle.

## Motion sensor (U17, ST LSM6DSL, I2C 0x6A)

3-axis accelerometer (±8 g) and gyro (±1000 °/s), read at 100 Hz. Gives
longitudinal and lateral g, yaw rate and roll/pitch rates, the inputs traction
and stability logic need. Its axes are printed on the board ("IMU X+").

## GPS (U18, u-blox MAX-M10S, I2C 0x42)

- Configured by the firmware for 10 Hz position, speed and heading (UBX-NAV-PVT) and the automotive model.
- **Antenna:** u.FL socket J17 with 3.3 V bias for an **active** antenna. In a glove box it needs an external
  antenna with a sky view: a magnetic or adhesive active GPS puck on the dash or roof, via a u.FL-to-SMA pigtail.
- Time pulse (1 per second) on ESP32 IO3 for log timestamps.
- The module has no backup battery, so each power-up is a cold start (about 30 s to a fix with a clear sky).

## I2C bus (IO41/IO42, now 10 devices)

| Address | Part |
|---|---|
| 0x20, 0x21, 0x22, 0x23 | Expanders U3, U4, U14, U15 |
| 0x42 | GPS U18 |
| 0x48, 0x49, 0x4A | ADCs U51, U52, U53 |
| 0x6A | Motion sensor U17 |

Pull-ups are 2.2 kΩ (rev C: 4.7 kΩ) for the longer bus. Runs at 400 kHz.

## Fail-safe hardware

- **Ignition latch (74HC74):** the ESP32 sets it (IO39) or clears it (IO40). It
  holds through an ESP32 reset or crash, so the engine keeps running. At power-up
  it always starts **off**.
- **KILL input (J4 pin 9):** connect a switch to ground. When closed, it clears the
  latch **and** forces outputs 1 and 2 off, in hardware, with no firmware involved.
  The ESP32 can also read the kill state (U4 P0.5).
- **Fuel cut fails safe:** each injector MOSFET's gate is held **on** by a resistor
  from the injector supply. The ESP32 (through expander U3) can only pull a gate
  off. If the ESP32 or expander stops, fuel keeps flowing normally.

## Per-cylinder fuel cut (J3, Molex Micro-Fit 2 × 7)

Cut the six wires between the DME and the injectors' ground side, and route each
one through the board:

| J3 pin | Signal | J3 pin | Signal |
|---|---|---|---|
| 1 | Cyl 1 from DME | 8 | Cyl 1 to injector |
| 2 | Cyl 2 from DME | 9 | Cyl 2 to injector |
| 3 | Cyl 3 from DME | 10 | Cyl 3 to injector |
| 4 | Cyl 4 from DME | 11 | Cyl 4 to injector |
| 5 | Cyl 5 from DME | 12 | Cyl 5 to injector |
| 6 | Cyl 6 from DME | 13 | Cyl 6 to injector |
| 7 | GND | 14 | GND |

The injectors' +12 V comes from output 2 instead of the DME main relay. Each
channel has an IRFR120N (100 V) MOSFET and an SMBJ58A clamp for the injector's
turn-off spike. Launch control and flat-shift cut cylinders for whole engine cycles
to hold RPM, using the tach signal; no crank sync is needed. The DME may log
injector fault codes while cutting.

## Inputs (J4, Molex Micro-Fit 2 × 9)

| Pin | Signal | ESP32 | Notes |
|---|---|---|---|
| 1–7 | IN1–IN7 | IO4–IO10 (analog) | 0–30 V tolerant, read as analog or digital. Fit R30x3 (2.2 kΩ pull-up) for a switch to ground. Use for clutch, launch arm, start button, throttle position tap, coolant sensor, fan button and so on |
| 8 | TACH | IO21 | DME tach (TD) signal |
| 9 | KILL | (hardware) | Switch to ground = kill |
| 10–13 | WS1–WS4 | IO35–IO38 | Wheel speed: factory VR (ABS) sensors, second wire to pin 14. For Hall sensors fit R9x (1 kΩ pull-up to 5 V) |
| 14, 15, 17, 18 | GND | | |
| 16 | 5 V out | | Sensor supply, 0.5 A resettable fuse |

## Dash / CAN (J9, Molex Micro-Fit 2 × 4)

| Pin | Signal | Pin | Signal |
|---|---|---|---|
| 1 | CAN1 H | 5 | Speedometer out (open drain; fit R21 for a driven 12 V signal) |
| 2 | CAN1 L | 6 | Shift light out (low side, up to about 2 A) |
| 3 | CAN2 H | 7 | GND |
| 4 | CAN2 L | 8 | GND |

- **CAN1:** ESP32 TWAI (IO17/IO18) via SN65HVD230. Solder jumper JP1 = 120 Ω termination.
- **CAN2:** MCP2515 on SPI (CS IO14, INT IO15) via SN65HVD230, 8 MHz crystal. JP2 = termination.
- **Phone or tablet dash:** over Wi-Fi from the ESP32 (needs the u.FL antenna).

## Other

- **Power:** M5 studs J1 and J11 (VBAT, connect both; J11 also feeds outputs 17–18) and J6 (GND); logic supply, surge diode and USB-C as rev A.
- **microSD:** logging on the shared SPI bus (CS IO16).
- **I/O expanders on I2C (IO41/IO42):**
  - **U3 (0x20):** P0.0–7 = DEN1–8, P1.0–5 = cylinder 1–6 fuel cut, P1.6 = shift light.
  - **U4 (0x21):** P0.0–3 = outputs 5–8, P0.5 = kill status, P0.6 = ignition latch status.
  - **U14 (0x22):** P0.0–7 = outputs 9–16, P1.0–7 = DEN9–16.
  - **U15 (0x23):** P0.0–7 = low-side outputs 1–8, P1.0–1 = outputs 17–18.
- **Current sense:** IO1. Battery voltage: IO2. Status LED: TXD0. Speedometer: IO48 (PWM).
- **Module: ESP32-S3-WROOM-1U-N8 specifically.** Not an "R8"/"R2" version: those use IO35–IO37 for internal memory, and this board uses those pins for wheel speed.

## Values to confirm before ordering

As rev A: the BTS7004-1EPP support resistor and capacitor values (see rev A
SPEC.md), and the surge rating vs the SMCJ24A clamp. From rev B:

- **Injector clamp level:** the SMBJ58A sets the injector's turn-off voltage at
  roughly 65–90 V, similar to a typical DME driver. That affects how fast the
  injector closes, which may change fueling very slightly. Check fuel trims after
  install.
- **MCP2515 crystal load capacitors (33 pF):** these suit the 20 pF crystal listed.

## Firmware rules (the hardware relies on these)

1. **IO39 (IGN set) and IO40 (IGN clear) must be open-drain:** drive them low to act, release them (high-Z) otherwise. They have pull-ups on the board, and the KILL circuit pulls the clear line low in hardware. Never drive IO40 actively high, or it will fight the kill transistor.
2. **Starter:** RXD0 is an input at boot and held off by R404. Make it an output only after boot, limit cranking time, and stop once RPM shows the engine has caught.
3. **Current sense:** raise one DEN at a time (U3 P0.x for outputs 1–8, U14 P1.x for 9–16), wait about 50 µs, read IO1, then lower it. Never raise two DEN lines at once: all 16 share one sense resistor.
4. **Expanders at power-up:** their pins start as inputs (held low by the board's 10 kΩ pull-downs). Write the output registers before switching pins to outputs.
5. **Fuel cut:** cut a cylinder for whole engine cycles (two crank turns at the tach-measured RPM), and rotate which cylinders are cut so no cylinder is lean for long.
6. **U15 at power-up:** write OUT0/OUT1 = 0 before setting P0 and P1.0–1 as outputs, like the other expanders.
7. **GPS:** reconfigure it (UBX-CFG-VALSET to RAM) after every power-up; it has no backup battery.
