# PMU configuration over CAN

A screen or laptop on either CAN bus (500 kbit/s, 11-bit IDs) can read and change the
same settings as the web app's Setup page. All values are signed 32-bit, little-endian.

## Messages

| ID | Name | Direction | Length | Rate |
|---|---|---|---|---|
| 0x310 | PMU_ConfigRequest | screen → PMU | 8 | on demand |
| 0x311 | PMU_ConfigResponse | PMU → screen (both buses) | 8 | one per request |
| 0x312 | PMU_ConfigStatus | PMU → all (both buses) | 8 | 1 Hz, and at once after a change |

### 0x310 PMU_ConfigRequest

| Byte | Field |
|---|---|
| 0 (bits 0–3) | Operation: 1 GET, 2 SET, 3 SAVE, 4 UNLOCK, 5 FACTORY RESET, 6 INFO |
| 1 | Sequence number (echoed in the response) |
| 2–3 | Parameter ID (uint16) |
| 4–7 | Value (int32): new value for SET, the PIN for UNLOCK, unused otherwise |

### 0x311 PMU_ConfigResponse

| Byte | Field |
|---|---|
| 0 (bits 0–3) | Operation (echo) |
| 0 (bits 4–7) | Status: 0 OK, 1 unknown parameter, 2 out of range / invalid, 3 locked (engine running or car moving), 4 PIN needed or wrong, 5 flash write failed |
| 1 | Sequence number (echo) |
| 2–3 | Parameter ID |
| 4–7 | Value: the current value (GET, and SET after it is applied). INFO: bits 0–15 revision, bit 16 unsaved changes, bit 17 changes allowed now, bit 18 this bus is unlocked |

### 0x312 PMU_ConfigStatus

| Byte | Field |
|---|---|
| 0–1 | Configuration revision (uint16, +1 on every applied change) |
| 2 | Bit 0 unsaved changes, bit 1 changes allowed now (engine stopped, car stationary), bit 2 unlocked by PIN |
| 3 | Configuration format version (1) |
| 4–7 | CRC-32 of the configuration |

A screen that caches settings re-reads them when the revision or CRC changes.

## Rules

- **UNLOCK first:** SET, SAVE and FACTORY RESET need the PIN (default 1234). An unlock lasts 5 minutes after the last successful write. Five wrong PINs lock it for 60 s.
- **Engine stopped and car stationary:** SET and FACTORY RESET are refused (status 3) unless rpm is 0 and speed under 1 km/h.
- **SET takes effect immediately** if the whole configuration still validates; SAVE writes it to flash. Unsaved changes are lost at the next power-up.
- **Order matters for outputs:** set an output's parameter (field 1) before switching its source (field 0) to Input, Coolant above, Follow or Fan stage 2, because the source is checked against the parameter.
- **The PIN (0x000D) can be set but always reads back as 0.**
- **Names and units** are text and only editable from the web app.

## Parameter IDs

### Global (0x0001–0x000D)

| ID | Setting | Range |
|---|---|---|
| 0x0001 | Launch rpm | 2000–7000 |
| 0x0002 | Shift light rpm | 3000–7500 |
| 0x0003 | Fan on, °C | 60–110 |
| 0x0004 | Fan off, °C | 50 to fan on − 1 |
| 0x0005 | Sleep after, minutes | 1–240 |
| 0x0006 | Board temperature warning, °C | 50–100 |
| 0x0007 | Board temperature cut-back, °C | warning + 5 to 110 |
| 0x0008–0x000A | Motion sensor axis for car forward, left, up | ±1 X, ±2 Y, ±3 Z, each axis once |
| 0x000B | Tyre circumference, mm | 1500–2500 |
| 0x000C | Tach pulses per revolution | 1–6 |
| 0x000D | PIN (write only) | 0–9999 |

### Outputs: 0x0100 + (output number − 1) × 16 + field

| Field | Setting | Range |
|---|---|---|
| 0 | Switched by: 0 off, 1 always on, 2 with ignition, 3 input, 4 request only, 5 coolant above, 6 engine running, 7 follow output, 8 fan stage 2 | outputs 5–18 only; 8 only on a 40 A output (HC1/HC2), only one output at a time, ignores manual requests |
| 1 | Parameter: input number 1–15 (IN1–7 = 1–7, sensors 1–8 = 8–15), temperature 20–130 °C, or output number to follow | |
| 2 | A manual request (dashboard or CAN dash command) also switches it on | 0/1 |
| 3 | Invert (input, coolant and engine-running sources) | 0/1 |
| 4 | Current limit, 0.1 A | 5 to the hardware rating (clamped) |
| 5 | PWM duty %, 0 or 100 = plain on/off | 0–100 |
| 6 | Soft-start ramp, ms | 0–5000 |
| 7 | Flash rate, 0.1 Hz (0 = steady) | 0–100 |
| 8 | Follow delay, ms | 0–30000 |
| 9 | Temperature hysteresis, °C (off below parameter − this) | 1–20 for sources 5 and 8 |

Example: HC1 is output 17, so its fan stage 2 temperature (field 1) is 0x0100 + 16 × 16 + 1 = **0x0201**, and its hysteresis 0x0209. Defaults 100 °C and 4 °C.

Outputs 1–4 (ignition, injectors, fan, starter) accept only field 4 (current limit); their switching logic is fixed.

### Inputs: 0x0400 + (input number − 1) × 16 + field (IN1–7 = 1–7, sensors 1–8 = 8–15)

| Field | Setting | Range |
|---|---|---|
| 0 | Type: 0 switch to ground, 1 switch to 12 V, 2 analog | IN3 (start) is fixed to 0; IN4 (TPS) and IN5 (coolant) to 2 |
| 1 | 5 V pull-up on | 0/1 (not IN5) |
| 2 | Switch threshold, mV | 100–14000 |
| 3 | Calibration point 1, mV | |
| 4 | Calibration point 1 value × 100 | |
| 5 | Calibration point 2, mV | at least point 1 + 100 |
| 6 | Calibration point 2 value × 100 | |

## Example: set sensor 1 to switch AUX3 (output 11) above 2.5 V

1. `310: 04 01 00 00 D2 04 00 00` (UNLOCK, PIN 1234)
2. `310: 02 02 72 04 C4 09 00 00` (SET 0x0472 = sensor 1 threshold, 2500 mV)
3. `310: 02 03 A1 01 08 00 00 00` (SET 0x01A1 = output 11 parameter, input 8 = sensor 1)
4. `310: 02 04 A0 01 03 00 00 00` (SET 0x01A0 = output 11 source, 3 = input)
5. `310: 03 05 00 00 00 00 00 00` (SAVE)
