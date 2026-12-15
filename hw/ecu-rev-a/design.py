"""ECU rev A: the circuit (netlist), single source of truth.

Standalone engine computer running rusEFI on an STM32F767BIT6. Processor pins come
from `pinmap.py` (checked against the chip data and rusEFI's rules); chip pins are
written by NAME and resolved through KiCad's symbols or `custom_parts.py` (datasheet
tables) by `check.py`. Part placement is done later (Phase 2 layout); x/y here are 0.

Blocks
  power        reverse-battery ideal diode, surge clamp, 5 V buck, 3.3 V, references,
               3 protected 5 V sensor supplies
  mcu          STM32F767BIT6, crystal, reset, SWD, USB-C, microSD, LEDs
  safety       window watchdog + NAND: one OUT_EN_N line disables every power output
  buffers      10 x 74AHCT541 (5 V): processor/PCA9685 -> driver inputs, tri-stated
               (outputs pulled to their safe state) when OUT_EN_N is high
  outputs      26 x VNLD5160 (52 low-side), 12 ignition (MIC4427 + ISL9V3040 or logic),
               4 x IFX9201 H-bridges, 4 x BTS7004 high-side, tach/speedo, 2 analog out
  inputs       30 fast analog (10 via 2:1 switches), 4 x ADS7128 (16 slow analog,
               16 slow switch), 2 knock, 2 VR (MAX9924), 22 Schmitt digital inputs
  egt          8 x MAX31855
  comms        CAN1 (PMU bus) + CAN2 (gearbox/EKP), BSD/LIN, 2 wideband modules
  slots        GDI daughterboard header
  connectors   10 x TE AMPSEAL 23 (J1-J10), pins allocated in `connectors()`

Sources of reused circuits: rusEFI wideband module rev C (MIT, data/wideband_LICENSE.txt).
The MAX9924 strapping follows the Proteus ECU's built board (reference only) and must
be checked against the MAX9924 datasheet.
"""
import json
import os

import pinmap

HERE = os.path.dirname(os.path.abspath(__file__))
BOARD = {"name": "bmw-ecu-rev-a", "layers": 6}
FP = "/usr/share/kicad/footprints"

PARTS = {}      # ref -> dict(fp, value, mpn, mfr, lcsc, dnp)
NETS = {}       # net -> ["REF.pin", ...]   (pin name or pad number)
SYMBOL = {}     # ref -> "Lib:Symbol" (pins written by name are resolved through it)
NUMERIC = set()  # refs whose pins are written by pad number although they have a symbol
NC = []          # "REF.pin" left unconnected on purpose (datasheet allows it)
SINGLE = ["MCU_PA15", "MCU_PI3"]  # nets with one pin on purpose: main-relay pin (the PMU owns power),
                                   # SPI2 MOSI (the MAX31855s are read-only)
_count = {}


RESERVED = {"D1", "D2", "Q1", "L1", "FB1", "U1", "SW1", "Y1"} | {f"J{i}" for i in range(1, 15)}


def nref(prefix):
    """Next free reference for a prefix, skipping the fixed ones."""
    while True:
        _count[prefix] = _count.get(prefix, 0) + 1
        ref = f"{prefix}{_count[prefix]}"
        if ref not in PARTS and ref not in RESERVED:
            return ref


def part(ref, fp, value, mpn="", mfr="", lcsc="", sym=None, dnp=False, numeric=False):
    assert ref not in PARTS, f"duplicate ref {ref}"
    PARTS[ref] = dict(fp=fp, value=value, mpn=mpn, mfr=mfr, lcsc=lcsc, dnp=dnp)
    if sym:
        SYMBOL[ref] = sym
    if numeric:
        NUMERIC.add(ref)
    return ref


def conn(net, *pins):
    NETS.setdefault(net, []).extend(pins)


def ic(prefix, sym, fp, value, mpn, mfr, lcsc, numeric=False, **pins):
    """Place an IC and connect pins given as keyword name=net (names resolved by check.py)."""
    ref = part(nref(prefix), fp, value, mpn, mfr, lcsc, sym=sym, numeric=numeric)
    for name, net in pins.items():
        conn(net, f"{ref}.{name}")
    return ref


def nc(*pins):
    NC.extend(pins)


def pins_of(ref, mapping):
    for name, net in mapping.items():
        conn(net, f"{ref}.{name}")


# ---------------------------------------------------------------- passives
R0603 = "Resistor_SMD:R_0603_1608Metric"
R1206 = "Resistor_SMD:R_1206_3216Metric"
C0603 = "Capacitor_SMD:C_0603_1608Metric"
C0805 = "Capacitor_SMD:C_0805_2012Metric"
C1206 = "Capacitor_SMD:C_1206_3216Metric"
RARRAY = "Resistor_SMD:R_Array_Convex_4x0603"
SOT23 = "Package_TO_SOT_SMD:SOT-23"


def rcode(val):
    """UNI-ROYAL 0603WAF code: '4.7k' -> '4701', '100' -> '1000', '61.9' -> '61R9'."""
    if val == "0":
        return "0000"
    mult = {"": 1, "k": 1e3, "M": 1e6}
    v = val[-1] if val[-1] in "kM" else ""
    num = float(val[:-1] if v else val) * mult[v]
    if num < 10:
        return f"{num:.1f}".replace(".", "R").ljust(4, "0")[:4]
    if num < 100:
        s = f"{num:.1f}"
        return (s.replace(".", "R") if not s.endswith(".0") else s[:-2] + "R0")[:4]
    exp = 0
    while num >= 1000:
        num /= 10
        exp += 1
    return f"{int(round(num)):03d}{exp}"


RLCSC = {"10k": "C25804", "1k": "C21190", "4.7k": "C23162", "100k": "C25803", "100": "C22775",
         "0": "C21189", "120": "C22787", "22": "C23345", "33k": "C4216", "11k": "C25950",
         "15k": "C22809", "2.2k": "C4190", "47k": "C25819", "1M": "C22935", "3.3k": "C22978", "5.1k": "C23186", "6.8k": "C23212", "47": "C23182", "56k": "C23206"}
CAPS = {  # value -> (fp, mpn, mfr, lcsc, rating)
    "100nF": (C0603, "CC0603KRX7R9BB104", "YAGEO", "C14663", "50V"),
    "10nF": (C0603, "0603B103K500NT", "FH", "C57112", "50V"),
    "1nF": (C0603, "0603B102K500NT", "FH", "C1588", "50V"),
    "330pF": (C0603, "0603CG331J500NT", "FH", "C1664", "50V"),
    "20pF": (C0603, "0603CG200J500NT", "FH", "C1648", "50V"),
    "1uF": (C0603, "CL10A105KA8NNNC", "Samsung", "C15849", "25V"),
    "2.2uF": (C0603, "CL10A225KO8NNNC", "Samsung", "C23630", "16V"),
    "4.7uF": (C0805, "CL21A475KAQNNNE", "Samsung", "C1779", "25V"),
    "10uF": (C0805, "CL21A106KAYNNNE", "Samsung", "C15850", "25V"),
    "22uF": (C1206, "CL31A226KAHNNNE", "Samsung", "C12891", "25V"),
    "4.7nF": (C0603, "0603B472K500NT", "FH", "C53987", "50V"),
    "100nF50": (C0805, "CC0805KRX7R9BB104", "YAGEO", "C49678", "50V"),
}


