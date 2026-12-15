// Chip models, the board's analog front ends, and the Arduino / ESP-IDF mock API the firmware links against.
#include "hw.h"
#include "config.h"
#include <Wire.h>
#include <SPI.h>
#include <Preferences.h>
#include <driver/twai.h>
#include <esp_task_wdt.h>
#include <dlfcn.h>
#include <stdarg.h>
#include <unistd.h>

uint64_t simUs = 0;
Board B;

// ================================================================== PCA9555
void Pca9555::write(const uint8_t *b, int n) {
  if (n < 1) return;
  ptr = b[0] & 7;
  for (int i = 1; i < n; i++) {
    uint8_t r = ptr;
    if (r == 2 || r == 3) out[r - 2] = b[i];
    else if (r == 4 || r == 5) pol[r - 4] = b[i];
    else if (r == 6 || r == 7) cfg[r - 6] = b[i];
    ptr = (ptr & ~1) | ((ptr + 1) & 1);      // register pairs
  }
}
uint8_t Pca9555::read() {
  uint8_t r = ptr, v = 0;
  if (r < 2) { for (int b = 0; b < 8; b++) v |= level(r, b) << b; v ^= pol[r]; }
  else if (r < 4) v = out[r - 2];
  else if (r < 6) v = pol[r - 4];
  else v = cfg[r - 6];
  ptr = (ptr & ~1) | ((ptr + 1) & 1);
  return v;
}

// ================================================================== PCA9685
void Pca9685::powerOnReset() {
  memset(reg, 0, sizeof reg);
  reg[0] = 0x11;                              // MODE1: SLEEP, ALLCALL
  reg[1] = 0x04;                              // MODE2: OUTDRV totem pole
  for (int n = 0; n < 16; n++) reg[9 + 4 * n] = 0x10;   // LEDn full OFF
  reg[0xFD] = 0x10;
  reg[0xFE] = 0x1E;
  ptr = 0;
}
void Pca9685::write(const uint8_t *b, int n) {
  if (n < 1) return;
  ptr = b[0];
  for (int i = 1; i < n; i++) {
    uint8_t r = ptr, v = b[i];
    if (r == 0xFE) { if (asleep()) reg[r] = v; }
    else if (r >= 0xFA && r <= 0xFD) { reg[r] = v; for (int k = 0; k < 16; k++) reg[6 + 4 * k + (r - 0xFA)] = v; }
    else reg[r] = v;
    if (autoInc()) ptr = (uint8_t)(ptr + 1);  // without AI every byte lands in the same register (datasheet 7.3.1)
  }
}
double Pca9685::duty(int led) const {
  int r = 6 + 4 * led;
  uint8_t onH = reg[r + 1], offH = reg[r + 3];
  if (offH & 0x10) return 0;
  if (onH & 0x10) return 1;
  if (asleep()) return 0;
  int on = reg[r] | (onH & 0xF) << 8, off = reg[r + 2] | (offH & 0xF) << 8;
  return ((off - on) & 0xFFF) / 4096.0;
}

// ================================================================== ADS1115
void Ads1115::write(const uint8_t *b, int n) {
  if (n < 1) return;
  ptr = b[0] & 3;
  rpos = 0;
  if (n >= 3 && ptr == 1) {
    config = b[1] << 8 | b[2];
    if (config & 0x8000) {                    // single-shot start
      int mux = (config >> 12) & 7;
      static const double fsr[8] = {6.144, 4.096, 2.048, 1.024, 0.512, 0.256, 0.256, 0.256};
      double v = mux >= 4 && volts ? volts(mux - 4) : 0;
      double raw = v / fsr[(config >> 9) & 7] * 32768.0;
      conv = (uint16_t)(int16_t)(raw > 32767 ? 32767 : raw < -32768 ? -32768 : lround(raw));
      conversions++;
    }
  }
}
uint8_t Ads1115::read() {
  uint16_t v = ptr == 0 ? conv : (uint16_t)(config | 0x8000);
  uint8_t r = rpos == 0 ? v >> 8 : v & 0xFF;
  rpos ^= 1;
  return r;
}

