#pragma once
// Bench model of the one ESP-IDF GPIO call the firmware uses: set a pin's output latch, configured or not.
#include "driver/twai.h"   // gpio_num_t, esp_err_t
esp_err_t gpio_set_level(gpio_num_t pin, uint32_t level);
