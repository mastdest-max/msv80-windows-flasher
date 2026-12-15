"""ECU rev A: pin tables for chips that have no KiCad library symbol.

Each table comes from the manufacturer's datasheet (document and page given), read in
December 2026. `symlib.py` writes these into `ecu.kicad_sym` so the netlist checker can
resolve pin names exactly as it does for KiCad's own symbols.

Pin type codes follow KiCad: input, output, bidirectional, passive, power_in,
power_out, open_collector, no_connect.
"""

PARTS = {
    "VNLD5160": dict(
        source="ST VNLD5160-E datasheet DocID027681 Rev 3, Figure 3 (p. 6) and Table 2 (p. 5)",
        footprint="Package_SO:SOIC-8_3.9x4.9mm_P1.27mm",
        pins=[("1", "IN1", "input"), ("2", "STATUS1", "open_collector"), ("3", "IN2", "input"),
              ("4", "STATUS2", "open_collector"), ("5", "SOURCE2", "passive"), ("6", "DRAIN2", "passive"),
              ("7", "SOURCE1", "passive"), ("8", "DRAIN1", "passive")],
        notes="Dual protected low-side. Vclamp 41 V, Rds(on) 160 mOhm, current limit 3.5-7.5 A (IlimH, p. 9). "
              "Unused INPUT: to ground through 10 kOhm; STATUS: leave open (Table 3)."),
    "IFX9201SG": dict(
        source="Infineon IFX9201SG datasheet Rev 1.1 2015-02-15, section 2.2 (p. 4); package PG-DSO-12-17 (p. 25). "
               "Pin table identical to TLE9201SG Rev 1.0.",
        footprint="Package_SO:Infineon_PG-DSO-12-9",
        pins=[("1", "DIR", "input"), ("2", "VSO", "power_in"), ("3", "SO", "output"), ("4", "VS", "power_in"),
              ("5", "OUT1", "output"), ("6", "GND", "power_in"), ("7", "OUT2", "output"), ("8", "SI", "input"),
              ("9", "CSN", "input"), ("10", "SCK", "input"), ("11", "DIS", "input"), ("12", "PWM", "input"),
              ("13", "GND", "passive")],
        notes="6 A H-bridge. Heat slug = GND (KiCad DSO-12-9 exposed pad, 4.5 x 8.1 mm, covers the 4.2 x 7.8 mm slug; "
              "1.0 mm pitch and 10.3 mm lead span match). Not automotive-qualified (TLE9201SG is, 1 in stock)."),
    "ADS7128": dict(
        source="TI ADS7128 datasheet (ZHCSJS7, May 2019), Pin Functions table (p. 4); address table 2 (p. 21)",
        footprint="Package_DFN_QFN:WQFN-16-1EP_3x3mm_P0.5mm_EP1.68x1.68mm",
        pins=[("1", "AIN2/GPIO2", "bidirectional"), ("2", "AIN3/GPIO3", "bidirectional"),
              ("3", "AIN4/GPIO4", "bidirectional"), ("4", "AIN5/GPIO5", "bidirectional"),
              ("5", "AIN6/GPIO6", "bidirectional"), ("6", "AIN7/GPIO7", "bidirectional"),
              ("7", "AVDD", "power_in"), ("8", "DECAP", "passive"), ("9", "GND", "power_in"),
              ("10", "DVDD", "power_in"), ("11", "ADDR", "input"), ("12", "ALERT", "open_collector"),
              ("13", "SCL", "input"), ("14", "SDA", "bidirectional"), ("15", "AIN0/GPIO0", "bidirectional"),
              ("16", "AIN1/GPIO1", "bidirectional"), ("17", "EP", "passive")],
        notes="AVDD is also the ADC reference (2.35-5.5 V). Address: R from ADDR to GND: 0 Ohm 0x10, 11k 0x11, "
              "33k 0x12, 100k 0x13; R from ADDR to DECAP: 0 Ohm 0x17, 11k 0x16, 33k 0x15, 100k 0x14 (+-5 %)."),
    "TPS3813K33": dict(
        source="TI TPS3813xxx datasheet SLVS331H (Jul 2016), Pin Functions (p. 4)",
        footprint="Package_TO_SOT_SMD:SOT-23-6",
        pins=[("1", "WDI", "input"), ("2", "GND", "power_in"), ("3", "WDT", "input"), ("4", "VDD", "power_in"),
              ("5", "WDR", "input"), ("6", "~{RESET}", "open_collector")],
        notes="Window watchdog, 3.3 V supervisor. WDI must never float; WDR tied to VDD or GND."),
    "TLS115B0EJ": dict(
        source="Infineon TLS115B0EJ datasheet Rev 1.14 2024-12-27, section 2.2 (p. 6)",
        footprint="Package_SO:Infineon_PG-DSO-8-27_3.9x4.9mm_EP2.65x3mm",
        pins=[("1", "OUT", "power_out"), ("2", "NC", "no_connect"), ("3", "GND", "power_in"),
              ("4", "NC", "no_connect"), ("5", "ADJ", "input"), ("6", "NC", "no_connect"), ("7", "EN", "input"),
              ("8", "IN", "power_in"), ("9", "EP", "passive")],
        notes="Sensor-supply tracker: 150 mA, up to 45 V in, protected against reverse polarity and short to GND "
              "or battery. Output follows ADJ (min 2.0 V). Exposed pad to GND. The D0 version Proteus uses is out of stock. "
              "Footprint: exposed-pad DSO-8 outline to confirm against the package drawing (Figure 4) at layout."),
    "LMR14020": dict(
        source="TI LMR14020 datasheet (2015), Pin Functions (p. 3); package HSOIC-8 PowerPAD (DDA)",
        footprint="Package_SO:TI_SO-PowerPAD-8_ThermalVias",
        pins=[("1", "BOOT", "passive"), ("2", "VIN", "power_in"), ("3", "EN", "input"), ("4", "RT/SYNC", "input"),
              ("5", "FB", "input"), ("6", "SS", "passive"), ("7", "GND", "power_in"), ("8", "SW", "power_out"),
              ("9", "PAD", "passive")],
        notes="BOOT: 100 nF to SW. Thermal pad to ground plane."),
    "MAX9924": dict(
        source="PIN NUMBERS NOT FROM A DATASHEET: analog.com refuses automated downloads from this environment. "
               "Pin numbers/names read from the MAX9924 symbol of the Proteus ECU (mck1117/proteus, max9924.lib), "
               "a board built and run in volume; pin 3 is unnamed there and is taken as the amplifier output. "
               "MUST be confirmed against the MAX9924-MAX9927 datasheet before ordering.",
        footprint="Package_SO:MSOP-10_3x3mm_P0.5mm",
        pins=[("1", "IN+", "input"), ("2", "IN-", "input"), ("3", "OUT", "output"), ("4", "BIAS", "input"),
              ("5", "GND", "power_in"), ("6", "ZERO_EN", "input"), ("7", "COUT", "output"), ("8", "EXT", "input"),
              ("9", "INT_THRS", "input"), ("10", "VCC", "power_in")],
        notes="Adaptive VR interface, 5 V. Mode strapping (EXT, INT_THRS) also to confirm in the datasheet."),
    "ISL9V3040S3": dict(
        source="onsemi/Fairchild ISL9V3040S3S datasheet, Package and Symbol (p. 1-2): TO-263 G = pin 1, E = pin 3, "
               "collector = flange",
        footprint="Package_TO_SOT_SMD:TO-263-2",
        pins=[("1", "G", "input"), ("2", "C", "passive"), ("3", "E", "passive")],
        notes="Ignition IGBT: 400 V self-clamp (BVCER 370-430 V), 300 mJ at 25 C, 21 A, logic-level gate, +-10 V gate max."),
}
