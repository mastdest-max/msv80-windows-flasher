# M50 CAN input module, rev A

**16 more inputs for the PMU, over CAN.** Use it with the rev F board as it is, or with rev G for even more inputs.
The 125 × 75 mm board goes in its own small sealed box near the switches, for example behind the dash or in the
centre console. Only four wires run back to the PMU: 12 V, ground, CAN H and CAN L.

Nothing here has been built or powered yet.

## What it does

- **16 universal inputs**, the same circuit as the PMU's IN1–IN7: 0–16 V, readable as a switch to ground, a switch
  to 12 V or an analog voltage.
- **A 4.7 kΩ pull-up to 5 V on each input.** The PMU switches each one on or off over CAN.
- **One sealed TE AMPSEAL 23 connector** carries everything: the 16 inputs, 12 V in, ground, CAN H/L and a 5 V
  supply for switches or sensors.
- **The module only measures.** It sends every input's voltage to the PMU 50 times a second, and the PMU decides
  what each one means from its own settings. You set the module's inputs up in the PMU's phone app, under
  **Setup → Inputs → CAN input module** (config inputs 31–46).
- **If the module goes quiet** (unplugged, a cut wire, no power), the PMU treats all its inputs as off within 0.3 s.

## Connector J20 (TE AMPSEAL 23, gold, 1-776087-1)

| Pins | Use |
|---|---|
| 1–16 | Inputs 1–16 |
| 17 | 12 V in: from a PMU output (DASH, or a spare AUX set to "with ignition"), 1 A fuse is on the board |
| 18, 22, 23 | Ground |
| 19, 20 | CAN H, CAN L: to the PMU's CAN1 (J21 pins 9, 10) |
| 21 | 5 V out for switches and sensors (0.5 A resettable fuse) |

Mating plug: TE 770680-1 plus AMPSEAL contacts, the same as the PMU's.

## Wiring a switch

| Switch | Wire | Setting in the PMU app |
|---|---|---|
| To ground (most buttons, handbrake, door, oil pressure) | One side to the input, the other to ground (pin 18, 22 or 23, or the body) | Type **Switch to ground**, 5 V pull-up **on** |
| To 12 V (brake light switch, reverse switch) | Switched 12 V to the input | Type **Switch to 12 V**, pull-up **off** |
| 0–5 V sensor | Sensor signal to the input, 5 V from pin 21, ground | Type **Analog**, pull-up **off**, set the two calibration points |

## CAN

- **Bus:** 500 kbit/s, on the same CAN1 bus as the PMU.
- **Termination:** the 120 Ω terminator is fitted by bridging solder jumper **JP1**. Bridge it only if the module sits
  at one end of the bus.
- **Messages** (in `out/m50-can.dbc`):
  - `InMod_Volts1–4` (0x384–0x387): the 16 input voltages, 50 Hz.
  - `InMod_Status` (0x380): a counter and the pull-ups that are on, 10 Hz.
  - `InMod_Config` (0x398): sent by the PMU, saying which pull-ups to switch on.
- **More than one module:** jumpers JP3/JP4 set a module number (0–3), which moves its CAN IDs. The PMU firmware
  currently reads module 0 only (no jumpers bridged), so leave both open.

## Status LEDs

- **Green:** 3.3 V present.
- **Blue blinking slowly (1 Hz):** the PMU's settings are arriving.
- **Blue blinking fast:** nothing from the PMU. Check the CAN wiring and that the PMU firmware is current.

## Ordering from JLCPCB

Upload `fab/m50-inmod-rev-a-gerbers.zip`, `fab/bom_jlc.csv` and `fab/cpl_jlc.csv`. Choose 4 layers, 1.6 mm, and
1 oz copper (nothing on this board carries much current). Assembly goes on the top side.

- **Solder J20 yourself:** the AMPSEAL header (TE **1-776087-1**, gold) isn't in the assembly list.
- **Parts with no LCSC number:** the same ones as on the PMU. Pick in-stock equivalents the same way as before; the
  footprints fit the usual 0603 / SOT-23 / SMA parts.
- **ESP32 module:** use ESP32-S3-WROOM-1U-**N8** (C2980297). It needs no antenna, because the firmware never turns
  Wi-Fi on.

## Case (SendCutSend)

`sendcutsend/` has the same kind of sealed welded box as the PMU, sized for this board: 153 × 108 × 48 mm inside,
with one AMPSEAL cutout and a vent. `sendcutsend/ORDER.md` lists the exact options. The case checks (bend
distances, PEM hardware rules, connector cutout, assembly slide) all pass.

## Firmware

`firmware/input_module/input_module.ino` (Arduino-ESP32 3.x, board "ESP32S3 Dev Module", USB CDC on boot).
Program it over the USB-C port with the lid off. It compiles; it hasn't run on hardware yet.

## Checks done

- **Netlist:** 0 errors (136 parts).
- **Design rule check:** 0 errors, 0 unconnected pads.
- **Board against the design:** all 469 pads match.
- **Fab limits:** minimum track 0.25 mm, minimum via 0.6/0.3 mm.
- **Gerbers:** re-read with an independent tool (`fab/render-top.png`).
- **Simulated system:** the PMU firmware's handling of the module's inputs (on, off, unplugged) is covered by the
  parity test and by the phone-app preview.
