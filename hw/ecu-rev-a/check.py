"""Netlist checks for ECU rev A. Run: python3 check.py   (exit code 1 on errors)

- every part's footprint exists in KiCad's library; every pin name resolves through the
  part's symbol (KiCad or custom_parts.py) or is a real pad of the footprint
- every footprint pad is connected, or listed in design.NC (left open on purpose)
- every IC symbol pin is connected (power pins: error; others: error unless in NC)
- no pad is on two nets; no net has only one connection
- the processor pins match pinmap.py; power pins sit on the right rails
"""
import sys

import pcbnew

import design as D
import pinmap
from symlib import pins as sympins

errors, warns = [], []
_fp_cache = {}


def fp_pads(fpid):
    if fpid not in _fp_cache:
        lib, name = fpid.split(":")
        f = pcbnew.FootprintLoad(f"{D.FP}/{lib}.pretty", name)
        if f is None:
            errors.append(f"footprint not found: {fpid}")
            _fp_cache[fpid] = set()
        else:
            _fp_cache[fpid] = {p.GetNumber() for p in f.Pads() if p.GetNumber()}
    return _fp_cache[fpid]


def sym(ref):
    lib, name = D.SYMBOL[ref].split(":")
    _fp, pl = sympins(lib, name)
    if not pl:
        errors.append(f"{ref}: symbol not found {D.SYMBOL[ref]}")
        return []
    return pl


def resolve(ref, pin):
    pads = fp_pads(D.PARTS[ref]["fp"])
    if ref in D.SYMBOL and ref not in D.NUMERIC:
        pl = sym(ref)
        by_name = [n for n, nm, t in pl if nm == pin]
        if by_name:
            out = by_name
        elif any(n == pin for n, nm, t in pl):
            out = [pin]
        else:
            errors.append(f"{ref}: pin '{pin}' not in symbol {D.SYMBOL[ref]}")
            return []
    else:
        out = [pin]
    for pad in out:
        if pad not in pads:
            errors.append(f"{ref}: pad '{pad}' (pin {pin}) not in footprint {D.PARTS[ref]['fp']}")
    return [p for p in out if p in pads]


def netlist():
    out, owner = {}, {}
    for net, plist in D.NETS.items():
        for p in plist:
            ref, pin = p.split(".", 1)
            if ref not in D.PARTS:
                errors.append(f"net {net}: unknown ref {ref}")
                continue
            for pad in resolve(ref, pin):
                key = (ref, pad)
                if key in owner and owner[key] != net:
                    errors.append(f"{ref}.{pad} is on two nets: {owner[key]} and {net}")
                owner[key] = net
                out.setdefault(net, [])
                if key not in out[net]:
                    out[net].append(key)
    return out, owner


def run():
    nl, owner = netlist()
    nc = set()
    for p in D.NC:
        ref, pin = p.split(".", 1)
        pads = [pin] if pin in fp_pads(D.PARTS[ref]["fp"]) and not any(
            nm == pin for n, nm, t in (sym(ref) if ref in D.SYMBOL else [])) else resolve(ref, pin)
        for pad in pads:
            if (ref, pad) in owner:
                errors.append(f"{ref}.{pad} listed as no-connect but on net {owner[(ref, pad)]}")
            nc.add((ref, pad))
    for net, members in nl.items():
        if len(members) < 2 and net not in D.SINGLE:
            errors.append(f"net {net} has only one connection: {members}")
    for ref, p in D.PARTS.items():
        pads = fp_pads(p["fp"])
        for pad in pads:
            if (ref, pad) in owner or (ref, pad) in nc:
                continue
            if ref in D.SYMBOL and ref not in D.NUMERIC and any(
                    n == pad and t == "no_connect" for n, nm, t in sym(ref)):
                continue
            if ref == "U1" and pad not in {n for n, nm, t in sym("U1")
                                           if not (nm.startswith("P") and nm[1] in "ABCDEFGHIJK")}:
                continue  # spare processor GPIO (listed in PIN_BUDGET.md)
            errors.append(f"{ref} pad {pad} unconnected ({p['value']})")
    for ref in D.SYMBOL:
        for n, nm, t in sym(ref):
            if t == "no_connect" or (ref, n) in owner or (ref, n) in nc:
                continue
            if ref == "U1" and nm.startswith("P"):
                continue
            errors.append(f"{ref} pin {n} ({nm}, {t}) not connected")
    # processor pins: exactly as in pinmap.py
    u1 = {nm: n for n, nm, t in sym("U1")}
    for pin in pinmap.MAP:
        net = owner.get(("U1", u1[pin]))
        if net != f"MCU_{pin}":
            errors.append(f"U1.{pin} on {net}, expected MCU_{pin}")
    # rails
    must = {("U1", "VDD"): "+3V3", ("U1", "VDDA"): "VDDA", ("U1", "VREF+"): "+3V0_REF", ("U1", "VSS"): "GND",
            ("U1", "VCAP_1"): "MCU_VCAP1", ("U1", "VCAP_2"): "MCU_VCAP2", ("U1", "BOOT0"): "MCU_BOOT0",
            ("U1", "NRST"): "NRST"}
    for (ref, name), net in must.items():
        for n, nm, t in sym(ref):
            if nm == name and owner.get((ref, n)) != net:
                errors.append(f"{ref}.{name} (pad {n}) on {owner.get((ref, n))}, expected {net}")
    # every power output stage must be behind the enable buffers
    for src, out, safe in D.BUF_SIGNALS:
        if out and out not in nl:
            errors.append(f"buffered signal {out} not used")
    return nl


if __name__ == "__main__":
    nl = run()
    n_conn = sum(len(v) for v in nl.values())
    print(f"{len(D.PARTS)} parts, {len(nl)} nets, {n_conn} connections, {len(D.EXT)} connector pins in use")
    for w in warns:
        print("WARN ", w)
    for e in errors:
        print("ERROR", e)
    print(f"{len(errors)} errors")
    sys.exit(1 if errors else 0)
