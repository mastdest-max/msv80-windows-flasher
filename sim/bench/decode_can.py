"""Decodes the virtual bench's CAN capture with out/m50-can.dbc (python cantools) and checks it.
Run: python3 sim/bench/decode_can.py sim/bench/build/can.log   (writes can_decoded.log next to the capture)"""
import collections
import os
import sys

import cantools

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
db = cantools.database.load_file(os.path.join(ROOT, "out", "m50-can.dbc"))
log = sys.argv[1]
frames = []
for line in open(log):
    p = line.split()
    t, bus, fid, n = float(p[0]), int(p[1]), int(p[2], 16), int(p[3])
    frames.append((t, bus, fid, bytes(int(x, 16) for x in p[4:4 + n])))

res = []
def ok(c, what):
    res.append(bool(c))
    print(("PASS " if c else "FAIL ") + what)

count = collections.Counter()
unknown = collections.Counter()
badlen = collections.Counter()
errors = collections.Counter()
with open(os.path.join(os.path.dirname(log), "can_decoded.log"), "w") as out:
    for t, bus, fid, data in frames:
        count[(bus, fid)] += 1
        try:
            msg = db.get_message_by_frame_id(fid)
        except KeyError:
            unknown[fid] += 1
            continue
        if len(data) != msg.length:
            badlen[(fid, len(data), msg.length)] += 1
        try:
            sig = msg.decode(data, decode_choices=False)
            out.write(f"{t:10.4f} can{bus} {msg.name:22s} " + " ".join(f"{k}={v:g}" if isinstance(v, (int, float)) else f"{k}={v}" for k, v in sig.items()) + "\n")
        except Exception as e:  # noqa: BLE001
            errors[(fid, str(e)[:60])] += 1

print(f"{len(frames)} frames captured, {len(count)} bus/id pairs")
ok(not unknown, "every transmitted id is in m50-can.dbc" + (f" - unknown: {dict((hex(k), v) for k, v in unknown.items())}" if unknown else ""))
ok(not badlen, "every frame length matches the DBC" + (f" - {dict(badlen)}" if badlen else ""))
ok(not errors, "every frame decodes" + (f" - {dict(errors)}" if errors else ""))
ids1 = {i for b, i in count if b == 1}
ids2 = {i for b, i in count if b == 2}
ok(ids1 == ids2, f"CAN1 and CAN2 carry the same {len(ids1)} messages" + (f" - only CAN1 {sorted(map(hex, ids1 - ids2))}, only CAN2 {sorted(map(hex, ids2 - ids1))}" if ids1 != ids2 else ""))
tx_msgs = {m.frame_id for m in db.messages if "POWERBOX" in m.senders}
ok(tx_msgs <= ids1, "every PMU message in the DBC was sent" + (f" - never sent: {sorted(map(hex, tx_msgs - ids1))}" if not tx_msgs <= ids1 else ""))

# decoded values against what the scenarios did
dec = collections.defaultdict(list)
for t, bus, fid, data in frames:
    if bus == 1 and fid in (0x100, 0x201, 0x210, 0x221, 0x102, 0x106):
        dec[fid].append((t, db.decode_message(fid, data, decode_choices=False)))
def sig(fid, name):
    return [v[name] for _, v in dec[fid] if name in v]
rpm = sig(0x100, next(s.name for s in db.get_message_by_frame_id(0x100).signals if "rpm" in s.name.lower()))
idle = collections.Counter(r for r in rpm if 0 < r < 2000).most_common(1)
ok(idle and 845 <= idle[0][0] <= 855, f"PMU_Status rpm: most common running value {idle[0][0] if idle else None} rpm (engine idles at 850)")
ok(max(rpm) >= 4700, f"PMU_Status rpm follows the engine up to the 6500 rpm DME limit (max {max(rpm)})")
imu = db.get_message_by_frame_id(0x210)
z = [v for s in imu.signals if s.name.lower().endswith("z") or "accz" in s.name.lower() for v in sig(0x210, s.name)]
ok(z and abs(max(z) - 1.0) < 0.01, f"Chassis_IMU Z acceleration decodes to {max(z) if z else None} g")
gps = db.get_message_by_frame_id(0x221)
sats = [v for s in gps.signals if "sat" in s.name.lower() for v in sig(0x221, s.name)]
ok(sats and max(sats) == 14, f"Chassis_GPS_Motion satellites decode to {max(sats) if sats else None}")
n = sum(res)
print(f"\nCAN decode: {n} passed, {len(res) - n} failed")
sys.exit(0 if n == len(res) else 1)
