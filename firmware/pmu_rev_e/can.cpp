#include "can.h"
#include "settings.h"
#include <SPI.h>
#include <driver/twai.h>
#include "control.h"

// ================================================================== CAN1: TWAI
bool can1Send(const CanFrame &f) {
  if (!S.can1Ok) return false;
  twai_message_t m = {};
  m.identifier = f.id;
  m.data_length_code = f.len;
  memcpy(m.data, f.data, f.len);
  bool ok = twai_transmit(&m, 0) == ESP_OK;  // never block the control loop
  ok ? S.canBus[0].tx++ : S.canBus[0].txFail++;
  return ok;
}

static void can1Begin() {
  twai_general_config_t g = TWAI_GENERAL_CONFIG_DEFAULT((gpio_num_t)PIN_CAN1_TX, (gpio_num_t)PIN_CAN1_RX, TWAI_MODE_NORMAL);
  g.tx_queue_len = 16;
  g.rx_queue_len = 32;
  twai_timing_config_t t = TWAI_TIMING_CONFIG_500KBITS();
  twai_filter_config_t f = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  S.can1Ok = twai_driver_install(&g, &t, &f) == ESP_OK && twai_start() == ESP_OK;
}

// ================================================================== CAN2: minimal MCP2515 driver (8 MHz crystal)
enum { MCP_RESET = 0xC0, MCP_READ = 0x03, MCP_WRITE = 0x02, MCP_BITMOD = 0x05, MCP_STATUS = 0xA0,
       MCP_RTS_TX0 = 0x81, MCP_LOAD_TX0 = 0x40, MCP_READ_RX0 = 0x90, MCP_READ_RX1 = 0x94 };
enum { R_CANSTAT = 0x0E, R_CANCTRL = 0x0F, R_CNF3 = 0x28, R_CNF2 = 0x29, R_CNF1 = 0x2A, R_CANINTE = 0x2B,
       R_CANINTF = 0x2C, R_TXB0CTRL = 0x30, R_RXB0CTRL = 0x60, R_RXB1CTRL = 0x70 };
static const SPISettings mcpSpi(8000000, MSBFIRST, SPI_MODE0);

static void mcpWrite(uint8_t reg, uint8_t v) {
  SPI.beginTransaction(mcpSpi);
  digitalWrite(PIN_CAN2_CS, LOW);
  SPI.transfer(MCP_WRITE);
  SPI.transfer(reg);
  SPI.transfer(v);
  digitalWrite(PIN_CAN2_CS, HIGH);
  SPI.endTransaction();
}

static uint8_t mcpRead(uint8_t reg) {
  SPI.beginTransaction(mcpSpi);
  digitalWrite(PIN_CAN2_CS, LOW);
  SPI.transfer(MCP_READ);
  SPI.transfer(reg);
  uint8_t v = SPI.transfer(0);
  digitalWrite(PIN_CAN2_CS, HIGH);
  SPI.endTransaction();
  return v;
}

static void mcpCmd(uint8_t c) {
  SPI.beginTransaction(mcpSpi);
  digitalWrite(PIN_CAN2_CS, LOW);
  SPI.transfer(c);
  digitalWrite(PIN_CAN2_CS, HIGH);
  SPI.endTransaction();
}

static void can2Begin() {
  pinMode(PIN_CAN2_CS, OUTPUT);
  digitalWrite(PIN_CAN2_CS, HIGH);
  pinMode(PIN_CAN2_INT, INPUT);              // 10k pull-up on the board
  mcpCmd(MCP_RESET);
  delay(5);
  // 500 kbit/s from 8 MHz: TQ = 250 ns, 8 TQ per bit (sync 1 + prop 1 + PS1 3 + PS2 3)
  mcpWrite(R_CNF1, 0x00);
  mcpWrite(R_CNF2, 0x90);
  mcpWrite(R_CNF3, 0x02);
  mcpWrite(R_RXB0CTRL, 0x64);                // receive any message, roll over into RXB1
  mcpWrite(R_RXB1CTRL, 0x60);
  mcpWrite(R_CANINTE, 0x03);                 // RX0/RX1 interrupts (INT pin)
  mcpWrite(R_CANCTRL, 0x00);                 // normal mode
  delay(2);
  S.can2Ok = (mcpRead(R_CANSTAT) & 0xE0) == 0x00;
}

