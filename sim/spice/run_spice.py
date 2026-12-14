"""Layer 3: analog checks of the rev F front ends with ngspice. Component values come from hw/pmu-rev-f/design.py.
Run: python3 sim/spice/run_spice.py      (writes the netlists and logs to sim/spice/out/, prints PASS/FAIL)

Models are generic (see MODELS below): they show whether a circuit works and roughly how much margin it has,
not exact datasheet numbers."""
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "hw", "pmu-rev-f"))
cwd = os.getcwd()
os.chdir(os.path.join(ROOT, "hw", "pmu-rev-f"))
import design as D  # noqa: E402
os.chdir(cwd)

OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
RESULTS = []
ROWS = []


def ok(cond, what):
    RESULTS.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + what)
    ROWS.append(("PASS" if cond else "FAIL", what))


def val(ref):
    v = D.PARTS[ref]["value"].split()[0]
    m = re.match(r"([0-9.]+)\s*([pnumkM]?)", v.replace("u", "u"))
    mult = {"": 1, "p": 1e-12, "n": 1e-9, "u": 1e-6, "m": 1e-3, "k": 1e3, "M": 1e6}[m.group(2)]
    return float(m.group(1)) * mult


MODELS = """
.model BAT54 D(IS=5e-8 N=1.02 RS=2 CJO=10p BV=30 IBV=1u)
.model ESD D(IS=1e-14 N=1 RS=10)
.model Z15 D(IS=1e-14 N=1 RS=5 BV=15 IBV=5m)
.model SMBJ58A D(IS=1e-12 N=1.5 RS=4.6 BV=64.4 IBV=1m)
.model B5819 D(IS=3e-6 N=1.1 RS=0.05)
.model IRFR120N VDMOS(nchan Rd=0.12 Rs=0.05 Vto=3.0 Kp=5 Cgdmax=250p Cgdmin=25p Cgs=380p Cjo=250p Is=1e-10 Rb=0.02 BV=100 IBV=250u)
.model BSS138 VDMOS(nchan Rd=0.6 Rs=0.3 Vto=1.3 Kp=0.6 Cgdmax=10p Cgdmin=2p Cgs=27p Cjo=12p Is=1e-12 BV=50)
.model SW SW(Ron=1 Roff=1G Vt=0.5 Vh=0.05)
"""

if not shutil.which("ngspice"):
    print("SKIP ngspice not installed (apt-get install -y ngspice): analog layer not run")
    sys.exit(0)


def spice(name, body, ctrl):
    path = os.path.join(OUT, name + ".cir")
    with open(path, "w") as f:
        f.write(f"* {name}\n{MODELS}\n{body}\n.control\n{ctrl}\n.endc\n.end\n")
    r = subprocess.run(["ngspice", "-b", path], capture_output=True, text=True, timeout=300)
    log = r.stdout + r.stderr
    open(os.path.join(OUT, name + ".log"), "w").write(log)
    vals = {}
    for m in re.finditer(r"^RES (\S+) ([-+0-9.eE]+)", log, re.M):
        vals[m.group(1)] = float(m.group(2))
    for m in re.finditer(r"^(\w+)\s*=\s*([-+0-9.eE]+)", log, re.M):
        vals.setdefault(m.group(1).lower(), float(m.group(2)))
    return vals


def echo(*names):
    return "\n".join(f"echo RES {n} $&{n}" for n in names)


# ------------------------------------------------------------------ 1. IN1-7 / tach input divider + clamp
print("== 1. IN divider (22k / 4.7k / 10 nF / BAT54S) at 0, 12, 18, -12 V")
R1, R2 = val("R3031"), val("R3032")
for vin in (0, 12, 18, -12):
    body = f"""
V3 v33 0 3.3
VIN in 0 {vin}
R1 in sen {R1}
R2 sen 0 {R2}
C1 sen 0 {val('C3031')}
DA 0 sen BAT54
DK sen v33 BAT54
DE1 sen v33 ESD
DE2 0 sen ESD
"""
    v = spice(f"in_divider_{vin:+d}V".replace("+", "p").replace("-", "m"), body,
              "op\nlet vsen=v(sen)\nlet iclamp=abs(i(V3))\n" + echo("vsen", "iclamp"))
    lim_hi, lim_lo = 3.3 + 0.35, -0.35
    ok(lim_lo <= v["vsen"] <= lim_hi,
       f"IN at {vin:+d} V: ESP32 pin {v['vsen']:.3f} V (allowed {lim_lo} .. {lim_hi} V), current into the 3V3 rail {v['iclamp'] * 1e3:.3f} mA")
