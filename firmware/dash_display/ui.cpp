#include "ui.h"
#include "board.h"
#include "candata.h"
#include "cfgclient.h"
#include "display.h"

// Default output names (rev E). Renamed outputs on the PMU are not sent over CAN, so these stay fixed.
static const char *OUT_NAME[OUT_COUNT] = {"IGN", "INJ", "FAN", "START", "LIGHTS", "AUX1", "AUX2", "DASH", "RADIO",
                                          "AMP", "AUX3", "AUX4", "AUX5", "AUX6", "AUX7", "AUX8", "HC1", "HC2"};

// Settings shown on the screen. Limits here only stop silly taps; the PMU checks every value itself.
struct Item { const char *name; uint16_t id; int32_t step, lo, hi; const char *unit; int32_t val; bool have, dirty; };
static Item items[] = {
    {"Launch rpm", 0x0001, 100, 2000, 7000, "rpm"},
    {"Shift light", 0x0002, 100, 3000, 7500, "rpm"},
    {"Fan stage 1 on", 0x0003, 1, 60, 110, "C"},
    {"Fan stage 1 off", 0x0004, 1, 50, 109, "C"},
    {"Fan stage 2 on (out 17)", 0x0100 + 16 * 16 + 1, 1, 60, 130, "C"},
    {"Fan stage 2 hysteresis", 0x0100 + 16 * 16 + 9, 1, 1, 20, "C"},
    {"Sleep after", 0x0005, 5, 1, 240, "min"},
    {"Board temp warning", 0x0006, 1, 50, 100, "C"},
    {"Tyre circumference", 0x000B, 5, 1500, 2500, "mm"},
};
constexpr int N_ITEMS = sizeof(items) / sizeof(items[0]);

enum Screen : uint8_t { SC_DASH, SC_PIN, SC_SETTINGS };
static Screen screen = SC_DASH;
static bool full = true;                       // redraw everything on the next pass
static char msg[48] = "";
static uint32_t msgUntil = 0;
static char pinBuf[5] = "";
enum Job : uint8_t { J_NONE, J_UNLOCK, J_GET, J_SET, J_SAVE };
static Job job = J_NONE;
static int jobItem = -1;
static bool saveWanted = false;

// ---- small redraw cache: a box is only redrawn when its text or colour changes (no flicker)
struct Slot { char text[24]; uint16_t fg, bg; };
static Slot slots[64];
static void box(int slot, int x, int y, int w, int h, const char *s, uint8_t size, uint16_t fg, uint16_t bg,
                Align a = AL_CENTER) {
  Slot &c = slots[slot];
  if (!full && c.fg == fg && c.bg == bg && strncmp(c.text, s, sizeof(c.text) - 1) == 0) return;
  strncpy(c.text, s, sizeof(c.text) - 1); c.text[sizeof(c.text) - 1] = 0; c.fg = fg; c.bg = bg;
  dispText(x, y, w, h, s, size, fg, bg, a);
}
static bool inside(int tx, int ty, int x, int y, int w, int h) { return tx >= x && tx < x + w && ty >= y && ty < y + h; }
static void say(const char *s, uint32_t ms = 3000) { strncpy(msg, s, sizeof(msg) - 1); msgUntil = millis() + ms; }
static void go(Screen s) { screen = s; full = true; dispClear(C_BG); }
static bool fresh(uint32_t t) { return t && millis() - t < DATA_TIMEOUT_MS; }
static void fmt(char *b, size_t n, float v, int dec, bool ok) {
  if (!ok || isnan(v)) snprintf(b, n, "--"); else snprintf(b, n, "%.*f", dec, v);
}

