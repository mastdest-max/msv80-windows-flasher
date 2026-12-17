// M50 PMU rev E firmware: pins and settings.
// Pins match hw/pmu-rev-e/design.py and SPEC.md. Settings marked CALIBRATE
// must be checked on the bench before the board goes in the car.
#pragma once
#include <Arduino.h>

// ------------------------------------------------------------------ ESP32-S3 pins
constexpr int PIN_ADC_IS = 1;       // shared PROFET current sense
constexpr int PIN_VSENSE = 2;       // battery (after reverse diode), 100k/22k divider
constexpr int PIN_SEN[7] = {4, 5, 6, 7, 8, 9, 10};   // inputs IN1..IN7 (22k/4.7k divider)
constexpr int PIN_SPI_SCK = 11, PIN_SPI_MOSI = 12, PIN_SPI_MISO = 13;
constexpr int PIN_CAN2_CS = 14, PIN_CAN2_INT = 15, PIN_SD_CS = 16;
constexpr int PIN_CAN1_TX = 17, PIN_CAN1_RX = 18;
constexpr int PIN_TACH = 21;
constexpr int PIN_WS[4] = {35, 36, 37, 38};          // FL, FR, RL, RR
constexpr int PIN_IGN_SET_N = 39, PIN_IGN_CLR_N = 40;  // OPEN-DRAIN ONLY (see SPEC.md firmware rule 1)
constexpr int PIN_I2C_SDA = 41, PIN_I2C_SCL = 42;
constexpr int PIN_FAN = 47;         // output 3 (PWM capable)
constexpr int PIN_SPEEDO = 48;      // cluster speedometer (open drain via Q5)
constexpr int PIN_START = 44;       // RXD0: output 4 (starter relay). Input until setup() makes it an output
constexpr int PIN_GPS_PPS = 3;      // rev D: GPS time pulse (1 Hz)
constexpr int PIN_LED = 43;         // TXD0: status LED (flickers during the boot log, harmless)

// ------------------------------------------------------------------ I2C expanders
constexpr uint8_t U3_ADDR = 0x20;   // P0.0-7 DEN1-8, P1.0-5 cylinder 1-6 fuel cut, P1.6 shift light
constexpr uint8_t U4_ADDR = 0x21;   // P0.0 PCA9685 OE, P0.5 KILL_ACT, P0.6 IGN_Q, P1.0-7 5 V pull-up enables 1-8
constexpr uint8_t U14_ADDR = 0x22;  // P0.0-3 H-bridge DIR/EN, P0.4 PWR_HOLD, P1.0-7 DEN9-16
// rev G: set true when building for a rev G board (16:1 input mux on IO10, IN8-IN22, pull-up expander U19 at 0x24).
// Rev E and F boards: leave false (IO10 reads IN7 directly).
constexpr bool HAS_INPUT_MUX = false;
constexpr uint8_t U11_ADDR = 0x41;  // rev G: PCA9536, IO0-3 = mux select S0-S3
constexpr uint8_t U19_ADDR = 0x24;  // rev G: P0.0-7 = pull-up enables IN8-15, P1.0-6 = IN16-22
constexpr uint32_t INMOD_TIMEOUT_MS = 300;   // CAN input module: its inputs count as off this long after its last frame
constexpr uint8_t U15_ADDR = 0x23;  // P0.0-7 low-side outputs 1-8, P1.0-6 pull-up enables 9-15 (rev E)
constexpr uint8_t PCA_ADDR = 0x40;  // rev E: PCA9685, LED0-13 = outputs 5-18, LED14/15 = H-bridge PWM
constexpr uint8_t ADS_ADDR[4] = {0x48, 0x49, 0x4A, 0x4B};   // U51 AIN1-4, U52 AIN5-8, U53 HC1/HC2 sense + 5 V + temp 1,
                                                            // U54 (rev E) H-bridge 1/2 sense + battery-side volts + temp 2
constexpr uint8_t IMU_ADDR = 0x6A;  // LSM6DSL
constexpr uint8_t GPS_ADDR = 0x42;  // MAX-M10S (u-blox DDC / I2C)

// ------------------------------------------------------------------ outputs
enum Channel { CH_IGN = 0, CH_INJ, CH_FAN, CH_START, CH_LIGHTS, CH_AUX1, CH_AUX2, CH_DASH,
               CH_RADIO, CH_AMP_REM, CH_AUX3, CH_AUX4, CH_AUX5, CH_AUX6, CH_AUX7, CH_AUX8, CH_HC1, CH_HC2, CH_COUNT };
