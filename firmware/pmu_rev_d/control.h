// Vehicle logic: push-button start/stop, fan, outputs, launch control, flat shift, shift light, kill.
#pragma once
#include "state.h"

void controlBegin();
void controlRequest(int ch, bool on);   // user/CAN/web request for outputs 5-18
void controlRequestLowSide(int i, bool on);   // low-side output i (0-7)
void controlUpdate();                   // call every 5 ms after inputs and speeds are updated
