"""Single source of truth for the M50 smart power box build.

Every component, wire, fuse, relay and CAN message lives here. Run
`python3 build.py` to regenerate the wire list CSV, the CAN DBC file,
the WireViz harness files and the viewer app's data.

Pin numbers on the BMW side (DME, cluster) are NOT given here: take them
from the 1994 E36 ETM for your build date. Everything marked "check ETM"
must be verified before wiring.
"""

# ---------------------------------------------------------------- components
# id: (label, group, column, row, height_units, description)
# column 0-5 and row are layout positions for the viewer diagram.
COMPONENTS = {
    # power
    "battery":   ("Battery", "power", 0, 0, 1, "12 V battery. Trunk mount on an E36, so the main cable runs the length of the car."),
    "kill":      ("Master kill switch", "power", 0, 1, 1, "6-pole FIA-style switch. Main contacts cut the battery cable; the aux contacts break the ignition hold chain so the engine stops even with the alternator charging."),
    "alt":       ("Alternator", "power", 0, 2, 1, "Stock M50 alternator. Charge output to the starter post; exciter (D+) from the cluster's charge lamp."),
    "starter":   ("Starter motor", "power", 0, 3, 1, "B+ stud is the main power post for the whole car. Terminal 50 is the solenoid trigger."),
    "midi":      ("100 A MIDI fuse", "power", 0, 4, 1, "Main fuse feeding both relay boxes. Mount close to the starter post."),
    "chassisgnd":("Chassis ground", "ground", 0, 6, 1, "Main chassis ground point. Use one star point for the ESP32, Teensy and sensor grounds."),
    "enginegnd": ("Engine ground", "ground", 0, 7, 1, "Engine block / head ground points from the stock harness, strapped to the chassis."),
    # boxes
    "boxA":      ("Box A: DME logic", "box", 1, 0, 3, "Pre-wired 6-relay / 6-fuse box. K1 DME main relay, K2 fuel pump relay. F4 DME memory, F5 cluster memory. K3-K6 and F3, F6 spare. Slot layout varies by box: map these names to your box's labels."),
    "fbA":       ("Fuse block A: DME bus", "box", 1, 3, 2, "6-way blade fuse block with a common feed from K1 (DME main relay output)."),
    "boxB":      ("Box B: smart", "box", 1, 5, 3, "Pre-wired 6-relay / 6-fuse box. K4 ignition (terminal 15), K5 starter, K6 fan, K7 aux. F11 controller power, F12 ignition hold chain."),
    "fbB":       ("Fuse block B: ignition bus", "box", 1, 8, 2, "6-way blade fuse block with a common feed from K4 (ignition relay output)."),
    # controllers
    "panel":     ("Button panel", "control", 2, 0, 1, "Four 19 mm illuminated momentary buttons: IGN, START, FAN, AUX. Each button switches its ESP32 input to ground."),
    "toggle":    ("Covered kill toggle", "control", 2, 1, 1, "Driver's engine kill. In series with the ignition hold chain."),
    "latch":     ("Latching relay (ignition hold)", "control", 2, 2, 1, "Omron/Aratas G5RL-K1A-E DC12 dual-coil latching relay. Holds the ignition relay on through an ESP32 reset. Mounted on the controller board."),
    "esp32":     ("ESP32-S3 power box", "control", 2, 3, 3, "Node 1. Runs ignition, start, fan and aux, reads tach, coolant, clutch and battery voltage, drives the cluster speedometer, and talks CAN. Protected supply: 1N5822 diode, 1.5KE24A TVS, 12 V to 5 V buck."),
    "uln":       ("ULN2803A relay driver", "control", 2, 6, 1, "8-channel low-side driver with built-in flyback diodes. ESP32 GPIO in, relay coil ground out. COM pin to the 12 V coil supply."),
    "buck2":     ("Teensy 5 V buck", "control", 2, 7, 1, "Second 12 V to 5 V buck converter, fed from the ignition bus. Powers the Teensy and both VR conditioners."),
    "teensy":    ("Teensy 4.1 chassis node", "control", 2, 8, 2, "Node 2. Reads four wheel speeds, works out vehicle speed and slip, logs to its SD card, and bridges three CAN buses."),
    "viewer":    ("CAN viewer", "control", 2, 10, 1, "Spare ESP32-S3 + SN65HVD230 running the community wifican firmware, or a CANable 2.0. Plugs into the bus 1 diagnostic tap; view in SavvyCAN with m50-can.dbc."),
    # sensors and inputs
    "vr1":       ("VR conditioner 1 (front)", "sensor", 3, 0, 1, "Dual-channel MAX9926 board. IN1 front-left, IN2 front-right. Open-drain outputs need a 4.7 kΩ pull-up to 3.3 V."),
    "vr2":       ("VR conditioner 2 (rear)", "sensor", 3, 1, 1, "Second MAX9926 board for the rear sensors. Phase 2."),
    "clt":       ("Coolant temp sensor", "sensor", 3, 2, 1, "AEM 30-2012 in a 38 mm hose adapter. Separate from the DME's own sensor."),
    "clutch":    ("Clutch switch", "sensor", 3, 3, 1, "Closed with the pedal down. In series with the starter relay coil, so the engine can only crank with the clutch in, whatever the firmware does."),
    "tempsw":    ("Backup fan temp switch", "sensor", 3, 4, 1, "Radiator temp switch. Grounds the fan relay coil when hot, so the fan runs even if the ESP32 is dead."),
    "dash":      ("Dash / logger node (future)", "future", 3, 7, 1, "Node 3, phase 2: screen and phone link. End of CAN bus 1 (120 Ω termination here)."),
    "ecu":       ("Standalone ECU (future)", "future", 3, 8, 1, "Phase 3: rusEFI, Speeduino or ECUMaster on CAN bus 2."),
    "abs":       ("ABS unit (future)", "future", 3, 9, 1, "Phase 4: OEM ABS unit run standalone, on CAN bus 3."),
    # engine (stock harness)
    "dme":       ("DME (Motronic 3.1)", "engine", 4, 0, 3, "Stock 1994 325i DME. Controls K1 and K2, fires the coils and injectors, outputs the tach signal. Pin numbers: check ETM."),
    "engsens":   ("Engine sensors (stock)", "engine", 4, 3, 1, "Crank, cam, MAF, knock, intake and coolant temp, throttle switch. Stock M50 harness to the DME."),
    "inj":       ("Injectors (6)", "engine", 4, 4, 1, "Common 12 V feed; the DME switches each one to ground."),
    "coils":     ("Ignition coils (6)", "engine", 4, 5, 1, "Common 12 V feed from the ignition bus; the DME triggers each coil."),
    "engact":    ("Idle valve, VANOS, tank vent", "engine", 4, 6, 1, "Actuators fed from the DME bus, switched by the DME."),
    "o2":        ("O2 sensor", "engine", 4, 7, 1, "Heated O2 sensor. If your ETM shows a separate heater relay, put it in Box A slot K3."),
    "pump":      ("Fuel pump", "load", 4, 8, 1, "Stock E36 in-tank pump. Return-style system, about 3.5 bar at the rail."),
    "fan":       ("Electric fan", "load", 4, 9, 1, "Rev9Power 12 in slim fan, about 8 A."),
    "aux":       ("Aux / lights", "load", 4, 10, 1, "Spare switched output: lights, pumps or anything added later."),
    # cluster and wheels
    "cluster":   ("E36 gauge cluster", "cluster", 5, 0, 3, "Whole stock cluster. Tach from the DME, speed from the ESP32, gauges from the stock senders. Pin numbers: check ETM."),
    "clustsens": ("Cluster senders", "cluster", 5, 3, 1, "Fuel level senders, gauge temp sender on the head, oil pressure switch."),
    "wsFL":      ("Wheel sensor FL", "wheel", 5, 4, 1, "Factory E36 front ABS sensor 34521163027 reading the 48-tooth hub ring."),
    "wsFR":      ("Wheel sensor FR", "wheel", 5, 5, 1, "Factory E36 front ABS sensor reading the 48-tooth hub ring."),
    "wsRL":      ("Wheel sensor RL", "wheel", 5, 6, 1, "Rear ABS sensor. Phase 2."),
    "wsRR":      ("Wheel sensor RR", "wheel", 5, 7, 1, "Rear ABS sensor. Phase 2."),
}

