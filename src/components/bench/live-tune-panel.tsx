import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/lib/msv/session";
import { loadE90Dbc } from "@/lib/msv/dbc-load";
import type { DbcDatabase } from "@/lib/msv/dbc";
import { EdgeToggle, LiveState, scanFrames, type CanFrame } from "@/lib/msv/can-monitor";
import { applyMode, captureBackup, restoreBackup, touchedLocalIds, DME_TARGET, type JobMode, type LiveJob } from "@/lib/msv/live-jobs";
import { MODULES, faultDetail, moduleAwake, readFaultMemory, type ModuleReport } from "@/lib/msv/modules";

type SeenFrame = { id: number; count: number; last: Uint8Array; at: number };

function parseHexBytes(text: string): Uint8Array | null {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return null;
  const out = new Uint8Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    if (!/^[0-9a-fA-F]{1,2}$/.test(parts[i])) return null;
    out[i] = Number.parseInt(parts[i], 16);
  }
  return out;
}

function hex(id: number): string {
  return `0x${id.toString(16).toUpperCase()}`;
}

// Quick-pick triggers for the steering-wheel (MFL) buttons on 0x1D6. Each is a
// rising edge when the button is pressed. "Radio" is RT_button (the Radio/
// Telephone key); the volume keys are the MHD-style map-switch choice.
const MFL_MESSAGE = 470; // 0x1D6
const MFL_PRESETS: { label: string; signal: string }[] = [
  { label: "Volume +", signal: "IncVolume" },
  { label: "Volume −", signal: "DecVolume" },
  { label: "Radio", signal: "RT_button" },
  { label: "Next", signal: "NextArrow" },
  { label: "Prev", signal: "PrevArrow" },
  { label: "Voice", signal: "VoiceCmd" },
];

