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
// Cards are built once and only their numbers change, so a tap always lands on the same button
// (rebuilding everything 4 times a second used to swallow taps). Clicks are handled in one place.
const m=document.getElementById('m'),C={};let D=null,timer=0,taps=0;   // taps: a reading requested before the last tap is stale
function card(id,t,v,s){let c=C[id];if(!c){c=document.createElement('div');c.className='c';
 c.innerHTML='<small></small><b></b><small></small><div class="b"></div>';m.appendChild(c);C[id]=c}
 const q=c.children;if(q[0].textContent!==t)q[0].textContent=t;if(q[1].textContent!==v)q[1].textContent=v;if(q[2].innerHTML!==s)q[2].innerHTML=s;return c}
function btns(c,key,html){const b=c.lastChild;if(b.dataset.k!==key){b.dataset.k=key;b.innerHTML=html}return b}
function lab(b,i,t,on){const x=b.children[i];if(x.textContent!==t)x.textContent=t;x.classList.toggle('on',!!on)}
const st=(f,on)=>`<span class="${f?'flt':on?'on':''}">${f?'FAULT':on?'on':'off'}</span>`;
function render(d){D=d;
 card('rpm','RPM',String(d.rpm),d.launch?'LAUNCH '+d.cut:d.flat?'FLAT SHIFT':'');
 card('kmh','Speed',d.kmh.toFixed(0)+' km/h','slip '+d.slip.toFixed(1)+'%');
 card('clt','Coolant',d.clt==null?'--':d.clt.toFixed(0)+' °C','');
 card('vb','Battery',d.vbat.toFixed(1)+' V','');
 card('tps','Throttle',d.tps.toFixed(0)+' %','');
 card('ign','Ignition',d.ign?'ON':'OFF',d.kill?'<span class=flt>KILL ACTIVE</span>':'');
 d.ch.forEach((c,i)=>{
  const auto=i>=4&&!c.r;
  const cd=card('o'+i,c.n,c.a.toFixed(1)+' A',st(c.f,c.on)+(auto?' · automatic (Setup)':''));
  if(i==2)lab(btns(cd,'fan','<button data-a="fan"></button>'),0,'Override '+(d.fanov?'on':'off'),d.fanov);
  else if(i>=4&&c.r)lab(btns(cd,'out','<button data-a="out" data-k="'+i+'"></button>'),0,c.w?'Turn off':'Turn on',c.w);
  else btns(cd,'','')});
 card('g','G force',`${d.ax.toFixed(2)} / ${d.ay.toFixed(2)}`,'long / lat g'+(d.imu?'':' <span class=flt>IMU missing</span>'));
 card('yaw','Yaw rate',d.yaw.toFixed(0)+' °/s','');
 card('gps','GPS',d.gfix>=3?d.gkmh.toFixed(0)+' km/h':'no fix',d.gsat+' satellites');
 d.ain.forEach((v,i)=>card('a'+i,d.an[i],d.au[i].toFixed(1)+' '+d.un[i],v.toFixed(2)+' V'+(i==0?', supply '+d.s5.toFixed(2)+' V':'')));
 card('bt','Board temp',d.t1==null?'--':d.t1.toFixed(0)+' °C',(d.t2==null?'':'FETs '+d.t2.toFixed(0)+' °C')+(d.tc?' <span class=flt>CUT</span>':d.tw?' <span class=flt>HOT</span>':''));
 card('vbi','Battery in',d.vbi.toFixed(1)+' V','');
 [0,1].forEach(b=>{const cd=card('hb'+b,'H-bridge '+(b+1),d.hbs[b]+' %',d.hba[b].toFixed(1)+' A'+(d.hbf[b]?' <span class=flt>FAULT</span>':''));
  btns(cd,'hb',[['Forward',1,60],['Reverse',1,-60],['Brake',1,0],['Off',0,0]].map(([t,en,sp])=>`<button data-a="hb" data-b="${b}" data-en="${en}" data-sp="${sp}">${t}</button>`).join(''))});
 for(let i=0;i<8;i++){const on=(d.ls>>i)&1,cd=card('ls'+i,'Low-side '+(i+1),on?'ON':'off','');
  lab(btns(cd,'ls','<button data-a="ls" data-i="'+i+'"></button>'),0,on?'Turn off':'Turn on',on)}
 const cd=card('lr','Launch RPM',String(d.lrpm),'');
 const b=btns(cd,'lr','<input id="lr" type="number" min="2000" max="7000" step="100"><button data-a="lr">Set</button>');
 if(document.activeElement!==b.firstChild&&b.firstChild.value!=String(d.lrpm))b.firstChild.value=d.lrpm}
async function tick(){clearTimeout(timer);const at=taps;
 try{const d=await (await fetch('/api')).json();if(at===taps)render(d)}catch(e){}
 if(at===taps)timer=setTimeout(tick,250)}
m.addEventListener('click',async e=>{const b=e.target.closest('button[data-a]');if(!b||!D)return;const a=b.dataset;taps++;
 if(a.a=='out'){const k=+a.k,on=!D.ch[k].w;D.ch[k].w=on;lab(b.parentNode,0,on?'Turn off':'Turn on',on);await fetch(`/out?ch=${k}&on=${on?1:0}`)}
 if(a.a=='fan'){const on=!D.fanov;D.fanov=on;lab(b.parentNode,0,'Override '+(on?'on':'off'),on);await fetch(`/out?ch=fan&on=${on?1:0}`)}
 if(a.a=='hb')await fetch(`/hb?b=${a.b}&en=${a.en}&sp=${a.sp}`);
 if(a.a=='ls'){const i=+a.i,on=!((D.ls>>i)&1);D.ls^=1<<i;lab(b.parentNode,0,on?'Turn off':'Turn on',on);await fetch(`/ls?i=${i}&on=${on?1:0}`)}
 if(a.a=='lr')await fetch(`/set?launch=${document.getElementById('lr').value}`);
 tick()});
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
    snprintf(buf, sizeof buf, "%s{\"n\":\"%s\",\"on\":%d,\"a\":%.1f,\"f\":%d,\"r\":%d,\"w\":%d}", k ? "," : "", CFG.out[k].name, on,
             S.ch[k].amps, S.ch[k].fault, controlAcceptsRequest(k), controlWanted(k));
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
