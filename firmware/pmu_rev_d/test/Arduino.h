#pragma once
#include <stdint.h>
#include <math.h>
#include <string.h>
#include <algorithm>
using std::min; using std::max;
extern uint32_t g_ms;
inline uint32_t millis(){return g_ms;} inline uint32_t micros(){return g_ms*1000u;}
template<class T> T constrain(T v,T lo,T hi){return v<lo?lo:(v>hi?hi:v);}
