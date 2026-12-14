// Firmware update and SD log download over Wi-Fi (included by web.cpp, after webconfig.inc).
//
// Safety rules:
//  - Everything here needs the configuration PIN, and only works with the ignition OFF, the engine stopped and
//    the car still. The web server is single-threaded, so an upload or download pauses the control loop for
//    its whole length (seconds to a minute). That's harmless while parked, never while driving.
//  - Before an update every output is switched off, logging stops and the watchdog is relaxed to 20 s.
//  - The new firmware is written to the other OTA slot. The board only boots it once it's complete and passes
//    the image check (size, checksum, chip type) and carries PMU_FW_MARKER, so the dash display's firmware or
//    a half-uploaded file can't replace the PMU firmware. An interrupted upload leaves the old firmware running.
//  - If the bootloader has rollback enabled, the new firmware is only marked good after it has run for 30 s;
//    a crash before that boots the old one again.
// (its #includes are in web.cpp: an .inc file must not include the sketch headers itself)

// Every PMU firmware image carries this string; an upload without it is refused.
__attribute__((used)) const char PMU_FW_MARKER[] = "M50-PMU-FIRMWARE/rev-e-f/1";
static const char FW_VERSION[] = "pmu_rev_e " __DATE__ " " __TIME__;

static bool fwParked() { return !S.ignLatched && configChangeAllowed(); }
static const char *fwParkedMsg() { return "switch the ignition off, stop the engine and the car first"; }

static String fwError;
static bool fwBusy = false;
static size_t fwBytes = 0;
static bool fwMarkerSeen = false;
static bool fwLogStopped = false;
static uint32_t fwRestartAt = 0, fwBootMs = 0;
static bool fwPendingVerify = false;

static void fwWatchdog(uint32_t ms) {
  esp_task_wdt_config_t wdt = {.timeout_ms = ms, .idle_core_mask = 0, .trigger_panic = true};
  esp_task_wdt_reconfigure(&wdt);
}

static void fwSafeOutputs() {
  for (int k = 0; k < CH_COUNT; k++)
    if (k != CH_IGN && k != CH_INJ) ioSetChannel(k, false);   // IGN/INJ follow the hardware latch (already off)
  ioSetLowSide(0);
  ioHBridge(0, false, 0);
  ioHBridge(1, false, 0);
  ioSetCutMask(0);
  ioSetShiftLight(false);
}

// rolling search for the marker across upload chunks (the marker may straddle two chunks)
static uint8_t fwScan[HTTP_UPLOAD_BUFLEN + sizeof PMU_FW_MARKER];
static size_t fwTailLen = 0;
static bool fwScanMarker(const uint8_t *buf, size_t n) {
  const size_t m = sizeof PMU_FW_MARKER - 1;
  if (n > HTTP_UPLOAD_BUFLEN) n = HTTP_UPLOAD_BUFLEN;
  memcpy(fwScan + fwTailLen, buf, n);
  size_t len = fwTailLen + n;
  for (size_t i = 0; i + m <= len; i++)
    if (fwScan[i] == 'M' && !memcmp(fwScan + i, PMU_FW_MARKER, m)) return true;
  size_t keep = len < m - 1 ? len : m - 1;
  memmove(fwScan, fwScan + len - keep, keep);
  fwTailLen = keep;
  return false;
}

static void fwUploadHandler() {
  HTTPUpload &u = server.upload();
  esp_task_wdt_reset();
  controlActivity();                                   // keep the board awake
  if (u.status == UPLOAD_FILE_START) {
    fwError = "";
    fwBusy = false;
    fwBytes = 0;
    fwMarkerSeen = false;
    fwTailLen = 0;
    if (!pinOk()) { fwError = "wrong PIN (5 wrong tries lock it for a minute)"; return; }
    if (!fwParked()) { fwError = fwParkedMsg(); return; }
    if (!u.filename.endsWith(".bin")) { fwError = "choose the firmware .bin file"; return; }
    fwSafeOutputs();
    logClose();
    fwLogStopped = true;
    fwWatchdog(20000);
    if (!Update.begin(UPDATE_SIZE_UNKNOWN)) { fwError = String("can't start the update: ") + Update.errorString(); fwWatchdog(2000); return; }
    fwBusy = true;
  } else if (u.status == UPLOAD_FILE_WRITE) {
    if (!fwBusy) return;
    if (!fwMarkerSeen) fwMarkerSeen = fwScanMarker(u.buf, u.currentSize);
    if (Update.write(u.buf, u.currentSize) != u.currentSize) {
      fwError = String("write failed: ") + Update.errorString();
      Update.abort();
      fwBusy = false;
    }
    fwBytes += u.currentSize;
  } else if (u.status == UPLOAD_FILE_END) {
    if (fwBusy) {
      if (!fwMarkerSeen) { Update.abort(); fwError = "that file isn't M50 PMU firmware (the dash display has its own)"; }
      else if (!Update.end(true)) fwError = String("the image failed its check: ") + Update.errorString();
    }
    fwBusy = false;
    fwWatchdog(2000);
  } else if (u.status == UPLOAD_FILE_ABORTED) {
    if (fwBusy) Update.abort();
    fwBusy = false;
    fwError = "upload interrupted: the old firmware is still running";
    fwWatchdog(2000);
  }
}

