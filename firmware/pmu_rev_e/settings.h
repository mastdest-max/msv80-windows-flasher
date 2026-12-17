// User configuration: what can be changed from the web app or a CAN screen without re-flashing.
// Stored in flash (settings_store.cpp), defaults come from config.h, every change is validated.
//
// Things the configuration can NOT change (enforced in code, see README "What can't be changed"):
//  - outputs 1 (IGN) and 2 (INJ) always follow the hardware ignition latch;
//  - output 3 (FAN) and 4 (START) keep their built-in logic (fan temperatures are configurable);
//  - the starter keeps its clutch interlock and crank time limit;
//  - kill always wins;
//  - changes are only accepted with the engine stopped (0 rpm) and the car stationary.
#pragma once
#include <stdint.h>
#include "config.h"

constexpr uint16_t CFG_VERSION = 2;    // 2: inputs 16-46 added (rev G IN8-IN22, CAN input module 1-16)
constexpr int CFG_INPUTS = 46;          // IN1-IN7, sensors 1-8, rev G IN8-IN22, CAN input module inputs 1-16
constexpr int IN_X_FIRST = 15, IN_X_COUNT = 15;   // rev G IN8-IN22 (config inputs 16-30)
constexpr int IN_M_FIRST = 30, IN_M_COUNT = 16;   // CAN input module inputs 1-16 (config inputs 31-46)
constexpr int CFG_NAME_LEN = 12;

// What switches an output on (outputs 5-18)
enum OutSource : uint8_t {
  SRC_OFF = 0,        // always off (requests are ignored unless "or request" is set)
  SRC_ON,             // on whenever the board is awake and not killed
  SRC_IGN,            // with the ignition
  SRC_INPUT,          // with an input: param = input number 1-46 (IN1-7, sensors 1-8 as 8-15, IN8-22 as 16-30, module 1-16 as 31-46)
  SRC_REQUEST,        // only by request (phone dashboard, CAN dash command)
  SRC_TEMP,           // coolant at or above param degrees C (3 C hysteresis)
  SRC_RUNNING,        // engine running (above 400 rpm)
  SRC_FOLLOW,         // follows output param (1-18) after delayMs, switches off with it
  SRC_FAN2,           // radiator fan stage 2: coolant at or above param C, off below param - hystC. Output 3 (stage 1)
                      // is switched off first (break-before-make), only one stage is ever on, sensor fault -> stage 1
  SRC_COUNT
};

struct OutputCfg {
  char name[CFG_NAME_LEN];
  uint8_t source;      // OutSource
  int16_t param;       // input number / temperature / output number, depending on source
  uint8_t orRequest;   // 1: a manual request also switches it on
  uint8_t invert;      // 1: on when the source is false (SRC_INPUT, SRC_TEMP, SRC_RUNNING only)
  uint16_t limitDa;    // current limit, 0.1 A (never above the hardware rating)
  uint8_t pwm;         // 0 or 100 = plain on/off, 1-99 = PWM duty when on
  uint16_t softMs;     // soft-start ramp, 0 = off
  uint8_t flashDhz;    // 0 = steady, else flash at this many 0.1 Hz (e.g. 15 = 1.5 Hz)
  uint16_t delayMs;    // SRC_FOLLOW: delay after the followed output turns on
  uint8_t hystC;       // SRC_TEMP / SRC_FAN2: switches off this many C below the on temperature
};

enum InType : uint8_t { INT_SW_GND = 0, INT_SW_12V, INT_ANALOG, INT_COUNT };

struct InputCfg {
  char name[CFG_NAME_LEN];
  uint8_t type;        // InType
  uint8_t pullup;      // 1: 4.7k pull-up to 5 V on
  int16_t thresholdMv; // switch threshold at the pin (IN1-7) or the sensor (sensors 1-8), mV
  int16_t v1Mv, v2Mv;  // two-point calibration: v1 -> u1, v2 -> u2 (analog), mV
  int32_t u1c, u2c;    // units x 100
  char unit[6];
};

struct GlobalCfg {
  int16_t launchRpm, shiftRpm;
  int8_t fanOnC, fanOffC;
  uint16_t sleepMin;
  int8_t tempWarnC, tempCutC;
  int8_t imuAxis[3];   // car X, Y, Z = sensor axis 1..3, negative = reversed
  uint16_t tireMm;     // tyre circumference, mm
  uint8_t tachPpr;     // tach pulses per crank revolution
  uint16_t pin;        // 0000-9999, needed to change anything
};

struct PmuConfig {
  uint16_t version;
  uint16_t revision;   // counts every applied change
  OutputCfg out[CH_COUNT];
  InputCfg in[CFG_INPUTS];
  GlobalCfg g;
  uint32_t crc;        // over everything above
};

extern PmuConfig CFG;

// ---- core (no hardware; also used by the host simulation)
void configDefaults(PmuConfig &c);
uint32_t configCrc(const PmuConfig &c);
// Checks every field. Returns nullptr if valid, else a short reason. Also clamps current limits to hardware.
const char *configValidate(PmuConfig &c);
bool configChangeAllowed();               // engine stopped and car stationary
float outputLimitA(int ch);               // configured limit, never above CH_LIMIT_A

// Parameter table, shared by the web app and the CAN protocol (CAN_CONFIG.md).
// Global ids 0x0001-0x000F, output ch (0-17) field f: 0x0100 + ch*16 + f, input i (0-45) field f: 0x0400 + i*16 + f.
enum CfgStatus : uint8_t { CS_OK = 0, CS_UNKNOWN, CS_RANGE, CS_LOCKED, CS_PIN, CS_FLASH };
CfgStatus configGet(const PmuConfig &c, uint16_t id, int32_t &value);
// Sets one value in c (a working copy) and validates the whole config; c is unchanged on failure.
CfgStatus configSet(PmuConfig &c, uint16_t id, int32_t value);

// Applies a validated config to CFG (engine-stopped check included). Does not save.
CfgStatus configApply(const PmuConfig &c);

// ---- storage (settings_store.cpp, ESP32 only)
void configBegin();          // load from flash (falls back to the previous good copy, then defaults)
CfgStatus configSave();      // write CFG to flash (keeps the previous copy)
CfgStatus configFactoryReset();
extern bool configDirty;     // applied but not yet saved