// ================================================================== LSM6DSL
void Lsm6dsl::powerOnReset() { memset(reg, 0, sizeof reg); reg[0x0F] = 0x6A; reg[0x12] = 0x04; ptr = 0; }
void Lsm6dsl::write(const uint8_t *b, int n) {
  if (n < 1) return;
  ptr = b[0] & 0x7F;
  for (int i = 1; i < n; i++) { reg[ptr] = b[i]; if (reg[0x12] & 4) ptr = (ptr + 1) & 0x7F; }
}
uint8_t Lsm6dsl::read() {
  auto put = [&](int r, double v) { int16_t s = (int16_t)lround(v); reg[r] = s & 0xFF; reg[r + 1] = (uint16_t)s >> 8; };
  if (ptr == 0x20) {                           // latch a fresh sample at the start of a burst
    put(0x20, 0);
    bool g = reg[0x11] & 0xF0, a = reg[0x10] & 0xF0;
    for (int i = 0; i < 3; i++) {
      put(0x22 + 2 * i, g ? gyroDps[i] / 0.035 : 0);
      put(0x28 + 2 * i, a ? accG[i] / 0.000244 : 0);
    }
  }
  uint8_t v = reg[ptr];
  if (reg[0x12] & 4) ptr = (ptr + 1) & 0x7F;
  return v;
}

// ================================================================== u-blox DDC
void UbloxDdc::write(const uint8_t *b, int n) {
  if (n == 1) { ptr = b[0]; return; }        // one byte: register address
  for (int i = 0; i < n; i++) in.push_back(b[i]);
  parseHost();
}
void UbloxDdc::parseHost() {
  while (in.size() >= 8) {
    if (in[0] != 0xB5 || in[1] != 0x62) { in.erase(in.begin()); continue; }
    int len = in[4] | in[5] << 8;
    if ((int)in.size() < 8 + len) return;
    uint8_t a = 0, c = 0;
    for (int i = 2; i < 6 + len; i++) { a += in[i]; c += a; }
    if (a != in[6 + len] || c != in[7 + len]) badMsgs++;
    else if (in[2] == 0x06 && in[3] == 0x8A) {
      int p = 6 + 4;
      while (p + 4 <= 6 + len) {
        uint32_t key = in[p] | in[p + 1] << 8 | in[p + 2] << 16 | (uint32_t)in[p + 3] << 24;
        int sz = (key >> 28) & 7, bytes = sz <= 2 ? 1 : sz == 3 ? 2 : sz == 4 ? 4 : 8;
        uint32_t v = 0;
        for (int i = 0; i < bytes && i < 4; i++) v |= in[p + 4 + i] << (8 * i);
        if (key == 0x20910006 && v == 1) pvtEnabled = true;
        p += 4 + bytes;
      }
      valsetOk++;
    }
    in.erase(in.begin(), in.begin() + 8 + len);
  }
}
uint8_t UbloxDdc::read() {
  size_t avail = out.size();
  if (ptr == 0xFD) { ptr = 0xFE; return avail >> 8; }
  if (ptr == 0xFE) { ptr = 0xFF; return avail & 0xFF; }
  if (ptr != 0xFF) { ptr++; return 0; }
  if (out.empty()) return 0xFF;
  uint8_t v = out.front();
  out.pop_front();
  return v;
}
void UbloxDdc::tick() {
  if (!pvtEnabled) {                          // factory default: NMEA on I2C, once a second
    if (simUs >= nextNmeaUs) {
      nextNmeaUs = simUs + 1000000;
      const char *s = "$GNTXT,01,01,02,u-blox AG - www.u-blox.com*4E\r\n$GNGGA,,,,,,0,00,99.99,,,,,,*56\r\n";
      for (const char *c = s; *c; c++) out.push_back(*c);
    }
  } else if (simUs >= nextPvtUs) {
    nextPvtUs = simUs + 100000;
    uint8_t p[92] = {};
    auto p32 = [&](int i, int32_t v) { for (int k = 0; k < 4; k++) p[i + k] = (v >> (8 * k)) & 0xFF; };
    p32(0, (int32_t)(simUs / 1000));
    p[4] = 2026 & 0xFF; p[5] = 2026 >> 8; p[6] = 12; p[7] = 14; p[8] = 9; p[9] = 30; p[10] = (simUs / 1000000) % 60;
    p[11] = 0x07; p[20] = 3; p[21] = 0x01; p[23] = 14;
    p32(24, (int32_t)lround(lon * 1e7)); p32(28, (int32_t)lround(lat * 1e7));
    p32(32, 250000); p32(36, 210000); p32(40, 1500); p32(44, 2500);
    p32(60, (int32_t)lround(kmh / 3.6 * 1000)); p32(64, (int32_t)lround(heading * 1e5));
    uint8_t h[6] = {0xB5, 0x62, 0x01, 0x07, 92, 0}, a = 0, c = 0;
    for (int i = 2; i < 6; i++) { a += h[i]; c += a; }
    for (int i = 0; i < 92; i++) { a += p[i]; c += a; }
    for (uint8_t x : h) out.push_back(x);
    for (uint8_t x : p) out.push_back(x);
    out.push_back(a); out.push_back(c);
  }
  while (out.size() > 4096) out.pop_front();
}

