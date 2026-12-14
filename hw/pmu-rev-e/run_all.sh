#!/bin/sh
# full rebuild: place -> route (Freerouting 1.9 under a virtual display) -> finish
set -e
cd "$(dirname "$0")"
python3 make_board.py place
rm -f m50-pmu-rev-e.ses
timeout 3000 xvfb-run -a java -jar "${FREEROUTING:-./freerouting-1.9.0.jar}" \
    -de m50-pmu-rev-e.dsn -do m50-pmu-rev-e.ses -mp 40 -mt 0 > fr19.log 2>&1 || true
test -f m50-pmu-rev-e.ses
python3 make_board.py finish
