// M50 PMU rev D firmware: pins and settings.
// Pins match hw/pmu-rev-d/design.py and SPEC.md. Settings marked CALIBRATE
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
constexpr uint8_t U4_ADDR = 0x21;   // P0.0-3 outputs 5-8, P0.5 KILL_ACT, P0.6 IGN_Q
constexpr uint8_t U14_ADDR = 0x22;  // P0.0-7 outputs 9-16, P1.0-7 DEN9-16
constexpr uint8_t U15_ADDR = 0x23;  // rev D: P0.0-7 low-side outputs 1-8, P1.0-1 high-current outputs 17-18
constexpr uint8_t ADS_ADDR[3] = {0x48, 0x49, 0x4A};   // U51 AIN1-4, U52 AIN5-8, U53 HC1 sense, HC2 sense, 5 V supply
constexpr uint8_t IMU_ADDR = 0x6A;  // LSM6DSL
constexpr uint8_t GPS_ADDR = 0x42;  // MAX-M10S (u-blox DDC / I2C)

// ------------------------------------------------------------------ outputs
enum Channel { CH_IGN = 0, CH_INJ, CH_FAN, CH_START, CH_LIGHTS, CH_AUX1, CH_AUX2, CH_DASH,
               CH_RADIO, CH_AMP_REM, CH_AUX3, CH_AUX4, CH_AUX5, CH_AUX6, CH_AUX7, CH_AUX8, CH_HC1, CH_HC2, CH_COUNT };
constexpr const char *CH_NAME[CH_COUNT] = {"IGN", "INJ", "FAN", "START", "LIGHTS", "AUX1", "AUX2", "DASH",
                                           "RADIO", "AMP_REM", "AUX3", "AUX4", "AUX5", "AUX6", "AUX7", "AUX8", "HC1", "HC2"};
// Software current limit per channel (A). The BTS7004 also protects itself in hardware.
constexpr float CH_LIMIT_A[CH_COUNT] = {15, 12, 15, 5, 15, 15, 15, 10, 10, 2, 15, 15, 15, 15, 15, 15, 40, 40};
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
// Default use of each input. Fit R30x3 (2.2k pull-up) on the board for ACTIVE_LOW switches.
enum InputUse { USE_CLUTCH = 0, USE_LAUNCH_ARM, USE_START_BTN, USE_TPS, USE_COOLANT, USE_FAN_BTN, USE_SPARE, USE_COUNT };
constexpr InputType IN_TYPE[7] = {IN_ACTIVE_LOW, IN_ACTIVE_LOW, IN_ACTIVE_LOW, IN_ANALOG, IN_ANALOG, IN_ACTIVE_LOW, IN_ACTIVE_HIGH};
constexpr float IN_DIVIDER = (22.0f + 4.7f) / 4.7f;  // input pin volts = ADC volts * this
constexpr float IN_THRESHOLD_V = 5.0f;               // digital threshold at the input pin

// Coolant: NTC to ground with the 2.2k pull-up (R3043) fitted. CALIBRATE: beta model from the sensor's table.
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
constexpr int FLAT_SHIFT_MIN_RPM = 4000;
constexpr float FLAT_SHIFT_MIN_KMH = 15.0f;
constexpr float FLAT_SHIFT_MIN_TPS = 80.0f;  // %
constexpr int CUT_STEP_RPM = 150;            // one more cylinder cut per this many rpm over target
constexpr int CUT_MIN_RPM = 1500;            // never cut below this
constexpr uint8_t FIRING_ORDER[6] = {1, 5, 3, 6, 2, 4};
constexpr int SHIFT_LIGHT_RPM = 6300;

// ------------------------------------------------------------------ comms
constexpr uint32_t CAN_BITRATE = 500000;
constexpr const char *WIFI_SSID = "M50-PMU";
constexpr const char *WIFI_PASS = "change-me-123";   // CHANGE before use (8+ characters)
constexpr uint32_t LOG_PERIOD_MS = 50;               // SD log: 20 lines per second
