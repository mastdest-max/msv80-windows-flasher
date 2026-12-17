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
 launchCard(d);
 const cd=card('lr','Launch RPM',String(d.lrpm),'');
 const b=btns(cd,'lr','<input id="lr" type="number" min="2000" max="7000" step="100"><button data-a="lr">Set</button>');
 if(document.activeElement!==b.firstChild&&b.firstChild.value!=String(d.lrpm))b.firstChild.value=d.lrpm;
 const ROLE=['clutch','launch arm','start button','throttle sensor','coolant sensor','fan button','spare'];
 d.in.forEach((on,i)=>{const an=i==3||i==4;card('in'+i,'IN'+(i+1)+' '+d.inn[i],an?d.iv[i].toFixed(2)+' V':on?'ON':'off',
  (an?'':'<span class="'+(on?'on':'')+'">'+d.iv[i].toFixed(1)+' V</span> · ')+'used as '+ROLE[i])});
 canCards(d);
 // rev G IN8-IN22 and the CAN input module: one card per group, each input's name with on/off and its volts
 const grp=(id,t,on,st,vs,off0,sub)=>card(id,t,on?st.filter(x=>x).length+' on':'off',(on?'':'<span class=flt>'+sub+'</span><br>')+
  st.map((x,i)=>`<span class="${x?'on':''}">${d.xn[off0+i]} ${x?'ON':'off'} · ${vs[i].toFixed(1)} V</span>`).join('<br>'));
 if(d.hx)grp('gx','IN8-IN22',1,d.xs,d.xv,0,'');
 grp('gm','Input module',d.mo,d.ms,d.mv,15,'not connected (no CAN frames)');}
// Launch: says exactly which condition is missing, so you can see it will work before you try it
function launchCard(d){const why=[];
 if(!(d.arm||d.armc))why.push('arm it (IN2 switch or CAN button)');if(!d.cl)why.push('clutch in (IN1)');
 if(d.kmh>=5)why.push('under 5 km/h');if(!d.ign||d.kill)why.push('ignition on');if(d.rpm<1500)why.push('over 1500 rpm');
 const src=d.arm&&d.armc?'switch + CAN':d.arm?'switch':d.armc?'CAN button':'';
 card('launch','Launch control',d.launch?'HOLDING':(d.arm||d.armc)?'ARMED':'off',
  d.launch?`target ${d.lrpm} rpm · cutting ${d.cut} of 6 (${src})`:(src?'armed by '+src+'. ':'')+(why.length?'Needs: '+why.join(', '):'ready'))}
// CAN: the PMU's own frames only count as delivered when another device acknowledges them, so a bus with nothing
// else on it shows "no reply". Devices that only listen show up as an OK bus; devices that send are listed by ID.
const CANST=['not started','OK','errors','no reply','bus off'];
const CANWHY=['CAN chip not found','another device is answering','some errors: check termination (one 120 Ω at each end)',
 'nothing else is answering: no device on this bus, or check CAN H/L wiring and termination','too many errors: wiring fault, recovering'];
const KNOWN={0x300:'dash command',0x301:'dash command 2',0x302:'dash command 3',0x303:'H-bridge command',0x304:'PWM command',
 0x305:'launch button',0x310:'dash display (setup)',0x380:'input module status',0x384:'input module 1-4',
 0x385:'input module 5-8',0x386:'input module 9-12',0x387:'input module 13-16'};
function canCards(d){d.can.forEach((c,b)=>card('can'+b,'CAN'+(b+1)+' bus',CANST[c[0]],
  `<span class="${c[0]==1?'on':c[0]>=3?'flt':''}">${CANWHY[c[0]]}</span><br>${c[3]} received · ${c[4]} sent · ${c[5]} not sent · errors ${c[1]}/${c[2]}`));
 const live=d.dev.filter(v=>v[3]<2000);
 card('dev','CAN devices',live.length?live.length+' sending':'none sending',d.dev.length?d.dev.map(v=>
  `<span class="${v[3]<2000?'on':''}">0x${v[0].toString(16).toUpperCase()} ${KNOWN[v[0]]||'other device'} · CAN${v[1]+1} · ${v[3]<2000?'live':Math.round(v[3]/1000)+' s ago'}</span>`).join('<br>'):'no messages from other devices yet')}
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
  s.reserve(6000);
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
  s.remove(s.length() - 1);                   // reopen the object: inputs, launch detail and the CAN monitor follow
  s += ",\"in\":[";
  for (int i = 0; i < 7; i++) { if (i) s += ','; s += S.in[i] ? '1' : '0'; }
  s += "],\"iv\":[";
  for (int i = 0; i < 7; i++) { if (i) s += ','; s += String(S.inVolts[i], 2); }
  s += "],\"inn\":[";
  for (int i = 0; i < 7; i++) { if (i) s += ','; jsonStr(s, CFG.in[i].name); }
  snprintf(buf, sizeof buf, "],\"cl\":%d,\"arm\":%d,\"armc\":%d,\"cm\":%u,\"sl\":%d,\"crank\":%d,\"can\":[", S.clutch, S.launchArm,
           S.launchArmCan, S.cutMask, S.shiftLight, S.cranking);
  s += buf;
  for (int b = 0; b < 2; b++) {
    snprintf(buf, sizeof buf, "%s[%u,%u,%u,%lu,%lu,%lu]", b ? "," : "", S.canBus[b].state, S.canBus[b].tec, S.canBus[b].rec,
             (unsigned long)S.canBus[b].rx, (unsigned long)S.canBus[b].tx, (unsigned long)S.canBus[b].txFail);
    s += buf;
  }
  s += "],\"hx\":";                          // rev G IN8-IN22 and the CAN input module
  s += HAS_INPUT_MUX ? '1' : '0';
  s += ",\"xs\":[";
  for (int i = 0; i < IN_X_COUNT; i++) { if (i) s += ','; s += S.inX[i] ? '1' : '0'; }
  s += "],\"xv\":[";
  for (int i = 0; i < IN_X_COUNT; i++) { if (i) s += ','; s += String(S.inXVolts[i], 1); }
  s += "],\"mo\":";
  s += S.modOnline ? '1' : '0';
  s += ",\"ms\":[";
  for (int i = 0; i < IN_M_COUNT; i++) { if (i) s += ','; s += S.mod[i] ? '1' : '0'; }
  s += "],\"mv\":[";
  for (int i = 0; i < IN_M_COUNT; i++) { if (i) s += ','; s += String(S.modVolts[i], 1); }
  s += "],\"xn\":[";
  for (int i = IN_X_FIRST; i < CFG_INPUTS; i++) { if (i > IN_X_FIRST) s += ','; jsonStr(s, CFG.in[i].name); }
  s += "],\"dev\":[";
  for (int i = 0; i < S.canSeenN; i++) {
    snprintf(buf, sizeof buf, "%s[%u,%u,%lu,%lu]", i ? "," : "", S.canSeen[i].id, S.canSeen[i].bus, (unsigned long)S.canSeen[i].count,
             (unsigned long)(millis() - S.canSeen[i].lastMs));
    s += buf;
  }
  s += "]}";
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
