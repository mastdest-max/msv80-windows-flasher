// Shared state: written by the modules, read by CAN, logging and the web dashboard.
#pragma once
#include "config.h"

struct Channel_ {
  bool on = false;          // commanded on
  bool fault = false;       // tripped by software over-current
  float amps = 0;
  uint32_t overSince = 0, faultAt = 0;
  int retries = 0;
};

struct State {
  // inputs
  bool in[7] = {};          // digital view of IN1..IN7
  float inVolts[7] = {};    // volts at the input pins
  float vbat = 0, coolantC = NAN, tpsPct = 0;
  bool clutch = false, launchArm = false, startBtn = false, fanBtn = false;
  bool launchArmCan = false;            // rev F: launch armed by a CAN button (Driver_Buttons 0x305), still fresh
  bool kill = false, ignLatched = false;
  // engine and chassis
  int rpm = 0;
  float wheelKmh[4] = {}, vehicleKmh = 0, slipPct = 0;
  // outputs
  Channel_ ch[CH_COUNT];
  bool fanOverride = false, crankLockout = false, cranking = false;
  // fuel cut
  bool launchActive = false, flatShiftActive = false;
  int launchRpm = LAUNCH_RPM_DEFAULT, cutTarget = 0, cutCount = 0;
  uint8_t cutMask = 0;      // bit n = cylinder n+1 cut
  bool shiftLight = false;
  // rev D sensors
  float ain[8] = {};        // 0-5 V sensor inputs, volts at the sensor
  float ainUnits[8] = {};   // the same, scaled by the configured two-point calibration
  float inUnits[7] = {};    // IN1-7 scaled (analog inputs)
  float sensor5v = 0;       // sensor supply as measured
  bool adcOk[4] = {};
  float acc[3] = {};        // g, car axes: X forward, Y left, Z up
  float gyro[3] = {};       // deg/s about the same axes (gyro[2] = yaw rate)
  float imuTempC = NAN;
  bool imuOk = false;
  struct {
    bool ok = false;        // receiving NAV-PVT
    uint8_t fix = 0, sats = 0;
    double lat = 0, lon = 0;
    float kmh = 0, headingDeg = 0, altM = 0, hAccM = 0;
    uint16_t year = 0;
    uint8_t mon = 0, day = 0, hour = 0, min = 0, sec = 0;
    uint32_t lastMs = 0;
  } gps;
  uint8_t lsMask = 0;       // low-side outputs on (bit 0 = output 1)
  // rev E
  float tempC[2] = {NAN, NAN};     // board temperature: switch column, battery FETs
  float vbatIn = 0;                // battery side of the reverse-polarity FETs
  float hbAmps[2] = {};
  int8_t hbSpeed[2] = {};          // -100..100 %, 0 = brake
  bool hbEnabled[2] = {}, hbFault[2] = {};
  uint8_t pwmPct[CH_COUNT] = {};   // 0 = plain on/off, 1-99 = PWM duty when on
  uint64_t pullups = PULLUP_DEFAULT;   // bit i = config input i+1
  // rev G: IN8-IN22 (through the input mux) and the CAN input module's 16 inputs
  bool inX[15] = {};
  float inXVolts[15] = {}, inXUnits[15] = {};
  bool mod[16] = {};
  float modVolts[16] = {}, modUnits[16] = {};
  bool modOnline = false;
  uint32_t modLastMs = 0;
  float modSupplyV = 0;
  bool thermalWarn = false, thermalCut = false;
  uint32_t lastActivityMs = 0;
  bool sleeping = false;
  // status
  bool sdOk = false, can1Ok = false, can2Ok = false;
  // CAN monitor (dashboard): per-bus health, and the message IDs other devices have sent
  enum { CAN_OFF = 0, CAN_OK, CAN_WARN, CAN_NOACK, CAN_BUSOFF };
  struct { uint8_t state = 0, tec = 0, rec = 0; uint32_t rx = 0, tx = 0, txFail = 0; } canBus[2];
  struct { uint16_t id = 0; uint8_t bus = 0; uint32_t count = 0, lastMs = 0; } canSeen[CAN_SEEN_MAX];
  uint8_t canSeenN = 0;
  uint32_t loopUs = 0;
};

extern State S;