# ---------------------------------------------------------------- wires
# (id, from, from_pin, to, to_pin, type, gauge, fuse, circuit, note)
# type: power | switched | ground | signal | sensor | can | harness
WIRES = [
    # main power
    ("P01", "battery", "+", "kill", "Main in", "power", "2 AWG", "", "Battery feed", "1/0 AWG if the run from a trunk battery is long"),
    ("P02", "kill", "Main out", "starter", "B+ stud", "power", "2 AWG", "", "Battery feed", ""),
    ("P03", "alt", "B+", "starter", "B+ stud", "power", "6 AWG", "", "Charge feed", "Charging current passes the kill switch, so killing it also stops charging"),
    ("P04", "starter", "B+ stud", "midi", "In", "power", "4 AWG", "", "Main feed", ""),
    ("P05", "midi", "Out", "boxA", "B+ input", "power", "8 AWG", "100 A", "Box A feed", ""),
    ("P06", "midi", "Out", "boxB", "B+ input", "power", "8 AWG", "100 A", "Box B feed", ""),
    # grounds
    ("G01", "battery", "−", "chassisgnd", "Main", "ground", "2 AWG", "", "Battery ground", ""),
    ("G02", "enginegnd", "Block strap", "chassisgnd", "Main", "ground", "2 AWG", "", "Engine ground strap", ""),
    ("G03", "boxA", "Ground", "chassisgnd", "Main", "ground", "12 AWG", "", "Box A ground", ""),
    ("G04", "boxB", "Ground", "chassisgnd", "Main", "ground", "12 AWG", "", "Box B ground", ""),
    ("G05", "esp32", "GND", "chassisgnd", "Star point", "ground", "18 AWG", "", "Controller ground", "Same star point as the Teensy"),
    ("G06", "teensy", "GND", "chassisgnd", "Star point", "ground", "18 AWG", "", "Teensy ground", ""),
    ("G07", "buck2", "GND", "chassisgnd", "Star point", "ground", "18 AWG", "", "Teensy buck ground", ""),
    ("G08", "dme", "Grounds", "enginegnd", "Stock points", "ground", "16 AWG", "", "DME grounds", "Stock harness ground points"),
    ("G09", "cluster", "Ground", "chassisgnd", "Main", "ground", "18 AWG", "", "Cluster ground", "Use every ground pin the cluster has"),
    ("G10", "fan", "−", "chassisgnd", "Main", "ground", "14 AWG", "", "Fan ground", ""),
    ("G11", "pump", "−", "chassisgnd", "Main", "ground", "14 AWG", "", "Fuel pump ground", ""),
    ("G12", "boxB", "K4 · 85 coil −", "chassisgnd", "Main", "ground", "18 AWG", "", "Ignition relay coil ground", ""),
    ("G13", "tempsw", "Ground", "chassisgnd", "Main", "ground", "18 AWG", "", "Backup fan switch ground", "Skip if the switch body grounds through the radiator"),
    ("G14", "clt", "Ground", "esp32", "Sensor GND", "ground", "20 AWG", "", "Coolant sensor ground", "Ground at the controller, not the engine"),
    ("G15", "vr1", "GND", "chassisgnd", "Star point", "ground", "18 AWG", "", "VR conditioner ground", ""),
    ("G16", "vr2", "GND", "chassisgnd", "Star point", "ground", "18 AWG", "", "VR conditioner ground", ""),
    # box A: DME logic
    ("A01", "boxA", "K1 · 87 (F1 30 A)", "fbA", "Bus in", "switched", "10 AWG", "F1 30 A", "DME main relay output", ""),
    ("A02", "fbB", "FB2 5 A", "boxA", "K1 · 86 coil +", "switched", "18 AWG", "FB2 5 A", "DME main relay coil feed", "Check ETM: some M50s feed this coil from terminal 30"),
    ("A03", "boxA", "K1 · 85 coil −", "dme", "Main relay control", "signal", "18 AWG", "", "DME main relay control", "The DME grounds this to close K1"),
    ("A04", "boxA", "K2 · 87 (F2 15 A)", "pump", "+", "switched", "14 AWG", "F2 15 A", "Fuel pump", "15 A matches the factory fuse"),
    ("A05", "fbA", "FA4 5 A", "boxA", "K2 · 86 coil +", "switched", "18 AWG", "FA4 5 A", "Fuel pump relay coil feed", ""),
    ("A06", "boxA", "K2 · 85 coil −", "dme", "Fuel pump relay control", "signal", "18 AWG", "", "Fuel pump relay control", "The DME runs the pump about 1 s at key-on, then only with the engine turning"),
    ("A07", "boxA", "F4 5 A", "dme", "Terminal 30 (memory)", "power", "18 AWG", "F4 5 A", "DME constant power", ""),
    ("A08", "boxA", "F5 5 A", "cluster", "Terminal 30", "power", "18 AWG", "F5 5 A", "Cluster constant power", "Clock, odometer, service interval memory"),
    ("A09", "fbA", "FA1 10 A", "dme", "Main relay power input", "switched", "16 AWG", "FA1 10 A", "DME power", ""),
    ("A10", "fbA", "FA1 10 A", "engact", "+ feed", "switched", "16 AWG", "FA1 10 A", "Idle valve, VANOS, tank vent", ""),
    ("A11", "fbA", "FA2 15 A", "inj", "Common +", "switched", "14 AWG", "FA2 15 A", "Injectors", ""),
    ("A12", "fbA", "FA3 10 A", "o2", "Heater +", "switched", "16 AWG", "FA3 10 A", "O2 sensor heater", ""),
    # box B: smart
    ("B01", "boxB", "K4 · 87 (F7 30 A)", "fbB", "Bus in", "switched", "10 AWG", "F7 30 A", "Ignition (terminal 15) bus", ""),
    ("B02", "boxB", "F12 5 A", "kill", "Aux contact in", "power", "18 AWG", "F12 5 A", "Ignition hold chain", ""),
    ("B03", "kill", "Aux contact out", "toggle", "In", "power", "18 AWG", "F12 5 A", "Ignition hold chain", ""),
    ("B04", "toggle", "Out", "latch", "COM", "power", "18 AWG", "F12 5 A", "Ignition hold chain", ""),
    ("B05", "latch", "NO", "boxB", "K4 · 86 coil +", "switched", "18 AWG", "F12 5 A", "Ignition relay coil", "Latched contact keeps ignition on through an ESP32 reset"),
    ("B06", "boxB", "K5 · 87 (F8 30 A)", "starter", "Terminal 50", "switched", "12 AWG", "F8 30 A", "Starter solenoid", ""),
    ("B07", "fbB", "FB4 5 A", "clutch", "In", "switched", "18 AWG", "FB4 5 A", "Starter relay coil feed", ""),
    ("B08", "clutch", "Out (pedal down)", "boxB", "K5 · 86 coil +", "switched", "18 AWG", "FB4 5 A", "Starter relay coil feed", "Hardware interlock: no clutch, no crank"),
    ("B09", "boxB", "K5 · 85 coil −", "uln", "OUT3", "signal", "18 AWG", "", "Starter relay control", "ESP32 GPIO12"),
    ("B10", "boxB", "K6 · 87 (F9 15 A)", "fan", "+", "switched", "14 AWG", "F9 15 A", "Fan", ""),
    ("B11", "fbB", "FB4 5 A", "boxB", "K6 · 86 coil +", "switched", "18 AWG", "FB4 5 A", "Fan relay coil feed", ""),
    ("B12", "boxB", "K6 · 85 coil −", "uln", "OUT4", "signal", "18 AWG", "", "Fan relay control", "ESP32 GPIO13"),
    ("B13", "boxB", "K6 · 85 coil −", "tempsw", "Switch", "signal", "18 AWG", "", "Fan relay backup", "Temp switch grounds the coil when hot"),
    ("B14", "boxB", "K7 · 87 (F10 15 A)", "aux", "+", "switched", "14 AWG", "F10 15 A", "Aux output", ""),
    ("B15", "fbB", "FB4 5 A", "boxB", "K7 · 86 coil +", "switched", "18 AWG", "FB4 5 A", "Aux relay coil feed", ""),
    ("B16", "boxB", "K7 · 85 coil −", "uln", "OUT5", "signal", "18 AWG", "", "Aux relay control", "ESP32 GPIO14"),
    ("B17", "boxB", "F11 5 A", "esp32", "12 V in", "power", "18 AWG", "F11 5 A", "Controller power", "Through the 1N5822 diode, 1.5KE24A TVS and buck converter"),
    ("B18", "boxB", "F11 5 A", "uln", "COM", "power", "18 AWG", "F11 5 A", "Flyback diode return", ""),
    ("B19", "boxB", "F11 5 A", "latch", "Coil +", "power", "18 AWG", "F11 5 A", "Latching relay coil supply", ""),
    ("B20", "boxB", "F11 5 A", "esp32", "GPIO1 battery sense", "signal", "20 AWG", "F11 5 A", "Battery voltage", "100 kΩ / 22 kΩ divider to the ADC"),
    # ignition bus
    ("T01", "fbB", "FB1 15 A", "coils", "Common +", "switched", "14 AWG", "FB1 15 A", "Ignition coils", ""),
    ("T02", "fbB", "FB2 5 A", "dme", "Terminal 15 input", "switched", "18 AWG", "FB2 5 A", "DME ignition input", ""),
    ("T03", "fbB", "FB3 5 A", "cluster", "Terminal 15", "switched", "18 AWG", "FB3 5 A", "Cluster ignition power", ""),
    ("T04", "fbB", "FB5 5 A", "buck2", "12 V in", "switched", "18 AWG", "FB5 5 A", "Teensy supply", ""),
    ("T05", "buck2", "5 V out", "teensy", "VIN", "power", "18 AWG", "", "Teensy 5 V", ""),
    ("T06", "buck2", "5 V out", "vr1", "VCC", "power", "20 AWG", "", "VR conditioner 5 V", ""),
    ("T07", "buck2", "5 V out", "vr2", "VCC", "power", "20 AWG", "", "VR conditioner 5 V", ""),
    ("T08", "fbB", "FB6 5 A", "esp32", "GPIO15 ignition sense", "signal", "20 AWG", "FB6 5 A", "Ignition sense", "Through a PC817 optocoupler"),
    # controller signals
    ("S01", "panel", "IGN", "esp32", "GPIO4", "signal", "20 AWG", "", "IGN button", "Other side of each button to ground"),
    ("S02", "panel", "START", "esp32", "GPIO5", "signal", "20 AWG", "", "START button", ""),
    ("S03", "panel", "FAN", "esp32", "GPIO6", "signal", "20 AWG", "", "FAN button", ""),
    ("S04", "panel", "AUX", "esp32", "GPIO16", "signal", "20 AWG", "", "AUX button", ""),
    ("S05", "esp32", "GPIO10", "uln", "IN1", "signal", "board", "", "Ignition latch SET", ""),
    ("S06", "esp32", "GPIO11", "uln", "IN2", "signal", "board", "", "Ignition latch RESET", ""),
    ("S07", "esp32", "GPIO12", "uln", "IN3", "signal", "board", "", "Starter control", ""),
    ("S08", "esp32", "GPIO13", "uln", "IN4", "signal", "board", "", "Fan control", ""),
    ("S09", "esp32", "GPIO14", "uln", "IN5", "signal", "board", "", "Aux control", ""),
    ("S10", "latch", "SET coil −", "uln", "OUT1", "signal", "board", "", "Ignition latch SET", ""),
    ("S11", "latch", "RESET coil −", "uln", "OUT2", "signal", "board", "", "Ignition latch RESET", ""),
    ("S12", "dme", "Tach output (TD)", "cluster", "Tach input", "signal", "20 AWG", "", "Tach", ""),
    ("S13", "dme", "Tach output (TD)", "esp32", "GPIO9 tach", "signal", "20 AWG", "", "Tach to controller", "Through a PC817 with a 10 kΩ resistor so the cluster still sees a clean signal"),
    ("S14", "clutch", "Out (pedal down)", "esp32", "GPIO7 clutch sense", "signal", "20 AWG", "", "Clutch sense", "Through a PC817"),
    ("S15", "clt", "Signal", "esp32", "GPIO2", "sensor", "20 AWG", "", "Coolant temp", "2.2 kΩ pull-up to 3.3 V"),
    ("S16", "esp32", "GPIO21 speed out", "cluster", "Speed input", "signal", "20 AWG", "", "Speedometer", "Through a 2N2222 transistor"),
    ("S17", "cluster", "Speed output", "dme", "Vehicle speed input", "signal", "20 AWG", "", "Speed to DME", "Stock: the cluster passes speed on to the DME"),
    ("S18", "cluster", "Charge lamp", "alt", "D+ exciter", "signal", "18 AWG", "", "Alternator exciter", "Add a 68–100 Ω 5 W resistor in parallel as a backup"),
    ("S19", "clustsens", "Senders", "cluster", "Gauge inputs", "sensor", "20 AWG", "", "Fuel, temp gauge, oil pressure", ""),
    ("S20", "dme", "Check engine lamp", "cluster", "Check engine lamp", "signal", "20 AWG", "", "Check engine light", ""),
    # wheel speed
    ("W01", "wsFL", "Sensor ±", "vr1", "IN1 ±", "sensor", "20 AWG shielded pair", "", "Wheel speed FL", "Shield grounded at the conditioner end only"),
    ("W02", "wsFR", "Sensor ±", "vr1", "IN2 ±", "sensor", "20 AWG shielded pair", "", "Wheel speed FR", ""),
    ("W03", "wsRL", "Sensor ±", "vr2", "IN1 ±", "sensor", "20 AWG shielded pair", "", "Wheel speed RL", "Phase 2"),
    ("W04", "wsRR", "Sensor ±", "vr2", "IN2 ±", "sensor", "20 AWG shielded pair", "", "Wheel speed RR", "Phase 2"),
    ("W05", "vr1", "OUT1", "teensy", "Pin 2 (FL)", "signal", "20 AWG", "", "Wheel speed FL", "4.7 kΩ pull-up to 3.3 V"),
    ("W06", "vr1", "OUT2", "teensy", "Pin 3 (FR)", "signal", "20 AWG", "", "Wheel speed FR", ""),
    ("W07", "vr2", "OUT1", "teensy", "Pin 4 (RL)", "signal", "20 AWG", "", "Wheel speed RL", ""),
    ("W08", "vr2", "OUT2", "teensy", "Pin 5 (RR)", "signal", "20 AWG", "", "Wheel speed RR", ""),
    # stock engine harness
    ("H01", "engsens", "Sensors", "dme", "Sensor inputs", "harness", "stock", "", "Engine sensors", "Stock M50 harness"),
    ("H02", "inj", "Grounds ×6", "dme", "Injector drivers", "harness", "stock", "", "Injector control", ""),
    ("H03", "coils", "Triggers ×6", "dme", "Ignition drivers", "harness", "stock", "", "Coil control", ""),
    ("H04", "engact", "Controls", "dme", "Actuator drivers", "harness", "stock", "", "Actuator control", ""),
    ("H05", "o2", "Signal", "dme", "O2 input", "harness", "stock", "", "O2 signal", ""),
    # CAN
    ("C01", "esp32", "CAN H/L (GPIO17/18)", "teensy", "CAN1 H/L (pins 22/23)", "can", "20 AWG twisted pair", "", "CAN bus 1", "500 kbit/s. 120 Ω at the ESP32 end"),
    ("C02", "teensy", "CAN1 H/L (pins 22/23)", "dash", "CAN H/L", "can", "20 AWG twisted pair", "", "CAN bus 1", "120 Ω at the far end (Teensy until the dash exists)"),
    ("C03", "teensy", "CAN2 H/L (pins 1/0)", "ecu", "CAN H/L", "can", "20 AWG twisted pair", "", "CAN bus 2", "Phase 3"),
    ("C04", "teensy", "CAN3 H/L (pins 31/30)", "abs", "CAN H/L", "can", "20 AWG twisted pair", "", "CAN bus 3", "Phase 4"),
    ("C05", "viewer", "CAN H/L", "teensy", "Bus 1 tap", "can", "20 AWG twisted pair", "", "CAN bus 1", "Diagnostic tap: DT 2-pin connector. No termination in the viewer"),
]