# tach logic level: the M50 tach output swings to battery voltage
T1, T2 = val("R3001"), val("R3002")      # the tach channel's own divider (rev F: 22k / 6.8k)
for vin in (12.0, 14.0):
    vp = vin * T2 / (T1 + T2)
    ok(vp >= 0.75 * 3.3, f"tach high at {vin:.0f} V gives {vp:.2f} V on IO21; ESP32-S3 VIH(min) = 0.75 x 3.3 = 2.48 V")

# ------------------------------------------------------------------ 2. 0-5 V sensor input with 12 V on it
print("== 2. sensor input (10k / 18k / 100 nF into ADS1115, no clamp) with 12 V applied")
body = f"""
VDD vdd 0 3.3
VIN ain 0 12
R1 ain an {val('R2001')}
R2 an 0 {val('R2101')}
C1 an 0 {val('C2001')}
DE1 an vdd ESD
DE2 0 an ESD
"""
v = spice("sensor_12V", body, "op\nlet van=v(an)\nlet iesd=-i(VDD)\n" + echo("van", "iesd"))
ok(abs(v["iesd"]) < 10e-3, f"12 V on a sensor pin: ADS1115 input {v['van']:.2f} V, {abs(v['iesd']) * 1e3:.2f} mA through its ESD diode (abs max 10 mA)")
ok(v["van"] <= 3.3 + 0.3, f"12 V on a sensor pin: ADS1115 input {v['van']:.2f} V vs abs max VDD + 0.3 = 3.6 V "
   "(above it the other 3 channels of that ADC read wrong; no clamp on AN1-8)")
v5 = 5.0 * val("R2101") / (val("R2001") + val("R2101"))
ok(v5 < 4.096, f"5.0 V sensor gives {v5:.3f} V at the ADS1115 (FSR 4.096 V, firmware AIN_SCALE 28/18)")

# ------------------------------------------------------------------ 3. VR wheel-speed conditioning
print(f"== 3. wheel speed: VR sensor -> {val('R61')/1e3:g}k / 1 nF / BAT54S -> LM2903 (threshold R37/R38), 1M hysteresis")
vth = 3.3 * val("R38") / (val("R37") + val("R38"))
for amp, f in ((0.3, 20.0), (50.0, 2000.0)):
    per = 1 / f
    body = f"""
V33 v33 0 3.3
V5 v5 0 5
R37 v33 vth {val('R37')}
R38 vth 0 {val('R38')}
VS src 0 SIN(0 {amp} {f})
RC src ws 1200
R6 ws wsp {val('R61')}
C6 wsp 0 {val('C61')}
DA 0 wsp BAT54
DK wsp v33 BAT54
R7 out wsp {val('R71')}
R8 v33 out {val('R81')}
* LM2903: open collector, pulls OUT low when V(+) < V(-)
BCMP x 0 V=0.5 + 0.5 * tanh((v(vth) - v(wsp)) * 2000)
SOUT out 0 x 0 SW
"""
    name = f"vr_{amp:g}V_{f:g}Hz".replace(".", "p")
    ctrl = f"""tran {per / 400} {per * 6} 0 {per / 400}
meas tran nfall TRIG v(out) VAL=1.65 FALL=1 TARG v(out) VAL=1.65 FALL=5
meas tran vmin MIN v(wsp) from={per}
meas tran vmax MAX v(wsp) from={per}
meas tran imax MAX i(V33) from={per}
""" + echo("nfall", "vmin", "vmax")
    v = spice(name, body, ctrl)
    period = v.get("nfall", 0) / 4
    ok(abs(period - per) / per < 0.05, f"VR {amp:g} V peak at {f:g} Hz: one clean falling edge per tooth (period {period * 1e3:.3f} ms, expected {per * 1e3:.3f} ms)")
    ok(v["vmin"] >= -0.3, f"VR {amp:g} V peak: LM2903 input min {v['vmin']:.3f} V (abs max -0.3 V; below it the output can glitch)")
    ok(v["vmax"] <= 5.0, f"VR {amp:g} V peak: LM2903 input max {v['vmax']:.3f} V (supply 5 V); clamp current into +3V3 up to {(amp - 3.6) / val('R61') * 1e3 if amp > 3.6 else 0:.1f} mA per channel")
