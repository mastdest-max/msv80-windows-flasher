// M50 PMU rev E firmware (ESP32-S3-WROOM-1U-N8, Arduino-ESP32 core 3.x): 18 outputs with PWM, 8 low-side outputs,
// 2 H-bridges, 15 inputs with switchable pull-ups, 8 extra 0-5 V inputs, motion sensor, GPS, sleep mode
//
// Board settings in the Arduino IDE: "ESP32S3 Dev Module", USB CDC On Boot: Enabled
// (Serial goes over USB; UART0's TX pin drives the status LED and RX drives the starter).
//
// STARTING POINT, NOT TESTED ON HARDWARE. Bench test with a 12 V supply and test lamps,
// then calibrate everything marked CALIBRATE in config.h before connecting the car.
#include "state.h"
#include "io.h"
#include "speed.h"
#include "can.h"
#include "control.h"
#include "logger.h"
#include "web.h"
#include "sensors.h"
#include "settings.h"
#include <esp_task_wdt.h>

State S;

void setup() {
  ioBegin();                 // first: puts every output in a known OFF state
  configBegin();             // user configuration from flash (defaults on first boot)
  controlConfigChanged();    // pull-ups and launch rpm from the configuration
  Serial.begin(115200);
  sensorsBegin();
  speedBegin();
  canBegin();
  logBegin();
  controlBegin();
  webBegin();
  esp_task_wdt_config_t wdt = {.timeout_ms = 2000, .idle_core_mask = 0, .trigger_panic = true};
  esp_task_wdt_reconfigure(&wdt);
  esp_task_wdt_add(NULL);
}

void loop() {
  static uint32_t t5 = 0, t10 = 0, tSense = 0, tPrint = 0;   // each output current measured every 160 ms
  uint32_t now = millis(), start = micros();
  if (now - t5 >= 5) {
    t5 = now;
    ioReadInputs();
    adcStep();
    controlUpdate();
  }
  if (now - t10 >= 10) {
    t10 = now;
    speedUpdate();
    imuUpdate();
    gpsService();
  }
  if (now - tSense >= 10) {   // each output's current is measured every 80 ms
    tSense = now;
    ioCurrentSenseStep();
    ioProtect();
  }
  canService();
  logUpdate();
  webService();
  ioSetLed((now / (S.ignLatched ? 250 : 1000)) % 2);    // slow blink: idle, fast: ignition on
  if (now - tPrint >= 1000) {
    tPrint = now;
    Serial.printf("rpm %d  %.1f km/h  clt %.1f  vbat %.1f  ign %d  kill %d  cut %02X  can %d/%d  sd %d  imu %d  gps %d/%d sats\n",
                  S.rpm, S.vehicleKmh, S.coolantC, S.vbat, S.ignLatched, S.kill, S.cutMask, S.can1Ok, S.can2Ok, S.sdOk,
                  S.imuOk, S.gps.fix, S.gps.sats);
  }
  S.loopUs = micros() - start;
  esp_task_wdt_reset();
}
