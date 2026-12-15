#!/usr/bin/env python3
"""ECU rev A: processor pin budget and pin map, with checks.

Assigns every STM32F767BIT6 (LQFP208) pin the ECU needs and checks the result
against two sets of rules:

1. The chip itself: `data/stm32f767bi_lqfp208.json` (extracted from
   embassy-rs/stm32-data-generated, STM32F767BI.json). Every peripheral pin must
   really carry that function (CAN, SDMMC, SPI, I2C, UART, USB, DAC, timer, ADC).
2. rusEFI's hardware layer (rusefi/rusefi master, commit 6763bd8c, Dec 2026):
   - analog inputs only on the pins in `stm32_adc_channel_map.h`
     (ADC1/2: PA0-7, PB0-1, PC0-5; ADC3 only: PF3-PF10)
   - software knock on ADC3, PF4 and PF5 (`proteus/knock_config.h`)
   - H-bridge PWM only on pins in `stm32_pwm.cpp`, never on TIM5 (rusEFI's scheduler timer)
   - SENT and other input-capture only on pins in `stm32_icu.cpp`
   - event inputs (crank, cams, speed sensors) use EXTI: no two may share a pin
     number (PA3 and PB3 can't both be event inputs, `trigger_input_exti.cpp`)
   - analog multiplexer: one pin switches 2:1 analog switches, giving each
     switched ADC pin a second "+16" channel (`ADC_MUX_PIN`, as on Hellen boards)
   - ADS7128 I2C ADC: 8 slow channels each, polled every 100 ms (`ads7128.h`)

Run:  python3 pinmap.py          (prints the checks, writes PIN_BUDGET.md)
Exit code is non-zero if any check fails.
"""
import json
import os
import re
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
CHIP = json.load(open(os.path.join(HERE, "data", "stm32f767bi_lqfp208.json")))
PINS = CHIP["pins"]

# ---------------------------------------------------------------- rusEFI rules
RUSEFI_COMMIT = "6763bd8c35f10760c430307304b3fc4591fc6002"
ADC12 = ["PA0", "PA1", "PA2", "PA3", "PA4", "PA5", "PA6", "PA7",
         "PB0", "PB1", "PC0", "PC1", "PC2", "PC3", "PC4", "PC5"]
ADC3_ONLY = ["PF3", "PF4", "PF5", "PF6", "PF7", "PF8", "PF9", "PF10"]
KNOCK_PINS = ["PF4", "PF5"]
PWM_PINS = {  # stm32_pwm.cpp getConfigForPin()
    "PA8": 1, "PA9": 1, "PA10": 1, "PA11": 1, "PE9": 1, "PE11": 1, "PE13": 1, "PE14": 1,
    "PA15": 2, "PB3": 2, "PB10": 2, "PB11": 2, "PB4": 3, "PB5": 3, "PC6": 3, "PC7": 3,
    "PB6": 4, "PB7": 4, "PB8": 4, "PB9": 4, "PD12": 4, "PD13": 4, "PD14": 4, "PD15": 4,
    "PA0": 5, "PA1": 5, "PA2": 5, "PA3": 5, "PC8": 8, "PC9": 8, "PE5": 9, "PE6": 9}
ICU_PINS = set("PA0 PA1 PA2 PA3 PA6 PA7 PA8 PA9 PA10 PA11 PA15 PB0 PB1 PB3 PB4 PB5 PB6 PB7 "
               "PB8 PB9 PB10 PB11 PB14 PB15 PC6 PC7 PC8 PC9 PD12 PD13 PD14 PD15 PE5 PE6 PE9 "
               "PE11 PE13 PE14 PF6 PF7 PF8 PF9 PH6 PH9 PH10 PH11 PH12 PI0 PI2 PI5 PI6 PI7".split())
SCHEDULER_TIMER = 5
LOW_DRIVE = {"PC13", "PC14", "PC15", "PI8"}  # backup-domain pins: 3 mA, 2 MHz max

# ---------------------------------------------------------------- the pin map
# Each entry: pin -> (group, function, rusEFI setting or driver, check)
#   check: "GPIO", "ADC", "ADC3", "KNOCK", "EXTI", "PWM:TIMx", "ICU:TIMx_CHy",
#          or a peripheral signal such as "CAN1_RX" that must be in the chip data.
MAP = {}


