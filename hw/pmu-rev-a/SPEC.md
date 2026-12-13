# M50 PMU rev A: 4-channel digital power module

A first, small version of the digital PMU: four solid-state outputs with current
sensing, four protected inputs, CAN and an ESP32-S3, on one 100 × 100 mm board.
It replaces relays and fuses for the **fan, aux and two small feeds**. Ignition
and the DME main/fuel pump relays stay on physical relays until this board has
proven itself in the car.

Everything here is generated from `design.py`. Change the design there and
rebuild; don't hand-edit the outputs.

## What it does

| Feature | Detail |
|---|---|
| Outputs | 4 × Infineon BTS7004-1EPP smart high-side switches, 15 A nominal each (Infineon rating at 85 °C ambient) |
| Per-output protection | Over-current and short-circuit shutdown, over-temperature shutdown, inductive load clamp (built into the chip) |
| Current measurement | Each output's IS (current sense) pin to an ESP32 analog input, through a 1.2 kΩ sense resistor and 4.7 kΩ / 10 nF filter |
| Default state on reset | OFF (100 kΩ pull-down). Fit R*07 instead of R*06 to make a channel default ON, e.g. the fan |
| Inputs | 4 × protected inputs, 0–30 V tolerant, readable as digital or analog (22 kΩ / 4.7 kΩ divider, clamp diodes) |
| Switch-to-ground inputs | Fit R*13 (2.2 kΩ pull-up) on that input |
| Battery voltage sense | 100 kΩ / 22 kΩ divider to the ESP32 |
| CAN | SN65HVD230 at 3.3 V, NUP2105L surge protection, 120 Ω termination on solder jumper JP1 (bridge it if this board is at the end of the bus) |
| Controller | ESP32-S3-WROOM-1U-N8 (external antenna via u.FL, so Wi-Fi works from inside a metal box) |
| Programming | USB-C (native USB on the ESP32-S3), BOOT and RESET buttons; optional 4-pin UART header J7 |
| Logic supply | 1 A fuse → SS34 reverse-polarity diode → LM2596 5 V buck (40 V input) → AMS1117 3.3 V |
| 5 V sensor supply | On the input connector, through a 0.5 A resettable fuse |
| Surge protection | SMCJ24A TVS diode across the battery input |

## Connectors

**Power:** M5 studs, **J1 = VBAT (+12 V)** and **J6 = GND**. Use ring terminals and
wire sized for the total load (8 AWG for up to about 40 A), fed from the 100 A MIDI
fuse.

**J2, outputs** (8-way 5.08 mm screw terminal, wire entry at the right edge). Each
output uses two pins to share the current:

| J2 pins (top → bottom) | Output | ESP32 control / enable / sense |
|---|---|---|
| 8, 7 | OUT1 | IO11 / IO15 / IO1 |
| 6, 5 | OUT2 | IO12 / IO16 / IO2 |
| 4, 3 | OUT3 | IO13 / IO17 / IO4 |
| 2, 1 | OUT4 | IO14 / IO18 / IO5 |

**J3, inputs** (7-way 5.08 mm, left → right): IN1 (IO6), IN2 (IO7), IN3 (IO8), IN4 (IO9), 5 V out, GND, GND.

**J4, CAN** (3-way 5.08 mm, left → right): CANH, CANL, GND. ESP32 TWAI on IO39 (TX) / IO40 (RX).

**Other ESP32 pins:** battery sense IO10, status LED IO41, BOOT IO0, USB IO19/IO20,
UART TXD0/RXD0 on J7.

## Board

- 4 layers, 100 × 100 mm, 1.6 mm thick
- Layer use: top = parts, signals and output copper; inner 1 = solid ground;
  inner 2 = battery plane under the power section, ground elsewhere; bottom =
  battery column, output copper and ground
- Each output has copper on both outer layers joined by via arrays; each
  switch chip has 8 thermal vias into the battery planes
- **Order with 2 oz outer copper** for the output current (JLCPCB offers this on 4-layer boards)

## Ratings to respect

- **Per output:** up to 15 A continuous with good airflow. Bench test each channel
  at its real load for 30 minutes and check the chip temperature before relying on it.
- **Whole board:** keep the total under about 40 A for rev A.
- **Supply:** 9–16 V normal. The TVS diode clamps spikes; the logic supply survives up to 40 V.
- **Not for road use:** this is a motorsport and test prototype.

## Values to confirm against the Infineon BTS7004-1EPP datasheet

The datasheet hosts were blocked from where this was designed. The pin map comes
from KiCad's verified library and the footprint is Infineon's PG-TSDSO-14-22
outline, so the **board itself is right**. The support part values below are the
usual ones for this chip family; check them against the datasheet's application
diagram (Figure 37 in rev 1.11) before ordering. Changing any of them is a
parts-list change only, not a board change.

| Part | Value used | What to check |
|---|---|---|
| R*02 (IN series) | 4.7 kΩ | Recommended input resistor |
| R*03 (DEN series) | 4.7 kΩ | Recommended DEN resistor |
| R*04 (IS sense) | 1.2 kΩ | Gives a usable ADC range at 15 A for the chip's kILIS ratio |
| R*01 (GND path) | 0 Ω | Whether a ground resistor is recommended for reverse-battery protection |
| C*02 (VS decoupling) | 100 nF | Recommended supply capacitor |
| C*03 (output) | 10 nF | Recommended output capacitor |

Also confirm that 3.3 V logic counts as a high on IN and DEN (it does for the PROFET+2 family).
