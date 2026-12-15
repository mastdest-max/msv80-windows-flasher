# ECU rev A: what is checked, and what still needs checking

Status: **circuit (netlist) done and checked; no board layout yet.** Nothing here has been
built. Rebuild and re-check everything with:

    python3 pinmap.py        # processor pin map: chip data + rusEFI rules (writes PIN_BUDGET.md)
    python3 check.py         # netlist checks (must print 0 errors)
    python3 bom.py --verify  # BOM + connector pinout; every LCSC number against its live page
    python3 parts_check.py   # live stock/price of the main chips (writes PARTS.md)
    python3 symlib.py        # rewrites ecu.kicad_sym from custom_parts.py

## Checked by the scripts

| Check | Result | How |
|---|---|---|
| Processor pin map | 159 of 168 pins, 0 errors | `pinmap.py` against the STM32F767BI pin data and rusEFI's ADC, knock, PWM, input-capture and EXTI tables. Five deliberate mistakes were all caught |
| Netlist | 919 parts, 761 nets, 0 errors | `check.py`: every pin name exists in the part's symbol (KiCad or datasheet table), every footprint exists and every pad is used or deliberately open, no pad on two nets, no one-pin nets, processor pins match the pin map, power pins on the right rails. Four deliberate faults were all caught |
| Part numbers | 97 LCSC numbers, 0 problems | `bom.py --verify` reads each live LCSC page: part number, resistor/capacitor value and stock for 5 boards |
| Main-chip stock | all in stock for 5 boards | `parts_check.py` (`PARTS.md`) |

**Pinouts confirmed from datasheets (LCSC copies):** 74LVC1G00 (Nexperia: 1 B, 2 A, 3 GND,
4 Y, 5 VCC), NC7SB3157 (onsemi: 1 B1, 3 B0, 4 A, 6 S; S low = B0 = rusEFI's base channel),
REF3030 (same TI datasheet and DBZ package as the REF3033 whose KiCad symbol is used).

**What the live check caught (fixed):** C10237 was a 74LVC1G04 inverter, not the 74LVC1G00
NAND the safety circuit needs; C11885 and C1017 are not listed on lcsc.com; C22764 is 1.1k,
not 11k; C25086 is 1 Ω, not 10 Ω; two wideband-module parts were out of stock (substituted).
**Note for the PMU:** `hw/pmu-rev-f/design.py` uses C1017 for its ferrite bead; lcsc.com shows
"Page Not Found" for it today (JLCPCB still lists it). Worth a look before the next PMU order.

## Must be confirmed before ordering (not verifiable here)

| Item | Why |
|---|---|
| **MAX9924 pin numbers and mode straps** | analog.com refuses automated downloads from this environment. Pins come from the Proteus ECU's symbol (a built board) and the strapping copies Proteus's "mode A1". Check against the MAX9924 datasheet |
| **MPXHZ6400 pinout** | NXP's datasheet wasn't reachable; KiCad's MPXHZ6115A symbol (same family and package) is used. Check Vs/GND/Vout pins in the MPXH6400A datasheet |
| **IFX9201SG** | Same pinout as the TLE9201SG (datasheets compared); it is not automotive-qualified |
| **Crystal load capacitors** | 20 pF assumed for the 8 MHz crystal: check its load capacitance |
| **TPS3813 watchdog timing** | WDT capacitor (100 nF) sets the window; pick it from the datasheet so rusEFI's watchdog kick fits the window |
| **BTS7004 ground resistor (47 Ω) and IS resistor** | Values copied from general practice; check the datasheet |
| **Knock front end** | Gain 2, AC coupled, 16 kHz anti-alias: to simulate (ngspice) and tune on the engine |
| **Buck converter** | LMR14020 frequency resistor (100k) and inductor: check with TI's design equations |
| **Wideband module** | Circuit taken unchanged from rusEFI's module rev C (MIT), except R9 (10 Ω, now 0603) and C3 (33 nF, now X7R) |

## Design decisions to know

- **One switch for every power output:** all injector, ignition, VVT, low-side, high-side and
  H-bridge inputs go through 74AHCT541 buffers. The buffers are disabled (outputs pulled to
  "off", H-bridge DIS pulled to "disabled") while the processor is in reset, while the window
  watchdog trips, at power-up, and until the firmware sets PA9. The PCA9685 shares the same line.
- **Inverting digital inputs:** the 74LVC14 Schmitt triggers invert. Set rusEFI's trigger, cam
  and switch inputs to "inverted" in TunerStudio.
- **Ignition:** each channel has a solder jumper: plain coils (default, via the ISL9V3040 IGBT)
  or 5 V logic for coils with their own driver (S65, many aftermarket coils).
- **Analog inputs:** 0-5 V scaled to the 3.0 V ADC reference (10k/15k), with a clamp diode.
  Temperature-sensor pull-ups (2.7k to the 5 V reference) are fitted per input by hand.
- **Connectors:** 10 × AMPSEAL 23 (219 of 230 pins used, the rest grounded). Pinout in `CONNECTORS.md`.

## Next (Phase 2 layout and Phase 3 firmware)

1. ngspice: ignition IGBT turn-off, injector clamp, VR input, knock filter, buck start-up.
2. Placement and routing (`make_board.py`, Freerouting), DRC, JLCPCB files.
3. rusEFI board definition for this pin map; compile.
