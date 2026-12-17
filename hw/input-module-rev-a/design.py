"""M50 input module rev A: 16 universal inputs on CAN, for the M50 PMU (rev F or G).

Each input takes 0-16 V (analog or switch), has a firmware-switchable 4.7k pull-up to 5 V (for switches to ground)
and is read by an ESP32-S3 ADC pin. The module sends all 16 inputs on CAN about 50 times a second; the PMU uses them
like its own inputs. Mount it near the switches (dash or centre console): only power, ground and the CAN pair run back
to the PMU. The input circuit, supply, ESP32, USB and CAN parts are copied from the PMU rev F (same parts, same values).
"""

BOARD = {"name": "m50-inmod-rev-a", "w": 125.0, "h": 75.0, "layers": 4}
FP = "/usr/share/kicad/footprints"

# dual-unit chips: wired by pad number, listed here so the checker knows every pin must be used
NUMERIC = {}

PARTS = {}
NETS = {}


FINAL_REFS = set()     # rev F: parts placed in final board coordinates (not moved with a block)
_FINAL = [False]


def part(ref, fp, value, mpn="", mfr="", lcsc="", x=0.0, y=0.0, rot=0, dnp=False):
    assert ref not in PARTS, f"duplicate ref {ref}"
    PARTS[ref] = dict(fp=fp, value=value, mpn=mpn, mfr=mfr, lcsc=lcsc, x=x, y=y, rot=rot, dnp=dnp)
    if _FINAL[0]:
        FINAL_REFS.add(ref)


def conn(net, *pins):
    NETS.setdefault(net, []).extend(pins)


R0805 = "Resistor_SMD:R_0805_2012Metric"
C0805 = "Capacitor_SMD:C_0805_2012Metric"
R0603 = "Resistor_SMD:R_0603_1608Metric"   # rev F: small resistors and capacitors in 0603
C0603 = "Capacitor_SMD:C_0603_1608Metric"
C1206 = "Capacitor_SMD:C_1206_3216Metric"
SOT23 = "Package_TO_SOT_SMD:SOT-23"
RCODE = {"0": "0000", "120": "1200", "680": "6800", "1k": "1001", "1.2k": "1201", "2.2k": "2201",
         "4.7k": "4701", "5.1k": "5101", "6.8k": "6801", "10k": "1002", "18k": "1802", "22k": "2202", "47k": "4702", "100k": "1003", "1M": "1004",
         "10": "100J", "120k": "1203"}
RLCSC = {"10k": "C25804"}   # rev F 0603: checked on jlcpcb.com; the rest match by part number (UNI-ROYAL 0603WAF series)
CAPS = {
    ("100nF", C0805): ("CC0805KRX7R9BB104", "YAGEO", "C49678", "50V"),
    ("10nF", C0805): ("CL21B103KBANNNC", "Samsung", "", "50V"),
    ("1nF", C0805): ("CL21B102KBANNNC", "Samsung", "", "50V"),
    ("33pF", C0805): ("0805CG330J500NT", "FH", "C157687", "50V"),          # rev E: Samsung part was short at JLCPCB
    ("1uF", C0805): ("CL21B105KAFNNNE", "Samsung", "", "25V"),
    ("10uF", C0805): ("CL21A106KAYNNNE", "Samsung", "", "25V"),
    ("22uF", C1206): ("CL31A226KAHNNNE", "Samsung", "", "25V"),
    ("100nF", C0603): ("CC0603KRX7R9BB104", "YAGEO", "C14663", "50V"),
    ("10nF", C0603): ("CC0603KRX7R9BB103", "YAGEO", "", "50V"),
    ("1nF", C0603): ("CC0603KRX7R9BB102", "YAGEO", "", "50V"),
    ("33pF", C0603): ("0603CG330J500NT", "FH", "", "50V"),
    ("1uF", C0603): ("CL10A105KA8NNNC", "Samsung", "C15849", "25V"),
}