constexpr const char *CH_NAME[CH_COUNT] = {"IGN", "INJ", "FAN", "START", "LIGHTS", "AUX1", "AUX2", "DASH",
                                           "RADIO", "AMP_REM", "AUX3", "AUX4", "AUX5", "AUX6", "AUX7", "AUX8", "HC1", "HC2"};
// Software current limit per channel (A). The BTS7004 also protects itself in hardware.
// rev E: outputs 3, 5, 6, 7, 11 and 12 are BTS7002-1EPP (21 A); the rest BTS7004-1EPP (15 A)
constexpr float CH_LIMIT_A[CH_COUNT] = {15, 12, 21, 5, 21, 21, 21, 10, 10, 2, 21, 21, 15, 15, 15, 15, 40, 40};
constexpr bool CH_IS_7002[16] = {0, 0, 1, 0, 1, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0};
constexpr float KILIS_7002 = 22700.0f;       // CALIBRATE: BTS7002-1EPP sense ratio from its datasheet, then a known load
constexpr uint16_t PWM_HZ = 200;             // PCA9685 frequency for outputs 5-18 and the H-bridges
constexpr int LS_COUNT = 8;                  // low-side outputs (TBD62083A, up to about 400 mA each)

// High-current outputs (BTS50010-1TAD): IS -> 1k to ground -> 10k -> ADS1115 (U53).
constexpr float R_SENSE_HC = 1000.0f;
constexpr float KILIS_HC = 50000.0f;         // CALIBRATE: placeholder until checked against the datasheet and a known load
constexpr float HC_FAULT_V = 3.0f;           // IS pulled high: the switch has latched off on a fault

// 0-5 V sensor inputs: 10k / 18k divider into the ADS1115, so sensor volts = ADC volts * 28 / 18.
constexpr float AIN_SCALE = 28.0f / 18.0f;

// Motion sensor mounting: which sensor axis points along the car's X (forward), Y (left), Z (up).
// 1 = sensor X, 2 = Y, 3 = Z; negative = reversed. CALIBRATE once the box is mounted (README).
constexpr int IMU_AXIS[3] = {1, 2, 3};

// rev E: H-bridges (BTN8982TA): IS -> 1k -> ADC U54
constexpr float KILIS_HB = 19500.0f;         // CALIBRATE: from the BTN8982TA datasheet, then a known load
constexpr float HB_LIMIT_A = 12.0f;          // software limit; the board's supply vias are sized for about 10 A continuous
// rev E: board temperatures (MCP9700A: 0.5 V at 0 C, 10 mV/C)
constexpr float TEMP_WARN_C = 85.0f, TEMP_CUT_C = 100.0f;   // warn, then switch off outputs 5-18 and the H-bridges
// rev E: battery-side voltage divider 120k / 10k
constexpr float VBIN_SCALE = 130.0f / 10.0f;
// rev E: switchable 4.7k pull-ups to 5 V. Bit n = input n+1 (0-6 = IN1-IN7, 7-14 = sensor 1-8).
// Default: on for the switch inputs wired to ground (clutch, launch arm, start, fan override).
constexpr uint64_t PULLUP_DEFAULT = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 5);   // inputs 16-46 default on (switches to ground)
// rev E: sleep. The logic supply switches off this long after the ignition goes off with nothing happening.
// rev E: outputs switched off above TEMP_CUT_C (lights, dash, fan, fuel/ignition and HC1 stay on)
constexpr int THERMAL_SHED[] = {5, 6, 9, 10, 11, 12, 13, 14, 15, 17};   // AUX1, AUX2, RADIO, AMP REM, AUX3-8, HC2 (0-based)
constexpr uint32_t SLEEP_AFTER_MS = 10UL * 60UL * 1000UL;
constexpr uint16_t GPS_RATE_MS = 100;        // 10 Hz; use 200 if the module refuses 10 Hz with all constellations
constexpr uint32_t AMP_ON_DELAY_MS = 1000;   // amp turns on this long after the radio (no speaker thump)
constexpr uint32_t OVERCURRENT_MS = 100;    // over the limit this long -> channel off
constexpr uint32_t RETRY_MS = 5000;         // then retry after this long
constexpr int MAX_RETRIES = 3;

