# M50 PMU: start here

A power management unit and piggyback controller for an E36 rally/drift car running a 1994 OBD1 M50 with its
stock Motronic 3.1 DME. The stock DME keeps running the engine. The PMU replaces the fuse box and relays for
everything around it, and adds push-button start, launch control and flat shift (per-cylinder fuel cut), PWM
outputs, H-bridges for motors, wheel speed, a motion sensor, GPS, logging, two CAN buses and a phone dashboard.

**Build revision F** ([hw/pmu-rev-f](../hw/pmu-rev-f/)). Revisions A-E are earlier steps, kept for reference.

## More inputs (December 2026)

Rev F has 28 switchable outputs but only 15 inputs you can assign. Two ways to even that out, which also work
together:

| Option | Inputs you can assign | Outputs | What it costs |
|---|---|---|---|
| Rev F as it is | 15 | 28 | nothing |
| **Rev F + CAN input module** ([hw/input-module-rev-a](../hw/input-module-rev-a/)) | **31** | 28 | a second small board and sealed box near the switches; 4 wires back to the PMU |
| **Rev G** ([hw/pmu-rev-g](../hw/pmu-rev-g/)) | **30** | 28 | a 33 % bigger board (198 x 260.5 mm) and case, one more connector |
| Rev G + CAN input module | **46** | 28 | both of the above |

The firmware handles all of them (`firmware/pmu_rev_e`; set `HAS_INPUT_MUX = true` for rev G).

## How it fits together

```mermaid
flowchart LR
    BAT[Battery<br/>100 A fuse + master switch] -->|J1| FET[Reverse-battery FETs]
    FET --> SW[16 smart outputs<br/>2 x 40 A outputs<br/>2 H-bridges]
    SW -->|J2, J10, J12, J13, J14| LOADS[Fan, lights, horn, wipers,<br/>radio, defrost, spares]
    FET --> LOGIC[Logic supply + ESP32-S3]
    BAT -->|own fuses| RELAYS[DME main relay +<br/>fuel pump relay, stock]
    LOGIC -->|IGN output 1, latched| DME[Stock M50 DME]
    DME -->|injector drivers| J22[J22 injector intercept<br/>per-cylinder fuel cut]
    J22 --> INJ[6 injectors]
    INPUTS[Clutch, start, launch, kill,<br/>TPS, coolant, wheel speeds, tach] -->|J20| LOGIC
    SENS[Pressure / temp sensors] -->|J21| LOGIC
    LOGIC <-->|J21 CAN 1 + 2| DASH[Dash screen / logger /<br/>future ECU or ABS]
    LOGIC -.->|Wi-Fi| PHONE[Phone dashboard +<br/>config page]
    LOGIC -->|J21 speed out| CLUSTER[Stock gauge cluster]
```

## The board

| What | Where |
|---|---|
| Overview, how to order from JLCPCB | [hw/pmu-rev-f/README.md](../hw/pmu-rev-f/README.md) |
| Connectors, pin maps, what changed | [hw/pmu-rev-f/SPEC.md](../hw/pmu-rev-f/SPEC.md) |
| What was checked, and what to confirm before ordering | [hw/pmu-rev-f/REVIEW.md](../hw/pmu-rev-f/REVIEW.md) |
| Board images (top, bottom) | [render-top.png](../hw/pmu-rev-f/fab/render-top.png), [render-bottom-mirrored.png](../hw/pmu-rev-f/fab/render-bottom-mirrored.png) |
| Files to upload to JLCPCB | [hw/pmu-rev-f/fab/](../hw/pmu-rev-f/fab/) |
| KiCad board file (open with KiCad 7+) | `hw/pmu-rev-f/m50-pmu-rev-f-routed.kicad_pcb` |

## The case and where it mounts

| What | Where |
|---|---|
| Case design, SendCutSend order steps | [hw/enclosure/README.md](../hw/enclosure/README.md) |
| Mounting map (board, spreader, pads, studs, glands) | [hw/enclosure/mounting_map.png](../hw/enclosure/mounting_map.png) |
| AMPSEAL cutouts in the left wall (TE dimensions) | [hw/enclosure/left_wall_connectors.png](../hw/enclosure/left_wall_connectors.png) |
| **SendCutSend order package (rev F)**: upload files, order sheet, one zip | [hw/pmu-rev-f/sendcutsend/](../hw/pmu-rev-f/sendcutsend/) |

## Wiring it into the car

| What | Where |
|---|---|
| **Step-by-step install checklist** | [INSTALL_CHECKLIST.md](INSTALL_CHECKLIST.md) |
| Every connector pin, wire size and what it connects to | [HARNESS.md](HARNESS.md) |
| Output ratings, which load goes where, heat and cooling | [LOADS_AND_THERMAL.md](LOADS_AND_THERMAL.md) |
| Interactive wiring and CAN viewer (from the earlier relay-box plan; CAN tab is current) | [claude.ai/artifact/D5yjGBtyBD4eXQY5Hvj2NQ](https://claude.ai/artifact/D5yjGBtyBD4eXQY5Hvj2NQ) |

## Firmware

| What | Where |
|---|---|
| PMU firmware (rev E and F boards): features, bench test, calibration, config page | [firmware/pmu_rev_e/README.md](../firmware/pmu_rev_e/README.md) |
| Dash / config screen on CAN | [firmware/dash_display/README.md](../firmware/dash_display/README.md) |

## CAN bus

The PMU sends its live data on both CAN buses at 500 kbit/s. Every message is described in
[out/m50-can.dbc](../out/m50-can.dbc):
- status, inputs, output currents and states
- wheel speeds, vehicle speed and slip
- motion sensor, GPS, sensor inputs
- board health
- dash commands

To watch it live in **SavvyCAN** (free):
1. Connect a USB-CAN adapter (for example a CANable) to CAN1 H/L on J21.
2. In SavvyCAN, use **File → Load DBC** and pick `out/m50-can.dbc`.
3. **Connection → Add** your adapter at 500 kbit/s.

The raw frames then show as named values (for example `VehicleSpeed`, `HB1Current`, `TempColumn`). Use
**Graphing** to plot them and **Save Log** to record a session.

## Rebuilding after a change

Everything is generated from scripts.

| What | How |
|---|---|
| Board | In `hw/pmu-rev-f`, run `check.py`, `run_all.sh`, `verify_board.py`, then `export.py` (see its README) |
| CAN database and wiring data | `python3 data/build.py` |
| This folder's pin tables | `python3 docs/gen_harness.py` (re-run after any board change) |
