#include "cfgclient.h"
#include "candata.h"

static uint8_t seq = 0, op = 0, tries = 0;
static uint16_t pid = 0;
static int32_t pval = 0, rval = 0;
static uint32_t sentAt = 0;
static CfgResult result = CR_OK;
static bool waiting = false;

static void send() {
  uint8_t d[8] = {op, seq, (uint8_t)(pid & 0xFF), (uint8_t)(pid >> 8), (uint8_t)pval, (uint8_t)(pval >> 8),
                  (uint8_t)(pval >> 16), (uint8_t)(pval >> 24)};
  canSend(0x310, d, 8);
  sentAt = millis();
}

static bool start(uint8_t o, uint16_t id, int32_t v) {
  if (waiting) return false;
  op = o; pid = id; pval = v; seq++; tries = 0;
  waiting = true;
  result = CR_PENDING;
  send();
  return true;
}

bool cfgUnlock(uint16_t pin) { return start(4, 0, pin); }
bool cfgGet(uint16_t id) { return start(1, id, 0); }
bool cfgSet(uint16_t id, int32_t value) { return start(2, id, value); }
bool cfgSave() { return start(3, 0, 0); }

CfgResult cfgResult(int32_t *value) {
  if (value) *value = rval;
  return result;
}

void cfgService() {
  if (!waiting || millis() - sentAt < 200) return;
  if (++tries >= 3) { waiting = false; result = CR_TIMEOUT; return; }
  send();                                        // the PMU answers the same sequence number again
}

void cfgOnResponse(const uint8_t *d, uint8_t len) {
  if (!waiting || len < 8 || d[1] != seq || (d[0] & 0x0F) != op) return;
  rval = (int32_t)(d[4] | d[5] << 8 | d[6] << 16 | (uint32_t)d[7] << 24);
  result = (CfgResult)(d[0] >> 4);
  waiting = false;
}