// ================================================================== MCP2515
void Mcp2515::powerOnReset() { memset(reg, 0, sizeof reg); reg[0x0E] = 0x80; reg[0x0F] = 0x87; tr.clear(); }
uint8_t Mcp2515::transfer(uint8_t mosi) {
  if (!cs) return 0xFF;
  tr.push_back(mosi);
  uint8_t cmd = tr[0];
  int idx = (int)tr.size() - 1;
  if (cmd == 0xC0) { if (idx == 0) { auto q = rxq; powerOnReset(); rxq = q; } return 0; }
  if (cmd == 0x03) return idx >= 2 ? reg[(tr[1] + idx - 2) & 0x7F] : 0;
  if (cmd == 0x02) {
    if (idx >= 2) {
      int a = (tr[1] + idx - 2) & 0x7F;
      reg[a] = mosi;
      if (a == 0x0F) reg[0x0E] = (reg[0x0E] & 0x1F) | (mosi & 0xE0);
    }
    return 0;
  }
  if (cmd == 0x05) { if (idx == 3) reg[tr[1] & 0x7F] = (reg[tr[1] & 0x7F] & ~tr[2]) | (tr[3] & tr[2]); return 0; }
  if (cmd == 0xA0) return (reg[0x2C] & 3) | ((reg[0x30] & 8) ? 4 : 0);
  if (cmd == 0x40) { if (idx >= 1 && idx <= 13) reg[0x31 + idx - 1] = mosi; return 0; }
  if (cmd == 0x81) {
    if (idx == 0 && (reg[0x0E] & 0xE0) == 0) {
      CanRec r = {simUs / 1e6, 2, (uint32_t)(reg[0x31] << 3 | reg[0x32] >> 5), reg[0x35] & 0x0F, {}};
      for (int i = 0; i < r.len && i < 8; i++) r.d[i] = reg[0x36 + i];
      B.can.push_back(r);
    }
    return 0;
  }
  if (cmd == 0x90) return idx >= 1 ? reg[(0x61 + idx - 1) & 0x7F] : 0;
  if (cmd == 0x94) return idx >= 1 ? reg[(0x71 + idx - 1) & 0x7F] : 0;
  return 0;
}
void Mcp2515::csHigh() {
  if (!tr.empty()) {
    if (tr[0] == 0x90) reg[0x2C] &= ~1;
    if (tr[0] == 0x94) reg[0x2C] &= ~2;
  }
  tr.clear();
  loadRx();
}
void Mcp2515::loadRx() {
  if ((reg[0x2C] & 1) || rxq.empty() || (reg[0x0E] & 0xE0)) return;
  auto f = rxq.front();
  rxq.pop_front();
  uint32_t id = f[0] | f[1] << 8;
  reg[0x61] = id >> 3; reg[0x62] = (id & 7) << 5; reg[0x63] = reg[0x64] = 0; reg[0x65] = f[2];
  for (int i = 0; i < f[2]; i++) reg[0x66 + i] = f[3 + i];
  reg[0x2C] |= 1;
}

