# Install checklist: M50 PMU rev F into the E36

Work through this in order. Each box is one physical job. Pin numbers are in [HARNESS.md](HARNESS.md), load
choices and heat limits in [LOADS_AND_THERMAL.md](LOADS_AND_THERMAL.md), the case in
[../hw/enclosure/README.md](../hw/enclosure/README.md).

**Golden rule:** the stock DME keeps running the engine. The DME main relay and fuel pump relay stay stock, so
the engine never depends on the PMU's firmware.

## 1. Parts to buy

- [ ] **Board:** order rev F from JLCPCB with `hw/pmu-rev-f/fab/` (Gerbers, `bom_jlc.csv`, `cpl_jlc.csv`), as described in [../hw/pmu-rev-f/README.md](../hw/pmu-rev-f/README.md)
- [ ] **Through-hole parts you solder yourself:**
  - 3 × TE AMPSEAL header **1-776087-1** (gold)
  - 2 × Phoenix **MKDS 3/8-5,08**, 1 × **MKDS 3/4-5,08**
  - 1 × 0.22-1 F 5.5 V radial supercapacitor (C790)
  - M5 studs or bolts + nuts for J1, J6, J12, J13
- [ ] **AMPSEAL plug side:**
  - 3 × plug housing **770680-1**
  - AMPSEAL socket contacts for 20-16 AWG: loose-piece **770854** series for hand crimping. Pick the **gold-plated** version to match the gold headers; check the exact suffix in TE's AMPSEAL catalog
  - Seal plugs **770678-1** for unused cavities
- [ ] **Crimp tool:** TE **58529-1** hand tool with die **58529-2** (or the TE tool listed for your contact part number)
- [ ] **Wire:** TXL or GXL automotive wire in 20, 18, 16, 14 and 12 AWG; 8 AWG for the 40 A outputs; 6 or 4 AWG battery cable for J1 and J6 (see HARNESS.md)
- [ ] **Cables:**
  - Shielded twisted-pair cable for the four wheel speed sensors
  - Twisted pair for CAN
  - Ring terminals for the M5 studs
- [ ] **Battery side:**
  - 100 A MIDI/ANL fuse and holder
  - FIA-type master switch (battery isolator with alternator kill contacts)
  - Small 2-way fuse holder for the DME main relay and fuel pump relay feeds
