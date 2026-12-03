import { useState } from "react";
import {
  MODULES,
  clearDetail,
  clearFaultMemory,
  faultDetail,
  moduleAwake,
  readFaultMemory,
  type ModuleReport,
  type ModuleSpec,
} from "@/lib/msv/modules";
import { useSession } from "@/lib/msv/session";

export function BusPanel() {
  const connected = useSession((state) => state.link !== null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<ModuleReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clearingId, setClearingId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");
  const [clearBusy, setClearBusy] = useState(false);
  const [clearMsg, setClearMsg] = useState<Record<string, string>>({});

  async function readOne(link: ReturnType<typeof useSession.getState>["link"], spec: ModuleSpec): Promise<ModuleReport> {
    if (!link) return { spec, state: "silent", detail: "No link.", faults: [] };
    let ident = await link.requestModule(spec.target, Uint8Array.of(0x1a, 0x80), 500);
    if (!moduleAwake(ident)) ident = await link.requestModule(spec.target, Uint8Array.of(0x1a, 0x90), 500);
    if (!moduleAwake(ident)) {
      return { spec, state: "silent", detail: "No identification reply at this address.", faults: [] };
    }
    const faults = await readFaultMemory((payload) => link.requestModule(spec.target, payload, 800));
    return {
      spec,
      state: faults.refused ? "refused" : "awake",
      detail: faultDetail(faults),
      faults: faults.codes,
    };
  }

  async function scan() {
    const link = useSession.getState().link;
    if (!link) return;
    setBusy(true);
    setError(null);
    setClearingId(null);
    setClearMsg({});
    const next: ModuleReport[] = [];
    try {
      for (const spec of MODULES) {
        next.push(await readOne(link, spec));
      }
      setRows(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The bus scan stopped.");
    } finally {
      setBusy(false);
    }
  }

  async function clearModule(spec: ModuleSpec) {
    const link = useSession.getState().link;
    if (!link) return;
    setClearBusy(true);
    try {
      const result = await clearFaultMemory((payload) => link.requestModule(spec.target, payload, 1500));
      // Re-read so the row reflects what the module actually holds now.
      const fresh = await readOne(link, spec);
      setRows((prev) => (prev ? prev.map((r) => (r.spec.id === spec.id ? fresh : r)) : prev));
      setClearMsg((prev) => ({ ...prev, [spec.id]: clearDetail(result) }));
      if (result.cleared) {
        setClearingId(null);
        setConfirm("");
      }
    } catch (err) {
      setClearMsg((prev) => ({ ...prev, [spec.id]: err instanceof Error ? err.message : "The clear stopped." }));
    } finally {
      setClearBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-line bg-surface p-4">
        <h2 className="font-medium">Diagnostic bus</h2>
        <p className="mt-2 text-sm text-muted">
          This lead does not sniff raw CAN frames. It asks each module the same way INPA does. Wheel speeds live in DSC. The transfer case lives in VTG. Valvetronic lives in the DME.
        </p>
        <button
          type="button"
          disabled={!connected || busy}
          className="mt-3 h-11 rounded-md bg-lamp px-3 text-sm font-medium text-bg disabled:opacity-60"
          onClick={() => void scan()}
        >
          {busy ? "Asking modules…" : "Scan modules"}
        </button>
        {!connected ? <p className="mt-3 text-sm text-muted">Connect the lead on the Cable tab first.</p> : null}
        {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
      </div>
      {rows ? (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => {
            const canClear = row.state === "awake" && row.faults.length > 0;
            const open = clearingId === row.spec.id;
            return (
              <li key={row.spec.id} className="rounded-lg border border-line bg-surface px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="font-medium">
                    {row.spec.name}
                    <span className="ml-2 font-mono text-sm text-muted">0x{row.spec.target.toString(16).toUpperCase()}</span>
                  </h3>
                  <span className="text-sm">{row.state === "silent" ? "Silent" : "Awake"}</span>
                </div>
                <p className="mt-1 text-sm text-muted">{row.spec.note}</p>
                <p className="mt-1 text-sm">{row.detail}</p>
                {row.faults.length > 0 ? (
                  <p className="mt-1 font-mono text-sm">Faults {row.faults.join(", ")}</p>
                ) : row.state === "awake" ? (
                  <p className="mt-1 text-sm text-muted">No fault entries in this reply.</p>
                ) : null}
                {clearMsg[row.spec.id] ? <p className="mt-1 text-sm">{clearMsg[row.spec.id]}</p> : null}
                {canClear && !open ? (
                  <button
                    type="button"
                    className="mt-2 h-9 rounded-md border border-line px-3 text-sm"
                    onClick={() => {
                      setClearingId(row.spec.id);
                      setConfirm("");
                    }}
                  >
                    Clear after repair…
                  </button>
                ) : null}
                {open ? (
                  <div className="mt-2 rounded-md border border-line p-3">
                    <p className="text-sm">
                      Only clear once the underlying fault is actually fixed — clearing does not repair anything, and a
                      live fault re-logs on the next cycle. For an SRS/airbag fault, do not clear to silence a warning
                      while the system is impaired; that light is the crash indicator.
                    </p>
                    <label className="mt-2 flex flex-col gap-1 text-sm">
                      Type <span className="font-mono">{row.spec.id.toUpperCase()}</span> to confirm the repair is done
                      <input
                        value={confirm}
                        onChange={(e) => setConfirm(e.target.value)}
                        className="h-11 rounded-md border border-line bg-bg px-2 font-mono"
                      />
                    </label>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={clearBusy || confirm.trim().toUpperCase() !== row.spec.id.toUpperCase()}
                        className="h-9 rounded-md bg-lamp px-3 text-sm font-medium text-bg disabled:opacity-40"
                        onClick={() => void clearModule(row.spec)}
                      >
                        {clearBusy ? "Clearing…" : "Clear fault memory"}
                      </button>
                      <button
                        type="button"
                        className="h-9 rounded-md border border-line px-3 text-sm"
                        onClick={() => {
                          setClearingId(null);
                          setConfirm("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-lg border border-line bg-raised p-4 text-sm text-muted">
          A scan reads identification and stored faults. It can clear a module&apos;s fault memory only after you confirm the
          underlying fault is repaired — it never codes a module.
        </div>
      )}
    </div>
  );
}