def res(val, a, b, fp=R0603, dnp=False, ref=None):
    ref = part(ref or nref("R"), fp, val, f"0603WAF{rcode(val)}T5E" if fp == R0603 else val,
               "UNI-ROYAL", RLCSC.get(val, ""), dnp=dnp)
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")
    return ref


def cap(val, a, b="GND", dnp=False):
    fp, mpn, mfr, lcsc, rating = CAPS[val]
    ref = part(nref("C"), fp, f"{val.replace('50', '')} {rating}", mpn, mfr, lcsc, dnp=dnp)
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")
    return ref


def decouple(net, n=1, val="100nF"):
    for _ in range(n):
        cap(val, net)


def rarray(val, nets_a, nets_b):
    """4 x 0603 resistor array (CAY16 style): pads 1-4 one side, 8-5 the other."""
    assert len(nets_a) == 4 == len(nets_b)
    ref = part(nref("RN"), RARRAY, val, f"4D03WGJ0{ {'10k': '103', '4.7k': '472', '1k': '102'}[val] }T5E", "UNI-ROYAL",
               {"10k": "C29718", "4.7k": "C29717", "1k": "C29698"}.get(val, ""))
    for i in range(4):
        conn(nets_a[i], f"{ref}.{i + 1}")
        conn(nets_b[i], f"{ref}.{8 - i}")
    return ref


def jumper3(a, common, b, default="a"):
    """3-pad solder jumper: common joins a (bridged by default) or b."""
    ref = part(nref("JP"), "Jumper:SolderJumper-3_P1.3mm_Bridged12_RoundedPad1.0x1.5mm",
               f"JUMPER {'1-2' if default == 'a' else '2-3'}")
    conn(a, f"{ref}.1")
    conn(common, f"{ref}.2")
    conn(b, f"{ref}.3")
    return ref


def jumper2(a, b, closed=False):
    ref = part(nref("JP"), "Jumper:SolderJumper-2_P1.3mm_Bridged_RoundedPad1.0x1.5mm" if closed
               else "Jumper:SolderJumper-2_P1.3mm_Open_RoundedPad1.0x1.5mm",
               "JUMPER closed" if closed else "JUMPER open")
    conn(a, f"{ref}.1")
    conn(b, f"{ref}.2")
    return ref


def clamp(sig, rail="+3V3"):
    """BAT54S: keeps a node between GND and rail."""
    ref = part(nref("D"), SOT23, "BAT54S", "BAT54SLT1G", "onsemi", "C19726")
    conn("GND", f"{ref}.1")
    conn(rail, f"{ref}.2")
    conn(sig, f"{ref}.3")
    return ref


# ================================================================== external signals
# Every connector pin: (net, label). Filled in by the blocks, placed by connectors().
EXT = []


def ext(net, label, group):
    EXT.append((net, label, group))


# ================================================================== power
def power():
    # Supply in from the PMU (IGN output) on 3 pins; KL15 sense separately.
    for i in range(3):
        ext("VPWR_IN", "12 V supply from PMU output 1 (IGN)", "power")
    for i in range(6):
        ext("GND", "Power ground (to engine block / battery -)", "power")
    # Surge clamp at the input (bidirectional: survives a reversed battery)
    part("D1", "Diode_SMD:D_SMC", "SMCJ24CA", "SMCJ24CA", "Littelfuse", "C151279")
    conn("VPWR_IN", "D1.1")
    conn("GND", "D1.2")
    # Ideal-diode reverse-battery protection (as on the PMU): LM74700 + N-FET
    ic("U", "Power_Management:LM74700", "Package_TO_SOT_SMD:SOT-23-6", "LM74700-Q1",
       "LM74700QDBVRQ1", "TI", "C2941042",
       ANODE="VPWR_IN", CATHODE="VPWR", GATE="LM_GATE", VCAP="LM_VCAP", EN="VPWR_IN", GND="GND")
    q = part("Q1", "Package_TO_SOT_SMD:TDSON-8-1", "BSC028N06LS3", "BSC028N06LS3 G", "Infineon",
             "C534316", sym="Transistor_FET:BSC028N06LS3")
    pins_of(q, {"G": "LM_GATE", "S": "VPWR_IN", "D": "VPWR"})
    cap("100nF", "LM_VCAP", "VPWR_IN")
    for _ in range(2):
        part(nref("C"), "Capacitor_SMD:CP_Elec_8x10", "47uF 50V", "MVK 50V47 8*10", "Lelon", "C165625")
        conn("VPWR", f"C{_count['C']}.1")
        conn("GND", f"C{_count['C']}.2")
    decouple("VPWR", 2, "100nF50")
    # 5 V buck (LMR14020, 2 A)
    ic("U", "ecu:LMR14020", "Package_SO:TI_SO-PowerPAD-8_ThermalVias", "LMR14020", "LMR14020SDDAR",
       "TI", "C187824", BOOT="BUCK_BOOT", VIN="VPWR", EN="VPWR", **{"RT/SYNC": "BUCK_RT"},
       FB="BUCK_FB", SS="BUCK_SS", GND="GND", SW="BUCK_SW", PAD="GND")
    cap("100nF", "BUCK_BOOT", "BUCK_SW")
    res("100k", "BUCK_RT", "GND")            # about 400 kHz (datasheet RT table, to check)
    cap("10nF", "BUCK_SS")
    res("56k", "+5V", "BUCK_FB")              # Vout = 0.75 V (VFB, datasheet p. 6) x (1 + 56k/10k) = 4.95 V
    res("10k", "BUCK_FB", "GND")
    part("L1", "Inductor_SMD:L_Bourns_SRP7028A_7.3x6.6mm", "10uH 3.5A", "SRP7028A-100M", "Bourns", "C2687402")
    conn("BUCK_SW", "L1.1")
    conn("+5V", "L1.2")
    part("D2", "Diode_SMD:D_SMA", "SS54", "SS54", "MDD", "C22452")   # catch diode (async buck)
    conn("BUCK_SW", "D2.1")
    conn("GND", "D2.2")
    for _ in range(3):
        cap("22uF", "+5V")
    for _ in range(2):
        cap("10uF", "VPWR")
    # 3.3 V for the logic
    ic("U", "Regulator_Linear:AMS1117-3.3", "Package_TO_SOT_SMD:SOT-223-3_TabPin2", "AMS1117-3.3",
       "AMS1117-3.3", "AMS", "C6186", VI="+5V", VO="+3V3", GND="GND")
    cap("22uF", "+3V3")
    cap("10uF", "+5V")
    # Precision 5 V reference: sensor supplies track it, ADS7128s use it as AVDD/reference
    res("100", "VPWR", "REF_IN")
    part(nref("D"), "Diode_SMD:D_SOD-123", "BZT52C15", "BZT52C15", "MDD", "C173427")
    conn("GND", f"D{_count['D']}.1")
    conn("REF_IN", f"D{_count['D']}.2")
    cap("1uF", "REF_IN")
    ic("U", "Reference_Voltage:REF5050AD", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "REF5050",
       "REF5050AIDR", "TI", "C27804", Vin="REF_IN", Vout="+5V_REF", GND="GND", **{"Trim/NR": "REF5_NR"})
    cap("1uF", "REF5_NR")
    nc(f"U{_count['U']}.DNC", f"U{_count['U']}.NC", f"U{_count['U']}.Temp")
    cap("10uF", "+5V_REF")
    # 3.0 V ADC reference for the STM32 (VREF+ must stay below VDDA = 3.3 V)
    ic("U", "Reference_Voltage:REF3033", SOT23, "REF3030", "REF3030AIDBZR", "TI", "C38423",
       IN="+3V3", OUT="+3V0_REF", GND="GND")
    cap("1uF", "+3V0_REF")
    cap("100nF", "+3V0_REF")
    # Three protected 5 V sensor supplies (TLS115B0EJ trackers, 150 mA each)
    for i in (1, 2, 3):
        ic("U", "ecu:TLS115B0EJ", "Package_SO:Infineon_PG-DSO-8-27_3.9x4.9mm_EP2.65x3mm", "TLS115B0EJ",
           "TLS115B0EJ", "Infineon", "C3743696", IN="VPWR", EN="VPWR", ADJ="+5V_REF",
           OUT=f"+5V_SENS{i}", GND="GND", EP="GND")
        cap("100nF50", "VPWR")
        cap("2.2uF", f"+5V_SENS{i}")
        for k in range(2):
            ext(f"+5V_SENS{i}", f"5 V sensor supply {i}", "sensor")
    for i in range(8):
        ext("GND", "Sensor ground (return for 5 V sensors; keep apart from power ground in the harness)", "sensor")
    # supply monitors on the slow ADC
    res("47k", "VPWR", "MON_VPWR")
    res("10k", "MON_VPWR", "GND")