def put(pin, group, function, rusefi, check="GPIO"):
    if pin in MAP:
        raise SystemExit(f"{pin} assigned twice: {MAP[pin][1]} and {function}")
    MAP[pin] = (group, function, rusefi, check)


# System
put("PH0", "System", "8 MHz crystal in", "HSE (rusEFI osc detector)", "RCC_OSC_IN")
put("PH1", "System", "8 MHz crystal out", "HSE", "RCC_OSC_OUT")
put("PA13", "System", "SWD data", "debug", "DEBUG_JTMS-SWDIO")
put("PA14", "System", "SWD clock", "debug", "DEBUG_JTCK-SWCLK")
put("PA11", "System", "USB D-", "TunerStudio over USB", "USB_OTG_FS_DM")
put("PA12", "System", "USB D+", "TunerStudio over USB", "USB_OTG_FS_DP")
put("PC13", "System", "Status LED (critical error)", "LED_CRITICAL_ERROR_BRAIN_PIN")
put("PC14", "System", "Status LED (running)", "LED_RUNNING")
put("PC15", "System", "Status LED (comms)", "LED_COMMUNICATION")
put("PA8", "System", "Watchdog kick (external windowed watchdog)", "board code")
put("PA9", "System", "Outputs enable (ANDed with the watchdog's OK line)", "board code")
put("PA15", "System", "Main relay / power hold", "mainRelayPin")

# CAN
put("PD0", "CAN", "CAN 1 RX: PMU bus + on-board widebands", "canRxPin", "CAN1_RX")
put("PD1", "CAN", "CAN 1 TX", "canTxPin", "CAN1_TX")
put("PB12", "CAN", "CAN 2 RX: gearbox controller (BMW PT-CAN) / EKP", "can2RxPin", "CAN2_RX")
put("PB13", "CAN", "CAN 2 TX", "can2TxPin", "CAN2_TX")

# SD card (4-bit SDMMC)
for pin, sig in [("PC8", "SDMMC1_D0"), ("PC9", "SDMMC1_D1"), ("PC10", "SDMMC1_D2"),
                 ("PC11", "SDMMC1_D3"), ("PC12", "SDMMC1_CK"), ("PD2", "SDMMC1_CMD")]:
    put(pin, "SD card", sig.split("_")[1], "EFI_SDC_DEVICE (SDMMC1)", sig)
put("PA10", "SD card", "Card detect", "board code")

# SPI 4: MC33816 GDI slot (and spare chip selects for later SPI chips)
put("PE2", "SPI", "SPI4 clock", "spi4sckPin", "SPI4_SCK")
put("PE5", "SPI", "SPI4 MISO", "spi4misoPin", "SPI4_MISO")
put("PE6", "SPI", "SPI4 MOSI", "spi4mosiPin", "SPI4_MOSI")
put("PD15", "GDI slot", "CS MC33816 (GDI daughterboard)", "mc33816_cs")
# SPI 2: 8 x MAX31855 EGT
put("PI1", "SPI", "SPI2 clock (EGT)", "spi2sckPin", "SPI2_SCK")
put("PI2", "SPI", "SPI2 MISO (EGT)", "spi2misoPin", "SPI2_MISO")
put("PI3", "SPI", "SPI2 MOSI (unused by MAX31855, kept for the bus)", "spi2mosiPin", "SPI2_MOSI")
for i, pin in enumerate(["PI0", "PG12", "PG13", "PG14", "PG15", "PB3", "PB4", "PB5"], 1):
    put(pin, "EGT", f"CS EGT {i} (MAX31855)", f"max31855_cs[{i-1}]")

# I2C 2: 4 x ADS7128 (2 slow analog, 2 switch inputs) + PCA9685 (16 general outputs)
put("PH4", "I2C", "I2C2 clock (4 x ADS7128, PCA9685)", "ADS7128 / PCA9685 drivers", "I2C2_SCL")
put("PH5", "I2C", "I2C2 data", "ADS7128 driver", "I2C2_SDA")

