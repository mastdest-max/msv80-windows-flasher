"""M50 PMU rev G: rev F plus 15 more universal inputs (IN8-IN22) on a fourth sealed connector, read through a 16:1
analog multiplexer on IO10 (shared with IN7) with firmware-switchable 5 V pull-ups. The board is rev F with a 64.5 mm
band added along the top for the new connector and its circuit.

Rev F: rev E compacted - outputs on the right and bottom edges (one 24 A terminal pin each), 0603 passives,
resistor arrays for the pull-ups. Same circuit as rev E. Rev E: rev D re-laid out with sealed signal connectors on the left edge and power on the right,
plus reverse-battery protection, PWM on every output, switchable 5 V pull-ups, sleep mode, two H-bridges,
GPS backup supply and extra protection. Single source of truth.

Rev C = rev B plus outputs 9-16 (third PCA9555 at 0x22), a second 16-way output
terminal and a second battery stud feeding the lower half of the switch column.

The stock Motronic 3.1 DME still runs the engine. This board adds:
  - 8 x 15 A smart high-side outputs (Infineon BTS7004-1EPP) with current sense
  - ignition and injector supply held by a hardware latch (survives an MCU reset),
    cleared by a hard-wired KILL input that works without firmware
  - per-cylinder fuel cut for launch control / flat shift: a MOSFET in series with
    each injector's ground wire, held ON by a resistor so fuel keeps flowing if the
    MCU stops; the MCU can only pull it OFF
  - 4 wheel-speed inputs (VR or Hall), tach input, 7 protected analog inputs
  - 2 CAN buses (ESP32 TWAI + MCP2515), microSD logging, USB-C, Wi-Fi via u.FL
  - dash connector: both CAN buses, speedometer output, shift-light output

IC pins are written by NAME (resolved through KiCad's verified symbols) except the
dual-unit chips (74HC74, LM2903), whose pins are written by NUMBER because their
names repeat across units.
"""

BOARD = {"name": "m50-pmu-rev-g", "w": 174.0, "h": 180.0, "layers": 4}
FP = "/usr/share/kicad/footprints"

SYMBOL = {
    "U1": "RF_Module:ESP32-S3-WROOM-1",
    "U3": "Interface_Expansion:PCA9555PW",
    "U4": "Interface_Expansion:PCA9555PW",
    "U5": "Regulator_Switching:LM2596S-5",
    "U6": "Regulator_Linear:AMS1117-3.3",
    "U7": "Interface_CAN_LIN:SN65HVD230",
    "U8": "Power_Protection:USBLC6-2SC6",
    "U12": "Interface_CAN_LIN:MCP2515-xSO",
    "U13": "Interface_CAN_LIN:SN65HVD230",
    "U14": "Interface_Expansion:PCA9555PW",
    "D20": "Power_Protection:NUP2105L",
    "D21": "Power_Protection:NUP2105L",
    **{f"U2{k}": "Power_Management:BTS7004-1EPP" for k in range(1, 9)},
    **{f"U3{k - 8}": "Power_Management:BTS7004-1EPP" for k in range(9, 17)},
    "U15": "Interface_Expansion:PCA9555PW",
    "U16": "Transistor_Array:ULN2803A",          # fitted as Toshiba TBD62083AFWG (same pinout, 3.3 V inputs)
    "U17": "Sensor_Motion:LSM6DSL",
    "U18": "RF_GPS:MAX-M10S",
    "U41": "Power_Management:BTS50010-1TAD",
    "U42": "Power_Management:BTS50010-1TAD",
    "U51": "Analog_ADC:ADS1115IDGS",
    "U52": "Analog_ADC:ADS1115IDGS",
    "U53": "Analog_ADC:ADS1115IDGS",
    "U54": "Analog_ADC:ADS1115IDGS",
    "U60": "Power_Management:LM74700",
    "U61": "Driver_LED:PCA9685PW",
    "U62": "Sensor_Temperature:MCP9700Ax-ETT",
    "U63": "Sensor_Temperature:MCP9700Ax-ETT",
    "U19": "Interface_Expansion:PCA9555PW",      # rev G: pull-up enables for IN8-IN22 (0x24)
    "U11": "Interface_Expansion:PCA9536D",       # rev G: mux select lines (0x41)
    "U20": "74xx:CD74HC4067SM",                  # rev G: 16:1 analog mux, IN7 + IN8-IN22 -> IO10
    **{f"U7{i}": "Power_Management:BTN8982TA" for i in range(1, 5)},
    **{f"Q6{i}": "Transistor_FET:BSC028N06LS3" for i in range(1, 7)},
}
# dual-unit chips: wired by pad number, listed here so the checker knows every pin must be used
NUMERIC = {"U2": 14, "U9": 8, "U10": 8}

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


