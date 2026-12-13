// M50 smart power box: CAN node 1 (POWERBOX)
// Board: ESP32-S3-DevKitC-1, Arduino-ESP32 core 3.x
//
// Runs ignition (through a latching relay), push-button start, fan and aux
// relays; reads tach, coolant, clutch, ignition and battery voltage; drives the
// E36 cluster speedometer from the Teensy's wheel speeds; talks CAN at 500 kbit/s.
// Pins and wiring match data/network.py (see wiring.csv).
//
// STARTING POINT, NOT TESTED IN A CAR. Bench test with a 12 V supply and test
// lamps first. The hardware interlocks (clutch switch in the starter relay coil
// feed, backup fan temp switch, kill switch in the ignition hold chain) must be
// wired regardless of this code.
//
// Serial monitor (115200): type f<hz> to output a fixed speedometer frequency
// for calibration (e.g. f100), f0 to go back to normal.

#include <esp_task_wdt.h>
#include <driver/twai.h>
#include <math.h>

// ---------------------------------------------------------------- pins
const int BTN_IGN = 4, BTN_START = 5, BTN_FAN = 6, BTN_AUX = 16;  // to GND, internal pull-ups
const int CLUTCH_IN = 7;   // PC817: LOW = pedal down
const int TACH_IN = 9;     // PC817 from DME TD output: falling edge per pulse
const int IGN_SENSE = 15;  // PC817 from ignition bus: LOW = ignition on
const int CLT_IN = 2;      // AEM 30-2012 to GND, 2.2 k pull-up to 3.3 V (ADC1)
const int VBAT_IN = 1;     // 100 k / 22 k divider from F11 (ADC1)
const int IGN_SET = 10, IGN_RESET = 11;  // ULN2803 OUT1/OUT2 -> latching relay coils
const int START_OUT = 12, FAN_OUT = 13, AUX_OUT = 14;  // ULN2803 OUT3-5 -> relay coils
const int SPEED_OUT = 21;  // 2N2222 -> cluster speed input
const int CAN_TX = 17, CAN_RX = 18;  // SN65HVD230

// ---------------------------------------------------------------- tuning
const uint32_t MAX_CRANK_MS = 5000;
const int CRANK_DONE_RPM = 500;
const int PULSES_PER_REV = 3;          // M50 TD signal: verify on a scope
const float FAN_ON_C = 92, FAN_OFF_C = 88;
// Coolant sensor: beta model. Set R25 and BETA from AEM's resistance table, then
// check against a thermometer in a pot of hot water before trusting the fan to it.
const float R_PULLUP = 2200, R25 = 2000, BETA = 3500;
const float VBAT_SCALE = (100.0f + 22.0f) / 22.0f;
// Speedometer: Hz the cluster needs per km/h. CALIBRATE: send f100 over serial,
// read the speedometer, then set this to 100 / (shown km/h).
float CLUSTER_HZ_PER_KMH = 1.0f;
const uint8_t SPD_RES = 14;            // LEDC resolution; allows roughly 5 Hz to 4.8 kHz

// ---------------------------------------------------------------- state
struct Button {
  int pin; bool state = false, last = false, justPressed = false;
  uint32_t changedAt = 0, pressedAt = 0;
  Button(int p) : pin(p) {}
  void update() {
    justPressed = false;
    bool raw = digitalRead(pin) == LOW;
    if (raw != last) { last = raw; changedAt = millis(); }
    if (millis() - changedAt > 30 && raw != state) {
      state = raw;
      if (state) { pressedAt = millis(); justPressed = true; }
    }
  }
  uint32_t heldMs() const { return state ? millis() - pressedAt : 0; }
};

Button btnIgn(BTN_IGN), btnStart(BTN_START), btnFan(BTN_FAN), btnAux(BTN_AUX);
volatile uint32_t tachPulses = 0;
portMUX_TYPE tachMux = portMUX_INITIALIZER_UNLOCKED;
int rpm = 0;
bool fanOverride = false, auxOn = false, ignHandled = false, crankLockout = false;
bool startOut = false, fanOut = false, canOk = false;
uint32_t crankStart = 0;
float coolant = NAN, vbat = 0, vehicleKmh = 0, testHz = 0;
uint32_t lastSpeedMs = 0;
uint8_t counter = 0;