# BSD / LIN (N52 water pump, alternator): UART 8
put("PE1", "BSD", "BSD/LIN transceiver TX", "Lua / board code (research)", "UART8_TX")
put("PE0", "BSD", "BSD/LIN transceiver RX", "Lua / board code (research)", "UART8_RX")

# Analog outputs
put("PA4", "Analog out", "Analog output 1 (0-5 V after amplifier)", "dacOutputPins[0]", "DAC_OUT1")
put("PA5", "Analog out", "Analog output 2", "dacOutputPins[1]", "DAC_OUT2")

# Analog inputs on the processor
MUXED = ["PA6", "PA7", "PB0", "PB1", "PC0", "PC1", "PC2", "PC3", "PC4", "PC5"]
DIRECT = ["PA0", "PA1", "PA2", "PA3"]
direct_jobs = ["On-board MAP sensor (fast)", "External MAP / TPS 1 (fast)",
               "Pedal 1 (fast)", "TPS 1 second sensor / spare (fast)"]
for pin, job in zip(DIRECT, direct_jobs):
    put(pin, "Analog in", job, f"EFI_ADC_{ADC12.index(pin) if pin in ADC12 else '?'}", "ADC")
for pin in MUXED:
    n = ADC12.index(pin) if pin in ADC12 else -99
    put(pin, "Analog in", "Two analog inputs via 2:1 switch (A and B)",
        f"EFI_ADC_{n} and EFI_ADC_{n+16}", "ADC")
put("PF2", "Analog in", "Analog switch select", "ADC_MUX_PIN")
for pin in ["PF3", "PF6", "PF7", "PF8", "PF9", "PF10"]:
    put(pin, "Analog in", "Analog input (ADC3)", f"EFI_ADC_{32+ADC3_ONLY.index(pin) if pin in ADC3_ONLY else -99}", "ADC3")
put("PF4", "Knock", "Knock 1", "KNOCK_PIN_CH1", "KNOCK")
put("PF5", "Knock", "Knock 2", "KNOCK_PIN_CH2", "KNOCK")

# Event inputs (EXTI): crank x2, cams x4, speed/frequency x6
EVENT = [("PG0", "Crank 1 (VR or Hall)", "triggerInputPins[0]"),
         ("PG1", "Crank 2 / second trigger (VR or Hall)", "triggerInputPins[1]"),
         ("PG2", "Cam 1 (bank 1 intake)", "camInputs[0]"),
         ("PG3", "Cam 2 (bank 1 exhaust)", "camInputs[1]"),
         ("PG4", "Cam 3 (bank 2 intake)", "camInputs[2]"),
         ("PG5", "Cam 4 (bank 2 exhaust)", "camInputs[3]"),
         ("PG6", "Vehicle speed", "vehicleSpeedSensorInputPin"),
         ("PG7", "Wheel speed A", "auxSpeedSensorInputPin[0]"),
         ("PG8", "Wheel speed B", "auxSpeedSensorInputPin[1]"),
         ("PG9", "Turbo speed", "turboSpeedSensorInputPin"),
         ("PG10", "Flex fuel", "flexSensorPin"),
         ("PG11", "Spare frequency input (e.g. gearbox output shaft)", "Lua / spare")]
for pin, job, rs in EVENT:
    put(pin, "Event in", job, rs, "EXTI")
put("PB14", "Event in", "SENT digital sensor", "sentInputPins[0]", "ICU:TIM12_CH1")

# Injectors 1-12 and staged 13-24
for i, pin in enumerate([f"PJ{n}" for n in range(12)], 1):
    put(pin, "Injector", f"Injector {i}", f"injectionPins[{i-1}]")
staged = [f"PK{n}" for n in range(8)] + [f"PJ{n}" for n in range(12, 16)]
for i, pin in enumerate(staged, 1):
    put(pin, "Injector", f"Staged injector {i}", f"injectionPinsStage2[{i-1}]")

# Ignition 1-12
ign = [f"PI{n}" for n in (4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15)] + ["PH2"]
for i, pin in enumerate(ign, 1):
    put(pin, "Ignition", f"Ignition {i}", f"ignitionPins[{i-1}]")