// ---------------------------------------------------------------- dash
static void drawDash() {
  char b[24];
  bool live = fresh(D.lastStatusMs);
  if (full) {
    dispFillRect(0, 0, SCREEN_W, 44, C_PANEL);
    dispText(12, 0, 200, 44, "M50 PMU", 3, C_FG, C_PANEL, AL_LEFT);
    dispText(20, 56, 460, 24, "RPM", 2, C_DIM, C_BG, AL_LEFT);
  }
  // status flags
  box(0, 220, 6, 70, 32, "IGN", 2, D.ign ? C_BG : C_DIM, D.ign ? C_GREEN : C_PANEL);
  box(1, 296, 6, 90, 32, "LAUNCH", 2, D.launch ? C_BG : C_DIM, D.launch ? C_AMBER : C_PANEL);
  box(2, 392, 6, 70, 32, "FLAT", 2, D.flat ? C_BG : C_DIM, D.flat ? C_AMBER : C_PANEL);
  box(3, 468, 6, 70, 32, "KILL", 2, D.kill ? C_FG : C_DIM, D.kill ? C_RED : C_PANEL);
  const char *th = D.thermalCut ? "HOT!" : D.thermalWarn ? "WARM" : "TEMP";
  box(4, 544, 6, 70, 32, th, 2, (D.thermalCut || D.thermalWarn) ? C_BG : C_DIM,
      D.thermalCut ? C_RED : D.thermalWarn ? C_AMBER : C_PANEL);
  box(5, 680, 0, 120, 44, "SETUP", 3, C_FG, C_BLUE);

  // rpm
  if (live) snprintf(b, sizeof(b), "%d", D.rpm); else snprintf(b, sizeof(b), "NO CAN");
  box(6, 20, 80, 460, 120, b, live ? 12 : 8, live ? C_FG : C_RED, C_BG, AL_LEFT);

  // tiles: label + value
  struct T { const char *label; float v; int dec; bool ok; const char *unit; uint16_t warn; };
  bool ch = fresh(D.lastChassisMs);
  float bt = isnan(D.tempBoard[0]) ? D.tempBoard[1] : isnan(D.tempBoard[1]) ? D.tempBoard[0] : max(D.tempBoard[0], D.tempBoard[1]);
  T t[8] = {
      {"Speed km/h", D.kmh, 0, ch, "", 0},
      {"Coolant C", D.coolantC, 0, live, "", (uint16_t)(D.coolantC >= 105 ? C_RED : D.coolantC >= 100 ? C_AMBER : 0)},
      {"Battery V", D.vbat, 1, live, "", (uint16_t)(D.vbat < 11.8f && live ? C_AMBER : 0)},
      {"Throttle %", D.tpsPct, 0, live, "", 0},
      {"Board C", bt, 0, live, "", (uint16_t)(D.thermalWarn ? C_AMBER : 0)},
      {"Slip %", D.slipPct, 0, ch, "", 0},
      {"Lat g", D.accY, 2, ch, "", 0},
      {"GPS sats", (float)D.gpsSats, 0, ch, "", 0},
  };
  for (int i = 0; i < 8; i++) {
    int x = 500 + (i % 2) * 150, y = 56 + (i / 2) * 76;
    if (full) dispText(x, y, 142, 22, t[i].label, 2, C_DIM, C_PANEL, AL_LEFT);
    fmt(b, sizeof(b), t[i].v, t[i].dec, t[i].ok);
    box(8 + i, x, y + 22, 142, 46, b, 4, t[i].warn ? C_BG : C_FG, t[i].warn ? t[i].warn : C_PANEL);
  }

  // outputs: 2 rows of 9
  for (int k = 0; k < OUT_COUNT; k++) {
    int x = 8 + (k % 9) * 88, y = 372 + (k / 9) * 54;
    uint16_t bg = D.fault[k] ? C_RED : D.on[k] ? C_DKGREEN : C_PANEL;
    if (live && D.on[k]) snprintf(b, sizeof(b), "%d %s %.0fA", k + 1, OUT_NAME[k], D.amps[k]);
    else snprintf(b, sizeof(b), "%d %s", k + 1, OUT_NAME[k]);
    box(20 + k, x, y, 84, 50, b, 1, D.on[k] || D.fault[k] ? C_FG : C_DIM, bg);
  }
  const char *m = millis() < msgUntil ? msg : "";
  box(40, 20, 210, 460, 30, m, 2, C_AMBER, C_BG, AL_LEFT);
  full = false;
}

