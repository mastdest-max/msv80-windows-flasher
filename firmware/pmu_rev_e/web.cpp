#include "web.h"
#include "control.h"
#include "settings.h"
#include <WiFi.h>
#include <WebServer.h>
#include <Update.h>
#include <SD.h>
#include <esp_ota_ops.h>
#include <esp_task_wdt.h>
#include "logger.h"
#include "io.h"

static WebServer server(80);
#include "webconfig.inc"
#include "webfiles.inc"

static const char PAGE[] PROGMEM = R"HTML(<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>M50 PMU</title>
<style>
body{margin:0;background:#111215;color:#eceef1;font:16px system-ui,sans-serif}
header{background:#c8102e;padding:12px 16px;font-weight:700;font-size:20px}
main{padding:12px;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
.c{background:#1d2026;border-radius:10px;padding:12px}.c b{display:block;font-size:30px}
.c small{color:#a3a8b2}.on{color:#7fd8a3}.flt{color:#ff5a6e}
button{width:100%;min-height:44px;margin-top:6px;border:0;border-radius:8px;background:#33363e;color:#fff;font:600 16px system-ui}
button.on{background:#1f9d55}input{width:100%;min-height:40px;font-size:16px;box-sizing:border-box}
</style></head><body><header>M50 PMU <a href="/config" style="color:#fff;float:right;font-weight:400">Setup</a></header><main id="m"></main>
<script>
const m=document.getElementById('m');
const sw=['LIGHTS','AUX1','AUX2','DASH'];
function card(t,v,s){return `<div class="c"><small>${t}</small><b>${v}</b><small>${s||''}</small></div>`}
async function out(ch,on){await fetch(`/out?ch=${ch}&on=${on?1:0}`)}
async function fan(on){await fetch(`/out?ch=fan&on=${on?1:0}`)}
async function hb(b,en,sp){await fetch(`/hb?b=${b}&en=${en?1:0}&sp=${sp}`)}
async function ls(i,on){await fetch(`/ls?i=${i}&on=${on?1:0}`)}
async function launch(){const v=document.getElementById('lr').value;await fetch(`/set?launch=${v}`)}
async function tick(){
 try{const d=await (await fetch('/api')).json();
 let h=card('RPM',d.rpm,d.launch?'LAUNCH '+d.cut:d.flat?'FLAT SHIFT':'')+card('Speed',d.kmh.toFixed(0)+' km/h','slip '+d.slip.toFixed(1)+'%')
 +card('Coolant',d.clt==null?'--':d.clt.toFixed(0)+' °C')+card('Battery',d.vbat.toFixed(1)+' V')+card('Throttle',d.tps.toFixed(0)+' %')
 +card('Ignition',d.ign?'ON':'OFF',d.kill?'<span class=flt>KILL ACTIVE</span>':'');
 d.ch.forEach((c,i)=>{h+=card(c.n,c.a.toFixed(1)+' A',`<span class="${c.f?'flt':c.on?'on':''}">${c.f?'FAULT':c.on?'on':'off'}</span>`+
  (i>=4&&i!=9?`<button class="${c.on?'on':''}" onclick="out(${i},${!c.on})">${c.on?'Turn off':'Turn on'}</button>`:'')+
  (i==2?`<button class="${d.fanov?'on':''}" onclick="fan(${!d.fanov})">Override ${d.fanov?'on':'off'}</button>`:''))});
 h+=card('G force',`${d.ax.toFixed(2)} / ${d.ay.toFixed(2)}`,'long / lat g'+(d.imu?'':' <span class=flt>IMU missing</span>'))+card('Yaw rate',d.yaw.toFixed(0)+' °/s')
 +card('GPS',d.gfix>=3?d.gkmh.toFixed(0)+' km/h':'no fix',d.gsat+' satellites');
 d.ain.forEach((v,i)=>{h+=card(d.an[i],d.au[i].toFixed(1)+' '+d.un[i],v.toFixed(2)+' V'+(i==0?', supply '+d.s5.toFixed(2)+' V':''))});
 h+=card('Board temp',d.t1==null?'--':d.t1.toFixed(0)+' °C',(d.t2==null?'':'FETs '+d.t2.toFixed(0)+' °C')+(d.tc?' <span class=flt>CUT</span>':d.tw?' <span class=flt>HOT</span>':''))
 +card('Battery in',d.vbi.toFixed(1)+' V');
 [0,1].forEach(b=>{h+=card('H-bridge '+(b+1),d.hbs[b]+' %',d.hba[b].toFixed(1)+' A'+(d.hbf[b]?' <span class=flt>FAULT</span>':'')+
  `<button onclick="hb(${b},1,60)">Forward</button><button onclick="hb(${b},1,-60)">Reverse</button><button onclick="hb(${b},1,0)">Brake</button><button onclick="hb(${b},0,0)">Off</button>`)});
 for(let i=0;i<8;i++){const on=(d.ls>>i)&1;h+=card('Low-side '+(i+1),on?'ON':'off',`<button class="${on?'on':''}" onclick="ls(${i},${!on})">${on?'Turn off':'Turn on'}</button>`)}
 h+=`<div class="c"><small>Launch RPM</small><b>${d.lrpm}</b><input id="lr" type="number" min="2000" max="7000" step="100" value="${d.lrpm}"><button onclick="launch()">Set</button></div>`;
 if(!document.activeElement||document.activeElement.id!=='lr')m.innerHTML=h;}catch(e){}
 setTimeout(tick,250)}
tick();
</script></body></html>)HTML";

static void api() {
  String s;
  s.reserve(2600);
  char buf[160];
  snprintf(buf, sizeof buf, "{\"rpm\":%d,\"kmh\":%.2f,\"slip\":%.1f,\"tps\":%.0f,\"vbat\":%.2f,\"clt\":", S.rpm, S.vehicleKmh,
           S.slipPct, S.tpsPct, S.vbat);
  s += buf;
  if (isnan(S.coolantC)) s += "null";
  else s += String(S.coolantC, 1);
  snprintf(buf, sizeof buf, ",\"ign\":%d,\"kill\":%d,\"launch\":%d,\"flat\":%d,\"cut\":%u,\"lrpm\":%d,\"fanov\":%d,\"ch\":[",
           S.ignLatched, S.kill, S.launchActive, S.flatShiftActive, S.cutCount, S.launchRpm, S.fanOverride);
  s += buf;
  for (int k = 0; k < CH_COUNT; k++) {
    bool on = (k == CH_IGN || k == CH_INJ) ? S.ignLatched : S.ch[k].on;
    snprintf(buf, sizeof buf, "%s{\"n\":\"%s\",\"on\":%d,\"a\":%.1f,\"f\":%d}", k ? "," : "", CFG.out[k].name, on, S.ch[k].amps,
             S.ch[k].fault);
    s += buf;
  }
  s += "]";
  snprintf(buf, sizeof buf, ",\"ax\":%.3f,\"ay\":%.3f,\"yaw\":%.1f,\"imu\":%d,\"gfix\":%d,\"gsat\":%d,\"gkmh\":%.1f,\"s5\":%.3f,\"ls\":%d,\"ain\":[",
           S.acc[0], S.acc[1], S.gyro[2], S.imuOk, S.gps.fix, S.gps.sats, S.gps.kmh, S.sensor5v, S.lsMask);
  s += buf;
  for (int i = 0; i < 8; i++) {
    snprintf(buf, sizeof buf, "%s%.3f", i ? "," : "", S.ain[i]);
    s += buf;
  }
  s += "],\"au\":[";                        // calibrated values, names and units from the configuration
  for (int i = 0; i < 8; i++) { if (i) s += ','; s += String(S.ainUnits[i], 2); }
  s += "],\"an\":[";
  for (int i = 0; i < 8; i++) { if (i) s += ','; jsonStr(s, CFG.in[7 + i].name); }
  s += "],\"un\":[";
  for (int i = 0; i < 8; i++) { if (i) s += ','; jsonStr(s, CFG.in[7 + i].unit); }
  s += "],\"t1\":";
  s += isnan(S.tempC[0]) ? String("null") : String(S.tempC[0], 1);
  s += ",\"t2\":";
  s += isnan(S.tempC[1]) ? String("null") : String(S.tempC[1], 1);
  snprintf(buf, sizeof buf, ",\"tw\":%d,\"tc\":%d,\"vbi\":%.2f,\"hbs\":[%d,%d],\"hba\":[%.1f,%.1f],\"hbf\":[%d,%d]}", S.thermalWarn,
           S.thermalCut, S.vbatIn, S.hbSpeed[0], S.hbSpeed[1], S.hbAmps[0], S.hbAmps[1], S.hbFault[0], S.hbFault[1]);
  s += buf;
  server.send(200, "application/json", s);
}

static void outHandler() {
  String ch = server.arg("ch");
  bool on = server.arg("on") == "1";
  if (ch == "fan") S.fanOverride = on;
  else {
    int k = ch.toInt();
    if (k < CH_LIGHTS || k >= CH_COUNT) { server.send(400, "text/plain", "only outputs 5-18 and the fan override"); return; }
    controlRequest(k, on);
  }
  server.send(200, "text/plain", "ok");
}

static void hbHandler() {
  int b = server.arg("b").toInt(), sp = server.arg("sp").toInt();
  if (b < 0 || b > 1 || sp < -100 || sp > 100) { server.send(400, "text/plain", "b 0-1, sp -100..100"); return; }
  controlHBridge(b, server.arg("en") == "1", (int8_t)sp);
  server.send(200, "text/plain", "ok");
}

static void lsHandler() {
  int i = server.arg("i").toInt();
  if (i < 0 || i >= LS_COUNT) { server.send(400, "text/plain", "low-side outputs 0-7"); return; }
  controlRequestLowSide(i, server.arg("on") == "1");
  server.send(200, "text/plain", "ok");
}

static void setHandler() {
  int lr = server.arg("launch").toInt();
  if (lr < 2000 || lr > 7000) { server.send(400, "text/plain", "launch rpm 2000-7000"); return; }
  S.launchRpm = lr;
  server.send(200, "text/plain", "ok");
}

void webBegin() {
  WiFi.mode(WIFI_AP);
  WiFi.softAP(WIFI_SSID, WIFI_PASS);
  server.on("/", [] { server.send_P(200, "text/html", PAGE); });
  server.on("/api", api);
  server.on("/out", outHandler);
  server.on("/set", setHandler);
  server.on("/ls", lsHandler);
  server.on("/hb", hbHandler);
  server.on("/config", [] { server.send_P(200, "text/html", CFG_PAGE); });
  server.on("/cfg", HTTP_GET, cfgGetHandler);
  server.on("/cfg", HTTP_POST, cfgPostHandler);
  server.on("/cfg/reset", HTTP_POST, cfgResetHandler);
  server.on("/fw", HTTP_GET, fwInfoHandler);                          // rev F: firmware update + logs
  server.on("/log", HTTP_GET, logGetHandler);
  server.on("/log/delete", HTTP_POST, logDeleteHandler);
  server.on("/update", HTTP_POST, fwDoneHandler, fwUploadHandler);
  server.begin();
  fwBootCheck();
}

void webService() {
  server.handleClient();
  fwService();
}
