# Input module firmware (rev A)

For `hw/input-module-rev-a`, the CAN input module with 16 inputs.

- **Build:** Arduino IDE with Arduino-ESP32 3.x, board **ESP32S3 Dev Module**, *USB CDC On Boot: Enabled*.
  Upload over the module's USB-C port.
- **Measures:** reads all 16 inputs every 5 ms (ADC1 for 1–10, ADC2 for 11–16; Wi-Fi stays off so ADC2 works).
- **Sends:** the input voltages on CAN at 50 Hz (`InMod_Volts1–4`, 0x384–0x387) and a status frame at 10 Hz
  (`InMod_Status`, 0x380).
- **Pull-ups:** the PMU's `InMod_Config` (0x398) sets which 5 V pull-ups are on. Until it hears from the PMU, all 16
  are on.
- **Module number:** solder jumpers JP3/JP4 set the module number 0–3, which adds the number to each CAN ID. The PMU
  currently reads module 0 only.
- **Blue LED:** slow blink = the PMU's settings are arriving; fast blink = nothing from the PMU.
- **Watchdog:** 2 s.

**Status:** compiles (25% of flash), but hasn't run on hardware yet. On the bench, check with SavvyCAN and
`out/m50-can.dbc` that the voltages match a multimeter at each input.
