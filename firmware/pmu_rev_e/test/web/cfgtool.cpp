// Host tool: builds the PMU's real settings code and answers like the board's /cfg endpoints.
// usage: cfgtool [id=value ...]   (applies sources last, like cfgPostHandler) -> prints {"ok":..} or {"error":..} then the GET JSON
#include "settings.h"
#include "state.h"
State S; uint32_t g_ms = 0;
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
int main(int argc, char **argv) {
  PmuConfig c; configDefaults(c);
  std::vector<std::pair<int,long>> kv;
  for (int i = 1; i < argc; i++) { int id; long v; if (sscanf(argv[i], "%d=%ld", &id, &v) == 2) kv.push_back({id, v}); }
  std::string err;
  for (int pass = 0; pass < 2 && err.empty(); pass++)
    for (auto &p : kv) {
      bool isSource = p.first >= 0x0100 && p.first < 0x0400 && (p.first & 15) == 0;
      if ((pass == 0) == isSource) continue;
      if (p.first >= 0x0100 && p.first < 0x0100 + 4 * 16 && (p.first & 15) != 4) continue;
      if (configSet(c, p.first, p.second) != CS_OK) { err = "value " + std::to_string(p.first) + " out of range"; break; }
    }
  if (err.empty()) { const char *why = configValidate(c); if (why) err = why; }
  if (!err.empty()) printf("{\"error\":\"%s\"}\n", err.c_str()); else printf("{\"ok\":true}\n");
  printf("{\"version\":%u,\"rev\":%u,\"dirty\":0,\"allowed\":1,\"p\":{", c.version, c.revision);
  bool first = true;
  auto add = [&](unsigned id) { int32_t v; if (configGet(c, id, v) != CS_OK || id == 0x000D) return; printf("%s\"%u\":%ld", first ? "" : ",", id, (long)v); first = false; };
  for (unsigned id = 1; id <= 0x0C; id++) add(id);
  for (int k = 0; k < CH_COUNT; k++) for (int f = 0; f < 10; f++) if (k >= CH_LIGHTS || f == 4) add(0x0100 + k * 16 + f);
  for (int i = 0; i < CFG_INPUTS; i++) for (int f = 0; f < 7; f++) add(0x0400 + i * 16 + f);
  printf("},\"on\":[");
  for (int k = 0; k < CH_COUNT; k++) printf("%s\"%s\"", k ? "," : "", c.out[k].name);
  printf("],\"lim\":[");
  for (int k = 0; k < CH_COUNT; k++) printf("%s%.0f", k ? "," : "", CH_LIMIT_A[k]);
  printf("],\"in\":[");
  for (int i = 0; i < CFG_INPUTS; i++) printf("%s\"%s\"", i ? "," : "", c.in[i].name);
  printf("],\"iu\":[");
  for (int i = 0; i < CFG_INPUTS; i++) printf("%s\"%s\"", i ? "," : "", c.in[i].unit);
  printf("],\"iv\":[0.00,4.25,4.25,1.20,2.10,4.25,0.00],\"av\":[0.50,1.20,2.50,0.00,0.00,0.00,0.00,0.00],"
         "\"xv\":[4.6,4.6,0.1,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6],"
         "\"mv\":[4.6,0.1,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6,4.6],\"hx\":1,\"mo\":1}\n");   // rev G + module
}