print(f"   (threshold VTH = {vth * 1000:.1f} mV)")

# ------------------------------------------------------------------ 4. injector cut MOSFET
print("== 4. injector cut: IRFR120N in series with the injector, SMBJ58A clamp, cut in the middle of a pulse")
body = f"""
VB vb 0 14
VL vin 0 13.6
LINJ vb a 2.5m
RINJ a inj 12
M1 inj g dme IRFR120N
D4 0 inj SMBJ58A
R4 vin g {val('R41')}
D5 0 g Z15
M2 g cut 0 BSS138
R5 cut 0 {val('R51')}
VCUT cutd 0 PULSE(0 3.3 2m 1u 1u 30m 40m)
RCUT cutd cut 100
* DME low-side driver: on 0-4 ms, with its own ~70 V clamp
VDME dg 0 PULSE(0 5 0 1u 1u 4m 20m)
SD dme 0 dg 0 SW
DDME 0 dme Z70
.model Z70 D(IS=1e-14 BV=70 IBV=1m RS=2)
"""
ctrl = """tran 0.5u 8m 0 0.5u
let vds = v(inj) - v(dme)
let vgs = v(g) - v(dme)
meas tran vds_max MAX vds
meas tran vinj_max MAX v(inj)
meas tran vgs_max MAX vgs
meas tran i_on FIND i(LINJ) AT=1.9m
meas tran i_after FIND i(LINJ) AT=2.5m
""" + echo("vds_max", "vinj_max", "vgs_max", "i_on", "i_after")
v = spice("injector_cut", body, ctrl)
ok(v["i_on"] > 0.5, f"injector on through the MOSFET: {v['i_on']:.2f} A before the cut")
ok(abs(v["i_after"]) < 0.02, f"cut mid-pulse: injector current {abs(v['i_after']) * 1e3:.1f} mA 0.5 ms later (injector closes)")
ok(v["vds_max"] < 100, f"MOSFET Vds peak {v['vds_max']:.1f} V (IRFR120N 100 V; SMBJ58A clamps the injector side)")
ok(v["vgs_max"] < 20, f"MOSFET Vgs peak {v['vgs_max']:.1f} V (max 20 V, BZT52C15 clamp)")
body2 = body.replace("PULSE(0 3.3 2m 1u 1u 30m 40m)", "0")
v2 = spice("injector_normal", body2, """tran 0.5u 8m 0 0.5u
meas tran vinj_max MAX v(inj)
meas tran i_on FIND i(LINJ) AT=3.9m
meas tran t_close WHEN i(LINJ)=0.05 FALL=1
""" + echo("vinj_max", "i_on", "t_close"))
ok(v2["i_on"] > 0.9, f"no cut: injector reaches {v2['i_on']:.2f} A (series MOSFET drop is small)")
ok(v2["vinj_max"] < 100, f"no cut, DME switches off: spike {v2['vinj_max']:.1f} V on the injector line; closes {(v2['t_close'] - 4e-3) * 1e6:.0f} us after the DME driver")

