// Parity driver, firmware side: runs a scenario script through the REAL control.cpp and settings_core.cpp
// (fake hardware as in ../test.cpp) and prints every output state. js_side.js prints the same from the preview's
// port (preview/pmu_logic.js); run.sh compares the two.
#include "control.h"
#include "io.h"
#include "speed.h"
#include "settings.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <vector>
State S; uint32_t g_ms = 1000;
void ioSetChannel(int ch, bool on) { if (S.kill) on = false; S.ch[ch].on = on; }
void ioIgnitionSet() { if (!S.kill) S.ignLatched = true; }   // the hardware latch
void ioIgnitionClear() { S.ignLatched = false; }
void ioSetCutMask(uint8_t m) { S.cutMask = m; }
void ioSetShiftLight(bool on) { S.shiftLight = on; }
void ioSetLowSide(uint8_t m) { if (S.kill) m = 0; S.lsMask = m; }
void ioPowerHold(bool) {}
void ioSetPullups(uint64_t m) { S.pullups = m; }
void ioHBridge(int b, bool en, int8_t sp) { S.hbEnabled[b] = en; S.hbSpeed[b] = en ? sp : 0; }
void speedoOutput(float) {}
uint32_t tachLastEdgeUs() { return S.rpm > 0 ? micros() : 0; }
static std::string urldec(const std::string &s) {
  std::string o;
  for (size_t i = 0; i < s.size(); i++) {
    if (s[i] == '+') o += ' ';
    else if (s[i] == '%' && i + 2 < s.size()) { o += (char)strtol(s.substr(i + 1, 2).c_str(), nullptr, 16); i += 2; }
    else o += s[i];
  }
  return o;
}
// copy of webconfig.inc cfgPostHandler after the PIN / lock checks (WebServer can't be built on the PC)
static std::string post(const std::vector<std::pair<std::string, std::string>> &args) {
  if (!configChangeAllowed()) return "error engine running or car moving";
  PmuConfig c = CFG;
  for (int pass = 0; pass < 2; pass++)
    for (auto &a : args) {
      const std::string &n = a.first;
      if (n.size() < 2 || n[0] != 'p' || n == "pin") continue;
      uint16_t id = (uint16_t)atol(n.c_str() + 1);
      bool isSource = id >= 0x0100 && id < 0x0400 && (id & 15) == 0;
      if ((pass == 0) == isSource) continue;
      if (id == 0x000D && a.second.empty()) continue;
      if (id >= 0x0100 && id < 0x0100 + CH_LIGHTS * 16 && (id & 15) != 4) continue;
      if (configSet(c, id, atol(a.second.c_str())) != CS_OK) return "error value " + std::to_string(id) + " out of range";
    }
  for (auto &a : args) {
    int k;
    if (sscanf(a.first.c_str(), "no%d", &k) == 1 && k >= 0 && k < CH_COUNT) { strncpy(c.out[k].name, a.second.c_str(), CFG_NAME_LEN - 1); c.out[k].name[CFG_NAME_LEN - 1] = 0; }
  }
  const char *why = configValidate(c);
  if (why) return std::string("error ") + why;
  if (configApply(c) != CS_OK) return "error invalid";
  controlConfigChanged();
  return "ok";
}
int main(int argc, char **argv) {
  configDefaults(CFG);
  controlBegin();
  S.coolantC = 25; S.tempC[0] = S.tempC[1] = 25;
  FILE *f = fopen(argv[1], "r");
  char line[4096];
  while (fgets(line, sizeof line, f)) {
    char cmd[32] = "", a[3000] = "";
    double v = 0; int i = 0;
    if (sscanf(line, "%31s", cmd) != 1 || cmd[0] == '#') continue;
    std::string c = cmd;
    if (c == "defaults") { configDefaults(CFG); controlConfigChanged(); }
    else if (c == "ign") { sscanf(line, "%*s %lf", &v); S.ignLatched = v; }
    else if (c == "rpm") { sscanf(line, "%*s %lf", &v); S.rpm = (int)v; }
    else if (c == "clt") { if (strstr(line, "nan")) S.coolantC = NAN; else { sscanf(line, "%*s %lf", &v); S.coolantC = v; } }
    else if (c == "temp") { sscanf(line, "%*s %lf", &v); S.tempC[0] = S.tempC[1] = v; }
    else if (c == "kill") { sscanf(line, "%*s %lf", &v); S.kill = v; }
    else if (c == "fanov") { sscanf(line, "%*s %lf", &v); S.fanOverride = v; }
    else if (c == "in") { sscanf(line, "%*s %d %lf", &i, &v); S.in[i] = v; }
    else if (c == "ain") { sscanf(line, "%*s %d %lf", &i, &v); S.ain[i] = v; }
    else if (c == "inx") { sscanf(line, "%*s %d %lf", &i, &v); S.inX[i] = v; }
    else if (c == "mod") { sscanf(line, "%*s %d %lf", &i, &v); S.mod[i] = v; }
    else if (c == "modon") { sscanf(line, "%*s %lf", &v); S.modOnline = v; }
    else if (c == "req") { sscanf(line, "%*s %d %lf", &i, &v); controlRequest(i, v); }
    else if (c == "clutch") { sscanf(line, "%*s %lf", &v); S.clutch = v; }
    else if (c == "arm") { sscanf(line, "%*s %lf", &v); S.launchArm = v; }
    else if (c == "start") { sscanf(line, "%*s %lf", &v); S.startBtn = v; }
    else if (c == "fanbtn") { sscanf(line, "%*s %lf", &v); S.fanBtn = v; }
    else if (c == "kmh") { sscanf(line, "%*s %lf", &v); S.vehicleKmh = v; }
    else if (c == "tps") { sscanf(line, "%*s %lf", &v); S.tpsPct = v; }
    else if (c == "canbtn") { sscanf(line, "%*s %lf", &v); controlCanButtons((uint8_t)v); }
    else if (c == "lrpm") { sscanf(line, "%*s %lf", &v); S.launchRpm = (int)v; }
    else if (c == "lsreq") { sscanf(line, "%*s %d %lf", &i, &v); controlRequestLowSide(i, v); }
    else if (c == "step") { sscanf(line, "%*s %d", &i); for (int t = 0; t < i; t += 5) { g_ms += 5; controlUpdate(); } }
    else if (c == "post") {
      sscanf(line, "%*s %2999s", a);
      std::vector<std::pair<std::string, std::string>> args;
      std::string s = a;
      size_t p = 0;
      while (p <= s.size()) {
        size_t amp = s.find('&', p); if (amp == std::string::npos) amp = s.size();
        std::string kv = s.substr(p, amp - p); size_t eq = kv.find('=');
        if (!kv.empty()) args.push_back({urldec(kv.substr(0, eq)), eq == std::string::npos ? "" : urldec(kv.substr(eq + 1))});
        p = amp + 1;
      }
      printf("post %s\n", post(args).c_str());
    } else if (c == "dump") {
      printf("t=%u on=", (unsigned)g_ms);
      for (int k = 2; k < CH_COUNT; k++) printf("%d", S.ch[k].on ? 1 : 0);
      printf(" pwm=");
      for (int k = CH_LIGHTS; k < CH_COUNT; k++) printf("%d,", S.pwmPct[k]);
      printf(" ls=%d cut=%d acc=", S.lsMask, S.thermalCut ? 1 : 0);
      for (int k = CH_LIGHTS; k < CH_COUNT; k++) printf("%d%d", controlAcceptsRequest(k), controlWanted(k));
      printf(" ign=%d crank=%d fanov=%d launch=%d%d flat=%d cut=%d/%02X shift=%d sleep=%d lr=%d\n", S.ignLatched, S.cranking,
             S.fanOverride, S.launchActive, S.launchArmCan, S.flatShiftActive, S.cutCount, S.cutMask, S.shiftLight, S.sleeping, S.launchRpm);
    }
  }
}