// ================================================================== board
static double vinLog() { return B.vbat - 0.4; }   // after the reverse-polarity stage

void Board::powerOnReset() {
  for (Pca9555 *u : {&u3, &u4, &u14, &u15}) u->powerOnReset();
  pca.powerOnReset();
  for (Ads1115 *a : {&u51, &u52, &u53, &u54}) a->powerOnReset();
  imu.powerOnReset();
  gps.powerOnReset();
  mcp.powerOnReset();
  latchQ = false;                             // C33 holds CLR low at power-up
  u4.ext = [this](int p, int b) { return u4ext(p, b); };
  u51.volts = [this](int ch) { return ainNode(ch) * 18.0 / 28.0; };
  u52.volts = [this](int ch) { return ainNode(4 + ch) * 18.0 / 28.0; };
  u53.volts = [this](int ch) { return ch < 2 ? hcSenseVolts(16 + ch) : ch == 2 ? 5.0 * 18.0 / 28.0 : 0.5 + 0.01 * temp1; };
  u54.volts = [this](int ch) { return ch < 2 ? hbSenseVolts(ch) : ch == 2 ? vbat / 13.0 : 0.5 + 0.01 * temp2; };
}

int Board::u4ext(int port, int bit) const {
  if (port == 0 && bit == 5) return killAct();
  if (port == 0 && bit == 6) return latchQ;
  return 1;                                   // P0.0 PCA_OE_N has R610 to 3V3; P1 gates have 100k to 5 V
}

bool Board::pullupOn(int n) const {
  if (!supplyOn) return false;
  const Pca9555 &u = n < 8 ? u4 : u15;
  int bit = n < 8 ? n : n - 8;
  if (!u.isOut(1, bit)) return false;         // gate pulled to 5 V: off
  return true;                                // driven low: on (driven high is counted as a fault, still ~on)
}

double Board::ntcOhm() const { return 2000.0 * exp(3500.0 * (1.0 / (coolantC + 273.15) - 1.0 / 298.15)); }

double Board::inPinVolts(int i) const {
  bool sw = (i == 0 && clutchSw) || (i == 1 && launchSw) || (i == 2 && startSw) || (i == 5 && fanSw);
  if (sw || in[i].kind == IN_GND) return 0;
  if (i == 3) return tpsV;                    // DME TPS signal (low impedance)
  if (in[i].kind == IN_VOLT) return in[i].v;
  double g = 1 / 26700.0, gv = 0;
  if (pullupOn(i)) { g += 1 / 4700.0; gv += 5.0 / 4700.0; }
  if (i == 4 && r3053Fitted) { g += 1 / 2200.0; gv += vinLog() / 2200.0; }
  if (i == 4 && !coolantOpen) g += 1 / ntcOhm();
  if (in[i].kind == IN_RES) g += 1 / in[i].v;
  return gv / g;
}

double Board::ainNode(int i) const {
  if (ain[i] >= 0) return ain[i];
  double g = 1 / 28000.0, gv = 0;
  if (pullupOn(7 + i)) { g += 1 / 4700.0; gv += 5.0 / 4700.0; }
  return gv / g;
}

