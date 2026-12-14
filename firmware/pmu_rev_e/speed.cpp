#include "speed.h"
#include "settings.h"

// Period timing: each ISR adds the time since the previous edge; the main loop averages.
struct Edge { volatile uint32_t last = 0, sum = 0, cnt = 0; };
static Edge tach, wheel[4];
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static float tachPeriod = 0, wheelPeriod[4] = {};
constexpr uint32_t MIN_PERIOD_US = 100, TIMEOUT_US = 250000;

static inline void IRAM_ATTR edge(Edge &e) {
  uint32_t t = micros(), d = t - e.last;
  if (d < MIN_PERIOD_US) return;            // electrical noise
  e.last = t;
  if (d < TIMEOUT_US) { e.sum = e.sum + d; e.cnt = e.cnt + 1; }
}
static void IRAM_ATTR isrTach() { portENTER_CRITICAL_ISR(&mux); edge(tach); portEXIT_CRITICAL_ISR(&mux); }
static void IRAM_ATTR isrW0() { portENTER_CRITICAL_ISR(&mux); edge(wheel[0]); portEXIT_CRITICAL_ISR(&mux); }
static void IRAM_ATTR isrW1() { portENTER_CRITICAL_ISR(&mux); edge(wheel[1]); portEXIT_CRITICAL_ISR(&mux); }
static void IRAM_ATTR isrW2() { portENTER_CRITICAL_ISR(&mux); edge(wheel[2]); portEXIT_CRITICAL_ISR(&mux); }
static void IRAM_ATTR isrW3() { portENTER_CRITICAL_ISR(&mux); edge(wheel[3]); portEXIT_CRITICAL_ISR(&mux); }

void speedBegin() {
  pinMode(PIN_TACH, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_TACH), isrTach, FALLING);
  void (*isr[4])() = {isrW0, isrW1, isrW2, isrW3};
  for (int i = 0; i < 4; i++) {
    pinMode(PIN_WS[i], INPUT);              // 4.7k pull-ups on the board
    attachInterrupt(digitalPinToInterrupt(PIN_WS[i]), isr[i], FALLING);
  }
  ledcAttach(PIN_SPEEDO, 100, 14);
  ledcWrite(PIN_SPEEDO, 0);
}

// Average period over the last window; decays smoothly when edges stop arriving.
static float update(Edge &e, float &period) {
  portENTER_CRITICAL(&mux);
  uint32_t s = e.sum, c = e.cnt, last = e.last;
  e.sum = 0;
  e.cnt = 0;
  portEXIT_CRITICAL(&mux);
  uint32_t since = micros() - last;
  if (c) period = (float)s / c;
  else if (since > TIMEOUT_US) period = 0;
  else if (period > 0 && since > period) period = since;
  return period;
}

void speedUpdate() {
  float p = update(tach, tachPeriod);
  S.rpm = p > 0 ? (int)(60.0e6f / (p * CFG.g.tachPpr)) : 0;
  for (int i = 0; i < 4; i++) {
    float wp = update(wheel[i], wheelPeriod[i]);
    S.wheelKmh[i] = wp > 0 ? (CFG.g.tireMm / 1000.0f / WHEEL_TEETH) / (wp * 1e-6f) * 3.6f : 0.0f;
  }
  S.vehicleKmh = (S.wheelKmh[0] + S.wheelKmh[1]) / 2;   // front wheels: not driven, true ground speed
  float rear = (S.wheelKmh[2] + S.wheelKmh[3]) / 2;
  S.slipPct = S.vehicleKmh > 3 ? (rear - S.vehicleKmh) / S.vehicleKmh * 100.0f : 0.0f;
}

void speedoOutput(float kmh) {
  static float lastHz = -1;
  float hz = kmh * SPEEDO_HZ_PER_KMH;
  if (fabsf(hz - lastHz) < 0.5f) return;
  lastHz = hz;
  if (hz < 5.0f) { ledcWrite(PIN_SPEEDO, 0); return; }    // below the lowest LEDC frequency
  if (hz > 4800.0f) hz = 4800.0f;
  ledcChangeFrequency(PIN_SPEEDO, (uint32_t)hz, 14);
  ledcWrite(PIN_SPEEDO, 1 << 13);                          // 50 % duty
}

uint32_t tachLastEdgeUs() { return tach.last; }