void IRAM_ATTR onTach() {
  portENTER_CRITICAL_ISR(&tachMux);
  tachPulses = tachPulses + 1;
  portEXIT_CRITICAL_ISR(&tachMux);
}

bool ignOn()    { return digitalRead(IGN_SENSE) == LOW; }
bool clutchIn() { return digitalRead(CLUTCH_IN) == LOW; }
void pulse(int pin) { digitalWrite(pin, HIGH); delay(50); digitalWrite(pin, LOW); }

// ---------------------------------------------------------------- inputs
void updateRpm() {
  static uint32_t lastCalc = 0;
  uint32_t now = millis();
  if (now - lastCalc < 250) return;
  portENTER_CRITICAL(&tachMux);
  uint32_t p = tachPulses;
  tachPulses = 0;
  portEXIT_CRITICAL(&tachMux);
  rpm = p * 60000UL / (PULSES_PER_REV * (now - lastCalc));
  lastCalc = now;
}

void updateAnalog() {
  int raw = analogRead(CLT_IN);
  if (raw < 50 || raw > 4000) coolant = NAN;   // open or shorted sensor
  else {
    float r = R_PULLUP * raw / (4095.0f - raw);
    coolant = 1.0f / (1.0f / 298.15f + logf(r / R25) / BETA) - 273.15f;
  }
  vbat = analogReadMilliVolts(VBAT_IN) * VBAT_SCALE / 1000.0f;
}

// ---------------------------------------------------------------- outputs
void handleIgn() {
  if (btnIgn.justPressed) ignHandled = false;
  if (!btnIgn.state || ignHandled) return;
  if (!ignOn()) { pulse(IGN_SET); ignHandled = true; }
  else if (rpm == 0 || btnIgn.heldMs() > 1000) {   // engine running: hold 1 s to switch off
    pulse(IGN_RESET); ignHandled = true;
  }
}

void handleStarter() {
  if (!btnStart.state) { crankLockout = false; crankStart = 0; }
  if (btnStart.state && rpm >= CRANK_DONE_RPM) crankLockout = true;   // engine caught
  bool crank = btnStart.state && ignOn() && clutchIn() && !crankLockout;
  if (crank && crankStart == 0) crankStart = millis();
  if (crank && millis() - crankStart > MAX_CRANK_MS) { crankLockout = true; crank = false; }
  startOut = crank;
  digitalWrite(START_OUT, crank);
}

void handleFanAux() {
  static bool hot = false;
  if (btnFan.justPressed) fanOverride = !fanOverride;
  if (btnAux.justPressed) auxOn = !auxOn;
  if (isnan(coolant)) hot = true;                  // sensor fault: fail safe
  else if (coolant >= FAN_ON_C) hot = true;
  else if (coolant < FAN_OFF_C) hot = false;
  fanOut = ignOn() && (hot || fanOverride);
  digitalWrite(FAN_OUT, fanOut);
  if (!ignOn()) auxOn = false;
  digitalWrite(AUX_OUT, auxOn);
}

void speedSet(float hz) {
  static float lastHz = -1;
  if (fabsf(hz - lastHz) < 0.5f) return;
  lastHz = hz;
  if (hz < 5.0f) { ledcWrite(SPEED_OUT, 0); return; }   // below the lowest LEDC frequency
  if (hz > 4800.0f) hz = 4800.0f;
  ledcChangeFrequency(SPEED_OUT, (uint32_t)hz, SPD_RES);
  ledcWrite(SPEED_OUT, 1 << (SPD_RES - 1));              // 50 % duty
}

void handleSpeedo() {
  if (millis() - lastSpeedMs > 200) vehicleKmh = 0;     // Teensy silent: show 0
  speedSet(testHz > 0 ? testHz : vehicleKmh * CLUSTER_HZ_PER_KMH);
}