# ------------------------------------------------------------------ 5. sleep: BUCK_OFF level
print("== 5. sleep circuit: BUCK_OFF (LM2596 ON/OFF) vs PWR_HOLD / IGN_Q / start button")
rows = []
for vin in (9.0, 12.0, 14.4, 30.0):
    for state in ("asleep", "hold", "ignition", "start"):
        for pin_load, lname in ((500e3, "typ"), (167e3, "max")):
            body = f"""
VL vlog 0 {vin - 0.4}
R70 vlog bo {val('R70')}
D70 0 bo Z15
RON bo 0 {pin_load}
* PWR_HOLD and IGN_Q FETs
SH bo 0 h 0 SW
VH h 0 {1 if state == 'hold' else 0}
SI bo 0 ig 0 SW
VI ig 0 {1 if state == 'ignition' else 0}
* D71 to INPUT3; INPUT3 -> 22k -> SEN3 -> 4.7k, clamp to the (unpowered) 3V3 rail
D71 bo in3 B5819
R1 in3 sen {R1}
R2 sen 0 {R2}
DK sen v33 BAT54
R33 v33 0 1k
SS in3 0 s 0 SW
VS s 0 {1 if state == 'start' else 0}
"""
            v = spice(f"sleep_{vin:g}V_{state}_{lname}".replace(".", "p"), body, "op\nlet vbo=v(bo)\n" + echo("vbo"))
            rows.append((vin, state, lname, v["vbo"]))
for vin, state, lname, vbo in rows:
    if state == "asleep":
        ok(2.0 <= vbo <= 25, f"{vin:4.1f} V asleep ({lname} ON/OFF current): BUCK_OFF {vbo:.2f} V (must be >= 2.0 V for OFF, <= 25 V abs max)")
    else:
        ok(vbo <= 0.6, f"{vin:4.1f} V {state:8s} ({lname}): BUCK_OFF {vbo:.2f} V (must be <= 0.6 V for ON)")

# ------------------------------------------------------------------ 6. current-sense scaling
print("== 6. current sense: IS -> R10 1.2k -> R11 4.7k -> ESP32 IO1 (kILIS placeholder 22700)")
for amps in (1, 10, 21):
    body = f"""
V33 v33 0 3.3
IIS 0 isb DC {amps / 22700}
R10 isb 0 {val('R10')}
R11 isb adc {val('R11')}
C13 adc 0 {val('C13')}
DE1 adc v33 ESD
DE2 0 adc ESD
"""
    v = spice(f"isense_{amps}A", body, "op\nlet vadc=v(adc)\n" + echo("vadc"))
    fw = v["vadc"] / 1200 * 22700
    ok(abs(fw - amps) / amps < 0.01, f"{amps:2d} A: ADC {v['vadc'] * 1000:.1f} mV -> firmware {fw:.2f} A")
print(f"   full scale at the 3.1 V ADC limit: {3.1 / 1200 * 22700:.1f} A; 1 LSB (~0.8 mV) = {0.0008 / 1200 * 22700 * 1000:.0f} mA")
body = """
V33 v33 0 3.3
IIS 0 isb DC 6m
R10 isb 0 1200
R11 isb adc 4700
DE1 adc v33 ESD
DE2 0 adc ESD
"""
v = spice("isense_fault", body, "op\nlet vadc=v(adc)\nlet iinj=abs(i(V33))\n" + echo("vadc", "iinj"))
ok(v["vadc"] <= 3.6, f"switch fault (IS ~6 mA -> 7.2 V on IS_BUS): ESP32 IO1 at {v['vadc']:.2f} V (abs max 3.6 V), "
   f"{v['iinj'] * 1e3:.2f} mA into its ESD diode through R11; no clamp on ADC_IS")

with open(os.path.join(OUT, "results.md"), "w") as f:
    f.write("| Result | Check |\n|---|---|\n")
    for r, w in ROWS:
        f.write(f"| {r} | {w} |\n")
n = sum(RESULTS)
print(f"\nSPICE: {n} passed, {len(RESULTS) - n} failed")
sys.exit(0 if n == len(RESULTS) else 1)
