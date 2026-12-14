// Tach and wheel speed (interrupt timing), speedometer output.
#pragma once
#include "state.h"

void speedBegin();
void speedUpdate();          // call every 10 ms: fills S.rpm, S.wheelKmh, S.vehicleKmh, S.slipPct
void speedoOutput(float kmh);
uint32_t tachLastEdgeUs();   // for "engine stopped" detection