# ================================================================== processor
def mcu_net(pin):
    """Net name for a processor pin from pinmap.MAP."""
    group, job, rs, check = pinmap.MAP[pin]
    return f"MCU_{pin}"


def mcu():
    u = part("U1", "Package_QFP:LQFP-208_28x28mm_P0.5mm", "STM32F767BIT6", "STM32F767BIT6", "ST",
             "C129276", sym="MCU_ST_STM32F7:STM32F767BITx")
    for name in ("VDD", "VDDUSB", "VDDSDMMC", "VBAT", "PDR_ON"):
        conn("+3V3", f"U1.{name}")
    conn("GND", "U1.VSS", "U1.VSSA")
    conn("VDDA", "U1.VDDA")
    conn("+3V0_REF", "U1.VREF+")
    conn("MCU_VCAP1", "U1.VCAP_1")
    conn("MCU_VCAP2", "U1.VCAP_2")
    cap("2.2uF", "MCU_VCAP1")
    cap("2.2uF", "MCU_VCAP2")
    decouple("+3V3", 17)                     # one per VDD pin
    cap("4.7uF", "+3V3")
    part("FB1", "Inductor_SMD:L_0805_2012Metric", "600R@100MHz", "BLM21AG601SN1D", "Murata", "C85837")
    conn("+3V3", "FB1.1")
    conn("VDDA", "FB1.2")
    cap("1uF", "VDDA")
    cap("100nF", "VDDA")
    # BOOT0 low (system memory boot only with the pad bridged to 3V3)
    res("10k", "MCU_BOOT0", "GND")
    jumper2("MCU_BOOT0", "+3V3")
    conn("MCU_BOOT0", "U1.BOOT0")
    # Reset: watchdog/supervisor open-drain, SWD, button
    conn("NRST", "U1.NRST")
    cap("100nF", "NRST")
    part("SW1", "Button_Switch_SMD:SW_Push_1P1T_XKB_TS-1187A", "RESET", "TS-1187A-B-A-B", "XKB", "C318884")
    conn("NRST", "SW1.1")
    conn("GND", "SW1.2")
    # Crystal 8 MHz
    part("Y1", "Crystal:Crystal_SMD_5032-2Pin_5.0x3.2mm", "8MHz", "X50328MSB2GI", "YXC", "C115962")
    conn("MCU_PH0", "Y1.1")
    conn("MCU_PH1", "Y1.2")
    cap("20pF", "MCU_PH0")
    cap("20pF", "MCU_PH1")
    # SWD header (2x5 1.27 mm, not fitted)
    j = part("J11", "Connector_PinHeader_1.27mm:PinHeader_2x05_P1.27mm_Vertical_SMD", "SWD",
             sym="Connector:Conn_ARM_JTAG_SWD_10", dnp=True)
    pins_of(j, {"VTref": "+3V3", "SWDIO/TMS": "MCU_PA13", "GND": "GND", "SWCLK/TCK": "MCU_PA14",
                "~{RESET}": "NRST", "GNDDetect": "GND"})
    nc("J11.SWO/TDO", "J11.KEY", "J11.NC/TDI")
    # USB-C (device, 2.0) with ESD
    part("J12", "Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12", "USB-C", "TYPE-C-31-M-12", "HRO",
         "C165948")
    for p in ("A4", "A9", "B4", "B9"):
        conn("USB_VBUS", f"J12.{p}")
    for p in ("A1", "A12", "B1", "B12", "S1"):
        conn("GND", f"J12.{p}")
    conn("USB_DP", "J12.A6", "J12.B6")
    conn("USB_DM", "J12.A7", "J12.B7")
    res("5.1k", "USB_CC1", "GND")
    res("5.1k", "USB_CC2", "GND")
    conn("USB_CC1", "J12.A5")
    conn("USB_CC2", "J12.B5")
    nc("J12.A8", "J12.B8")
    ic("U", "Power_Protection:USBLC6-2SC6", "Package_TO_SOT_SMD:SOT-23-6", "USBLC6-2SC6", "USBLC6-2SC6",
       "ST", "C7519", **{"I/O1": "USB_DP", "I/O2": "USB_DM"}, GND="GND", VBUS="USB_VBUS")
    res("22", "USB_DP", "MCU_PA12")
    res("22", "USB_DM", "MCU_PA11")
    cap("1uF", "USB_VBUS")
    # microSD (4-bit SDMMC1)
    part("J13", "Connector_Card:microSD_HC_Molex_104031-0811", "microSD", "104031-0811", "Molex", "C585350")
    sd = {"1": "MCU_PC10", "2": "MCU_PC11", "3": "MCU_PD2", "4": "+3V3", "5": "MCU_PC12", "6": "GND",
          "7": "MCU_PC8", "8": "MCU_PC9", "9": "MCU_PA10"}
    for pad, net in sd.items():
        conn(net, f"J13.{pad}")
    conn("GND", "J13.10", "J13.11")
    for net in ("MCU_PC8", "MCU_PC9", "MCU_PC10", "MCU_PC11", "MCU_PD2", "MCU_PA10"):
        res("47k", net, "+3V3")
    decouple("+3V3", 1, "10uF")
    # status LEDs
    for net, colour, lc in (("MCU_PC13", "red", "C2286"), ("MCU_PC14", "green", "C12624"),
                            ("MCU_PC15", "blue", "C2288")):
        d = part(nref("D"), "LED_SMD:LED_0603_1608Metric", colour,
                 {"red": "KT-0603R", "green": "KT-0603G", "blue": "KT-0603B"}[colour], "Hubei KENTO", lc)
        res("1k", net, f"{d}_A")
        conn(f"{d}_A", f"{d}.2")
        conn("GND", f"{d}.1")
    # every processor pin in the pin map gets its net
    for pin in pinmap.MAP:
        conn(mcu_net(pin), f"U1.{pin}")