double Board::output(int k) const {
  if (!supplyOn && k >= 2) return 0;
  if (k <= 1) return latchQ && !killAct() ? 1 : 0;   // IGN_Q -> IN1/IN2; Q3/Q4 force them low on kill
  if (k == 2) return pinModeV[PIN_FAN] == OUTPUT ? (fanPwm >= 0 ? fanPwm / 255.0 : pinOut[PIN_FAN]) : 0;
  if (k == 3) return pinModeV[PIN_START] == OUTPUT ? pinOut[PIN_START] : 0;
  bool oe = u4.level(0, 0) == 0;              // PCA_OE_N low = outputs enabled
  return oe ? pca.duty(k - 4) : 0;
}

bool Board::den(int k) const { return k < 8 ? u3.drivenOr0(0, k) : u14.drivenOr0(1, k - 8); }

double Board::loadAmps(int k) const { return loadOhm[k] > 0 ? vbat * output(k) / loadOhm[k] : 0; }

double Board::isBusVolts() {
  int n = 0;
  double is = 0;
  for (int k = 0; k < 16; k++) {
    if (!den(k)) continue;
    n++;
    double amps = loadAmps(k);
    double kilis = CH_IS_7002[k] ? KILIS_7002 : KILIS;
    is += amps > 2.5 * CH_LIMIT_A[k] ? 0.006 : amps / kilis;   // short: IS goes to the fault current
  }
  if (n > 1) denMultiple++;
  double v = is * 1200.0;
  return v > 3.1 ? 3.1 : v;
}

double Board::hcSenseVolts(int k) const {
  double a = loadAmps(k);
  if (a > 2.5 * CH_LIMIT_A[k]) return 3.3;    // latched fault: IS pulled up
  double v = a / KILIS_HC * 1000.0;
  return v > 3.3 ? 3.3 : v;
}

double Board::hbMotorVolts(int b) const {
  bool inh = u14.drivenOr0(0, 2 * b + 1);
  if (!inh || !supplyOn) return 0;
  bool oe = u4.level(0, 0) == 0;
  double a = oe ? pca.duty(14 + b) : 0;
  double d = u14.drivenOr0(0, 2 * b);
  return vbat * (a - d);
}
double Board::hbSenseVolts(int b) const {
  if (hbOhm[b] <= 0) return 0;
  double v = fabs(hbMotorVolts(b)) / hbOhm[b] / KILIS_HB * 1000.0;
  return v > 3.3 ? 3.3 : v;
}

uint8_t Board::cutPhysical() const { uint8_t m = 0; for (int i = 0; i < 6; i++) m |= u3.drivenOr0(1, i) << i; return m; }

bool Board::wantSupply() const { return usb || pwrHold() || latchQ || startSw; }

// IGN_SET_N has only R32 (no filter): any low glitch from the ESP32 sets the 74HC74 at once.
// IGN_CLR_N has C33 (1 uF): the ESP32 pin (about 30 mA sink) needs tens of microseconds to pull it below VIL,
// so a glitch shorter than ~30 us does not clear the latch; the firmware's 20 ms pulse and the kill FET do.
static uint64_t clrLowSince = UINT64_MAX;
static void latchEval() {
  bool setLow = B.pinModeV[PIN_IGN_SET_N] == OUTPUT_OPEN_DRAIN && !B.pinOut[PIN_IGN_SET_N];
  bool espClr = B.pinModeV[PIN_IGN_CLR_N] == OUTPUT_OPEN_DRAIN && !B.pinOut[PIN_IGN_CLR_N];
  if (!espClr) clrLowSince = UINT64_MAX;
  else if (clrLowSince == UINT64_MAX) clrLowSince = simUs;
  bool clrLow = (espClr && simUs - clrLowSince >= 30) || B.killAct();
  if (setLow) {
    if (!B.latchQ) B.setGlitches++;
    B.latchQ = true;                          // 74HC74: S and R both low gives Q high while they are held
  } else if (clrLow) B.latchQ = false;
}

