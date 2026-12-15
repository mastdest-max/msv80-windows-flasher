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
| Hardware | We design the board (KiCad 7, a `design.py` generator like the PMU) and reuse rusEFI's open circuits (Proteus, uaEFI/Hellen, rusEFI wideband) instead of inventing them. **Licence of each reused circuit to be confirmed in Phase 2** |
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
| Knock | 2 knock sensors **(confirm)** | **2 knock sensors** (cyl 1-3, 4-6) | **None:** ion current in the coils. Standalone builds bolt on knock sensors (brackets sold for S65/S85) |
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

## 3. Board rev A: proposed hardware

Sized for the biggest case (S65 V8 at 9,000 rpm) so one board covers all three engines.

| Block | Count | Notes |
|---|---|---|
| Processor | 1 | STM32 family rusEFI supports (H7 or F7 as on Proteus); final pick in Phase 2 by JLCPCB stock |
| Injector outputs | **12** | Low-side, high-impedance injectors, about 3 A each, with turn-off clamps. 8 for the V8, the rest spare or staged |
| Ignition outputs | **8** | Each with a coil-driver IGBT for "dumb" coils (M50) **and** a solder jumper for 5 V logic drive (S65 coils, aftermarket smart coils). Hardware dwell limit so a stuck output can't cook a coil |
| Crank input | 1 | Selectable: VR (adaptive, M50) or Hall (N52, S65) |
| Cam inputs | **4** | Hall, 5 V and 12 V sensors |
| VVT / PWM outputs | **4** | Low-side, high-current PWM for VANOS solenoids |
| H-bridges | **3** | Electronic throttle × 2 (S65 worst case) + 1 spare (DC Valvetronic motor if it turns out to be brushed, or a third actuator) |
| General low-side | **12** | Fuel pump relay, fan (PWM), DISA × 2, idle valve × 2, map thermostat, purge, secondary air, A/C, check-engine lamp, spare. Some double as tach out |
| Knock inputs | **4** | Two per bank on the V8; two used on the sixes |
| Wideband O2 | **2** | On-board LSU 4.9 controllers (rusEFI's open wideband design) |
| Narrowband O2 | 2 | Analog inputs (post-cat or M50 narrowband) |
| Analog inputs | about 16 | Throttle and pedal (dual each), coolant, intake air, oil, fuel pressure, MAF voltage, spares; switchable pull-ups for temperature sensors |
| Frequency inputs | 2 | MAF with frequency output, flex fuel, vehicle speed |
| Pressure | 1 on board + 1 external | On-board MAP (turbo-ready range) and barometric sensor |
| CAN | **2** | CAN 1: PMU bus (500 kbit/s). CAN 2: engine-side devices (EKP fuel pump module, gearbox, aftermarket keypad) |
| BSD / LIN | **1** | Transceiver spot for the N52 water pump and alternator (see the BSD note above) |
| USB, SD | 1 each | TunerStudio and on-board logs |
| Watchdog | 1 | Independent hardware watchdog: if the processor stops, injectors, coils and the fuel pump relay switch off |
| Power | | 12 V from the PMU's IGN/INJ outputs, reverse-battery and surge protection like the PMU |
| Connectors | | Sealed TE AMPSEAL 23-pin headers (the footprint already verified on the PMU), about 5. Final count in Phase 2 |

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
| 2. Core board | `design.py`, schematic, routed board, JLCPCB files | KiCad DRC, ngspice (coil driver, injector clamp, VR/Hall input, wideband heater, watchdog) |
| 3. Firmware | rusEFI board definition, M50 base tune, Lua for the PMU link, `network.py`/DBC, PMU "ECU fitted" mode | rusEFI and PMU firmware compile here; rusEFI simulator; PMU test suite |
| 4. M50 adapter + bench | Adapter board, bench test procedure, install checklist | Bench with a simulated crank signal and test lamps. **Only the real engine confirms the tune** |
| 5. N52 / S65 adapters | Per-engine pin maps, Valvetronic delete, BSD research | After the swap plan is fixed |

## 7. Open items before Phase 2

- [ ] M50: crank sensor type, injector resistance, coil drive and the 88-pin pin map, from the 1994 E36 ETM.
- [ ] M50: a source for the 88-pin header (new or harvested).
- [ ] N52: crank wheel pattern, coil type (dumb or smart), Valvetronic motor type (brushed or brushless).
- [ ] S65: crank and cam sensor types, number of throttle actuators and VANOS solenoids, stock connector.
- [ ] Licences of the rusEFI circuits we reuse (Proteus, Hellen, wideband).
- [ ] Choice of STM32 part by JLCPCB stock and rusEFI support.
