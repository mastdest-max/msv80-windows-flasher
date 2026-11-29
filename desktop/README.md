# MSV Bench for Windows

This is the Windows program. It is the same bench as the site: cable, logger, bus, tests, coding, repository, and inspect. It is not a picture of Windows inside the browser.

Unzip `MSV-Bench-1.3.2-win-x64.zip` and open `MSV Bench.exe`. Windows may say the publisher is unknown because the program is not signed. Choose Run anyway.

## Local assistant (1.3.2)

The Assistant tab has a **Local | Grok** switch. Local is the default when no xAI key is saved. With a saved xAI key and no saved choice the default is Grok — Local is one click away. Local works with no internet, no API key, and no credits.

### Commands (Local)

```
demo N52 MSV80
demo N54 MSD80
connect [to COM3] [as kdcan|xhp] [at 115200]
list ports
read live data
show codes
explain this RPM
what does this mean on N52 MSV80 / N54 MSD80
what does SA2 mean
save this as the profile for this car
compare to last session
PID 5C is oil temp on this car
parameter rpm is engine speed on this car
coolant is engine coolant temp on this car
call MAP manifold pressure on this car
forget PID 5C
remove parameter rpm
unlearn coolant
ignore 30FF, it's expected
what has this car learned
start learning
stop learning
pause learning
resume learning
undo
name this car …
note: …
reset learned ranges
disconnect
suggest …
```

Connect / list ports never open a COM port from the assistant — they guide you to the Cable tab (Web Serial needs your click). Live data is read from the Logger diagnostics snapshot. Show codes uses last fault codes, or allowlisted KWP fault-memory read(s) on the existing Cable session (may send `18 02 FF FF` and then `18 02 FF 00` after NRC `0x11`/`0x12`).

### Learning / undo

Learning runs while a real Cable link is up (not demo), independent of the Assistant tab, when **Learn from this car while connected** is on (default). It only watches Logger channel values already published into diagnostics — it never starts the Logger and never sends PID/live/KWP requests of its own. Channel values therefore only exist while the Logger is running; the status line says to start the Logger when connected with 0 samples. Sampling waits for DME ident (never writes an `unknown` car), pauses during flash/read/coding jobs, and skips implausible values. Knowledge saves are debounced; at most one session is auto-saved per connection when the link drops after real samples or codes (or when you say `save this as the profile`).

Per-car knowledge (schema v2) stores labels, expected codes, notes, saved sessions, and an undo stack. Observed ranges from Logger samples stay unless you `reset learned ranges` (itself undoable). Demo data is never learned.

### Demo

`demo N52 MSV80` / `demo N54 MSD80` overlays synthetic values. Banner: DEMO DATA — not from a car. N54/MSD80 is explanation-only (no flash, coding, or security support in MSV Bench).

### Ollama (optional, off by default)

Desktop only. Host is hard-coded to `http://127.0.0.1:11434`. Rephrases an already-computed Local answer as display text. Never parsed into commands. Unavailable in the web build.

### Suggestions

`suggest …` writes a markdown note under userData/assistant/suggestions (or a download on web). Notes for a future version — never executed, never auto-applied.

### Deliberately left out

- No separate ELM327 path — K+DCAN stays primary, xHP secondary; CableLink keeps its own ELM-style fallback.
- No MSD80 flash/coding/security paths.
- No clear codes, seed-key calculation, RSA delete, signature/checksum bypass, immobilizer/EWS, actuator tests, or adaptation resets from the assistant.

## What changed in 1.3.2

- Always-on live learner (shared knowledge store): learns while Cable is connected with Logger data, independent of the Assistant tab; start/stop/pause/resume learning commands; no unknown-car writes; debounced saves; one session auto-save per connection.
- Parameter label add/remove commands (`PID … is …`, `parameter …`, `forget` / `unlearn` / `remove`).
- Precise seed/security-access request refusals (obtain/transform/bytes-after-seed) with spaced-letter collapse; stronger output filters for seed-reply recipes.
- Ask-mode File no longer loops on needs-confirmation: commentOnly is an explicit flag; explicit File creates after closed fingerprints.
- Split hex VIN across RX/TX frames; bare UNC username; fingerprint legacy lookup; Local troubleshooting openers no longer blanket-refuse.

## What changed in 1.3.1