// ================================================================== clock and edges
static void (*isr[64])() = {};
static uint64_t nextEdge[5] = {};
void advance(uint64_t us) {
  uint64_t target = simUs + us;
  for (;;) {
    double period[5];
    period[0] = B.rpm > 1 && !B.tachLost ? 60e6 / (B.rpm * 3) : 0;
    for (int i = 0; i < 4; i++) period[1 + i] = B.wheelKmh[i] > 0.05 ? (1.99 / 48) / (B.wheelKmh[i] / 3.6) * 1e6 : 0;
    int best = -1;
    for (int s = 0; s < 5; s++) {
      if (period[s] <= 0) { nextEdge[s] = 0; continue; }
      if (!nextEdge[s]) nextEdge[s] = simUs + (uint64_t)period[s];
      if (nextEdge[s] <= target && (best < 0 || nextEdge[best] > nextEdge[s])) best = s;
    }
    if (best < 0) break;
    simUs = nextEdge[best];
    nextEdge[best] += (uint64_t)(period[best] > 1 ? period[best] : 1);
    int pin = best == 0 ? PIN_TACH : PIN_WS[best - 1];
    if (fwRunning() && isr[pin]) isr[pin]();
  }
  simUs = target;
  latchEval();
}

// ================================================================== Arduino API
HardwareSerial Serial;
int HardwareSerial::printf(const char *fmt, ...) {
  char buf[512];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  return n;
}
void HardwareSerial::print(const char *) {}
void HardwareSerial::println(const char *) {}

static uint64_t bootUs = 0;                  // millis()/micros() count from the ESP32's own boot
uint32_t millis() { return (uint32_t)((simUs - bootUs) / 1000); }
uint32_t micros() { return (uint32_t)(simUs - bootUs); }
void delay(uint32_t ms) { advance((uint64_t)ms * 1000); }
void delayMicroseconds(uint32_t us) { advance(us); }
void pinMode(uint8_t pin, uint8_t mode) { B.pinModeV[pin] = mode; latchEval(); }
// like the real core, digitalWrite() on a pin that pinMode() has not set up is ignored (it only logs an error)
void digitalWrite(uint8_t pin, uint8_t val) {
  if (!B.pinModeV[pin]) return;
  B.pinOut[pin] = val ? 1 : 0;
  if (pin == PIN_FAN) B.fanPwm = -1;
  if (pin == PIN_CAN2_CS) {
    if (!val && !B.mcp.cs) { B.mcp.cs = true; B.mcp.tr.clear(); }
    else if (val && B.mcp.cs) { B.mcp.cs = false; B.mcp.csHigh(); }
  }
  latchEval();
}
#include "driver/gpio.h"
esp_err_t gpio_set_level(gpio_num_t pin, uint32_t level) { B.pinOut[(int)pin] = level ? 1 : 0; latchEval(); return 0; }
int digitalRead(uint8_t pin) {
  if (pin == PIN_CAN2_INT) return B.mcp.intLow() ? 0 : 1;
  return B.pinOut[pin];
}
uint32_t analogReadMilliVolts(uint8_t pin) {
  B.adcReads++;
  double v = 0;
  if (pin == PIN_ADC_IS) v = B.isBusVolts();
  else if (pin == PIN_VSENSE) v = vinLog() * 22.0 / 122.0;
  else for (int i = 0; i < 7; i++) if (pin == PIN_SEN[i]) v = B.senVolts(i);
  if (v > 3.1) v = 3.1;                       // ESP32-S3 ADC at 11 dB
  if (v < 0) v = 0;
  return (uint32_t)lround(v * 1000);
}
void analogReadResolution(uint8_t) {}
void analogWrite(uint8_t pin, int value) { if (pin == PIN_FAN) { B.fanPwm = value; B.pinModeV[pin] = OUTPUT; } }
int digitalPinToInterrupt(uint8_t pin) { return pin; }
void attachInterrupt(int irq, void (*fn)(), int) { if (irq >= 0 && irq < 64) isr[irq] = fn; }
static uint32_t ledcFreq = 0;
bool ledcAttach(uint8_t, uint32_t f, uint8_t) { ledcFreq = f; return true; }
bool ledcWrite(uint8_t pin, uint32_t duty) { if (pin == PIN_SPEEDO) B.speedoHz = duty ? ledcFreq : 0; return true; }
uint32_t ledcChangeFrequency(uint8_t, uint32_t f, uint8_t) { ledcFreq = f; return f; }

