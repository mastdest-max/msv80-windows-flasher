"""M50 PMU rev D: 16 + 2 high-current channel power module + piggyback controller, with IMU, GPS,
8 low-side outputs and 8 extra 0-5 V sensor inputs. Single source of truth.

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

BOARD = {"name": "m50-pmu-rev-d", "w": 174.0, "h": 180.0, "layers": 4}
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
}
# dual-unit chips: wired by pad number, listed here so the checker knows every pin must be used
NUMERIC = {"U2": 14, "U9": 8, "U10": 8}

PARTS = {}
NETS = {}


def part(ref, fp, value, mpn="", mfr="", lcsc="", x=0.0, y=0.0, rot=0, dnp=False):
    assert ref not in PARTS, f"duplicate ref {ref}"
    PARTS[ref] = dict(fp=fp, value=value, mpn=mpn, mfr=mfr, lcsc=lcsc, x=x, y=y, rot=rot, dnp=dnp)


def conn(net, *pins):
    NETS.setdefault(net, []).extend(pins)


R0805 = "Resistor_SMD:R_0805_2012Metric"
C0805 = "Capacitor_SMD:C_0805_2012Metric"
C1206 = "Capacitor_SMD:C_1206_3216Metric"
SOT23 = "Package_TO_SOT_SMD:SOT-23"
RCODE = {"0": "0000", "120": "1200", "680": "6800", "1k": "1001", "1.2k": "1201", "2.2k": "2201",
         "4.7k": "4701", "5.1k": "5101", "10k": "1002", "18k": "1802", "22k": "2202", "47k": "4702", "100k": "1003", "1M": "1004",
         "10": "100J"}
RLCSC = {"4.7k": "C17673", "0": "C17477", "10k": "C17414", "1k": "C17513", "10": "C17415", "18k": "C17506"}   # checked on jlcpcb.com
CAPS = {
    ("100nF", C0805): ("CC0805KRX7R9BB104", "YAGEO", "C49678", "50V"),
    ("10nF", C0805): ("CL21B103KBANNNC", "Samsung", "", "50V"),
    ("1nF", C0805): ("CL21B102KBANNNC", "Samsung", "", "50V"),
    ("33pF", C0805): ("CL21C330JBANNNC", "Samsung", "", "50V"),
    ("1uF", C0805): ("CL21B105KAFNNNE", "Samsung", "", "25V"),
    ("10uF", C0805): ("CL21A106KAYNNNE", "Samsung", "", "25V"),
    ("22uF", C1206): ("CL31A226KAHNNNE", "Samsung", "", "25V"),
}


def res(ref, val, a, b, x, y, rot=0, dnp=False):
    part(ref, R0805, val, f"0805W8F{RCODE[val]}T5E", "UNI-ROYAL", RLCSC.get(val, ""), x, y, rot, dnp)
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")


def cap(ref, val, a, b, x, y, rot=0, fp=C0805):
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
part("J1", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", "VBAT stud M5", "", "", "", 11.5, 13.5)
conn("VBAT", "J1.1")
part("J6", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", "GND stud M5", "", "", "", 11.5, 31.5)
conn("GND", "J6.1")
part("J11", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", "VBAT stud 2 M5", "", "", "", 118, 150)
conn("VBAT", "J11.1")            # second battery feed for outputs 9-16
part("D1", "Diode_SMD:D_SMC", "SMCJ24A", "SMCJ24A", "Boarden", "C967198", 21, 22, 270)
conn("VBAT", "D1.1")
conn("GND", "D1.2")
part("C1", "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "MVK 50V47 8*10", "SamYoung", "C165625", 24, 8, 0)
conn("VBAT", "C1.1")
conn("GND", "C1.2")
part("F1", "Fuse:Fuse_1206_3216Metric", "1A 63V fast", "0466001.NR", "Littelfuse", "", 21, 30, 270)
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
conn("GND", "U5.~{ON}/OFF")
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
    "SEN5": "IO8", "SEN6": "IO9", "SEN7": "IO10", "SPI_SCK": "IO11", "SPI_MOSI": "IO12", "SPI_MISO": "IO13",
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
for k in range(5, 9):
    conn(f"GPIO_IN{k}", f"U4.IO0_{k - 5}")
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
    conn(f"GPIO_IN{k}", f"U14.IO0_{k - 9}")
    conn(f"DEN_G{k}", f"U14.IO1_{k - 9}")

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
PX = 152.0
CH_Y = {k: 14.0 + (k - 1) * 10.16 + (3.0 if k > 8 else 0.0) for k in range(1, 17)}   # 3 mm gap between the two terminals
CH_NAME = {1: "IGN", 2: "INJ", 3: "FAN", 4: "START", 5: "LIGHTS", 6: "AUX1", 7: "AUX2", 8: "DASH",
           9: "RADIO", 10: "AMP REM", 11: "AUX3", 12: "AUX4", 13: "AUX5", 14: "AUX6", 15: "AUX7", 16: "AUX8"}
for k in range(1, 17):
    y = CH_Y[k]
    u = f"U2{k}" if k <= 8 else f"U3{k - 8}"
    part(u, "Package_SO:Infineon_PG-TSDSO-14-22", "BTS7004-1EPP", "BTS7004-1EPP", "Infineon", "C534825", PX, y, 0)
    conn("VBAT", f"{u}.VS")
    conn("GND", f"{u}.GND")
    conn(f"IN{k}", f"{u}.IN")
    conn(f"DEN{k}", f"{u}.DEN")
    conn("IS_BUS", f"{u}.IS")                            # all IS pins share one sense resistor (DEN selects)
    conn(f"OUT{k}", f"{u}.8", f"{u}.9", f"{u}.10", f"{u}.12", f"{u}.13", f"{u}.14")
    src = "IGN_Q" if k in (1, 2) else f"GPIO_IN{k}"
    res(f"R{k}01", "4.7k", src, f"IN{k}", PX - 7.0, y - 1.6, 0)
    res(f"R{k}02", "4.7k", f"DEN_G{k}", f"DEN{k}", PX - 7.0, y + 1.6, 0)
    res(f"R{k}03", "10k", f"DEN_G{k}", "GND", PX - 11.0, y + 1.6, 0)    # expander pins float high at reset
    if k >= 3:
        res(f"R{k}04", "10k", f"GPIO_IN{k}", "GND", PX - 11.0, y - 1.6, 0)   # default OFF
    cap(f"C{k}01", "100nF", "VBAT", "GND", PX, y - 4.3, 0)
    cap(f"C{k}02", "10nF", f"OUT{k}", "GND", PX + 7.0, y, 90)
res("R305", "10k", "GPIO_IN3", "+3V3", PX - 15.0, CH_Y[3] - 1.6, 0, dnp=True)   # fit, and leave R304 off, for fan default ON
res("R10", "1.2k", "IS_BUS", "GND", PX - 15.0, CH_Y[5] + 1.6, 0)                  # current sense resistor
res("R11", "4.7k", "IS_BUS", "ADC_IS", PX - 15.0, CH_Y[6] + 1.6, 0)
cap("C13", "10nF", "ADC_IS", "GND", PX - 15.0, CH_Y[7] + 1.6, 0)

part("J2", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-16-5.08_1x16_P5.08mm_Horizontal",
     "Outputs 8x2", "MKDS 1,5/16-5,08 (or 2 x MKDS 1,5/8-5,08)", "Phoenix Contact", "", BOARD["w"] - 7.5, CH_Y[8] + 2.54, 90)
for k in range(1, 9):
    conn(f"OUT{k}", f"J2.{17 - 2 * k}", f"J2.{18 - 2 * k}")   # pin 1 at the bottom: channel 8
part("J10", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-16-5.08_1x16_P5.08mm_Horizontal",
     "Outputs 9-16", "MKDS 1,5/16-5,08 (or 2 x MKDS 1,5/8-5,08)", "Phoenix Contact", "", BOARD["w"] - 7.5, CH_Y[16] + 2.54, 90)
for k in range(9, 17):
    conn(f"OUT{k}", f"J10.{33 - 2 * k}", f"J10.{34 - 2 * k}")  # pin 1 at the bottom: channel 16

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

part("J3", "Connector_Molex:Molex_Micro-Fit_3.0_43045-1412_2x07_P3.00mm_Vertical",
     "Injectors", "43045-1412", "Molex", "", 88.0, 92.0, 0)
for k in range(1, 7):
    conn(f"INJ{k}_D", f"J3.{k}")       # top row: wires from the DME
    conn(f"INJ{k}_I", f"J3.{k + 7}")   # bottom row: wires to the injectors
conn("GND", "J3.7", "J3.14")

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
    res(f"R6{k}", "10k", f"WS{k}", f"WS_P{k}", x, 49, 90)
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
    res(f"R30{i}2", "4.7k", sig, "GND", x, 68.5, 90)
    cap(f"C30{i}1", "10nF", sig, "GND", x, 73, 90)
    clamp(f"D30{i}", sig, x, 77.5)
    res(f"R30{i}3", "2.2k", pin, "VIN_LOG", x, 59.5, 90, dnp=True)  # fit for switch-to-ground inputs

part("J4", "Connector_Molex:Molex_Micro-Fit_3.0_43045-1812_2x09_P3.00mm_Vertical",
     "Inputs", "43045-1812", "Molex", "", 50.0, 92.0, 0)
IO_PINS = ["INPUT1", "INPUT2", "INPUT3", "INPUT4", "INPUT5", "INPUT6", "INPUT7", "TACH", "KILL",
           "WS1", "WS2", "WS3", "WS4", "GND", "GND", "5V_OUT", "GND", "GND"]
for i, net in enumerate(IO_PINS, 1):
    conn(net, f"J4.{i}")
part("F2", "Fuse:Fuse_1206_3216Metric", "PTC 0.5A", "MF-MSMF050-2", "Bourns", "", 83, 83, 90)
conn("+5V", "F2.1")
conn("5V_OUT", "F2.2")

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
part("J9", "Connector_Molex:Molex_Micro-Fit_3.0_43045-0812_2x04_P3.00mm_Vertical",
     "Dash / CAN", "43045-0812", "Molex", "", 121.0, 92.0, 0)
for i, net in enumerate(["CAN1H", "CAN1L", "CAN2H", "CAN2L", "SPEED_OUT", "SHIFT_OUT", "GND", "GND"], 1):
    conn(net, f"J9.{i}")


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
conn("GPIO_IN17", "U15.IO1_0")
conn("GPIO_IN18", "U15.IO1_1")
res("R2209", "10k", "GPIO_IN17", "GND", 66.0, 118.5, 90)
res("R2210", "10k", "GPIO_IN18", "GND", 68.0, 118.5, 90)
part("U16", "Package_SO:SOIC-18W_7.5x11.6mm_P1.27mm", "TBD62083AFWG", "TBD62083AFWG(Z,EHZ", "Toshiba", "C108880", 52, 150, 0)
for i in range(1, 9):
    conn(f"LS_G{i}", f"U16.{i}")          # I1-I8
    conn(f"LSO{i}", f"U16.{19 - i}")      # O1-O8 (pins 18 down to 11)
conn("GND", "U16.9")
conn("VBAT", "U16.10")                    # COM: clamp diodes for relay coils and solenoids
cap("C160", "100nF", "VBAT", "GND", 58.5, 158.5, 0)
part("J15", "Connector_Molex:Molex_Micro-Fit_3.0_43045-0812_2x04_P3.00mm_Vertical",
     "Low-side outputs", "43045-0812", "Molex", "", 44.0, 168.0, 0)
for i in range(1, 9):
    conn(f"LSO{i}", f"J15.{i}")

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
part("J16", "Connector_Molex:Molex_Micro-Fit_3.0_43045-1612_2x08_P3.00mm_Vertical",
     "Sensor inputs", "43045-1612", "Molex", "", 14.0, 168.0, 0)
for i, net in enumerate([f"AIN{k}" for k in range(1, 9)] + ["5V_OUT"] * 4 + ["GND"] * 4, 1):
    conn(net, f"J16.{i}")
part("U53", "Package_SO:TSSOP-10_3x3mm_P0.5mm", "ADS1115IDGS", "ADS1115IDGSR", "TI", "C37593", 72, 148, 0)
conn("I2C_SDA", "U53.ADDR", "U53.SDA")     # 0x4A
conn("I2C_SCL", "U53.SCL")
conn("GND", "U53.GND", "U53.AIN3")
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
conn("+3V3_GPS", "U18.6", "U18.7", "U18.8")   # V_BCKP, VCC_IO, VCC (no backup battery)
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

# ================================================================== mounting holes
for i, (x, y) in enumerate([(4, 4), (BOARD["w"] - 4, 4), (4, BOARD["h"] - 4), (150, BOARD["h"] - 4), (40, 132)], 1):   # H5 stiffens the board by the IMU
    part(f"H{i}", "MountingHole:MountingHole_3.2mm_M3", "M3", "", "", "", x, y)

# ================================================================== layout data used by make_board.py
POWER_NETS = ["VBAT", "GND"] + [f"OUT{k}" for k in range(1, 19)]
BANDS = {k: (CH_Y[k] - 4.78, CH_Y[k] + 4.78) for k in range(1, 17)}  # output copper per channel
OUT_X0, OUT_X1 = PX + 2.0, BOARD["w"] - 2.5
VBAT_IN2 = [(1, 1), (PX + 1.6, 1), (PX + 1.6, CH_Y[16] + 5.5), (PX - 18.5, CH_Y[16] + 5.5), (PX - 18.5, 167), (100.5, 167), (100.5, 133),
            (PX - 18.5, 133), (PX - 18.5, 22), (1, 22)]
VBAT_F = [(13.5, 0.8), (PX + 1.6, 0.8), (PX + 1.6, CH_Y[16] + 5.5), (PX - 1.6, CH_Y[16] + 5.5), (PX - 1.6, 3.6), (14, 3.6),
          (14, 14), (13.5, 14)]
VBAT_B = [(1, 1), (PX + 1.6, 1), (PX + 1.6, CH_Y[16] + 5.5), (PX - 18.5, CH_Y[16] + 5.5), (PX - 18.5, 167), (100.5, 167), (100.5, 133),
          (PX - 18.5, 133), (PX - 18.5, 18), (1, 18)]
VBAT_STITCH = [(16, PX - 4, 2.2, 2.2), (PX - 17, PX - 1, 6, CH_Y[16] + 4), (101.5, PX - 18, 134, 166)]
U1_EP_GRID = True
VBAT_F2 = [(100.5, 133), (PX - 18.5, 133), (PX - 18.5, 167), (100.5, 167)]          # top-layer battery copper under the HC tabs
HC_OUT = {17: (80.5, 140.85, 99.0, 151.4), 18: (80.5, 160.85, 99.0, 171.4)}           # x0, y0, x1, y1 of each HC output's copper
KEEPOUTS = [(100.5, 133, PX - 18.5, 167)] + list(HC_OUT.values())                   # router keep-outs on top and bottom
LABELS = [("M50 PMU rev D", 135, BOARD["h"] - 5.5, 1.2, 0), ("2026-12", 135, BOARD["h"] - 3.0, 0.9, 0),
          ("VBAT 2", 118, 158, 1.0, 0), ("17 HC1", 88, 152.6, 1.0, 0), ("18 HC2", 88, 173.2, 1.0, 0),
          ("SENSORS 1-8", 24.5, 176.5, 0.9, 0), ("LOW OUT 1-8", 48.5, 176.5, 0.9, 0), ("GPS ANT", 36.5, 129.5, 0.8, 0),
          ("IMU X+ ->", 48, 127.6, 0.8, 0),
          ("VBAT +12V", 11.5, 20.5, 1.0, 0), ("GND", 11.5, 38.5, 1.0, 0), ("USB", 3.0, 51.0, 0.9, 0)]
LABELS += [(f"{k} {CH_NAME[k]}", PX + 5.0, CH_Y[k], 0.9, 90) for k in range(1, 17)]
