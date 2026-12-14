// CAN1 (ESP32 TWAI) and CAN2 (MCP2515 on SPI). Message layout: data/network.py and m50-can.dbc.
#pragma once
#include "state.h"

struct CanFrame { uint32_t id; uint8_t len; uint8_t data[8]; };

void canBegin();
void canService();                         // receive, recover from bus-off, periodic transmit
bool can2Send(const CanFrame &f);          // MCP2515
bool can1Send(const CanFrame &f);          // TWAI
