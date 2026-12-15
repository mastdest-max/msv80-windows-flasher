# Standalone ECU rev A: specification (Phase 1)

A full standalone engine computer that **replaces the stock DME** and works hand in hand
with the PMU (rev E/F). It runs the open-source **rusEFI** firmware (tuned with TunerStudio)
on a board we design. Target engines:

| Engine | Car / stock DME | Status |
|---|---|---|
| **M50** (VANOS, 2.5 L six) | E36 325i, Bosch Motronic 3.1, 88-pin plug | Day one. Plug-in adapter so the stock DME stays a 5-minute swap-back spare |
| **N52** (3.0 L six, Valvetronic) | E90 etc., Siemens MSV70/MSV80 | Planned swap. Own adapter later |
| **S65** (4.0 L V8, 9,000 rpm) | E90/E92 M3, MSS60 | Planned option. Own adapter later |

**Nothing here is built or verified yet.** This file fixes *what* the board must do. Pin
numbers on the BMW side are deliberately left out: take them from the ETM / wiring diagram
for the exact car and build date, as with the PMU.

Sources for the N52 and S65 facts: BMW training documents *MSV70 Engine Electronics*
(ST501) and *MSS60 Engine Management System* (ST709). Items marked **(confirm)** are from
general knowledge, not from those documents, and must be checked before the adapter for that
engine is designed.

---

## 1. Why rusEFI and our own board

| | |
|---|---|
| Firmware | rusEFI is GPL, runs thousands of engines, already supports 60-2 triggers, sequential fuel and spark up to 12 cylinders, quad-cam VVT, dual electronic throttle, launch control, flat shift, traction control, wideband, knock, CAN and Lua scripting. Writing this from scratch would be months of safety-critical work |
| Hardware | We design the board (KiCad 7, a `design.py` generator like the PMU). **Licences checked:** rusEFI's wideband controller is MIT-licensed, so its circuit is reused with credit. Proteus, uaEFI and Hellen have **no licence file**, so they are used only as a reference for part choices; none of their files are copied |
| Tuning | TunerStudio over USB. Logs on the ECU's SD card and, through CAN, on the PMU's |

---

## 2. What each engine needs from the ECU

| Function | M50 (Motronic 3.1) | N52 (MSV70/80) | S65 (MSS60) |
|---|---|---|---|
| Cylinders / firing | 6, 1-5-3-6-2-4 | 6, 1-5-3-6-2-4 | 8, **1-5-4-8-7-2-6-3** (S65-specific) |
| Max rpm | about 6,500 | about 7,000 | **9,000** |
| Crank sensor | 60-2, inductive (VR) **(confirm)** | **Hall, 5 V square wave**; 60-2 **(confirm)** | Hall **(confirm)** |
| Cam sensors | 1 Hall (VANOS) **(confirm)** | **2 Hall** (intake, exhaust) | 4 Hall **(confirm)** |
| Injectors | 6 high-impedance **(confirm)** | **6, about 12 Ω**, on an injector relay | 8 high-impedance **(confirm)** |
| Ignition coils | 6 coils driven directly by the DME (coil drivers needed) **(confirm)** | 6 Bosch pencil coils; drive type **(confirm)** | 8 coils **with their own output stage and ion-current electronics built in**: the ECU sends a logic signal |
| Knock | 2 knock sensors **(confirm)** | **2 knock sensors** (cyl 1-3, 4-6) | **None:** ion current in the coils. Standalone builds bolt on knock sensors (brackets sold for S65/S85); rusEFI's 2 channels mean one per bank |
| Throttle | Cable, throttle position sensor | **Electronic throttle (EDK)**, pedal module with **2 Hall sensors** (0.5–4.5 V and 0.5–2.5 V) | Electronic, individual throttle bodies; number of actuators **(confirm, 1 or 2)** |
| Variable cams | VANOS on/off solenoid | **2 VANOS solenoids** (intake, exhaust), fully variable | 4 VANOS solenoids (double VANOS per bank) **(confirm)** |
| Valve lift | — | **Valvetronic II motor driven directly by the DME**, on a relay; eccentric shaft sensor (magnetoresistive). Motor type **(confirm)**. Plan: **Valvetronic delete kit** (fixed full lift) first | — |
| Air measurement | Hot-wire MAF, analog **(confirm)** | **Hot-film MAF, analog voltage**, intake air temp built in; manifold pressure sensor | Load from throttle angle and pressure **(confirm)** |
| O2 sensors | 1 narrowband **(confirm)** | **2 × LSU 4.9 wideband** before the cats, 2 × LSF 4.2 narrowband after | 2 wideband before the cats **(confirm)** |
| Idle | 3-wire rotary idle valve (2 coils) **(confirm)** | Valvetronic / electronic throttle | Electronic throttle |
| Intake | — | **DISA: 2 flap actuators, 200 Hz PWM**, open/closed | **(confirm)** |
| Fuel pump | Relay | **EKP module over PT-CAN** (variable speed); runs full speed if it loses the DME | **EKP module over its own CAN bus (LoCAN)**, 3–6 bar from a pressure sensor; runs full speed on fault |
| Water pump | Belt | **Electric, over BSD** | Belt (not an electric pump in the MSS60 document) |
| Alternator | Classic (charge lamp) | **BSD**, 1.2 kBd | **BSD** |
| Other bus devices | — | Oil condition sensor (BSD), map thermostat heater, electric fan (PWM) | Oil condition sensor (BSD), electric fan (**PWM 100–300 Hz**, 10 Hz run-on code) |
| Stock connector | 88-pin | 7 sub-connectors, 146 pins | **(confirm)** |

