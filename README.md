# M50 smart power box build

Wiring, relay, CAN and firmware files for an OBD1 M50 / Motronic 3.1 in an E36 chassis
on M3 parts, with an ESP32-S3 power box and a Teensy 4.1 chassis node.

- data/network.py: the single source of truth (components, wires, fuses, relays, CAN messages)
- data/build.py: regenerates everything in out/ (CSV, DBC, WireViz YAML, app data)
- out/: wiring.csv, m50-can.dbc, harness-*.yml and rendered diagrams
- firmware/esp32_powerbox: power box firmware (compiles on Arduino-ESP32 3.3)
- firmware/teensy_chassis: chassis node firmware (syntax-checked; compile in Teensyduino)
- app/: the wiring and CAN viewer page (run app/build_app.sh to rebuild it)

Nothing here has been tested in a car. Verify DME and cluster pins against the 1994 E36 ETM,
and bench test with a 12 V supply and test lamps before connecting real loads.
