// Virtual PMU rev F board: register-level chip models, the car around it, and the simulated clock.
// The firmware runs unmodified in a shared library (libfw.so); every Arduino / ESP-IDF call it makes lands here.
#pragma once
#include <stdint.h>
#include <string>
#include <vector>
#include <deque>
#include <map>
#include <functional>

// ------------------------------------------------------------------ clock
extern uint64_t simUs;
void advance(uint64_t us);            // moves time, firing tach / wheel-speed edges on the way

// ------------------------------------------------------------------ chips
struct I2CDev {
  virtual ~I2CDev() {}
  virtual void write(const uint8_t *b, int n) = 0;
  virtual uint8_t read() = 0;
  virtual void powerOnReset() = 0;
};

struct Pca9555 : I2CDev {
  uint8_t out[2], cfg[2], pol[2], ptr;
  std::function<int(int port, int bit)> ext;   // level of an input pin from the board (1 = high)
  void powerOnReset() override { out[0] = out[1] = cfg[0] = cfg[1] = 0xFF; pol[0] = pol[1] = 0; ptr = 0; }
  bool isOut(int port, int bit) const { return !(cfg[port] >> bit & 1); }
  // level on the pin: driven when it is an output, else what the board puts there
  int level(int port, int bit) const { return isOut(port, bit) ? (out[port] >> bit & 1) : (ext ? ext(port, bit) : 1); }
  // level when an undriven pin is pulled down on the board (most control nets)
  int drivenOr0(int port, int bit) const { return isOut(port, bit) ? (out[port] >> bit & 1) : 0; }
  void write(const uint8_t *b, int n) override;
  uint8_t read() override;
};

struct Pca9685 : I2CDev {
  uint8_t reg[256], ptr;
  void powerOnReset() override;
  void write(const uint8_t *b, int n) override;
  uint8_t read() override { return reg[ptr]; }
  bool autoInc() const { return reg[0] & 0x20; }
  bool asleep() const { return reg[0] & 0x10; }
  double duty(int led) const;          // 0..1 at the pin with OE active
};

struct Ads1115 : I2CDev {
  uint16_t config, conv;
  uint8_t ptr;
  std::vector<uint8_t> rx;
  int rpos;
  std::function<double(int ch)> volts;  // single-ended input volts, channel 0-3
  int conversions = 0;
  void powerOnReset() override { config = 0x8583; conv = 0; ptr = 0; rx.clear(); rpos = 0; }
  void write(const uint8_t *b, int n) override;
  uint8_t read() override;
};

struct Lsm6dsl : I2CDev {
  uint8_t reg[128], ptr;
  double accG[3] = {0, 0, 1}, gyroDps[3] = {0, 0, 0};
  void powerOnReset() override;
  void write(const uint8_t *b, int n) override;
  uint8_t read() override;
};

struct UbloxDdc : I2CDev {
  uint8_t ptr;
  std::deque<uint8_t> out;               // bytes waiting for the host
  std::vector<uint8_t> in;               // bytes from the host (UBX parser)
  bool pvtEnabled = false;
  int valsetOk = 0, badMsgs = 0;
  uint64_t nextPvtUs = 0, nextNmeaUs = 0;
  double lat = 50.8, lon = 5.9, kmh = 0, heading = 90;
  void powerOnReset() override { ptr = 0xFF; out.clear(); in.clear(); pvtEnabled = false; nextPvtUs = nextNmeaUs = 0; }
  void write(const uint8_t *b, int n) override;
  uint8_t read() override;
  void tick();                           // queue NMEA (default) or NAV-PVT (configured)
  void parseHost();
};

struct Mcp2515 {
  uint8_t reg[128];
  bool cs = false;
  std::vector<uint8_t> tr;               // bytes of the current SPI transaction
  int rxLoad = -1;
  std::deque<std::vector<uint8_t>> rxq;  // frames waiting on the bus for the PMU (id, len, data...)
  void powerOnReset();
  uint8_t transfer(uint8_t mosi);
  void csHigh();
  bool intLow() const { return (reg[0x2C] & reg[0x2B] & 0x03) != 0; }
  void loadRx();
};

// ------------------------------------------------------------------ the board and the car
enum InKind { IN_OPEN, IN_GND, IN_VOLT, IN_RES };
struct InSrc { InKind kind = IN_OPEN; double v = 0; };