# ================================================================== power entry + logic supply (as rev A)
part("D1", "Diode_SMD:D_SMC", "SMCJ24A", "SMCJ24A", "Jingdao", "C438105", 21, 22, 270)   # rev E: Boarden part was short
conn("VBAT", "D1.1")
conn("GND", "D1.2")
part("C1", "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "MVK 50V47 8*10", "SamYoung", "C165625", 24, 8, 0)
conn("VBAT", "C1.1")
conn("GND", "C1.2")
part("F1", "Fuse:Fuse_1206_3216Metric", "1A 63V", "12F.10000063AG12S1B02", "Xucheng", "C140467", 21, 30, 270)   # rev E: Littelfuse part was short
conn("VBAT", "F1.1")
conn("VBAT_F", "F1.2")
part("D2", "Diode_SMD:D_SMA", "SS34", "SS34", "MDD", "", 21, 36, 90)
conn("VIN_LOG", "D2.1")
conn("VBAT_F", "D2.2")
part("C2", "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "MVK 50V47 8*10", "SamYoung", "C165625", 29, 36, 0)
conn("VIN_LOG", "C2.1")
conn("GND", "C2.2")
cap("C3", "100nF", "VIN_LOG", "GND", 34, 26, 90)
part("U5", "Package_TO_SOT_SMD:TO-263-5_TabPin3", "LM2596S-5.0", "LM2596S-5.0/NOPB", "TI", "C116713", 40, 12, 0)
conn("VIN_LOG", "U5.VIN")
conn("SW", "U5.OUT")
conn("GND", "U5.GND")
conn("+5V", "U5.FB")
conn("BUCK_OFF", "U5.~{ON}/OFF")        # rev E: high = off (sleep), pulled low by HOLD, ignition or the start button
part("D3", "Diode_SMD:D_SMA", "SS34", "SS34", "MDD", "", 40, 22, 0)
conn("SW", "D3.1")
conn("GND", "D3.2")
part("L1", "Inductor_SMD:L_12x12mm_H6mm", "33uH 3A", "33uH 12x12 shielded power inductor", "", "", 42, 34, 0)
conn("SW", "L1.1")
conn("+5V", "L1.2")
part("C4", "Capacitor_SMD:CP_Elec_6.3x7.7", "220uF 10V", "220uF 10V 6.3x7.7 electrolytic", "", "", 29, 46, 0)
conn("+5V", "C4.1")
conn("GND", "C4.2")
cap("C5", "100nF", "+5V", "GND", 37, 44, 0)
part("U6", "Package_TO_SOT_SMD:SOT-223-3_TabPin2", "AMS1117-3.3", "AMS1117-3.3", "AMS", "C6186", 24, 55, 0)
conn("GND", "U6.GND")
conn("+3V3", "U6.VO")
conn("+5V", "U6.VI")
cap("C6", "10uF", "+5V", "GND", 31, 55, 90)
cap("C7", "22uF", "+3V3", "GND", 17, 55, 90, fp=C1206)
part("D4", "Diode_SMD:D_SOD-123", "B5819W", "B5819W", "CJ", "C8598", 12, 52, 90)
conn("+5V", "D4.1")
conn("VBUS", "D4.2")
res("R1", "2.2k", "+3V3", "LED1_A", 38, 50, 0)
part("LED1", "LED_SMD:LED_0805_2012Metric", "green", "KT-0805G", "Hubei KENTO", "C2297", 38, 53, 0)
conn("GND", "LED1.1")
conn("LED1_A", "LED1.2")
res("R7", "100k", "VIN_LOG", "VSENSE", 15, 44, 90)
res("R8", "22k", "VSENSE", "GND", 18, 44, 90)
cap("C8", "10nF", "VSENSE", "GND", 12, 44, 90)

# ================================================================== ESP32-S3 (as rev A) + USB
part("U1", "RF_Module:ESP32-S3-WROOM-1U", "ESP32-S3-WROOM-1U-N8", "ESP32-S3-WROOM-1U-N8", "Espressif", "", 24, 73, 0)
conn("GND", "U1.1", "U1.40", "U1.41")
conn("+3V3", "U1.2")
conn("EN", "U1.EN")
conn("BOOT", "U1.IO0")
conn("USB_DN", "U1.IO19")
conn("USB_DP", "U1.IO20")
GPIO = {
    "ADC_IS": "IO1", "VSENSE": "IO2", "SEN1": "IO4", "SEN2": "IO5", "SEN3": "IO6", "SEN4": "IO7",
    "SEN5": "IO8", "SEN6": "IO9", "MUX_OUT": "IO10", "SPI_SCK": "IO11", "SPI_MOSI": "IO12", "SPI_MISO": "IO13",
    "CAN2_CS": "IO14", "CAN2_INT": "IO15", "SD_CS": "IO16", "CAN1_TX": "IO17", "CAN1_RX": "IO18",
    "TACH_D": "IO21", "WS1_D": "IO35", "WS2_D": "IO36", "WS3_D": "IO37", "WS4_D": "IO38",
    "IGN_SET_N": "IO39", "IGN_CLR_N": "IO40", "I2C_SDA": "IO41", "I2C_SCL": "IO42",
    "GPIO_IN3": "IO47", "SPEED_G": "IO48",
    # START must be on a pin that stays quiet at boot: TXD0 prints the boot log, RXD0 is an input until set
    "GPIO_IN4": "RXD0", "LED_STAT": "TXD0",
    "GPS_PPS": "IO3",    # rev D: GPS time pulse (IO3 is a strapping pin only when an eFuse selects it)
}
for net, pin in GPIO.items():
    conn(net, f"U1.{pin}")
cap("C10", "22uF", "+3V3", "GND", 11, 71, 90, fp=C1206)
cap("C11", "100nF", "+3V3", "GND", 11, 76, 90)
res("R2", "10k", "+3V3", "EN", 37, 60, 0)
cap("C12", "1uF", "EN", "GND", 37, 63, 0)
part("SW1", "Button_Switch_SMD:SW_Push_1P1T_XKB_TS-1187A", "RESET", "TS-1187A-B-A-B", "XKB", "C318884", 41, 68, 0)
conn("EN", "SW1.1")
conn("GND", "SW1.2")
res("R3", "10k", "+3V3", "BOOT", 36, 74, 90)
part("SW2", "Button_Switch_SMD:SW_Push_1P1T_XKB_TS-1187A", "BOOT", "TS-1187A-B-A-B", "XKB", "C318884", 41, 79, 0)
conn("BOOT", "SW2.1")
conn("GND", "SW2.2")
res("R4", "1k", "LED_STAT", "LED2_A", 33, 87, 0)
part("LED2", "LED_SMD:LED_0805_2012Metric", "blue", "KT-0805B", "Hubei KENTO", "", 28, 87, 0)
conn("GND", "LED2.1")
conn("LED2_A", "LED2.2")
part("J5", "Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12", "USB-C", "TYPE-C-31-M-12", "Korean Hroparts", "C165948", 4.1, 58, 270)
conn("VBUS", "J5.A4", "J5.A9", "J5.B4", "J5.B9")
conn("GND", "J5.A1", "J5.A12", "J5.B1", "J5.B12", "J5.S1")
conn("CC1", "J5.A5")
conn("CC2", "J5.B5")
conn("USB_DP", "J5.A6", "J5.B6")
conn("USB_DN", "J5.A7", "J5.B7")
res("R5", "5.1k", "CC1", "GND", 10.5, 66, 90)
res("R6", "5.1k", "CC2", "GND", 13, 66, 90)
part("U8", "Package_TO_SOT_SMD:SOT-23-6", "USBLC6-2SC6", "USBLC6-2SC6", "ST", "C7519", 12.5, 60, 90)
conn("USB_DP", "U8.1", "U8.6")
conn("USB_DN", "U8.3", "U8.4")
conn("VBUS", "U8.VBUS")
conn("GND", "U8.GND")

# ================================================================== I/O expanders (I2C 0x20, 0x21)
part("U3", "Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm", "PCA9555PW", "PCA9555PW,118", "NXP", "C128392", 56, 9, 0)
part("U4", "Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm", "PCA9555PW", "PCA9555PW,118", "NXP", "C128392", 70, 9, 0)
for u in ("U3", "U4"):
    conn("+3V3", f"{u}.VDD")
    conn("GND", f"{u}.VSS")
    conn("I2C_SDA", f"{u}.SDA")
    conn("I2C_SCL", f"{u}.SCL")
    conn("GND", f"{u}.A1", f"{u}.A2")
conn("GND", "U3.A0")      # 0x20
conn("+3V3", "U4.A0")     # 0x21
cap("C30", "100nF", "+3V3", "GND", 56, 15, 0)
cap("C31", "100nF", "+3V3", "GND", 70, 15, 0)
res("R30", "2.2k", "+3V3", "I2C_SDA", 50, 7, 90)     # rev D: 2.2k for the longer bus (10 devices)
res("R31", "2.2k", "+3V3", "I2C_SCL", 50, 11.5, 90)
# U3: P0.0-7 = DEN1-8, P1.0-5 = injector cut 1-6, P1.6 = shift light
for k in range(1, 9):
    conn(f"DEN_G{k}", f"U3.IO0_{k - 1}")
for k in range(1, 7):
    conn(f"CUT_G{k}", f"U3.IO1_{k - 1}")
conn("SHIFT_G", "U3.IO1_6")
# U4: P0.0-3 = outputs 5-8, P0.5 = kill status, P0.6 = ignition latch status
conn("PCA_OE_N", "U4.IO0_0")                   # rev E: PCA9685 output enable (low = outputs live)
for i in range(8):
    conn(f"PU_G{i + 1}", f"U4.IO1_{i}")         # rev E: 5 V pull-up enables, inputs 1-7 + sensor 1 (low = on)
conn("KILL_ACT", "U4.IO0_5")
conn("IGN_Q", "U4.IO0_6")

# U14 (0x22): P0.0-7 = outputs 9-16, P1.0-7 = DEN9-16
part("U14", "Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm", "PCA9555PW", "PCA9555PW,118", "NXP", "C128392", 100, 115, 0)
conn("+3V3", "U14.VDD", "U14.A1")
conn("GND", "U14.VSS", "U14.A0", "U14.A2")   # 0x22
conn("I2C_SDA", "U14.SDA")
conn("I2C_SCL", "U14.SCL")
cap("C37", "100nF", "+3V3", "GND", 100, 121, 0)
for k in range(9, 17):
    conn(f"DEN_G{k}", f"U14.IO1_{k - 9}")
for i, net in enumerate(["HB1_DIR", "HB1_EN", "HB2_DIR", "HB2_EN", "PWR_HOLD"]):
    conn(net, f"U14.IO0_{i}")                  # rev E: H-bridge direction/enable, power hold

# ================================================================== ignition latch + hard-wired kill
part("U2", "Package_SO:SOIC-14_3.9x8.7mm_P1.27mm", "74HC74", "74HC74D,653", "Nexperia", "C27597", 82, 10, 0)
conn("IGN_CLR_N", "U2.1")       # 1 ~R
conn("GND", "U2.2", "U2.3")     # 1D, 1CLK unused
conn("IGN_SET_N", "U2.4")       # 1 ~S
conn("IGN_Q", "U2.5")           # 1Q
conn("IGN_QN", "U2.6")          # 1~Q (test point only)
conn("GND", "U2.7")
conn("FF2_QN", "U2.8")          # second flip-flop unused: inputs tied, outputs to test pads
conn("FF2_Q", "U2.9")
conn("+3V3", "U2.10", "U2.13", "U2.14")
conn("GND", "U2.11", "U2.12")
part("TP1", "TestPoint:TestPoint_Pad_D1.0mm", "IGN_QN", "", "", "", 86.5, 20)
conn("IGN_QN", "TP1.1")
part("TP2", "TestPoint:TestPoint_Pad_D1.0mm", "FF2_Q", "", "", "", 87, 16)
conn("FF2_Q", "TP2.1")
part("TP3", "TestPoint:TestPoint_Pad_D1.0mm", "FF2_QN", "", "", "", 77, 16)
conn("FF2_QN", "TP3.1")
cap("C32", "100nF", "+3V3", "GND", 82, 17, 0)
res("R32", "10k", "+3V3", "IGN_SET_N", 63, 19, 90)
res("R33", "10k", "+3V3", "IGN_CLR_N", 66, 19, 90)
cap("C33", "1uF", "IGN_CLR_N", "GND", 69, 19, 90)       # ignition OFF at power-up
# kill: KILL pin to GND -> latch cleared and both latched outputs forced off, no firmware involved
res("R34", "1k", "KILL", "KILL_N", 72, 19, 90)
res("R35", "22k", "+3V3", "KILL_N", 75, 19, 90)
clamp("D30", "KILL_N", 78.5, 19.5)
nfet("Q1", "KILL_N", "KILL_ACT", 63, 25)                # KILL_N high (normal) -> KILL_ACT low
res("R36", "10k", "+3V3", "KILL_ACT", 66, 25, 90)
nfet("Q2", "KILL_ACT", "IGN_CLR_N", 70, 25)             # clears the latch
nfet("Q3", "KILL_ACT", "IN1", 74, 25)                    # forces ignition output off
nfet("Q4", "KILL_ACT", "IN2", 78, 25)                    # forces injector supply off

# ================================================================== 8 output channels
BW, BH = 198.0, 196.0          # rev F board size (BOARD is switched over at the end, after the block moves)
PX = 178.0                     # column of outputs 1-8 (chips' centre line)
CH_P = 7.0                     # channel pitch
CH_Y = {k: 8.0 + CH_P * (k - 1) for k in range(1, 9)}            # outputs 1-8: right edge
ROW_Y = 172.0                                                      # outputs 9-16: bottom edge
CH_X = {k: 128.0 + CH_P * (k - 9) for k in range(9, 17)}
CH_NAME = {1: "IGN", 2: "INJ", 3: "FAN", 4: "START", 5: "LIGHTS", 6: "AUX1", 7: "AUX2", 8: "DASH",
           9: "RADIO", 10: "AMP REM", 11: "AUX3", 12: "AUX4", 13: "AUX5", 14: "AUX6", 15: "AUX7", 16: "AUX8"}
HI_CH = (3, 5, 6, 7, 11, 12)   # rev E: fan, lights, AUX1, AUX2, AUX3, AUX4 on BTS7002 (21 A)


def chpos(k, dx, dy, rot=0):
    """Channel-local layout (chip at 0,0, output side +x) to board coordinates: column 1-8 as is, row 9-16 turned so the
    output side faces the bottom edge."""
    if k <= 8:
        return PX + dx, CH_Y[k] + dy, rot
    return CH_X[k] - dy, ROW_Y + dx, (rot + 270) % 360


_FINAL[0] = True
for k in range(1, 17):
    u = f"U2{k}" if k <= 8 else f"U3{k - 8}"
    x, y, r = chpos(k, 0, 0)
    if k in HI_CH:   # 21 A BTS7002-1EPP, same package and pinout family (not at LCSC: JLCPCB global sourcing)
        part(u, "Package_SO:Infineon_PG-TSDSO-14-22", "BTS7002-1EPP", "BTS70021EPPXUMA1", "Infineon", "", x, y, r)
    else:
        part(u, "Package_SO:Infineon_PG-TSDSO-14-22", "BTS7004-1EPP", "BTS7004-1EPP", "Infineon", "C534825", x, y, r)
    conn("VBAT", f"{u}.VS")
    conn("GND", f"{u}.GND")
    conn(f"IN{k}", f"{u}.IN")
    conn(f"DEN{k}", f"{u}.DEN")
    conn("IS_BUS", f"{u}.IS")                            # all IS pins share one sense resistor (DEN selects)
    conn(f"OUT{k}", f"{u}.8", f"{u}.9", f"{u}.10", f"{u}.12", f"{u}.13", f"{u}.14")
    src = "IGN_Q" if k in (1, 2) else f"GPIO_IN{k}"
    res(f"R{k}01", "4.7k", src, f"IN{k}", *chpos(k, -6.5, -1.4))
    res(f"R{k}02", "4.7k", f"DEN_G{k}", f"DEN{k}", *chpos(k, -6.5, 1.4))
    res(f"R{k}03", "10k", f"DEN_G{k}", "GND", *chpos(k, -9.5, 1.4))    # expander pins float high at reset
    if k >= 3:
        res(f"R{k}04", "10k", f"GPIO_IN{k}", "GND", *chpos(k, -9.5, -1.4))   # default OFF
    cap(f"C{k}01", "100nF", "VBAT", "GND", *chpos(k, -12.5, 0, 90))
    cap(f"C{k}02", "10nF", f"OUT{k}", "GND", *chpos(k, 5.0 if k <= 8 else 6.5, 0, 90))
res("R305", "10k", "GPIO_IN3", "+3V3", PX - 15.5, CH_Y[3] - 1.4, 0, dnp=True)   # fit, and leave R304 off, for fan default ON
res("R10", "1.2k", "IS_BUS", "GND", PX - 15.5, CH_Y[5] + 1.4, 0)                # current sense resistor
res("R11", "4.7k", "IS_BUS", "ADC_IS", PX - 15.5, CH_Y[6] + 1.4, 0)
cap("C13", "10nF", "ADC_IS", "GND", PX - 15.5, CH_Y[7] + 1.4, 0)
MKDS3 = "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-3-8-5.08_1x08_P5.08mm_Horizontal"
J2_Y1 = (CH_Y[1] + CH_Y[8]) / 2 + 3.5 * 5.08                     # pin 1 (bottom); pins run upwards at 5.08 mm
part("J2", MKDS3, "Outputs 1-8", "MKDS 3/8-5,08 (24 A per pin)", "Phoenix Contact", "", BW - 6.5, J2_Y1, 90)
TERM = {}
for k in range(1, 9):
    conn(f"OUT{k}", f"J2.{9 - k}")
    TERM[k] = (BW - 6.5, J2_Y1 - 5.08 * (8 - k))
J10_X1 = (CH_X[9] + CH_X[16]) / 2 - 3.5 * 5.08
part("J10", MKDS3, "Outputs 9-16", "MKDS 3/8-5,08 (24 A per pin)", "Phoenix Contact", "", J10_X1, BH - 7.5, 0)
for k in range(9, 17):
    conn(f"OUT{k}", f"J10.{k - 8}")
    TERM[k] = (J10_X1 + 5.08 * (k - 9), BH - 7.5)
_FINAL[0] = False

# ================================================================== per-cylinder fuel cut (6 injectors)
INJ_CELL = {1: (89, 31), 2: (110.5, 31), 3: (89, 49.5), 4: (110.5, 49.5), 5: (89, 68), 6: (110.5, 68)}
for k in range(1, 7):
    cx, cy = INJ_CELL[k]
    part(f"Q1{k}", "Package_TO_SOT_SMD:TO-252-2", "IRFR120N", "IRFR120NTRPBF", "Infineon", "C3008", cx + 6.9, cy + 4.0, 0)
    conn(f"INJ_G{k}", f"Q1{k}.1")      # G
    conn(f"INJ{k}_I", f"Q1{k}.2")      # D (tab): injector side
    conn(f"INJ{k}_D", f"Q1{k}.3")      # S: DME driver side
    part(f"D4{k}", "Diode_SMD:D_SMB", "SMBJ58A", "SMBJ58A", "Littelfuse", "C157526", cx + 16.5, cy + 4.0, 90)
    conn(f"INJ{k}_I", f"D4{k}.1")      # K: clamps the injector's turn-off spike
    conn("GND", f"D4{k}.2")
    part(f"D5{k}", "Diode_SMD:D_SOD-123", "BZT52C15", "BZT52C15", "", "", cx + 3.0, cy + 11.0, 0)
    conn(f"INJ_G{k}", f"D5{k}.1")      # K: gate clamp
    conn("GND", f"D5{k}.2")
    nfet(f"Q2{k}", f"CUT_G{k}", f"INJ_G{k}", cx + 8.5, cy + 11.0)       # MCU pulls the gate off to cut
    res(f"R5{k}", "10k", f"CUT_G{k}", "GND", cx + 12.2, cy + 11.0, 90)
    res(f"R4{k}", "10k", "VIN_LOG", f"INJ_G{k}", cx + 15.2, cy + 11.0, 90)  # gate held ON from the 12 V logic supply


# ================================================================== wheel speed: 4 x VR/Hall with LM2903
part("U9", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "LM2903", "LM2903DR", "TI", "C7549", 59, 38, 0)
part("U10", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "LM2903", "LM2903DR", "TI", "C7549", 75, 38, 0)
for u in ("U9", "U10"):
    conn("+5V", f"{u}.8")
    conn("GND", f"{u}.4")
    conn("VTH", f"{u}.2", f"{u}.6")    # both inverting inputs: threshold
cap("C34", "100nF", "+5V", "GND", 59, 44, 0)
cap("C35", "100nF", "+5V", "GND", 75, 44, 0)
res("R37", "100k", "+3V3", "VTH", 67, 33, 90)
res("R38", "680", "VTH", "GND", 67, 38, 90)
cap("C36", "100nF", "VTH", "GND", 67, 43, 90)
WS_PIN = {1: ("U9", "3", "1"), 2: ("U9", "5", "7"), 3: ("U10", "3", "1"), 4: ("U10", "5", "7")}
for k in range(1, 5):
    u, pin_p, pin_o = WS_PIN[k]
    x = 51.0 + (k - 1) * 8.5
    conn(f"WS_P{k}", f"{u}.{pin_p}")
    conn(f"WS{k}_D", f"{u}.{pin_o}")
    res(f"R6{k}", "22k", f"WS{k}", f"WS_P{k}", x, 49, 90)          # 22k (was 10k): keeps a 50 V VR peak above -0.3 V at the LM2903
    cap(f"C6{k}", "1nF", f"WS_P{k}", "GND", x + 2.6, 49, 90)
    clamp(f"D6{k}", f"WS_P{k}", x + 5.4, 49.5)
    res(f"R7{k}", "1M", f"WS{k}_D", f"WS_P{k}", x, 54, 90)            # hysteresis
    res(f"R8{k}", "4.7k", "+3V3", f"WS{k}_D", x + 2.6, 54, 90)
    res(f"R9{k}", "1k", "5V_OUT", f"WS{k}", x + 5.2, 54, 90, dnp=True)  # fit for Hall sensors

# ================================================================== tach, kill and 7 analog inputs
INPUTS = [("TACH", "TACH_D")] + [(f"INPUT{k}", f"SEN{k}") for k in range(1, 8)]
for i, (pin, sig) in enumerate(INPUTS):
    x = 51.0 + i * 4.3
    res(f"R30{i}1", "22k", pin, sig, x, 64, 90)
    # tach (i = 0): 6.8k lifts its high level to 2.8 V at 12 V, over the ESP32-S3's 2.48 V minimum (virtual test, SPICE)
    res(f"R30{i}2", "6.8k" if i == 0 else "4.7k", sig, "GND", x, 68.5, 90)
    cap(f"C30{i}1", "10nF", sig, "GND", x, 73, 90)
    clamp(f"D30{i}", sig, x, 77.5)
    # IN5 (i = 5) is the coolant NTC: its 2.2k pull-up is fitted (the firmware's temperature maths needs it);
    # on the other inputs it stays optional because the switchable 5 V pull-ups do that job
    res(f"R30{i}3", "2.2k", pin, "VIN_LOG", x, 59.5, 90, dnp=(i != 5))

part("F2", "Fuse:Fuse_1206_3216Metric", "PTC 0.5A", "MF-NSMF050-2", "Bourns", "", 83, 83, 90)   # rev E: 1206 part (rev B-D listed an 1812 part on a 1206 footprint)
conn("+5V", "F2.1")
conn("5V_F", "F2.2")
IO_PINS = []

# ================================================================== CAN 1 (TWAI) and CAN 2 (MCP2515)
part("U7", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "SN65HVD230DR", "SN65HVD230DR", "TI", "C12084", 109, 7.5, 0)
conn("CAN1_TX", "U7.D")
conn("CAN1_RX", "U7.R")
conn("+3V3", "U7.VCC")
conn("GND", "U7.GND", "U7.Rs")
conn("CAN1H", "U7.CANH")
conn("CAN1L", "U7.CANL")
cap("C14", "100nF", "+3V3", "GND", 109, 12.5, 0)
part("U12", "Package_SO:SOIC-18W_7.5x11.6mm_P1.27mm", "MCP2515-I/SO", "MCP2515-I/SO", "Microchip", "C12368", 96, 10.5, 0)
conn("CAN2_TXC", "U12.TXCAN")
conn("CAN2_RXC", "U12.RXCAN")
conn("+3V3", "U12.~{TX0RTS}", "U12.~{TX1RTS}", "U12.~{TX2RTS}", "U12.VDD")
conn("GND", "U12.VSS")
conn("OSC1", "U12.OSC1")
conn("OSC2", "U12.OSC2")
conn("CAN2_INT", "U12.~{INT}")
conn("SPI_SCK", "U12.SCK")
conn("SPI_MOSI", "U12.SI")
conn("SPI_MISO", "U12.SO")
conn("CAN2_CS", "U12.~{CS}")
conn("CAN2_RST", "U12.~{RESET}")
part("Y1", "Crystal:Crystal_SMD_5032-2Pin_5.0x3.2mm", "8MHz", "X50328MSB2GI", "YXC", "C115962", 96, 20.5, 0)
conn("OSC1", "Y1.1")
conn("OSC2", "Y1.2")
cap("C15", "33pF", "OSC1", "GND", 91.5, 24.5, 90)
cap("C16", "33pF", "OSC2", "GND", 100.5, 24.5, 90)
cap("C17", "100nF", "+3V3", "GND", 103, 6.5, 90)
res("R12", "10k", "+3V3", "CAN2_RST", 89, 6.5, 90)
res("R13", "10k", "+3V3", "CAN2_INT", 89, 11, 90)
res("R14", "10k", "+3V3", "CAN2_CS", 89, 15.5, 90)
part("U13", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "SN65HVD230DR", "SN65HVD230DR", "TI", "C12084", 109, 19.5, 0)
conn("CAN2_TXC", "U13.D")
conn("CAN2_RXC", "U13.R")
conn("+3V3", "U13.VCC")
conn("GND", "U13.GND", "U13.Rs")
conn("CAN2H", "U13.CANH")
conn("CAN2L", "U13.CANL")
cap("C18", "100nF", "+3V3", "GND", 109, 24.5, 0)
for n, (h, l, x, y) in {1: ("CAN1H", "CAN1L", 119, 7.5), 2: ("CAN2H", "CAN2L", 119, 19.5)}.items():
    res(f"R1{4 + n}", "120", h, f"CAN{n}_T", x, y, 90)
    part(f"JP{n}", "Jumper:SolderJumper-2_P1.3mm_Open_Pad1.0x1.5mm", f"CAN{n} term", "", "", "", x, y + 4.5, 90)
    conn(f"CAN{n}_T", f"JP{n}.1")
    conn(l, f"JP{n}.2")
    d = f"D2{n - 1}"
    part(d, SOT23, "NUP2105L", "NUP2105LT1G", "onsemi", "", x - 4.0, y, 0)
    conn(h, f"{d}.1")
    conn(l, f"{d}.2")
    conn("GND", f"{d}.A")

# ================================================================== microSD (shares SPI with the MCP2515)
part("J8", "Connector_Card:microSD_HC_Molex_104031-0811", "microSD", "104031-0811", "Molex", "C585350", 128, 15, 0)
conn("SD_DAT2", "J8.1")
conn("SD_CS", "J8.2")
conn("SPI_MOSI", "J8.3")
conn("+3V3", "J8.4")
conn("SPI_SCK", "J8.5")
conn("GND", "J8.6", "J8.9", "J8.10", "J8.11")
conn("SPI_MISO", "J8.7")
conn("SD_DAT1", "J8.8")
res("R23", "47k", "+3V3", "SD_DAT2", 122, 25.3, 90)
res("R24", "10k", "+3V3", "SD_CS", 125, 25.3, 90)
res("R25", "10k", "+3V3", "SPI_MISO", 128, 25.3, 90)
res("R26", "47k", "+3V3", "SD_DAT1", 131, 25.3, 90)
cap("C19", "10uF", "+3V3", "GND", 134, 25.3, 90)
cap("C20", "100nF", "+3V3", "GND", 136.5, 21, 90)

# ================================================================== dash connector: CAN x2, speedo, shift light
nfet("Q5", "SPEED_G", "SPEED_OUT", 124, 83.5)                        # open-drain speedometer output
res("R20", "10k", "SPEED_G", "GND", 127.5, 83.5, 90)
res("R21", "4.7k", "SPEED_OUT", "VIN_LOG", 130.5, 83.5, 90, dnp=True)  # fit if the cluster needs a driven 12 V signal
nfet("Q6", "SHIFT_G", "SHIFT_OUT", 124, 87, mpn="AO3400A")         # low-side shift light, up to about 2 A
res("R22", "10k", "SHIFT_G", "GND", 128, 87.5, 0)

# ================================================================== rev D: low-side outputs (U15 expander + U16 driver)
part("U15", "Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm", "PCA9555PW", "PCA9555PW,118", "NXP", "C128392", 60, 112, 0)
conn("+3V3", "U15.VDD", "U15.A0", "U15.A1")
conn("GND", "U15.VSS", "U15.A2")   # 0x23
conn("I2C_SDA", "U15.SDA")
conn("I2C_SCL", "U15.SCL")
cap("C150", "100nF", "+3V3", "GND", 66, 106, 0)
for i in range(8):
    conn(f"LS_G{i + 1}", f"U15.IO0_{i}")
    res(f"R22{i + 1:02d}", "10k", f"LS_G{i + 1}", "GND", 50 + 2.0 * i, 118.5, 90)   # off while the expander pins float
for i in range(7):
    conn(f"PU_G{i + 9}", f"U15.IO1_{i}")        # rev E: 5 V pull-up enables, sensors 2-8 (low = on)
res("R2209", "10k", "GPIO_IN17", "GND", 66.0, 118.5, 90)
res("R2210", "10k", "GPIO_IN18", "GND", 68.0, 118.5, 90)
part("U16", "Package_SO:SOIC-18W_7.5x11.6mm_P1.27mm", "TBD62083AFWG", "TBD62083AFWG(Z,EHZ", "Toshiba", "C108880", 52, 150, 0)
for i in range(1, 9):
    conn(f"LS_G{i}", f"U16.{i}")          # I1-I8
    conn(f"LSR{i}", f"U16.{19 - i}")      # O1-O8 (pins 18 down to 11), each through a resettable fuse (rev E)
conn("GND", "U16.9")
conn("VBAT", "U16.10")                    # COM: clamp diodes for relay coils and solenoids
cap("C160", "100nF", "VBAT", "GND", 58.5, 158.5, 0)

# ================================================================== rev D: 8 extra 0-5 V sensor inputs (U51, U52) + monitor ADC (U53)
for u, x, addr in (("U51", 18.5, "GND"), ("U52", 30.5, "+3V3")):
    part(u, "Package_SO:TSSOP-10_3x3mm_P0.5mm", "ADS1115IDGS", "ADS1115IDGSR", "TI", "C37593", x, 145, 0)
    conn(addr, f"{u}.ADDR")                # U51 0x48, U52 0x49
    conn("GND", f"{u}.GND")
    conn("+3V3", f"{u}.VDD")
    conn("I2C_SDA", f"{u}.SDA")
    conn("I2C_SCL", f"{u}.SCL")
cap("C510", "100nF", "+3V3", "GND", 18.5, 140.5, 0)
cap("C520", "100nF", "+3V3", "GND", 30.5, 140.5, 0)
for k in range(1, 9):
    x = 14.0 + 3.0 * (k - 1)
    res(f"R20{k:02d}", "10k", f"AIN{k}", f"AN{k}", x, 161.5, 90)       # series: limits fault current into the ADC
    res(f"R21{k:02d}", "18k", f"AN{k}", "GND", x, 157.0, 90)           # 5 V -> 3.2 V
    cap(f"C20{k:02d}", "100nF", f"AN{k}", "GND", x, 152.5, 90)
    conn(f"AN{k}", f"U5{1 if k <= 4 else 2}.AIN{(k - 1) % 4}")
part("U53", "Package_SO:TSSOP-10_3x3mm_P0.5mm", "ADS1115IDGS", "ADS1115IDGSR", "TI", "C37593", 72, 148, 0)
conn("I2C_SDA", "U53.ADDR", "U53.SDA")     # 0x4A
conn("I2C_SCL", "U53.SCL")
conn("GND", "U53.GND")
conn("TEMP1", "U53.AIN3")                  # rev E: board temperature by the switch column
conn("+3V3", "U53.VDD")
cap("C530", "100nF", "+3V3", "GND", 72, 143.5, 0)
conn("ADC_HC1", "U53.AIN0")
conn("ADC_HC2", "U53.AIN1")
conn("ADC_5V", "U53.AIN2")
res("R2301", "10k", "5V_OUT", "ADC_5V", 66.0, 148, 90)              # sensor supply monitor (ratiometric correction)
res("R2302", "18k", "ADC_5V", "GND", 68.0, 148, 90)

# ================================================================== rev D: 2 high-current outputs (BTS50010-1TAD, M5 studs)
HC = {17: (104.0, 140.0), 18: (104.0, 160.0)}
for k, (x, y) in HC.items():
    u = f"U4{k - 16}"
    part(u, "Package_TO_SOT_SMD:TO-263-7_TabPin4", "BTS50010-1TAD", "BTS500101TADATMA2", "Infineon", "C2150443", x, y, 0)
    conn("GND", f"{u}.1")
    conn(f"IN{k}", f"{u}.2")
    conn(f"IS{k}", f"{u}.3")
    conn("VBAT", f"{u}.4")
    conn(f"OUT{k}", f"{u}.5", f"{u}.6", f"{u}.7")
    res(f"R{k}01", "4.7k", f"GPIO_IN{k}", f"IN{k}", x - 15.0, y - 5.5, 0)
    res(f"R{k}02", "1k", f"IS{k}", "GND", x - 15.0, y - 3.0, 0)          # sense resistor
    res(f"R{k}03", "10k", f"IS{k}", f"ADC_HC{k - 16}", x - 19.5, y - 3.0, 0)
    clamp(f"D{k}", f"ADC_HC{k - 16}", x - 23.5, y - 4.0)                     # IS can rise well above 3.3 V on a fault
    cap(f"C{k}03", "10nF", f"ADC_HC{k - 16}", "GND", x - 27.0, y - 4.0, 90)
    part(f"J{k - 5}", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", f"OUT{k} stud M5", "", "", "", 88.0, y + 6.0)
    conn(f"OUT{k}", f"J{k - 5}.1")
    cap(f"C{k}02", "10nF", f"OUT{k}", "GND", 95.5, y + 9.8, 0)
cap("C1701", "100nF", "VBAT", "GND", 106.0, 148.8, 0)
cap("C1801", "100nF", "VBAT", "GND", 106.0, 151.2, 0)

# ================================================================== rev D: motion sensor (LSM6DSL, I2C 0x6A)
part("U17", "Package_LGA:LGA-14_3x2.5mm_P0.5mm_LayoutBorder3x4y", "LSM6DSL", "LSM6DSLTR", "ST", "C126672", 48, 124, 0)
conn("GND", "U17.1", "U17.2", "U17.3", "U17.6", "U17.7")   # SA0 low = 0x6A; aux SPI unused
conn("+3V3", "U17.5", "U17.8", "U17.12")                     # VDDIO, VDD, CS high = I2C mode
conn("I2C_SCL", "U17.13")
conn("I2C_SDA", "U17.14")
cap("C170", "100nF", "+3V3", "GND", 44, 124, 90)
cap("C171", "100nF", "+3V3", "GND", 52, 124, 90)

# ================================================================== rev D: GPS (u-blox MAX-M10S on I2C 0x42, active antenna on u.FL)
part("U18", "RF_GPS:ublox_MAX", "MAX-M10S", "MAX-M10S-00B", "u-blox", "C4153167", 22, 122, 0)
conn("GND", "U18.1", "U18.10", "U18.12")
conn("GPS_TXD", "U18.2")
conn("GPS_RXD", "U18.3")
conn("GPS_PPS", "U18.4")
conn("+3V3_GPS", "U18.7", "U18.8")          # VCC_IO, VCC
conn("GPS_VBCKP", "U18.6")                    # rev E: V_BCKP from a supercapacitor (hot starts)
conn("GPS_VRF", "U18.14")                     # VCC_RF: powers the active antenna
conn("GPS_RF", "U18.11")
conn("I2C_SDA", "U18.16")
conn("I2C_SCL", "U18.17")
conn("GPS_SAFEBOOT", "U18.18")                 # 5 EXTINT, 9 RESET, 13 LNA_EN, 15 VIO_SEL (open = 3.3 V) left open
part("FB18", "Inductor_SMD:L_0805_2012Metric", "600R@100MHz", "GZ2012D601TF", "Sunlord", "C1017", 12, 118, 90)
conn("+3V3", "FB18.1")
conn("+3V3_GPS", "FB18.2")
cap("C180", "10uF", "+3V3_GPS", "GND", 12, 124, 90)
cap("C181", "100nF", "+3V3_GPS", "GND", 14.5, 124.5, 90)
part("C182", "Capacitor_SMD:C_0603_1608Metric", "47pF C0G", "CL10C470JB8NNNC", "Samsung", "C1671", 29.4, 125.3, 0)
conn("GPS_RF", "C182.1")                        # DC block: the antenna bias stays off the module's RF input
conn("GPS_ANT", "C182.2")
part("R18", R0805, "10", "0805W8F100JT5E", "UNI-ROYAL", "C17415", 30.2, 133.0, 90)
conn("GPS_VRF", "R18.1")
conn("GPS_BIAS", "R18.2")
part("L18", "Inductor_SMD:L_0603_1608Metric", "27nH", "LQW18AN27NJ00D", "Murata", "C98072", 30.2, 129.0, 90)
conn("GPS_BIAS", "L18.1")
conn("GPS_ANT", "L18.2")
part("J17", "Connector_Coaxial:U.FL_Hirose_U.FL-R-SMT-1_Vertical", "GPS antenna", "U.FL-R-SMT-1(10)", "Hirose", "C88373", 33.0, 125.3, 0)
conn("GPS_ANT", "J17.1")
conn("GND", "J17.2")
for ref, net, x, y in (("TP4", "GPS_TXD", 8, 113), ("TP5", "GPS_RXD", 8, 117), ("TP6", "GPS_SAFEBOOT", 30, 116)):
    part(ref, "TestPoint:TestPoint_Pad_D1.0mm", net, "", "", "", x, y)
    conn(net, f"{ref}.1")


# ================================================================== rev F: move rev D's blocks into the compact floorplan
# Blocks keep their internal layout and move as a unit (rectangles in rev D coordinates, first match wins). Parts placed
# in final coordinates (the output channels, terminals and everything below) are not moved.
BLOCK_MOVES = [
    ("HC",    (74, 128, 114, 178), (59, -67.6)),     # 40 A outputs: right side, below outputs 1-8
    ("U53",   (62, 138, 74, 153), (67, -89.5)),
    ("U16",   (44, 140, 62, 162), (18, -38)),        # low-side driver
    ("ADC",   (10, 136, 40, 165), (49, -81.5)),
    ("GPS",   (2, 106, 40, 136), (12.5, -11.5)),
    ("IMU",   (40, 118, 56, 130), (23, -32)),
    ("LSX",   (46, 100, 72, 122), (48.9, -52)),
    ("U14",   (94, 108, 108, 124), (25, -58)),
    ("E",     (92, 0, 138, 28), (7.9, 22.5)),        # CAN + microSD
    ("G",     (88, 28, 136, 82), (-67.5, 109.6)),    # injector cut: bottom left, beside its connector
    ("F",     (44, 28, 88, 82), (12.7, -25.3)),      # input conditioning
    ("H",     (76, 79, 136, 90), (-24, -3)),         # speedometer / shift light drivers
    ("CD",    (46, 0, 92, 28), (48.9, -2.8)),        # expanders + ignition latch
    ("A",     (0, 0, 46, 52), (8, 7)),               # logic supply
    ("B",     (0, 52, 46, 100), (9.8, 10.3)),        # ESP32
]
_unmoved = []
for _ref, _p in PARTS.items():
    if _ref in FINAL_REFS:
        continue
    for _name, (x0, y0, x1, y1), (dx, dy) in BLOCK_MOVES:
        if x0 <= _p["x"] < x1 and y0 <= _p["y"] < y1:
            _p["x"] += dx
            _p["y"] += dy
            break
    else:
        _unmoved.append(_ref)
assert not _unmoved, f"parts outside every block: {_unmoved}"
PARTS["J5"].update(x=36.0, y=4.1, rot=180)       # USB-C on the top edge
PARTS["F2"].update(x=104.0, y=72.0)

BOARD["w"], BOARD["h"] = BW, BH
_FINAL[0] = True


def P(ref, fp, value, mpn, mfr, lcsc, x, y, rot=0, dnp=False):
    part(ref, fp, value, mpn, mfr, lcsc, x, y, rot, dnp)


AMPSEAL = "Connector_TE-Connectivity:TE_AMPSEAL_1-776087-x_3Rows_23_P0.4mm_Horizontal"
SC_Y0 = {"J20": 18.9, "J21": 83.4, "J22": 147.9}   # pin 1 of each sealed connector (rot 270: mating face to the left edge)

# ================================================================== sealed signal connectors (TE AMPSEAL 23, gold, 17 A/pin)
P("J20", AMPSEAL, "Inputs", "1-776087-1", "TE", "", 13.5, SC_Y0["J20"], 270)
for i, net in enumerate([f"INPUT{k}" for k in range(1, 8)] + ["TACH", "KILL", "WS1", "WS2", "WS3", "WS4", "5V_OUT", "5V_OUT",
                         "GND", "GND", "5V_OUT", "5V_OUT", "GND", "GND", "GND", "GND"], 1):
    conn(net, f"J20.{i}")
P("J21", AMPSEAL, "Sensors / CAN", "1-776087-1", "TE", "", 13.5, SC_Y0["J21"], 270)
for i, net in enumerate([f"AIN{k}" for k in range(1, 9)] + ["CAN1H", "CAN1L", "CAN2H", "CAN2L", "SPEED_OUT", "SHIFT_OUT", "GND"]
                        + ["5V_OUT"] * 4 + ["GND"] * 4, 1):
    conn(net, f"J21.{i}")
P("J22", AMPSEAL, "Injectors / low-side", "1-776087-1", "TE", "", 13.5, SC_Y0["J22"], 270)
J22_PINS = {1: "LSO1", 2: "LSO2", 3: "LSO3", 9: "LSO4", 10: "LSO5", 16: "LSO6", 17: "LSO7", 18: "LSO8",   # top pins: low-side
            4: "INJ1_D", 5: "INJ2_D", 6: "INJ3_D", 7: "INJ4_D", 8: "INJ5_D",                          # from the DME
            19: "INJ1_I", 20: "INJ2_I", 21: "INJ3_I", 22: "INJ4_I", 23: "INJ5_I",                     # to the injectors
            11: "INJ6_D", 12: "INJ6_I", 13: "GND", 14: "GND", 15: "GND"}
for pin, net in J22_PINS.items():
    conn(net, f"J22.{pin}")

# ================================================================== reverse-battery protection (ideal diode, 6 FETs)
P("J1", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", "BATTERY IN M5", "", "", "", 191.0, 88.0)
conn("VBAT_IN", "J1.1")
P("J6", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", "GND stud M5", "", "", "", 68.5, 188.0)
conn("GND", "J6.1")
FET_Y = [69.0 + 6.5 * i for i in range(6)]
for i, y in enumerate(FET_Y, 1):
    P(f"Q6{i}", "Package_TO_SOT_SMD:TDSON-8-1", "BSC028N06LS3", "BSC028N06LS3 G", "Infineon", "C534316", 179.0, y, 180)
    conn("VBAT_IN", f"Q6{i}.1", f"Q6{i}.2", f"Q6{i}.3")   # source: battery side
    conn("FET_G", f"Q6{i}.4")
    conn("VBAT", f"Q6{i}.5")                              # drain (tab): protected board supply
P("U60", "Package_TO_SOT_SMD:SOT-23-6", "LM74700-Q1", "LM74700QDBVRQ1", "TI", "C2941042", 186.0, 115.0, 0)
conn("LM_VCAP", "U60.VCAP")
conn("GND", "U60.GND")
conn("VBAT_IN", "U60.EN", "U60.ANODE")
conn("VBAT", "U60.CATHODE")
conn("FET_G", "U60.GATE")
cap("C60", "100nF", "LM_VCAP", "VBAT_IN", 186.0, 118.5, 0)
P("D60", "Diode_SMD:D_SMC", "SMCJ24CA", "SMCJ24CA", "Littelfuse", "C151279", 193.5, 104.0, 90)   # bidirectional: safe when reversed
conn("VBAT_IN", "D60.1")
conn("GND", "D60.2")
res("R5401", "120k", "VBAT_IN", "VBIN_S", 191.0, 115.0, 90)          # battery-side voltage for the firmware

# ================================================================== sleep mode (the logic supply switches off when parked)
nfet("Q70", "PWR_HOLD", "BUCK_OFF", 59.5, 13.0, 90)                  # firmware hold (expander pin: survives an ESP32 reset)
nfet("Q71", "IGN_Q", "BUCK_OFF", 59.5, 17.5, 90)                     # ignition latched: never sleep with the engine on
res("R70", "22k", "VIN_LOG", "BUCK_OFF", 59.5, 21.0, 90)             # default: buck OFF. 22k (was 100k): the start-button
                                                                       # diode loads BUCK_OFF; 22k keeps it over 2 V down to 9 V
res("R790", "100k", "PWR_HOLD", "GND", 59.5, 24.5, 90)
part("D70", "Diode_SMD:D_SOD-123", "BZT52C15", "BZT52C15", "", "", 59.5, 28.5, 90)
conn("BUCK_OFF", "D70.1")                                              # keeps the ON/OFF pin under its 25 V limit
conn("GND", "D70.2")
part("D71", "Diode_SMD:D_SOD-123", "B5819W", "B5819W", "CJ", "C8598", 59.5, 33.5, 90)
conn("INPUT3", "D71.1")                                                # start button to ground wakes the board
conn("BUCK_OFF", "D71.2")

# ================================================================== switchable 4.7k pull-ups to 5 V on all 15 inputs (P-FET + resistor arrays)
PU_NETS = [f"INPUT{k}" for k in range(1, 8)] + [f"AIN{k}" for k in range(1, 9)]
for n, net in enumerate(PU_NETS, 1):
    x, y = 100.0 + 5.0 * ((n - 1) % 5), 112.0 + 6.0 * ((n - 1) // 5)
    P(f"Q9{n:02d}", SOT23, "AO3401A", "AO3401A", "AOS", "C15127", x, y, 0)
    conn(f"PU_G{n}", f"Q9{n:02d}.1")       # gate: expander pin pulls low = pull-up on (PCA9555 I/O are 5 V tolerant)
    conn("5V_OUT", f"Q9{n:02d}.2")         # source
    conn(f"PU_D{n}", f"Q9{n:02d}.3")       # drain
RARR = "Resistor_SMD:R_Array_Convex_4x0603"
for a in range(4):                         # 4 x 100k gate arrays, 4 x 4.7k pull-up arrays (element n: pins n and 9-n)
    chans = [4 * a + e + 1 for e in range(4)]
    P(f"RN{a + 1}", RARR, "4x100k", "4D03WGJ0104T5E", "UNI-ROYAL", "", 98.0 + 4.0 * a, 131.0, 0)
    P(f"RN{a + 5}", RARR, "4x4.7k", "4D03WGJ0472T5E", "UNI-ROYAL", "", 114.0 + 4.0 * a, 131.0, 0)
    for e, n in enumerate(chans, 1):
        if n <= 15:
            conn("5V_OUT", f"RN{a + 1}.{e}")
            conn(f"PU_G{n}", f"RN{a + 1}.{9 - e}")
            conn(f"PU_D{n}", f"RN{a + 5}.{e}")
            conn(PU_NETS[n - 1], f"RN{a + 5}.{9 - e}")
        else:                              # spare element: both ends to 5 V
            conn("5V_OUT", f"RN{a + 1}.{e}", f"RN{a + 1}.{9 - e}", f"RN{a + 5}.{e}", f"RN{a + 5}.{9 - e}")

# ================================================================== module protection
part("D73", "Diode_SMD:D_SOD-123", "B5819W", "B5819W", "CJ", "C8598", 107.5, 72.0, 90)
conn("5V_OUT", "D73.1")                    # a 12 V short on the sensor supply can't back-feed the 5 V rail
conn("5V_F", "D73.2")
for i in range(1, 9):                      # each low-side output behind its own resettable fuse
    part(f"F3{i}", "Fuse:Fuse_1206_3216Metric", "PTC 0.35A", "MF-NSMF035-2", "Bourns", "", 82.0, 105.5 + 2.4 * (i - 1), 0)
    conn(f"LSR{i}", f"F3{i}.1")
    conn(f"LSO{i}", f"F3{i}.2")
P("U62", SOT23, "MCP9700A", "MCP9700AT-E/TT", "Microchip", "", 172.0, 63.0, 0)   # board temperature by the switch column
conn("+3V3", "U62.1")
conn("TEMP1", "U62.2")
conn("GND", "U62.3")
cap("C620", "100nF", "+3V3", "GND", 167.5, 63.0, 90)
P("U63", SOT23, "MCP9700A", "MCP9700AT-E/TT", "Microchip", "", 179.0, 115.0, 0)  # temperature by the battery FETs
conn("+3V3", "U63.1")
conn("TEMP2", "U63.2")
conn("GND", "U63.3")
cap("C630", "100nF", "+3V3", "GND", 179.0, 118.5, 0)

# ================================================================== GPS backup supply (hot starts in seconds)
part("D72", "Diode_SMD:D_SOD-123", "B5819W", "B5819W", "CJ", "C8598", 51.0, 126.0, 0)
conn("GPS_VB_RAW", "D72.1")
conn("+3V3_GPS", "D72.2")
part("R791", R0603, "120", "0603WAF1200T5E", "UNI-ROYAL", "", 51.0, 129.0, 0)
conn("GPS_VB_RAW", "R791.1")
conn("GPS_VBCKP", "R791.2")
P("C790", "Capacitor_THT:CP_Radial_D12.5mm_P5.00mm", "0.47F 5.5V supercap", "0.47 F 5.5 V radial supercapacitor, D <= 12.5 mm, 5 mm pitch",
  "", "", 40.0, 131.0, 0)
conn("GPS_VBCKP", "C790.1")
conn("GND", "C790.2")

# ================================================================== PWM on every switched output (PCA9685, I2C 0x40)
P("U61", "Package_SO:TSSOP-28_4.4x9.7mm_P0.65mm", "PCA9685PW", "PCA9685PW,118", "NXP", "C2678753", 120.0, 95.0, 0)
conn("GND", "U61.A0", "U61.A1", "U61.A2", "U61.A3", "U61.A4", "U61.A5", "U61.EXTCLK", "U61.VSS")
conn("+3V3", "U61.VDD")
conn("I2C_SDA", "U61.SDA")
conn("I2C_SCL", "U61.SCL")
conn("PCA_OE_N", "U61.~{OE}")
for k in range(5, 19):
    conn(f"GPIO_IN{k}", f"U61.LED{k - 5}")         # outputs 5-18
conn("HB1_PWM", "U61.LED14")
conn("HB2_PWM", "U61.LED15")
cap("C610", "100nF", "+3V3", "GND", 120.0, 87.5, 0)
res("R610", "10k", "+3V3", "PCA_OE_N", 114.5, 87.5, 0)   # outputs disabled until the firmware enables them
res("R611", "10k", "HB1_PWM", "GND", 125.5, 87.5, 0)
res("R612", "10k", "HB2_PWM", "GND", 129.0, 87.5, 0)

# ================================================================== two H-bridges (4 x BTN8982TA half-bridges), bottom edge
HB_X = {1: 77.0, 2: 90.0, 3: 103.0, 4: 116.0}
HB_Y = 172.0
HB_NETS = {1: ("HB1A", "HB1_PWM", "HB1_EN", "HB1_IS"), 2: ("HB1B", "HB1_DIR", "HB1_EN", "HB1_IS"),
           3: ("HB2A", "HB2_PWM", "HB2_EN", "HB2_IS"), 4: ("HB2B", "HB2_DIR", "HB2_EN", "HB2_IS")}
for i, x in HB_X.items():
    out, inn, inh, isn = HB_NETS[i]
    P(f"U7{i}", "Package_TO_SOT_SMD:TO-263-7_TabPin8", "BTN8982TA", "BTN8982TA", "Infineon", "C74175", x, HB_Y, 270)
    conn("GND", f"U7{i}.1")
    conn(inn, f"U7{i}.2")
    conn(inh, f"U7{i}.3")
    conn(out, f"U7{i}.4", f"U7{i}.8")     # OUT lead + tab
    conn(f"SR{i}", f"U7{i}.5")
    conn(isn, f"U7{i}.6")
    conn("VBAT", f"U7{i}.7")
    res(f"R710{i}", "5.1k", f"SR{i}", "GND", x - 1.27, 152.5, 90)   # slew rate (check against the datasheet)
for n, (net, x) in enumerate((("HB1_DIR", 124.0), ("HB1_EN", 127.0), ("HB2_DIR", 130.0), ("HB2_EN", 133.0))):
    res(f"R72{n + 10}", "10k", net, "GND", x, 66.5, 90)           # bridges off at power-up (by expander U14)
for i, x in enumerate([76.0, 89.0, 102.0, 115.0], 1):
    part(f"C7{i}", "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "MVK 50V47 8*10", "SamYoung", "C165625", x, 143.0, 0)
    conn("VBAT", f"C7{i}.1")
    conn("GND", f"C7{i}.2")
cap("C75", "100nF", "VBAT", "GND", 82.5, 150.0, 0)
cap("C76", "100nF", "VBAT", "GND", 108.5, 150.0, 0)
J14_X1 = (HB_X[1] + HB_X[4]) / 2 - 1.5 * 5.08
P("J14", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-3-4-5.08_1x04_P5.08mm_Horizontal",
  "H-bridge outputs", "MKDS 3/4-5,08 (24 A per pin)", "Phoenix Contact", "", J14_X1, BH - 7.5, 0)
for i, net in enumerate(["HB1A", "HB1B", "HB2A", "HB2B"], 1):
    conn(net, f"J14.{i}")

# ================================================================== fourth ADC (H-bridge current, battery-side voltage, temperature)
P("U54", "Package_SO:TSSOP-10_3x3mm_P0.5mm", "ADS1115IDGS", "ADS1115IDGSR", "TI", "C37593", 66.0, 160.5, 0)
conn("I2C_SCL", "U54.ADDR", "U54.SCL")    # 0x4B
conn("I2C_SDA", "U54.SDA")
conn("GND", "U54.GND")
conn("+3V3", "U54.VDD")
conn("ADC_HB1", "U54.AIN0")
conn("ADC_HB2", "U54.AIN1")
conn("VBIN_S", "U54.AIN2")
conn("TEMP2", "U54.AIN3")
cap("C540", "100nF", "+3V3", "GND", 66.0, 156.5, 0)
for n, y0 in ((1, 134.0), (2, 145.0)):
    res(f"R54{n}1", "1k", f"HB{n}_IS", "GND", 66.0, y0, 0)
    res(f"R54{n}2", "10k", f"HB{n}_IS", f"ADC_HB{n}", 66.0, y0 + 2.5, 0)
    clamp(f"D54{n}", f"ADC_HB{n}", 66.0, y0 + 5.5, 0)
    cap(f"C54{n}", "10nF", f"ADC_HB{n}", "GND", 66.0, y0 + 8.5, 0)
res("R5402", "10k", "VBIN_S", "GND", 66.0, 165.0, 0)
cap("C5403", "10nF", "VBIN_S", "GND", 66.0, 167.5, 0)

# ================================================================== mounting holes (H5-H7 also press the hot areas onto the thermal pad)
for i, (x, y) in enumerate([(59.5, 4), (BW - 4, 4), (18.5, BH - 2.5), (BW - 4, BH - 4), (59, 92), (150, 62), (123.5, 188)], 1):
    part(f"H{i}", "MountingHole:MountingHole_3.2mm_M3", "M3", "", "", "", x, y)

# ================================================================== rev G: 15 more universal inputs (IN8-IN22) in a new top band
# Coordinates here are in rev F's frame (the band is y -64.5..0); everything is moved down by DY at the end of the file.
DY = 64.5
P("J23", AMPSEAL, "Inputs 2", "1-776087-1", "TE", "", 13.5, SC_Y0["J20"] - DY, 270)
for i, net in enumerate([f"INPUT{k}" for k in range(8, 23)] + ["GND"] * 4 + ["5V_OUT"] * 2 + ["GND"] * 2, 1):
    conn(net, f"J23.{i}")
# Same conditioning as IN1-IN7: 22k / 4.7k divider (0-16 V -> 0-2.8 V), 10 nF, BAT54S clamp to 0 V / 3.3 V
for i, k in enumerate(range(8, 23)):
    x = 48.0 + i * 4.3
    res(f"R40{i:02d}1", "22k", f"INPUT{k}", f"SEN{k}", x, -58.0, 90)
    res(f"R40{i:02d}2", "4.7k", f"SEN{k}", "GND", x, -53.5, 90)
    cap(f"C40{i:02d}1", "10nF", f"SEN{k}", "GND", x, -49.0, 90)
    clamp(f"D40{i:02d}", f"SEN{k}", x, -44.5)
# 16:1 mux: channel 0 = IN7 (moved off IO10), channels 1-15 = IN8-IN22; select lines from U11 (PCA9536, 0x41), right
# beside it. (A first try drove them from U4 P0.1-P0.4, but those pins sit in a pocket of rev F copper with no way up.)
P("U20", "Package_SO:SSOP-24_5.3x8.2mm_P0.65mm", "CD74HC4067SM96", "CD74HC4067SM96", "TI", "C98457", 125.0, -47.0, 0)
conn("+3V3", "U20.VCC")
conn("GND", "U20.GND", "U20.~{E}")
conn("MUX_OUT", "U20.COM")
conn("SEN7", "U20.I0")
for k in range(8, 23):
    conn(f"SEN{k}", f"U20.I{k - 7}")
P("U11", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "PCA9536D", "PCA9536D,118", "NXP", "C2688883", 137.0, -47.0, 0)
conn("+3V3", "U11.VDD")
conn("GND", "U11.VSS")
conn("I2C_SDA", "U11.SDA")
conn("I2C_SCL", "U11.SCL")
for b in range(4):
    conn(f"MUX_S{b}", f"U20.S{b}", f"U11.IO{b}")
cap("C210", "100nF", "+3V3", "GND", 137.0, -41.5, 0)
cap("C200", "100nF", "+3V3", "GND", 125.0, -40.0, 0)
# Pull-up enables for IN8-IN22: fifth PCA9555 at 0x24 (A2 high)
P("U19", "Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm", "PCA9555PW", "PCA9555PW,118", "NXP", "C128392", 125.0, -27.0, 0)
conn("+3V3", "U19.VDD", "U19.A2")
conn("GND", "U19.VSS", "U19.A0", "U19.A1")
conn("I2C_SDA", "U19.SDA")
conn("I2C_SCL", "U19.SCL")
cap("C190", "100nF", "+3V3", "GND", 125.0, -20.0, 0)
for n in range(16, 31):                     # PU_G16..30 -> U19 P0.0-P1.6; P1.7 spare
    conn(f"PU_G{n}", f"U19.IO{(n - 16) // 8}_{(n - 16) % 8}")
for n in range(16, 31):                     # same P-FET switch as inputs 1-15
    x = 48.0 + (n - 16) * 4.3
    P(f"Q9{n:02d}", SOT23, "AO3401A", "AO3401A", "AOS", "C15127", x, -37.0, 0)
    conn(f"PU_G{n}", f"Q9{n:02d}.1")
    conn("5V_OUT", f"Q9{n:02d}.2")
    conn(f"PU_D{n}", f"Q9{n:02d}.3")
for a in range(4):
    chans = [16 + 4 * a + e for e in range(4)]
    P(f"RN{a + 9}", RARR, "4x100k", "4D03WGJ0104T5E", "UNI-ROYAL", "", 50.0 + 8.5 * a, -29.0, 0)
    P(f"RN{a + 13}", RARR, "4x4.7k", "4D03WGJ0472T5E", "UNI-ROYAL", "", 50.0 + 8.5 * a, -23.0, 0)
    for e, n in enumerate(chans, 1):
        if n <= 30:
            conn("5V_OUT", f"RN{a + 9}.{e}")
            conn(f"PU_G{n}", f"RN{a + 9}.{9 - e}")
            conn(f"PU_D{n}", f"RN{a + 13}.{e}")
            conn(f"INPUT{n - 8}", f"RN{a + 13}.{9 - e}")
        else:
            conn("5V_OUT", f"RN{a + 9}.{e}", f"RN{a + 9}.{9 - e}", f"RN{a + 13}.{e}", f"RN{a + 13}.{9 - e}")
PARTS["J5"].update(x=36.0, y=4.1 - DY, rot=180)   # USB-C stays on the (new) top edge
for i, (x, y) in enumerate([(BW - 4, 4 - DY), (118.0, 4 - DY), (45.0, -4.0)], 8):
    part(f"H{i}", "MountingHole:MountingHole_3.2mm_M3", "M3", "", "", "", x, y)
_FINAL[0] = False

# ================================================================== layout data used by make_board.py
POWER_NETS = ["VBAT", "VBAT_IN", "GND"] + [f"OUT{k}" for k in range(1, 19)] + ["HB1A", "HB1B", "HB2A", "HB2B"]
W_, H_ = BW, BH


def _trap(a0, a1, b0, b1, at, bt, horizontal):
    """Output copper from the chip (span a0..a1 at position at) to the terminal pin (span b0..b1 at bt)."""
    if horizontal:   # column: runs in +x
        return [(at, a0), (bt, b0), (bt, b1), (at, a1)]
    return [(a0, at), (a1, at), (b1, bt), (b0, bt)]


OUT_POLY = {}
for k in range(1, 17):
    if k <= 8:
        yc, yt = CH_Y[k], TERM[k][1]
        OUT_POLY[k] = _trap(yc - CH_P / 2 + 0.35, yc + CH_P / 2 - 0.35, yt - 2.19, yt + 2.19, PX + 2.0, W_ - 2.5, True)
    else:
        xc, xt = CH_X[k], TERM[k][0]
        OUT_POLY[k] = _trap(xc - CH_P / 2 + 0.35, xc + CH_P / 2 - 0.35, xt - 2.19, xt + 2.19, ROW_Y + 2.0, H_ - 2.5, False)
TABS = (159.5, 66.0, 180.5, 106.0)                # top-layer battery copper under the HC tabs and FET drains
VBIN_RECT = (180.9, 64.0, 197.2, 110.0)           # battery side of the FETs (top layer + inner 2)
VBAT_IN2 = [(PX - 14.0, 1.0), (PX + 1.6, 1.0), (PX + 1.6, 63.0), (180.5, 63.0), (180.5, 110.6), (W_ - 1.0, 110.6),
            (W_ - 1.0, 182.0), (60.0, 182.0), (60.0, 150.0), (68.0, 150.0), (68.0, 136.0), (124.0, 136.0), (124.0, 125.0),
            (159.0, 125.0), (159.0, 63.0), (PX - 14.0, 63.0)]
VBAT_F = [(PX - 1.6, 3.0), (PX + 1.6, 3.0), (PX + 1.6, CH_Y[8] + 4.0), (PX - 1.6, CH_Y[8] + 4.0)]
VBAT_ROW_F = [(CH_X[9] - 4.0, ROW_Y - 1.6), (CH_X[16] + 4.0, ROW_Y - 1.6), (CH_X[16] + 4.0, ROW_Y + 1.6), (CH_X[9] - 4.0, ROW_Y + 1.6)]
VBAT_B = [(PX - 14.0, 1.0), (PX + 1.6, 1.0), (PX + 1.6, 63.0), (180.5, 63.0), (180.5, 106.0), (159.5, 106.0), (159.5, 63.0),
          (PX - 14.0, 63.0)]
VBAT_STITCH = [(PX - 13, PX - 1, 4, CH_Y[8] + 3), (160.5, 179.5, 67, 105)]
U1_EP_GRID = True
VBAT_F2 = [(TABS[0], TABS[1]), (TABS[2], TABS[1]), (TABS[2], TABS[3]), (TABS[0], TABS[3])]
HC_OUT = {17: (139.5, 73.25, 158.0, 83.8), 18: (139.5, 93.25, 158.0, 103.8)}
HB_TERM = {i: J14_X1 + 5.08 * (i - 1) for i in range(1, 5)}
HB_OUT = {}
for i, net in enumerate(["HB1A", "HB1B", "HB2A", "HB2B"], 1):
    HB_OUT[net] = [(HB_X[i] - 5.4, HB_Y - 4.5), (HB_X[i] + 5.4, HB_Y - 4.5), (HB_TERM[i] + 2.19, H_ - 2.5), (HB_TERM[i] - 2.19, H_ - 2.5)]
HB_VS_Y = (156.0, 157.4, 158.8, 160.2)
HB_VS = {i: (x - 6.0, 155.3, x - 3.41, 161.4) for i, x in HB_X.items()}
HB_GND = {i: (x + 3.41, 155.3, x + 6.0, 161.4) for i, x in HB_X.items()}
KEEPOUTS = [TABS] + list(HC_OUT.values()) + list(HB_OUT.values()) + list(HB_VS.values()) + list(HB_GND.values()) + list(OUT_POLY.values())
LABELS = [("M50 PMU rev G", 40, BH - 3.0, 1.2, 0), ("2026-12", 40, BH - 5.0, 0.9, 0),
          ("BATTERY IN", 191, 95.5, 1.0, 0), ("GND", 68.5, 194.6, 1.0, 0), ("17 HC1", 147, 85.0, 1.0, 0),
          ("18 HC2", 147, 105.2, 1.0, 0),
          ("INPUTS", 16.9, SC_Y0["J20"] + 14, 0.9, 90), ("SENSORS / CAN", 16.9, SC_Y0["J21"] + 14, 0.9, 90),
          ("INJECTORS / LOW-SIDE", 16.9, SC_Y0["J22"] + 14, 0.9, 90), ("USB", 36.0, 10.0 - DY, 0.9, 0),
          ("INPUTS 2", 16.9, SC_Y0["J20"] - DY + 14, 0.9, 90)]
LABELS += [(f"{k}", TERM[k][0] - 4.6, TERM[k][1], 0.9, 0) for k in range(1, 9)]
LABELS += [(f"{k}", TERM[k][0], TERM[k][1] - 7.5, 0.9, 0) for k in range(9, 17)]   # clear of the MKDS 3 body outline (top at 182.5)
LABELS += [(n, HB_TERM[i] , H_ - 7.5 - 4.4, 0.8, 0) for i, n in enumerate(["1A", "1B", "2A", "2B"], 1)]
BACK_LABELS = [("THERMAL PAD AREA: insulating pad to case", 172.0, 35.0, 1.2, 90),
               ("THERMAL PAD AREA", 150.0, 175.0, 1.2, 0)]

# rev F: extra M3 holes for clamping the board to the case's base plate. They are added after routing, only where
# the finished board has room (see make_board.add_mount_holes); the accepted list goes to mount_holes.json.
MOUNT_CANDIDATES = [(80, 4), (100, 4), (120, 4), (145, 4), (194, 62), (194, 122), (194, 140), (194, 160),
                    (30, 193.5), (48, 193.5), (112, 193.5), (180, 193.5),
                    (160, 112), (150, 120), (128, 150), (145, 150), (100, 160), (95, 100), (140, 125), (45, 100),
                    (60, 60), (90, 60), (130, 30), (160, 30), (110, 140), (170, 140)]


# ================================================================== rev G: move everything down by DY (the new top band)
def _pts(v):
    return [(x, y + DY) for x, y in v]


def _rect(r):
    return (r[0], r[1] + DY, r[2], r[3] + DY)


for _p in PARTS.values():
    _p["y"] += DY
CH_Y = {k: y + DY for k, y in CH_Y.items()}
TERM = {k: (x, y + DY) for k, (x, y) in TERM.items()}
SC_Y0 = {k: y + DY for k, y in SC_Y0.items()}
SC_Y0["J23"] = SC_Y0["J20"] - DY
OUT_POLY = {k: _pts(v) for k, v in OUT_POLY.items()}
TABS = _rect(TABS)
VBIN_RECT = _rect(VBIN_RECT)
VBAT_IN2, VBAT_F, VBAT_ROW_F, VBAT_B, VBAT_F2 = (_pts(v) for v in (VBAT_IN2, VBAT_F, VBAT_ROW_F, VBAT_B, VBAT_F2))
VBAT_STITCH = [(x0, x1, y0 + DY, y1 + DY) for x0, x1, y0, y1 in VBAT_STITCH]
HC_OUT = {k: _rect(r) for k, r in HC_OUT.items()}
HB_OUT = {k: _pts(v) for k, v in HB_OUT.items()}
HB_Y += DY
HB_VS_Y = tuple(y + DY for y in HB_VS_Y)
HB_VS = {k: _rect(r) for k, r in HB_VS.items()}
HB_GND = {k: _rect(r) for k, r in HB_GND.items()}
ROW_Y += DY
KEEPOUTS = [TABS] + list(HC_OUT.values()) + list(HB_OUT.values()) + list(HB_VS.values()) + list(HB_GND.values()) + list(OUT_POLY.values())
LABELS = [(t, x, y + DY, sz, r) for t, x, y, sz, r in LABELS]
BACK_LABELS = [(t, x, y + DY, sz, r) for t, x, y, sz, r in BACK_LABELS]
MOUNT_CANDIDATES = [(x, y + DY) for x, y in MOUNT_CANDIDATES] + [(150, 4), (175, 4), (150, 30), (180, 40), (100, 60)]
BH += DY
H_ = BH
BOARD["h"] = BH
