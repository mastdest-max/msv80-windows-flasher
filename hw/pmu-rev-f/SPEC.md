# M50 PMU rev F: compact power module + piggyback controller

The stock Motronic 3.1 DME keeps running the engine. **Rev F is the rev E circuit
on a smaller board: 198 × 196 mm instead of 192 × 260 mm (22 % less area).** It
runs the same firmware as rev E (`firmware/pmu_rev_e`). Everything is generated
from `design.py`.

## What changed from rev E (layout only, same circuit)

| Change | Why |
|---|---|
| Outputs 1–8 on the right edge, **outputs 9–16 on the bottom edge** (L-shaped power side) | The 16-output column no longer sets the board height |
| **One terminal pin per output**: Phoenix **MKDS 3**/8-5,08, rated 24 A per pin (rev E: two 15 A pins each) | Half the terminal length. Each output's copper fans in from its switch chip to its pin |
| Switch chips at **7 mm pitch** (rev E 10.16 mm) | Fits the shorter terminals |
| Small resistors and capacitors in **0603** (rev E 0805) | Less space; 10 µF and larger stay 0805/1206 |
| Pull-up resistors as **4-way resistor arrays** (8 arrays instead of 30 resistors) | 22 fewer parts |
| Power block reorganised: 40 A outputs and battery FETs below outputs 1–8; H-bridges beside outputs 9–16 | Shortest high-current paths |

