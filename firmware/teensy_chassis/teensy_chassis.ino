// M50 chassis node: CAN node 2 (CHASSIS)
// Board: Teensy 4.1 (Teensyduino, which includes FlexCAN_T4 and SD)
//
// Reads four wheel speeds from the MAX9926 VR conditioners, works out vehicle
// speed and slip, sends them on CAN bus 1 at 500 kbit/s, and logs everything
// (plus the power box's status) to the built-in SD card as CSV.
// Pins and wiring match data/network.py (see wiring.csv).
//
// STARTING POINT, NOT COMPILED OR TESTED HERE. Bench test with a function
// generator (or the spare ESP32) on the wheel speed pins first.

#include <FlexCAN_T4.h>
#include <SD.h>

FlexCAN_T4<CAN1, RX_SIZE_256, TX_SIZE_16> can1;   // pins 22 (TX) / 23 (RX)
// CAN2 (pins 1/0) for a standalone ECU and CAN3 (pins 31/30) for ABS come later.

// ---------------------------------------------------------------- setup values
const uint8_t WS_PIN[4] = {2, 3, 4, 5};   // FL, FR, RL, RR (open-drain outputs, 4.7 k pull-ups)
const float TEETH = 48.0f;                // E36 ABS ring
const float TIRE_CIRC_M = 1.99f;          // 225/45R17. Measure: chalk mark, roll one turn, measure
const uint32_t MIN_PERIOD_US = 100;       // shorter = electrical noise, ignored
const uint32_t TIMEOUT_US = 250000;       // no tooth for 250 ms = wheel stopped
const bool REAR_FITTED = false;           // set true once the rear sensors are wired (phase 2)

bool sdOk = false, logging = false;   // SD card state, set in logBegin()

static long clampL(long v, long lo, long hi) { return v < lo ? lo : (v > hi ? hi : v); }

// ---------------------------------------------------------------- wheel speed
volatile uint32_t lastEdge[4], sumUs[4], cnt[4];

static inline void edge(int i) {
  uint32_t t = micros(), d = t - lastEdge[i];
  if (d < MIN_PERIOD_US) return;
  lastEdge[i] = t;
  if (d < TIMEOUT_US) { sumUs[i] = sumUs[i] + d; cnt[i] = cnt[i] + 1; }
}
void isrFL() { edge(0); }
void isrFR() { edge(1); }
void isrRL() { edge(2); }
void isrRR() { edge(3); }

float periodUs[4];   // averaged tooth period, 0 = stopped
float kmh[4];
float vehicleKmh = 0, slipPct = 0;

void updateSpeeds() {
  uint32_t now = micros();
  for (int i = 0; i < 4; i++) {
    noInterrupts();
    uint32_t s = sumUs[i], c = cnt[i], last = lastEdge[i];
    sumUs[i] = 0; cnt[i] = 0;
    interrupts();
    uint32_t since = now - last;
    if (c) periodUs[i] = (float)s / c;
    else if (since > TIMEOUT_US) periodUs[i] = 0;
    else if (periodUs[i] > 0 && since > periodUs[i]) periodUs[i] = since;  // slowing between teeth
    kmh[i] = periodUs[i] > 0 ? (TIRE_CIRC_M / TEETH) / (periodUs[i] * 1e-6f) * 3.6f : 0;
  }
  vehicleKmh = (kmh[0] + kmh[1]) / 2;
  float rear = (kmh[2] + kmh[3]) / 2;
  slipPct = (REAR_FITTED && vehicleKmh > 3) ? (rear - vehicleKmh) / vehicleKmh * 100 : 0;
}

// ---------------------------------------------------------------- CAN
uint8_t counter = 0;
struct { bool fresh; uint8_t flags; uint16_t rpm; float clt, vbat; uint32_t at; } box;   // from 0x100

static void put16(uint8_t *b, int at, uint16_t v) { b[at] = v & 0xFF; b[at + 1] = v >> 8; }
static uint16_t speedRaw(float k) { return (uint16_t)clampL(lroundf(k * 100), 0, 65535); }

void canSend(uint32_t id, const uint8_t *d, uint8_t n) {
  CAN_message_t m;
  m.id = id;
  m.len = n;
  memcpy(m.buf, d, n);
  can1.write(m);
}