bool can2Send(const CanFrame &f) {
  if (!S.can2Ok) return false;
  if (mcpRead(R_TXB0CTRL) & 0x08) { S.canBus[1].txFail++; return false; }   // previous frame still pending (no ACK?)
  S.canBus[1].tx++;
  SPI.beginTransaction(mcpSpi);
  digitalWrite(PIN_CAN2_CS, LOW);
  SPI.transfer(MCP_LOAD_TX0);
  SPI.transfer((uint8_t)(f.id >> 3));
  SPI.transfer((uint8_t)((f.id & 0x07) << 5));
  SPI.transfer(0);
  SPI.transfer(0);
  SPI.transfer(f.len);
  for (int i = 0; i < f.len; i++) SPI.transfer(f.data[i]);
  digitalWrite(PIN_CAN2_CS, HIGH);
  SPI.endTransaction();
  mcpCmd(MCP_RTS_TX0);
  return true;
}

static bool can2Receive(CanFrame &f) {
  if (!S.can2Ok || digitalRead(PIN_CAN2_INT)) return false;      // INT is active low
  SPI.beginTransaction(mcpSpi);
  digitalWrite(PIN_CAN2_CS, LOW);
  SPI.transfer(MCP_STATUS);
  uint8_t st = SPI.transfer(0);
  digitalWrite(PIN_CAN2_CS, HIGH);
  SPI.endTransaction();
  uint8_t cmd = (st & 0x01) ? MCP_READ_RX0 : (st & 0x02) ? MCP_READ_RX1 : 0;
  if (!cmd) { mcpWrite(R_CANINTF, 0x00); return false; }
  SPI.beginTransaction(mcpSpi);
  digitalWrite(PIN_CAN2_CS, LOW);
  SPI.transfer(cmd);                         // reading the buffer clears its flag
  uint8_t sidh = SPI.transfer(0), sidl = SPI.transfer(0);
  SPI.transfer(0);
  SPI.transfer(0);
  uint8_t dlc = SPI.transfer(0) & 0x0F;
  f.len = dlc > 8 ? 8 : dlc;
  for (int i = 0; i < f.len; i++) f.data[i] = SPI.transfer(0);
  digitalWrite(PIN_CAN2_CS, HIGH);
  SPI.endTransaction();
  f.id = ((uint32_t)sidh << 3) | (sidl >> 5);
  return true;
}

// ================================================================== messages
static void put16(uint8_t *b, int at, uint16_t v) { b[at] = v & 0xFF; b[at + 1] = v >> 8; }
static uint16_t kmhRaw(float k) { return (uint16_t)constrain(lroundf(k * 100), 0L, 65535L); }

static void sendBoth(const CanFrame &f);

// ------------------------------------------------------------------ configuration over CAN (CAN_CONFIG.md)
enum CfgOp : uint8_t { OP_GET = 1, OP_SET = 2, OP_SAVE = 3, OP_UNLOCK = 4, OP_FACTORY = 5, OP_INFO = 6 };
static uint32_t canUnlockedAt = 0;            // PIN accepted at this time (0 = locked)
static uint8_t pinFails = 0;
static uint32_t pinLockUntil = 0;
static uint16_t lastStatusRev = 0xFFFF;

static bool canUnlocked() { return canUnlockedAt && millis() - canUnlockedAt < 300000UL; }   // 5 minutes

static void cfgReply(uint8_t op, uint8_t seq, CfgStatus st, uint16_t id, int32_t value) {
  CanFrame r = {0x311, 8, {}};
  r.data[0] = (op & 0x0F) | (st << 4);
  r.data[1] = seq;
  put16(r.data, 2, id);
  for (int i = 0; i < 4; i++) r.data[4 + i] = (value >> (8 * i)) & 0xFF;
  sendBoth(r);
}

