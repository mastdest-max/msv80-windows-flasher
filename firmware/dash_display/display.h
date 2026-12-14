// Drawing and touch layer. Everything screen-specific lives in display_port.cpp, so a different display or
// library only means rewriting that one file. Colours are RGB565.
#pragma once
#include <Arduino.h>

constexpr uint16_t C_BG = 0x0000, C_FG = 0xFFFF, C_DIM = 0x8410, C_PANEL = 0x18E3, C_LINE = 0x39E7,
                   C_GREEN = 0x07E0, C_DKGREEN = 0x0320, C_RED = 0xF800, C_DKRED = 0x6000, C_AMBER = 0xFD20,
                   C_BLUE = 0x2C5F;

enum Align : uint8_t { AL_LEFT, AL_CENTER, AL_RIGHT };

bool dispBegin();
const char *dispPortName();
void dispClear(uint16_t c);
void dispFillRect(int x, int y, int w, int h, uint16_t c);
void dispRect(int x, int y, int w, int h, uint16_t c);
// Fills the box with bg, then draws the text (built-in 6x8 font scaled by size) vertically centred.
void dispText(int x, int y, int w, int h, const char *s, uint8_t size, uint16_t fg, uint16_t bg, Align a);
// True while the screen is touched, with the point in screen pixels.
bool touchRead(int &x, int &y);
