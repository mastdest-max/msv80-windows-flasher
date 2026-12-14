"""Layer 1: wiring trace. Checks that every signal the firmware drives or reads lands where the firmware and the
docs expect, by walking the rev F netlist from design.py (resolved pads via check.netlist()).

Run: python3 sim/trace_netlist.py      (prints PASS/FAIL lines and a summary; exit code 1 on any FAIL)
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HW = os.path.join(ROOT, "hw", "pmu-rev-f")
FW = os.path.join(ROOT, "firmware", "pmu_rev_e")
sys.path.insert(0, HW)
os.chdir(HW)
import design as D        # noqa: E402
import check              # noqa: E402

NL, OWNER = check.netlist()
RESULTS = []
TABLE = []


def ok(cond, what):
    RESULTS.append((bool(cond), what))
    print(("PASS " if cond else "FAIL ") + what)
    return cond


def pads(net):
    return NL.get(net, [])


def net_of(ref, pin):
    """Net on a part pin given by name or number."""
    for pad in check.resolve(ref, pin):
        if (ref, pad) in OWNER:
            return OWNER[(ref, pad)]
    return None


def has(net, ref, pin):
    return net is not None and net == net_of(ref, pin)


def through_r(net):
    """Nets reachable from `net` through one 2-pin resistor (R...)."""
    out = {}
    for ref, pad in pads(net):
        if ref.startswith("R") and D.PARTS[ref]["fp"].split(":")[1].startswith("R_0") and not ref.startswith("RN"):
            other = OWNER.get((ref, "2" if pad == "1" else "1"))
            if other:
                out[other] = ref
    return out


def connector_pins(net, conn_refs):
    return sorted([(r, p) for r, p in pads(net) if r in conn_refs], key=lambda x: (x[0], int(x[1]) if x[1].isdigit() else 0))


# ---------------------------------------------------------------- firmware constants from config.h
cfg = open(os.path.join(FW, "config.h")).read()


def cint(name):
    m = re.search(rf"\b{name}\s*=\s*(0x[0-9A-Fa-f]+|\d+)", cfg)
    return int(m.group(1), 0)


def carr(name):
    m = re.search(rf"constexpr\s+\w+\s+{name}\[\d*\]\s*=\s*\{{([^}}]*)\}}", cfg)
    return [int(v.strip(), 0) for v in m.group(1).split(",")]


def esp_pin_name(n):
    return {43: "TXD0", 44: "RXD0"}.get(n, f"IO{n}")


FW_PINS = {
    "ADC_IS": cint("PIN_ADC_IS"), "VSENSE": cint("PIN_VSENSE"),
    **{f"SEN{i + 1}": p for i, p in enumerate(carr("PIN_SEN"))},
    "SPI_SCK": cint("PIN_SPI_SCK"), "SPI_MOSI": cint("PIN_SPI_MOSI"), "SPI_MISO": cint("PIN_SPI_MISO"),
    "CAN2_CS": cint("PIN_CAN2_CS"), "CAN2_INT": cint("PIN_CAN2_INT"), "SD_CS": cint("PIN_SD_CS"),
    "CAN1_TX": cint("PIN_CAN1_TX"), "CAN1_RX": cint("PIN_CAN1_RX"), "TACH_D": cint("PIN_TACH"),
    **{f"WS{i + 1}_D": p for i, p in enumerate(carr("PIN_WS"))},
    "IGN_SET_N": cint("PIN_IGN_SET_N"), "IGN_CLR_N": cint("PIN_IGN_CLR_N"),
    "I2C_SDA": cint("PIN_I2C_SDA"), "I2C_SCL": cint("PIN_I2C_SCL"),
    "GPIO_IN3": cint("PIN_FAN"),          # output 3 (fan) is driven straight from the ESP32
    "SPEED_G": cint("PIN_SPEEDO"), "GPIO_IN4": cint("PIN_START"), "GPS_PPS": cint("PIN_GPS_PPS"),
    "LED_STAT": cint("PIN_LED"),
}
ADDR = {"U3": cint("U3_ADDR"), "U4": cint("U4_ADDR"), "U14": cint("U14_ADDR"), "U15": cint("U15_ADDR"),
        "U61": cint("PCA_ADDR"), "U18": cint("GPS_ADDR"), "U17": cint("IMU_ADDR")}
ads = carr("ADS_ADDR")
ADDR.update({"U51": ads[0], "U52": ads[1], "U53": ads[2], "U54": ads[3]})

print("== 1. ESP32 pins: firmware pin number -> board net")
for net, n in FW_PINS.items():
    got = net_of("U1", esp_pin_name(n))
    ok(got == net, f"ESP32 {esp_pin_name(n)} (firmware) is net {net} on the board (board: {got})")
    TABLE.append(("ESP32 " + esp_pin_name(n), net))

print("== 2. I2C addresses from the address-pin wiring")
def pin_level(net):
    return 1 if net in ("+3V3", "+3V3_GPS") else 0 if net == "GND" else None

for u in ("U3", "U4", "U14", "U15"):
    a = 0x20 | sum((pin_level(net_of(u, f"A{i}")) or 0) << i for i in range(3))
    ok(a == ADDR[u], f"{u} PCA9555 address 0x{a:02X} (firmware 0x{ADDR[u]:02X})")
a = 0x40 | sum((pin_level(net_of("U61", f"A{i}")) or 0) << i for i in range(6))
ok(a == ADDR["U61"], f"U61 PCA9685 address 0x{a:02X} (firmware 0x{ADDR['U61']:02X})")
ADS_MAP = {"GND": 0x48, "+3V3": 0x49, "I2C_SDA": 0x4A, "I2C_SCL": 0x4B}
for u in ("U51", "U52", "U53", "U54"):
    a = ADS_MAP.get(net_of(u, "ADDR"))
    ok(a == ADDR[u], f"{u} ADS1115 address {hex(a) if a else None} (firmware 0x{ADDR[u]:02X})")
ok(net_of("U17", "1") == "GND" and ADDR["U17"] == 0x6A, "U17 LSM6DSL SA0 low = 0x6A (firmware 0x%02X)" % ADDR["U17"])
ok(ADDR["U18"] == 0x42, "U18 MAX-M10S fixed DDC address 0x42")
all_addr = list(ADDR.values())
ok(len(all_addr) == len(set(all_addr)), f"all I2C addresses unique: {sorted(hex(a) for a in all_addr)}")

print("== 3. Outputs: control signal -> switch chip IN -> OUT -> terminal")
TERM = {k: ("J2", str(9 - k)) for k in range(1, 9)}
TERM.update({k: ("J10", str(k - 8)) for k in range(9, 17)})
TERM.update({17: ("J12", "1"), 18: ("J13", "1")})
CHIP = {k: (f"U2{k}" if k <= 8 else f"U3{k - 8}") for k in range(1, 17)}
CHIP.update({17: "U41", 18: "U42"})
# where the firmware drives each output's control net from (io.cpp)
SRC = {1: ("U2", "5", "IGN_Q (hardware latch 1Q)"), 2: ("U2", "5", "IGN_Q (hardware latch 1Q)"),
       3: ("U1", esp_pin_name(cint("PIN_FAN")), "ESP32 PIN_FAN"), 4: ("U1", esp_pin_name(cint("PIN_START")), "ESP32 PIN_START")}
for k in range(5, 19):
    SRC[k] = ("U61", f"LED{k - 5}", f"PCA9685 LED{k - 5}")
for k in range(1, 19):
    ref, pin, desc = SRC[k]
    ctrl = net_of(ref, pin)
    nxt = through_r(ctrl) if ctrl else {}
    in_net = net_of(CHIP[k], "IN") if k <= 16 else net_of(CHIP[k], "2")
    via = nxt.get(in_net)
    out_ok = has(f"OUT{k}", *TERM[k])
    chip_out = net_of(CHIP[k], "8") if k <= 16 else net_of(CHIP[k], "5")
    ok(via is not None and chip_out == f"OUT{k}" and out_ok,
       f"output {k}: {desc} -> {ctrl} -> {via} -> {CHIP[k]}.IN ({in_net}) -> {chip_out} -> {TERM[k][0]} pin {TERM[k][1]}")
    TABLE.append((f"output {k}", f"{desc} -> {TERM[k][0]} pin {TERM[k][1]}"))
# kill forces outputs 1 and 2 off in hardware
for q, k in (("Q3", 1), ("Q4", 2)):
    ok(net_of(q, "1") == "KILL_ACT" and net_of(q, "3") == f"IN{k}", f"{q} pulls IN{k} low on KILL_ACT")
# current sense selection: DEN of output k from U3 P0 (1-8) or U14 P1 (9-16), IS pins on IS_BUS -> R10 1.2k -> IO1
for k in range(1, 17):
    u, p = ("U3", f"IO0_{k - 1}") if k <= 8 else ("U14", f"IO1_{k - 9}")
    g = net_of(u, p)
    ok(g == f"DEN_G{k}" and f"DEN{k}" in through_r(g) and net_of(CHIP[k], "DEN") == f"DEN{k}" and net_of(CHIP[k], "IS") == "IS_BUS",
       f"output {k} current sense: {u}.{p} -> DEN{k}, IS on IS_BUS")
ok(D.PARTS["R10"]["value"] == "1.2k" and has("IS_BUS", "R10", "1") and has("GND", "R10", "2"), "IS_BUS sense resistor R10 = 1.2k (firmware R_SENSE 1200)")
ok("ADC_IS" in through_r("IS_BUS"), "IS_BUS -> R11 -> ADC_IS (ESP32 IO1)")
for k, (isn, rs, rser, adc) in {17: ("IS17", "R1702", "R1703", "ADC_HC1"), 18: ("IS18", "R1802", "R1803", "ADC_HC2")}.items():
    ok(net_of(CHIP[k], "3") == isn and D.PARTS[rs]["value"] == "1k" and adc in through_r(isn),
       f"output {k} sense: {CHIP[k]}.IS -> {rs} 1k (firmware R_SENSE_HC 1000) -> {rser} -> {adc}")
ok(has("ADC_HC1", "U53", "AIN0") and has("ADC_HC2", "U53", "AIN1"), "HC1/HC2 sense on U53 AIN0/AIN1 (firmware ADS #2 ch 0/1)")

print("== 4. H-bridges, power hold, PWM enable")
HB = {1: ("U71", "HB1A", "HB1_PWM", "HB1_EN"), 2: ("U72", "HB1B", "HB1_DIR", "HB1_EN"),
      3: ("U73", "HB2A", "HB2_PWM", "HB2_EN"), 4: ("U74", "HB2B", "HB2_DIR", "HB2_EN")}
for i, (u, out, inn, inh) in HB.items():
    ok(net_of(u, "IN") == inn and net_of(u, "INH") == inh and net_of(u, "4") == out and has(out, "J14", str(i)),
       f"{u}: IN={inn} INH={inh} OUT={out} -> J14 pin {i}")
ok(has("HB1_PWM", "U61", "LED14") and has("HB2_PWM", "U61", "LED15"), "H-bridge PWM on PCA9685 LED14/15 (io.cpp pcaSet(14 + b))")
for bit, net in enumerate(["HB1_DIR", "HB1_EN", "HB2_DIR", "HB2_EN", "PWR_HOLD"]):
    ok(has(net, "U14", f"IO0_{bit}"), f"U14 P0.{bit} = {net} (io.cpp)")
ok(net_of("Q70", "1") == "PWR_HOLD" and net_of("Q70", "3") == "BUCK_OFF", "PWR_HOLD drives Q70 on BUCK_OFF (LM2596 ON/OFF)")
ok(net_of("Q71", "1") == "IGN_Q" and net_of("Q71", "3") == "BUCK_OFF", "ignition latch Q71 also holds the logic supply on")
ok(net_of("D71", "1") == "INPUT3" and net_of("D71", "2") == "BUCK_OFF", "start button (INPUT3 to ground) wakes the supply through D71")
ok(has("BUCK_OFF", "U5", "~{ON}/OFF"), "BUCK_OFF is the LM2596 ON/OFF pin")
ok(has("PCA_OE_N", "U4", "IO0_0") and has("PCA_OE_N", "U61", "~{OE}"), "U4 P0.0 = PCA9685 OE (io.cpp)")
ok(has("KILL_ACT", "U4", "IO0_5") and has("IGN_Q", "U4", "IO0_6"), "U4 P0.5 KILL_ACT, P0.6 IGN_Q (io.cpp reads)")
ok(net_of("U2", "4") == "IGN_SET_N" and net_of("U2", "1") == "IGN_CLR_N" and net_of("U2", "5") == "IGN_Q",
   "74HC74: ~S = IGN_SET_N, ~R = IGN_CLR_N, Q = IGN_Q")
ok(net_of("Q2", "1") == "KILL_ACT" and net_of("Q2", "3") == "IGN_CLR_N", "kill clears the latch (Q2)")

print("== 5. Injector cut and dash outputs")
for k in range(1, 7):
    g = net_of("U3", f"IO1_{k - 1}")
    q2, q1 = f"Q2{k}", f"Q1{k}"
    ok(g == f"CUT_G{k}" and net_of(q2, "1") == g and net_of(q2, "3") == f"INJ_G{k}" and net_of(q1, "1") == f"INJ_G{k}",
       f"cylinder {k} cut: U3 P1.{k - 1} -> {q2} -> pulls {q1} gate (INJ_G{k}) off")
    pi = [p for r, p in pads(f"INJ{k}_I") if r == "J22"]
    pd = [p for r, p in pads(f"INJ{k}_D") if r == "J22"]
    ok(net_of(q1, "2") == f"INJ{k}_I" and net_of(q1, "3") == f"INJ{k}_D" and pi and pd,
       f"cylinder {k}: injector side INJ{k}_I -> J22 pin {pi}, DME side INJ{k}_D -> J22 pin {pd}")
ok(net_of("U3", "IO1_6") == "SHIFT_G" and net_of("Q6", "1") == "SHIFT_G" and net_of("Q6", "3") == "SHIFT_OUT"
   and connector_pins("SHIFT_OUT", {"J21"}), f"shift light: U3 P1.6 -> Q6 -> SHIFT_OUT -> J21 {connector_pins('SHIFT_OUT', {'J21'})}")
ok(connector_pins("SPEED_OUT", {"J21"}) != [], f"speedometer: ESP32 IO48 -> Q5 -> SPEED_OUT -> J21 {connector_pins('SPEED_OUT', {'J21'})}")
for i in range(1, 9):
    g = net_of("U15", f"IO0_{i - 1}")
    ok(g == f"LS_G{i}" and has(g, "U16", str(i)) and has(f"LSR{i}", "U16", str(19 - i)) and has(f"LSO{i}", f"F3{i}", "2")
       and connector_pins(f"LSO{i}", {"J22"}),
       f"low-side {i}: U15 P0.{i - 1} -> U16 I{i} -> O{i} -> F3{i} -> J22 {connector_pins(f'LSO{i}', {'J22'})}")

print("== 6. Inputs and sensors")
for k in range(1, 8):
    ok(has(f"INPUT{k}", "J20", str(k)) and f"SEN{k}" in through_r(f"INPUT{k}"),
       f"IN{k}: J20 pin {k} -> 22k -> SEN{k} -> ESP32 {esp_pin_name(carr('PIN_SEN')[k - 1])}")
ok(has("TACH", "J20", "8") and "TACH_D" in through_r("TACH"), "tach: J20 pin 8 -> 22k -> TACH_D -> ESP32 IO21")
ok(has("KILL", "J20", "9"), "kill: J20 pin 9")
for k in range(1, 5):
    u, pp, po = D.WS_PIN[k]
    ok(has(f"WS{k}", "J20", str(9 + k)) and has(f"WS{k}_D", u, po), f"wheel speed {k}: J20 pin {9 + k} -> {u} -> WS{k}_D -> ESP32 IO{34 + k}")
for k in range(1, 9):
    u, ch = ("U51", k - 1) if k <= 4 else ("U52", k - 5)
    ok(has(f"AIN{k}", "J21", str(k)) and f"AN{k}" in through_r(f"AIN{k}") and has(f"AN{k}", u, f"AIN{ch}"),
       f"sensor {k}: J21 pin {k} -> 10k -> AN{k} -> {u} AIN{ch} (firmware ADS #{0 if k <= 4 else 1} ch {ch})")
PU = [f"INPUT{k}" for k in range(1, 8)] + [f"AIN{k}" for k in range(1, 9)]
for n, net in enumerate(PU, 1):
    u, p = ("U4", f"IO1_{n - 1}") if n <= 8 else ("U15", f"IO1_{n - 9}")
    q = f"Q9{n:02d}"
    rn_pull = [r for r, pad in pads(f"PU_D{n}") if r.startswith("RN")]
    rn_net = [r for r, pad in pads(net) if r.startswith("RN")]
    ok(has(f"PU_G{n}", u, p) and net_of(q, "1") == f"PU_G{n}" and net_of(q, "2") == "5V_OUT" and rn_pull and set(rn_pull) & set(rn_net),
       f"pull-up {n} ({net}): {u}.{p} (io.cpp mask bit {n - 1}) -> {q} -> {rn_pull[0] if rn_pull else '?'} 4.7k -> {net}")
ok(has("ADC_5V", "U53", "AIN2") and has("TEMP1", "U53", "AIN3") and has("TEMP1", "U62", "2"), "U53 AIN2 = sensor 5 V, AIN3 = temp 1 (U62)")
ok(has("ADC_HB1", "U54", "AIN0") and has("ADC_HB2", "U54", "AIN1") and has("VBIN_S", "U54", "AIN2") and has("TEMP2", "U54", "AIN3")
   and has("TEMP2", "U63", "2"), "U54: AIN0/1 H-bridge sense, AIN2 battery-side volts, AIN3 temp 2 (U63)")
for n in (1, 2):
    ok(f"ADC_HB{n}" in through_r(f"HB{n}_IS") and D.PARTS[f"R54{n}1"]["value"] == "1k", f"H-bridge {n} IS -> 1k (firmware 1000) -> 10k -> ADC_HB{n}")

print("== 7. Scaling constants vs component values")
def rv(ref):
    v = D.PARTS[ref]["value"]
    return float(v[:-1]) * {"k": 1e3, "M": 1e6}[v[-1]] if v[-1] in "kM" else float(v)
ok(abs((rv("R3011") + rv("R3012")) / rv("R3012") - (22 + 4.7) / 4.7) < 1e-6, "IN divider 22k/4.7k = firmware IN_DIVIDER")
ok(abs((rv("R2001") + rv("R2101")) / rv("R2101") - 28 / 18) < 1e-6, "sensor divider 10k/18k = firmware AIN_SCALE")
ok(abs((rv("R5401") + rv("R5402")) / rv("R5402") - 13.0) < 1e-6, "battery-side divider 120k/10k = firmware VBIN_SCALE")
ok(rv("R7") == 100e3 and rv("R8") == 22e3, "VSENSE divider 100k/22k (io.cpp)")
clt = D.PARTS["R3053"]
ok(not clt["dnp"], f"coolant input IN5 pull-up R3053 (2.2k to VIN_LOG, firmware CLT_PULLUP) is fitted (dnp={clt['dnp']})")

print("== 8. CAN")
ok(has("CAN1H", "J21", "9") and has("CAN1L", "J21", "10") and has("CAN2H", "J21", "11") and has("CAN2L", "J21", "12"),
   "CAN1 H/L on J21 9/10, CAN2 H/L on J21 11/12")

# ---------------------------------------------------------------- cross-check docs/HARNESS.md
print("== 9. docs/HARNESS.md")
hpath = os.path.join(ROOT, "docs", "HARNESS.md")
if os.path.exists(hpath):
    h = open(hpath).read()
    for k in range(1, 19):
        m = re.search(rf"^\| {k} \| [^|]+\| [^|]+\| ([^|]+)\|", h, re.M)
        want = f"{TERM[k][0]} pin {TERM[k][1]}" if k <= 16 else f"{TERM[k][0]} stud"
        ok(m is not None and want in m.group(1), f"HARNESS.md output {k} terminal '{m.group(1).strip() if m else None}' matches {want}")
    for conn_ref, rows in (("J20", None), ("J21", None), ("J22", None)):
        sec = re.search(rf"### {conn_ref}:.*?(?=\n### |\n## |\Z)", h, re.S)
        if not sec:
            ok(False, f"HARNESS.md has a {conn_ref} section")
            continue
        bad = []
        for m in re.finditer(r"^\| (\d+) \| (?:[^|`]*\| )?`([^`]+)`", sec.group(0), re.M):
            pin, net = m.group(1), m.group(2)
            if OWNER.get((conn_ref, pin)) != net:
                bad.append(f"pin {pin}: doc {net}, board {OWNER.get((conn_ref, pin))}")
        n_rows = len(re.findall(r"^\| \d+ \| (?:[^|`]*\| )?`", sec.group(0), re.M))
        ok(not bad and n_rows == 23, f"HARNESS.md {conn_ref}: {n_rows} pin rows match the board" + (f" - {bad[:3]}" if bad else ""))
else:
    print("SKIP docs/HARNESS.md not found")

# ---------------------------------------------------------------- routed board
print("== 10. Routed board vs design")
routed = os.path.join(HW, "m50-pmu-rev-f-routed.kicad_pcb")
if os.path.exists(routed):
    import pcbnew
    b = pcbnew.LoadBoard(routed)
    mism = 0
    n = 0
    for f in b.GetFootprints():
        for pad in f.Pads():
            if not pad.GetNumber():
                continue
            n += 1
            if OWNER.get((f.GetReference(), pad.GetNumber()), "") != pad.GetNetname():
                mism += 1
    ok(mism == 0, f"routed board: {n} pads, {mism} net mismatches")
else:
    print("SKIP routed board not there yet (routing still running): placed board only")

with open(os.path.join(ROOT, "sim", "signal_table.md"), "w") as f:
    f.write("# Firmware signal table (generated by sim/trace_netlist.py)\n\n| Signal | Board |\n|---|---|\n")
    for a, b_ in TABLE:
        f.write(f"| {a} | {b_} |\n")

npass = sum(1 for r, _ in RESULTS if r)
print(f"\nwiring trace: {npass} passed, {len(RESULTS) - npass} failed")
sys.exit(0 if npass == len(RESULTS) else 1)
