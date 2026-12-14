// Rev D sensors on the shared I2C bus: three ADS1115 ADCs (0-5 V inputs, HC current sense, 5 V supply),
// the LSM6DSL motion sensor and the u-blox MAX-M10S GPS.
#pragma once
#include "state.h"

void sensorsBegin();
void adcStep();      // call every 5 ms: one conversion per ADC per call, all 12 channels every 20 ms
void imuUpdate();    // call every 10 ms
void gpsService();   // call every 10 ms: reads whatever the GPS has queued, parses UBX-NAV-PVT