// ------------------------------------------------------------------ I2C
TwoWire Wire;
static uint8_t txAddr;
static std::vector<uint8_t> txBuf;
static std::deque<uint8_t> rxBuf;
static I2CDev *dev(uint8_t a) {
  if (!B.supplyOn) return nullptr;
  switch (a) {
    case 0x20: return &B.u3; case 0x21: return &B.u4; case 0x22: return &B.u14; case 0x23: return &B.u15;
    case 0x40: return &B.pca;
    case 0x48: return &B.u51; case 0x49: return &B.u52; case 0x4A: return &B.u53; case 0x4B: return &B.u54;
    case 0x6A: return &B.imu; case 0x42: return &B.gps;
  }
  return nullptr;
}
static void checkPullupGates() {
  for (int n = 0; n < 15; n++) {
    const Pca9555 &u = n < 8 ? B.u4 : B.u15;
    int bit = n < 8 ? n : n - 8;
    if (u.isOut(1, bit) && (u.out[1] >> bit & 1)) B.pullupGateHigh++;   // 3.3 V on a 5 V P-FET gate: half on
  }
}
bool TwoWire::begin(int, int, uint32_t) { return true; }
void TwoWire::beginTransmission(uint8_t a) { txAddr = a; txBuf.clear(); }
size_t TwoWire::write(uint8_t b) { txBuf.push_back(b); return 1; }
size_t TwoWire::write(const uint8_t *b, size_t n) { txBuf.insert(txBuf.end(), b, b + n); return n; }
uint8_t TwoWire::endTransmission(bool) {
  I2CDev *d = dev(txAddr);
  if (!d) { B.i2cNack++; return 2; }
  d->write(txBuf.data(), (int)txBuf.size());
  if (txAddr == 0x21 || txAddr == 0x23) checkPullupGates();
  return 0;
}
uint8_t TwoWire::requestFrom(uint8_t a, uint8_t n) {
  rxBuf.clear();
  I2CDev *d = dev(a);
  if (!d) { B.i2cNack++; return 0; }
  if (a >= 0x48 && a <= 0x4B) static_cast<Ads1115 *>(d)->rpos = 0;
  for (int i = 0; i < n; i++) rxBuf.push_back(d->read());
  return n;
}
int TwoWire::read() { if (rxBuf.empty()) return -1; int v = rxBuf.front(); rxBuf.pop_front(); return v; }
int TwoWire::available() { return (int)rxBuf.size(); }

// ------------------------------------------------------------------ SPI
SPIClass SPI;
void SPIClass::begin(int, int, int, int) {}
void SPIClass::beginTransaction(const SPISettings &) {}
uint8_t SPIClass::transfer(uint8_t b) { return B.supplyOn ? B.mcp.transfer(b) : 0xFF; }
void SPIClass::endTransaction() {}

// ------------------------------------------------------------------ Preferences (flash survives resets)
static std::map<std::string, std::vector<uint8_t>> flash;
void flashErase() { flash.clear(); }
bool Preferences::begin(const char *ns, bool) { snprintf(ns_, sizeof ns_, "%s", ns); return true; }
size_t Preferences::getBytesLength(const char *key) {
  auto it = flash.find(std::string(ns_) + "/" + key);
  return it == flash.end() ? 0 : it->second.size();
}
size_t Preferences::getBytes(const char *key, void *buf, size_t len) {
  auto it = flash.find(std::string(ns_) + "/" + key);
  if (it == flash.end()) return 0;
  size_t n = std::min(len, it->second.size());
  memcpy(buf, it->second.data(), n);
  return n;
}
size_t Preferences::putBytes(const char *key, const void *buf, size_t len) {
  flash[std::string(ns_) + "/" + key].assign((const uint8_t *)buf, (const uint8_t *)buf + len);
  return len;
}
bool Preferences::remove(const char *key) { return flash.erase(std::string(ns_) + "/" + key) > 0; }

