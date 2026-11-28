# MSV Bench for Windows

This is the Windows program. It is the same bench as the site: cable, logger, bus, tests, coding, repository, and inspect. It is not a picture of Windows inside the browser.

Unzip `MSV-Bench-1.2.1-win-x64.zip` and open `MSV Bench.exe`. Windows may say the publisher is unknown because the program is not signed. Choose Run anyway.

## What changed in 1.2.1

- Assistant can file GitHub issues directly (desktop only) in addition to the existing prefilled-issue URL.
- Filing modes: Off / Ask me each time (default) / Automatic, with fingerprint grouping, comment batching, configurable new-issue limits, and an offline queue.
- GitHub token stored with Windows safeStorage; never exposed to the renderer.

## Assistant GitHub filing

1. Create a fine-grained personal access token: GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
2. Resource owner: the repo owner. Repository access: Only select repositories → `msv80-windows-flasher`. Permissions: Issues = Read and write (nothing else; Metadata read is automatic). Set an expiry.
3. In Assistant → Settings, paste the token and Save. Status should read that the token is encrypted with Windows safeStorage.
4. Choose a mode:
   - **Off** — never draft or file.
   - **Ask me each time** (default) — show a drafted issue for File / Discard.
   - **Automatic** — file without asking (still rate-limited / deduped). Reports are PUBLIC on `mastdest-max/msv80-windows-flasher` and include logs plus ECU identification, with keys/paths/VIN redacted.
5. New-issue limit (Settings): 10 / 25 / 50 (default) / 100 / 250 / Unlimited per rolling 24 hours. Repeats of the same fingerprint never open a second issue — they append a comment at most every 10 minutes with aggregated occurrence counts and a trimmed hex/log excerpt (≤200 frames). A brand-new fingerprint is filed immediately.
6. Safety: more than 30 GitHub API calls in any 60-second window pauses filing for 60 seconds (`paused-safety`), even when Unlimited. Secondary rate limits (403/429 / Retry-After) pause until the reset (capped at 1 hour) and queue meanwhile. Mutating requests are serialized with a ~1 s gap.
7. Optional “Attach full capture” (manual/ask draft) sends a gzip+base64 capture split across comments (decode with `base64 -d | gunzip`), capped at 5 comments per fingerprint per hour. Automatic mode sends only the trimmed excerpt unless the capture fits in ≤3 parts.
8. Queued reports (offline / rate-limited / safety pause) show a count with Retry now; the app also retries on start and every 10 minutes, and best-effort flushes pending comment batches on quit.
9. What is sent: redacted diagnostic report (environment, DME ident, errors, plausibility flags, log/hex excerpt), plus title/summary/severity/category. Tokens, keys, Windows user paths, and VINs are stripped before any compression or split. The assistant remains read-only toward the DME — never per-frame filing.

If no token is saved, use **Open prefilled issue** as before.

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

The zip lands in `desktop/release/` as `MSV-Bench-1.2.1-win-x64.zip`.

Plug the K+DCAN lead in, choose Cable, and press Connect. Windows asks which cable to use. For the xHP adapter, join its Wi-Fi and press Connect xHP Wi-Fi. The app opens the adapter port itself. You do not run the Python bridge.

Files you add in Repository are stored in your Windows user data folder, not in the website.