# ================================================================== safety: watchdog + output enable
def safety():
    """OUT_EN_N (low = outputs live) = NAND(NRST high, MCU_OE high).

    NRST is low while the window watchdog trips, during any reset and at power-up;
    MCU_OE (PA9) is pulled low and only driven high by the firmware once it is running.
    """
    ic("U", "ecu:TPS3813K33", "Package_TO_SOT_SMD:SOT-23-6", "TPS3813K33", "TPS3813K33DBVR", "TI", "C93238",
       WDI="MCU_PA8", GND="GND", WDT="WD_T", VDD="+3V3", WDR="GND", **{"~{RESET}": "NRST"})
    cap("100nF", "WD_T")                     # programmable watchdog delay (value to set from the datasheet)
    res("10k", "NRST", "+3V3")
    decouple("+3V3")
    res("100k", "MCU_PA9", "GND")             # outputs disabled until firmware enables them
    # 74LVC1G00 SOT-353 (Nexperia): 1 B, 2 A, 3 GND, 4 Y, 5 VCC
    ic("U", "74xGxx:74LVC1G00", "Package_TO_SOT_SMD:SOT-353_SC-70-5", "74LVC1G00", "74LVC1G00GW,125",
       "Nexperia", "C12508", numeric=True, **{"1": "MCU_PA9", "2": "NRST", "3": "GND", "4": "OUT_EN_N", "5": "+3V3"})
    res("10k", "OUT_EN_N", "+5V")             # pulled to 'disabled' if the gate is unpowered
    decouple("+3V3")


# ================================================================== 5 V buffers
BUF_SIGNALS = []   # (input net, output net, safe state "L" or "H")


def buffered(src, name, safe="L"):
    out = f"{name}_DRV"
    BUF_SIGNALS.append((src, out, safe))
    return out


def buffers():
    """74AHCT541 at 5 V: 3.3 V in (TTL thresholds), 5 V out; tri-state when OUT_EN_N is high."""
    sigs = list(BUF_SIGNALS)
    while len(sigs) % 8:
        sigs.append(("GND", None, "L"))
    for k in range(0, len(sigs), 8):
        ref = part(nref("U"), "Package_SO:TSSOP-20_4.4x6.5mm_P0.65mm", "74AHCT541", "74AHCT541PW,118",
                   "Nexperia", "C84548", sym="74xx:74HCT541")
        conn("OUT_EN_N", f"{ref}.G1", f"{ref}.G2")
        conn("+5V", f"{ref}.VCC")
        conn("GND", f"{ref}.GND")
        cap("100nF", "+5V")
        for i, (src, out, safe) in enumerate(sigs[k:k + 8]):
            conn(src, f"{ref}.A{i}")
            if out:
                conn(out, f"{ref}.Y{i}")
            else:
                conn(f"BUF_SPARE_{ref}_{i}", f"{ref}.Y{i}")
        # safe-state resistors: pull-down (or pull-up for active-high disables)
        outs = [(out or f"BUF_SPARE_{ref}_{i}", safe) for i, (src, out, safe) in enumerate(sigs[k:k + 8])]
        for j in range(0, 8, 4):
            grp = outs[j:j + 4]
            rarray("10k", [o for o, s in grp], ["+5V" if s == "H" else "GND" for o, s in grp])


# ================================================================== low-side outputs
def lowside_pair(in1, in2, d1, d2):
    ref = ic("U", "ecu:VNLD5160", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "VNLD5160", "VNLD5160TR-E", "ST",
             "C377942", IN1=in1, IN2=in2, DRAIN1=d1, DRAIN2=d2, SOURCE1="GND", SOURCE2="GND")
    nc(f"{ref}.STATUS1", f"{ref}.STATUS2")   # status left open (datasheet Table 3 allows it)
    return ref


def lowside_outputs():
    def chan(src, name, label, group):
        drv = buffered(src, name)
        ext(f"{name}_OUT", label, group)
        return drv, f"{name}_OUT"

    chans = []
    # injectors in rusEFI order: injectionPins[0..11], then injectionPinsStage2[0..11]
    order = sorted((v[2], p) for p, v in pinmap.MAP.items() if v[0] == "Injector")
    prim = sorted([(int(rs.split("[")[1][:-1]), p) for rs, p in order if rs.startswith("injectionPins[")])
    stg = sorted([(int(rs.split("[")[1][:-1]), p) for rs, p in order if rs.startswith("injectionPinsStage2")])
    for n, p in prim:
        chans.append(chan(mcu_net(p), f"INJ{n + 1}", f"Injector {n + 1} (to injector -)", "injector"))
    for n, p in stg:
        chans.append(chan(mcu_net(p), f"INJS{n + 1}", f"Staged injector {n + 1}", "injector"))
    vvt = sorted((v[2], p) for p, v in pinmap.MAP.items() if v[0] == "VVT")
    for k, (rs, p) in enumerate(vvt, 1):
        chans.append(chan(mcu_net(p), f"VVT{k}", f"VVT solenoid {k}", "output"))
    ls = [p for p, v in pinmap.MAP.items() if v[0] == "Low-side direct"]
    for k, p in enumerate(ls, 1):
        chans.append(chan(mcu_net(p), f"LS{k}", f"Low-side output {k} (fast PWM)", "output"))
    for k in range(16):
        chans.append(chan(f"PCA_LED{k}", f"LS{9 + k}", f"Low-side output {9 + k} (PCA9685)", "output"))
    for k in range(0, len(chans), 2):
        (i1, d1), (i2, d2) = chans[k], chans[k + 1]
        lowside_pair(i1, i2, d1, d2)
    # PCA9685: 16 PWM channels over I2C2 (0x40), OE tied to the common enable
    ref = ic("U", "Driver_LED:PCA9685PW", "Package_SO:TSSOP-28_4.4x9.7mm_P0.65mm", "PCA9685PW", "PCA9685PW,118",
             "NXP", "C2678753", SCL="MCU_PH4", SDA="MCU_PH5", VDD="+3V3", VSS="GND", EXTCLK="GND",
             **{"~{OE}": "OUT_EN_N_3V3"}, A0="GND", A1="GND", A2="GND", A3="GND", A4="GND", A5="GND")
    for k in range(16):
        conn(f"PCA_LED{k}", f"{ref}.LED{k}")
    # OUT_EN_N is 5 V-pulled: divide to 3.3 V for the PCA9685's OE pin
    res("4.7k", "OUT_EN_N", "OUT_EN_N_3V3")
    res("10k", "OUT_EN_N_3V3", "GND")
    decouple("+3V3")
    res("2.2k", "MCU_PH4", "+3V3")            # I2C2 pull-ups
    res("2.2k", "MCU_PH5", "+3V3")


