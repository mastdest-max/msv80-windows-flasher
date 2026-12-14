# Harness and pin-out: M50 PMU rev F

**Generated from `hw/pmu-rev-f/design.py` by `docs/gen_harness.py`. Re-run it after any design change:**
`python3 docs/gen_harness.py`

Wire sizes are for copper TXL/GXL automotive wire in runs up to about 3 m. They're sized so each wire is
protected by the PMU's own current limit for that output; check longer runs for voltage drop.

## General rules

- **Grounds:** loads ground to the chassis near the load, as stock. The PMU's J20/J21/J22 ground pins are only
  for sensors, shields and signal returns. The PMU's own heavy ground is the J6 stud.
- **Twisted pairs:** CAN (H with L), each VR wheel speed sensor (signal with its return), and the tach (signal
  with a ground). Shielded cable for the wheel sensors, shield grounded **only at the PMU end**.
- **Routing:** keep sensor wires away from ignition coil leads and injector wires; cross them at right angles.
- **AMPSEAL contacts take 20-16 AWG (0.5-1.4 mm²) only.** Plug cavities you don't use with seal plugs
  (TE 770678-1) to keep the connector sealed.
- **Output wires:** no extra fuses needed on output wires sized as below - each output is an electronic fuse.
  The battery feed to J1 **does** need a main fuse at the battery.

## Power studs

| Stud | Board net | Connects to | Cable | Protection |
|---|---|---|---|---|
| J1 (M5) | `VBAT_IN` | Battery positive, through the main fuse and master switch | 4 AWG (25 mm²) fine-stranded tinned copper (welding or SGX/GXL battery cable), as the E36 run from the trunk is 4-5 m. The cable must be rated above its fuse: 6 AWG (16 mm²) only with a 60 A fuse | 100 A MIDI/ANL fuse within 30 cm of the battery; FIA-type master switch |
| J6 (M5) | `GND` | Chassis ground point near the case, and battery negative | Same size as the J1 cable | - |
| J12 (M5) | `OUT17` (HC1, 40 A) | See outputs below | 8 AWG (8 mm²) | Electronic, 40 A |
| J13 (M5) | `OUT18` (HC2, 40 A) | See outputs below | 8-10 AWG | Electronic, 40 A |

## Outputs 1-16 (Phoenix MKDS 3 screw terminals, one 24 A pin per output)

J2 is on the right edge (pin 8 at the top = output 1); J10 is on the bottom edge (pin 1 at the left = output 9).
The MKDS 3 terminals take wire up to about 4 mm² (12 AWG); check Phoenix's data sheet for your exact part.

