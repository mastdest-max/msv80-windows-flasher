#!/bin/sh
# Browser test of the settings page (/config) against a mock board built from the real settings code.
# Needs g++, python3, node and Playwright with Chromium.
set -e
cd "$(dirname "$0")"
F=../..
g++ -std=gnu++17 -I$F/test -I$F cfgtool.cpp $F/settings_core.cpp -o cfgtool
python3 - <<'PY'
s = open('../../webconfig.inc').read()
i = s.index('R"HTML(') + 7
open('config.html', 'w').write(s[i:s.index(')HTML"', i)])
PY
python3 server.py & SRV=$!
sleep 1
FW_BIN="${FW_BIN:?set FW_BIN to a compiled pmu_rev_e .bin}" node uitest.js
kill $SRV