// Current sense: amps = I_IS * kILIS, I_IS = V_IS / R_SENSE.
constexpr float R_SENSE = 1200.0f;
constexpr float KILIS = 22700.0f;           // CALIBRATE: from the BTS7004-1EPP datasheet, then check with a known load

// ------------------------------------------------------------------ inputs (IN1..IN7)
enum InputType { IN_ACTIVE_HIGH, IN_ACTIVE_LOW, IN_ANALOG };
// Default use of each input. Switch-to-ground inputs use the switchable 5 V pull-ups; IN5 (coolant) has its own
// 2.2k pull-up (R3053, fitted on rev F).
enum InputUse { USE_CLUTCH = 0, USE_LAUNCH_ARM, USE_START_BTN, USE_TPS, USE_COOLANT, USE_FAN_BTN, USE_SPARE, USE_COUNT };
constexpr InputType IN_TYPE[7] = {IN_ACTIVE_LOW, IN_ACTIVE_LOW, IN_ACTIVE_LOW, IN_ANALOG, IN_ANALOG, IN_ACTIVE_LOW, IN_ACTIVE_HIGH};
constexpr float IN_DIVIDER = (22.0f + 4.7f) / 4.7f;  // input pin volts = ADC volts * this
constexpr float IN_THRESHOLD_V = 2.5f;   // rev E: with the 5 V pull-ups an open switch reads about 4.3 V               // digital threshold at the input pin

// Coolant: NTC to ground with the 2.2k pull-up (R3053) fitted. CALIBRATE: beta model from the sensor's table.
constexpr float CLT_PULLUP = 2200.0f, CLT_R25 = 2000.0f, CLT_BETA = 3500.0f;
// Throttle position tap (DME TPS signal, volts at the pin). CALIBRATE: closed and wide-open readings.
constexpr float TPS_CLOSED_V = 0.5f, TPS_WOT_V = 4.5f;

// ------------------------------------------------------------------ engine and chassis
constexpr int TACH_PULSES_PER_REV = 3;       // M50 TD signal: CALIBRATE on a scope
constexpr float WHEEL_TEETH = 48.0f;         // E36 ABS rings
constexpr float TIRE_CIRC_M = 1.99f;         // CALIBRATE: roll the car one wheel turn and measure
constexpr float SPEEDO_HZ_PER_KMH = 1.0f;    // CALIBRATE: see README (bench test with the cluster)

constexpr uint32_t MAX_CRANK_MS = 5000;
constexpr int CRANK_DONE_RPM = 500;
constexpr uint32_t IGN_OFF_HOLD_MS = 1000;   // hold START this long to switch off with the engine running
constexpr float FAN_ON_C = 92, FAN_OFF_C = 88;

// Launch control and flat shift (per-cylinder fuel cut)
constexpr int LAUNCH_RPM_DEFAULT = 4500;
constexpr float LAUNCH_MAX_KMH = 5.0f;       // launch control only below this speed
constexpr uint32_t CAN_BUTTON_TIMEOUT_MS = 300;
constexpr int CUT_HOLD_BAND = 30, CUT_HARD_RPM = 600;   // fuel cut: hold band under the target, overshoot that cuts hard
constexpr int CAN_SEEN_MAX = 16;               // CAN monitor: how many other-device message IDs the dashboard lists   // rev F: a CAN button counts as released this long after its last frame
constexpr int FLAT_SHIFT_MIN_RPM = 4000;
constexpr float FLAT_SHIFT_MIN_KMH = 15.0f;
constexpr float FLAT_SHIFT_MIN_TPS = 80.0f;  // %
constexpr int CUT_STEP_RPM = 150;            // fuel cut: how fast the number of cut cylinders follows the rpm error
constexpr int CUT_MIN_RPM = 1500;            // never cut below this
constexpr uint8_t FIRING_ORDER[6] = {1, 5, 3, 6, 2, 4};
constexpr int SHIFT_LIGHT_RPM = 6300;

// ------------------------------------------------------------------ comms
constexpr uint32_t CAN_BITRATE = 500000;
constexpr const char *WIFI_SSID = "M50-PMU";
constexpr const char *WIFI_PASS = "change-me-123";   // CHANGE before use (8+ characters)
constexpr uint32_t LOG_PERIOD_MS = 50;               // SD log: 20 lines per second