Not done (couldn't be verified, so left out rather than guessed): a 35-pin AMPSEAL
(no verified footprint), the MAX9926 wheel-speed chip (no verified symbol) and
dual P-MOSFETs for the pull-ups (pinout not confirmed).

## Rev E's changes from rev D (all kept)

## What changed from rev D

| Area | Rev E |
|---|---|
| Layout | All signal wiring on **three sealed TE AMPSEAL 23-pin connectors** along the left edge. Power on the right: 16 outputs on the right edge, the battery input, FETs, 40 A outputs, H-bridges and GND stud in the bottom-right power block. Injector cut circuit moved to the bottom-left beside its connector, away from the logic |
| Reverse battery | TI LM74700-Q1 ideal-diode controller + 6 × Infineon BSC028N06LS3 (60 V, 2.8 mΩ each, about 0.47 mΩ together) on the battery feed. Bidirectional SMCJ24CA surge clamp on the battery side |
| PWM | NXP PCA9685 drives outputs 5–18 and the H-bridges: on/off or PWM (200 Hz). Outputs start disabled until the firmware enables them |
| 21 A outputs | Outputs 3 (fan), 5 (lights), 6, 7, 11, 12 use Infineon BTS7002-1EPP (21 A) instead of BTS7004-1EPP (15 A) |
| Inputs | Firmware-switchable 4.7 kΩ pull-ups to 5 V on all 15 analog inputs (IN1–7, sensors 1–8) |
| H-bridges | 2 full bridges from 4 × Infineon BTN8982TA, outputs on terminal J14 (rev F: MKDS 3/4, one 24 A pin per output) |
| Sleep | The logic supply switches off when the car is parked; the start button wakes it |
| GPS | Supercapacitor on the backup supply: hot starts in seconds after short stops |
| Protection | Sensor supply can't back-feed the 5 V rail; each low-side output has a resettable fuse; two board temperature sensors |
| Fixes | The sensor-supply fuse is now a real 1206 part (rev B–D listed an 1812 part on a 1206 footprint) |

## Connectors

### Left edge (sealed, TE AMPSEAL 23, **gold version 1-776087-1**, 17 A per pin)

Mating plug: TE 770680-1 (23-way) with AMPSEAL contacts. Pins 1–8 are the inner
row, 9–15 the middle row, 16–23 the outer row.

| J20 Inputs | | J21 Sensors / CAN | | J22 Injectors / low-side | |
|---|---|---|---|---|---|
| 1–7 | IN1–IN7 | 1–8 | Sensor inputs 1–8 (0–5 V) | 1, 2, 3, 9, 10, 16, 17, 18 | Low-side outputs 1–8 |
| 8 | Tach (DME TD) | 9, 10 | CAN1 H, L | 4–8 | Injectors 1–5, from the DME |
| 9 | Kill (to ground) | 11, 12 | CAN2 H, L | 19–23 | Injectors 1–5, to the injectors |
| 10–13 | Wheel speed 1–4 | 13 | Speedometer out | 11, 12 | Injector 6 from the DME, to the injector |
| 14, 15, 18, 19 | 5 V sensor supply | 14 | Shift light out | 13–15 | Ground |
| 16, 17, 20–23 | Ground | 15, 20–23 | Ground | | |
| | | 16–19 | 5 V sensor supply | | |

### Right edge and power block

| Ref | What | Notes |
|---|---|---|
| J2 | Outputs 1–8, right edge (MKDS 3/8-5,08, one 24 A pin each; pin 8 at the top = output 1) | Use sealed cable glands where the wires leave the case |
| J10 | Outputs 9–16, bottom edge (MKDS 3/8-5,08; pin 1 at the left = output 9) | |
| J1 | **Battery +12 V in** (M5 stud) | The only battery feed. Fuse it at the battery (100 A) |
| J6 | Ground (M5 stud) | Carries the H-bridge motor current back to the battery: use a heavy cable |
| J12, J13 | Outputs 17–18, 40 A (M5 studs) | As rev D |
| J14 | H-bridge outputs (MKDS 3/4-5,08): pin 1 = 1A, 2 = 1B, 3 = 2A, 4 = 2B | About 10 A continuous per bridge (supply vias), higher for short bursts |

Why the power outputs aren't sealed: a 23-pin sealed header would give each
15–21 A output only about 2 mm of copper between its pins, which is too thin.
The board's labels next to J2, J10 and J14 show each pin's output number.
Commercial PDMs that use such connectors split every output over several pins.

## Outputs

| Output | Switch | Rating | Control |
|---|---|---|---|
| 1 IGN, 2 INJ | BTS7004 | 15 A | Hardware ignition latch (holds through an MCU reset) |
| 3 FAN | **BTS7002** | 21 A | ESP32 IO47 (PWM capable) |
| 4 START | BTS7004 | 15 A | ESP32 RXD0, clutch switch in series with the relay coil |
| 5 LIGHTS, 6 AUX1, 7 AUX2 | **BTS7002** | 21 A | PCA9685 LED0–2 (PWM) |
| 8 DASH, 9 RADIO, 10 AMP REM | BTS7004 | 15 A | PCA9685 LED3–5 |
| 11 AUX3, 12 AUX4 | **BTS7002** | 21 A | PCA9685 LED6–7 |
| 13–16 AUX5–8 | BTS7004 | 15 A | PCA9685 LED8–11 |
| 17 HC1, 18 HC2 | BTS50010 | 40 A | PCA9685 LED12–13 |
| Low-side 1–8 | TBD62083A | 0.35 A (fused) | U15 P0 |
| H-bridge 1, 2 | 2 × BTN8982TA each | about 10 A continuous | PCA9685 LED14/15 (PWM) + U14 P0.0–3 (direction, enable) |

**Total current:** the battery FETs are sized for about 100 A, but keep everything
switched on at once under about 60 A until the board has been heat-tested.

## Reverse battery and surge protection

- **Battery reversed:** the FETs stay off and nothing on the board is powered.
- **Surge:** SMCJ24CA (bidirectional, so it doesn't short a reversed battery) on the battery side; SMCJ24A on the protected side, as before.
- **Braking energy:** the ideal diode won't let current flow back into the battery, so H-bridge braking energy goes into the bulk capacitors and the surge clamp. Fine for wiper-size motors.

## Sleep mode

The LM2596 logic supply is off unless one of these holds its ON/OFF pin low:
- **PWR_HOLD** (U14 P0.4): set by the firmware, and held through an ESP32 reset because the expander keeps its state.
- **The ignition latch output:** the board can never sleep with the engine on.
- **The start button** (IN3 to ground, through a diode): wakes the board.

The firmware releases PWR_HOLD 10 minutes after the ignition goes off with
nothing happening. Asleep, the board draws well under 1 mA.

## I2C bus

| Address | Part | | Address | Part |
|---|---|---|---|---|
| 0x20–0x23 | Expanders U3, U4, U14, U15 | | 0x48–0x4B | ADCs U51–U54 |
| 0x40 | PCA9685 U61 | | 0x6A | Motion sensor U17 |
| 0x42 | GPS U18 | | | |

## Expander pins (changes from rev D)

- **U4 (0x21):** P0.0 = PCA9685 output enable (low = live), P0.5 kill, P0.6 latch state, **P1.0–7 = pull-up enables 1–8**.
- **U14 (0x22):** **P0.0 HB1 direction, P0.1 HB1 enable, P0.2 HB2 direction, P0.3 HB2 enable, P0.4 power hold**, P1 = DEN9–16.
- **U15 (0x23):** P0 = low-side 1–8, **P1.0–6 = pull-up enables 9–15**.

## Values to confirm before ordering

- Everything listed for rev B–D (BTS7004 support values, injector clamp, the ESP32-S3-WROOM-1U-**N8** variant).
- **BTS7002-1EPP:** check it shares the BTS7004-1EPP pinout (same family and package), and its current-sense ratio.
- **BTN8982TA:** slew-rate resistor (5.1 kΩ fitted) and current-sense ratio.
- **LM74700-Q1:** confirm the VCAP capacitor value and EN connection against the datasheet.
- **PCA9555 I/O are 5 V tolerant:** the pull-up switches rely on it (their gates sit at 5 V when off).
- **Supercapacitor:** any 0.22–1 F, 5.5 V radial part that fits 12.5 mm diameter / 5 mm pitch.

## Firmware rules (the hardware relies on these)

1. **IO39/IO40 open-drain only** (ignition latch), as rev B.
2. **Starter on RXD0:** output only after boot; limit cranking.
3. **Current sense:** one DEN at a time.
4. **Expanders at power-up:** write output registers before switching pins to outputs.
5. **PCA9685:** set every output off, then pull U4 P0.0 low to enable.
6. **Pull-ups:** to turn one on, set its expander pin as an output driving low; to turn it off, make the pin an input.
7. **Power hold:** keep U14 P0.4 high while awake; releasing it switches the board off within milliseconds unless the ignition latch or start button holds it on.
8. **H-bridge:** half A takes the PWM and half B the direction. To reverse, set the direction pin and run half A at the inverted duty (the firmware does this). Duty 0 with direction low brakes the motor.