// ------------------------------------------------------------------ TWAI (CAN1)
esp_err_t twai_driver_install(const twai_general_config_t *, const twai_timing_config_t *, const twai_filter_config_t *) { return ESP_OK; }
esp_err_t twai_start() { return ESP_OK; }
esp_err_t twai_transmit(const twai_message_t *m, uint32_t) {
  CanRec r = {simUs / 1e6, 1, m->identifier, m->data_length_code, {}};
  memcpy(r.d, m->data, 8);
  B.can.push_back(r);
  return ESP_OK;
}
esp_err_t twai_receive(twai_message_t *m, uint32_t) {
  if (B.can1Rx.empty()) return ESP_FAIL;
  CanRec r = B.can1Rx.front();
  B.can1Rx.pop_front();
  memset(m, 0, sizeof *m);
  m->identifier = r.id;
  m->data_length_code = r.len;
  memcpy(m->data, r.d, 8);
  return ESP_OK;
}
esp_err_t twai_get_status_info(twai_status_info_t *s) { *s = {}; s->state = TWAI_STATE_RUNNING; return ESP_OK; }   // the bench always acknowledges
esp_err_t twai_initiate_recovery() { return ESP_OK; }

// ------------------------------------------------------------------ watchdog
esp_err_t esp_task_wdt_reconfigure(const esp_task_wdt_config_t *) { return ESP_OK; }
esp_err_t esp_task_wdt_add(TaskHandle_t) { return ESP_OK; }
esp_err_t esp_task_wdt_reset() {
  uint64_t gap = simUs - B.lastWdtUs;
  if (gap > B.maxWdtGapUs) B.maxWdtGapUs = gap;
  B.lastWdtUs = simUs;
  B.wdtResets++;
  return ESP_OK;
}

// ================================================================== firmware lifecycle
static void *handle = nullptr;
static void (*pSetup)(), (*pLoop)();
static State *(*pState)();
static PmuConfig *(*pCfg)();
static std::string loaded;
static int loadCount = 0;

bool fwBuildLoad(const std::string &so) {
  fwUnload();
  char path[512];
  snprintf(path, sizeof path, "%s.run%d.so", so.c_str(), loadCount++);
  std::string cmd = "cp '" + so + "' '" + path + "'";
  if (system(cmd.c_str()) != 0) return false;
  handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
  if (!handle) { fprintf(stderr, "dlopen: %s\n", dlerror()); return false; }
  loaded = path;
  pSetup = (void (*)())dlsym(handle, "fw_setup");
  pLoop = (void (*)())dlsym(handle, "fw_loop");
  pState = (State * (*)()) dlsym(handle, "fw_state");
  pCfg = (PmuConfig * (*)()) dlsym(handle, "fw_cfg");
  memset(isr, 0, sizeof isr);
  memset(B.pinModeV, 0, sizeof B.pinModeV);  // every ESP32 pin is an input after reset
  memset(B.pinOut, 0, sizeof B.pinOut);
  B.fanPwm = -1;
  B.mcp.cs = false;
  B.lastWdtUs = simUs;
  bootUs = simUs;
  B.espBoots++;
  pSetup();
  return true;
}
void fwUnload() {
  if (handle) { dlclose(handle); unlink(loaded.c_str()); }
  handle = nullptr;
  memset(isr, 0, sizeof isr);
  memset(B.pinModeV, 0, sizeof B.pinModeV);
  B.mcp.cs = false;
  latchEval();
}
bool fwRunning() { return handle != nullptr; }
void *fwSym(const char *n) { return handle ? dlsym(handle, n) : nullptr; }
void fwLoop() { pLoop(); }
State *fwState() { return pState(); }
PmuConfig *fwCfg() { return pCfg(); }