# VVT 1-4
for i, pin in enumerate(["PH6", "PH7", "PH8", "PH9"], 1):
    put(pin, "VVT", f"VVT solenoid {i}", f"vvtPins[{i-1}]")

# H-bridges 1-4 (TLE9201-type: PWM, direction, disable)
hb = [("PE9", "PE7", "PE8"), ("PE11", "PE10", "PE12"),
      ("PE13", "PE15", "PE3"), ("PE14", "PE4", "PD12")]
for i, (pwm, dr, dis) in enumerate(hb, 1):
    job = {1: "throttle 1", 2: "throttle 2", 3: "idle stepper A / Valvetronic",
           4: "idle stepper B / spare"}[i]
    put(pwm, "H-bridge", f"H-bridge {i} PWM ({job})", f"etbIo/stepperDcIo controlPin", "PWM:TIM1")
    put(dr, "H-bridge", f"H-bridge {i} direction", "directionPin1")
    put(dis, "H-bridge", f"H-bridge {i} disable", "disablePin")

# Low-side outputs 1-8 (direct, PWM-capable in software; VNLD5160, 3.5 A limit)
for i, pin in enumerate(["PH10", "PH11", "PH12", "PH13", "PH14", "PH15", "PD3", "PD4"], 1):
    put(pin, "Low-side direct", f"Low-side output {i}",
        "fan / fan 2 / fuel pump / idle solenoids / boost / gppwm / Lua")
# Direct switch inputs (fast): the ones launch, flat shift and starting depend on
SWITCH = [("PF11", "Clutch up", "clutchUpPin"), ("PF12", "Clutch down", "clutchDownPin"),
          ("PF13", "Brake", "brakePedalPin"), ("PF14", "Launch arm", "launchActivatePin"),
          ("PF15", "Start/stop button", "startStopButtonPin"), ("PD5", "Anti-lag arm", "ALSActivatePin"),
          ("PD6", "Nitrous arm", "nitrousControlTriggerPin"), ("PD7", "Spare switch / Lua", "luaDigitalInputPins[0]")]
for pin, job, rs in SWITCH:
    put(pin, "Switch in", job, rs)
# High-side 12 V switched feeds
for i, pin in enumerate(["PD8", "PD9", "PD10", "PD11"], 1):
    put(pin, "High-side", f"12 V high-side output {i} (sensor / relay feed, gearbox KL15)", "Lua / mainRelay etc.")
# Cluster outputs
put("PB15", "Outputs", "Tach out (cluster)", "tachOutputPin")
put("PB6", "Outputs", "Speedometer out (cluster)", "speedometerOutputPin")

# GDI slot (daughterboard): MC33816 control + HPFP valve
put("PB7", "GDI slot", "MC33816 reset", "mc33816_rstb")
put("PB8", "GDI slot", "MC33816 drive enable", "mc33816_driven")
put("PB9", "GDI slot", "MC33816 flag 0", "mc33816_flag0")
put("PB10", "GDI slot", "High-pressure fuel pump valve", "hpfpValvePin")
# Gearbox controller slot
put("PB11", "Gearbox slot", "Shift torque-reduction request from the gearbox controller", "torqueReductionTriggerPin")

# ---------------------------------------------------------------- off-chip channels
OFFCHIP = [
    ("PCA9685 (I2C)", "Low-side outputs", 16, "Low-side outputs 9-24 (VNLD5160 behind each): on/off or PWM at one "
                                             "shared frequency (24-1526 Hz). Relays, lamps, purge, AC, solenoids"),
    ("2 x ADS7128 (I2C)", "Switch in (slow)", 16, "Slow switch inputs (100 ms poll): ignition key, AC request, "
                                                  "SD-log trigger, map switch, 7 Lua inputs, spares"),
    ("2 x ADS7128 (I2C)", "Analog in (slow)", 16, "Slow sensors only (100 ms): fuel level, oil/fuel/ambient/aux "
                                                 "temperatures, AC pressure, 5 V supply monitors, board temperature"),
    ("2 x rusEFI wideband (own processors)", "Wideband", 2, "LSU 4.9 controllers on CAN 1; no main-processor pins"),
]

# ---------------------------------------------------------------- checks
errors = []


