"""Generate the parts lists from design.py.

    bom_jlc.csv   JLCPCB assembly format (Comment, Designator, Footprint, LCSC Part #)
    bom_full.csv  every part with manufacturer part numbers, plus DNP and hand-solder notes
"""
import csv
from collections import OrderedDict

import design as D

# Parts JLCPCB's standard SMT run won't place: through-hole, mechanical, or not a part at all.
NOT_A_PART = {"J1", "J6", "J12", "J13", "JP1", "JP2"} | {f"H{i}" for i in range(1, 20)} | {f"TP{i}" for i in range(1, 20)}   # copper pads, jumpers, holes, test points   # copper pads, jumpers, holes, test points
HAND_SOLDER = {"J2", "J10", "J14", "J20", "J21", "J22", "C790"}   # through-hole: screw terminals, sealed connectors, supercap                              # through-hole terminal block and Micro-Fit headers


def package(fp):
    name = fp.split(":")[1]
    for key, pkg in [("R_0805", "0805"), ("C_0805", "0805"), ("C_1206", "1206"), ("Fuse_1206", "1206"),
                     ("LED_0805", "0805"), ("SOT-23-6", "SOT-23-6"), ("SOT-23", "SOT-23"), ("SOT-223", "SOT-223"),
                     ("SOIC-8", "SOIC-8"), ("TO-263-5", "TO-263-5"), ("D_SMA", "SMA"), ("D_SMC", "SMC"),
                     ("D_SOD-123", "SOD-123"), ("TSDSO-14", "TSDSO-14"), ("CP_Elec_8x10", "CASE-8x10"),
                     ("CP_Elec_6.3x7.7", "CASE-6.3x7.7"), ("L_12x12", "12x12mm"), ("TS-1187A", "SMD 5.1x5.1"),
                     ("HRO_TYPE-C", "USB-C 16P"), ("ESP32-S3-WROOM-1U", "MODULE"), ("TSSOP-24", "TSSOP-24"), ("SOIC-18W", "SOIC-18W"), ("SOIC-14", "SOIC-14"), ("SOIC-8", "SOIC-8"), ("TO-252", "TO-252"), ("D_SMB", "SMB"), ("5032-2Pin", "5032"), ("microSD", "microSD")]:
        if key in name:
            return pkg
    return name


def main():
    groups = OrderedDict()
    full = []
    for ref, p in sorted(D.PARTS.items(), key=lambda kv: (kv[0].rstrip("0123456789"), int("0" + "".join(c for c in kv[0] if c.isdigit())))):
        note = "DNP (optional, not fitted)" if p["dnp"] else "not a part" if ref in NOT_A_PART else \
            "hand solder (through-hole)" if ref in HAND_SOLDER else "SMT assembly"
        full.append([ref, p["value"], p["mpn"], p["mfr"], p["lcsc"], package(p["fp"]), p["fp"], note])
        if p["dnp"] or ref in NOT_A_PART or ref in HAND_SOLDER:
            continue
        key = (p["value"], package(p["fp"]), p["lcsc"], p["mpn"])
        groups.setdefault(key, []).append(ref)
    with open("bom_jlc.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Comment", "Designator", "Footprint", "LCSC Part #"])
        for (val, pkg, lcsc, mpn), refs in groups.items():
            # an exact manufacturer part number is what JLCPCB's matcher finds most reliably
            comment = mpn if mpn and " " not in mpn else val
            w.writerow([comment, ",".join(refs), pkg, lcsc])
    with open("bom_full.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Ref", "Value", "Manufacturer part", "Manufacturer", "LCSC", "Package", "KiCad footprint", "Assembly"])
        w.writerows(full)
    n_smt = sum(len(v) for v in groups.values())
    print(f"bom_jlc.csv: {len(groups)} lines, {n_smt} placements; bom_full.csv: {len(full)} refs")


if __name__ == "__main__":
    main()