- [ ] **Driver controls:**
  - Momentary START button
  - Launch arm switch
  - Fan override switch
  - Kill switch (dash-mounted, in the driver's reach)
- [ ] **Antennas:** 2.4 GHz antenna with u.FL-to-SMA bulkhead pigtail (Wi-Fi); active GPS antenna with u.FL-to-SMA pigtail
- [ ] **Case** (full list and order steps in [../hw/enclosure/README.md](../hw/enclosure/README.md)):
  - Welded tub, lid and heat-spreader plate from SendCutSend: upload the files in `hw/pmu-rev-f/sendcutsend/` (its `ORDER.md` lists the material and services for each)
  - 12 × EJOT DELTA PT 25×10 screws for the AMPSEAL headers
  - Insulating silicone gap pad (3-6 W/m·K, 1 mm) and thermal paste
  - IP68 cable glands: 7 × M20×1.5 (5 with 4-hole seal inserts), 2 × M16×1.5
  - M12×1.5 membrane vent, 2 × IP67 u.FL antenna bulkhead pigtails
  - 1/8" closed-cell silicone sponge for the lid gasket, neutral-cure RTV
- [ ] **Bench test kit:** current-limited 12 V bench supply, test lamps (one per output), multimeter, clamp meter
- [ ] **Coolant sensor:** a separate coolant temperature sensor for the PMU (don't share the DME's)

## 2. Bench build and bench test (before anything touches the car)

- [ ] Solder the through-hole parts. Check the AMPSEAL headers sit flat and square to the board edge
- [ ] Inspect for solder bridges, especially the fine-pitch chips and the injector MOSFETs
- [ ] Flash the firmware (`firmware/pmu_rev_e`, see its README). Change the Wi-Fi password first
- [ ] Work through the **bench test in [../firmware/pmu_rev_e/README.md](../firmware/pmu_rev_e/README.md)**:
  - Kill input
  - Start/stop and the 5 s crank limit
  - Reset test (outputs 1 and 2 stay on)
  - Fuel cut with test lamps
  - Current readings
  - Pull-ups, H-bridges, sleep, sensors, motion sensor, GPS and CAN
- [ ] Run every output at its real load (or an equivalent lamp or resistor load) for 30 minutes, **in the closed case on its thermal pad**. Board temperatures should settle under about 70 °C
- [ ] Apply conformal coating once everything works (keep it off the connectors and the thermal pad area)

## 3. Case and mounting

- [ ] Leak-test the bare tub (30 mm of water for 30 minutes) and seal the 8 floor stud heads with RTV
- [ ] Fit the insulating gap pad to the spreader plate under the hatched areas on `hw/enclosure/mounting_map.png`, then screw the board to the spreader through all 13 M3 holes, evenly from the middle outwards
- [ ] Lower the board and spreader into the tub about 20 mm right of their final place, then slide them left so the three AMPSEAL shrouds pass through the left wall. Fit the 12 header screws (0.6-0.8 N·m, cross pattern) and the 4 spreader nuts
- [ ] Fit the cable glands, the antenna bulkheads and the vent, then the lid with its gasket (steps in `hw/enclosure/README.md`)
- [ ] Hose-test the closed box with the plugs mated, then check it's dry inside
- [ ] Choose the mounting spot in the glove box area. It must be **hard-mounted to metal** (a bracket tied to the dash bar or bulkhead): rubber mounts blur the motion sensor
- [ ] Mount the case flat on its four M5 studs. Note which way the board's "IMU X+ ->" arrow points; you'll set it in the config later
- [ ] Mount the GPS antenna where it sees the sky (top of the dash under the windscreen) and the Wi-Fi antenna outside the metal case

## 4. Power cabling

- [ ] **Main fuse:** fit the 100 A MIDI/ANL fuse within 30 cm of the battery. The E36 battery is in the trunk, so the PMU feed is a long run
- [ ] **Master switch:** fit it within the driver's reach, between the fuse and everything else (rally rules usually say where)
- [ ] **J1 feed:** run 4 AWG (25 mm²) fine-stranded tinned copper battery cable from the switched side to **J1 BATTERY IN**, along the factory battery cable route (under the rear seat, right-hand sill). The cable must be rated above its fuse: if you use 6 AWG, fit a 60 A main fuse, not 100 A
- [ ] **J6 ground:** run the same size from **J6 GND** to a clean chassis ground point near the case
- [ ] **Separate circuits:** keep the starter and alternator cables on their own circuit. They don't go through the PMU
- [ ] **Engine-critical relays:** fit the 2-way fuse holder from the battery feed to the **DME main relay** and **fuel pump relay** contact feeds (stock fuse values). These stay switched by the DME
- [ ] Before connecting J1: with the master switch off, check there's no short from J1 to ground

## 5. Harness (build one connector at a time, see HARNESS.md)

- [ ] **J20 Inputs:**
  - Clutch switch (IN1), launch arm (IN2), START button (IN3), TPS tap (IN4), PMU coolant sensor (IN5), fan override (IN6), spare (IN7)
  - Tach (DME TD)
  - Kill switch
  - Four wheel speed sensors (shielded twisted pair, shield grounded at the PMU end only)
- [ ] **J21 Sensors / CAN:**
  - Sensors 1-8 (oil/fuel/brake pressure, oil temperature, steering angle, as you add them) with 5 V and ground
  - CAN1 and CAN2 as twisted pairs
  - Speedometer output to the cluster
  - Shift light
- [ ] **J22 Injectors / low-side:** the injector intercept (below) and low-side outputs 1-8
- [ ] Crimp each contact with the TE tool; tug-test every crimp. Plug all unused cavities with 770678-1 seal plugs
- [ ] **J2 and J10 outputs:** one wire per pin, sized as in HARNESS.md. Through sealed cable glands
- [ ] **J12 / J13 studs:** 8 AWG ring terminals (fan stage 2 on J12, spare on J13)
- [ ] **J14 H-bridge:** wiper motor on 1A/1B. Park switch wire to a spare input
- [ ] Label both ends of every wire

## 6. DME integration (stock DME keeps running the engine)

- [ ] Look up the DME pin numbers and wire colours for **your** car in the **1994 E36 Electrical Troubleshooting Manual** (ETM). Don't guess: OBD1 M50 DME pin-outs vary by build date
- [ ] **T15:** the DME's switched 12 V comes from **output 1 (IGN)**
- [ ] **Tach:** splice from the DME's TD (tach) output to J20 TACH. Keep the existing wire to the cluster
- [ ] **Injector intercept:** for each injector, cut the signal wire between the DME and the injector:
  - DME side to `INJk_D`, injector side to `INJk_I` on J22
  - The injectors' common +12 V comes from **output 2 (INJ)**
- [ ] **Get-home plug:** make a jumper plug for J22 that joins each `INJk_D` to `INJk_I`, plus a fused 12 V injector feed
- [ ] **TPS tap:** splice the DME's TPS signal to IN4. Measure the TPS voltage at the DME with and without the PMU connected; it shouldn't change
- [ ] Leave the DME main relay and fuel pump relay wiring stock (fed from the 2-way fuse holder)

## 7. Gauge cluster

- [ ] **Constant 12 V (memory):** straight from the battery through a small fuse (the PMU sleeps when parked)
- [ ] **Switched 12 V (T15):** from output 1 (IGN) or output 8 (DASH)
- [ ] **Tach:** stays on the DME's TD wire
- [ ] **Speedometer:** from J21 SPEED_OUT
- [ ] **Coolant and fuel gauges:** their stock senders
- [ ] **Charge lamp:** stays wired to the alternator exciter (D+), so the alternator charges

## 8. Wheel speed sensors (E36 M3 hubs)

- [ ] Use the E36 M3 front ABS sensors on the 48-tooth rings, and fit rear sensors if your rear hubs have rings
- [ ] Set the sensor air gap to the factory spec; check every tooth passes cleanly by turning each wheel
- [ ] Shielded twisted pair back to J20; route away from ignition leads

## 9. Controls and sensors

- [ ] **Clutch switch:** wire it **in series with the starter relay coil** as well as to IN1. That's the hardware anti-crank interlock
- [ ] **Dash buttons:** START button, launch arm and fan override, all switching to ground
- [ ] **Kill switch:** closes to ground = kill. Test it: ignition and injectors must drop instantly
- [ ] **Coolant sensor:** fit the PMU's own coolant sensor in a spare coolant port (or a coolant hose adaptor)
- [ ] **CAN termination:** if the PMU is at one end of a CAN bus, bridge its solder jumper (**JP1** for CAN1, **JP2** for CAN2) to switch in the on-board 120 Ω. Fit 120 Ω at the far end (the dash/display) too

## 10. First power-up in the car (engine not started)

- [ ] **Safe state:**
  - Master switch off, every load connector unplugged except the DME, cluster and injectors
  - Kill switch on (killed)
  - Ideally, put a current-limited supply or a 10 A fuse in the J1 feed for this first test
- [ ] Master switch on. The board's LED should blink slowly; the phone dashboard (Wi-Fi `M50-PMU`, 192.168.4.1) should show battery voltage
- [ ] Kill off, press START once (no clutch): ignition on, cluster lights up, DME powered. Check nothing gets hot
- [ ] Plug the loads in one at a time; switch each from the dashboard and check its current reading
- [ ] **Sleep:** switch the ignition off and wait out the sleep timeout; the board should switch itself off (shorten the timeout for this test)

## 11. Calibration (config page, or `config.h`)

- [ ] **Motion sensor:** mounting orientation (`IMU_AXIS`): flat on the floor, Z should read +1 g
- [ ] **Tach:** pulses per revolution. Compare against the cluster tach at idle and 3,000 rpm
- [ ] **Speed:** tyre circumference (roll the car one wheel turn and measure), and the speedometer scaling against GPS speed
- [ ] **TPS:** closed and wide-open voltages
- [ ] **Coolant sensor:** curve against a thermometer at cold, warm and hot
- [ ] **Current sense:** the current-sense ratios for the BTS7002 / BTN8982 / BTS50010 outputs (placeholders in the firmware); check each against the clamp meter
- [ ] **Driving settings:** launch rpm, shift-light rpm, fan on/off temperatures, sleep timeout

## 12. First engine start

- [ ] Clutch in, hold START: it should crank only with the clutch in and stop when the engine catches or after 5 s
- [ ] Check the injector intercept: the engine idles smoothly on all six cylinders. If one is dead, recheck that injector's `_D` / `_I` pair
- [ ] Let it warm up: the fan runs at its on-temperature; check the stage-1 / stage-2 fan currents
- [ ] Hold START for 1 s with the engine running: the engine switches off

## 13. Road test and logging

- [ ] Drive gently first. Check the speedometer against GPS on the dashboard
- [ ] Insert a microSD card and confirm a log file appears and fills (20 lines per second)
- [ ] Test launch control stationary first (clutch in, launch armed): rpm should hold at the set value
- [ ] Test flat shift on a quiet road: full throttle, clutch in, rpm holds until the clutch comes up
- [ ] After 30 minutes of driving, check board temperatures, all output currents and every crimp for heat
- [ ] Check fuel trims and idle after a few drives (the injector clamp changes their turn-off slightly). Check for DME fault codes after launches