static void tapDash(int x, int y) {
  if (!inside(x, y, 680, 0, 120, 44)) return;
  if (!fresh(D.lastCfgMs)) { say("No reply from the PMU"); return; }
  if (!D.cfgAllowed) { say("Locked: engine running or car moving"); return; }
  pinBuf[0] = 0;
  go(SC_PIN);
}

// ---------------------------------------------------------------- PIN keypad
static const char *KEYS[12] = {"1", "2", "3", "4", "5", "6", "7", "8", "9", "DEL", "0", "OK"};
static void drawPin() {
  char b[24];
  if (full) {
    dispText(0, 0, SCREEN_W, 50, "Enter PIN", 3, C_FG, C_PANEL, AL_CENTER);
    for (int i = 0; i < 12; i++) dispText(250 + (i % 3) * 102, 130 + (i / 3) * 80, 96, 72, KEYS[i], 3, C_FG, C_PANEL, AL_CENTER);
    dispText(20, 410, 160, 60, "BACK", 3, C_FG, C_PANEL, AL_CENTER);
  }
  size_t n = strlen(pinBuf);
  for (size_t i = 0; i < 4; i++) b[i] = i < n ? '*' : '_';
  b[4] = 0;
  box(41, 250, 60, 300, 60, b, 5, C_FG, C_BG);
  box(42, 0, 450, SCREEN_W, 30, job == J_UNLOCK ? "Checking..." : (millis() < msgUntil ? msg : ""), 2, C_AMBER, C_BG);
  full = false;
}

static void tapPin(int x, int y) {
  if (inside(x, y, 20, 410, 160, 60)) { go(SC_DASH); return; }
  for (int i = 0; i < 12; i++) {
    if (!inside(x, y, 250 + (i % 3) * 102, 130 + (i / 3) * 80, 96, 72)) continue;
    size_t n = strlen(pinBuf);
    if (i == 9) { if (n) pinBuf[n - 1] = 0; }
    else if (i == 11) {
      if (n == 4 && job == J_NONE && cfgUnlock((uint16_t)atoi(pinBuf))) job = J_UNLOCK;
    } else if (n < 4) { pinBuf[n] = KEYS[i][0]; pinBuf[n + 1] = 0; }
  }
}

// ---------------------------------------------------------------- settings
static int rowY(int i) { return 56 + i * 41; }
static void drawSettings() {
  char b[24];
  if (full) {
    dispText(0, 0, SCREEN_W, 50, "Settings (engine stopped only)", 3, C_FG, C_PANEL, AL_CENTER);
    for (int i = 0; i < N_ITEMS; i++) {
      dispText(10, rowY(i), 360, 37, items[i].name, 2, C_FG, C_BG, AL_LEFT);
      dispText(600, rowY(i), 90, 37, "-", 3, C_FG, C_PANEL, AL_CENTER);
      dispText(700, rowY(i), 90, 37, "+", 3, C_FG, C_PANEL, AL_CENTER);
    }
    dispText(10, 430, 160, 46, "BACK", 3, C_FG, C_PANEL, AL_CENTER);
    dispText(630, 430, 160, 46, "SAVE", 3, C_BG, C_GREEN, AL_CENTER);
  }
  for (int i = 0; i < N_ITEMS; i++) {
    if (items[i].have) snprintf(b, sizeof(b), "%ld %s", (long)items[i].val, items[i].unit); else snprintf(b, sizeof(b), "...");
    box(43 + i, 380, rowY(i), 210, 37, b, 2, items[i].dirty ? C_AMBER : C_FG, C_BG, AL_RIGHT);
  }
  const char *m = millis() < msgUntil ? msg : D.cfgDirty ? "Applied, not saved yet" : "";
  box(60, 180, 430, 440, 46, m, 2, C_AMBER, C_BG);
  full = false;
}