def res(ref, val, a, b, x, y, rot=0, dnp=False):
    part(ref, R0603, val, f"0603WAF{RCODE[val]}T5E", "UNI-ROYAL", RLCSC.get(val, ""), x, y, rot, dnp)
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")


def cap(ref, val, a, b, x, y, rot=0, fp=C0603):
    if (val, fp) not in CAPS:
        fp = C0805                       # 10 uF stays 0805 (25 V rating)
    mpn, mfr, lcsc, rating = CAPS[(val, fp)]
    part(ref, fp, f"{val} {rating}", mpn, mfr, lcsc, x, y, rot)
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")


def clamp(ref, sig, x, y, rot=90):
    """BAT54S: clamps a 3.3 V logic node between GND and +3V3."""
    part(ref, SOT23, "BAT54S", "BAT54S", "CJ", "C19726", x, y, rot)
    conn("GND", f"{ref}.1")       # A
    conn("+3V3", f"{ref}.2")      # K
    conn(sig, f"{ref}.3")         # COM


def nfet(ref, g, d, x, y, rot=0, mpn="BSS138"):
    part(ref, SOT23, mpn, mpn, "", "", x, y, rot)
    conn(g, f"{ref}.1")
    conn("GND", f"{ref}.2")
    conn(d, f"{ref}.3")



SYMBOL = {
    "U1": "RF_Module:ESP32-S3-WROOM-1",
    "U3": "Interface_Expansion:PCA9555PW",
    "U5": "Regulator_Switching:LM2596S-5",
    "U6": "Regulator_Linear:AMS1117-3.3",
    "U7": "Interface_CAN_LIN:SN65HVD230",
    "U8": "Power_Protection:USBLC6-2SC6",
    "D20": "Power_Protection:NUP2105L",
}
BW, BH = BOARD["w"], BOARD["h"]
AMPSEAL = "Connector_TE-Connectivity:TE_AMPSEAL_1-776087-x_3Rows_23_P0.4mm_Horizontal"
SC_Y0 = {"J20": 18.9}

# ================================================================== sealed connector (TE AMPSEAL 23, gold, 17 A/pin)
part("J20", AMPSEAL, "Inputs / CAN / power", "1-776087-1", "TE", "", 13.5, SC_Y0["J20"], 270)
J20_PINS = [f"INPUT{k}" for k in range(1, 17)] + ["VBAT_IN", "GND", "CAN1H", "CAN1L", "5V_OUT", "GND", "GND"]
for i, net in enumerate(J20_PINS, 1):
    conn(net, f"J20.{i}")