# ================================================================== ignition
def ignition():
    ign = sorted((int(v[2].split("[")[1][:-1]), p) for p, v in pinmap.MAP.items() if v[0] == "Ignition")
    drv = [buffered(mcu_net(p), f"IGN{n + 1}") for n, p in ign]
    for k in range(0, 12, 2):
        ref = ic("U", "Driver_FET:MIC4427", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "MIC4427", "MIC4427YM-TR",
                 "Microchip", "C461590", IN_A=drv[k], IN_B=drv[k + 1], OUT_A=f"IGN{k + 1}_G",
                 OUT_B=f"IGN{k + 2}_G", **{"V+": "+5V"}, GND="GND")
        nc(f"{ref}.1", f"{ref}.8")
        cap("1uF", "+5V")
    for n in range(1, 13):
        g, out = f"IGN{n}_G", f"IGN{n}_OUT"
        ext(out, f"Ignition {n} (coil - for plain coils, or 5 V logic)", "ignition")
        # jumper: gate driver -> IGBT gate (plain coils, default) or -> logic output resistor
        jumper3(f"IGN{n}_IGBT_G", g, f"IGN{n}_LOGIC")
        res("100", f"IGN{n}_IGBT_G", f"IGN{n}_GATE")
        res("10k", f"IGN{n}_GATE", "GND")
        q = part(nref("Q"), "Package_TO_SOT_SMD:TO-263-2", "ISL9V3040", "ISL9V3040S3ST", "onsemi", "C898702",
                 sym="ecu:ISL9V3040S3")
        pins_of(q, {"G": f"IGN{n}_GATE", "C": out, "E": "GND"})
        res("100", f"IGN{n}_LOGIC", out)


# ================================================================== H-bridges
def hbridges():
    for k, (pwm, dr, dis) in enumerate(pinmap.hb, 1):
        p = buffered(mcu_net(pwm), f"HB{k}_PWM")
        d = buffered(mcu_net(dr), f"HB{k}_DIR")
        x = buffered(mcu_net(dis), f"HB{k}_DIS", safe="H")      # disabled when tri-stated
        ic("U", "ecu:IFX9201SG", "Package_SO:Infineon_PG-DSO-12-9", "IFX9201SG", "IFX9201SG", "Infineon",
           "C112633", DIR=d, PWM=p, DIS=x, VSO="+3V3", VS="VPWR", OUT1=f"HB{k}_A",
           OUT2=f"HB{k}_B", GND="GND", SI="GND", SCK="GND", CSN="+3V3")
        nc(f"U{_count['U']}.SO")
        cap("100nF50", "VPWR")
        cap("10uF", "VPWR")
        ext(f"HB{k}_A", f"H-bridge {k} A (motor +)", "output")
        ext(f"HB{k}_B", f"H-bridge {k} B (motor -)", "output")


# ================================================================== high-side, tach, speedo, analog out
def highside_and_misc():
    hs = [p for p, v in pinmap.MAP.items() if v[0] == "High-side"]
    for k, p in enumerate(hs, 1):
        i = buffered(mcu_net(p), f"HS{k}")
        ic("U", "Power_Management:BTS7004-1EPP", "Package_SO:Infineon_PG-TSDSO-14-22", "BTS7004-1EPP",
           "BTS7004-1EPP", "Infineon", "C534825", IN=i, VS="VPWR", OUT=f"HS{k}_OUT", GND=f"HS{k}_GND",
           DEN="GND", IS=f"HS{k}_IS")
        res("47", f"HS{k}_GND", "GND")        # ground resistor (datasheet recommendation, value to confirm)
        res("1k", f"HS{k}_IS", "GND")
        nc(*[f"U{_count['U']}.{n}" for n in ("5", "6", "7", "11")])
        ext(f"HS{k}_OUT", f"12 V switched output {k}", "output")
    # tach and speedometer: open drain with optional 12 V pull-up
    for net, name in (("MCU_PB15", "TACH"), ("MCU_PB6", "SPEEDO")):
        q = part(nref("Q"), SOT23, "2N7002", "2N7002", "CJ", "C8545", sym="Transistor_FET:2N7002")
        pins_of(q, {"G": f"{name}_G", "S": "GND", "D": f"{name}_OUT"})
        res("1k", net, f"{name}_G")
        res("100k", f"{name}_G", "GND")
        res("3.3k", f"{name}_OUT", f"{name}_PU")
        jumper2(f"{name}_PU", "VPWR")
        ext(f"{name}_OUT", f"{name.title()} output (open drain)", "output")
    # 2 analog outputs: DAC 0-3.0 V x 1.67 -> 0-5 V (MCP6002 on 5 V)
    ref = ic("U", "Amplifier_Operational:MCP6002-xSN", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "MCP6002",
             "MCP6002T-I/SN", "Microchip", "C7377", numeric=True)
    pins_of(ref, {"3": "MCU_PA4", "2": "DAC1_FB", "1": "DAC1_OUT", "5": "MCU_PA5", "6": "DAC2_FB",
                  "7": "DAC2_OUT", "8": "+5V", "4": "GND"})
    for k in (1, 2):
        res("10k", f"DAC{k}_OUT", f"DAC{k}_FB")
        res("15k", f"DAC{k}_FB", "GND")
        res("100", f"DAC{k}_OUT", f"DAC{k}_PIN")
        ext(f"DAC{k}_PIN", f"Analog output {k} (0-5 V)", "sensor")
    cap("100nF", "+5V")


# ================================================================== analog inputs
def analog_front(name, adc_net, label, pullup=True, group="analog"):
    """External 0-5 V input -> 1k -> 10k/15k divider (0-3.0 V) + 100 nF + clamp -> adc_net.
    Optional 2.7k pull-up to +5V_REF (fit for temperature sensors)."""
    pin = f"AIN_{name}"
    ext(pin, label, group)
    res("1k", pin, f"{name}_S")
    res("10k", f"{name}_S", adc_net)
    res("15k", adc_net, "GND")
    cap("100nF", adc_net)
    clamp(adc_net)
    if pullup:
        res("2.7k", "+5V_REF", pin, dnp=True)


