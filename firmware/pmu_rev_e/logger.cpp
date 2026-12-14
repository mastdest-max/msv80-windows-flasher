#include "logger.h"
#include <SD.h>
#include <SPI.h>

static File logFile;
static char curName[16] = "";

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
  snprintf(curName, sizeof curName, "%s", name + 1);
  logFile.print("ms,rpm,speed_kmh,fl,fr,rl,rr,slip_pct,tps_pct,coolant_c,vbat,clutch,launch,flat,cut_mask,"
                "ign,start,fan,lights,aux1,aux2,dash,outputs_on_hex,ls_on_hex,"
                "ain1,ain2,ain3,ain4,ain5,ain6,ain7,ain8,sensor5v,acc_x_g,acc_y_g,acc_z_g,gyro_x,gyro_y,yaw_dps,"
                "gps_fix,gps_sats,lat,lon,gps_kmh,heading,temp1_c,temp2_c,vbat_in,hb1_a,hb2_a,hb1_pct,hb2_pct,thermal");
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
  uint32_t mask = 0;   // bit k = output k+1 on (all 18)
  for (int k = 0; k < CH_COUNT; k++) mask |= (uint32_t)((k == CH_IGN || k == CH_INJ) ? S.ignLatched : S.ch[k].on) << k;
  logFile.printf(",%05lX,%02X", (unsigned long)mask, S.lsMask);
  for (int i = 0; i < 8; i++) logFile.printf(",%.3f", S.ain[i]);
  logFile.printf(",%.3f,%.3f,%.3f,%.3f,%.1f,%.1f,%.1f,%d,%d,%.7f,%.7f,%.1f,%.1f", S.sensor5v, S.acc[0], S.acc[1], S.acc[2],
                 S.gyro[0], S.gyro[1], S.gyro[2], S.gps.fix, S.gps.sats, S.gps.lat, S.gps.lon, S.gps.kmh, S.gps.headingDeg);
  logFile.printf(",%.1f,%.1f,%.2f,%.1f,%.1f,%d,%d,%d", S.tempC[0], S.tempC[1], S.vbatIn, S.hbAmps[0], S.hbAmps[1], S.hbSpeed[0],
                 S.hbSpeed[1], S.thermalWarn | S.thermalCut << 1);
  for (int k = 0; k < CH_COUNT; k++) logFile.printf(",%.1f", S.ch[k].amps);
  logFile.println();
  if (now - lastFlush > 1000) {   // at most a second of data lost when the power is cut
    lastFlush = now;
    logFile.flush();
  }
}

const char *logCurrentName() { return curName; }

void logFlush() {
  if (S.sdOk && logFile) logFile.flush();
}

void logClose() {
  if (logFile) logFile.close();
  S.sdOk = false;              // logUpdate() stops; the card itself stays mounted for downloads
}