def err(msg):
    errors.append(msg)


for pin, (group, job, rs, check) in MAP.items():
    if pin not in PINS:
        err(f"{pin} ({job}) does not exist on the LQFP208 package")
        continue
    afs = PINS[pin]["af"]
    sigs = {a.split(":")[0] for a in afs}
    if check == "GPIO" or check == "EXTI":
        pass
    elif check == "ADC":
        if pin not in ADC12:
            err(f"{pin} ({job}) is not a rusEFI ADC1/2 pin")
    elif check == "ADC3":
        if pin not in ADC3_ONLY or pin in KNOCK_PINS:
            err(f"{pin} ({job}) is not a free rusEFI ADC3 pin")
    elif check == "KNOCK":
        if pin not in KNOCK_PINS:
            err(f"{pin} is not a rusEFI knock pin")
    elif check.startswith("PWM:"):
        tim = int(check[7:])
        if PWM_PINS.get(pin) != tim:
            err(f"{pin} ({job}) is not a rusEFI hardware PWM pin on TIM{tim}")
        if tim == SCHEDULER_TIMER:
            err(f"{pin} uses TIM5, rusEFI's scheduler timer")
        if f"TIM{tim}_CH" not in " ".join(sigs):
            err(f"{pin}: chip data has no TIM{tim} channel")
    elif check.startswith("ICU:"):
        if pin not in ICU_PINS:
            err(f"{pin} ({job}) is not a rusEFI input-capture pin")
        if check[4:] not in sigs:
            err(f"{pin}: chip data has no {check[4:]}")
    elif check.startswith(("RCC_", "DEBUG_")):
        pass  # fixed system pins, listed in the datasheet pinout, not as alternate functions
    elif check.startswith("DAC_"):
        want = {"DAC_OUT1": "DAC1_OUT1", "DAC_OUT2": "DAC1_OUT2"}[check]
        if want not in sigs:
            err(f"{pin}: chip data has no {want}")
    elif check not in sigs:
        err(f"{pin} ({job}): chip data has no {check}; it has {sorted(sigs)}")
    if pin in LOW_DRIVE and group not in ("System",):
        err(f"{pin} is a low-drive backup-domain pin; keep it for LEDs or slow signals")

# EXTI: unique pin numbers among event inputs
nums = Counter(int(re.sub(r"\D", "", p[2:])) for p, v in MAP.items() if v[3] == "EXTI")
for n, c in nums.items():
    if c > 1:
        err(f"EXTI line {n} used by {c} event inputs")

# Hardware PWM timers in use
pwm_timers = {int(v[3][7:]) for v in MAP.values() if v[3].startswith("PWM:")}

# ---------------------------------------------------------------- totals
groups = defaultdict(list)
for pin, v in MAP.items():
    groups[v[0]].append(pin)
used = len(MAP)
total = CHIP["gpio_count"]
spare = sorted(set(PINS) - set(MAP), key=lambda p: (p[1], int(p[2:])))

analog_onchip = len(DIRECT) + 2 * len(MUXED) + 6
analog_offchip = 16
counts = {
    "Injector outputs": len(groups["Injector"]),
    "Ignition outputs": len(groups["Ignition"]),
    "VVT outputs": len(groups["VVT"]),
    "H-bridges": len(hb),
    "Low-side outputs (direct, fast PWM)": len(groups["Low-side direct"]),
    "Low-side outputs (PCA9685, shared-frequency PWM)": 16,
    "High-side 12 V outputs": len(groups["High-side"]),
    "Cluster outputs (tach, speedo)": 2,
    "Analog outputs": 2,
    "Analog inputs, fast (processor)": analog_onchip,
    "Analog inputs, slow (ADS7128)": analog_offchip,
    "Knock inputs": 2,
    "EGT channels": len(groups["EGT"]),
    "Event inputs (crank, cam, speed)": len(EVENT),
    "SENT inputs": 1,
    "Switch inputs (8 direct + 16 on ADS7128)": len(SWITCH) + 16,
    "Wideband O2": 2,
    "CAN buses": 2,
    "BSD/LIN": 1,
}