def analog():
    # 4 fast un-switched pins: on-board MAP, baro, VPWR monitor, and one external (TPS 1)
    # On-board MPXHZ6400 sensors (pinout from KiCad MPXHZ6115A symbol, same family: to confirm)
    for nm, pin in (("MAP", "PA0"), ("BARO", "PA1")):
        ref = part(nref("U"), "Sensor_Pressure:Freescale_98ARH99066A", "MPXHZ6400A", "MPXHZ6400AC6T1", "NXP",
                   "C511770", sym="Sensor_Pressure:MPXHZ6115A")
        pins_of(ref, {"Vcc": "+5V_REF", "GND": "GND", "Vout": f"{nm}_V"})
        nc(*[f"{ref}.{n}" for n in ("1", "5", "6", "7", "8")])
        cap("1uF", "+5V_REF")
        res("10k", f"{nm}_V", mcu_net(pin))
        res("15k", mcu_net(pin), "GND")
        cap("10nF", mcu_net(pin))
    res("47k", "VPWR", mcu_net("PA2"))        # battery voltage: 0-24 V -> 0-3.0 V
    res("6.8k", mcu_net("PA2"), "GND")
    cap("100nF", mcu_net("PA2"))
    analog_front("TPS1", mcu_net("PA3"), "Analog in: TPS 1 / pedal 1 (fast)", pullup=False)
    # 10 switched pins: two inputs each through NC7SB3157 (select = PF2, ADC_MUX_PIN)
    k = 0
    for pin in pinmap.MUXED:
        k += 1
        a, b = f"AMUX{k}A", f"AMUX{k}B"
        ic("U", "Analog_Switch:NC7SB3157P6X", "Package_TO_SOT_SMD:SOT-363_SC-70-6", "NC7SB3157", "NC7SB3157P6X",
           "onsemi", "C87403", numeric=True, **{"6": "MCU_PF2", "4": mcu_net(pin), "3": f"{a}_ADC",
                                                  "1": f"{b}_ADC", "5": "+3V3", "2": "GND"})
        cap("100nF", "+3V3")
        analog_front(a, f"{a}_ADC", f"Analog in {2 * k - 1} (fast, switched)")
        analog_front(b, f"{b}_ADC", f"Analog in {2 * k} (fast, switched)")
        cap("1nF", mcu_net(pin))
    for j, pin in enumerate(["PF3", "PF6", "PF7", "PF8", "PF9", "PF10"], 21):
        analog_front(f"A{j}", mcu_net(pin), f"Analog in {j} (fast, ADC3)")
    # 4 x ADS7128 on I2C2: #1, #2 slow analog (AVDD = +5V_REF, 0-5 V direct), #3, #4 switch inputs
    addr_r = ["0", "11k", "33k", "100k"]         # ADDR to GND -> 0x10, 0x11, 0x12, 0x13
    for c in range(4):
        ref = ic("U", "ecu:ADS7128", "Package_DFN_QFN:WQFN-16-1EP_3x3mm_P0.5mm_EP1.68x1.68mm", "ADS7128",
                 "ADS7128IRTER", "TI", "C2867992", AVDD="+5V_REF", DVDD="+3V3", GND="GND", EP="GND",
                 DECAP=f"ADS{c + 1}_DECAP", ADDR=f"ADS{c + 1}_ADDR", SCL="MCU_PH4", SDA="MCU_PH5")
        nc(f"{ref}.ALERT")
        cap("1uF", "+5V_REF")
        cap("1uF", "+3V3")
        cap("1uF", f"ADS{c + 1}_DECAP")
        res(addr_r[c], f"ADS{c + 1}_ADDR", "GND")
        for ch in range(8):
            node = f"ADS{c + 1}_CH{ch}"
            conn(node, f"{ref}.AIN{ch}/GPIO{ch}")
            if c == 0 and ch < 4:
                internal = {0: ("MON_VPWR", "VPWR monitor"), 1: ("+5V_SENS1", "sensor supply 1"),
                            2: ("+5V_SENS2", "sensor supply 2"), 3: ("+5V_SENS3", "sensor supply 3")}[ch]
                res("10k", internal[0], node)  # supply monitors (VPWR already divided)
                cap("100nF", node)
            elif c < 2:
                n = (c * 8 + ch) - 4 + 1
                ext(f"AIN_S{n}", f"Slow analog in {n} (0-5 V)", "analog")
                res("10k", f"AIN_S{n}", node)
                cap("100nF", node)
                res("2.7k", "+5V_REF", f"AIN_S{n}", dnp=True)
            else:
                n = (c - 2) * 8 + ch + 1
                ext(f"SW_S{n}", f"Slow switch in {n} (to ground)", "switch")
                res("10k", f"SW_S{n}", node)
                res("4.7k", node, "+5V_REF")
                cap("10nF", node)


# ================================================================== knock
def knock():
    ref = ic("U", "Amplifier_Operational:MCP6002-xSN", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "MCP6002",
             "MCP6002T-I/SN", "Microchip", "C7377", numeric=True)
    res("10k", "+3V0_REF", "KNOCK_BIAS")
    res("10k", "KNOCK_BIAS", "GND")
    cap("1uF", "KNOCK_BIAS")
    pins_of(ref, {"8": "+3V3", "4": "GND"})
    for k, (inp, fb, out, adc) in enumerate((("3", "2", "1", "PF4"), ("5", "6", "7", "PF5")), 1):
        ext(f"KNOCK{k}", f"Knock sensor {k} +", "knock")
        ext("GND", f"Knock sensor {k} - / shield", "knock")
        cap("100nF", f"KNOCK{k}", f"KNOCK{k}_AC")       # AC coupling
        res("100k", f"KNOCK{k}_AC", "KNOCK_BIAS")
        conn(f"KNOCK{k}_AC", f"{ref}.{inp}")
        conn(f"KNOCK{k}_FB", f"{ref}.{fb}")
        conn(f"KNOCK{k}_AMP", f"{ref}.{out}")
        res("10k", f"KNOCK{k}_AMP", f"KNOCK{k}_FB")      # gain 2 (values to tune with ngspice)
        res("10k", f"KNOCK{k}_FB", f"KNOCK{k}_FBC")
        cap("1uF", f"KNOCK{k}_FBC", "KNOCK_BIAS")
        res("1k", f"KNOCK{k}_AMP", mcu_net(adc))        # anti-alias 1k / 10 nF (16 kHz)
        cap("10nF", mcu_net(adc))
    cap("100nF", "+3V3")