# ---------------------------------------------------------------- CAN
CAN_BUSES = [
    ("bus1", "CAN bus 1: build network", "500 kbit/s", ["esp32", "teensy", "dash", "viewer"]),
    ("bus2", "CAN bus 2: engine (phase 3)", "500 kbit/s", ["teensy", "ecu"]),
    ("bus3", "CAN bus 3: ABS (phase 4)", "500 kbit/s", ["teensy", "abs"]),
]
CAN_NODES = {"esp32": "POWERBOX", "teensy": "CHASSIS", "dash": "DASH", "inmod": "INMOD"}

# (id, name, sender, length, period_ms, description, signals)
# signal: (name, start_bit, length, signed, factor, offset, min, max, unit, description)
# Little-endian (Intel) byte order throughout.
CAN_MESSAGES = [
    # Rev B: the PMU (ESP32, node POWERBOX) sends everything below except Dash_Command.
    (0x100, "PMU_Status", "POWERBOX", 8, 50, "PMU state, every 50 ms.", [
        ("IgnOn", 0, 1, False, 1, 0, 0, 1, "", "Ignition latch on"),
        ("StarterOut", 1, 1, False, 1, 0, 0, 1, "", "Starter output on"),
        ("FanOut", 2, 1, False, 1, 0, 0, 1, "", "Fan output on"),
        ("AuxOut", 3, 1, False, 1, 0, 0, 1, "", "Aux 1 or aux 2 on"),
        ("ClutchIn", 4, 1, False, 1, 0, 0, 1, "", "Clutch pedal down"),
        ("FanOverride", 5, 1, False, 1, 0, 0, 1, "", "Manual fan override on"),
        ("CrankLockout", 6, 1, False, 1, 0, 0, 1, "", "Crank timed out or engine caught"),
        ("CltFault", 7, 1, False, 1, 0, 0, 1, "", "Coolant sensor open or shorted"),
        ("EngineRPM", 8, 16, False, 1, 0, 0, 10000, "rpm", "From the DME tach signal"),
        ("CoolantTemp", 24, 8, False, 1, -40, -40, 215, "degC", "Coolant temperature"),
        ("BatteryVolts", 32, 8, False, 0.1, 0, 0, 25.5, "V", "Battery voltage"),
        ("Counter", 56, 8, False, 1, 0, 0, 255, "", "Rolling counter"),
    ]),
    (0x101, "PMU_Inputs", "POWERBOX", 8, 50, "Inputs and launch / fuel-cut state, every 50 ms.", [
        ("In1", 0, 1, False, 1, 0, 0, 1, "", "IN1 (clutch)"),
        ("In2", 1, 1, False, 1, 0, 0, 1, "", "IN2 (launch arm)"),
        ("In3", 2, 1, False, 1, 0, 0, 1, "", "IN3 (start button)"),
        ("In4", 3, 1, False, 1, 0, 0, 1, "", "IN4 (throttle, digital view)"),
        ("In5", 4, 1, False, 1, 0, 0, 1, "", "IN5 (coolant, digital view)"),
        ("In6", 5, 1, False, 1, 0, 0, 1, "", "IN6 (fan button)"),
        ("In7", 6, 1, False, 1, 0, 0, 1, "", "IN7 (spare)"),
        ("Kill", 7, 1, False, 1, 0, 0, 1, "", "Hardware kill active"),
        ("LaunchArmed", 8, 1, False, 1, 0, 0, 1, "", "Launch arm input on"),
        ("LaunchActive", 9, 1, False, 1, 0, 0, 1, "", "Launch control holding rpm"),
        ("FlatShiftActive", 10, 1, False, 1, 0, 0, 1, "", "Flat shift holding rpm"),
        ("IgnLatched", 11, 1, False, 1, 0, 0, 1, "", "Ignition latch state"),
        ("ShiftLight", 12, 1, False, 1, 0, 0, 1, "", "Shift light on"),
        ("SdOk", 13, 1, False, 1, 0, 0, 1, "", "Logging to microSD"),
        ("CutMask", 16, 6, False, 1, 0, 0, 63, "", "Cylinders cut (bit 0 = cylinder 1)"),
        ("Throttle", 24, 8, False, 1, 0, 0, 100, "%", "Throttle position"),
        ("LaunchRpm", 32, 16, False, 1, 0, 0, 10000, "rpm", "Launch control target"),
        ("Counter", 56, 8, False, 1, 0, 0, 255, "", "Rolling counter"),
    ]),
    (0x102, "PMU_Currents", "POWERBOX", 8, 100, "Measured current per output, every 100 ms.", [
        (f"Current{k}_{n}", (k - 1) * 8, 8, False, 0.2, 0, 0, 51, "A", f"Output {k} ({n}) current")
        for k, n in [(1, "IGN"), (2, "INJ"), (3, "FAN"), (4, "START"), (5, "LIGHTS"), (6, "AUX1"), (7, "AUX2"), (8, "DASH")]
    ]),
    (0x103, "PMU_Outputs", "POWERBOX", 2, 100, "Output on and fault bits, every 100 ms.", [
        *[(f"On{k}", k - 1, 1, False, 1, 0, 0, 1, "", f"Output {k} on") for k in range(1, 9)],
        *[(f"Fault{k}", 8 + k - 1, 1, False, 1, 0, 0, 1, "", f"Output {k} tripped") for k in range(1, 9)],
    ]),
    (0x104, "PMU_Currents2", "POWERBOX", 8, 100, "Rev C only: measured current for outputs 9-16, every 100 ms.", [
        (f"Current{k}_{n}", (k - 9) * 8, 8, False, 0.2, 0, 0, 51, "A", f"Output {k} ({n}) current")
        for k, n in [(9, "RADIO"), (10, "AMP_REM"), (11, "AUX3"), (12, "AUX4"), (13, "AUX5"), (14, "AUX6"), (15, "AUX7"), (16, "AUX8")]
    ]),
    (0x105, "PMU_Outputs2", "POWERBOX", 2, 100, "Rev C only: on and fault bits for outputs 9-16, every 100 ms.", [
        *[(f"On{k}", k - 9, 1, False, 1, 0, 0, 1, "", f"Output {k} on") for k in range(9, 17)],
        *[(f"Fault{k}", 8 + k - 9, 1, False, 1, 0, 0, 1, "", f"Output {k} tripped") for k in range(9, 17)],
    ]),
    (0x106, "PMU_HighSide_LowSide", "POWERBOX", 4, 100, "Rev D only: high-current outputs 17-18 and low-side outputs 1-8.", [
        ("Current17_HC1", 0, 8, False, 0.2, 0, 0, 51, "A", "Output 17 (HC1) current"),
        ("Current18_HC2", 8, 8, False, 0.2, 0, 0, 51, "A", "Output 18 (HC2) current"),
        ("On17", 16, 1, False, 1, 0, 0, 1, "", "Output 17 on"),
        ("On18", 17, 1, False, 1, 0, 0, 1, "", "Output 18 on"),
        ("Fault17", 18, 1, False, 1, 0, 0, 1, "", "Output 17 tripped"),
        ("Fault18", 19, 1, False, 1, 0, 0, 1, "", "Output 18 tripped"),
        *[(f"LowSide{i}", 24 + i - 1, 1, False, 1, 0, 0, 1, "", f"Low-side output {i} on") for i in range(1, 9)],
    ]),
    (0x107, "PMU_Health", "POWERBOX", 8, 100, "Rev E only: board temperatures, battery-side voltage, H-bridge currents and status.", [
        ("TempColumn", 0, 8, False, 1, -40, -40, 215, "degC", "Board temperature by the switch column"),
        ("TempFets", 8, 8, False, 1, -40, -40, 215, "degC", "Board temperature by the battery FETs"),
        ("VbatIn", 16, 16, False, 0.01, 0, 0, 655.35, "V", "Battery side of the reverse-polarity FETs"),
        ("HB1Current", 32, 8, False, 0.2, 0, 0, 51, "A", "H-bridge 1 current"),
        ("HB2Current", 40, 8, False, 0.2, 0, 0, 51, "A", "H-bridge 2 current"),
        ("ThermalWarn", 48, 1, False, 1, 0, 0, 1, "", "Board above the warning temperature"),
        ("ThermalCut", 49, 1, False, 1, 0, 0, 1, "", "Non-essential outputs shed for heat"),
        ("HB1Fault", 50, 1, False, 1, 0, 0, 1, "", "H-bridge 1 tripped"),
        ("HB2Fault", 51, 1, False, 1, 0, 0, 1, "", "H-bridge 2 tripped"),
        ("HB1Enabled", 52, 1, False, 1, 0, 0, 1, "", "H-bridge 1 enabled"),
        ("HB2Enabled", 53, 1, False, 1, 0, 0, 1, "", "H-bridge 2 enabled"),
        ("Sleeping", 54, 1, False, 1, 0, 0, 1, "", "Sleep requested (logic supply about to switch off)"),
    ]),
    (0x108, "PMU_HBridge_Pullups", "POWERBOX", 4, 100, "Rev E only: H-bridge speeds and the pull-up mask.", [
        ("HB1Speed", 0, 8, True, 1, 0, -100, 100, "%", "H-bridge 1 (negative = reverse, 0 = brake)"),
        ("HB2Speed", 8, 8, True, 1, 0, -100, 100, "%", "H-bridge 2"),
        *[(f"Pullup{i}", 16 + i - 1, 1, False, 1, 0, 0, 1, "", (f"5 V pull-up on input {i}" if i <= 7 else f"5 V pull-up on sensor {i - 7}"))
          for i in range(1, 16)],
    ]),
    (0x311, "PMU_ConfigResponse", "POWERBOX", 8, 0, "Rev E config protocol: reply to PMU_ConfigRequest.", [
        ("CfgRespOp", 0, 4, False, 1, 0, 0, 15, "", "Operation (echo)"),
        ("CfgStatus", 4, 4, False, 1, 0, 0, 15, "", "0 ok, 1 unknown, 2 invalid, 3 locked, 4 PIN, 5 flash"),
        ("CfgRespSeq", 8, 8, False, 1, 0, 0, 255, "", "Sequence number (echo)"),
        ("CfgRespParam", 16, 16, False, 1, 0, 0, 65535, "", "Parameter ID"),
        ("CfgRespValue", 32, 32, True, 1, 0, -2147483648, 2147483647, "", "Current value"),
    ]),
    (0x312, "PMU_ConfigStatus", "POWERBOX", 8, 1000, "Rev E config protocol: revision and CRC, 1 Hz and after any change.", [
        ("CfgRevision", 0, 16, False, 1, 0, 0, 65535, "", "+1 on every applied change"),
        ("CfgUnsaved", 16, 1, False, 1, 0, 0, 1, "", "Unsaved changes"),
        ("CfgAllowed", 17, 1, False, 1, 0, 0, 1, "", "Changes allowed now (engine stopped, car still)"),
        ("CfgUnlocked", 18, 1, False, 1, 0, 0, 1, "", "Unlocked by PIN"),
        ("CfgFormat", 24, 8, False, 1, 0, 0, 255, "", "Configuration format version"),
        ("CfgCrc", 32, 32, False, 1, 0, 0, 4294967295, "", "CRC-32 of the configuration"),
    ]),
    (0x200, "Chassis_WheelSpeeds", "POWERBOX", 8, 10, "Four wheel speeds, every 10 ms.", [
        ("WheelFL", 0, 16, False, 0.01, 0, 0, 655.35, "km/h", "Front left"),
        ("WheelFR", 16, 16, False, 0.01, 0, 0, 655.35, "km/h", "Front right"),
        ("WheelRL", 32, 16, False, 0.01, 0, 0, 655.35, "km/h", "Rear left"),
        ("WheelRR", 48, 16, False, 0.01, 0, 0, 655.35, "km/h", "Rear right"),
    ]),
    (0x201, "Chassis_Vehicle", "POWERBOX", 8, 20, "Vehicle speed and slip, every 20 ms.", [
        ("VehicleSpeed", 0, 16, False, 0.01, 0, 0, 655.35, "km/h", "Average of the front wheels"),
        ("Slip", 16, 16, True, 0.1, 0, -100, 1000, "%", "Rear vs front speed"),
        ("SdOk", 33, 1, False, 1, 0, 0, 1, "", "microSD found"),
        ("RearOk", 34, 1, False, 1, 0, 0, 1, "", "Rear wheel sensors fitted"),
        ("Counter", 56, 8, False, 1, 0, 0, 255, "", "Rolling counter"),
    ]),
    (0x210, "Chassis_IMU", "POWERBOX", 8, 10, "Rev D only: acceleration (car axes: X forward, Y left, Z up) and yaw rate.", [
        ("AccX", 0, 16, True, 0.001, 0, -16, 16, "g", "Longitudinal"),
        ("AccY", 16, 16, True, 0.001, 0, -16, 16, "g", "Lateral"),
        ("AccZ", 32, 16, True, 0.001, 0, -16, 16, "g", "Vertical"),
        ("YawRate", 48, 16, True, 0.1, 0, -2000, 2000, "deg/s", "Rotation about Z"),
    ]),
    (0x211, "Chassis_IMU2", "POWERBOX", 8, 10, "Rev D only: roll and pitch rates, sensor temperature.", [
        ("RollRate", 0, 16, True, 0.1, 0, -2000, 2000, "deg/s", "Rotation about X"),
        ("PitchRate", 16, 16, True, 0.1, 0, -2000, 2000, "deg/s", "Rotation about Y"),
        ("ImuTemp", 32, 16, True, 0.01, 0, -40, 125, "degC", "Motion sensor temperature"),
        ("ImuOk", 48, 1, False, 1, 0, 0, 1, "", "Motion sensor responding"),
    ]),
    (0x220, "Chassis_GPS_Position", "POWERBOX", 8, 100, "Rev D only: GPS position.", [
        ("Latitude", 0, 32, True, 1e-7, 0, -90, 90, "deg", "WGS84"),
        ("Longitude", 32, 32, True, 1e-7, 0, -180, 180, "deg", "WGS84"),
    ]),
    (0x221, "Chassis_GPS_Motion", "POWERBOX", 8, 100, "Rev D only: GPS speed, heading and fix.", [
        ("GpsSpeed", 0, 16, False, 0.01, 0, 0, 655.35, "km/h", "Ground speed"),
        ("Heading", 16, 16, False, 0.01, 0, 0, 360, "deg", "Direction of motion"),
        ("Satellites", 32, 8, False, 1, 0, 0, 255, "", "Satellites used"),
        ("FixType", 40, 3, False, 1, 0, 0, 5, "", "0 none, 2 2D, 3 3D"),
        ("GpsOk", 47, 1, False, 1, 0, 0, 1, "", "Receiving data"),
        ("Altitude", 48, 16, True, 1, 0, -1000, 9000, "m", "Above mean sea level"),
    ]),
    (0x230, "PMU_Analog1", "POWERBOX", 8, 50, "Rev D only: sensor inputs 1-4.", [
        (f"Sensor{i}", (i - 1) * 16, 16, False, 0.001, 0, 0, 65.535, "V", f"Sensor input {i}") for i in range(1, 5)
    ]),
    (0x231, "PMU_Analog2", "POWERBOX", 8, 50, "Rev D only: sensor inputs 5-8.", [
        (f"Sensor{i}", (i - 5) * 16, 16, False, 0.001, 0, 0, 65.535, "V", f"Sensor input {i}") for i in range(5, 9)
    ]),
    (0x232, "PMU_Analog3", "POWERBOX", 4, 50, "Rev D only: sensor supply and ADC status.", [
        ("Sensor5V", 0, 16, False, 0.001, 0, 0, 65.535, "V", "Measured sensor supply"),
        ("Adc1Ok", 16, 1, False, 1, 0, 0, 1, "", "U51 responding"),
        ("Adc2Ok", 17, 1, False, 1, 0, 0, 1, "", "U52 responding"),
        ("Adc3Ok", 18, 1, False, 1, 0, 0, 1, "", "U53 responding"),
    ]),
    (0x300, "Dash_Command", "DASH", 4, 100, "Requests from a dash or keypad: outputs 5-8, fan override, launch rpm.", [
        ("ReqLights", 0, 1, False, 1, 0, 0, 1, "", "Output 5 on/off"),
        ("ReqAux1", 1, 1, False, 1, 0, 0, 1, "", "Output 6 on/off"),
        ("ReqAux2", 2, 1, False, 1, 0, 0, 1, "", "Output 7 on/off"),
        ("ReqDash", 3, 1, False, 1, 0, 0, 1, "", "Output 8 forced on"),
        ("ReqFanOverride", 4, 1, False, 1, 0, 0, 1, "", "Fan override"),
        ("MaskLights", 8, 1, False, 1, 0, 0, 1, "", "Apply ReqLights"),
        ("MaskAux1", 9, 1, False, 1, 0, 0, 1, "", "Apply ReqAux1"),
        ("MaskAux2", 10, 1, False, 1, 0, 0, 1, "", "Apply ReqAux2"),
        ("MaskDash", 11, 1, False, 1, 0, 0, 1, "", "Apply ReqDash"),
        ("MaskFan", 12, 1, False, 1, 0, 0, 1, "", "Apply ReqFanOverride"),
        ("LaunchRpm", 16, 16, False, 1, 0, 0, 10000, "rpm", "New launch rpm (0 = no change)"),
    ]),
    (0x302, "Dash_Command3", "DASH", 4, 100, "Rev D only: requests for high-current outputs 17-18 and low-side outputs 1-8.", [
        ("ReqHC1", 0, 1, False, 1, 0, 0, 1, "", "Output 17 on/off"),
        ("ReqHC2", 1, 1, False, 1, 0, 0, 1, "", "Output 18 on/off"),
        ("MaskHC1", 8, 1, False, 1, 0, 0, 1, "", "Apply ReqHC1"),
        ("MaskHC2", 9, 1, False, 1, 0, 0, 1, "", "Apply ReqHC2"),
        *[(f"ReqLowSide{i}", 16 + i - 1, 1, False, 1, 0, 0, 1, "", f"Low-side output {i} on/off") for i in range(1, 9)],
        *[(f"MaskLowSide{i}", 24 + i - 1, 1, False, 1, 0, 0, 1, "", f"Apply ReqLowSide{i}") for i in range(1, 9)],
    ]),
    (0x303, "Dash_Command4", "DASH", 4, 100, "Rev E only: H-bridge commands.", [
        ("ReqHB1Speed", 0, 8, True, 1, 0, -100, 100, "%", "H-bridge 1 speed (0 = brake)"),
        ("ReqHB2Speed", 8, 8, True, 1, 0, -100, 100, "%", "H-bridge 2 speed"),
        ("ReqHB1Enable", 16, 1, False, 1, 0, 0, 1, "", "H-bridge 1 enabled"),
        ("ReqHB2Enable", 17, 1, False, 1, 0, 0, 1, "", "H-bridge 2 enabled"),
        ("MaskHB1", 24, 1, False, 1, 0, 0, 1, "", "Apply the H-bridge 1 request"),
        ("MaskHB2", 25, 1, False, 1, 0, 0, 1, "", "Apply the H-bridge 2 request"),
    ]),
    (0x304, "Dash_Command5", "DASH", 2, 0, "Rev E only: PWM duty for one output (event-driven).", [
        ("PwmOutput", 0, 8, False, 1, 0, 5, 18, "", "Output number 5-18"),
        ("PwmDuty", 8, 8, False, 1, 0, 0, 100, "%", "0 or 100 = plain on/off, 1-99 = duty when on"),
    ]),
    (0x305, "Driver_Buttons", "DASH", 1, 50, "Rev F: buttons on CAN (keypad, steering-wheel button box, dash). Send every 50-100 ms; the PMU treats a button as released 300 ms after the last frame.", [
        ("LaunchArm", 0, 1, False, 1, 0, 0, 1, "", "Arm launch control (same as the LAUNCH switch input; either one arms it)"),
    ]),
    # CAN input module (hw/input-module-rev-a): 16 inputs reported as volts; the PMU does the switch logic
    (0x380, "InMod_Status", "INMOD", 8, 100, "Input module 1 status, 10 Hz (module n: 0x380 + n - 1).", [
        ("InModCounter", 0, 8, False, 1, 0, 0, 255, "", "Counts up every frame"),
        ("InModPullups", 8, 16, False, 1, 0, 0, 65535, "", "Pull-ups switched on, bit n = input n+1"),
        ("InModConfigOk", 24, 1, False, 1, 0, 0, 1, "", "A pull-up setting arrived from the PMU in the last 2 s"),
        ("InModFwVersion", 32, 8, False, 1, 0, 0, 255, "", "Module firmware version"),
        ("InModSupply", 40, 16, False, 0.001, 0, 0, 65.535, "V", "Module 5 V rail"),
    ]),
    *[(0x384 + n, f"InMod_Volts{n + 1}", "INMOD", 8, 20, f"Input module 1, inputs {4 * n + 1}-{4 * n + 4} as volts at the pin, 50 Hz.", [
        (f"InMod{4 * n + i + 1}", 16 * i, 16, False, 0.001, 0, 0, 65.535, "V", f"Input {4 * n + i + 1}") for i in range(4)
    ]) for n in range(4)],
    (0x398, "InMod_Config", "POWERBOX", 3, 200, "PMU to input module 1: which 5 V pull-ups to switch on (follows the PMU's input settings 31-46).", [
        ("InModPullupReq", 0, 16, False, 1, 0, 0, 65535, "", "Bit n = input n+1 pull-up on"),
        ("InModCfgVersion", 16, 8, False, 1, 0, 0, 255, "", "Message layout version (1)"),
    ]),
    (0x310, "PMU_ConfigRequest", "DASH", 8, 0, "Rev E config protocol: get/set/save/unlock a setting (see firmware/pmu_rev_e/CAN_CONFIG.md).", [
        ("CfgOp", 0, 4, False, 1, 0, 0, 15, "", "1 get, 2 set, 3 save, 4 unlock, 5 factory reset, 6 info"),
        ("CfgSeq", 8, 8, False, 1, 0, 0, 255, "", "Sequence number"),
        ("CfgParam", 16, 16, False, 1, 0, 0, 65535, "", "Parameter ID"),
        ("CfgValue", 32, 32, True, 1, 0, -2147483648, 2147483647, "", "Value (or PIN for unlock)"),
    ]),
    (0x301, "Dash_Command2", "DASH", 2, 100, "Rev C only: requests for outputs 9-16. Amp turn-on (10) always follows the radio.", [
        *[(f"Req{n.title().replace('_', '')}", k - 9, 1, False, 1, 0, 0, 1, "", f"Output {k} on/off") for k, n in [(9, "RADIO"), (10, "AMP_REM"), (11, "AUX3"), (12, "AUX4"), (13, "AUX5"), (14, "AUX6"), (15, "AUX7"), (16, "AUX8")]],
        *[(f"Mask{n.title().replace('_', '')}", 8 + k - 9, 1, False, 1, 0, 0, 1, "", f"Apply request for output {k}") for k, n in [(9, "RADIO"), (10, "AMP_REM"), (11, "AUX3"), (12, "AUX4"), (13, "AUX5"), (14, "AUX6"), (15, "AUX7"), (16, "AUX8")]],
    ]),
]
