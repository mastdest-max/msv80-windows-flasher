// Configuration storage in flash (ESP32 Preferences / NVS). Two copies: "cfg" (current) and "prev" (the one before).
#include "settings.h"
#include "state.h"
#include <Preferences.h>

static Preferences prefs;

static bool loadKey(const char *key, PmuConfig &c) {
  if (prefs.getBytesLength(key) != sizeof c) return false;
  if (prefs.getBytes(key, &c, sizeof c) != sizeof c) return false;
  if (c.version != CFG_VERSION || c.crc != configCrc(c)) return false;
  PmuConfig t = c;
  return configValidate(t) == nullptr;
}

void configBegin() {
  prefs.begin("pmu", false);
  PmuConfig c;
  if (loadKey("cfg", c) || loadKey("prev", c)) {
    CFG = c;
  } else {
    configDefaults(CFG);                   // first boot, or both copies damaged
  }
  configDirty = false;
  S.launchRpm = CFG.g.launchRpm;
}

CfgStatus configSave() {
  PmuConfig cur;
  if (loadKey("cfg", cur)) prefs.putBytes("prev", &cur, sizeof cur);   // keep the last good copy
  if (prefs.putBytes("cfg", &CFG, sizeof CFG) != sizeof CFG) return CS_FLASH;
  PmuConfig check;
  if (!loadKey("cfg", check) || check.crc != CFG.crc) return CS_FLASH;
  configDirty = false;
  return CS_OK;
}

CfgStatus configFactoryReset() {
  if (!configChangeAllowed()) return CS_LOCKED;
  uint16_t rev = CFG.revision;
  configDefaults(CFG);
  CFG.revision = rev + 1;
  CFG.crc = configCrc(CFG);
  S.launchRpm = CFG.g.launchRpm;
  prefs.remove("prev");
  return configSave();
}
