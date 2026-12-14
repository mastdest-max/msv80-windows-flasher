# Loads, ratings and heat: M50 PMU rev F

What each output can carry, which E36/M50 load goes where, how much heat that makes, and how the heat gets
out of the case. Pin-by-pin wiring is in [HARNESS.md](HARNESS.md).

## Ratings: what limits each output

An output is only as strong as its weakest link: the switch chip, the terminal pin, the board copper and the wire.

| Part | Rating | Notes |
|---|---|---|
| Infineon BTS7004-1EPP (outputs 1, 2, 4, 8, 9, 10, 13-16) | 15 A nominal | Built-in short-circuit and over-temperature shutdown |
| Infineon BTS7002-1EPP (outputs 3, 5, 6, 7, 11, 12) | 21 A nominal | Same family; confirm the datasheet before ordering |
| Infineon BTS50010-1TAD (outputs 17, 18 on M5 studs) | 40 A (firmware limit) | 1 mΩ; on the battery copper beside the FETs |
| Infineon BTN8982TA H-bridges | About 10 A continuous per bridge **on this board** | The chip can do much more; the limit is the 8 supply and 8 ground vias per half-bridge |
| Low-side outputs 1-8 (TBD62083A) | 0.35 A each | Resettable fuse on every output |
| Phoenix MKDS 3 terminals (J2, J10, J14) | 24 A per pin | Takes wire up to about 4 mm² (12 AWG) |
| TE AMPSEAL contacts, gold (J20-J22) | 17 A per pin | Signal-level use only here |
| Output copper on the board | 21 A channel ≥ 7 mm of 2 oz copper (top + bottom) | See `hw/pmu-rev-f/verify.txt` for the measured widths of every output |
| Battery FETs (6 × BSC028N06LS3) | Sized for about 100 A | Reverse-battery protection on the J1 feed |

The firmware's software limits (`CH_LIMIT_A` in `firmware/pmu_rev_e/config.h`) trip each output at or below its
hardware rating, and the chips protect themselves on top of that.

**Whole board: keep everything that's on at the same time under about 60 A** until you've heat-tested the
board in its case. The battery FETs and copper are sized for about 100 A, but the heat path is what limits a
sealed box.

## Recommended assignment for the E36 / M50

| Output | Rating | Load | Typical current | Notes |
|---|---|---|---|---|
| 1 IGN | 15 A | DME T15, ignition coil feed, cluster T15 | about 4-8 A (coils average, rises with rpm) | Hardware latch: stays on through an ESP32 reset |
| 2 INJ | 15 A (12 A limit) | Injector +12 V feed (6 injectors) | about 0.9 A per open injector (about 14.5 Ω each), under 5 A total | Hardware latch |
| 3 FAN | 21 A | Auxiliary fan, **stage 1** | about 11 A | BMW spec: 11 A stage 1 |
| 17 HC1 | 40 A | Auxiliary fan, **stage 2** | about 30 A | BMW spec: 30 A stage 2. Too much for a 21 A output, so it goes on a 40 A stud. Drive stage 1 or stage 2, not both |
| 4 START | 15 A (5 A limit) | Starter relay coil via the clutch switch | under 0.5 A | The starter current itself never goes through the PMU |
| 5 LIGHTS | 21 A | Low beams + parking lights | about 9-10 A (2 × 55 W) | |
| 6 AUX1 | 21 A | High beams | about 9 A (2 × 55 W) | |
| 12 AUX4 | 21 A | Rally light bar / pod | up to about 20 A | Check the lamp's rating |
| 13 AUX5 | 15 A | Horn | about 5-8 A | |
| 14 AUX6 | 15 A | Fog lights | about 9 A (2 × 55 W) | |
| 11 AUX3 | 21 A | Rear window defroster | measure yours; E36 fuse is 20-30 A depending on year | Move to HC2 if it draws more than about 18 A |
| 8 DASH | 15 A (10 A limit) | Dash switches' lighting, phone/tablet charger | 1-5 A | |
| 9 RADIO | 15 A (10 A limit) | Head unit accessory feed | 1-5 A | Head unit memory comes straight from the battery |
| 10 AMP REM | 15 A (2 A limit) | Amplifier turn-on wire | under 0.5 A | Amplifier power comes straight from the battery |
| 7 AUX2, 15 AUX7, 16 AUX8, 18 HC2 | 21 / 15 / 15 / 40 A | Spares | | |
| H-bridge 1 | ~10 A | Wiper motor, with park | about 4-6 A running, higher at stall | Park switch to a spare input |
| H-bridge 2 | ~10 A | Spare actuator | | |
| Low-side 1-8 | 0.35 A | Relay coils, warning lamps, washer-pump relay | | Feed the load's +12 V from a PMU output |
| **Not on the PMU** | | **Fuel pump** and **DME main relay** | pump about 6-10 A (measure) | Stock DME-switched relays with their own fused battery feed. The engine never depends on PMU firmware |

Typical currents are estimates unless marked as BMW spec. Measure each load with a clamp meter before you set its
limit.

## Heat in the switches

