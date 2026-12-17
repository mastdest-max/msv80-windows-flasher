"""Writes scenarios.txt: every output (5-18) x every source with its options, driven through ignition, engine,
coolant, inputs, manual requests, timing, board overheating and the kill switch; then random settings posts."""
import random
random.seed(20261214)
L = []
add = L.append
STIM = """ign 0
rpm 0
clt 25
kill 0
temp 25
fanov 0
in 0 0
in 1 0
in 5 0
in 6 0
ain 0 0.5
ain 4 0.5
dump
req {k} 1
step 20
dump
req {k} 0
step 20
dump
ign 1
step 15
dump
req 4 1
step 10
dump
in 0 1
in 1 1
in 5 1
in 6 1
ain 0 3.0
ain 4 4.0
step 10
dump
rpm 800
step 10
dump
clt 91
step 5
dump
clt 95
step 5
dump
clt 89
step 5
dump
clt 86
step 5
dump
clt nan
step 5
dump
clt 80
req {k} 1
step 7
dump
step 300
dump
step 333
dump
step 1000
dump
fanov 1
step 10
dump
fanov 0
temp 105
step 10
dump
temp 93
step 10
dump
temp 89
step 10
dump
kill 1
step 10
dump
kill 0
step 10
dump
in 0 0
in 1 0
ain 0 0.5
step 10
dump
req {k} 0
req 4 0
ign 0
rpm 0
step 10
dump"""
variants = []
for k in range(4, 18):
    base = 0x0100 + k * 16
    v = [(0, 0, 0, 0), (0, 0, 1, 0), (1, 0, 0, 0), (2, 0, 0, 0), (2, 0, 1, 0), (4, 0, 0, 0), (6, 0, 0, 0), (6, 0, 0, 1),
         (5, 90, 0, 0), (5, 90, 1, 1), (5, 20, 0, 0), (7, 1, 0, 0), (7, 5, 1, 0), (7, k + 1, 0, 0), (7, 17, 0, 0), (8, 95, 0, 0)]
    v += [(3, n, o, i) for n in (1, 2, 6, 7, 8, 12, 16) for (o, i) in ((0, 0), (1, 1))]
    for n, (src, param, orq, inv) in enumerate(v):
        opts = {1: param, 2: orq, 3: inv, 9: 3 if src != 8 else 4}
        if n % 4 == 1: opts[7] = 15                       # flash 1.5 Hz
        if n % 5 == 2: opts[5], opts[6] = 50, 300         # PWM 50 %, soft start 300 ms
        if src == 7: opts[8] = 500 if n % 2 else 0        # follow delay
        args = "&".join(f"p{base + f}={val}" for f, val in opts.items()) + f"&p{base}={src}"
        add(f"# output {k + 1} source {src} param {param} orRequest {orq} invert {inv}")
        add("defaults")
        add(f"post {args}")
        add(STIM.format(k=k))
# fine timing: fan stage 1/2 hand-over, flash, soft start and follow delay, snapshot every 25 ms
fine = lambda n: "\n".join(["step 25\ndump"] * n)
add("defaults")
add("ign 1\nrpm 900\nkill 0\ntemp 25\nclt 85\nstep 50\ndump")
for c in (93, 101, 105, 99, 95, 91, 87, 101, 85, "nan", 99, 80):
    add(f"clt {c}")
    add(fine(14))
for k, opts in ((5, "p341=15&p336=2"), (6, "p357=40&p358=600&p352=2"), (8, "p385=6&p392=275&p384=7"), (9, "p401=1&p408=125&p400=7")):
    add("rpm 0\nstep 10")
    add(f"post {opts}")
    add("post p1=4600&p3=95")
    add("rpm 900\nign 0\nstep 50\ndump\nreq 5 1\nign 1")
    add(fine(40))
    add("ign 0")
    add(fine(6))
# rev G / input module: output 6 on CAN input module input 1 (config input 31), output 7 on rev G IN8 (input 16,
# never on a rev F board); the module's inputs only count while it is online
add("defaults\nign 0\nrpm 0\nkill 0\ntemp 25\nclt 80\nstep 20")
add("post p336=3&p337=31&p352=3&p353=16")
add("ign 1\nstep 20\ndump\nmod 0 1\nstep 20\ndump\nmodon 1\nstep 20\ndump\ninx 0 1\nstep 20\ndump\nmod 0 0\nstep 20\ndump")
add("mod 0 1\nstep 20\ndump\nmodon 0\nstep 20\ndump\nmodon 1\nmod 15 1\nstep 20\ndump")
add("post p336=3&p337=46")
add("step 20\ndump\nmodon 0\nmod 0 0\nmod 15 0\ninx 0 0\nign 0\nstep 20\ndump")
# follow delay boundary at 5 ms resolution: output 10 follows output 7 (with ignition, steady) after 100 ms
add("defaults\nign 0\nrpm 0\nkill 0\ntemp 25\nclt 80\nstep 20")
add("post p352=2")                                       # output 7 (AUX2): with ignition
add("post p401=7&p408=100&p407=0&p400=7")   # output 10: follow output 7 after 100 ms
add("step 20\ndump\nign 1")
add("\n".join(["step 5\ndump"] * 50))
add("ign 0")
add("\n".join(["step 5\ndump"] * 6))
# built-in input jobs: start button (ignition, cranking, switch-off), fan button, launch and flat shift (switch and
# CAN button), shift light, sleep; snapshots every 25 ms around each event
def ev(*cmds, n=8, dt=25):
    add("\n".join(cmds))
    add("\n".join([f"step {dt}\ndump"] * n))
