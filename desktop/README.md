# MSV Bench for Windows

This is the Windows program. It is the same bench as the site: cable, logger, bus, tests, coding, repository, and inspect. It is not a picture of Windows inside the browser.

Unzip `MSV-Bench-1.2.0-win-x64.zip` and open `MSV Bench.exe`. Windows may say the publisher is unknown because the program is not signed. Choose Run anyway.

## What changed in 1.2.0

- In-app Assistant tab: read-only advisory chat over xAI, plausibility checks, per-car knowledge, and GitHub issue reports.
- API key stored with Windows safeStorage; knowledge JSON under userData/assistant.
- Developer knowledge updates can be imported from the repo or a local JSON file.

## What changed in 1.1.0

- Single-instance launch: a second start focuses the existing window instead of fighting for the COM port and bridge.
- Clean shutdown of the local HTTP server, xHP WebSocket bridge, and adapter sockets.
- xHP bridge bind errors on port 8770 are surfaced to the app instead of a silent timeout.
- Stronger WebSocket framing (size limits, close/pong, fragmentation, backpressure) and TCP keepalive.
- Safer USB lead permission checks, window navigation guards, and crash/reload logging under user data.
- Cable and Wi-Fi transport hardening with the same protocol bytes and UI flows as before.

## Build

From the project folder:

```bat
npm install
npm run desktop:dist
```

The zip lands in `desktop/release/` as `MSV-Bench-1.2.0-win-x64.zip`.

Plug the K+DCAN lead in, choose Cable, and press Connect. Windows asks which cable to use. For the xHP adapter, join its Wi-Fi and press Connect xHP Wi-Fi. The app opens the adapter port itself. You do not run the Python bridge.

Files you add in Repository are stored in your Windows user data folder, not in the website.
