#include "control.h"
#include "io.h"
#include "speed.h"
#include "settings.h"
#include <stdio.h>
State S; uint32_t g_ms=1000; uint32_t lastTach=0;
int setPulses=0, clrPulses=0; uint8_t lastMask=0; int maxCut=0;
void ioSetChannel(int ch,bool on){ if(S.kill) on=false; S.ch[ch].on=on; }
void ioIgnitionSet(){ if(!S.kill){setPulses++; S.ignLatched=true;} }
void ioIgnitionClear(){ clrPulses++; S.ignLatched=false; }
void ioSetCutMask(uint8_t m){ lastMask=m; S.cutMask=m; int n=__builtin_popcount(m); if(n>maxCut)maxCut=n; }
void ioSetShiftLight(bool on){ S.shiftLight=on; }
void ioSetLowSide(uint8_t m){ if(S.kill) m=0; S.lsMask=m; }
bool g_hold=true; void ioPowerHold(bool h){ g_hold=h; }
void ioSetPullups(uint64_t m){ S.pullups=m; }
void ioHBridge(int b,bool en,int8_t sp){ if(S.kill||S.thermalCut||S.hbFault[b]) en=false; S.hbEnabled[b]=en; S.hbSpeed[b]=en?sp:0; }
void speedoOutput(float){}
uint32_t tachLastEdgeUs(){ return S.rpm>0 ? micros() : 0; }
void step(int ms){ for(int i=0;i<ms;i+=5){ g_ms+=5; controlUpdate(); } }
int fails=0; void check(bool c,const char*m){ printf("%s %s\n", c?"PASS":"FAIL", m); if(!c)fails++; }
int main(){
  configDefaults(CFG);
  controlBegin();
  // 1. press START: ignition on, no crank on the same press
  S.startBtn=true; step(100); check(S.ignLatched,"first press turns ignition on"); check(!S.cranking,"no crank on the same press");
  S.startBtn=false; step(100);
  // 2. press START without clutch briefly: nothing
  S.startBtn=true; step(300); check(!S.cranking && S.ignLatched,"no crank without clutch, short press keeps ignition");
  S.startBtn=false; step(100);
  // 3. clutch in + hold START: cranks, stops when engine catches, then holding does NOT switch off
  S.clutch=true; S.startBtn=true; step(200); check(S.cranking,"cranks with clutch in");
  S.rpm=800; step(50); check(!S.cranking,"stops cranking once the engine catches");
  step(2000); check(S.ignLatched && clrPulses==0,"keeping START held after the start does not switch off");
  S.startBtn=false; S.clutch=false; step(100);
  // 4. launch: armed + clutch + stationary; rpm over target -> cuts, rotating
  S.launchArm=true; S.clutch=true; S.vehicleKmh=0; S.launchRpm=4500;
  S.rpm=4000; step(200); check(S.launchActive && S.cutMask==0,"below launch rpm: active but no cut");
  S.rpm=4700; step(200); check(S.cutMask!=0,"over launch rpm: cylinders cut");
  uint8_t m1=S.cutMask; step(40); check(S.cutMask!=m1 || __builtin_popcount(S.cutMask)>0,"cut pattern rotates / persists");
  S.rpm=5600; step(200); check(__builtin_popcount(S.cutMask)>=5,"far over target: most cylinders cut");
  S.rpm=4100; step(300); check(S.cutMask==0,"well under target: cut released");
  // 5. tach lost -> never cut
  S.rpm=0; step(100); check(S.cutMask==0,"no tach signal: no cut");
  // 6. clutch released -> launch ends
  S.rpm=5000; S.clutch=false; step(100); check(!S.launchActive && S.cutMask==0,"clutch up: launch off, no cut");
  // 7. flat shift: moving, WOT, clutch in -> holds rpm captured at shift
  S.launchArm=false; S.vehicleKmh=60; S.tpsPct=95; S.rpm=6200; S.clutch=true; step(20);
  check(S.flatShiftActive,"flat shift active on a WOT clutch-in shift"); S.rpm=6600; step(200); check(S.cutMask!=0,"flat shift cuts above the captured rpm");
  S.clutch=false; step(100); check(!S.flatShiftActive && S.cutMask==0,"flat shift ends with the clutch");
  // 8. hold limit: a cut never lasts more than 15 s
  S.launchArm=true; S.clutch=true; S.vehicleKmh=0; S.rpm=5200; step(16000); check(S.cutMask==0,"cut released after 15 s");
  S.launchArm=false; S.clutch=false; step(100);
  // 8. rev F: launch armed from a CAN button (Driver_Buttons 0x305): must keep arriving, released 300 ms after the last one
  S.clutch=true; S.vehicleKmh=0; S.rpm=3000; step(20);
  check(!S.launchActive,"CAN button: not armed before any frame");
  controlCanButtons(1); step(20); check(S.launchActive && S.launchArmCan,"CAN button pressed: launch armed with the clutch in");
  for(int i=0;i<10;i++){ controlCanButtons(1); step(100); } check(S.launchActive,"CAN button held (frames every 100 ms): stays armed");
  step(400); check(!S.launchActive && !S.launchArmCan,"CAN frames stop: disarmed within 300 ms");
  controlCanButtons(1); step(20); controlCanButtons(0); step(20); check(!S.launchActive,"CAN button released: disarmed");
  controlCanButtons(1); S.clutch=false; step(20); check(!S.launchActive,"CAN button without the clutch: no launch");
  S.clutch=true; S.vehicleKmh=20; controlCanButtons(1); step(20); check(!S.launchActive,"CAN button while moving: no launch");
  controlCanButtons(0); S.vehicleKmh=0; S.clutch=false; S.rpm=0; step(100);
  // 8b. launch hold on a simple engine (strong and weak engines): the rpm must settle on the target, not above it
  for(double gain: {20000.0, 14000.0, 9000.0}) for(int tgt: {2500, 3500, 4500, 6000}){
    if(gain/2+820 < tgt+400) continue;            // this engine can't rev that high anyway
    S.launchArm=true; S.clutch=true; S.vehicleKmh=0; S.launchRpm=tgt; double rpm=900; S.rpm=900;
    double sum=0; int n=0, lo=99999, hi=0;
    for(int i=0;i<800;i++){                       // 4 s, full throttle, 5 ms steps
      double power=(6-__builtin_popcount(S.cutMask))/6.0;
      rpm += (gain*power - 2*(rpm-820))*0.005; if(rpm>6800) rpm=6600;
      S.rpm=(int)rpm; step(5);
      if(i>=400){ sum+=rpm; n++; if(rpm<lo)lo=rpm; if(rpm>hi)hi=rpm; }
    }
    char m[120]; snprintf(m,sizeof m,"launch hold %d rpm (engine %.0f): average %.0f, range %d-%d",tgt,gain,sum/n,lo,hi);
    check(sum/n>tgt-100 && sum/n<tgt+100 && hi<tgt+550 && lo>tgt-400,m);   // the old "1 per 150 over" averaged 300-450 high
    S.launchArm=false; S.clutch=false; S.rpm=0; step(100);
  }
  // 9. kill: everything off, start refused
  { // two-stage fan: stage 1 = output 3, stage 2 = HC1 (default 100 C on, 96 C off), never both, 200 ms gap
    bool ign=S.ignLatched; S.ignLatched=true; S.coolantC=93; step(50);
    check(S.ch[CH_FAN].on && !S.ch[CH_HC1].on,"93 C: stage 1 on, stage 2 off");
    bool both=false; S.coolantC=101; int gap=0;
    for(int i=0;i<60;i++){ step(5); if(S.ch[CH_FAN].on&&S.ch[CH_HC1].on) both=true; if(!S.ch[CH_FAN].on&&!S.ch[CH_HC1].on) gap+=5; }
    check(!S.ch[CH_FAN].on && S.ch[CH_HC1].on,"101 C: stage 2 on, stage 1 off");
    check(gap>=190 && gap<=260,"break-before-make gap of about 200 ms going up");
    S.coolantC=97; step(100); check(S.ch[CH_HC1].on && !S.ch[CH_FAN].on,"97 C: stays on stage 2 (hysteresis to 96 C)");
    S.coolantC=95; gap=0;
    for(int i=0;i<60;i++){ step(5); if(S.ch[CH_FAN].on&&S.ch[CH_HC1].on) both=true; if(!S.ch[CH_FAN].on&&!S.ch[CH_HC1].on) gap+=5; }
    check(S.ch[CH_FAN].on && !S.ch[CH_HC1].on,"95 C: back to stage 1");
    check(gap>=190 && gap<=260,"break-before-make gap going down");
    check(!both,"the two stages were never on together");
    S.coolantC=101; step(400); S.coolantC=NAN; step(400);
    check(S.ch[CH_FAN].on && !S.ch[CH_HC1].on,"sensor failure: stage 1 on, stage 2 off");
    controlRequest(CH_HC1,true); step(50); check(!S.ch[CH_HC1].on,"a manual request can't switch stage 2 on");
    controlRequest(CH_HC1,false); S.coolantC=NAN; S.ignLatched=ign; step(400);
  }
  { // config: an output driven by an input (sensor 1 above 2.5 V switches AUX3), and it flashes when set to
    bool ign=S.ignLatched; S.rpm=0; S.vehicleKmh=0;
    PmuConfig c=CFG; check(configSet(c,0x0100+CH_AUX3*16+1,8)==CS_OK && configSet(c,0x0100+CH_AUX3*16+0,SRC_INPUT)==CS_OK,"config: AUX3 source = sensor 1 (parameter first, then source)");
    check(configSet(c,0x0400+7*16+2,2500)==CS_OK,"config: sensor 1 threshold 2.5 V");
    check(configApply(c)==CS_OK,"config applied with the engine stopped");
    S.ain[0]=1.0f; step(20); check(!S.ch[CH_AUX3].on,"sensor 1 low: AUX3 off");
    S.ain[0]=3.0f; step(20); check(S.ch[CH_AUX3].on,"sensor 1 high: AUX3 on");
    c=CFG; configSet(c,0x0100+CH_AUX3*16+7,20); configApply(c);           // flash at 2 Hz
    int changes=0; bool last=S.ch[CH_AUX3].on; for(int i=0;i<100;i++){ step(20); if(S.ch[CH_AUX3].on!=last){changes++; last=S.ch[CH_AUX3].on;} }
    check(changes>=6 && changes<=10,"flashing at about 2 Hz");
    S.ain[0]=0; configDefaults(CFG); step(20); check(!S.ch[CH_AUX3].on,"defaults again: AUX3 off");
    // locks and limits
    S.rpm=900; c=CFG; configSet(c,0x0001,5000); uint16_t rev=CFG.revision;
    check(configApply(c)==CS_LOCKED && CFG.g.launchRpm==LAUNCH_RPM_DEFAULT && CFG.revision==rev,"engine running: change refused");
    S.rpm=0; S.vehicleKmh=20; check(configApply(c)==CS_LOCKED,"car moving: change refused");
    S.vehicleKmh=0; check(configApply(c)==CS_OK && CFG.g.launchRpm==5000 && S.launchRpm==5000,"stopped: launch rpm changed");
    c=CFG; check(configSet(c,0x0100+CH_AUX5*16+4,300)==CS_OK && c.out[CH_AUX5].limitDa==150,"AUX5 limit 30 A clamped to its 15 A rating");
    check(configSet(c,0x0100+CH_HC1*16+4,500)==CS_OK && c.out[CH_HC1].limitDa==400,"HC1 limit 50 A clamped to 40 A");
    configApply(c); check(outputLimitA(CH_AUX5)==15.0f && outputLimitA(CH_HC1)==40.0f,"limits used by the protection");
    check(configSet(c,0x0400+2*16+0,INT_ANALOG)==CS_RANGE,"IN3 start button can't be changed to analog");
    check(configSet(c,0x0001,9000)==CS_RANGE,"launch rpm out of range refused");
    check(configSet(c,0x0100+CH_IGN*16+0,SRC_ON)==CS_RANGE && configSet(c,0x0100+CH_START*16+0,SRC_ON)==CS_RANGE,"ignition and starter logic can't be reassigned");
    check(configSet(c,0x0008,2)==CS_RANGE,"IMU axes must stay a permutation");
    configDefaults(CFG); S.launchRpm=LAUNCH_RPM_DEFAULT; S.ignLatched=ign; step(20);
  }
  { // rev E: thermal cut sheds AUX outputs and the H-bridges, keeps the fan rule and lights
    bool ign=S.ignLatched; S.ignLatched=true; controlRequest(CH_AUX1,true); controlRequest(CH_LIGHTS,true); controlHBridge(0,true,50);
    step(20); check(S.ch[CH_AUX1].on && S.hbEnabled[0] && S.hbSpeed[0]==50,"aux1 and bridge 1 on");
    S.tempC[0]=105; step(20); check(S.thermalCut && !S.ch[CH_AUX1].on && !S.hbEnabled[0] && S.ch[CH_LIGHTS].on,"thermal cut: aux1 and bridge off, lights on");
    S.tempC[0]=92; step(20); check(S.thermalCut,"still cut inside the hysteresis");
    S.tempC[0]=80; step(20); check(!S.thermalCut && S.ch[CH_AUX1].on,"cools: aux1 back");
    S.hbAmps[0]=20; step(200); check(S.hbFault[0] && !S.hbEnabled[0],"bridge over-current trips");
    S.hbAmps[0]=0; step(5200); check(!S.hbFault[0] && S.hbEnabled[0],"bridge retries after 5 s");
    controlHBridge(0,false,0); controlRequest(CH_AUX1,false); controlRequest(CH_LIGHTS,false); S.tempC[0]=NAN; S.ignLatched=ign; step(20);
  }
  { // rev E: sleep after the timeout with the ignition off; a start press wakes it
    bool ign=S.ignLatched; S.ignLatched=false; controlActivity(); step(20);
    check(g_hold && !S.sleeping,"awake right after activity");
    g_ms += SLEEP_AFTER_MS + 1000; step(20); check(S.sleeping && !g_hold,"asleep after the timeout: hold released");
    S.ignLatched=ign; step(20); if(S.ignLatched) check(!S.sleeping && g_hold,"ignition on: awake");
    S.ignLatched=true; step(20); check(!S.sleeping && g_hold,"awake with the ignition on"); S.ignLatched=ign; step(20);
  }
  { // radio follows ignition, amp turns on 1 s later and off with it; AUX3-8 follow requests
    bool savedKill=S.kill; S.kill=false;
    bool ign=S.ignLatched; S.ignLatched=false; step(20); S.ignLatched=true; step(20);
    check(S.ch[CH_RADIO].on && !S.ch[CH_AMP_REM].on,"radio on with ignition, amp not yet");
    step(1200); check(S.ch[CH_AMP_REM].on,"amp on after delay");
    controlRequest(CH_AUX5,true); step(20); check(S.ch[CH_AUX5].on,"aux5 on by request");
    controlRequest(CH_AUX5,false); step(20); check(!S.ch[CH_AUX5].on,"aux5 off by request");
    S.ignLatched=false; step(20); check(!S.ch[CH_RADIO].on && !S.ch[CH_AMP_REM].on,"radio and amp off with ignition");
    S.ignLatched=ign; S.kill=savedKill; step(20);
  }
  S.kill=true; step(50); check(!S.ch[CH_FAN].on && !S.ch[CH_START].on && S.cutMask==0,"kill: outputs off, no cut");
  // 10. engine running, hold START 1 s (no clutch) -> ignition off
  S.kill=false; S.rpm=900; S.startBtn=true; step(1200); check(!S.ignLatched,"hold START with engine running: ignition off");
  printf("max cylinders cut at once: %d\n%d failures\n", maxCut, fails); return fails;
}