void canTransmit() {
  static uint32_t last200 = 0, last201 = 0;
  uint32_t now = millis();
  if (now - last200 >= 10) {   // Chassis_WheelSpeeds
    last200 = now;
    uint8_t d[8];
    for (int i = 0; i < 4; i++) put16(d, i * 2, speedRaw(kmh[i]));
    canSend(0x200, d, 8);
  }
  if (now - last201 >= 20) {   // Chassis_Vehicle and Chassis_TractionRequest
    last201 = now;
    uint8_t d[8] = {};
    put16(d, 0, speedRaw(vehicleKmh));
    put16(d, 2, (uint16_t)(int16_t)clampL(lroundf(slipPct * 10), -1000, 10000));
    d[4] = logging | sdOk << 1 | REAR_FITTED << 2;
    d[7] = counter++;
    canSend(0x201, d, 8);
    uint8_t tc[2] = {0, 0};   // phase 3: traction control fills this in
    canSend(0x202, tc, 2);
  }
}

void canReceive() {
  CAN_message_t m;
  while (can1.read(m)) {
    if (m.id == 0x100 && m.len >= 5) {   // PowerBox_Status
      box.flags = m.buf[0];
      box.rpm = m.buf[1] | (m.buf[2] << 8);
      box.clt = (box.flags & 0x80) ? NAN : m.buf[3] - 40.0f;
      box.vbat = m.buf[4] * 0.1f;
      box.at = millis();
      box.fresh = true;
    }
  }
  if (millis() - box.at > 500) box.fresh = false;
}

// ---------------------------------------------------------------- SD log
File logFile;

void logBegin() {
  sdOk = SD.begin(BUILTIN_SDCARD);
  if (!sdOk) return;
  char name[16];
  for (int n = 0; n < 1000; n++) {
    snprintf(name, sizeof name, "LOG%03d.CSV", n);
    if (!SD.exists(name)) break;
  }
  logFile = SD.open(name, FILE_WRITE);
  if (!logFile) return;
  logFile.println("ms,fl_kmh,fr_kmh,rl_kmh,rr_kmh,speed_kmh,slip_pct,rpm,coolant_c,battery_v,ign,fan,starter,box_ok");
  logging = true;
}

void logWrite() {
  static uint32_t lastLine = 0, lastFlush = 0;
  uint32_t now = millis();
  if (!logging || now - lastLine < 10) return;   // 100 lines per second
  lastLine = now;
  logFile.printf("%lu,%.2f,%.2f,%.2f,%.2f,%.2f,%.1f,%u,%.0f,%.1f,%d,%d,%d,%d\n",
                 now, kmh[0], kmh[1], kmh[2], kmh[3], vehicleKmh, slipPct,
                 box.rpm, box.clt, box.vbat, box.flags & 1, (box.flags >> 2) & 1,
                 (box.flags >> 1) & 1, box.fresh);
  if (now - lastFlush > 1000) {   // at most 1 s of data lost when the power cuts
    lastFlush = now;
    logFile.flush();
  }
}

// ---------------------------------------------------------------- main
void setup() {
  Serial.begin(115200);
  void (*isr[4])() = {isrFL, isrFR, isrRL, isrRR};
  for (int i = 0; i < 4; i++) {
    pinMode(WS_PIN[i], INPUT_PULLUP);
    attachInterrupt(digitalPinToInterrupt(WS_PIN[i]), isr[i], FALLING);
  }
  can1.begin();
  can1.setBaudRate(500000);
  logBegin();
}

void loop() {
  static uint32_t lastCalc = 0, lastPrint = 0;
  if (millis() - lastCalc >= 10) { lastCalc = millis(); updateSpeeds(); }
  canReceive();
  canTransmit();
  logWrite();
  if (millis() - lastPrint > 500) {
    lastPrint = millis();
    Serial.printf("FL %.1f FR %.1f RL %.1f RR %.1f | speed %.1f slip %.1f | rpm %u | sd %d\n",
                  kmh[0], kmh[1], kmh[2], kmh[3], vehicleKmh, slipPct, box.rpm, sdOk);
  }
}