// ---------------------------------------------------------------- CAN
void canBegin() {
  twai_general_config_t g = TWAI_GENERAL_CONFIG_DEFAULT((gpio_num_t)CAN_TX, (gpio_num_t)CAN_RX, TWAI_MODE_NORMAL);
  g.tx_queue_len = 10;
  g.rx_queue_len = 32;
  twai_timing_config_t t = TWAI_TIMING_CONFIG_500KBITS();
  twai_filter_config_t f = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  canOk = twai_driver_install(&g, &t, &f) == ESP_OK && twai_start() == ESP_OK;
}

void canSend(uint32_t id, const uint8_t *d, uint8_t n) {
  if (!canOk) return;
  twai_message_t m = {};
  m.identifier = id;
  m.data_length_code = n;
  memcpy(m.data, d, n);
  twai_transmit(&m, 0);   // never block the control loop
}

void canService() {
  if (!canOk) return;
  twai_message_t m;
  while (twai_receive(&m, 0) == ESP_OK) {
    if (m.identifier == 0x201 && m.data_length_code >= 2) {   // Chassis_Vehicle
      vehicleKmh = (m.data[0] | (m.data[1] << 8)) * 0.01f;
      lastSpeedMs = millis();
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

void canTransmit() {
  static uint32_t last100 = 0, last101 = 0;
  uint32_t now = millis();
  if (now - last100 >= 50) {   // PowerBox_Status
    last100 = now;
    uint8_t d[8] = {};
    d[0] = ignOn() | startOut << 1 | fanOut << 2 | auxOn << 3 | clutchIn() << 4 |
           fanOverride << 5 | crankLockout << 6 | isnan(coolant) << 7;
    uint16_t r = constrain(rpm, 0, 10000);
    d[1] = r & 0xFF; d[2] = r >> 8;
    d[3] = isnan(coolant) ? 0 : (uint8_t)constrain(lroundf(coolant + 40), 0, 255);
    d[4] = (uint8_t)constrain(lroundf(vbat * 10), 0, 255);
    d[7] = counter++;
    canSend(0x100, d, 8);
  }
  if (now - last101 >= 100) {  // PowerBox_Buttons
    last101 = now;
    uint8_t d = btnIgn.state | btnStart.state << 1 | btnFan.state << 2 | btnAux.state << 3;
    canSend(0x101, &d, 1);
  }
}

// ---------------------------------------------------------------- serial
void serialService() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (line.startsWith("f")) {
        testHz = line.substring(1).toFloat();
        Serial.printf("speedometer test frequency: %.1f Hz\n", testHz);
      }
      line = "";
    } else if (line.length() < 16) line += c;
  }
  static uint32_t lastPrint = 0;
  if (millis() - lastPrint > 1000) {
    lastPrint = millis();
    Serial.printf("ign=%d rpm=%d clt=%.1f vbat=%.1f fan=%d aux=%d speed=%.1f can=%d\n",
                  ignOn(), rpm, coolant, vbat, fanOut, auxOn, vehicleKmh, canOk);
  }
}

// ---------------------------------------------------------------- main
void setup() {
  for (int p : {IGN_SET, IGN_RESET, START_OUT, FAN_OUT, AUX_OUT}) { digitalWrite(p, LOW); pinMode(p, OUTPUT); }
  for (int p : {BTN_IGN, BTN_START, BTN_FAN, BTN_AUX, CLUTCH_IN, IGN_SENSE, TACH_IN}) pinMode(p, INPUT_PULLUP);
  // Never pulse the latching relay at boot: ignition keeps whatever state it had.
  Serial.begin(115200);
  analogReadResolution(12);
  attachInterrupt(digitalPinToInterrupt(TACH_IN), onTach, FALLING);
  ledcAttach(SPEED_OUT, 100, SPD_RES);
  ledcWrite(SPEED_OUT, 0);
  canBegin();
  esp_task_wdt_config_t wdt = { .timeout_ms = 2000, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdt);
  esp_task_wdt_add(NULL);
}

void loop() {
  btnIgn.update(); btnStart.update(); btnFan.update(); btnAux.update();
  updateRpm();
  updateAnalog();
  handleIgn();
  handleStarter();
  handleFanAux();
  canService();
  handleSpeedo();
  canTransmit();
  serialService();
  esp_task_wdt_reset();
  delay(5);
}