static void cfgRequest(const CanFrame &f) {
  if (f.len < 8) return;
  uint8_t op = f.data[0] & 0x0F, seq = f.data[1];
  uint16_t id = f.data[2] | f.data[3] << 8;
  int32_t v = (int32_t)(f.data[4] | f.data[5] << 8 | f.data[6] << 16 | (uint32_t)f.data[7] << 24);
  int32_t out = 0;
  CfgStatus st = CS_OK;
  switch (op) {
    case OP_GET: st = configGet(CFG, id, out); break;
    case OP_INFO: out = CFG.revision | (configDirty ? 1L << 16 : 0) | (configChangeAllowed() ? 1L << 17 : 0) |
                        (canUnlocked() ? 1L << 18 : 0);
      break;
    case OP_UNLOCK:
      if (millis() < pinLockUntil) { st = CS_PIN; break; }
      if (v == CFG.g.pin) { canUnlockedAt = millis() | 1; pinFails = 0; }
      else { st = CS_PIN; if (++pinFails >= 5) { pinLockUntil = millis() + 60000; pinFails = 0; } }
      break;
    case OP_SET: {
      if (!canUnlocked()) { st = CS_PIN; break; }
      if (!configChangeAllowed()) { st = CS_LOCKED; break; }
      PmuConfig c = CFG;
      st = configSet(c, id, v);
      if (st == CS_OK) st = configApply(c);
      if (st == CS_OK) { controlConfigChanged(); configGet(CFG, id, out); }
      break;
    }
    case OP_SAVE: st = !canUnlocked() ? CS_PIN : configSave(); break;
    case OP_FACTORY:
      st = !canUnlocked() ? CS_PIN : configFactoryReset();
      if (st == CS_OK) controlConfigChanged();
      break;
    default: st = CS_UNKNOWN;
  }
  if (st == CS_OK && (op == OP_SET || op == OP_SAVE || op == OP_FACTORY)) canUnlockedAt = millis() | 1;   // keep the session alive
  cfgReply(op, seq, st, id, out);
}

static void cfgStatus() {
  static uint32_t last = 0;
  if (millis() - last < 1000 && CFG.revision == lastStatusRev) return;
  last = millis();
  lastStatusRev = CFG.revision;
  CanFrame r = {0x312, 8, {}};
  put16(r.data, 0, CFG.revision);
  r.data[2] = configDirty | configChangeAllowed() << 1 | canUnlocked() << 2;
  r.data[3] = (uint8_t)CFG_VERSION;
  for (int i = 0; i < 4; i++) r.data[4 + i] = (CFG.crc >> (8 * i)) & 0xFF;
  sendBoth(r);
}

// CAN monitor: remember which IDs other devices send (shown on the dashboard so you can see a device is connected)
static void noteSeen(const CanFrame &f, uint8_t bus) {
  S.canBus[bus].rx++;
  int at = -1, oldest = 0;
  for (int i = 0; i < S.canSeenN; i++) {
    if (S.canSeen[i].id == f.id && S.canSeen[i].bus == bus) { at = i; break; }
    if (S.canSeen[i].lastMs < S.canSeen[oldest].lastMs) oldest = i;
  }
  if (at < 0) {
    at = S.canSeenN < CAN_SEEN_MAX ? S.canSeenN++ : oldest;
    S.canSeen[at].id = f.id; S.canSeen[at].bus = bus; S.canSeen[at].count = 0;
  }
  S.canSeen[at].count++;
  S.canSeen[at].lastMs = millis() | 1;
}

// TEC/REC per the CAN spec: >=96 warning, >=128 error passive. A transmitter that nobody acknowledges ends up error
// passive with TEC stuck near 128, which is the "alone on the bus, or wiring/termination fault" case.
static uint8_t busState(bool ok, bool busOff, uint8_t tec, uint8_t rec) {
  if (!ok) return S.CAN_OFF;
  if (busOff) return S.CAN_BUSOFF;
  if (tec >= 128 || rec >= 128) return S.CAN_NOACK;
  if (tec >= 96 || rec >= 96) return S.CAN_WARN;
  return S.CAN_OK;
}

