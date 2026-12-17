// Board I/O: expanders, outputs, ignition latch, inputs, current sense.
#pragma once
#include "state.h"

void ioBegin();
void ioReadInputs();                 // fills S.in, S.inVolts, S.vbat, S.coolantC, S.tpsPct, S.kill, S.ignLatched
void ioSetChannel(int ch, bool on);  // outputs 3-18 (1 and 2 follow the latch)
void ioIgnitionSet();                // pulse the latch on (open drain)
void ioIgnitionClear();              // pulse the latch off (open drain)
void ioSetCutMask(uint8_t mask);     // cylinders to cut (bit 0 = cylinder 1)
void ioSetShiftLight(bool on);
void ioSetLed(bool on);
void ioCurrentSenseStep();           // measures one channel per call, round robin
void ioProtect();                    // software over-current trips and retries
void ioPwmFan(uint8_t duty);
void ioSetLowSide(uint8_t mask);     // rev D: low-side outputs 1-8 (bit 0 = output 1)
void ioSetPullups(uint64_t mask);    // 5 V pull-ups, bit n = config input n+1 (rev G adds IN8-22; module bits go on CAN)
void ioHBridge(int b, bool enable, int8_t speed);   // rev E: bridge 0/1, speed -100..100 %, 0 = brake
void ioPowerHold(bool hold);         // rev E: keep the logic supply on (false = sleep)         // 0-255, only used if the fan is set to PWM