| Output | Name | Switch / rating | Terminal pin | Suggested load | Wire |
|---|---|---|---|---|---|
| 1 | IGN | BTS7004, 15 A | J2 pin 8 | Ignition (terminal 15): DME T15, coil pack feed, cluster T15 | 14 AWG (2.0 mm²) |
| 2 | INJ | BTS7004, 15 A | J2 pin 7 | Injector +12 V feed (all 6 injectors) | 16 AWG (1.3 mm²) |
| 3 | FAN | BTS7002, 21 A | J2 pin 6 | Radiator/auxiliary fan, stage 1 (E36 aux fan about 11 A) | 12 AWG (3.3 mm²) |
| 4 | START | BTS7004, 15 A | J2 pin 5 | Starter relay coil (through the clutch switch) | 18 AWG (0.8 mm²) |
| 5 | LIGHTS | BTS7002, 21 A | J2 pin 4 | Low beams + parking lights | 14 AWG (2.0 mm²) |
| 6 | AUX1 | BTS7002, 21 A | J2 pin 3 | High beams | 14 AWG (2.0 mm²) |
| 7 | AUX2 | BTS7002, 21 A | J2 pin 2 | Spare 21 A (e.g. second light bar, washer pump) | 14 AWG (2.0 mm²) |
| 8 | DASH | BTS7004, 15 A | J2 pin 1 | Dash: cluster T15, switches' lighting, phone/tablet charger | 16 AWG (1.3 mm²) |
| 9 | RADIO | BTS7004, 15 A | J10 pin 1 | Radio / head unit accessory feed | 16 AWG (1.3 mm²) |
| 10 | AMP REM | BTS7004, 15 A | J10 pin 2 | Amplifier turn-on (remote) wire | 20 AWG (0.5 mm²) |
| 11 | AUX3 | BTS7002, 21 A | J10 pin 3 | Rear window defroster (measure it: move to HC2 if it draws more than about 18 A) | 12 AWG (3.3 mm²) |
| 12 | AUX4 | BTS7002, 21 A | J10 pin 4 | Rally lights / light bar (up to about 20 A) | 12 AWG (3.3 mm²) |
| 13 | AUX5 | BTS7004, 15 A | J10 pin 5 | Horn | 16 AWG (1.3 mm²) |
| 14 | AUX6 | BTS7004, 15 A | J10 pin 6 | Fog lights / spare | 16 AWG (1.3 mm²) |
| 15 | AUX7 | BTS7004, 15 A | J10 pin 7 | Spare (e.g. intercom, camera, water spray) | 16 AWG (1.3 mm²) |
| 16 | AUX8 | BTS7004, 15 A | J10 pin 8 | Spare | 16 AWG (1.3 mm²) |
| 17 | HC1 | BTS50010, 40 A | J12 stud (M5) | Auxiliary fan stage 2 (E36 aux fan about 30 A) | 8 AWG (8 mm²), ring terminal |
| 18 | HC2 | BTS50010, 40 A | J13 stud (M5) | Spare 40 A (second fan, water pump, compressor) | 8-10 AWG, ring terminal |

The assignments in "Suggested load" match docs/LOADS_AND_THERMAL.md. Outputs 3 (FAN) and 17 (HC1) together
run the two-speed E36 auxiliary fan.

**Engine-critical relays are not on the PMU.** The DME main relay and fuel pump relay keep a fused feed straight
from the battery (a small 2-way fuse holder), and the DME switches them as stock. The DME itself gets its
switched 12 V (T15) from output 1, which is held by the hardware latch through any ESP32 reset. So a firmware
crash can't stop the fuel pump or the DME.

## H-bridge outputs (J14, Phoenix MKDS 3/4)

| J14 pin | Board signal | Connects to | Wire |
|---|---|---|---|
| 1 | `HB1A` | Wiper motor terminal A | 14 AWG (2.0 mm²) |
| 2 | `HB1B` | Wiper motor terminal B | 14 AWG (2.0 mm²) |
| 3 | `HB2A` | Spare motor/actuator terminal A | 14 AWG (2.0 mm²) |
| 4 | `HB2B` | Spare motor/actuator terminal B | 14 AWG (2.0 mm²) |

A wiper motor's park switch goes to a spare input (IN7 or a sensor input) so the firmware can stop the blades at
park. About 10 A continuous per bridge on this board.

## Sealed signal connectors (left edge)

Pins 1-8 are the inner row (nearest the board), 9-15 the middle row and 16-23 the outer row.

### J20: Inputs (TE AMPSEAL 23, header 1-776087-1)

