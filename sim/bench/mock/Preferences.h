#pragma once
#include <Arduino.h>
class Preferences {
 public:
  bool begin(const char *ns, bool ro = false);
  void end() {}
  size_t getBytesLength(const char *key);
  size_t getBytes(const char *key, void *buf, size_t len);
  size_t putBytes(const char *key, const void *buf, size_t len);
  bool remove(const char *key);
 private:
  char ns_[16] = {};
};