# ================================================================== digital inputs
def digital_inputs():
    """22 Schmitt inputs (74LVC14 at 3.3 V, 5 V-tolerant inputs, INVERTING: set rusEFI pin modes
    to inverted). Crank 1 and 2 take either the Hall path or the MAX9924 VR path (jumper)."""
    chans = []
    # VR interfaces for crank 1 / crank 2
    for k in (1, 2):
        ext(f"VR{k}_P", f"Crank {k} VR + (or Hall signal)", "trigger")
        ext(f"VR{k}_N", f"Crank {k} VR -", "trigger")
        ref = ic("U", "ecu:MAX9924", "Package_SO:MSOP-10_3x3mm_P0.5mm", "MAX9924", "MAX9924UAUB+T", "Analog Devices",
                 "C5145181", **{"IN+": f"VR{k}_INP", "IN-": f"VR{k}_INN"}, BIAS=f"VR{k}_BIAS",
                 GND="GND", ZERO_EN=f"VR{k}_ZEN", COUT=f"VR{k}_COUT", EXT=f"VR{k}_EXT", INT_THRS="+5V", VCC="+5V")
        nc(f"{ref}.OUT")
        res("4.7k", f"VR{k}_P", f"VR{k}_INP")
        res("4.7k", f"VR{k}_N", f"VR{k}_INN")
        cap("1nF", f"VR{k}_INP", f"VR{k}_INN")
        res("1k", "+5V", f"VR{k}_BIAS")
        res("1k", f"VR{k}_BIAS", "GND")
        cap("1uF", f"VR{k}_BIAS")
        jumper3("+5V", f"VR{k}_ZEN", "GND")
        res("100k", f"VR{k}_EXT", "GND", dnp=True)   # EXT strap left open (Proteus mode A1): to confirm
        res("10k", f"VR{k}_COUT", "+3V3")
        cap("100nF", "+5V")
        # Hall path: pull-up and series resistor
        res("1k", f"VR{k}_P", f"CRANK{k}_HALL")
        res("4.7k", f"CRANK{k}_HALL", "+5V", dnp=False)
        jumper3(f"VR{k}_COUT", f"CRANK{k}_SEL", f"CRANK{k}_HALL")
        chans.append((f"CRANK{k}_SEL", mcu_net(["PG0", "PG1"][k - 1])))
    # Hall / frequency inputs (cams, speeds, flex, spare)
    for pin, job, rs in pinmap.EVENT[2:]:
        name = rs.split("[")[0].replace("Pin", "").upper()[:10] + (rs.split("[")[1][0] if "[" in rs else "")
        net = f"DIN_{pin}"
        ext(net, f"{job} (Hall / frequency)", "trigger")
        res("1k", net, f"{net}_S")
        res("4.7k", f"{net}_S", "+5V")
        cap("1nF", f"{net}_S")
        chans.append((f"{net}_S", mcu_net(pin)))
    # SENT, direct switches, torque-reduction request from the gearbox controller
    extra = [("PB14", "SENT sensor signal")] + [(p, f"Switch: {j}") for p, j, r in pinmap.SWITCH] + \
            [("PB11", "Gearbox shift-cut request")]
    for pin, job in extra:
        net = f"DIN_{pin}"
        ext(net, job, "switch" if pin not in ("PB14",) else "trigger")
        res("1k", net, f"{net}_S")
        res("4.7k", f"{net}_S", "+5V")
        cap("1nF", f"{net}_S")
        chans.append((f"{net}_S", mcu_net(pin)))
    while len(chans) % 6:
        chans.append(("GND", None))
    io = [("1", "2"), ("3", "4"), ("5", "6"), ("9", "8"), ("11", "10"), ("13", "12")]
    for k in range(0, len(chans), 6):
        ref = part(nref("U"), "Package_SO:TSSOP-14_4.4x5mm_P0.65mm", "74LVC14", "74LVC14APW,118", "Nexperia",
                   "C6066", sym="74xx:74HC14", numeric=True)
        conn("+3V3", f"{ref}.14")
        conn("GND", f"{ref}.7")
        cap("100nF", "+3V3")
        for (a, y), (src, dst) in zip(io, chans[k:k + 6]):
            conn(src, f"{ref}.{a}")
            if dst:
                conn(dst, f"{ref}.{y}")
            else:
                nc(f"{ref}.{y}")


# ================================================================== EGT
def egt():
    cs = [p for p, v in pinmap.MAP.items() if v[0] == "EGT"]
    for k, pin in enumerate(cs, 1):
        ic("U", "Sensor_Temperature:MAX31855KASA", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "MAX31855K",
           "MAX31855KASA+T", "Analog Devices", "C52028", GND="GND", **{"T-": f"EGT{k}_N", "T+": f"EGT{k}_P",
                                                                        "~{CS}": mcu_net(pin)},
           V_CC="+3V3", SCK="MCU_PI1", SO="MCU_PI2")
        nc(f"U{_count['U']}.8")               # DNC pad (not in the KiCad symbol)
        cap("10nF", f"EGT{k}_P", f"EGT{k}_N")
        cap("100nF", "+3V3")
        res("10k", mcu_net(pin), "+3V3")
        ext(f"EGT{k}_P", f"EGT {k} thermocouple + (K type)", "egt")
        ext(f"EGT{k}_N", f"EGT {k} thermocouple -", "egt")


# ================================================================== CAN, BSD
def can_transceiver(txd, rxd, h, l, term=True):
    ref = ic("U", "Interface_CAN_LIN:TJA1051T", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "TJA1051T/3",
             "TJA1051T/3/1J", "NXP", "C38695", TXD=txd, RXD=rxd, VCC="+5V", GND="GND", CANH=h, CANL=l, S="GND")
    nc(f"{ref}.NC")
    cap("100nF", "+5V")
    if term:
        for _ in range(2):                    # 2 x 120R in parallel = 60R each half (split termination)
            res("120", h, f"{ref}_TM")
            res("120", f"{ref}_TM", f"{ref}_TJ")
        jumper2(f"{ref}_TJ", l)
        cap("4.7nF", f"{ref}_TM")
    return ref


def comms():
    can_transceiver("MCU_PD1", "MCU_PD0", "CAN1_H", "CAN1_L")
    can_transceiver("MCU_PB13", "MCU_PB12", "CAN2_H", "CAN2_L")
    for k in (1, 2):
        for bus in ("H", "L"):
            ext(f"CAN{k}_{bus}", f"CAN {k} {bus}" + (" (PMU bus)" if k == 1 else " (gearbox controller / EKP)"),
                "comms")
        ref = part(nref("D"), SOT23, "NUP2105L", "NUP2105LT1G", "onsemi", "C14486", sym="Power_Protection:NUP2105L")
        conn(f"CAN{k}_H", f"{ref}.1")
        conn(f"CAN{k}_L", f"{ref}.2")
        conn("GND", f"{ref}.3")
    # BSD (N52 water pump / alternator): LIN transceiver on UART8
    ref = ic("U", "Interface_CAN_LIN:TJA1021T", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "TJA1021T/20",
             "TJA1021T/20/CM,118", "NXP", "C128810", RXD="MCU_PE0", TXD="MCU_PE1", GND="GND", LIN="BSD",
             VBAT="VPWR", **{"~{SLP}": "+3V3", "~{WAKE}": "VPWR"})
    nc(f"{ref}.INH")
    res("4.7k", "MCU_PE0", "+3V3")
    res("1k", "BSD_MASTER", "BSD")            # bus pull-up (the DME is the BSD master)
    part(nref("D"), "Diode_SMD:D_SOD-123", "1N4148W", "1N4148W", "MDD", "C81598")
    conn("VPWR", f"D{_count['D']}.2")
    conn("BSD_MASTER_J", f"D{_count['D']}.1")
    jumper2("BSD_MASTER_J", "BSD_MASTER", closed=True)
    cap("1nF", "BSD")
    cap("100nF50", "VPWR")
    ext("BSD", "BSD / LIN (N52 water pump, alternator)", "comms")


