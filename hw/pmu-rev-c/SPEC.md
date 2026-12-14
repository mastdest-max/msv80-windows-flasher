# M50 PMU rev C: 16-output power module + piggyback controller

The stock Motronic 3.1 DME keeps running the engine. This board replaces the
relays and fuses for everything around it, and adds push-button start,
launch control and flat-shift (per-cylinder fuel cut), wheel speed, logging,
two CAN buses and a dash connection. Rev C is rev B with **8 more outputs**
(radio, amp turn-on and six spares, 16 in total) and a **second battery stud**.
174 × 180 mm, 4 layers. Everything rev B had is unchanged, in the same place.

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

- **Power:** M5 studs J1 and J11 (VBAT, connect both) and J6 (GND); logic supply, surge diode and USB-C as rev A.
- **microSD:** logging on the shared SPI bus (CS IO16).
- **I/O expanders on I2C (IO41/IO42):**
  - **U3 (0x20):** P0.0–7 = DEN1–8, P1.0–5 = cylinder 1–6 fuel cut, P1.6 = shift light.
  - **U4 (0x21):** P0.0–3 = outputs 5–8, P0.5 = kill status, P0.6 = ignition latch status.
  - **U14 (0x22):** P0.0–7 = outputs 9–16, P1.0–7 = DEN9–16.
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