Heat in a switch is I² × R_on. On-resistance rises as the chip warms, roughly 1.5-2 × at full temperature, so the
"hot" column uses 1.7 ×. **These R_on values are typical datasheet figures; confirm them against the current
datasheets.**

| Switch | R_on (typical, 25 °C) | Typical load | Heat (cool / hot) | At full rating | Heat (cool / hot) |
|---|---|---|---|---|---|
| BTS7004 | about 4.4 mΩ | 8 A | 0.28 / 0.48 W | 15 A | 0.99 / 1.7 W |
| BTS7002 | about 2.6 mΩ | 11 A (fan stage 1) | 0.31 / 0.53 W | 21 A | 1.15 / 1.95 W |
| BTS50010 | about 1.0 mΩ | 30 A (fan stage 2) | 0.90 / 1.5 W | 40 A | 1.6 / 2.7 W |
| 6 × BSC028N06LS3 in parallel | 2.8 mΩ each, about 0.47 mΩ together | 40 A total | 0.75 / 1.3 W | 100 A | 4.7 / 8.0 W |
| BTN8982 bridge | see datasheet (high + low side in series) | 5 A wiper | well under 1 W | 10 A | about 1-2 W |
| LM2596 logic supply | | | about 1-2 W | | |

**Realistic rally use** (fan, lights, light bar, wipers, radio, coils, injectors, about 40-50 A in total): roughly
**8-15 W** for the whole board. **Worst case** with every output at its rating is about 25-30 W, but that also
breaks the 60 A board guideline.

## Heat path out of the case

```
switch chip -> thermal vias -> bottom copper -> insulating gap pad -> 6.35 mm aluminium spreader -> paste -> 2 mm sealed tub floor -> bracket / cabin air
```

- **Gap pad:** silicone, electrically insulating, 3-6 W/m·K, about 1 mm thick, under the areas marked
  "THERMAL PAD AREA" on the bottom of the board. A 1 W switch through a 1 cm² patch of 3 W/m·K pad, 1 mm thick,
  rises about 3 °C across the pad. The bottom copper under the switches is at battery voltage: **never bare
  metal to the case**.
- **Spreader and tub:** a 6.35 mm 6061 plate (about 200 × 224 mm) spreads the heat into the floor of the
  sealed aluminium tub. The whole box sheds roughly 1.2-1.5 W per °C in still cabin air (its outside is about
  0.2 m²), so 15 W raises it about 10-13 °C above the cabin. This is an estimate: measure it.
- **Bolted to the car:** bolting the box flat to a metal bracket tied into the dash bar or bulkhead
  roughly doubles that, and is the best upgrade.
- **Glove box:** in a hot parked car the cabin can reach 60-70 °C, but the PMU sleeps when parked, so it
  isn't making heat then. While driving, the cabin is usually far cooler.

## When to add more cooling

1. **Test first:** run your real loads for 30 minutes with the board closed in its case. Watch both board
   temperatures on the phone dashboard (`Board temp`).
2. **Under about 70 °C and levelling off:** nothing more is needed.
3. **Climbing past 70 °C:** bolt the box flat to a metal bracket on its four M5 studs if you haven't.
4. **Still climbing:** add a finned heatsink between the box floor and the bracket (thermal paste both sides). A small 40 mm 12 V fan blowing across
   those fins can run from a spare output.
5. **The firmware protects the board anyway:** warning at 85 °C, and above 100 °C the non-essential outputs
   (AUX, radio/amp, HC2, low-side, H-bridges) switch off until it cools by 10 °C. Ignition, injectors, fan,
   starter, lights and dash stay on.

## Sources

- [BMW technical data: E36 additional fan (electric), M42/M44: 11 A stage 1, 30 A stage 2](https://workshop-manuals.com/bmw/3_series_e36/318i_m42_sal/3_technical_data/17__cooling_system_(m42)/0__coolant_checking_cooling_system/1_td__additional_fan_(electric)_e36_m42_m44/)
- [BMW technical data: E36 additional fan (electric), S50: same 11 / 30 A](https://workshop-manuals.com/bmw/3_series_e36/m3_s50_coupe/3_technical_data/17__cooling_system_(s50)/0__coolant_checking_cooling_system/1_td__additional_fan_(electric)_e36_s50/)
- [ECS Tuning: E36 325i M50 injectors (vendor listing, about 14.5 Ω)](https://www.ecstuning.com/BMW-E36-325i-M50_2.5L/Engine/Fuel/Injectors/)
- [E36 fuse box diagram: rear defogger relay fuse 20/30 A depending on year](https://www.autogenius.info/bmw-3-series-e36-and-e35-5-1990-2000-fuse-box-diagram/amp/)
- [Phoenix Contact MKDS 3/8-5,08: 24 A](https://no.rs-online.com/web/p/pluggable-terminal-blocks/6487908)
- [TE AMPSEAL catalog: 17 A gold, 8 A tin](https://TE.com/content/dam/te-com/documents/industrial-and-commercial-transportation/global/ict-ampseal-cat-a4-en.pdf)