static void fwDoneHandler() {
  if (fwError.length() || !Update.isFinished()) {
    cfgError(fwError.length() ? fwError : String("no firmware received"));
    if (fwLogStopped) { logBegin(); fwLogStopped = false; }   // failed: carry on logging (new file)
    return;
  }
  server.send(200, "application/json", "{\"ok\":true,\"bytes\":" + String(fwBytes) + "}");
  fwRestartAt = millis() + 1500;                       // let the reply go out, then boot the new firmware
}

void fwBootCheck() {
  fwBootMs = millis();
  const esp_partition_t *run = esp_ota_get_running_partition();
  esp_ota_img_states_t st;
  fwPendingVerify = run && esp_ota_get_state_partition(run, &st) == ESP_OK && st == ESP_OTA_IMG_PENDING_VERIFY;
}

void fwService() {
  if (fwRestartAt && (int32_t)(millis() - fwRestartAt) >= 0) ESP.restart();
  if (fwPendingVerify && millis() - fwBootMs > 30000) {   // ran for 30 s: keep this firmware
    esp_ota_mark_app_valid_cancel_rollback();
    fwPendingVerify = false;
  }
}

// ------------------------------------------------------------------ logs
static bool logNameOk(const String &f) {
  if (f.length() != 10 || !f.startsWith("LOG") || !f.endsWith(".CSV")) return false;
  for (int i = 3; i < 6; i++) if (!isDigit(f[i])) return false;
  return true;
}

static void fwInfoHandler() {
  controlActivity();
  const esp_partition_t *run = esp_ota_get_running_partition();
  const esp_partition_t *next = esp_ota_get_next_update_partition(nullptr);
  String s = "{\"version\":\"" + String(FW_VERSION) + "\",\"marker\":\"" + String(PMU_FW_MARKER) + "\"";
  s += ",\"slot\":\"" + String(run ? run->label : "?") + "\",\"max\":" + String(next ? next->size : 0);
  s += ",\"allowed\":" + String(fwParked() ? 1 : 0) + ",\"sd\":" + String(SD.cardType() != CARD_NONE ? 1 : 0);
  s += ",\"current\":\"" + String(logCurrentName()) + "\",\"logs\":[";
  bool first = true;
  File root = SD.open("/");
  if (root) {
    for (File e = root.openNextFile(); e; e = root.openNextFile()) {
      String n = e.name();
      if (n.startsWith("/")) n = n.substring(1);
      if (!e.isDirectory() && logNameOk(n)) {
        s += String(first ? "" : ",") + "{\"n\":\"" + n + "\",\"s\":" + String((uint32_t)e.size()) + "}";
        first = false;
      }
      e.close();
    }
    root.close();
  }
  s += "]}";
  server.send(200, "application/json", s);
}

static void logGetHandler() {
  controlActivity();
  if (!pinOk()) { cfgError("wrong PIN"); return; }
  if (!fwParked()) { cfgError(fwParkedMsg()); return; }
  String f = server.arg("f");
  if (!logNameOk(f)) { server.send(400, "text/plain", "bad file name"); return; }
  logFlush();
  File fl = SD.open("/" + f, FILE_READ);
  if (!fl) { server.send(404, "text/plain", "not found"); return; }
  server.setContentLength(fl.size());
  server.sendHeader("Content-Disposition", "attachment; filename=\"" + f + "\"");
  server.send(200, "text/csv", "");
  WiFiClient c = server.client();
  static uint8_t buf[4096];
  while (fl.available() && c.connected()) {
    size_t n = fl.read(buf, sizeof buf);
    if (!n || c.write(buf, n) != n) break;
    esp_task_wdt_reset();                              // the control loop is paused while this runs (parked only)
  }
  fl.close();
}

static void logDeleteHandler() {
  controlActivity();
  if (!pinOk()) { cfgError("wrong PIN"); return; }
  if (!fwParked()) { cfgError(fwParkedMsg()); return; }
  String one = server.arg("f"), cur = logCurrentName();
  int n = 0;
  if (server.arg("all") == "1") {
    String names[64];
    int k = 0;
    File root = SD.open("/");
    if (root) {
      for (File e = root.openNextFile(); e && k < 64; e = root.openNextFile()) {
        String nm = e.name();
        if (nm.startsWith("/")) nm = nm.substring(1);
        if (!e.isDirectory() && logNameOk(nm) && nm != cur) names[k++] = nm;
        e.close();
      }
      root.close();
    }
    for (int i = 0; i < k; i++) n += SD.remove("/" + names[i]) ? 1 : 0;
  } else {
    if (!logNameOk(one)) { cfgError("bad file name"); return; }
    if (one == cur) { cfgError("that log is being written now"); return; }
    n = SD.remove("/" + one) ? 1 : 0;
  }
  server.send(200, "application/json", "{\"ok\":true,\"deleted\":" + String(n) + "}");
}
