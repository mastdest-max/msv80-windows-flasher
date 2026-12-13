#!/bin/sh
# Assemble the viewer app folder from the generated outputs.
set -e
cd "$(dirname "$0")"
python3 ../data/build.py
python3 - <<'PY'
import json
d=open('../out/network.json').read()
json.loads(d)
s=open('template.html').read().replace('%%DATA%%', d.replace('</','<\\/'))
open('index.html','w').write(s)
PY
cp ../out/wiring.csv ../out/m50-can.dbc ../out/harness-*.yml ../out/harness-*.svg .
cp ../firmware/esp32_powerbox/esp32_powerbox.ino ../firmware/teensy_chassis/teensy_chassis.ino ../data/network.py ../data/build.py .
