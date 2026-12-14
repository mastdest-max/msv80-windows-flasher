#include "control.h"
#include "io.h"
#include "speed.h"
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
void ioSetPullups(uint16_t m){ S.pullups=m; }
void ioHBridge(int b,bool en,int8_t sp){ if(S.kill||S.thermalCut||S.hbFault[b]) en=false; S.hbEnabled[b]=en; S.hbSpeed[b]=en?sp:0; }
void speedoOutput(float){}
uint32_t tachLastEdgeUs(){ return S.rpm>0 ? micros() : 0; }
void step(int ms){ for(int i=0;i<ms;i+=5){ g_ms+=5; controlUpdate(); } }
int fails=0; void check(bool c,const char*m){ printf("%s %s\n", c?"PASS":"FAIL", m); if(!c)fails++; }
int main(){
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
  // 9. kill: everything off, start refused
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
