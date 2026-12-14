#pragma once
#include <Arduino.h>
#define MSBFIRST 1
#define SPI_MODE0 0
struct SPISettings {
  constexpr SPISettings(uint32_t c = 1000000, uint8_t o = MSBFIRST, uint8_t m = SPI_MODE0) : clock(c), order(o), mode(m) {}
  uint32_t clock; uint8_t order, mode;
};
class SPIClass {
 public:
  void begin(int sck, int miso, int mosi, int ss);
  void beginTransaction(const SPISettings &s);
  uint8_t transfer(uint8_t b);
  void endTransaction();
};
extern SPIClass SPI;
