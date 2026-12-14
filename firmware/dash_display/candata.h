// Live data decoded from the PMU's CAN messages (layouts as in firmware/pmu_rev_e/can.cpp and out/m50-can.dbc).
#pragma once
#include <Arduino.h>

constexpr int OUT_COUNT = 18;

struct DashData {
  int rpm = 0;
  float coolantC = NAN, vbat = 0, vbatIn = 0, kmh = 0, gpsKmh = 0, slipPct = 0, tpsPct = 0;
  float accX = 0, accY = 0, yaw = 0;
  float tempBoard[2] = {NAN, NAN};
  float amps[OUT_COUNT] = {};
  bool on[OUT_COUNT] = {}, fault[OUT_COUNT] = {};
  bool ign = false, launch = false, flat = false, kill = false, thermalWarn = false, thermalCut = false;
  uint8_t gpsSats = 0, gpsFix = 0;
  // configuration status (0x312)
  uint16_t cfgRevision = 0;
  bool cfgDirty = false, cfgAllowed = false, cfgUnlocked = false;
  uint32_t lastStatusMs = 0, lastChassisMs = 0, lastCfgMs = 0;
};

extern DashData D;

bool canBegin();
// Reads every waiting frame; config responses (0x311) are handed to the config client.
void canPoll();
bool canSend(uint32_t id, const uint8_t *data, uint8_t len);
