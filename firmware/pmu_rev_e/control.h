// Vehicle logic: push-button start/stop, fan, outputs, launch control, flat shift, shift light, kill.
#pragma once
#include "state.h"

void controlBegin();
void controlRequest(int ch, bool on);   // user/CAN/web request for outputs 5-18
void controlCanButtons(uint8_t bits);   // rev F: CAN Driver_Buttons (0x305) byte 0: bit 0 = launch arm
bool controlWanted(int ch);             // the current manual request of an output
bool controlAcceptsRequest(int ch);     // true if a manual request can switch it (source "Request only" or "or request")
void controlRequestLowSide(int i, bool on);   // low-side output i (0-7)
void controlHBridge(int b, bool enable, int8_t speed);   // rev E: bridge 0/1, -100..100 %
void controlSetPwm(int ch, uint8_t pct);                  // rev E: 0 or 100 = plain on/off, 1-99 = duty when on
void controlActivity();                                    // rev E: resets the sleep timer
void controlConfigChanged();                               // call after a new config is applied (pull-ups etc.)
bool controlInputActive(int i);                            // config input 0-14 (IN1-7, sensors 1-8)
void controlUpdate();                   // call every 5 ms after inputs and speeds are updated
