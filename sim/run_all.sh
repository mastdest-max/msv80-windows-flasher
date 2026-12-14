#!/bin/sh
# Runs every virtual test of the M50 PMU (rev F board + firmware/pmu_rev_e) and prints a summary.
# Layers: 1 wiring trace (netlist), 2 virtual bench (real firmware on modelled chips), 3 SPICE (analog front ends).
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
cd "$ROOT" || exit 2
mkdir -p sim/results
summary=""
line() { summary="$summary$1\n"; }

echo "################ layer 1: wiring trace"
python3 sim/trace_netlist.py > sim/results/trace.txt 2>&1; r1=$?
grep -E "^(FAIL|SKIP)" sim/results/trace.txt; tail -1 sim/results/trace.txt
line "wiring trace : $(tail -1 sim/results/trace.txt | sed 's/.*: //')"

echo "################ layer 2: virtual bench"
if sh sim/bench/build.sh > sim/results/build.txt 2>&1; then
  sim/bench/build/bench sim/bench/build/libfw.so sim/bench/build/can.log > sim/results/bench.txt 2>&1; r2=$?
  grep -E "^FAIL" sim/results/bench.txt; tail -1 sim/results/bench.txt
  line "virtual bench: $(tail -1 sim/results/bench.txt | sed 's/.*: //')"
  python3 sim/bench/decode_can.py sim/bench/build/can.log > sim/results/can.txt 2>&1; r3=$?
  grep -E "^FAIL" sim/results/can.txt; tail -1 sim/results/can.txt
  line "CAN decode   : $(tail -1 sim/results/can.txt | sed 's/.*: //')"
  line "firmware     : firmware/pmu_rev_e, sources hashed in sim/bench/build/fw_sources.sha1"
else
  cat sim/results/build.txt; r2=1; r3=1
  line "virtual bench: BUILD FAILED (see sim/results/build.txt)"
fi

echo "################ layer 3: SPICE"
python3 sim/spice/run_spice.py > sim/results/spice.txt 2>&1; r4=$?
grep -E "^(FAIL|SKIP)" sim/results/spice.txt; tail -1 sim/results/spice.txt
line "SPICE        : $(tail -1 sim/results/spice.txt | sed 's/.*: //')"

echo "################ summary"
printf "$summary"
[ $r1 -eq 0 ] && [ $r2 -eq 0 ] && [ $r3 -eq 0 ] && [ $r4 -eq 0 ]