static void tapSettings(int x, int y) {
  if (inside(x, y, 10, 430, 160, 46)) { go(SC_DASH); return; }
  if (inside(x, y, 630, 430, 160, 46)) { saveWanted = true; say("Saving..."); return; }
  for (int i = 0; i < N_ITEMS; i++) {
    Item &it = items[i];
    if (!it.have) continue;
    int d = inside(x, y, 600, rowY(i), 90, 37) ? -1 : inside(x, y, 700, rowY(i), 90, 37) ? 1 : 0;
    if (!d) continue;
    it.val = constrain(it.val + d * it.step, it.lo, it.hi);
    it.dirty = true;
  }
}

// ---------------------------------------------------------------- config jobs (one request at a time)
static void startFetch() { for (int i = 0; i < N_ITEMS; i++) { items[i].have = false; items[i].dirty = false; } }

static void runJobs() {
  if (job != J_NONE) {
    int32_t v;
    CfgResult r = cfgResult(&v);
    if (r == CR_PENDING) return;
    Job j = job; job = J_NONE;
    if (r == CR_TIMEOUT) { say("No reply from the PMU"); if (j == J_UNLOCK) return; }
    switch (j) {
      case J_UNLOCK:
        if (r == CR_OK) { startFetch(); go(SC_SETTINGS); }
        else { pinBuf[0] = 0; say(r == CR_PIN ? "Wrong PIN (5 tries, then 60 s wait)" : "Locked: engine running or car moving"); }
        return;
      case J_GET:
        if (r == CR_OK) { items[jobItem].val = v; items[jobItem].have = true; }
        else if (r != CR_TIMEOUT) { items[jobItem].have = true; items[jobItem].val = 0; say("Value not available"); }
        return;
      case J_SET:
        if (r == CR_OK) items[jobItem].dirty = false;
        else {
          say(r == CR_RANGE ? "Out of range: value reset" : r == CR_PIN ? "PIN timed out" : "Refused: engine running?");
          items[jobItem].have = false; items[jobItem].dirty = false;    // fetch the PMU's value again
          if (r == CR_PIN) { pinBuf[0] = 0; go(SC_PIN); }
        }
        return;
      case J_SAVE:
        say(r == CR_OK ? "Saved to the PMU's memory" : r == CR_PIN ? "PIN timed out" : "Save failed");
        if (r == CR_PIN) { pinBuf[0] = 0; go(SC_PIN); }
        return;
      default: return;
    }
  }
  if (screen != SC_SETTINGS) return;
  for (int i = 0; i < N_ITEMS; i++)
    if (items[i].dirty) { if (cfgSet(items[i].id, items[i].val)) { job = J_SET; jobItem = i; } return; }
  for (int i = 0; i < N_ITEMS; i++)
    if (!items[i].have) { if (cfgGet(items[i].id)) { job = J_GET; jobItem = i; } return; }
  if (saveWanted) { saveWanted = false; if (cfgSave()) job = J_SAVE; }
}

// ---------------------------------------------------------------- main
void uiBegin() { go(SC_DASH); }

void uiUpdate() {
  // Leave the settings as soon as the engine starts or the car moves; the PMU refuses changes then anyway.
  if (screen != SC_DASH && fresh(D.lastCfgMs) && !D.cfgAllowed) { go(SC_DASH); say("Engine running: settings closed"); }

  static bool wasDown = false;
  int x, y;
  bool down = touchRead(x, y);
  if (down && !wasDown) {
    if (screen == SC_DASH) tapDash(x, y);
    else if (screen == SC_PIN) tapPin(x, y);
    else tapSettings(x, y);
  }
  wasDown = down;

  runJobs();

  static uint32_t lastDraw = 0;
  if (!full && millis() - lastDraw < 100) return;     // 10 redraw passes a second
  lastDraw = millis();
  if (screen == SC_DASH) drawDash();
  else if (screen == SC_PIN) drawPin();
  else drawSettings();
}