# ================================================================== power: reverse-battery diode, surge clamp, 5 V buck, 3.3 V LDO
part("D5", "Diode_SMD:D_SMA", "SS34", "SS34", "MDD", "", 27.5, 44.0, 90)       # a reversed feed can't power anything
conn("VBAT", "D5.1")
conn("VBAT_IN", "D5.2")
part("D1", "Diode_SMD:D_SMC", "SMCJ24A", "SMCJ24A", "Jingdao", "C438105", 28.5, 57.0, 90)
conn("VBAT", "D1.1")
conn("GND", "D1.2")
part("F1", "Fuse:Fuse_1206_3216Metric", "1A 63V", "12F.10000063AG12S1B02", "Xucheng", "C140467", 31.5, 44.0, 90)
conn("VBAT", "F1.1")
conn("VIN_LOG", "F1.2")
part("C2", "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "MVK 50V47 8*10", "SamYoung", "C165625", 40.0, 45.0, 0)
conn("VIN_LOG", "C2.1")
conn("GND", "C2.2")
cap("C3", "100nF", "VIN_LOG", "GND", 35.0, 51.0, 90)
part("U5", "Package_TO_SOT_SMD:TO-263-5_TabPin3", "LM2596S-5.0", "LM2596S-5.0/NOPB", "TI", "C116713", 45.0, 60.0, 0)
conn("VIN_LOG", "U5.VIN")
conn("SW", "U5.OUT")
conn("GND", "U5.GND", "U5.~{ON}/OFF")                    # always on (the PMU output feeding it switches it)
conn("+5V", "U5.FB")
part("D3", "Diode_SMD:D_SMA", "SS34", "SS34", "MDD", "", 55.5, 47.0, 90)
conn("SW", "D3.1")
conn("GND", "D3.2")
part("L1", "Inductor_SMD:L_12x12mm_H6mm", "33uH 3A", "33uH 12x12 shielded power inductor", "", "", 63.5, 62.0, 0)
conn("SW", "L1.1")
conn("+5V", "L1.2")
part("C4", "Capacitor_SMD:CP_Elec_6.3x7.7", "220uF 10V", "220uF 10V 6.3x7.7 electrolytic", "", "", 76.0, 67.0, 0)
conn("+5V", "C4.1")
conn("GND", "C4.2")
cap("C5", "100nF", "+5V", "GND", 70.0, 47.0, 90)
part("U6", "Package_TO_SOT_SMD:SOT-223-3_TabPin2", "AMS1117-3.3", "AMS1117-3.3", "AMS", "C6186", 79.0, 52.5, 0)
conn("GND", "U6.GND")
conn("+3V3", "U6.VO")
conn("+5V", "U6.VI")
cap("C6", "10uF", "+5V", "GND", 73.5, 47.0, 90)
cap("C7", "22uF", "+3V3", "GND", 86.0, 57.0, 90, fp=C1206)
part("D4", "Diode_SMD:D_SOD-123", "B5819W", "B5819W", "CJ", "C8598", 101.0, 60.0, 90)
conn("+5V", "D4.1")                                        # USB power can feed the board on the bench
conn("VBUS", "D4.2")
res("R1", "2.2k", "+3V3", "LED1_A", 90.0, 61.0, 0)
part("LED1", "LED_SMD:LED_0805_2012Metric", "green", "KT-0805G", "Hubei KENTO", "C2297", 90.0, 64.5, 0)
conn("GND", "LED1.1")
conn("LED1_A", "LED1.2")
# 5 V sensor / switch supply on the connector, behind a resettable fuse and a diode (a 12 V short can't back-feed 5 V)
part("F2", "Fuse:Fuse_1206_3216Metric", "PTC 0.5A", "MF-NSMF050-2", "Bourns", "", 24.5, 65.5, 90)
conn("+5V", "F2.1")
conn("5V_F", "F2.2")
part("D73", "Diode_SMD:D_SOD-123", "B5819W", "B5819W", "CJ", "C8598", 28.0, 69.5, 0)
conn("5V_OUT", "D73.1")
conn("5V_F", "D73.2")

# ================================================================== ESP32-S3 + USB
part("U1", "RF_Module:ESP32-S3-WROOM-1U", "ESP32-S3-WROOM-1U-N8", "ESP32-S3-WROOM-1U-N8", "Espressif", "C2980297", 114.0, 27.0, 0)
conn("GND", "U1.1", "U1.40", "U1.41")
conn("+3V3", "U1.2")
conn("EN", "U1.EN")
conn("BOOT", "U1.IO0")
conn("USB_DN", "U1.IO19")
conn("USB_DP", "U1.IO20")
# 16 inputs on ADC pins: IO1-IO10 = ADC1, IO11-IO16 = ADC2 (usable because the module never turns Wi-Fi on)
GPIO = {f"SEN{k}": f"IO{k}" for k in range(1, 17)}
GPIO.update({"CAN1_TX": "IO17", "CAN1_RX": "IO18", "I2C_SDA": "IO41", "I2C_SCL": "IO42", "LED_STAT": "IO21",
             "ID0": "IO47", "ID1": "IO48"})
for net, pin in GPIO.items():
    conn(net, f"U1.{pin}")
cap("C10", "22uF", "+3V3", "GND", 102.0, 22.0, 90, fp=C1206)
cap("C11", "100nF", "+3V3", "GND", 102.0, 27.0, 90)
res("R2", "10k", "+3V3", "EN", 101.5, 33.0, 90)
cap("C12", "1uF", "EN", "GND", 101.5, 37.0, 90)
part("SW1", "Button_Switch_SMD:SW_Push_1P1T_XKB_TS-1187A", "RESET", "TS-1187A-B-A-B", "XKB", "C318884", 106.0, 47.0, 0)
conn("EN", "SW1.1")
conn("GND", "SW1.2")
res("R3", "10k", "+3V3", "BOOT", 100.5, 42.0, 90)
part("SW2", "Button_Switch_SMD:SW_Push_1P1T_XKB_TS-1187A", "BOOT", "TS-1187A-B-A-B", "XKB", "C318884", 116.0, 47.0, 0)
conn("BOOT", "SW2.1")
conn("GND", "SW2.2")
res("R4", "1k", "LED_STAT", "LED2_A", 121.5, 53.0, 90)
part("LED2", "LED_SMD:LED_0805_2012Metric", "blue", "KT-0805B", "Hubei KENTO", "", 121.5, 57.5, 90)
conn("GND", "LED2.1")
conn("LED2_A", "LED2.2")
# module ID: solder jumpers to ground pick CAN IDs for up to 4 modules (none bridged = module 1)
for n, (net, x) in enumerate((("ID0", 111.0), ("ID1", 114.5)), 3):
    part(f"JP{n}", "Jumper:SolderJumper-2_P1.3mm_Open_Pad1.0x1.5mm", f"ID{n - 3}", "", "", "", x, 55.0, 90)
    conn(net, f"JP{n}.1")
    conn("GND", f"JP{n}.2")
part("J5", "Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12", "USB-C", "TYPE-C-31-M-12", "Korean Hroparts", "C165948", 113.0, 70.9, 0)
conn("VBUS", "J5.A4", "J5.A9", "J5.B4", "J5.B9")
conn("GND", "J5.A1", "J5.A12", "J5.B1", "J5.B12", "J5.S1")
conn("CC1", "J5.A5")
conn("CC2", "J5.B5")
conn("USB_DP", "J5.A6", "J5.B6")
conn("USB_DN", "J5.A7", "J5.B7")
res("R5", "5.1k", "CC1", "GND", 104.5, 60.0, 90)
res("R6", "5.1k", "CC2", "GND", 107.0, 60.0, 90)
part("U8", "Package_TO_SOT_SMD:SOT-23-6", "USBLC6-2SC6", "USBLC6-2SC6", "ST", "C7519", 121.0, 64.0, 90)
conn("USB_DP", "U8.1", "U8.6")
conn("USB_DN", "U8.3", "U8.4")
conn("VBUS", "U8.VBUS")
conn("GND", "U8.GND")

# ================================================================== CAN (TWAI) with ESD clamp and switchable 120 ohm termination
part("U7", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "SN65HVD230DR", "SN65HVD230DR", "TI", "C12084", 91.0, 43.0, 0)
conn("CAN1_TX", "U7.D")
conn("CAN1_RX", "U7.R")
conn("+3V3", "U7.VCC")
conn("GND", "U7.GND", "U7.Rs")
conn("CAN1H", "U7.CANH")
conn("CAN1L", "U7.CANL")
cap("C14", "100nF", "+3V3", "GND", 91.0, 48.5, 0)
res("R15", "120", "CAN1H", "CAN1_T", 83.5, 41.0, 90)
part("JP1", "Jumper:SolderJumper-2_P1.3mm_Open_Pad1.0x1.5mm", "CAN term", "", "", "", 83.5, 45.5, 90)
conn("CAN1_T", "JP1.1")
conn("CAN1L", "JP1.2")
part("D20", SOT23, "NUP2105L", "NUP2105LT1G", "onsemi", "", 84.0, 36.0, 0)
conn("CAN1H", "D20.1")
conn("CAN1L", "D20.2")
conn("GND", "D20.A")

# ================================================================== 16 inputs: same circuit as the PMU's IN1-IN7
for k in range(1, 17):
    x = 25.0 + (k - 1) * 4.3
    res(f"R{k:02d}1", "22k", f"INPUT{k}", f"SEN{k}", x, 3.5, 90)
    res(f"R{k:02d}2", "4.7k", f"SEN{k}", "GND", x, 7.5, 90)
    cap(f"C{k:02d}1", "10nF", f"SEN{k}", "GND", x, 11.5, 90)
    clamp(f"D{k:02d}", f"SEN{k}", x, 16.0)
# switchable 4.7k pull-ups to 5 V (P-FET + resistor arrays), enables from a PCA9555 at 0x20
part("U3", "Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm", "PCA9555PW", "PCA9555PW,118", "NXP", "C128392", 98.0, 9.0, 90)
conn("+3V3", "U3.VDD")
conn("GND", "U3.VSS", "U3.A0", "U3.A1", "U3.A2")
conn("I2C_SDA", "U3.SDA")
conn("I2C_SCL", "U3.SCL")
cap("C30", "100nF", "+3V3", "GND", 98.0, 14.5, 0)
res("R30", "2.2k", "+3V3", "I2C_SDA", 94.5, 14.5, 90)
res("R31", "2.2k", "+3V3", "I2C_SCL", 101.5, 14.5, 90)
for n in range(1, 17):
    conn(f"PU_G{n}", f"U3.IO{(n - 1) // 8}_{(n - 1) % 8}")
    x = 25.0 + (n - 1) * 4.3
    part(f"Q9{n:02d}", SOT23, "AO3401A", "AO3401A", "AOS", "C15127", x, 21.5, 0)
    conn(f"PU_G{n}", f"Q9{n:02d}.1")
    conn("5V_OUT", f"Q9{n:02d}.2")
    conn(f"PU_D{n}", f"Q9{n:02d}.3")
RARR = "Resistor_SMD:R_Array_Convex_4x0603"
for a in range(4):
    P_ = dict(fp=RARR)
    part(f"RN{a + 1}", RARR, "4x100k", "4D03WGJ0104T5E", "UNI-ROYAL", "", 27.0 + 17.2 * a, 27.5, 0)
    part(f"RN{a + 5}", RARR, "4x4.7k", "4D03WGJ0472T5E", "UNI-ROYAL", "", 35.6 + 17.2 * a, 27.5, 0)
    for e in range(1, 5):
        n = 4 * a + e
        conn("5V_OUT", f"RN{a + 1}.{e}")
        conn(f"PU_G{n}", f"RN{a + 1}.{9 - e}")
        conn(f"PU_D{n}", f"RN{a + 5}.{e}")
        conn(f"INPUT{n}", f"RN{a + 5}.{9 - e}")

# ================================================================== mounting holes
for i, (x, y) in enumerate([(BW - 4, 4), (97.0, 55.0), (96.0, 34.0), (64.0, 50.0)], 1):
    part(f"H{i}", "MountingHole:MountingHole_3.2mm_M3", "M3", "", "", "", x, y)

# ================================================================== layout data used by make_board.py (PMU-only items empty)
POWER_NETS = ["VBAT", "VBAT_IN", "GND"]
W_, H_ = BW, BH
PX = 0.0
CH_X, OUT_POLY, HC_OUT, HB_X, HB_OUT, HB_VS, HB_GND = {}, {}, {}, {}, {}, {}, {}
HB_Y, HB_VS_Y = 0.0, ()
TABS = VBIN_RECT = (-20.0, -20.0, -19.0, -19.0)
VBAT_IN2 = VBAT_F = VBAT_ROW_F = VBAT_B = VBAT_F2 = []
VBAT_STITCH = []
KEEPOUTS = []
IO_PINS = []
LABELS = [("M50 input module rev A", 60.0, BH - 2.5, 1.0, 0), ("2026-12", 60.0, BH - 4.5, 0.8, 0),
          ("INPUTS / CAN / 12V", 16.9, SC_Y0["J20"] + 14, 0.9, 90), ("USB", 113.0, 64.0, 0.8, 0)]
BACK_LABELS = []
MOUNT_CANDIDATES = []