| Pin | Row | Board signal | Connects to in the car | Wire | Notes |
|---|---|---|---|---|---|
| 1 | inner | `INPUT1` | Clutch switch (closes to ground with the pedal down) | 20 AWG (0.5 mm²) | Pull-up on by default. Also wire the same clutch switch in series with the starter relay coil (hardware interlock) |
| 2 | inner | `INPUT2` | Launch-control arm switch (to ground) | 20 AWG (0.5 mm²) | Pull-up on by default |
| 3 | inner | `INPUT3` | START button (momentary, to ground) | 20 AWG (0.5 mm²) | Pull-up on by default. Pressing it also wakes the board from sleep |
| 4 | inner | `INPUT4` | Throttle position: tap the DME's TPS signal wire | 20 AWG (0.5 mm²) | Analog. Check the DME still reads the same TPS voltage with the PMU connected |
| 5 | inner | `INPUT5` | Coolant temperature: a separate NTC sensor for the PMU (2-wire, other pin to a J20 ground) | 20 AWG (0.5 mm²) | Analog. Don't share the DME's sensor |
| 6 | inner | `INPUT6` | Fan override switch (to ground) | 20 AWG (0.5 mm²) | Pull-up on by default |
| 7 | inner | `INPUT7` | Spare (switch to 12 V by default) | 20 AWG (0.5 mm²) | Configurable |
| 8 | inner | `TACH` | DME tach output (TD) - the wire that also feeds the cluster tach | 20 AWG (0.5 mm²) | Twisted with a ground wire; keep the cluster's connection |
| 9 | middle | `KILL` | Kill switch (closes to ground = kill). Dash-mounted, in reach of the driver | 20 AWG (0.5 mm²) | Hardware: clears ignition and injectors without firmware |
| 10 | middle | `WS1` | Front-left wheel speed sensor, signal wire | 20 AWG (0.5 mm²) | E36 M3 ABS sensor (VR). Twisted, shielded pair; sensor return to a J20 ground; shield grounded at the PMU end only |
| 11 | middle | `WS2` | Front-right wheel speed sensor, signal wire | 20 AWG (0.5 mm²) | As WS1 |
| 12 | middle | `WS3` | Rear-left wheel speed sensor, signal wire | 20 AWG (0.5 mm²) | As WS1 |
| 13 | middle | `WS4` | Rear-right wheel speed sensor, signal wire | 20 AWG (0.5 mm²) | As WS1 |
| 14 | middle | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 15 | middle | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 16 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 17 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 18 | outer | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 19 | outer | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 20 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 21 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 22 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 23 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |

### J21: Sensors / CAN (TE AMPSEAL 23, header 1-776087-1)