static void handle(const CanFrame &f) {
  if (f.id == 0x310) { cfgRequest(f); return; }
  if (f.id == 0x303 && f.len >= 4) {          // rev E Dash_Command4: H-bridges
    for (int b = 0; b < 2; b++)
      if (f.data[3] & (1 << b)) controlHBridge(b, f.data[2] & (1 << b), (int8_t)f.data[b]);
  }
  if (f.id == 0x304 && f.len >= 2) {          // rev E Dash_Command5: PWM duty for one output
    int out = f.data[0];
    if (out >= 5 && out <= 18) controlSetPwm(out - 1, f.data[1]);
  }
  if (f.id == 0x305 && f.len >= 1) controlCanButtons(f.data[0]);   // rev F: Driver_Buttons
  if (f.id >= 0x384 && f.id <= 0x387 && f.len >= 8) {   // CAN input module 1: InMod_Volts1-4, 4 inputs each, mV
    int base = (f.id - 0x384) * 4;
    for (int i = 0; i < 4; i++) S.modVolts[base + i] = (f.data[2 * i] | f.data[2 * i + 1] << 8) / 1000.0f;
    S.modLastMs = millis() | 1;
  }
  if (f.id == 0x380 && f.len >= 8) S.modSupplyV = (f.data[5] | f.data[6] << 8) / 1000.0f;   // InMod_Status
  if (f.id == 0x302 && f.len >= 4) {          // Dash_Command3: high-current outputs 17-18, low-side outputs 1-8
    for (int i = 0; i < 2; i++)
      if (f.data[1] & (1 << i)) controlRequest(CH_HC1 + i, f.data[0] & (1 << i));
    for (int i = 0; i < 8; i++)
      if (f.data[3] & (1 << i)) controlRequestLowSide(i, f.data[2] & (1 << i));
  }
  if (f.id == 0x301 && f.len >= 2) {          // Dash_Command2: outputs 9-16
    for (int i = 0; i < 8; i++)
      if (f.data[1] & (1 << i)) controlRequest(CH_RADIO + i, f.data[0] & (1 << i));
  }
  if (f.id == 0x300 && f.len >= 2) {          // Dash_Command
    uint8_t req = f.data[0], mask = f.data[1];
    for (int i = 0; i < 4; i++)
      if (mask & (1 << i)) controlRequest(CH_LIGHTS + i, req & (1 << i));
    if (mask & 0x10) S.fanOverride = req & 0x10;
    if (f.len >= 4) {
      uint16_t lr = f.data[2] | (f.data[3] << 8);
      if (lr >= 2000 && lr <= 7000) S.launchRpm = lr;
    }
  }
}

static void sendBoth(const CanFrame &f) {
  can1Send(f);
  can2Send(f);
}

static int16_t s16c(float v, float scale) { return (int16_t)constrain(lroundf(v * scale), -32768L, 32767L); }
static void put32(uint8_t *b, int at, int32_t v) { for (int i = 0; i < 4; i++) b[at + i] = (v >> (8 * i)) & 0xFF; }

