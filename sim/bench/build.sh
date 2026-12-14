#!/bin/sh
# Builds the virtual bench: the firmware (unchanged sources from firmware/pmu_rev_e) as libfw.so, the board model as bench.
# Retries a few times if the firmware is mid-edit and does not compile.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
FWSRC="$ROOT/firmware/pmu_rev_e"
OUT="$HERE/build"
CXX="g++ -std=gnu++17 -O1 -g -Wall -Wno-unused-variable -Wno-unused-function"
for try in 1 2 3 4 5; do
  rm -rf "$OUT" && mkdir -p "$OUT/fw"
  cp "$FWSRC"/*.h "$FWSRC"/*.cpp "$FWSRC"/*.inc "$OUT/fw/" 2>/dev/null
  cp "$FWSRC/pmu_rev_e.ino" "$OUT/fw/fw_main.cpp"
  rm -f "$OUT/fw/web.cpp" "$OUT/fw/logger.cpp"           # Wi-Fi page and SD log: stubbed in fw_glue.cpp
  ( cd "$FWSRC" && find . -maxdepth 1 -type f \( -name '*.h' -o -name '*.cpp' -o -name '*.ino' \) -exec sha1sum {} + | sort -k2 ) > "$OUT/fw_sources.sha1"
  if $CXX -fPIC -shared -fno-gnu-unique -I"$HERE/mock" -I"$OUT/fw" "$OUT"/fw/*.cpp "$HERE/fw_glue.cpp" -o "$OUT/libfw.so" 2> "$OUT/fw_build.log" &&
     $CXX -rdynamic -I"$HERE/mock" -I"$OUT/fw" -I"$HERE" "$HERE/hw.cpp" "$HERE/bench.cpp" -ldl -o "$OUT/bench" 2> "$OUT/bench_build.log"; then
    grep -c "warning" "$OUT/fw_build.log" | sed 's/^/firmware compile warnings: /'
    exit 0
  fi
  echo "build attempt $try failed (firmware may be mid-edit):"; tail -5 "$OUT/fw_build.log" "$OUT/bench_build.log" 2>/dev/null
  [ "$try" -lt 5 ] && sleep 60
done
exit 1
