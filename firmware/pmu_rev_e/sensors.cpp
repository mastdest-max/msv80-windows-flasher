#include "sensors.h"
#include "settings.h"
#include <Wire.h>

// ================================================================== I2C helpers
static bool regWrite8(uint8_t addr, uint8_t reg, uint8_t v) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(v);
  return Wire.endTransmission() == 0;
}

static bool regRead(uint8_t addr, uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, n) != n) return false;
  for (int i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

// ================================================================== ADS1115 x 3
// Config: start single-shot, single-ended AINx, +/-4.096 V, 860 samples/s, comparator off.
static uint16_t adsConfig(int ch) { return 0x8000 | ((4 + ch) << 12) | (1 << 9) | (1 << 8) | (7 << 5) | 3; }
static const float ADS_LSB = 4.096f / 32768.0f;
static int adsCh[4] = {0, 0, 0, 0};
static bool adsStarted[4] = {};
static float mcp9700(float v) { return (v - 0.5f) / 0.01f; }

static bool adsStart(int a, int ch) {
  uint16_t c = adsConfig(ch);
  Wire.beginTransmission(ADS_ADDR[a]);
  Wire.write(0x01);
  Wire.write(c >> 8);
  Wire.write(c & 0xFF);
  return Wire.endTransmission() == 0;
}

static void adsStore(int a, int ch, float v) {
  if (a < 2) {
    int i = a * 4 + ch;
    S.ain[i] = v * AIN_SCALE;
    const InputCfg &c = CFG.in[7 + i];        // two-point calibration from the configuration
    S.ainUnits[i] = (c.u1c + (S.ain[i] * 1000.0f - c.v1Mv) * (c.u2c - c.u1c) / (float)(c.v2Mv - c.v1Mv)) / 100.0f;
    return;
  }
  if (a == 3) {                                // rev E: U54
    if (ch < 2) S.hbAmps[ch] = S.hbEnabled[ch] ? v / 1000.0f * KILIS_HB : 0;
    else if (ch == 2) S.vbatIn = v * VBIN_SCALE;
    else S.tempC[1] = mcp9700(v);
    return;
  }
  if (ch == 2) { S.sensor5v = v * AIN_SCALE; return; }
  if (ch == 3) { S.tempC[0] = mcp9700(v); return; }   // rev E: board temperature by the switch column
  int k = CH_HC1 + ch;
  if (!S.ch[k].on) { S.ch[k].amps = 0; return; }
  // above HC_FAULT_V the switch is signalling a latched fault: report it as an over-current so
  // ioProtect() trips the channel and its retries toggle IN, which resets the switch
  S.ch[k].amps = v > HC_FAULT_V ? CH_LIMIT_A[k] + 1.0f : v / R_SENSE_HC * KILIS_HC;
}

void adcStep() {
  for (int a = 0; a < 4; a++) {
    if (adsStarted[a]) {                       // 5 ms since the start: the 1.2 ms conversion is done
      uint8_t b[2];
      if (regRead(ADS_ADDR[a], 0x00, b, 2)) {
        int16_t raw = (int16_t)(b[0] << 8 | b[1]);
        adsStore(a, adsCh[a], max<int16_t>(raw, 0) * ADS_LSB);
        S.adcOk[a] = true;
      } else {
        S.adcOk[a] = false;
      }
      adsCh[a] = (adsCh[a] + 1) % 4;
    }
    adsStarted[a] = adsStart(a, adsCh[a]);
  }
}

// ================================================================== LSM6DSL
static const float ACC_G_PER_LSB = 0.000244f;    // +/-8 g
static const float GYRO_DPS_PER_LSB = 0.035f;    // +/-1000 deg/s

static bool imuInit() {
  uint8_t who = 0;
  if (!regRead(IMU_ADDR, 0x0F, &who, 1) || who != 0x6A) return false;
  return regWrite8(IMU_ADDR, 0x12, 0x44) &&    // CTRL3_C: block data update, auto-increment
         regWrite8(IMU_ADDR, 0x10, 0x6C) &&    // CTRL1_XL: 416 Hz, +/-8 g
         regWrite8(IMU_ADDR, 0x11, 0x68);      // CTRL2_G: 416 Hz, 1000 deg/s
}

static float axis(const float v[3], int sel) { return sel > 0 ? v[sel - 1] : -v[-sel - 1]; }

void imuUpdate() {
  static uint32_t retryAt = 0;
  if (!S.imuOk) {
    if (millis() < retryAt) return;
    retryAt = millis() + 1000;
    S.imuOk = imuInit();
    if (!S.imuOk) return;
  }
  uint8_t b[14];
  if (!regRead(IMU_ADDR, 0x20, b, 14)) { S.imuOk = false; return; }   // OUT_TEMP, then gyro X-Z, accel X-Z
  auto s16 = [&](int i) { return (int16_t)(b[i] | b[i + 1] << 8); };
  S.imuTempC = 25.0f + s16(0) / 256.0f;
  float g[3], a[3];
  for (int i = 0; i < 3; i++) {
    g[i] = s16(2 + 2 * i) * GYRO_DPS_PER_LSB;
    a[i] = s16(8 + 2 * i) * ACC_G_PER_LSB;
  }
  for (int i = 0; i < 3; i++) {
    S.acc[i] = axis(a, CFG.g.imuAxis[i]);    // mounting set in the configuration
    S.gyro[i] = axis(g, CFG.g.imuAxis[i]);
  }
}

// ================================================================== u-blox MAX-M10S over I2C (DDC)
static void ubxSend(uint8_t cls, uint8_t id, const uint8_t *payload, uint16_t len) {
  uint8_t ckA = 0, ckB = 0;
  uint8_t head[6] = {0xB5, 0x62, cls, id, (uint8_t)(len & 0xFF), (uint8_t)(len >> 8)};
  for (int i = 2; i < 6; i++) { ckA += head[i]; ckB += ckA; }
  for (int i = 0; i < len; i++) { ckA += payload[i]; ckB += ckA; }
  Wire.beginTransmission(GPS_ADDR);
  Wire.write(head, 6);
  Wire.write(payload, len);
  Wire.write(ckA);
  Wire.write(ckB);
  Wire.endTransmission();
}

static void gpsConfigure() {
  // UBX-CFG-VALSET to RAM: 10 Hz, NAV-PVT on I2C, no NMEA on I2C, automotive dynamic model
  uint8_t p[64];
  int n = 0;
  p[n++] = 0; p[n++] = 0x01; p[n++] = 0; p[n++] = 0;        // version 0, layer RAM
  auto key = [&](uint32_t k) { for (int i = 0; i < 4; i++) p[n++] = (k >> (8 * i)) & 0xFF; };
  key(0x30210001); p[n++] = GPS_RATE_MS & 0xFF; p[n++] = GPS_RATE_MS >> 8;   // CFG-RATE-MEAS (ms)
  key(0x20910006); p[n++] = 1;                                               // CFG-MSGOUT-UBX_NAV_PVT_I2C
  key(0x10720002); p[n++] = 0;                                               // CFG-I2COUTPROT-NMEA off
  key(0x20110021); p[n++] = 4;                                               // CFG-NAVSPG-DYNMODEL automotive
  ubxSend(0x06, 0x8A, p, n);
}

static void handlePvt(const uint8_t *p) {
  auto u16 = [&](int i) { return (uint16_t)(p[i] | p[i + 1] << 8); };
  auto i32 = [&](int i) { return (int32_t)(p[i] | p[i + 1] << 8 | p[i + 2] << 16 | (uint32_t)p[i + 3] << 24); };
  S.gps.year = u16(4);
  S.gps.mon = p[6]; S.gps.day = p[7]; S.gps.hour = p[8]; S.gps.min = p[9]; S.gps.sec = p[10];
  S.gps.fix = p[20];
  S.gps.sats = p[23];
  S.gps.lon = i32(24) * 1e-7;
  S.gps.lat = i32(28) * 1e-7;
  S.gps.altM = i32(36) / 1000.0f;
  S.gps.hAccM = (uint32_t)i32(40) / 1000.0f;
  S.gps.kmh = i32(60) * 0.0036f;               // mm/s -> km/h
  S.gps.headingDeg = i32(64) * 1e-5f;
  S.gps.lastMs = millis();
  S.gps.ok = true;
}

// byte-at-a-time UBX parser
static void gpsByte(uint8_t c) {
  static uint8_t buf[100];
  static int st = 0, len = 0, pos = 0;
  static uint8_t cls, id, ckA, ckB;
  switch (st) {
    case 0: st = c == 0xB5 ? 1 : 0; break;
    case 1: st = c == 0x62 ? 2 : 0; break;
    case 2: cls = c; ckA = ckB = 0; ckA += c; ckB += ckA; st = 3; break;
    case 3: id = c; ckA += c; ckB += ckA; st = 4; break;
    case 4: len = c; ckA += c; ckB += ckA; st = 5; break;
    case 5: len |= c << 8; ckA += c; ckB += ckA; pos = 0; st = len > (int)sizeof buf ? 0 : (len ? 6 : 7); break;
    case 6: buf[pos++] = c; ckA += c; ckB += ckA; if (pos == len) st = 7; break;
    case 7: st = c == ckA ? 8 : 0; break;
    case 8:
      if (c == ckB && cls == 0x01 && id == 0x07 && len == 92) handlePvt(buf);
      st = 0;
      break;
  }
}

void gpsService() {
  static uint32_t configAt = 0;
  uint32_t now = millis();
  if (!S.gps.ok && now - configAt > 2000) {    // (re)configure until NAV-PVT arrives, e.g. after a GPS power-up
    configAt = now;
    gpsConfigure();
  }
  if (S.gps.ok && now - S.gps.lastMs > 2000) S.gps.ok = false;
  uint8_t b[2];
  if (!regRead(GPS_ADDR, 0xFD, b, 2)) return;  // bytes waiting, big-endian
  int avail = b[0] << 8 | b[1];
  if (avail == 0 || avail == 0xFFFF) return;
  avail = min(avail, 256);                     // at most 256 bytes per call keeps the loop short
  while (avail > 0) {
    int n = min(avail, 32);
    if (Wire.requestFrom(GPS_ADDR, (uint8_t)n) != n) return;
    for (int i = 0; i < n; i++) gpsByte(Wire.read());
    avail -= n;
  }
}

void sensorsBegin() {
  pinMode(PIN_GPS_PPS, INPUT);
  S.imuOk = imuInit();
  gpsConfigure();
}