static void transmitRevD(uint32_t now) {
  static uint32_t t10 = 0, t50 = 0, t100 = 0;
  CanFrame f;
  if (now - t10 >= 10) {                     // Chassis_IMU and Chassis_IMU2, 100 Hz
    t10 = now;
    f = {0x210, 8, {}};
    for (int i = 0; i < 3; i++) put16(f.data, i * 2, (uint16_t)s16c(S.acc[i], 1000));   // 0.001 g
    put16(f.data, 6, (uint16_t)s16c(S.gyro[2], 10));                                     // yaw rate, 0.1 deg/s
    sendBoth(f);
    f = {0x211, 8, {}};
    put16(f.data, 0, (uint16_t)s16c(S.gyro[0], 10));
    put16(f.data, 2, (uint16_t)s16c(S.gyro[1], 10));
    put16(f.data, 4, (uint16_t)s16c(isnan(S.imuTempC) ? 0 : S.imuTempC, 100));
    f.data[6] = S.imuOk;
    sendBoth(f);
  }
  if (now - t50 >= 50) {                     // PMU_Analog1/2/3, 20 Hz
    t50 = now;
    for (int m = 0; m < 2; m++) {
      f = {m ? 0x231u : 0x230u, 8, {}};
      for (int i = 0; i < 4; i++) put16(f.data, i * 2, (uint16_t)constrain(lroundf(S.ain[m * 4 + i] * 1000), 0L, 65535L));
      sendBoth(f);
    }
    f = {0x232, 4, {}};
    put16(f.data, 0, (uint16_t)constrain(lroundf(S.sensor5v * 1000), 0L, 65535L));
    f.data[2] = S.adcOk[0] | S.adcOk[1] << 1 | S.adcOk[2] << 2;
    sendBoth(f);
  }
  if (now - t100 >= 100) {                   // GPS and HC/low-side status, 10 Hz
    t100 = now;
    f = {0x220, 8, {}};
    put32(f.data, 0, (int32_t)lround(S.gps.lat * 1e7));
    put32(f.data, 4, (int32_t)lround(S.gps.lon * 1e7));
    sendBoth(f);
    f = {0x221, 8, {}};
    put16(f.data, 0, kmhRaw(S.gps.kmh));
    put16(f.data, 2, (uint16_t)constrain(lroundf(S.gps.headingDeg * 100), 0L, 36000L));
    f.data[4] = S.gps.sats;
    f.data[5] = S.gps.fix | S.gps.ok << 7;
    put16(f.data, 6, (uint16_t)s16c(S.gps.altM, 1));
    sendBoth(f);
    f = {0x107, 8, {}};                      // rev E PMU_Health
    for (int i = 0; i < 2; i++)
      f.data[i] = isnan(S.tempC[i]) ? 0 : (uint8_t)constrain(lroundf(S.tempC[i] + 40), 0L, 255L);
    put16(f.data, 2, (uint16_t)constrain(lroundf(S.vbatIn * 100), 0L, 65535L));
    for (int b = 0; b < 2; b++) f.data[4 + b] = (uint8_t)constrain(lroundf(S.hbAmps[b] * 5), 0L, 255L);
    f.data[6] = S.thermalWarn | S.thermalCut << 1 | S.hbFault[0] << 2 | S.hbFault[1] << 3 | S.hbEnabled[0] << 4 |
                S.hbEnabled[1] << 5 | S.sleeping << 6;
    sendBoth(f);
    f = {0x108, 4, {}};                      // rev E PMU_HBridge_Pullups
    f.data[0] = (uint8_t)S.hbSpeed[0];
    f.data[1] = (uint8_t)S.hbSpeed[1];
    put16(f.data, 2, S.pullups);
    sendBoth(f);
    f = {0x106, 4, {}};                      // PMU_HighSide_LowSide
    f.data[0] = (uint8_t)constrain(lroundf(S.ch[CH_HC1].amps * 5), 0L, 255L);
    f.data[1] = (uint8_t)constrain(lroundf(S.ch[CH_HC2].amps * 5), 0L, 255L);
    f.data[2] = S.ch[CH_HC1].on | S.ch[CH_HC2].on << 1 | S.ch[CH_HC1].fault << 2 | S.ch[CH_HC2].fault << 3;
    f.data[3] = S.lsMask;
    sendBoth(f);
  }
}

static void transmit() {
  static uint32_t t10 = 0, t20 = 0, t50 = 0, t100 = 0;
  static uint8_t ctr100 = 0, ctr201 = 0, ctr101 = 0;
  uint32_t now = millis();
  CanFrame f;
  transmitRevD(now);
  if (now - t10 >= 10) {                     // Chassis_WheelSpeeds (now sent by the PMU)
    t10 = now;
    f = {0x200, 8, {}};
    for (int i = 0; i < 4; i++) put16(f.data, i * 2, kmhRaw(S.wheelKmh[i]));
    sendBoth(f);
  }
  if (now - t20 >= 20) {                     // Chassis_Vehicle
    t20 = now;
    f = {0x201, 8, {}};
    put16(f.data, 0, kmhRaw(S.vehicleKmh));
    put16(f.data, 2, (uint16_t)(int16_t)constrain(lroundf(S.slipPct * 10), -1000L, 10000L));
    f.data[4] = S.sdOk << 1 | 1 << 2;        // logger state in PMU_Inputs; rear sensors fitted
    f.data[7] = ctr201++;
    sendBoth(f);
  }
  if (now - t50 >= 50) {
    t50 = now;
    f = {0x100, 8, {}};                      // PMU_Status
    f.data[0] = S.ignLatched | S.ch[CH_START].on << 1 | S.ch[CH_FAN].on << 2 |
                (S.ch[CH_AUX1].on || S.ch[CH_AUX2].on) << 3 | S.clutch << 4 | S.fanOverride << 5 |
                S.crankLockout << 6 | isnan(S.coolantC) << 7;
    put16(f.data, 1, (uint16_t)constrain(S.rpm, 0, 10000));
    f.data[3] = isnan(S.coolantC) ? 0 : (uint8_t)constrain(lroundf(S.coolantC + 40), 0L, 255L);
    f.data[4] = (uint8_t)constrain(lroundf(S.vbat * 10), 0L, 255L);
    f.data[7] = ctr100++;
    sendBoth(f);
    f = {0x101, 8, {}};                      // PMU_Inputs
    for (int i = 0; i < 7; i++) f.data[0] |= S.in[i] << i;
    f.data[0] |= S.kill << 7;
    f.data[1] = (S.launchArm || S.launchArmCan) | S.launchActive << 1 | S.flatShiftActive << 2 | S.ignLatched << 3 |
                S.shiftLight << 4 | S.sdOk << 5;
    f.data[2] = S.cutMask;
    f.data[3] = (uint8_t)lroundf(S.tpsPct);
    put16(f.data, 4, (uint16_t)S.launchRpm);
    f.data[7] = ctr101++;
    sendBoth(f);
  }
  if (now - t100 >= 100) {
    t100 = now;
    for (int half = 0; half < 2; half++) {   // PMU_Currents (1-8) and PMU_Currents2 (9-16), 0.2 A per bit
      f = {half ? 0x104u : 0x102u, 8, {}};
      for (int i = 0; i < 8; i++) f.data[i] = (uint8_t)constrain(lroundf(S.ch[half * 8 + i].amps * 5), 0L, 255L);
      sendBoth(f);
    }
    for (int half = 0; half < 2; half++) {   // PMU_Outputs (1-8) and PMU_Outputs2 (9-16): byte 0 on, byte 1 fault
      f = {half ? 0x105u : 0x103u, 2, {}};
      for (int i = 0; i < 8; i++) {
        int k = half * 8 + i;
        bool on = (k == CH_IGN || k == CH_INJ) ? S.ignLatched : S.ch[k].on;
        f.data[0] |= on << i;
        f.data[1] |= S.ch[k].fault << i;
      }
      sendBoth(f);
    }
  }
}