struct CanRec { double t; int bus; uint32_t id; int len; uint8_t d[8]; };

struct Board {
  // supply and environment
  double vbat = 13.8;
  bool usb = false;
  double temp1 = 35, temp2 = 35;          // board temperatures (MCP9700s)
  // driver controls (switches to ground on J20)
  bool killSw = false, startSw = false, clutchSw = false, launchSw = false, fanSw = false;
  InSrc in[7];                            // IN1..IN7 extra sources (IN4 TPS, IN5 coolant set by the engine model)
  double ain[8] = {};                     // sensor inputs: volts from the sensor, <0 = open
  bool r3053Fitted = true;                // coolant 2.2k pull-up (fitted on rev F)
  double coolantC = 85;
  bool coolantOpen = false;
  double tpsV = 0.6;
  // loads, ohms (0 = nothing connected)
  double loadOhm[18] = {};
  double hbOhm[2] = {};
  // engine
  enum { ENG_OFF, ENG_CRANK, ENG_RUN } eng = ENG_OFF;
  double rpm = 0;
  double crankToStartMs = 700;           // <0: never starts
  double crankMs = 0;
  bool wot = false;                       // driver at full throttle
  double idleRpm = 850, freeRpm = 6500;
  int firing = 6;                         // cylinders actually injecting (from the cut MOSFETs)
  double wheelKmh[4] = {};
  // hardware state that survives an ESP32 reset
  bool tachLost = false;                  // DME tach wire disconnected
  bool latchQ = false;
  bool supplyOn = false;
  // chips
  Pca9555 u3, u4, u14, u15;
  Pca9685 pca;
  Ads1115 u51, u52, u53, u54;
  Lsm6dsl imu;
  UbloxDdc gps;
  Mcp2515 mcp;
  // ESP32 pins
  uint8_t pinModeV[64] = {}, pinOut[64] = {};
  int fanPwm = -1;                        // analogWrite duty on output 3, -1 = digital
  double speedoHz = 0;
  // records
  std::vector<CanRec> can;
  std::deque<CanRec> can1Rx;              // frames for the PMU on CAN1
  int denMultiple = 0, pullupGateHigh = 0, i2cNack = 0, adcReads = 0;
  uint64_t lastWdtUs = 0, maxWdtGapUs = 0, wdtResets = 0;
  int espBoots = 0, setGlitches = 0;
  std::vector<std::string> events;

  void powerOnReset();                    // logic supply came on: every chip at its reset state
  bool killAct() const { return killSw; } // KILL_N low -> Q1 -> KILL_ACT high (hardware, no firmware)
  int u4ext(int port, int bit) const;
  double inPinVolts(int i) const;         // IN1..7 connector node
  double senVolts(int i) const { double v = inPinVolts(i) * 4.7 / 26.7; return v > 3.6 ? 3.6 : v; }
  bool pullupOn(int n) const;             // n = 0..14
  double ainNode(int i) const;
  double output(int k) const;             // 0..1 drive of output k (0-based), from the chips' pins
  bool den(int k) const;
  double loadAmps(int k) const;
  double isBusVolts();                    // shared PROFET sense, at the ESP32 pin
  double hcSenseVolts(int k) const;       // k = 16, 17
  double hbMotorVolts(int b) const;
  double hbSenseVolts(int b) const;
  uint8_t cutPhysical() const;            // bit n = cylinder n+1 injector disabled by its MOSFET
  bool shiftOut() const { return u3.drivenOr0(1, 6); }
  uint8_t lowSide() const { uint8_t m = 0; for (int i = 0; i < 8; i++) m |= u15.drivenOr0(0, i) << i; return m; }
  bool pwrHold() const { return u14.drivenOr0(0, 4); }
  bool wantSupply() const;                // BUCK_OFF low?
  double ntcOhm() const;
};
extern Board B;

// ------------------------------------------------------------------ firmware lifecycle
bool fwBuildLoad(const std::string &soPath);   // dlopen a fresh copy (fresh statics) and run setup()
void fwUnload();
bool fwRunning();
void fwLoop();
struct State;
struct PmuConfig;
State *fwState();
PmuConfig *fwCfg();
void flashErase();
void *fwSym(const char *name);
