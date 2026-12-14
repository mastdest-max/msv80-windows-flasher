| Result | Check |
|---|---|
| PASS | IN at +0 V: ESP32 pin 0.000 V (allowed -0.35 .. 3.65 V), current into the 3V3 rail 0.000 mA |
| PASS | IN at +12 V: ESP32 pin 2.112 V (allowed -0.35 .. 3.65 V), current into the 3V3 rail 0.000 mA |
| PASS | IN at +18 V: ESP32 pin 3.169 V (allowed -0.35 .. 3.65 V), current into the 3V3 rail 0.000 mA |
| PASS | IN at -12 V: ESP32 pin -0.243 V (allowed -0.35 .. 3.65 V), current into the 3V3 rail 0.000 mA |
| PASS | tach high at 12 V gives 2.83 V on IO21; ESP32-S3 VIH(min) = 0.75 x 3.3 = 2.48 V |
| PASS | tach high at 14 V gives 3.31 V on IO21; ESP32-S3 VIH(min) = 0.75 x 3.3 = 2.48 V |
| PASS | 12 V on a sensor pin: ADS1115 input 3.95 V, 0.59 mA through its ESD diode (abs max 10 mA) |
| FAIL | 12 V on a sensor pin: ADS1115 input 3.95 V vs abs max VDD + 0.3 = 3.6 V (above it the other 3 channels of that ADC read wrong; no clamp on AN1-8) |
| PASS | 5.0 V sensor gives 3.214 V at the ADS1115 (FSR 4.096 V, firmware AIN_SCALE 28/18) |
| PASS | VR 0.3 V peak at 20 Hz: one clean falling edge per tooth (period 50.002 ms, expected 50.000 ms) |
| PASS | VR 0.3 V peak: LM2903 input min -0.131 V (abs max -0.3 V; below it the output can glitch) |
| PASS | VR 0.3 V peak: LM2903 input max 0.368 V (supply 5 V); clamp current into +3V3 up to 0.0 mA per channel |
| PASS | VR 50 V peak at 2000 Hz: one clean falling edge per tooth (period 0.500 ms, expected 0.500 ms) |
| PASS | VR 50 V peak: LM2903 input min -0.286 V (abs max -0.3 V; below it the output can glitch) |
| PASS | VR 50 V peak: LM2903 input max 3.584 V (supply 5 V); clamp current into +3V3 up to 2.1 mA per channel |
| PASS | injector on through the MOSFET: 1.06 A before the cut |
| PASS | cut mid-pulse: injector current 0.2 mA 0.5 ms later (injector closes) |
| PASS | MOSFET Vds peak 70.0 V (IRFR120N 100 V; SMBJ58A clamps the injector side) |
| PASS | MOSFET Vgs peak 13.4 V (max 20 V, BZT52C15 clamp) |
| PASS | no cut: injector reaches 1.06 A (series MOSFET drop is small) |
| PASS | no cut, DME switches off: spike 72.3 V on the injector line; closes 44 us after the DME driver |
| PASS |  9.0 V asleep (typ ON/OFF current): BUCK_OFF 4.42 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS |  9.0 V asleep (max ON/OFF current): BUCK_OFF 4.23 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS |  9.0 V hold     (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS |  9.0 V hold     (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS |  9.0 V ignition (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS |  9.0 V ignition (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS |  9.0 V start    (typ): BUCK_OFF 0.14 V (must be <= 0.6 V for ON) |
| PASS |  9.0 V start    (max): BUCK_OFF 0.14 V (must be <= 0.6 V for ON) |
| PASS | 12.0 V asleep (typ ON/OFF current): BUCK_OFF 5.92 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS | 12.0 V asleep (max ON/OFF current): BUCK_OFF 5.67 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS | 12.0 V hold     (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 12.0 V hold     (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 12.0 V ignition (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 12.0 V ignition (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 12.0 V start    (typ): BUCK_OFF 0.15 V (must be <= 0.6 V for ON) |
| PASS | 12.0 V start    (max): BUCK_OFF 0.15 V (must be <= 0.6 V for ON) |
| PASS | 14.4 V asleep (typ ON/OFF current): BUCK_OFF 7.12 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS | 14.4 V asleep (max ON/OFF current): BUCK_OFF 6.82 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS | 14.4 V hold     (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 14.4 V hold     (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 14.4 V ignition (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 14.4 V ignition (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 14.4 V start    (typ): BUCK_OFF 0.15 V (must be <= 0.6 V for ON) |
| PASS | 14.4 V start    (max): BUCK_OFF 0.15 V (must be <= 0.6 V for ON) |
| PASS | 30.0 V asleep (typ ON/OFF current): BUCK_OFF 14.83 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS | 30.0 V asleep (max ON/OFF current): BUCK_OFF 14.29 V (must be >= 2.0 V for OFF, <= 25 V abs max) |
| PASS | 30.0 V hold     (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 30.0 V hold     (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 30.0 V ignition (typ): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 30.0 V ignition (max): BUCK_OFF 0.00 V (must be <= 0.6 V for ON) |
| PASS | 30.0 V start    (typ): BUCK_OFF 0.18 V (must be <= 0.6 V for ON) |
| PASS | 30.0 V start    (max): BUCK_OFF 0.17 V (must be <= 0.6 V for ON) |
| PASS |  1 A: ADC 52.9 mV -> firmware 1.00 A |
| PASS | 10 A: ADC 528.6 mV -> firmware 10.00 A |
| PASS | 21 A: ADC 1110.1 mV -> firmware 21.00 A |
| FAIL | switch fault (IS ~6 mA -> 7.2 V on IS_BUS): ESP32 IO1 at 3.95 V (abs max 3.6 V), 0.55 mA into its ESD diode through R11; no clamp on ADC_IS |