void canBegin() {
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, -1);
  can1Begin();
  can2Begin();
}

void canService() {
  CanFrame f;
  if (S.can1Ok) {
    twai_message_t m;
    while (twai_receive(&m, 0) == ESP_OK) {
      f.id = m.identifier;
      f.len = m.data_length_code > 8 ? 8 : m.data_length_code;
      memcpy(f.data, m.data, f.len);
      noteSeen(f, 0);
      handle(f);
    }
    static uint32_t lastCheck = 0;
    if (millis() - lastCheck > 100) {
      lastCheck = millis();
      twai_status_info_t s;
      if (twai_get_status_info(&s) == ESP_OK) {
        if (s.state == TWAI_STATE_BUS_OFF) twai_initiate_recovery();
        else if (s.state == TWAI_STATE_STOPPED) twai_start();
        uint8_t tec = s.tx_error_counter > 255 ? 255 : s.tx_error_counter, rec = s.rx_error_counter > 255 ? 255 : s.rx_error_counter;
        S.canBus[0].tec = tec; S.canBus[0].rec = rec;
        S.canBus[0].state = busState(true, s.state == TWAI_STATE_BUS_OFF || s.state == TWAI_STATE_RECOVERING, tec, rec);
      }
    }
  }
  if (!S.can1Ok) S.canBus[0].state = S.CAN_OFF;
  for (int i = 0; i < 4 && can2Receive(f); i++) { noteSeen(f, 1); handle(f); }
  static uint32_t last2 = 0;
  if (millis() - last2 > 100) {               // MCP2515 TEC 0x1C, REC 0x1D, EFLG 0x2D (bit 5 = bus off)
    last2 = millis();
    if (S.can2Ok) {
      uint8_t tec = mcpRead(0x1C), rec = mcpRead(0x1D), eflg = mcpRead(0x2D);
      S.canBus[1].tec = tec; S.canBus[1].rec = rec;
      S.canBus[1].state = busState(true, eflg & 0x20, tec, rec);
    } else S.canBus[1].state = S.CAN_OFF;
  }
  transmit();
  cfgStatus();
  static uint32_t tMod = 0;                   // InMod_Config: the module's pull-ups follow the PMU's input settings
  if (millis() - tMod >= 200) {
    tMod = millis();
    uint16_t pu = (uint16_t)(S.pullups >> IN_M_FIRST);
    CanFrame m = {0x398, 3, {(uint8_t)(pu & 0xFF), (uint8_t)(pu >> 8), 1}};
    sendBoth(m);
  }
}