# ================================================================== wideband modules (rusEFI MIT)
WB_SUBST = {"R9": (R0603, "10", "C22859"),                 # 0402 10R C25077: 0 in stock
            "C3": ("Capacitor_SMD:C_0402_1005Metric", "33n", "C472437")}   # 0402 33nF C1585: 0 in stock
def wideband():
    data = json.load(open(os.path.join(HERE, "data", "wideband_module_revC.json")))
    keep = {r: p for r, p in data["parts"].items() if r not in ("J1", "J3")}
    for k in (1, 2):
        pre = f"W{k}"
        rename = {}
        for r, p in keep.items():
            nr = f"{pre}{r}"
            rename[r] = nr
            sym = {"U1": "Amplifier_Operational:MCP6004", "U2": "MCU_ST_STM32F0:STM32F042K6Tx",
                   "U3": "Reference_Voltage:REF3033", "U5": "Amplifier_Operational:AD8603",
                   "U9": "Regulator_Linear:XC6206PxxxMR"}.get(r)
            fp_, val_, lcsc_ = p["fp"], p["value"], p.get("lcsc", "")
            if r in WB_SUBST:                     # wideband BOM lines out of stock at LCSC (Dec 2026)
                fp_, val_, lcsc_ = WB_SUBST[r]
            part(nr, fp_, val_, "", "", lcsc_, sym=sym,
                 numeric=(r in ("U1", "U2", "U3", "U5", "U9")), dnp=(r == "J2"))
        # module host header J3: 1 +5V, 2 GND, 3 SEL_1, 4 SEL_2, 5 CAN_RX, 6 CAN_TX, 7 VBatt_Sense, 8 Boot0
        # sensor header J1: 1/2 heater low side (to GND), 3/4 heater switch drain, 5 Ip, 6 Vm, 7 Rtrim, 8 Un
        host = {"J3.1": "+5V", "J3.2": "GND", "J3.3": f"{pre}_SEL1", "J3.4": f"{pre}_SEL2",
                "J3.5": f"{pre}_CANRX", "J3.6": f"{pre}_CANTX", "J3.7": "VPWR", "J3.8": f"{pre}_BOOT0",
                "J1.1": "GND", "J1.2": "GND", "J1.3": f"{pre}_HEATER_N", "J1.4": f"{pre}_HEATER_N",
                "J1.5": f"{pre}_IP", "J1.6": f"{pre}_VM", "J1.7": f"{pre}_RTRIM", "J1.8": f"{pre}_UN"}
        for net, members in data["nets"].items():
            mapped = [host.get(m) for m in members if m.split(".")[0] in ("J1", "J3")]
            target = next((x for x in mapped if x), None)
            if net in ("GND", "+5V"):
                target = net
            elif net in ("+3V3", "VDDA"):
                target = f"{pre}_{net.strip('+')}"
            name = target or f"{pre}_{net.strip('/').replace('Net-(', '').replace(')', '')}"
            for m in members:
                r, pad = m.split(".")
                if r in ("J1", "J3"):
                    continue
                if net.startswith("unconnected"):
                    nc(f"{rename[r]}.{pad}")
                else:
                    conn(name, f"{rename[r]}.{pad}")
        # ID straps (wideband firmware port.cpp): index 0 = SEL1 low, SEL2 open; index 1 = SEL1 open, SEL2 high
        if k == 1:
            res("0", f"{pre}_SEL1", "GND")
            SINGLE.append(f"{pre}_SEL2")       # left open on purpose (wideband index strap)
        else:
            res("0", f"{pre}_SEL2", f"{pre}_3V3")
            SINGLE.append(f"{pre}_SEL1")
        res("10k", f"{pre}_BOOT0", "GND")
        can_transceiver(f"{pre}_CANTX", f"{pre}_CANRX", "CAN1_H", "CAN1_L", term=False)
        ext(f"{pre}_HEATER_N", f"Wideband {k} heater - (heater + to switched 12 V)", "wideband")
        ext(f"{pre}_IP", f"Wideband {k} Ip (LSU 4.9 pin 6)", "wideband")
        ext(f"{pre}_VM", f"Wideband {k} Vm / virtual ground (LSU 4.9 pin 5)", "wideband")
        ext(f"{pre}_RTRIM", f"Wideband {k} Rtrim (LSU 4.9 pin 2)", "wideband")
        ext(f"{pre}_UN", f"Wideband {k} Un / Nernst (LSU 4.9 pin 1)", "wideband")
        ext("VPWR", f"Wideband {k} heater + (12 V)", "wideband")


# ================================================================== GDI slot
def gdi_slot():
    ref = part("J14", "Connector_PinHeader_2.54mm:PinHeader_2x08_P2.54mm_Vertical", "GDI slot", dnp=True)
    m = {"1": "VPWR", "2": "VPWR", "3": "+5V", "4": "+3V3", "5": "MCU_PE2", "6": "MCU_PE5", "7": "MCU_PE6",
         "8": "MCU_PD15", "9": "MCU_PB7", "10": "MCU_PB8", "11": "MCU_PB9", "12": "MCU_PB10", "13": "OUT_EN_N",
         "14": "GND", "15": "GND", "16": "GND"}
    for pad, net in m.items():
        conn(net, f"{ref}.{pad}")
    for net in ("MCU_PB7", "MCU_PB8", "MCU_PB9", "MCU_PB10", "MCU_PD15"):
        res("100k", net, "GND" if net != "MCU_PD15" else "+3V3")


# ================================================================== connectors
AMPSEAL = "Connector_TE-Connectivity:TE_AMPSEAL_1-776087-x_3Rows_23_P0.4mm_Horizontal"
CONNECTOR_NAMES = ["J1", "J2", "J3", "J4", "J5", "J6", "J7", "J8", "J9", "J10"]
PINMAP = {}   # "J1.5" -> (net, label)


def connectors():
    order = ["power", "comms", "injector", "ignition", "output", "trigger", "switch", "analog", "sensor",
             "knock", "wideband", "egt"]
    sig = sorted(EXT, key=lambda e: order.index(e[2]))
    slots = [(j, p) for j in CONNECTOR_NAMES for p in range(1, 24)]
    assert len(sig) <= len(slots), f"{len(sig)} external pins > {len(slots)} connector pins"
    for (net, label, group), (j, p) in zip(sig, slots):
        PINMAP[f"{j}.{p}"] = (net, label)
    for j in CONNECTOR_NAMES:
        part(j, AMPSEAL, "AMPSEAL 23", "1-776087-1", "TE", "")
        for p in range(1, 24):
            net, label = PINMAP.get(f"{j}.{p}", ("GND", "Spare (ground)"))
            PINMAP.setdefault(f"{j}.{p}", (net, label))
            conn(net, f"{j}.{p}")


# ================================================================== build
def build():
    power()
    mcu()
    safety()
    lowside_outputs()
    ignition()
    hbridges()
    highside_and_misc()
    buffers()
    analog()
    knock()
    digital_inputs()
    egt()
    comms()
    wideband()
    gdi_slot()
    connectors()


build()
