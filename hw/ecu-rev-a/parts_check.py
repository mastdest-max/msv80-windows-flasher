#!/usr/bin/env python3
"""ECU rev A: live LCSC stock and price check for the main chips.

Reads each part's LCSC product page (www.lcsc.com/product-detail/<C number>.html),
takes the manufacturer part number, stock and price breaks from the page's
embedded data, and writes PARTS.md. Nothing is guessed: if a page can't be read,
the part is listed as "not read".

Run:  python3 parts_check.py
"""
import datetime
import json
import os
import re
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))

# (C number, expected MPN, role, qty per board, source of the choice)
PARTS = [
    ("C129276", "STM32F767BIT6", "Main processor (LQFP208)", 1, "PIN_BUDGET.md"),
    ("C377942", "VNLD5160TR-E", "Dual protected low-side (3.5 A limit): 24 injectors, 4 VVT, 8 + 16 general outputs", 26, "Proteus uses it for its low-side outputs; VNLD5090 (0 in stock) dropped"),
    ("C898702", "ISL9V3040S3ST", "Ignition IGBT for plain coils (one per channel)", 12, "common coil-driver IGBT"),
    ("C461590", "MIC4427YM-TR", "Dual gate driver: 5 V logic ignition outputs", 6, "Proteus ignition outputs; reel version (tube version: 7 in stock)"),
    ("C112633", "IFX9201SG", "H-bridge 6 A (throttles, idle stepper)", 4, "industrial twin of the TLE9201 (1 in stock); Proteus lists this LCSC number"),
    ("C534825", "BTS7004-1EPP", "High-side switch: 12 V feeds", 4, "used on the PMU; BTS4175SGA (0 in stock) dropped"),
    ("C5145181", "MAX9924UAUB+T", "VR crank/cam sensor interface", 2, "Proteus VR inputs"),
    ("C2678753", "PCA9685PW,118", "16-channel PWM driver for the 1 A outputs (I2C)", 1, "rusEFI pca9685 driver; used on the PMU"),
    ("C2867992", "ADS7128IRTER", "8-ch I2C ADC/GPIO: slow analog + switch inputs", 4, "rusEFI ads7128 driver"),
    ("C52028", "MAX31855KASA+T", "K-type thermocouple (EGT)", 8, "rusEFI max31855 support"),
    ("C38695", "TJA1051T/3", "CAN transceiver", 4, "Proteus; 2 buses + 2 wideband modules"),
    ("C128810", "TJA1021T/20/CM,118", "LIN transceiver for BSD", 1, "BSD is close to LIN electrically"),
    ("C93238", "TPS3813K33DBVR", "Window watchdog + reset", 1, "independent output shut-off; TPS3430 (0 in stock) dropped"),
    ("C3743696", "TLS115B0EJ", "Protected 5 V sensor supply (tracker)", 3, "Proteus uses the D0 version (0 in stock); B0 vs D0 difference to check in the datasheet"),
    ("C187824", "LMR14020SDDAR", "12 V to 5 V buck", 1, "Proteus supply"),
    ("C511770", "MPXHZ6400AC6T1", "On-board MAP and baro sensor (400 kPa abs.)", 2, "turbo-ready range; MPXH6400AC6U (0 in stock) dropped"),
    ("C69216", "STM32F042K6T6", "Wideband module processor", 2, "rusEFI wideband board_module (MIT)"),
    ("C50282", "MCP6004T-I/ST", "Wideband module op-amp", 2, "rusEFI wideband board_module"),
    ("C29309", "AD8628AUJZ-REEL7", "Wideband module precision op-amp", 2, "rusEFI wideband board_module"),
    ("C36658", "REF3033AIDBZR", "Wideband module reference", 2, "rusEFI wideband board_module"),
    ("C2649436", "VND14NV04TR-E", "Wideband heater switch", 2, "rusEFI wideband board_module"),
]


