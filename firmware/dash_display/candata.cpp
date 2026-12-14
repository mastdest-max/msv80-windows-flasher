#include "candata.h"
#include "board.h"
#include "cfgclient.h"
#include <driver/twai.h>

DashData D;

bool canBegin() {
  twai_general_config_t g = TWAI_GENERAL_CONFIG_DEFAULT((gpio_num_t)PIN_CAN_TX, (gpio_num_t)PIN_CAN_RX, TWAI_MODE_NORMAL);
  g.rx_queue_len = 64;
  twai_timing_config_t t = TWAI_TIMING_CONFIG_500KBITS();
  twai_filter_config_t f = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  return twai_driver_install(&g, &t, &f) == ESP_OK && twai_start() == ESP_OK;
}

bool canSend(uint32_t id, const uint8_t *data, uint8_t len) {
  twai_message_t m = {};
  m.identifier = id;
  m.data_length_code = len;
  memcpy(m.data, data, len);
  return twai_transmit(&m, pdMS_TO_TICKS(5)) == ESP_OK;
}

static uint16_t u16(const uint8_t *d, int i) { return d[i] | d[i + 1] << 8; }
static int16_t s16(const uint8_t *d, int i) { return (int16_t)u16(d, i); }

static void decode(uint32_t id, const uint8_t *d, uint8_t len) {
  uint32_t now = millis();
  switch (id) {
    case 0x100:                                   // PMU_Status
      D.ign = d[0] & 1;
      D.rpm = u16(d, 1);
      D.coolantC = (d[0] & 0x80) ? NAN : d[3] - 40.0f;
      D.vbat = d[4] / 10.0f;
      D.lastStatusMs = now;
      break;
    case 0x101:                                   // PMU_Inputs
      D.kill = d[0] & 0x80;
      D.launch = d[1] & 2;
      D.flat = d[1] & 4;
      D.tpsPct = d[3];
      break;
    case 0x102: case 0x104:                       // PMU_Currents / PMU_Currents2: 0.2 A per bit
      for (int i = 0; i < 8; i++) D.amps[(id == 0x104 ? 8 : 0) + i] = d[i] * 0.2f;
      break;
    case 0x103: case 0x105:                       // PMU_Outputs / PMU_Outputs2: byte 0 on, byte 1 fault
      for (int i = 0; i < 8; i++) {
        int k = (id == 0x105 ? 8 : 0) + i;
        D.on[k] = d[0] >> i & 1;
        D.fault[k] = d[1] >> i & 1;
      }
      break;
    case 0x106:                                   // HC1/HC2
      D.amps[16] = d[0] * 0.2f; D.amps[17] = d[1] * 0.2f;
      D.on[16] = d[2] & 1; D.on[17] = d[2] & 2; D.fault[16] = d[2] & 4; D.fault[17] = d[2] & 8;
      break;
    case 0x107:                                   // PMU_Health
      D.tempBoard[0] = d[0] ? d[0] - 40.0f : NAN;
      D.tempBoard[1] = d[1] ? d[1] - 40.0f : NAN;
      D.vbatIn = u16(d, 2) / 100.0f;
      D.thermalWarn = d[6] & 1; D.thermalCut = d[6] & 2;
      break;
    case 0x201:                                   // Chassis_Vehicle
      D.kmh = u16(d, 0) / 100.0f;
      D.slipPct = s16(d, 2) / 10.0f;
      D.lastChassisMs = now;
      break;
    case 0x210:                                   // Chassis_IMU: 0.001 g, yaw 0.1 deg/s
      D.accX = s16(d, 0) / 1000.0f; D.accY = s16(d, 2) / 1000.0f; D.yaw = s16(d, 6) / 10.0f;
      break;
    case 0x221:                                   // Chassis_GPS_Motion
      D.gpsKmh = u16(d, 0) / 100.0f; D.gpsSats = d[4]; D.gpsFix = d[5] & 7;
      break;
    case 0x311:                                   // PMU_ConfigResponse
      cfgOnResponse(d, len);
      break;
    case 0x312:                                   // PMU_ConfigStatus
      D.cfgRevision = u16(d, 0);
      D.cfgDirty = d[2] & 1; D.cfgAllowed = d[2] & 2; D.cfgUnlocked = d[2] & 4;
      D.lastCfgMs = now;
      break;
  }
}

void canPoll() {
  twai_message_t m;
  while (twai_receive(&m, 0) == ESP_OK)
    if (!m.rtr && !m.extd) decode(m.identifier, m.data, m.data_length_code > 8 ? 8 : m.data_length_code);
  twai_status_info_t s;
  if (twai_get_status_info(&s) == ESP_OK && s.state == TWAI_STATE_BUS_OFF) twai_initiate_recovery();
  else if (s.state == TWAI_STATE_STOPPED) twai_start();
}