add("defaults\nign 0\nrpm 0\nkill 0\ntemp 25\nclt 85\nclutch 0\narm 0\nstart 0\nfanbtn 0\nkmh 0\ntps 0\nstep 100\ndump")
ev("start 1", n=6); ev("start 0", n=4)                                   # press: ignition on
ev("start 1", n=12); ev("start 0", n=4)                                  # hold without clutch: no crank, 1 s -> off
ev("start 1", n=4); ev("start 0", n=4)                                   # on again
ev("clutch 1", "start 1", n=10); ev("rpm 350", n=4); ev("rpm 850", n=10) # crank, catch, keep holding: no switch-off
ev("start 0", "clutch 0", n=4)
ev("start 1", n=50); ev("start 0", n=4)                                  # engine running: hold 1 s -> off
ev("rpm 0", n=2)
ev("start 1", n=4); ev("start 0", n=2)                                   # on
ev("clutch 1", "start 1", n=240, dt=25); ev("start 0", "clutch 0", n=4)  # crank 6 s without catching: 5 s limit
ev("fanbtn 1", n=4); ev("fanbtn 0", n=4); ev("fanbtn 1", n=4); ev("fanbtn 0", n=4)
ev("fanbtn 1", "step 20", "fanbtn 0", n=4)                              # 20 ms blip: debounced away
# launch with the switch
ev("rpm 900", "clutch 1", "arm 1", "kmh 0", n=4)
for r in (1400, 1600, 3000, 4400, 4520, 4700, 4900, 5200, 5600, 6200, 7000, 4300, 4100, 4600):
    ev(f"rpm {r}", n=6, dt=15)
ev("kmh 6", n=4); ev("kmh 0", n=4); ev("clutch 0", n=4); ev("clutch 1", n=4)
ev("rpm 5000", n=700, dt=25)                                             # held over 15 s: released
ev("arm 0", "rpm 4800", n=4)
# launch with the CAN button: frames every 100 ms, then they stop
for i in range(12):
    ev("canbtn 1", n=4, dt=25)
ev("step 1", n=20, dt=25)
ev("canbtn 1", n=2); ev("canbtn 0", n=4)
ev("lrpm 3500", "canbtn 1", "rpm 4200", n=8, dt=20)
ev("canbtn 0", "clutch 0", n=4)
# flat shift: moving, clutch in, throttle over 80 %
ev("kmh 60", "tps 95", "rpm 6100", n=4); ev("clutch 1", n=10, dt=15); ev("rpm 6400", n=10, dt=15); ev("tps 50", n=4); ev("clutch 0", n=4)
ev("kmh 10", "clutch 1", "tps 95", n=4); ev("clutch 0", "kmh 0", "tps 0", n=4)
# shift light: at the shift rpm, and flashing 300 rpm over
ev("rpm 6250", n=10, dt=50); ev("rpm 6650", n=20, dt=50); ev("rpm 900", n=4)
# kill while the start button is held
ev("kill 1", "start 1", n=8); ev("start 0", "kill 0", n=4)
# sleep: ignition off and nothing happening for the sleep time, then a start press wakes it
ev("start 1", n=50); ev("start 0", "rpm 0", n=4)
add("step 600000\ndump\nstep 5000\ndump")
ev("start 1", n=6); ev("start 0", n=4)
# settings validation: random single and multi-field posts
ids = list(range(1, 14)) + [0x0100 + k * 16 + f for k in range(18) for f in range(10)] + [0x0400 + i * 16 + f for i in range(46) for f in range(7)]
add("defaults")
for n in range(1500):
    if n % 50 == 0: add("defaults")
    fields = []
    for _ in range(random.choice((1, 1, 2, 3))):
        i = random.choice(ids)
        val = random.choice((random.randint(-5, 140), random.randint(0, 9000), random.randint(-40000, 70000), 0, 1, 2, 3, 8, 9, 15, 16, 100, 101, 5000, 5001, 30000, 30001))
        fields.append(f"p{i}={val}")
    if n % 7 == 0: fields.append(f"no{random.randint(0, 17)}=Name%20{n}xxxxxxxx")
    add("post " + "&".join(fields))
    if n % 25 == 0:
        add("ign 1\nrpm 900\nclt 93\nstep 50\ndump\nign 0\nrpm 0\nstep 20\ndump")
open("scenarios.txt", "w").write("\n".join(L) + "\n")
print(sum(1 for x in L for y in x.split("\n") if y == "dump"), "dumps,", sum(1 for x in L if x.startswith("post")), "posts")
