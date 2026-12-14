// microSD logging: one CSV file per power-up, 20 lines per second.
#pragma once
#include "state.h"

void logBegin();
void logUpdate();
// rev F: for the Wi-Fi log download and firmware update (web code only)
const char *logCurrentName();   // file being written now, e.g. "LOG007.CSV" ("" if none)
void logFlush();
void logClose();                // stop logging (before a firmware update)