**What "BSD" means:** BMW's single-wire bit-serial bus (1.2 kBd). The physical layer is
close to LIN, so a LIN transceiver footprint is fitted. **The BSD messages for the N52 water
pump and alternator are not public in anything found so far:** the hardware spot is there,
the firmware for it is a research item, not a promise.

---

## 3. Board rev A: every rusEFI capability

**Rule for rev A:** the board brings out everything the rusEFI firmware can drive, so no
rusEFI feature is ever missing for lack of hardware. The limits below come from rusEFI's own
configuration definition (`firmware/integration/rusefi_config.txt` and
`rusefi_config_shared.txt`, master branch, read December 2026). Your decisions:

- **Full limits:** 12 cylinders, staged injection, 8 EGT.
- **Automatic gearbox:** no solenoid outputs. Instead, a **slot for a ready-made gearbox controller** (for example BMW's EGS on a ZF 6HP/8HP), see 3.7.
- **Direct injection (GDI):** an **add-on slot**, not on the main board.

### 3.1 rusEFI's limits and what the board provides

| rusEFI function | rusEFI limit | Board rev A |
|---|---|---|
| Cylinders | `MAX_CYLINDER_COUNT` 12 | 12 |
| Injectors | 12 primary + 12 staged (`injectionPinsStage2`) | **24 injector outputs**, low-side, about 3 A, with turn-off clamps |
| Ignition | 12 (`ignitionPins`) | **12 outputs**, each with a coil-driver IGBT for plain coils (M50) **and** a solder jumper for 5 V logic drive (S65 coils, smart coils). Dwell limit in hardware |
| Crank / trigger inputs | 2 (`triggerInputPins`), 2 VR thresholds | 2 inputs, each VR (adaptive) or Hall |
| Cam inputs | 4 (2 banks × 2 cams) | 4 Hall inputs |
| VVT outputs | 4 (`vvtPins`) | 4 high-current PWM low-side |
| Electronic throttles | 2 (`ETB_COUNT`) | 2 H-bridges |
| Stepper / DC idle valve | 2 motor drivers per stepper, or step/dir | 2 more H-bridges (4 in total; also usable for a brushed Valvetronic motor) |
| Knock | **2 channels**; each cylinder assigned to channel 1 or 2 | 2 knock inputs. The V8 uses one sensor per bank |
| Wideband O2 | 2 over CAN (`CAN_WBO_COUNT`) | 2 on-board LSU 4.9 controllers (rusEFI's open wideband design) |
| Narrowband O2 + heater | `afr`, `o2heaterPin` | 2 analog inputs, 2 heater outputs |
| EGT | **8** (`EGT_CHANNEL_COUNT`, MAX31855) | **8 K-type thermocouple channels** |
| CAN | 2 (`EFI_CAN_BUS_COUNT`) | 2 (CAN 1 = PMU bus) |
| SENT digital sensor | 1 | 1 input |
| Analog outputs | 2 (`DAC_OUTPUT_COUNT`) | 2 × 0–5 V |
| Lua scripting I/O | 8 PWM out, 8 switch in, 8 analog in | Taken from the spare general-purpose pins below |
| User PWM tables | 4 (`GPPWM_CHANNELS`) | Taken from the general low-side outputs |
| Automatic gearbox (TCU) | 6 shift solenoids, converter lock-up, line pressure, range inputs | **Not built in.** A gearbox-controller slot instead (3.7) |
| Direct injection | MC33816 driver + high-pressure pump valve | **Add-on slot:** a board-to-board header with SPI, control lines, 12 V and 5 V, and a mounting area for a later GDI daughterboard |

### 3.2 Named sensors (analog inputs)

rusEFI has a named setting for each of these:
- **Throttle and pedal:** throttle body 1 (2 sensors), throttle body 2 (2 sensors), pedal (2 sensors).
- **Air:** MAF 1, MAF 2, MAP, barometric pressure, throttle inlet pressure, compressor discharge pressure.
- **Temperatures:** coolant, intake air, oil, fuel, ambient, compressor discharge, 2 auxiliary.
- **Pressures:** oil, fuel low-pressure, fuel high-pressure, AC.
- **Other:** fuel level, wastegate position, idle valve position, battery voltage, ignition key.
- **Generic:** 4 auxiliary linear sensors and 8 Lua analog inputs.

**Board:** **30 fast analog inputs** on the processor and **16 slow ones** on 2 × ADS7128 (0–5 V), switchable pull-ups for temperature sensors, plus an
on-board MAP sensor and barometric sensor. Any input can be given any of the jobs above in TunerStudio.

### 3.3 Switch and frequency inputs

- **Switches:** clutch up and down, brake, launch, anti-lag, nitrous, start/stop button, ignition key, AC request, SD-log trigger, map switch, Lua inputs. **Board: 24 switch inputs**: 8 fast ones on processor pins (clutch, brake, launch, start, anti-lag, nitrous, spare) and 16 slow ones on 2 × ADS7128 in switch mode. A direct shift-cut input from the gearbox controller comes on top.
- **Frequency:** vehicle speed, 2 extra wheel speeds, turbo speed, flex fuel, a spare. **Board: 6 frequency inputs**, plus 1 SENT input.

### 3.4 General outputs (fixed jobs plus spares)

- **rusEFI's fixed jobs:** main relay, fuel pump, fan 1, fan 2, starter relay, starter disable, tach out, speedometer out, check-engine lamp, AC relay, alternator field, idle solenoid × 2, boost solenoid, nitrous relay, 2 auxiliary valves, VTEC-type cam switch relay.
- **Board: 24 general low-side outputs**, all VNLD5160 (protected, 3.5 A current limit):
  - 8 on processor pins, with fast PWM of any frequency (idle valves, boost, fan control).
  - 16 through a PCA9685, on/off or PWM at one shared frequency (relays, lamps, purge, AC, slower solenoids).
  - All are PWM-capable and also serve Lua and the user PWM tables.
- **Also:** 4 switched 12 V high-side outputs for sensor and relay feeds.

### 3.5 Everything else on the board

| Block | Notes |
|---|---|
| Processor | **STM32F767BIT6 (LQFP208)**. rusEFI builds and tests the F767 (Proteus F7); its H7 support lacks ADC3 and software knock. 161 of 168 pins used: see `PIN_BUDGET.md`, made and checked by `pinmap.py` |
| Expansion chips | **PCA9685** (16 outputs over I2C), **4 × ADS7128** (16 slow analog + 16 slow switch inputs), **8 × MAX31855** (EGT). All have rusEFI drivers. The TLE6240 (0 in stock at LCSC) and MC33972 (out of stock, end-of-life) were dropped. Injectors, ignition, VVT, throttles and triggers stay on direct processor pins for timing |
| BSD / LIN | 1 transceiver for the N52 water pump and alternator (see the BSD note in section 2) |
| USB, SD card | TunerStudio, on-board logs |
| Watchdog | Independent hardware watchdog switches injectors, coils and the fuel pump relay off if the processor stops |
| Power | 12 V from the PMU's IGN/INJ outputs; reverse-battery and surge protection like the PMU |
| Connectors | Sealed TE AMPSEAL. **About 210 pins**: roughly 7 × 35-pin (footprint still to be verified) or 10 × 23-pin (the PMU's verified footprint). Decided in Phase 2 |
| Size and cost (rough) | Probably 4–6 layers and about 250 × 180 mm. Roughly **$250–400 per assembled board** at JLCPCB in a batch of 5 (to be replaced by real BOM figures) |

### 3.6 Known limits and risks of going "full"

- **Pin budget (done):** everything fits the 208-pin F767 with 7 pins spare (`PIN_BUDGET.md`). The 176-pin version was about 20 pins short. 20 of the 30 fast analog inputs use 2:1 analog switches, as on rusEFI's Hellen boards; the fast-sampled sensors (MAP, TPS, pedal) sit on the 4 un-switched pins.
- **Knock:** rusEFI uses 2 channels. A V8 with 4 sensors would need them paired, which is not planned.
- **Gearbox controller:** the slot gives the wiring; making a BMW EGS happy needs the right PT-CAN messages from the ECU (section 3.7), which is research.
- **EGT wiring:** thermocouples need the right wire right up to the board. Running them through copper AMPSEAL pins works only if both pins of a pair stay at the same temperature. A separate thermocouple connector may be better (Phase 2).
- **Direct injection** is only a slot: the GDI daughterboard (65 V injector supply) is a separate future project.

### 3.7 Gearbox-controller slot (no built-in gearbox control)

The ECU does not drive gearbox solenoids. It talks to a **ready-made gearbox controller**, for
example BMW's own EGS unit that comes with a **ZF 6HP or 8HP** automatic, or an aftermarket CAN gearbox
controller such as the CANTCU (made for BMW 8HP and DCT gearboxes, keeps the gearbox's own control unit).

| Slot signal | On the board | Why |
|---|---|---|
| CAN 2 (500 kbit/s) | Its own connector pins, with a switchable 120 Ω terminator | BMW EGS units talk on PT-CAN. CAN 1 stays the PMU bus |
| Shift torque-reduction input | Direct processor pin (PB11), `torqueReductionTriggerPin` | Hard-wired spark/fuel cut during shifts, for controllers that ask with a wire |
| Switched 12 V (KL15) | One of the high-side outputs | Wakes the controller with the ignition |
| Gear / range position | Any analog input | Optional, for display and launch logic |
| Output-shaft speed | Spare frequency input (PG11) | Optional, if the controller doesn't send it on CAN |

**What a BMW EGS expects:** it was built to talk to a BMW DME, so the ECU must send the DME's
PT-CAN messages (engine speed, torque, pedal position, temperatures) and react to the EGS's
torque-reduction requests. rusEFI's **Lua scripting** can send and receive these messages on
CAN 2. **The exact message set is research** (Phase 3+), much like the BSD work: the slot makes
it possible, and it isn't a promise that a given EGS will shift on day one. **The 8HP is the
easier route:** ready-made CAN controllers for it exist (CANTCU), and they ask the engine for
torque reduction, which rusEFI can do. Note from MaxxECU's 8HP notes: above roughly 400 hp the
8HP needs upshift torque reduction. On the N52 the
**EKP fuel pump module** is also on PT-CAN, so it shares CAN 2.

**Engine adapters** (separate small boards or harnesses, one per engine):

| Adapter | What it is | When |
|---|---|---|
| M50 | Mates with the stock **88-pin DME plug**, routes to the ECU's AMPSEAL plugs. The 88-pin header is probably harvested from a dead Motronic 3.1 (no new source found yet) | Phase 4 |
| N52 | Mates with the MSV80 engine harness, or a new harness | After the swap plan is fixed |
| S65 | Mates with the MSS60 harness, or a new harness; knock sensor brackets | After the swap plan is fixed |

---

## 4. Working with the PMU

The ECU joins **CAN bus 1** as a new node (`ECU`) in `data/network.py`, so its messages land in
`m50-can.dbc` with everything else. rusEFI's **Lua scripting** sends and receives the PMU's
messages; nothing in rusEFI's core needs changing.

### Who does what

| Job | PMU | ECU |
|---|---|---|
| Power to the ECU, injectors and coils | **PMU** (outputs 1 IGN, 2 INJ; hardware latch and kill switch as now) | — |
| Starter, push-button start | **PMU** (clutch interlock, crank limit) | Sends "engine running" and rpm |
| Fuel pump | Supplies the relay's power | **ECU** switches the relay coil (prime, run, stop on stall). Hard-wired, never over CAN |
| Radiator fan | **PMU** switches it (stages 1 and 2) | Sends coolant temperature and a fan request; the PMU falls back to its own coolant sensor if the ECU goes quiet |
| Launch control, flat shift | Sends clutch, launch-arm button and wheel speeds. **Its injector fuel cut is switched off** when the ECU is present, so the two never both cut | **ECU** (spark cut and retard, better than fuel cut) |
| Traction control | Sends 4 wheel speeds and the motion sensor (g-forces, yaw) | **ECU** (cut or retard on slip) |
| Shift light, dash data, phone app | **PMU** shows ECU rpm, AFR, temperatures, warnings on its dashboard and logs them | Sends them |
| Tach | PMU uses ECU rpm over CAN; the hard-wired tach stays as a backup | Drives the cluster tach directly |
| Kill switch | **PMU** cuts IGN/INJ (hardware) | Sees power go and stops |

### If CAN fails

The engine must never depend on CAN:
- **The ECU keeps running the engine** on its own sensors. It only loses traction control and the PMU's launch button. Launch still works from a hard-wired clutch input.
- **The PMU keeps power, fan and starter running.** The fan falls back to its own coolant sensor, and the tach falls back to the hard-wired signal.
- Each side **reports the other as missing** on the dashboard and in the log.

### Planned CAN messages (Phase 3, IDs to be fixed in `network.py`)

- ECU → all: engine status (rpm, load, coolant, intake air, AFR × 2, ignition timing, knock retard, fuel pressure, warnings, running/limp flags), about 20–50 ms.
- PMU → ECU: wheel speeds and the motion sensor are already broadcast at 0x200/0x210. A new 0x3xx message adds clutch, launch arm, map switch and "PMU present".
- The PMU firmware gets an "ECU fitted" setting: it switches off its own injector cut and takes rpm and coolant from CAN (with the fallbacks above).

**Stretch goal, to verify:** TunerStudio over the PMU's Wi-Fi, passed through to the ECU over
CAN, so tuning works with the case shut. rusEFI's CAN tuning support needs checking first.

---

## 5. Failsafe rules

1. **M50:** the stock DME stays in the car's spares box; the adapter makes swapping back a plug-in job.
2. **Hardware watchdog:** a stopped processor switches off injectors, coils and the fuel pump relay. A dead ECU means a stopped engine, never a flooded one or burnt coils.
3. **Coil protection:** each ignition channel has a dwell limit in hardware.
4. **Kill switch:** stays in the PMU's hardware, independent of both processors.
5. **Engine never needs CAN** (section 4).
6. **First starts on the bench:** a simulated crank and cam signal (rusEFI's own stimulator or a spare board) and test lamps before any engine.

---

## 6. Phases

| Phase | Output | Verified how |
|---|---|---|
| **1. Spec** (this file) | Requirements for M50, N52, S65 and the PMU split | BMW training documents; open items marked **(confirm)** |
| 2. Core board | Pin budget (done), `design.py` netlist (done, checked: see REVIEW.md), then layout, routing, JLCPCB files | KiCad DRC, ngspice (coil driver, injector clamp, VR/Hall input, wideband heater, watchdog) |
| 3. Firmware | rusEFI board definition, M50 base tune, Lua for the PMU link, `network.py`/DBC, PMU "ECU fitted" mode | rusEFI and PMU firmware compile here; rusEFI simulator; PMU test suite |
| 4. M50 adapter + bench | Adapter board, bench test procedure, install checklist | Bench with a simulated crank signal and test lamps. **Only the real engine confirms the tune** |
| 5. N52 / S65 adapters | Per-engine pin maps, Valvetronic delete, BSD research | After the swap plan is fixed |

## 7. Open items before Phase 2

- [ ] M50: crank sensor type, injector resistance, coil drive and the 88-pin pin map, from the 1994 E36 ETM.
- [ ] M50: a source for the 88-pin header (new or harvested).
- [ ] N52: crank wheel pattern, coil type (dumb or smart), Valvetronic motor type (brushed or brushless).
- [ ] S65: crank and cam sensor types, number of throttle actuators and VANOS solenoids, stock connector.
- [x] Licences: rusEFI wideband MIT (reuse with credit); Proteus, uaEFI, Hellen: no licence, reference only.
- [x] Processor: STM32F767BIT6, LQFP208 (pin budget in `PIN_BUDGET.md`).
- [x] Expansion chips: PCA9685, ADS7128, MAX31855 (all with rusEFI drivers).
- [x] Live LCSC stock for every main chip: all available for 5 boards (`PARTS.md`, made by `parts_check.py`).
- [ ] Datasheet checks before the schematic: TLS115B0 vs D0 version, IFX9201SG vs TLE9201SG (rusEFI driver), VNLD5160 current limit vs injector peak, ISL9V3040 vs each engine's coil.
- [ ] AMPSEAL 35-pin footprint, or stay with the verified 23-pin.
- [x] Gearbox: ZF 6HP or 8HP. Target the 8HP first (CANTCU or flashed EGS); BMW EGS message set is research.