| Pin | Row | Board signal | Connects to in the car | Wire | Notes |
|---|---|---|---|---|---|
| 1 | inner | `AIN1` | Sensor input 1 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 2 | inner | `AIN2` | Sensor input 2 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 3 | inner | `AIN3` | Sensor input 3 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 4 | inner | `AIN4` | Sensor input 4 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 5 | inner | `AIN5` | Sensor input 5 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 6 | inner | `AIN6` | Sensor input 6 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 7 | inner | `AIN7` | Sensor input 7 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 8 | inner | `AIN8` | Sensor input 8 (0-5 V sensor signal, e.g. oil/fuel/brake pressure, oil temp, steering angle) | 20 AWG (0.5 mm²) | Sensor's 5 V and ground from the J21 5 V / GND pins |
| 9 | middle | `CAN1H` | CAN bus 1 high (dash, keypad, logger) | 20 AWG (0.5 mm²) | Twisted pair with CAN1L (about 1 twist per 25 mm). 120 Ω at each end of the bus |
| 10 | middle | `CAN1L` | CAN bus 1 low | 20 AWG (0.5 mm²) | Twisted with CAN1H |
| 11 | middle | `CAN2H` | CAN bus 2 high (spare: standalone ECU, ABS unit, display) | 20 AWG (0.5 mm²) | Twisted pair with CAN2L. 120 Ω at each end |
| 12 | middle | `CAN2L` | CAN bus 2 low | 20 AWG (0.5 mm²) | Twisted with CAN2H |
| 13 | middle | `SPEED_OUT` | Gauge cluster speedometer input (and the DME's speed input if used) | 20 AWG (0.5 mm²) | Open-drain square wave; see the firmware README for calibration |
| 14 | middle | `SHIFT_OUT` | Shift light (low side, to the lamp's negative) | 18 AWG (0.8 mm²) | Up to about 2 A. Lamp positive from a 12 V output |
| 15 | middle | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 16 | outer | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 17 | outer | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 18 | outer | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 19 | outer | `5V_OUT` | 5 V sensor supply (shared, 0.5 A resettable fuse) | 18 AWG (0.8 mm²) | For Hall wheel sensors and 0-5 V pressure sensors. Splice in the harness if you need more |
| 20 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 21 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 22 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 23 | outer | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |

### J22: Injectors / low-side (TE AMPSEAL 23, header 1-776087-1)

| Pin | Row | Board signal | Connects to in the car | Wire | Notes |
|---|---|---|---|---|---|
| 1 | inner | `LSO1` | Low-side output 1: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 2 | inner | `LSO2` | Low-side output 2: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 3 | inner | `LSO3` | Low-side output 3: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 4 | inner | `INJ1_D` | Injector 1: wire coming FROM the DME (its injector driver pin) | 18 AWG (0.8 mm²) | Cut the stock injector signal wire; DME side here |
| 5 | inner | `INJ2_D` | Injector 2: wire coming FROM the DME (its injector driver pin) | 18 AWG (0.8 mm²) | Cut the stock injector signal wire; DME side here |
| 6 | inner | `INJ3_D` | Injector 3: wire coming FROM the DME (its injector driver pin) | 18 AWG (0.8 mm²) | Cut the stock injector signal wire; DME side here |
| 7 | inner | `INJ4_D` | Injector 4: wire coming FROM the DME (its injector driver pin) | 18 AWG (0.8 mm²) | Cut the stock injector signal wire; DME side here |
| 8 | inner | `INJ5_D` | Injector 5: wire coming FROM the DME (its injector driver pin) | 18 AWG (0.8 mm²) | Cut the stock injector signal wire; DME side here |
| 9 | middle | `LSO4` | Low-side output 4: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 10 | middle | `LSO5` | Low-side output 5: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 11 | middle | `INJ6_D` | Injector 6: wire coming FROM the DME (its injector driver pin) | 18 AWG (0.8 mm²) | Cut the stock injector signal wire; DME side here |
| 12 | middle | `INJ6_I` | Injector 6: wire going TO the injector (its signal terminal) | 18 AWG (0.8 mm²) | Injector side here. Injector +12 V comes from output 2 (INJ) |
| 13 | middle | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 14 | middle | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 15 | middle | `GND` | Sensor / signal ground | 18 AWG (0.8 mm²) | Sensor returns and shields only. Never a load ground |
| 16 | outer | `LSO6` | Low-side output 6: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 17 | outer | `LSO7` | Low-side output 7: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 18 | outer | `LSO8` | Low-side output 8: load negative (relay coil, lamp, solenoid) | 18 AWG (0.8 mm²) | 0.35 A resettable fuse per output. Feed the load's +12 V from a PMU output |
| 19 | outer | `INJ1_I` | Injector 1: wire going TO the injector (its signal terminal) | 18 AWG (0.8 mm²) | Injector side here. Injector +12 V comes from output 2 (INJ) |
| 20 | outer | `INJ2_I` | Injector 2: wire going TO the injector (its signal terminal) | 18 AWG (0.8 mm²) | Injector side here. Injector +12 V comes from output 2 (INJ) |
| 21 | outer | `INJ3_I` | Injector 3: wire going TO the injector (its signal terminal) | 18 AWG (0.8 mm²) | Injector side here. Injector +12 V comes from output 2 (INJ) |
| 22 | outer | `INJ4_I` | Injector 4: wire going TO the injector (its signal terminal) | 18 AWG (0.8 mm²) | Injector side here. Injector +12 V comes from output 2 (INJ) |
| 23 | outer | `INJ5_I` | Injector 5: wire going TO the injector (its signal terminal) | 18 AWG (0.8 mm²) | Injector side here. Injector +12 V comes from output 2 (INJ) |

## Injector intercept (J22)

The DME still fires the injectors. The PMU sits in each injector's switched (ground-side) wire:

1. Find each injector's signal wire between the DME and the injector (confirm the DME pin numbers and wire
   colours for your car against the **1994 E36 Electrical Troubleshooting Manual**).
2. Cut it. The **DME side** goes to `INJk_D`, the **injector side** to `INJk_I` (pins in the J22 table above).
3. The injectors' common +12 V feed comes from **output 2 (INJ)** instead of the DME main relay.
4. If the PMU is unplugged, the injectors don't fire. Make a short jumper plug (each `INJk_D` joined to its
   `INJk_I`, plus a fused 12 V feed for the injectors) as a get-home fallback.
