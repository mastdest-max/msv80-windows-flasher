"""M50 PMU rev A: 4-channel digital power module. Single source of truth for the board.

Every part, footprint, pin connection and placement is defined here.
`make_board.py` turns it into a KiCad PCB, routes it and exports fab files;
`check.py` verifies it against the pin maps in KiCad's symbol library.

IC pins are written by NAME and resolved to pad numbers from KiCad's
verified symbols (see SYMBOL below), so a pin can't be typed wrong.

Rev A scope: 4 x 15 A smart high-side outputs (Infineon BTS7004-1EPP),
4 protected inputs, battery sense, CAN, USB-C programming, ESP32-S3.
It runs the fan, aux and small feeds; ignition and the DME relays stay on
relays until this board has proven itself.
"""

BOARD = {"name": "m50-pmu-rev-a", "w": 100.0, "h": 100.0, "layers": 4}

FP = "/usr/share/kicad/footprints"

# Symbol used to resolve pin names for each IC/connector ref (lib:name).
SYMBOL = {
    "U1": "RF_Module:ESP32-S3-WROOM-1",       # same pinout as -1U
    "U5": "Regulator_Switching:LM2596S-5",
    "U6": "Regulator_Linear:AMS1117-3.3",
    "U7": "Interface_CAN_LIN:SN65HVD230",
    "U8": "Power_Protection:USBLC6-2SC6",
    "D20": "Power_Protection:NUP2105L",
    **{f"U1{k}": "Power_Management:BTS7004-1EPP" for k in range(1, 5)},
    **{f"D1{k}": "Diode:BAT54S" for k in range(1, 5)},
}

# ref: (footprint lib:name, value, manufacturer part, manufacturer, LCSC, x, y, rotation, dnp)
PARTS = {}
NETS = {}


def part(ref, fp, value, mpn="", mfr="", lcsc="", x=0.0, y=0.0, rot=0, dnp=False):
    assert ref not in PARTS, f"duplicate ref {ref}"
    PARTS[ref] = dict(fp=fp, value=value, mpn=mpn, mfr=mfr, lcsc=lcsc, x=x, y=y, rot=rot, dnp=dnp)


def conn(net, *pins):
    """pins are 'REF.pin' where pin is a pad number or a symbol pin name."""
    NETS.setdefault(net, []).extend(pins)


R0805 = "Resistor_SMD:R_0805_2012Metric"
C0805 = "Capacitor_SMD:C_0805_2012Metric"
C1206 = "Capacitor_SMD:C_1206_3216Metric"


def res(ref, val, a, b, x, y, rot=0, dnp=False):
    code = {"0": "0000", "120": "1200", "1k": "1001", "1.2k": "1201", "2.2k": "2201", "4.7k": "4701",
            "5.1k": "5101", "10k": "1002", "22k": "2202", "100k": "1003"}[val]
    lcsc = {"4.7k": "C17673", "0": "C17477"}.get(val, "")      # verified JLCPCB Basic parts
    part(ref, R0805, val, f"0805W8F{code}T5E", "UNI-ROYAL", lcsc, x, y, rot, dnp)
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")


def cap(ref, val, a, b, x, y, rot=0, fp=C0805, volt="50V"):
    # exact JLCPCB Basic-library part numbers, so the BOM matcher can't guess wrong
    mpn, mfr, lcsc, rating = {
        ("100nF", C0805): ("CC0805KRX7R9BB104", "YAGEO", "C49678", "50V"),
        ("10nF", C0805): ("CL21B103KBANNNC", "Samsung", "", "50V"),
        ("1uF", C0805): ("CL21B105KAFNNNE", "Samsung", "", "25V"),
        ("10uF", C0805): ("CL21A106KAYNNNE", "Samsung", "", "25V"),
        ("22uF", C1206): ("CL31A226KAHNNNE", "Samsung", "", "25V"),
    }[(val, fp)]
    part(ref, fp, f"{val} {rating}", mpn, mfr, lcsc, x, y, rot)
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")


