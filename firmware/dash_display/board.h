// Board settings for the dash/config screen.
// Target: Sunton ESP32-8048S043C (ESP32-S3, 4.3" 800x480 RGB panel, GT911 capacitive touch), sold widely as
// "ESP32-S3 4.3 inch display / CYD 4.3". CAN uses the ESP32's TWAI controller and an SN65HVD230 module.
// CHECK the two CAN pins against your board's expansion header before wiring: they must be free GPIOs.
#pragma once
#include <Arduino.h>

constexpr int PIN_CAN_TX = 17;          // to the SN65HVD230 module's D/TX pin
constexpr int PIN_CAN_RX = 18;          // to the SN65HVD230 module's R/RX pin
constexpr uint32_t CAN_BITRATE = 500000;

constexpr int SCREEN_W = 800, SCREEN_H = 480;
constexpr uint32_t DATA_TIMEOUT_MS = 1000;   // a value older than this shows as "--"