# ---------------------------------------------------------------- report
def main():
    lines = []
    w = lines.append
    w("# ECU rev A: processor pin budget\n")
    w("Generated by `pinmap.py`; don't edit by hand. Processor **STM32F767BIT6, LQFP208** "
      f"({total} I/O pins). rusEFI rules from rusefi/rusefi commit `{RUSEFI_COMMIT[:8]}`.\n")
    w(f"**Result: {used} of {total} pins used, {len(spare)} spare. "
      f"{'All checks pass.' if not errors else str(len(errors)) + ' CHECKS FAIL.'}**\n")
    w("## What the board gets\n")
    w("| Function | Count |\n|---|---|")
    for k, v in counts.items():
        w(f"| {k} | {v} |")
    w("\n## Why this processor\n")
    w("- **STM32F767, not H7:** rusEFI's Proteus build notes say ADC3 and software knock \"don't work on H7 yet\", and the "
      "current tree has no H7 port folder. The F767 is what rusEFI builds and tests (Proteus F7).")
    w("- **208 pins, not 176:** the full list needs about 160 pins; the 176-pin F767 has 140.")
    w("- **Analog:** 14 ADC1/2 pins (2 more are the analog outputs) + 6 ADC3 pins (2 more are knock). "
      "10 of the ADC1/2 pins go through 2:1 analog switches (`ADC_MUX_PIN`, as on rusEFI's Hellen boards), so "
      f"the processor reads **{analog_onchip}** analog inputs. 2 × ADS7128 add **16 slow** ones (polled every 100 ms), "
      "and 2 more ADS7128 in GPIO mode add 16 slow switch inputs.")
    w(f"- **Hardware PWM:** H-bridges on TIM{', TIM'.join(map(str, sorted(pwm_timers)))}; TIM5 stays free for rusEFI's scheduler.")
    w("- **Event inputs:** 12 inputs on PG0-PG11, one per EXTI line, so crank, cams and speed sensors never clash.\n")
    w("## Off-processor channels\n")
    w("| Chip | Kind | Channels | Use |\n|---|---|---|---|")
    for chip, kind, n, use in OFFCHIP:
        w(f"| {chip} | {kind} | {n} | {use} |")
    w("\n## Pin map\n")
    w("| Pin | LQFP208 pin | Group | Function | rusEFI setting / driver |\n|---|---|---|---|---|")
    for pin, (group, job, rs, check) in sorted(MAP.items(), key=lambda kv: (kv[0][1], int(kv[0][2:]))):
        w(f"| {pin} | {PINS.get(pin, {}).get('position', '?')} | {group} | {job} | `{rs}` |")
    w(f"\n## Spare pins ({len(spare)})\n")
    w(", ".join(spare) + "\n")
    w("## Checks\n")
    w("- Every pin exists on the LQFP208 package and carries the peripheral function given (chip data).")
    w("- ADC, knock, PWM and input-capture pins are in rusEFI's own tables.")
    w("- No pin is used twice; no two event inputs share an EXTI line.")
    w("- Low-drive backup-domain pins (PC13-15, PI8) are only used for LEDs.\n")
    if errors:
        w("### Failures\n")
        for e in errors:
            w(f"- {e}")
    w("## Not checked here (Phase 2/3)\n")
    w("- Whether rusEFI's fast MAP sampling works on a muxed channel: the fast sensors are on the 4 un-muxed pins to avoid the question.")
    w("- Board-level registration of the 4 ADS7128s and the PCA9685 in our rusEFI board file (Phase 3 compile). The ADS7128 driver exists in rusEFI but no shipped board uses it yet; if it misbehaves, its 16 switch inputs can be read as analog by Lua.")
    w("- SDMMC (`EFI_SDC_DEVICE`) instead of SPI SD on our board file (Proteus uses SPI).")
    w("- Electrical design of each driver (Phase 2 schematic and ngspice).")
    open(os.path.join(HERE, "PIN_BUDGET.md"), "w").write("\n".join(lines) + "\n")

    print(f"{used}/{total} pins used, {len(spare)} spare, {len(errors)} errors")
    for k, v in counts.items():
        print(f"  {k}: {v}")
    for e in errors:
        print("ERROR:", e)
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