- Stronger assistant request refusals (seed-key / SA2 / bare flash-erase imperatives) with confusable normalization; output filters catch more computed-key forms.
- Job status no longer sticks after flash/read/coding (active flag); show-codes and autofile wait only on a live job.
- Persist/IPC failures cannot spawn autofile drafts; Ollama status skips the loopback probe while disabled.
- Split-VIN and UNC username redaction fixes; fingerprint hex tokens no longer collapse ordinary words like bad/dead/cafe.

## What changed in 1.2.2

- Main-process filing mode enforcement (Off / Ask / Auto), safer comment-batch scheduling, offline queue replay, capture redaction, and concurrent-filing fixes.
- Manual **File to GitHub** (user-initiated) remains allowed even when mode is Off; mode only gates assistant/auto filing.
- Stronger secret redaction (paths, emails, VIN, spaced token prefixes) and chat request sanitization in main.

## What changed in 1.2.1

- Assistant can file GitHub issues directly (desktop only) in addition to the existing prefilled-issue URL.
- Filing modes: Off / Ask me each time (default) / Automatic, with fingerprint grouping, comment batching, configurable new-issue limits, and an offline queue.
- GitHub token stored with Windows safeStorage; never exposed to the renderer.

## Assistant GitHub filing

1. Create a fine-grained personal access token: GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
2. Resource owner: the repo owner. Repository access: Only select repositories → `msv80-windows-flasher`. Permissions: Issues = Read and write (nothing else; Metadata read is automatic). Set an expiry.
3. In Assistant → Settings, paste the token and Save. Status should read that the token is encrypted with Windows safeStorage. The app verifies repo access before saving (offline verify failure still saves with a warning; 401/403/404 do not save).
4. Choose a mode (governs **assistant/auto** filing only):
   - **Off** — assistant/auto never files or flushes queued assistant items (they stay queued). Manual user-initiated **File to GitHub** is still allowed.
   - **Ask me each time** (default) — assistant drafts need an explicit user File click (`userConfirmed`). Confirmed items may flush from the offline queue; unconfirmed assistant items stay queued and never create a new issue. Repeats that only comment on an already-confirmed fingerprint are allowed.
   - **Automatic** — assistant may file without asking (still rate-limited / deduped). Reports are PUBLIC on `mastdest-max/msv80-windows-flasher` and include logs plus ECU identification, with keys/paths/VIN/emails redacted.
5. New-issue limit (Settings): 10 / 25 / 50 (default) / 100 / 250 / Unlimited per rolling 24 hours. Repeats of the same fingerprint never open a second issue — they append a comment at most every 10 minutes with aggregated occurrence counts and a trimmed hex/log excerpt (≤200 frames). A brand-new fingerprint is filed immediately.
6. Safety: more than 30 GitHub API calls in any 60-second window pauses filing for 60 seconds (`paused-safety`), even when Unlimited. Real rate limits (Retry-After / x-ratelimit-remaining 0 / “rate limit” text) pause until the reset (capped at 1 hour) and queue meanwhile. Auth/permission 403s return an error without pausing the gate. Mutating requests are serialized with a ~1 s gap.
7. Optional “Attach full capture” (manual/ask draft) sends a gzip+base64 capture split across comments (decode with `base64 -d | gunzip`), capped at 5 comments per fingerprint per hour. Automatic mode sends only the trimmed excerpt unless the capture fits in ≤3 parts.
8. Queued reports (offline / rate-limited / safety pause) show a count with Retry now; the app also retries on start and every 10 minutes (re-reading the **current** mode each run), and best-effort flushes pending comment batches on quit. Queue/batch state is redacted before disk write.
9. What is sent: redacted diagnostic report (environment, DME ident, errors, plausibility flags, log/hex excerpt), plus title/summary/severity/category. Tokens, keys, user paths, emails, and VINs are stripped before any compression or split. The assistant remains read-only toward the DME — never per-frame filing.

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

The zip lands in `desktop/release/` as `MSV-Bench-1.3.2-win-x64.zip`.

Plug the K+DCAN lead in, choose Cable, and press Connect. Windows asks which cable to use. For the xHP adapter, join its Wi-Fi and press Connect xHP Wi-Fi. The app opens the adapter port itself. You do not run the Python bridge.

Files you add in Repository are stored in your Windows user data folder, not in the website.
