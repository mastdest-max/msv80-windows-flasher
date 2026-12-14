#!/bin/sh
# Parity: the preview's JS port of the output logic and settings checks must match the real firmware exactly.
set -e
cd "$(dirname "$0")"
python3 gen.py
g++ -std=gnu++17 -O1 -I.. -I../.. parity.cpp ../../control.cpp ../../settings_core.cpp -o /tmp/pmu_parity
/tmp/pmu_parity scenarios.txt > fw.txt
node js_side.js scenarios.txt > js.txt
if cmp -s fw.txt js.txt; then
  echo "PARITY OK: $(grep -c '^t=' fw.txt) output snapshots and $(grep -c '^post' fw.txt) settings answers identical ($(grep -c '^post ok' fw.txt) accepted, $(grep -c '^post error' fw.txt) refused)"
else
  echo "PARITY FAILED: first differences:"; diff fw.txt js.txt | head -20; exit 1
fi