def fetch(cnum):
    req = urllib.request.Request(f"https://www.lcsc.com/product-detail/{cnum}.html",
                                 headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def parse(html, cnum=None):
    """Read the part's own data block (the one whose productCode is cnum). A 'Page Not Found'
    page, or a page without that block, gives None values instead of another product's data."""
    out = {"mpn": None, "stock": None, "prices": []}
    if "<title>Page Not Found" in html:
        return out
    if cnum:
        i = html.find(f'"productCode":"{cnum}"')
        if i < 0:
            return out
        html = html[i:i + 6000]
    m = re.search(r'"productModel":"([^"]+)"', html)
    out["mpn"] = m.group(1) if m else None
    m = re.search(r'"productIntroEn":"([^"]+)"', html)
    out["desc"] = m.group(1) if m else ""
    m = re.search(r'"stockNumber":(\d+)', html)
    out["stock"] = int(m.group(1)) if m else None
    m = re.search(r'"productPriceList":(\[[^\]]*\])', html)
    prices = []
    if m:
        try:
            prices = [(p["ladder"], float(p["usdPrice"])) for p in json.loads(m.group(1))]
        except (ValueError, KeyError):
            prices = []
    out["prices"] = prices
    return out


def main():
    if len(sys.argv) > 1:  # lookup mode: python3 parts_check.py C12345 C67890
        for cnum in sys.argv[1:]:
            try:
                i = parse(fetch(cnum), cnum)
                print(f"{cnum:9} {i['mpn']}  stock={i['stock']}  1pc=${i['prices'][0][1] if i['prices'] else '?'}")
            except Exception as e:
                print(cnum, "not read:", e)
        sys.exit(0)

    global rows
    rows = []
    for cnum, mpn, role, qty, why in PARTS:
        try:
            info = parse(fetch(cnum), cnum)
        except Exception as e:  # network or parse failure: report it, don't guess
            info = {"mpn": None, "stock": None, "prices": [], "error": str(e)[:80]}
        rows.append((cnum, mpn, role, qty, why, info))
        print(f"{cnum:9} {mpn:20} stock={info.get('stock')} "
              f"1pc=${info['prices'][0][1] if info['prices'] else '?'} page_mpn={info.get('mpn')}")

    today = datetime.date.today().isoformat()
    lines = [f"# ECU rev A: main chips, live LCSC check ({today})\n",
             "Generated by `parts_check.py` from each part's LCSC product page; prices in USD. "
             "Stock moves daily: rerun before ordering. Passives, connectors and the "
             "AMPSEAL headers are not in this list.\n",
             "| Part | LCSC | Role | Qty | Stock | 1 pc | Qty price | Board cost | Note |",
             "|---|---|---|---|---|---|---|---|---|"]
    total = 0.0
    short = []
    for cnum, mpn, role, qty, why, info in rows:
        pr = info["prices"]
        one = pr[0][1] if pr else None
        # price at the break that covers this board's quantity x 5 boards
        need = qty * 5
        at = None
        for ladder, price in pr:
            if ladder <= need:
                at = price
        at = at if at is not None else one
        cost = at * qty if at is not None else None
        if cost is not None:
            total += cost
        stock = info.get("stock")
        flag = ""
        if stock is None:
            flag = "page not read"
        elif stock < need:
            flag = f"**short: need {need} for 5 boards**"
            short.append(mpn)
        elif info.get("mpn") and mpn.split(",")[0].split("/")[0][:8] not in info["mpn"]:
            flag = f"page shows {info['mpn']}"
        lines.append(f"| {mpn} | [{cnum}](https://www.lcsc.com/product-detail/{cnum}.html) | {role} | {qty} | "
                     f"{stock if stock is not None else '?'} | {f'${one:.2f}' if one else '?'} | "
                     f"{f'${at:.2f}' if at else '?'} | {f'${cost:.2f}' if cost is not None else '?'} | {flag or why} |")
    lines.append(f"\n**Main chips per board: about ${total:.0f}** (at the price break for 5 boards).")
    if short:
        lines.append(f"\n**Short for a 5-board run:** {', '.join(short)}. See the note in SPEC.md.")
    open(os.path.join(HERE, "PARTS.md"), "w").write("\n".join(lines) + "\n")
    print(f"total ${total:.2f} per board; short: {short}")


if __name__ == "__main__":
    main()
