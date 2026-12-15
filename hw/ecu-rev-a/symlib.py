"""Symbol pin lookup for the ECU netlist.

`pins("Lib", "Name")` returns (default footprint, [(number, name, type), ...]) from
KiCad's installed libraries, or from `custom_parts.py` when Lib is "ecu". Run as a
script to write `ecu.kicad_sym` (the project library KiCad users can open) and to
print any symbols given on the command line, e.g. `python3 symlib.py MCU_ST_STM32F7:STM32F767BITx`.
"""
import os
import re
import sys

from custom_parts import PARTS as CUSTOM

HERE = os.path.dirname(os.path.abspath(__file__))
KICAD_SYMBOLS = "/usr/share/kicad/symbols"


def _block(s, name):
    i = s.find('(symbol "%s"' % name)
    if i < 0:
        return None
    d, j = 0, i
    while True:
        if s[j] == "(":
            d += 1
        elif s[j] == ")":
            d -= 1
            if d == 0:
                break
        j += 1
    return s[i:j + 1]


_cache = {}


def pins(lib, name):
    key = (lib, name)
    if key in _cache:
        return _cache[key]
    if lib == "ecu":
        c = CUSTOM.get(name)
        out = (c["footprint"], [tuple(p) for p in c["pins"]]) if c else (None, None)
    else:
        s = open(f"{KICAD_SYMBOLS}/{lib}.kicad_sym").read()
        b = _block(s, name)
        if b is None:
            out = (None, None)
        else:
            ext = re.search(r'\(extends "([^"]+)"\)', b)
            fp = re.search(r'\(property "Footprint" "([^"]*)"', b)
            body = _block(s, ext.group(1)) if ext else b
            p = re.findall(r'\(pin (\w+) \w+.*?\(name "([^"]*)".*?\(number "([^"]*)"', body, re.S)
            out = (fp.group(1) if fp else "",
                   sorted({(n, nm, t) for t, nm, n in p}, key=lambda x: (len(x[0]), x[0])))
    _cache[key] = out
    return out


def write_library(path=os.path.join(HERE, "ecu.kicad_sym")):
    """Simple rectangular symbols: pins down the left, then the right side."""
    out = ['(kicad_symbol_lib (version 20220914) (generator ecu_symlib)']
    for name, c in CUSTOM.items():
        pl = c["pins"]
        half = (len(pl) + 1) // 2
        h = max(half, 2) * 2.54
        out.append(f'  (symbol "{name}" (in_bom yes) (on_board yes)')
        out.append(f'    (property "Reference" "U" (at 0 {h / 2 + 2.54:.2f} 0) (effects (font (size 1.27 1.27))))')
        out.append(f'    (property "Value" "{name}" (at 0 {-h / 2 - 2.54:.2f} 0) (effects (font (size 1.27 1.27))))')
        out.append(f'    (property "Footprint" "{c["footprint"]}" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))')
        out.append(f'    (property "Datasheet" "{c["source"].replace(chr(34), chr(39))}" (at 0 0 0) '
                   '(effects (font (size 1.27 1.27)) hide))')
        out.append(f'    (symbol "{name}_0_1" (rectangle (start -7.62 {h / 2:.2f}) (end 7.62 {-h / 2:.2f}) '
                   '(stroke (width 0.254) (type default)) (fill (type background))))')
        out.append(f'    (symbol "{name}_1_1"')
        for i, (num, pname, ptype) in enumerate(pl):
            left = i < half
            row = i if left else i - half
            y = h / 2 - 1.27 - row * 2.54
            x, ang = (-10.16, 0) if left else (10.16, 180)
            out.append(f'      (pin {ptype} line (at {x} {y:.2f} {ang}) (length 2.54) '
                       f'(name "{pname}" (effects (font (size 1.27 1.27)))) '
                       f'(number "{num}" (effects (font (size 1.27 1.27)))))')
        out.append('    )')
        out.append('  )')
    out.append(')')
    open(path, "w").write("\n".join(out) + "\n")
    return path


if __name__ == "__main__":
    print("wrote", write_library())
    for arg in sys.argv[1:]:
        lib, name = arg.split(":")
        fp, pl = pins(lib, name)
        print("==", arg, "fp=", fp)
        print("  " + ("; ".join(f"{n}={nm}" for n, nm, t in pl) if pl else "NOT FOUND"))
