// M50 PMU dash and configuration screen (ESP32-S3 touchscreen on the PMU's CAN bus).
// Shows live data from the PMU and edits its main settings over the CAN config protocol
// (firmware/pmu_rev_e/CAN_CONFIG.md). Settings can only be changed with the engine stopped and the car still.
#include "board.h"
#include "candata.h"
#include "cfgclient.h"
#include "display.h"
#include "ui.h"

void setup() {
  Serial.begin(115200);
  bool disp = dispBegin();
  bool can = canBegin();
  Serial.printf("M50 dash: display %s (%s), CAN %s\n", disp ? "ok" : "FAILED", dispPortName(), can ? "ok" : "FAILED");
  uiBegin();
}

void loop() {
  canPoll();
  cfgService();
  uiUpdate();
  delay(2);
}
