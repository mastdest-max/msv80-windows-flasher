// Client for the PMU's CAN configuration protocol (firmware/pmu_rev_e/CAN_CONFIG.md).
#pragma once
#include <Arduino.h>

enum CfgResult : int8_t { CR_PENDING = -1, CR_OK = 0, CR_UNKNOWN = 1, CR_RANGE = 2, CR_LOCKED = 3, CR_PIN = 4, CR_FLASH = 5,
                          CR_TIMEOUT = 9 };

// Start a request; returns false if one is still waiting. Poll cfgResult() until it is not CR_PENDING.
bool cfgUnlock(uint16_t pin);
bool cfgGet(uint16_t id);
bool cfgSet(uint16_t id, int32_t value);
bool cfgSave();
CfgResult cfgResult(int32_t *value = nullptr);
void cfgService();                               // retries and timeouts; call every loop
void cfgOnResponse(const uint8_t *d, uint8_t len);

// Parameter IDs (same as the PMU)
inline uint16_t cfgOutId(int output1, int field) { return 0x0100 + (output1 - 1) * 16 + field; }
inline uint16_t cfgInId(int input1, int field) { return 0x0400 + (input1 - 1) * 16 + field; }
