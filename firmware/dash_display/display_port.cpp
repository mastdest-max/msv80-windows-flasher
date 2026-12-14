// Display port for the Sunton ESP32-8048S043C (800x480 RGB panel + GT911 touch).
// Uses Arduino_GFX (library "GFX Library for Arduino", tested API 1.4/1.5) and TAMC_GT911 when they are installed.
// Without them it builds a serial stand-in, so the CAN, data and config logic can still be compiled and bench-tested:
// type "t 400 240" in the serial monitor to tap the screen at x=400, y=240, and "v" to print what would be drawn.
#include "display.h"
#include "board.h"

#if __has_include(<Arduino_GFX_Library.h>)
#include <Arduino_GFX_Library.h>
#define HAVE_GFX 1
// Pin map of the ESP32-8048S043C. CHECK against your board's documentation: other 4.3" boards differ.
static Arduino_ESP32RGBPanel *panel = new Arduino_ESP32RGBPanel(
    40 /*DE*/, 41 /*VSYNC*/, 39 /*HSYNC*/, 42 /*PCLK*/,
    45, 48, 47, 21, 14 /*R0-R4*/, 5, 6, 7, 15, 16, 4 /*G0-G5*/, 8, 3, 46, 9, 1 /*B0-B4*/,
    0, 8, 4, 8 /*hsync pol, fp, pw, bp*/, 0, 8, 4, 8 /*vsync pol, fp, pw, bp*/, 1 /*pclk neg*/, 16000000);
static Arduino_RGB_Display *gfx = new Arduino_RGB_Display(SCREEN_W, SCREEN_H, panel, 0, true);
constexpr int PIN_BACKLIGHT = 2;
#else
#define HAVE_GFX 0
static bool verbose = false;
#endif

#if __has_include(<TAMC_GT911.h>)
#include <TAMC_GT911.h>
#define HAVE_TOUCH 1
static TAMC_GT911 tp(19 /*SDA*/, 20 /*SCL*/, -1 /*INT*/, 38 /*RST*/, SCREEN_W, SCREEN_H);
#else
#define HAVE_TOUCH 0
#endif

static int tapX = -1, tapY = -1;
static uint32_t tapUntil = 0;

const char *dispPortName() {
  return HAVE_GFX ? (HAVE_TOUCH ? "Arduino_GFX + GT911" : "Arduino_GFX, no touch library") : "serial stand-in";
}

bool dispBegin() {
#if HAVE_GFX
  if (!gfx->begin()) return false;
  pinMode(PIN_BACKLIGHT, OUTPUT);
  digitalWrite(PIN_BACKLIGHT, HIGH);
  gfx->fillScreen(C_BG);
#endif
#if HAVE_TOUCH
  tp.begin();
  tp.setRotation(ROTATION_NORMAL);
#endif
  return true;
}

void dispClear(uint16_t c) {
#if HAVE_GFX
  gfx->fillScreen(c);
#else
  if (verbose) Serial.println("[clear]");
#endif
}

void dispFillRect(int x, int y, int w, int h, uint16_t c) {
#if HAVE_GFX
  gfx->fillRect(x, y, w, h, c);
#endif
}

void dispRect(int x, int y, int w, int h, uint16_t c) {
#if HAVE_GFX
  gfx->drawRect(x, y, w, h, c);
#endif
}

void dispText(int x, int y, int w, int h, const char *s, uint8_t size, uint16_t fg, uint16_t bg, Align a) {
  int tw = (int)strlen(s) * 6 * size, th = 8 * size;
  int tx = a == AL_LEFT ? x + 6 : a == AL_CENTER ? x + (w - tw) / 2 : x + w - tw - 6;
  int ty = y + (h - th) / 2;
#if HAVE_GFX
  gfx->fillRect(x, y, w, h, bg);
  gfx->setTextSize(size);
  gfx->setTextColor(fg);
  gfx->setCursor(tx, ty);
  gfx->print(s);
#else
  (void)tx; (void)ty; (void)fg; (void)bg;
  if (verbose) Serial.printf("[%d,%d] %s\n", x, y, s);
#endif
}

bool touchRead(int &x, int &y) {
#if HAVE_TOUCH
  tp.read();
  if (tp.isTouched) { x = tp.points[0].x; y = tp.points[0].y; return true; }
#endif
  // Serial taps work on every port (handy for bench tests): "t x y", "v" toggles the text log.
  static char line[24];
  static uint8_t n = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      line[n] = 0;
      int tx, ty;
      if (sscanf(line, "t %d %d", &tx, &ty) == 2) { tapX = tx; tapY = ty; tapUntil = millis() + 120; }
#if !HAVE_GFX
      else if (line[0] == 'v') { verbose = !verbose; Serial.printf("text log %s\n", verbose ? "on" : "off"); }
#endif
      n = 0;
    } else if (n < sizeof(line) - 1) line[n++] = c;
  }
  if (tapX >= 0 && millis() < tapUntil) { x = tapX; y = tapY; return true; }
  tapX = -1;
  return false;
}
