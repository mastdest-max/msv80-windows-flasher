// M50 CAN input module rev A (hw/input-module-rev-a): 16 universal inputs reported to the PMU over CAN.
//
// The module only measures: every input's volts go to the PMU 50 times a second, and the PMU decides what each input
// means (switch to ground, switch to 12 V or analog) from its own settings, the same way as for its built-in inputs.
// The PMU sends back which 5 V pull-ups to switch on (InMod_Config). Message layout: data/network.py / m50-can.dbc.
//
// Board: ESP32-S3-WROOM-1U-N8. Arduino-ESP32 3.x, board "ESP32S3 Dev Module", USB CDC on boot enabled.
// Wi-Fi is never started: inputs 11-16 are on ADC2, which the ESP32 can't read while Wi-Fi is on.
#include <Arduino.h>
#include <Wire.h>
#include <driver/twai.h>
#include <esp_task_wdt.h>

constexpr uint8_t FW_VERSION = 1;
constexpr int PIN_IN[16] = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16};   // ADC1 IO1-10, ADC2 IO11-16
constexpr int PIN_CAN_TX = 17, PIN_CAN_RX = 18, PIN_SDA = 41, PIN_SCL = 42, PIN_LED = 21, PIN_ID0 = 47, PIN_ID1 = 48;
constexpr uint8_t EXP_ADDR = 0x20;                   // PCA9555: P0 = pull-ups 1-8, P1 = pull-ups 9-16 (output low = on)
constexpr float IN_DIVIDER = (22.0f + 4.7f) / 4.7f;  // same input divider as the PMU
constexpr uint16_t PULLUP_DEFAULT = 0xFFFF;          // until the PMU says otherwise: all on (switches to ground)
constexpr uint32_t CFG_STALE_MS = 2000;

static uint8_t moduleId = 0;                         // 0-3 from the ID jumpers: CAN IDs 0x380+n, 0x384+4n..
static uint16_t pullups = 0;
static uint32_t cfgMs = 0;
static float volts[16];
static bool canOk = false;

static bool expWrite(uint8_t reg, uint8_t v) {
  Wire.beginTransmission(EXP_ADDR);
  Wire.write(reg);
  Wire.write(v);
  return Wire.endTransmission() == 0;
}

static void setPullups(uint16_t mask) {
  // a pin set as an output (low) turns its pull-up on; as an input (the board's 100k pulls the gate up) it is off
  if (expWrite(6, (uint8_t)~(mask & 0xFF)) && expWrite(7, (uint8_t)~(mask >> 8))) pullups = mask;
}

static void canBegin() {
  twai_general_config_t g = TWAI_GENERAL_CONFIG_DEFAULT((gpio_num_t)PIN_CAN_TX, (gpio_num_t)PIN_CAN_RX, TWAI_MODE_NORMAL);
  g.tx_queue_len = 16;
  g.rx_queue_len = 16;
  twai_timing_config_t t = TWAI_TIMING_CONFIG_500KBITS();
  twai_filter_config_t f = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  canOk = twai_driver_install(&g, &t, &f) == ESP_OK && twai_start() == ESP_OK;
}

static void send(uint32_t id, const uint8_t *d, uint8_t len) {
  if (!canOk) return;
  twai_message_t m = {};
  m.identifier = id;
  m.data_length_code = len;
  memcpy(m.data, d, len);
  twai_transmit(&m, 0);                              // never block
}

static void canService() {
  if (!canOk) return;
  twai_message_t m;
  while (twai_receive(&m, 0) == ESP_OK) {
    if (m.identifier == 0x398u + moduleId && m.data_length_code >= 2) {   // InMod_Config from the PMU
      uint16_t want = m.data[0] | m.data[1] << 8;
      if (want != pullups) setPullups(want);
      cfgMs = millis() | 1;
    }
  }
  static uint32_t lastCheck = 0;
  if (millis() - lastCheck > 100) {
    lastCheck = millis();
    twai_status_info_t s;
    if (twai_get_status_info(&s) == ESP_OK) {
      if (s.state == TWAI_STATE_BUS_OFF) twai_initiate_recovery();
      else if (s.state == TWAI_STATE_STOPPED) twai_start();
    }
  }
}

void setup() {
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_ID0, INPUT_PULLUP);
  pinMode(PIN_ID1, INPUT_PULLUP);
  delay(5);
  moduleId = (digitalRead(PIN_ID0) ? 0 : 1) | (digitalRead(PIN_ID1) ? 0 : 2);   // bridged jumper = 1
  analogReadResolution(12);
  for (int i = 0; i < 16; i++) analogSetPinAttenuation(PIN_IN[i], ADC_11db);
  Wire.begin(PIN_SDA, PIN_SCL, 400000);
  expWrite(2, 0x00);                                 // output registers low first (rule: write outputs before config)
  expWrite(3, 0x00);
  setPullups(PULLUP_DEFAULT);
  canBegin();
  esp_task_wdt_config_t wdt = {.timeout_ms = 2000, .idle_core_mask = 0, .trigger_panic = true};
  esp_task_wdt_reconfigure(&wdt);
  esp_task_wdt_add(NULL);
}

void loop() {
  static uint32_t tRead = 0, tVolts = 0, tStatus = 0;
  static uint8_t counter = 0;
  uint32_t now = millis();
  if (now - tRead >= 5) {                            // read all 16 inputs every 5 ms, light filtering (about 10 ms)
    tRead = now;
    for (int i = 0; i < 16; i++) {
      float v = analogReadMilliVolts(PIN_IN[i]) / 1000.0f * IN_DIVIDER;
      volts[i] += (v - volts[i]) * 0.5f;
    }
  }
  if (now - tVolts >= 20) {                          // InMod_Volts1-4: 4 inputs each, mV, 50 Hz
    tVolts = now;
    for (int n = 0; n < 4; n++) {
      uint8_t d[8];
      for (int i = 0; i < 4; i++) {
        uint16_t mv = (uint16_t)constrain(lroundf(volts[4 * n + i] * 1000.0f), 0L, 65535L);
        d[2 * i] = mv & 0xFF;
        d[2 * i + 1] = mv >> 8;
      }
      send(0x384u + 4u * moduleId + n, d, 8);
    }
  }
  if (now - tStatus >= 100) {                        // InMod_Status, 10 Hz
    tStatus = now;
    bool cfgFresh = cfgMs && now - cfgMs < CFG_STALE_MS;
    uint8_t d[8] = {counter++, (uint8_t)(pullups & 0xFF), (uint8_t)(pullups >> 8), (uint8_t)cfgFresh, FW_VERSION, 0, 0, 0};
    send(0x380u + moduleId, d, 8);
    // LED: slow blink = talking to the PMU, fast blink = no settings from the PMU (check CAN wiring)
    digitalWrite(PIN_LED, (now / (cfgFresh ? 500 : 100)) & 1);
  }
  canService();
  esp_task_wdt_reset();
}