# ------------------------------------------------------------------ power entry
part("J1", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", "VBAT stud M5", "", "", "", 11.5, 13.5)
conn("VBAT", "J1.1")
part("J6", "MountingHole:MountingHole_5.3mm_M5_Pad_Via", "GND stud M5", "", "", "", 11.5, 31.5)
conn("GND", "J6.1")
part("D1", "Diode_SMD:D_SMC", "SMCJ24A", "SMCJ24A", "Boarden", "C967198", 21, 22, 270)
conn("VBAT", "D1.1")     # K
conn("GND", "D1.2")      # A
part("C1", "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "47uF 50V 8x10 SMD electrolytic", "", "", 24, 8, 0)
conn("VBAT", "C1.1")
conn("GND", "C1.2")

# logic supply: fuse -> reverse diode -> LM2596 5 V buck -> AMS1117 3.3 V
part("F1", "Fuse:Fuse_1206_3216Metric", "1A 63V fast", "0466001.NR", "Littelfuse", "", 21, 30, 270)
conn("VBAT", "F1.1")
conn("VBAT_F", "F1.2")
part("D2", "Diode_SMD:D_SMA", "SS34", "SS34", "MDD", "", 21, 36, 90)
conn("VIN_LOG", "D2.1")  # K
conn("VBAT_F", "D2.2")   # A
part("C2", "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "47uF 50V 8x10 SMD electrolytic", "", "", 29, 36, 0)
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
conn("SW", "D3.1")       # K
conn("GND", "D3.2")      # A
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
cap("C6", "10uF", "+5V", "GND", 31, 55, 90, volt="16V")
cap("C7", "22uF", "+3V3", "GND", 17, 55, 90, fp=C1206, volt="10V")
# USB power OR-ing (bench programming without 12 V)
part("D4", "Diode_SMD:D_SOD-123", "B5819W", "B5819W", "CJ", "C8598", 12, 52, 90)
conn("+5V", "D4.1")      # K
conn("VBUS", "D4.2")     # A
# 5 V sensor supply out, resettable fuse
part("F2", "Fuse:Fuse_1206_3216Metric", "PTC 0.5A", "MF-MSMF050-2", "Bourns", "", 75, 76, 0)
conn("+5V", "F2.1")
conn("5V_OUT", "F2.2")
# power LED
res("R1", "2.2k", "+3V3", "LED1_A", 38, 50, 0)
part("LED1", "LED_SMD:LED_0805_2012Metric", "green", "KT-0805G", "Hubei KENTO", "C2297", 38, 53, 0)
conn("GND", "LED1.1")
conn("LED1_A", "LED1.2")

# ------------------------------------------------------------------ ESP32-S3
part("U1", "RF_Module:ESP32-S3-WROOM-1U", "ESP32-S3-WROOM-1U-N8", "ESP32-S3-WROOM-1U-N8", "Espressif", "", 24, 73, 0)
conn("GND", "U1.1", "U1.40", "U1.41")
conn("+3V3", "U1.2")
conn("EN", "U1.EN")
conn("BOOT", "U1.IO0")
conn("USB_DN", "U1.IO19")
conn("USB_DP", "U1.IO20")
conn("LED_STAT", "U1.IO41")
conn("CAN_TX", "U1.IO39")
conn("CAN_RX", "U1.IO40")
conn("TXD0", "U1.TXD0")
conn("RXD0", "U1.RXD0")
conn("VSENSE", "U1.IO10")
cap("C10", "22uF", "+3V3", "GND", 11, 71, 90, fp=C1206, volt="10V")
cap("C11", "100nF", "+3V3", "GND", 11, 76, 90)
res("R2", "10k", "+3V3", "EN", 37, 60, 0)
cap("C12", "1uF", "EN", "GND", 37, 63, 0, volt="16V")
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
part("J7", "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical", "UART debug", "", "", "", 20, 90, 90, dnp=True)
conn("+3V3", "J7.1")
conn("TXD0", "J7.2")
conn("RXD0", "J7.3")
conn("GND", "J7.4")

# ------------------------------------------------------------------ USB-C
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

# ------------------------------------------------------------------ 4 output channels
GPIO_IN = {1: "IO11", 2: "IO12", 3: "IO13", 4: "IO14"}
GPIO_DEN = {1: "IO15", 2: "IO16", 3: "IO17", 4: "IO18"}
GPIO_IS = {1: "IO1", 2: "IO2", 3: "IO4", 4: "IO5"}
CH_Y = {1: 20.0, 2: 34.0, 3: 48.0, 4: 62.0}
PX = 64.0  # PROFET column x
for k in range(1, 5):
    y = CH_Y[k]
    u = f"U1{k}"
    part(u, "Package_SO:Infineon_PG-TSDSO-14-22", "BTS7004-1EPP", "BTS7004-1EPP", "Infineon", "C534825", PX, y, 0)
    conn("VBAT", f"{u}.VS")
    conn(f"PGND{k}", f"{u}.GND")
    conn(f"IN{k}", f"{u}.IN")
    conn(f"DEN{k}", f"{u}.DEN")
    conn(f"IS{k}", f"{u}.IS")
    conn(f"OUT{k}", f"{u}.8", f"{u}.9", f"{u}.10", f"{u}.12", f"{u}.13", f"{u}.14")
    # support parts, left of the chip
    res(f"R{k}01", "0", f"PGND{k}", "GND", PX - 7.5, y - 4.5, 0)              # ground path option
    res(f"R{k}02", "4.7k", f"GPIO_IN{k}", f"IN{k}", PX - 7.5, y - 2.0, 0)
    res(f"R{k}03", "4.7k", f"GPIO_DEN{k}", f"DEN{k}", PX - 7.5, y + 0.5, 0)
    res(f"R{k}04", "1.2k", f"IS{k}", "GND", PX - 7.5, y + 3.0, 0)              # current sense
    res(f"R{k}05", "4.7k", f"IS{k}", f"ADC{k}", PX - 12.5, y + 3.0, 0)
    cap(f"C{k}01", "10nF", f"ADC{k}", "GND", PX - 12.5, y + 5.5, 0)
    res(f"R{k}06", "100k", f"GPIO_IN{k}", "GND", PX - 12.5, y - 2.0, 0)        # default OFF on reset
    res(f"R{k}07", "100k", f"GPIO_IN{k}", "+3V3", PX - 12.5, y - 4.5, 0, dnp=True)  # fit instead for default ON
    cap(f"C{k}02", "100nF", "VBAT", "GND", PX, y - 5.0, 0)                     # VS decoupling
    cap(f"C{k}03", "10nF", f"OUT{k}", "GND", PX + 8.5, y + 1.0, 90)            # output EMC
    conn(f"GPIO_IN{k}", f"U1.{GPIO_IN[k]}")
    conn(f"GPIO_DEN{k}", f"U1.{GPIO_DEN[k]}")
    conn(f"ADC{k}", f"U1.{GPIO_IS[k]}")

part("J2", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-8-5.08_1x08_P5.08mm_Horizontal",
     "Outputs 4x2", "MKDS 1,5/ 8-5,08", "Phoenix Contact", "", 92.5, 58.76, 90)
# rotated 90 so the wire openings face the board edge: pin 1 is at the bottom
for k in range(1, 5):
    conn(f"OUT{k}", f"J2.{9 - 2 * k}", f"J2.{10 - 2 * k}")

# ------------------------------------------------------------------ 4 protected inputs
GPIO_SEN = {1: "IO6", 2: "IO7", 3: "IO8", 4: "IO9"}
for k in range(1, 5):
    x = 48.0 + (k - 1) * 7.0
    res(f"R{k}11", "22k", f"INPUT{k}", f"SEN{k}", x, 80, 90)
    res(f"R{k}12", "4.7k", f"SEN{k}", "GND", x + 2.5, 80, 90)
    cap(f"C{k}11", "10nF", f"SEN{k}", "GND", x, 85, 90)
    part(f"D1{k}", "Package_TO_SOT_SMD:SOT-23", "BAT54S", "BAT54S", "CJ", "C19726", x + 3.0, 85, 90)
    conn("GND", f"D1{k}.A")
    conn("+3V3", f"D1{k}.K")
    conn(f"SEN{k}", f"D1{k}.COM")
    res(f"R{k}13", "2.2k", f"INPUT{k}", "VIN_LOG", x + 1.2, 75.5, 90, dnp=True)   # fit for switch-to-ground inputs
    conn(f"SEN{k}", f"U1.{GPIO_SEN[k]}")

part("J3", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-7-5.08_1x07_P5.08mm_Horizontal",
     "Inputs, 5V, GND", "MKDS 1,5/ 7-5,08", "Phoenix Contact", "", 44.0, 94.5, 0)
for k in range(1, 5):
    conn(f"INPUT{k}", f"J3.{k}")
conn("5V_OUT", "J3.5")
conn("GND", "J3.6", "J3.7")

# battery voltage sense (after the reverse diode)
res("R7", "100k", "VIN_LOG", "VSENSE", 15, 44, 90)
res("R8", "22k", "VSENSE", "GND", 18, 44, 90)
cap("C8", "10nF", "VSENSE", "GND", 12, 44, 90)

# ------------------------------------------------------------------ CAN
part("U7", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "SN65HVD230DR", "SN65HVD230DR", "TI", "C12084", 84, 82, 0)
conn("CAN_TX", "U7.D")
conn("CAN_RX", "U7.R")
conn("+3V3", "U7.VCC")
conn("GND", "U7.GND", "U7.Rs")      # Rs to GND = high-speed mode
conn("CANH", "U7.CANH")
conn("CANL", "U7.CANL")
cap("C9", "100nF", "+3V3", "GND", 78, 82, 90)
res("R9", "120", "CANH", "CAN_T", 89.5, 78, 90)
part("JP1", "Jumper:SolderJumper-2_P1.3mm_Open_Pad1.0x1.5mm", "CAN term", "", "", "", 89.5, 83, 90)
conn("CAN_T", "JP1.1")
conn("CANL", "JP1.2")
part("D20", "Package_TO_SOT_SMD:SOT-23", "NUP2105L", "NUP2105LT1G", "onsemi", "", 84, 76.5, 0)
conn("CANH", "D20.1")
conn("CANL", "D20.2")
conn("GND", "D20.A")
part("J4", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-3-5.08_1x03_P5.08mm_Horizontal",
     "CAN H, L, GND", "MKDS 1,5/ 3-5,08", "Phoenix Contact", "", 82.0, 94.5, 0)
conn("CANH", "J4.1")
conn("CANL", "J4.2")
conn("GND", "J4.3")

# ------------------------------------------------------------------ mounting holes
for i, (x, y) in enumerate([(4, 4), (96, 4), (4, 96), (96, 84)], 1):
    part(f"H{i}", "MountingHole:MountingHole_3.2mm_M3", "M3", "", "", "", x, y)

# nets that carry load current (zones, not autorouted tracks)
POWER_NETS = ["VBAT", "GND", "OUT1", "OUT2", "OUT3", "OUT4"]
