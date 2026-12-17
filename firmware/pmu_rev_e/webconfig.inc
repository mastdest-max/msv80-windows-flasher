// Configuration page and its endpoints (included by web.cpp). Writes need the PIN from the configuration.
static const char CFG_PAGE[] PROGMEM = R"HTML(<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>M50 PMU setup</title>
<style>
body{margin:0;background:#111215;color:#eceef1;font:16px system-ui,sans-serif}
header{background:#c8102e;padding:12px 16px;font-weight:700;font-size:20px;display:flex;justify-content:space-between}
header a{color:#fff;font-weight:400}
nav{display:flex;gap:6px;padding:8px 12px;overflow-x:auto}nav button{flex:none;width:auto;padding:0 14px}
main{padding:0 12px 90px;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(280px,1fr))}
.c{background:#1d2026;border-radius:10px;padding:12px}.c h3{margin:0 0 8px;font-size:16px}.c small{color:#a3a8b2}
label{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:6px 0;font-size:14px}
input,select{background:#2a2e36;color:#fff;border:1px solid #444a55;border-radius:6px;min-height:36px;font-size:15px;width:150px;box-sizing:border-box}
input[type=checkbox]{width:24px;min-height:24px}
button{min-height:44px;border:0;border-radius:8px;background:#33363e;color:#fff;font:600 16px system-ui;width:100%}
button.on{background:#c8102e}#bar{position:fixed;bottom:0;left:0;right:0;background:#1d2026;padding:10px 12px;display:flex;gap:8px}
#msg{padding:8px 12px;color:#ffcf5a}
</style></head><body><header>M50 PMU setup<a href="/">Dashboard</a></header>
<nav id="tabs"></nav><div id="msg"></div><main id="m"></main>
<div id="bar"><input id="pin" type="password" inputmode="numeric" placeholder="PIN" style="width:110px">
<button onclick="save()" class="on">Apply and save</button></div>
<script>
let C=null,tab='Outputs';const T=['Outputs','Inputs','Settings','Backup','Files'];
const SRC=['Off','Always on','With ignition','Input','Request only','Coolant above','Engine running','Follow output','Fan stage 2'];
const ITY=['Switch to ground','Switch to 12 V','Analog'];
const oid=(k,f)=>256+k*16+f, iid=(i,f)=>1024+i*16+f;
const msg=t=>document.getElementById('msg').textContent=t||'';
async function load(){C=await (await fetch('/cfg')).json();draw();
 msg(C.allowed?(C.dirty?'Changes applied but not saved':''):'Engine running or car moving: changes are locked');}
function v(id){return C.p[id]} function num(id,sc,step){return `<input type=number step="${step||'any'}" data-id="${id}" data-sc="${sc||1}" value="${(v(id)/(sc||1))}">`}
function sel(id,opts){return `<select data-id="${id}">${opts.map((o,i)=>`<option value="${i}"${v(id)==i?' selected':''}>${o}</option>`).join('')}</select>`}
function chk(id){return `<input type=checkbox data-id="${id}"${v(id)?' checked':''}>`}
function txt(key,val,n){return `<input data-key="${key}" maxlength="${n}" value="${val}">`}
function draw(){document.getElementById('tabs').innerHTML=T.map(t=>`<button class="${t==tab?'on':''}" onclick="tab='${t}';draw()">${t}</button>`).join('');
 let h='';
 if(tab=='Outputs'){C.on.forEach((n,k)=>{
  if(k<4){h+=`<div class=c><h3>${k+1} ${n}</h3><small>${['Ignition: hardware latch','Injector supply: hardware latch','Radiator fan: coolant temperatures (Settings)','Starter: clutch interlock and crank limit'][k]}. Limit ${C.lim[k]} A.</small><label>Current limit (A)${num(oid(k,4),10,0.1)}</label></div>`;return}
  h+=`<div class=c><h3>${k+1} ${txt('no'+k,n,11)}</h3><small>Rating ${C.lim[k]} A</small>
  <label>Switched by${sel(oid(k,0),SRC)}</label><label>Input no. / temp C / output no.${num(oid(k,1),1,1)}</label>
  <label>Manual request also switches it${chk(oid(k,2))}</label><label>Invert${chk(oid(k,3))}</label>
  <label>Current limit (A)${num(oid(k,4),10,0.1)}</label><label>PWM duty % (0 = full)${num(oid(k,5),1,1)}</label>
  <label>Soft start (ms)${num(oid(k,6),1,10)}</label><label>Flash (Hz, 0 = steady)${num(oid(k,7),10,0.1)}</label>
  <label>Follow delay (ms)${num(oid(k,8),1,10)}</label><label>Temperature hysteresis (C)${num(oid(k,9),1,1)}</label></div>`});
  h+=`<div class=c><small>Inputs are numbered 1-7 (IN1-IN7), 8-15 (sensors 1-8), 16-30 (IN8-IN22, rev G boards) and 31-46 (CAN input module 1-16). Set the number first, then the source. Fan stage 2 (40 A outputs only): on above the temperature, off below it minus the hysteresis; output 3 (stage 1) switches off while stage 2 runs, with a 200 ms gap.</small></div>`}
 if(tab=='Inputs'){C.in.forEach((n,i)=>{if(i>=15&&i<30&&!C.hx)return;
  if(i==15||i==30)h+=`<div class=c><h3>${i==15?'IN8-IN22 (fourth connector)':'CAN input module'}</h3><small>${i==15?'Inputs 16-30 in output sources.':'Inputs 31-46 in output sources. '+(C.mo?'Module connected.':'Module not connected: these inputs read off.')}</small></div>`;
  h+=`<div class=c><h3>${i<7?'IN'+(i+1):i<15?'Sensor '+(i-6):i<30?'IN'+(i-7):'Module '+(i-29)} ${txt('ni'+i,n,11)}</h3>
  <label>Type${sel(iid(i,0),ITY)}</label><label>5 V pull-up${chk(iid(i,1))}</label><label>Switch threshold (V)${num(iid(i,2),1000,0.01)}</label>
  <label>Point 1: volts${num(iid(i,3),1000,0.01)}</label><label>Point 1: value${num(iid(i,4),100,0.01)}</label>
  <label>Point 2: volts${num(iid(i,5),1000,0.01)}</label><label>Point 2: value${num(iid(i,6),100,0.01)}</label>
  <label>Unit${txt('iu'+i,C.iu[i],5)}</label><small>Now ${(i<7?C.iv[i]:i<15?C.av[i-7]:i<30?C.xv[i-15]:C.mv[i-30]).toFixed(2)} V</small></div>`})}
 if(tab=='Settings'){const g=[[1,'Launch rpm'],[2,'Shift light rpm'],[3,'Fan on (C)'],[4,'Fan off (C)'],[5,'Sleep after (min)'],[6,'Board temp warning (C)'],[7,'Board temp cut-back (C)'],[11,'Tyre circumference (mm)'],[12,'Tach pulses per rev']];
  h+=`<div class=c><h3>Engine and car</h3>${g.map(([id,n])=>`<label>${n}${num(id,1,1)}</label>`).join('')}</div>
  <div class=c><h3>Motion sensor mounting</h3><small>Which sensor axis points forward, left and up (1 X, 2 Y, 3 Z, minus = reversed)</small>
  <label>Car forward${num(8,1,1)}</label><label>Car left${num(9,1,1)}</label><label>Car up${num(10,1,1)}</label></div>
  <div class=c><h3>New PIN</h3><label>4 digits${`<input data-id="13" data-sc="1" type=number placeholder="unchanged">`}</label></div>`}
 if(tab=='Backup'){h+=`<div class=c><h3>Backup</h3><button onclick="dl()">Download configuration</button></div>
  <div class=c><h3>Restore</h3><input type=file id=up accept=".json"><button onclick="up()">Restore from file</button></div>
  <div class=c><h3>Factory reset</h3><small>Back to the built-in defaults (PIN 1234).</small><button onclick="reset()">Factory reset</button></div>`}
 if(tab=='Files'){document.getElementById('m').innerHTML=`<div class=c id=fwc><h3>Firmware</h3><small>Loading...</small></div><div class=c id=lgc><h3>Logs</h3></div>`;files();return}
 document.getElementById('m').innerHTML=h;}
const pin=()=>document.getElementById('pin').value;
const kb=n=>n>1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' kB';
async function files(){let F;try{F=await (await fetch('/fw')).json()}catch(e){msg('Board not answering');return}
 const dis=F.allowed?'':' disabled';
 const lock=F.allowed?'':'<p style="color:#ffcf5a">Ignition on, engine running or car moving: updates and downloads are locked.</p>';
 document.getElementById('fwc').innerHTML=`<h3>Firmware</h3><small>Running: ${F.version} (slot ${F.slot})</small>${lock}
  <input type=file id=fwf accept=".bin" style="width:100%;margin:8px 0"><button class=on onclick="fwUp()"${dis}>Install update</button>
  <div style="height:10px;background:#2a2e36;border-radius:5px;margin-top:8px"><div id=pb style="height:10px;width:0;background:#c8102e;border-radius:5px"></div></div>
  <small>Enter the PIN below first. Every output switches off during the update. Keep the phone close: if the upload stops, the old firmware keeps running. The board restarts by itself when it's done.</small>`;
 const logs=F.logs.slice().sort((a,b)=>a.n<b.n?1:-1);
 const rows=logs.map(l=>`<label><span>${l.n}${l.n==F.current?' (now)':''}<br><small>${kb(l.s)}</small></span><span style="display:flex;gap:6px"><button style="width:auto;padding:0 12px" onclick="lg('${l.n}')"${dis}>Download</button>${l.n==F.current?'':`<button style="width:auto;padding:0 12px" onclick="ld('${l.n}')"${dis}>Delete</button>`}</span></label>`).join('');
 document.getElementById('lgc').innerHTML=`<h3>Logs</h3>${F.sd?'':'<small>No SD card found.</small>'}${rows||(F.sd?'<small>No logs yet.</small>':'')}${logs.length>1?`<button onclick="ld('')"${dis}>Delete all old logs</button>`:''}`}
async function lg(n){msg('Downloading '+n+' ...');const r=await fetch(`/log?f=${n}&pin=${encodeURIComponent(pin())}`);
 if((r.headers.get('content-type')||'').includes('json')){const j=await r.json();msg('Not downloaded: '+j.error);return}
 if(!r.ok){msg('Not downloaded: HTTP '+r.status);return}
 const b=await r.blob();const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=n;document.body.appendChild(a);a.click();a.remove();msg('Downloaded '+n)}
async function ld(n){if(!confirm(n?`Delete ${n}?`:'Delete every log except the one being written now?'))return;
 const f=new URLSearchParams();f.set('pin',pin());if(n)f.set('f',n);else f.set('all','1');
 const r=await (await fetch('/log/delete',{method:'POST',body:f})).json();msg(r.error?'Not deleted: '+r.error:`Deleted ${r.deleted} log${r.deleted==1?'':'s'}`);files()}
function fwUp(){const fl=document.getElementById('fwf').files[0];if(!fl){msg('Choose the firmware .bin file first');return}
 if(!confirm(`Install ${fl.name}? Every output switches off and the board restarts.`))return;
 const fd=new FormData();fd.append('firmware',fl,fl.name);const x=new XMLHttpRequest();
 x.open('POST','/update?pin='+encodeURIComponent(pin()));msg('Uploading ...');
 x.upload.onprogress=e=>{if(e.lengthComputable)document.getElementById('pb').style.width=(100*e.loaded/e.total)+'%'};
 x.onload=()=>{let r={};try{r=JSON.parse(x.responseText)}catch(e){}
  if(r.ok){msg('Updated. The board is restarting: this page reloads in 15 s.');setTimeout(()=>location.reload(),15000)}
  else{msg('Not installed: '+(r.error||('HTTP '+x.status)));document.getElementById('pb').style.width='0'}};
 x.onerror=()=>msg('Upload failed: connection lost. The old firmware is still running.');x.send(fd)}
function collect(){const f=new URLSearchParams();f.set('pin',document.getElementById('pin').value);
 document.querySelectorAll('[data-id]').forEach(e=>{if(e.type=='number'&&e.value==='')return;
  const val=e.type=='checkbox'?(e.checked?1:0):Math.round(parseFloat(e.value)*parseFloat(e.dataset.sc||1));f.set('p'+e.dataset.id,val)});
 document.querySelectorAll('[data-key]').forEach(e=>f.set(e.dataset.key,e.value));return f}
async function post(url,f){const r=await (await fetch(url,{method:'POST',body:f})).json();if(r.error)msg('Not saved: '+r.error);else{await load();msg('Saved')}}
function save(){post('/cfg',collect())}
function dl(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(C,null,1)],{type:'application/json'}));a.download='m50-pmu-config.json';a.click()}
async function up(){const fl=document.getElementById('up').files[0];if(!fl)return;const j=JSON.parse(await fl.text());const f=new URLSearchParams();
 f.set('pin',document.getElementById('pin').value);for(const id in j.p)if(id!='13')f.set('p'+id,j.p[id]);
 (j.on||[]).forEach((n,k)=>f.set('no'+k,n));(j.in||[]).forEach((n,i)=>f.set('ni'+i,n));(j.iu||[]).forEach((n,i)=>f.set('iu'+i,n));post('/cfg',f)}
function reset(){if(!confirm('Reset every setting to the defaults?'))return;const f=new URLSearchParams();f.set('pin',document.getElementById('pin').value);post('/cfg/reset',f)}
load();
</script></body></html>)HTML";

static uint8_t webPinFails = 0;
static uint32_t webPinLockUntil = 0;

static bool pinOk() {
  if (millis() < webPinLockUntil) return false;
  if (server.arg("pin").toInt() == CFG.g.pin && server.arg("pin").length()) { webPinFails = 0; return true; }
  if (++webPinFails >= 5) { webPinLockUntil = millis() + 60000; webPinFails = 0; }
  return false;
}

static void jsonStr(String &s, const char *v) {
  s += '"';
  for (const char *p = v; *p; p++) if (*p != '"' && *p != '\\' && (uint8_t)*p >= 32) s += *p;
  s += '"';
}

static void cfgGetHandler() {
  String s;
  s.reserve(7000);
  char buf[48];
  snprintf(buf, sizeof buf, "{\"version\":%u,\"rev\":%u,\"dirty\":%d,\"allowed\":%d,\"p\":{", CFG.version, CFG.revision,
           configDirty, configChangeAllowed());
  s += buf;
  bool first = true;
  auto add = [&](uint16_t id) {
    int32_t v;
    if (configGet(CFG, id, v) != CS_OK || id == 0x000D) return;
    snprintf(buf, sizeof buf, "%s\"%u\":%ld", first ? "" : ",", id, (long)v);
    s += buf;
    first = false;
  };
  for (uint16_t id = 1; id <= 0x0C; id++) add(id);
  for (int k = 0; k < CH_COUNT; k++) for (int f = 0; f < 10; f++) if (k >= CH_LIGHTS || f == 4) add(0x0100 + k * 16 + f);
  for (int i = 0; i < CFG_INPUTS; i++) for (int f = 0; f < 7; f++) add(0x0400 + i * 16 + f);
  s += "},\"on\":[";
  for (int k = 0; k < CH_COUNT; k++) { if (k) s += ','; jsonStr(s, CFG.out[k].name); }
  s += "],\"lim\":[";
  for (int k = 0; k < CH_COUNT; k++) { if (k) s += ','; s += String(CH_LIMIT_A[k], 0); }
  s += "],\"in\":[";
  for (int i = 0; i < CFG_INPUTS; i++) { if (i) s += ','; jsonStr(s, CFG.in[i].name); }
  s += "],\"iu\":[";
  for (int i = 0; i < CFG_INPUTS; i++) { if (i) s += ','; jsonStr(s, CFG.in[i].unit); }
  s += "],\"iv\":[";
  for (int i = 0; i < 7; i++) { if (i) s += ','; s += String(S.inVolts[i], 2); }
  s += "],\"av\":[";
  for (int i = 0; i < 8; i++) { if (i) s += ','; s += String(S.ain[i], 2); }
  s += "],\"xv\":[";                          // rev G IN8-IN22 and the CAN input module, live volts
  for (int i = 0; i < IN_X_COUNT; i++) { if (i) s += ','; s += String(S.inXVolts[i], 2); }
  s += "],\"mv\":[";
  for (int i = 0; i < IN_M_COUNT; i++) { if (i) s += ','; s += String(S.modVolts[i], 2); }
  s += "],\"hx\":";
  s += HAS_INPUT_MUX ? '1' : '0';
  s += ",\"mo\":";
  s += S.modOnline ? '1' : '0';
  s += "}";
  server.send(200, "application/json", s);
}

static void cfgError(const String &e) { server.send(200, "application/json", "{\"error\":\"" + e + "\"}"); }

static void cfgPostHandler() {
  if (!pinOk()) { cfgError("wrong PIN (5 wrong tries lock it for a minute)"); return; }
  if (!configChangeAllowed()) { cfgError("engine running or car moving"); return; }
  PmuConfig c = CFG;
  // parameter ids: globals first, then sources' parameters before the sources themselves (see CAN_CONFIG.md)
  for (int pass = 0; pass < 2; pass++) {
    for (int a = 0; a < server.args(); a++) {
      String n = server.argName(a);
      if (n.length() < 2 || n[0] != 'p' || n == "pin") continue;
      uint16_t id = (uint16_t)n.substring(1).toInt();
      bool isSource = id >= 0x0100 && id < 0x0400 && (id & 15) == 0;
      if ((pass == 0) == isSource) continue;
      if (id == 0x000D && server.arg(a).length() == 0) continue;
      if (id >= 0x0100 && id < 0x0100 + CH_LIGHTS * 16 && (id & 15) != 4) continue;   // outputs 1-4: limit only
      CfgStatus st = configSet(c, id, server.arg(a).toInt());
      if (st != CS_OK) { cfgError("value " + String(id) + " out of range"); return; }
    }
  }
  for (int k = 0; k < CH_COUNT; k++)
    if (server.hasArg("no" + String(k))) strlcpy(c.out[k].name, server.arg("no" + String(k)).c_str(), CFG_NAME_LEN);
  for (int i = 0; i < CFG_INPUTS; i++) {
    if (server.hasArg("ni" + String(i))) strlcpy(c.in[i].name, server.arg("ni" + String(i)).c_str(), CFG_NAME_LEN);
    if (server.hasArg("iu" + String(i))) strlcpy(c.in[i].unit, server.arg("iu" + String(i)).c_str(), sizeof c.in[i].unit);
  }
  const char *why = configValidate(c);
  if (why) { cfgError(why); return; }
  CfgStatus st = configApply(c);
  if (st != CS_OK) { cfgError(st == CS_LOCKED ? "engine running or car moving" : "invalid"); return; }
  controlConfigChanged();
  if (configSave() != CS_OK) { cfgError("applied, but the flash write failed"); return; }
  server.send(200, "application/json", "{\"ok\":true}");
}

static void cfgResetHandler() {
  if (!pinOk()) { cfgError("wrong PIN"); return; }
  CfgStatus st = configFactoryReset();
  if (st != CS_OK) { cfgError(st == CS_LOCKED ? "engine running or car moving" : "flash write failed"); return; }
  controlConfigChanged();
  server.send(200, "application/json", "{\"ok\":true}");
}
