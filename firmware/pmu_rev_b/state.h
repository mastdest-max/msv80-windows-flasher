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
  // status
  bool sdOk = false, can1Ok = false, can2Ok = false;
  uint32_t loopUs = 0;
};

extern State S;
