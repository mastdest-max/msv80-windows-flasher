#include "logger.h"
#include <SD.h>
#include <SPI.h>

static File logFile;

void logBegin() {
  S.sdOk = SD.begin(PIN_SD_CS, SPI, 20000000);
  if (!S.sdOk) return;
  char name[16];
  for (int n = 0; n < 1000; n++) {
    snprintf(name, sizeof name, "/LOG%03d.CSV", n);
    if (!SD.exists(name)) break;
  }
  logFile = SD.open(name, FILE_WRITE);
  if (!logFile) { S.sdOk = false; return; }
  logFile.print("ms,rpm,speed_kmh,fl,fr,rl,rr,slip_pct,tps_pct,coolant_c,vbat,clutch,launch,flat,cut_mask,"
                "ign,start,fan,lights,aux1,aux2,dash,outputs_on_hex");
  for (int k = 0; k < CH_COUNT; k++) logFile.printf(",%s_a", CH_NAME[k]);
  logFile.println();
}

void logUpdate() {
  static uint32_t last = 0, lastFlush = 0;
  uint32_t now = millis();
  if (!S.sdOk || now - last < LOG_PERIOD_MS) return;
  last = now;
  logFile.printf("%lu,%d,%.2f,%.2f,%.2f,%.2f,%.2f,%.1f,%.0f,%.1f,%.2f,%d,%d,%d,%u,%d,%d,%d,%d,%d,%d,%d",
                 (unsigned long)now, S.rpm, S.vehicleKmh, S.wheelKmh[0], S.wheelKmh[1], S.wheelKmh[2], S.wheelKmh[3],
                 S.slipPct, S.tpsPct, S.coolantC, S.vbat, S.clutch, S.launchActive, S.flatShiftActive, S.cutMask,
                 S.ignLatched, S.ch[CH_START].on, S.ch[CH_FAN].on, S.ch[CH_LIGHTS].on, S.ch[CH_AUX1].on,
                 S.ch[CH_AUX2].on, S.ch[CH_DASH].on);
  uint16_t mask = 0;   // bit k = output k+1 on (all 16)
  for (int k = 0; k < CH_COUNT; k++) mask |= (uint16_t)((k == CH_IGN || k == CH_INJ) ? S.ignLatched : S.ch[k].on) << k;
  logFile.printf(",%04X", mask);
  for (int k = 0; k < CH_COUNT; k++) logFile.printf(",%.1f", S.ch[k].amps);
  logFile.println();
  if (now - lastFlush > 1000) {   // at most a second of data lost when the power is cut
    lastFlush = now;
    logFile.flush();
  }
}
