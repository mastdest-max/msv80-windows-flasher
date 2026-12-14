// Linked into the firmware shared library: stubs for the modules the bench leaves out (SD log, Wi-Fi web app)
// and C entry points for the harness.
#include "state.h"
#include "settings.h"
#include "control.h"
#include "logger.h"
#include "web.h"
void setup();
void loop();
void logBegin() {}
void logUpdate() {}
void webBegin() {}
void webService() {}
extern "C" {
void fw_setup() { setup(); }
void fw_loop() { loop(); }
State *fw_state() { return &S; }
PmuConfig *fw_cfg() { return &CFG; }
size_t fw_state_size() { return sizeof(State); }
}
extern "C" const char *fw_validate(PmuConfig *c) { return configValidate(*c); }
