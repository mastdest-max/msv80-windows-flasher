#!/bin/sh
# Host simulation of control.cpp against fake hardware: start/stop, launch, flat shift, kill.
set -e
cd "$(dirname "$0")"
g++ -std=gnu++17 -Wall -I. -I.. test.cpp ../control.cpp ../settings_core.cpp -o /tmp/pmu_sim && /tmp/pmu_sim