export function LiveTunePanel({ onLock }: { onLock?: (locked: boolean) => void }) {
  const link = useSession((state) => state.link);
  const defaultCan500 = useSession((state) => state.can500);

  const [db, setDb] = useState<DbcDatabase | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);

  const [busBaud500, setBusBaud500] = useState(false); // K-CAN (100k) is the default guess for MFL
  const [monitoring, setMonitoring] = useState(false);
  const [seen, setSeen] = useState<Map<number, SeenFrame>>(new Map());

  // Readiness
  const [readyRows, setReadyRows] = useState<ModuleReport[] | null>(null);
  const [readyBusy, setReadyBusy] = useState(false);

  // Job definition
  const [triggerMsg, setTriggerMsg] = useState<number>(470); // 0x1D6 MFL
  const [triggerSig, setTriggerSig] = useState<string>("IncVolume");
  const [modeRows, setModeRows] = useState<{ label: string; localId: string; bytes: string }[]>([
    { label: "Off", localId: "", bytes: "" },
    { label: "On", localId: "", bytes: "" },
  ]);
  const [armed, setArmed] = useState(false);
  const [carReady, setCarReady] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<number | null>(null);

  const [recording, setRecording] = useState(false);

  const liveRef = useRef<LiveState | null>(null);
  const residualRef = useRef<Uint8Array>(new Uint8Array(0));
  const toggleRef = useRef<EdgeToggle | null>(null);
  const writingRef = useRef(false);
  const backupRef = useRef<Map<number, Uint8Array> | null>(null);
  // Raw capture: every drained chunk as hex, so a real-cable session can be
  // handed over to pin down the frame framing when the default does not match.
  const recordingRef = useRef(false);
  const recordRef = useRef<{ t: number; hex: string }[]>([]);
  const recordStartRef = useRef(0);

  useEffect(() => {
    loadE90Dbc()
      .then((loaded) => setDb(loaded))
      .catch((err) => setDbError(err instanceof Error ? err.message : "The CAN database did not load."));
  }, []);

  // A disconnect from anywhere resets this tab so nothing shows as live.
  useEffect(() => {
    if (!link) {
      setMonitoring(false);
      setArmed(false);
      recordingRef.current = false;
      setRecording(false);
    }
  }, [link]);

  const triggerMessage = db?.messages.get(triggerMsg) ?? null;

  const job: LiveJob | null = useMemo(() => {
    const modes: JobMode[] = [];
    for (const row of modeRows) {
      const localId = Number.parseInt(row.localId, 16);
      const bytes = parseHexBytes(row.bytes);
      if (!Number.isFinite(localId) || !bytes) return null;
      modes.push({ label: row.label || `Mode ${modes.length}`, steps: [{ localId, bytes }] });
    }
    if (modes.length < 1) return null;
    return { id: "live", name: "Live switch", target: DME_TARGET, modes };
  }, [modeRows]);

  // The live monitor loop: drain the lead, decode frames, update gauges, and
  // (when armed) advance the toggle and fire the matching write.
  useEffect(() => {
    if (!monitoring || !link || !db) return;
    liveRef.current = new LiveState(db);
    residualRef.current = new Uint8Array(0);
    const timer = window.setInterval(() => {
      const fresh = link.drainMonitor();
      if (fresh.length === 0) return;
      if (recordingRef.current) {
        // Record raw bytes before parsing — if the framing guess is wrong,
        // scanFrames finds nothing but these bytes are exactly what's needed.
        recordRef.current.push({ t: Date.now() - recordStartRef.current, hex: [...fresh].map((b) => b.toString(16).padStart(2, "0")).join("") });
      }
      const merged = new Uint8Array(residualRef.current.length + fresh.length);
      merged.set(residualRef.current, 0);
      merged.set(fresh, residualRef.current.length);
      const { frames, rest } = scanFrames(merged);
      residualRef.current = rest;
      if (frames.length === 0) return;

      liveRef.current?.ingest(frames);
      setSeen((prev) => {
        const next = new Map(prev);
        for (const frame of frames) {
          const entry = next.get(frame.id);
          if (entry) {
            entry.count += 1;
            entry.last = frame.data.slice();
            entry.at = Date.now();
          } else {
            next.set(frame.id, { id: frame.id, count: 1, last: frame.data.slice(), at: Date.now() });
          }
        }
        return next;
      });

      void maybeFire(frames);
    }, 100);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monitoring, link, db]);

  async function maybeFire(frames: CanFrame[]) {
    if (!armed || !job || !toggleRef.current || writingRef.current || !link) return;
    const sig = db?.messages.get(triggerMsg)?.signals.find((s) => s.name === triggerSig);
    if (!sig) return;
    // Only react to frames carrying the trigger message, decoded fresh.
    const hit = frames.find((f) => f.id === triggerMsg);
    if (!hit) return;
    const value = liveRef.current?.get(triggerMsg, triggerSig)?.value ?? 0;
    const nextMode = toggleRef.current.update(value);
    if (nextMode == null) return;
    writingRef.current = true;
    onLock?.(true);
    try {
      setStatus(`Button pressed. Applying "${job.modes[nextMode].label}".`);
      await applyMode(link, job, nextMode, (msg) => setStatus(msg));
      setActiveMode(nextMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The write stopped.");
      setArmed(false);
    } finally {
      writingRef.current = false;
      onLock?.(false);
    }
  }

  async function startMonitor() {
    if (!link) return;
    setError(null);
    setSeen(new Map());
    try {
      await link.beginMonitor(busBaud500);
      setMonitoring(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Monitor mode did not start.");
    }
  }

  function stopMonitor() {
    link?.endMonitor();
    setMonitoring(false);
    setArmed(false);
    recordingRef.current = false;
    setRecording(false);
  }

  function toggleRecording() {
    if (recording) {
      recordingRef.current = false;
      setRecording(false);
      return;
    }
    recordRef.current = [];
    recordStartRef.current = Date.now();
    recordingRef.current = true;
    setRecording(true);
  }

  function downloadCapture() {
    const header = "t_ms,bytes_hex";
    const rows = recordRef.current.map((entry) => `${entry.t},${entry.hex}`);
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `msv-raw-capture-${busBaud500 ? "500k" : "100k"}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function scanReadiness() {
    if (!link) return;
    setReadyBusy(true);
    const next: ModuleReport[] = [];
    try {
      for (const spec of MODULES) {
        let ident = await link.requestModule(spec.target, Uint8Array.of(0x1a, 0x80), 500);
        if (!moduleAwake(ident)) ident = await link.requestModule(spec.target, Uint8Array.of(0x1a, 0x90), 500);
        if (!moduleAwake(ident)) {
          next.push({ spec, state: "silent", detail: "No reply.", faults: [] });
          continue;
        }
        const faults = await readFaultMemory((payload) => link.requestModule(spec.target, payload, 800));
        next.push({ spec, state: faults.refused ? "refused" : "awake", detail: faultDetail(faults), faults: faults.codes });
      }
      setReadyRows(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The readiness scan stopped.");
    } finally {
      setReadyBusy(false);
    }
  }

  async function arm() {
    if (!link || !job) return;
    setError(null);
    try {
      setStatus("Reading current values for backup before arming.");
      const backup = await captureBackup(link, job);
      backupRef.current = backup;
      toggleRef.current = new EdgeToggle({ messageId: triggerMsg, signal: triggerSig, mode: "rising" }, job.modes.length);
      setArmed(true);
      setStatus(`Armed. ${hex(triggerMsg)} ${triggerSig} now cycles ${job.modes.map((m) => m.label).join(" → ")}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Arming failed.");
    }
  }

  async function restore() {
    if (!link || !backupRef.current) return;
    writingRef.current = true;
    onLock?.(true);
    try {
      await restoreBackup(link, DME_TARGET, backupRef.current, (msg) => setStatus(msg));
      setActiveMode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restore failed.");
    } finally {
      writingRef.current = false;
      onLock?.(false);
    }
  }

  const sortedSeen = [...seen.values()].sort((a, b) => a.id - b.id);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-line bg-surface p-4">
        <h2 className="font-medium">Live tune</h2>
        <p className="mt-2 text-sm text-muted">
          Watch a bus signal and have it drive a write to the DME — a steering-wheel button as a mode switch, the way MHD map-switching works. This assumes an already-unlocked (RSA-deleted) DME; it opens a coding session and writes with the same service the Coding tab uses. It never touches security access.
        </p>
        {dbError ? <p className="mt-2 text-sm text-danger">{dbError}</p> : null}
        {!link ? <p className="mt-2 text-sm text-muted">Connect the lead on the Cable tab first.</p> : null}
      </div>

      {/* Readiness */}
      <div className="rounded-lg border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-medium">1 · Check the car</h3>
          <button type="button" disabled={!link || readyBusy} className="h-10 rounded-md bg-lamp px-3 text-sm font-medium text-bg disabled:opacity-60" onClick={() => void scanReadiness()}>
            {readyBusy ? "Scanning…" : "Scan modules"}
          </button>
        </div>
        {readyRows ? (
          <ul className="mt-3 flex flex-col gap-1 text-sm">
            {readyRows.map((row) => (
              <li key={row.spec.id} className="flex items-baseline justify-between gap-3">
                <span>{row.spec.name} <span className="font-mono text-muted">{hex(row.spec.target)}</span></span>
                <span className={row.state === "silent" ? "text-muted" : row.faults.length ? "text-danger" : ""}>
                  {row.state === "silent" ? "silent" : row.faults.length ? `${row.faults.length} fault(s)` : "ok"}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Monitor / discovery */}
      <div className="rounded-lg border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-medium">2 · Listen to the bus</h3>
          <div className="flex items-center gap-2">
            <select className="h-10 rounded-md border border-line bg-surface px-2 text-sm" value={busBaud500 ? "500" : "100"} disabled={monitoring} onChange={(e) => setBusBaud500(e.target.value === "500")}>
              <option value="100">K-CAN 100k</option>
              <option value="500">PT-CAN 500k</option>
            </select>
            {monitoring ? (
              <>
                <button type="button" className={`h-10 rounded-md border px-3 text-sm ${recording ? "border-danger text-danger" : "border-line"}`} onClick={toggleRecording}>
                  {recording ? "Stop recording" : "Record raw"}
                </button>
                <button type="button" className="h-10 rounded-md border border-line px-3 text-sm" onClick={stopMonitor}>Stop</button>
              </>
            ) : (
              <button type="button" disabled={!link || !db} className="h-10 rounded-md bg-lamp px-3 text-sm font-medium text-bg disabled:opacity-60" onClick={() => void startMonitor()}>Start listening</button>
            )}
            {!monitoring && recordRef.current.length > 0 ? (
              <button type="button" className="h-10 rounded-md border border-line px-3 text-sm" onClick={downloadCapture}>Download capture</button>
            ) : null}
          </div>
        </div>
        {recording ? <p className="mt-2 text-xs text-danger">Recording raw bytes. Press the button you want to map a few times, then stop — every byte the lead sends is saved for working out the framing.</p> : null}
        <p className="mt-2 text-sm text-muted">
          Every frame that actually reaches the lead shows here, named where the database knows it. If {hex(470)} never appears on either bus speed, the gateway is not forwarding the steering-wheel message to this lead — tell me and we work out the wiring. Press the button you want to use and watch for the byte that flips.
        </p>
        {monitoring && sortedSeen.length === 0 ? <p className="mt-3 text-sm text-muted">Listening… no frames decoded yet.</p> : null}
        {sortedSeen.length > 0 ? (
          <div className="mt-3 max-h-64 overflow-auto rounded-md border border-line">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-raised text-muted">
                <tr><th className="px-3 py-1">ID</th><th className="px-3 py-1">Name</th><th className="px-3 py-1">Last bytes</th><th className="px-3 py-1">Count</th></tr>
              </thead>
              <tbody>
                {sortedSeen.map((frame) => (
                  <tr key={frame.id} className="border-t border-line">
                    <td className="px-3 py-1 font-mono">{hex(frame.id)}</td>
                    <td className="px-3 py-1">{db?.messages.get(frame.id)?.name ?? "—"}</td>
                    <td className="px-3 py-1 font-mono text-xs">{[...frame.last].map((b) => b.toString(16).padStart(2, "0")).join(" ")}</td>
                    <td className="px-3 py-1 tabular-nums">{frame.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {/* Job */}
      <div className="rounded-lg border border-line bg-surface p-4">
        <h3 className="font-medium">3 · Define the switch</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="w-full text-sm text-muted">Steering-wheel button (one click):</span>
          {MFL_PRESETS.map((preset) => {
            const active = triggerMsg === MFL_MESSAGE && triggerSig === preset.signal;
            const known = db?.messages.get(MFL_MESSAGE)?.signals.some((s) => s.name === preset.signal) ?? false;
            return (
              <button
                key={preset.signal}
                type="button"
                disabled={!known}
                className={`h-9 rounded-md border px-3 text-sm disabled:opacity-40 ${active ? "border-lamp bg-lamp-dim" : "border-line"}`}
                onClick={() => { setTriggerMsg(MFL_MESSAGE); setTriggerSig(preset.signal); }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            Trigger message
            <select className="h-10 rounded-md border border-line bg-surface px-2" value={triggerMsg} onChange={(e) => { setTriggerMsg(Number.parseInt(e.target.value, 10)); }}>
              {db ? [...db.messages.values()].map((m) => <option key={m.id} value={m.id}>{hex(m.id)} {m.name}</option>) : <option>loading…</option>}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Trigger signal (rising edge = press)
            <select className="h-10 rounded-md border border-line bg-surface px-2" value={triggerSig} onChange={(e) => setTriggerSig(e.target.value)}>
              {triggerMessage?.signals.map((s) => <option key={s.name} value={s.name}>{s.name}</option>) ?? <option>—</option>}
            </select>
          </label>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <span className="text-sm text-muted">Each press advances to the next mode. Local id and bytes are the values from your tune — this app does not supply them.</span>
          {modeRows.map((row, index) => (
            <div key={index} className="grid grid-cols-[1fr_auto_1fr_auto] items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">Label
                <input className="h-10 rounded-md border border-line bg-bg px-2 text-sm" value={row.label} onChange={(e) => setModeRows((rows) => rows.map((r, i) => i === index ? { ...r, label: e.target.value } : r))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">Local id (hex)
                <input className="h-10 w-24 rounded-md border border-line bg-bg px-2 font-mono text-sm" placeholder="40" value={row.localId} onChange={(e) => setModeRows((rows) => rows.map((r, i) => i === index ? { ...r, localId: e.target.value } : r))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">Bytes (hex)
                <input className="h-10 rounded-md border border-line bg-bg px-2 font-mono text-sm" placeholder="01" value={row.bytes} onChange={(e) => setModeRows((rows) => rows.map((r, i) => i === index ? { ...r, bytes: e.target.value } : r))} />
              </label>
              <button type="button" className="h-10 rounded-md border border-line px-2 text-sm disabled:opacity-40" disabled={modeRows.length <= 1} onClick={() => setModeRows((rows) => rows.filter((_, i) => i !== index))}>Remove</button>
            </div>
          ))}
          <button type="button" className="h-9 self-start rounded-md border border-line px-3 text-sm" onClick={() => setModeRows((rows) => [...rows, { label: `Mode ${rows.length}`, localId: "", bytes: "" }])}>Add mode</button>
        </div>
      </div>

      {/* Arm */}
      <div className="rounded-lg border border-danger/40 bg-surface p-4">
        <h3 className="font-medium">4 · Arm</h3>
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input className="mt-1" type="checkbox" checked={carReady} onChange={(e) => setCarReady(e.target.checked)} />
          <span>Engine running or ignition on as the switch is meant to be used, and I accept this writes live to the DME.</span>
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          {!armed ? (
            <button type="button" disabled={!link || !job || !carReady || !monitoring} className="h-11 rounded-md bg-danger px-3 text-sm font-medium text-bg disabled:opacity-50" onClick={() => void arm()}>
              Back up &amp; arm the switch
            </button>
          ) : (
            <button type="button" className="h-11 rounded-md border border-line px-3 text-sm" onClick={() => setArmed(false)}>Disarm</button>
          )}
          <button type="button" disabled={!backupRef.current} className="h-11 rounded-md border border-line px-3 text-sm disabled:opacity-40" onClick={() => void restore()}>
            Restore backup
          </button>
        </div>
        {!monitoring ? <p className="mt-2 text-xs text-muted">Start listening first — the switch reads the button from the live bus.</p> : null}
        {activeMode != null && job ? <p className="mt-2 text-sm">Current mode: <strong>{job.modes[activeMode]?.label}</strong></p> : null}
      </div>

      {status ? <p className="rounded-lg border border-line bg-raised px-3 py-2 text-sm">{status}</p> : null}
      {error ? <p className="rounded-lg border border-danger/50 bg-surface px-3 py-2 text-sm text-danger" role="alert">{error}</p> : null}
    </div>
  );
}
