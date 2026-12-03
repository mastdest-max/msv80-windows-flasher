import { useMemo, useState } from "react";
import {
  parseExchangeHeader,
  verifyExchangeFile,
  parseZusbau,
  pickStockFlash,
  type ExchangeHeader,
  type ExchangeVerify,
  type ZusbauEntry,
  type FlashChoice,
} from "@/lib/msv/flash-set";

interface LoadedContainer {
  name: string;
  header: ExchangeHeader;
  verify: ExchangeVerify;
}

/**
 * WinKFP flash-set inspector. Load the .0pa / .0da containers (and optionally
 * the <SGTYP>.DAT index) from a WinKFP flash set to read their identification
 * headers, verify the Intel-HEX payload integrity, and resolve the correct
 * stock program + data pair for a DME by its hardware / software number.
 *
 * This is identify-and-verify only. It does not write to the car and it only
 * ever points at BMW's own stock files via the .DAT index — it is not a tool
 * for selecting or building a modified calibration. The actual flashing path
 * is the Flash tab.
 */
export function FlashSetPanel({ onLock: _onLock }: { onLock?: (locked: boolean) => void }) {
  const [containers, setContainers] = useState<LoadedContainer[]>([]);
  const [zusbau, setZusbau] = useState<ZusbauEntry[] | null>(null);
  const [zusbauName, setZusbauName] = useState<string | null>(null);
  const [hw, setHw] = useState("");
  const [sw, setSw] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const available = useMemo(() => containers.map((c) => c.name), [containers]);

  const pick: FlashChoice | null = useMemo(() => {
    if (!zusbau) return null;
    if (!hw.trim() && !sw.trim()) return null;
    return pickStockFlash(zusbau, { hw: hw.trim() || undefined, sw: sw.trim() || undefined }, available);
  }, [zusbau, hw, sw, available]);

  async function onFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setNote(null);
    const added: LoadedContainer[] = [];
    let nextZusbau = zusbau;
    let nextZusbauName = zusbauName;
    try {
      for (const file of Array.from(fileList)) {
        const text = await file.text();
        if (/\.0[pd]a$/i.test(file.name)) {
          added.push({
            name: file.name,
            header: parseExchangeHeader(text, file.name),
            verify: verifyExchangeFile(text),
          });
        } else if (/\.dat$/i.test(file.name)) {
          const rows = parseZusbau(text);
          if (rows.length > 0) {
            nextZusbau = rows;
            nextZusbauName = file.name;
          }
        }
      }
      if (added.length > 0) {
        setContainers((prev) => {
          const byName = new Map(prev.map((c) => [c.name.toUpperCase(), c] as const));
          for (const c of added) byName.set(c.name.toUpperCase(), c);
          return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
        });
      }
      if (nextZusbau !== zusbau) {
        setZusbau(nextZusbau);
        setZusbauName(nextZusbauName);
      }
      if (added.length === 0 && nextZusbau === zusbau) {
        setNote("No .0pa / .0da containers or a recognizable .DAT index in that selection.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-line bg-surface p-4">
        <p className="text-sm font-medium">WinKFP flash-set inspector</p>
        <p className="mt-1 text-sm text-muted">
          Load a flash set (the <span className="font-mono">.0pa</span> / <span className="font-mono">.0da</span> files, plus the{" "}
          <span className="font-mono">.DAT</span> index if you have it) to read their headers, verify payload integrity, and find the
          stock program + data pair for a given DME. Read-only — this does not flash the car.
        </p>
        <label className="mt-3 flex h-11 cursor-pointer items-center justify-center rounded-md border border-line text-sm">
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(e) => void onFiles(e.target.files)}
          />
          {busy ? "Reading…" : "Choose flash-set files"}
        </label>
        {note && <p className="mt-2 text-sm text-muted">{note}</p>}
        {zusbau && (
          <p className="mt-2 text-sm text-muted">
            Index loaded: <span className="font-mono">{zusbauName}</span> — {zusbau.length} assemblies.
          </p>
        )}
      </div>

      {zusbau && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-sm font-medium">Stock-restore picker</p>
          <p className="mt-1 text-sm text-muted">
            Enter the DME hardware and/or software number you read from the car; the matching stock files are resolved from the index.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              Hardware number (HW)
              <input
                value={hw}
                onChange={(e) => setHw(e.target.value)}
                placeholder="e.g. 8613002"
                className="h-11 rounded-md border border-line bg-bg px-2 font-mono"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Software number (SW)
              <input
                value={sw}
                onChange={(e) => setSw(e.target.value)}
                placeholder="e.g. 8619599"
                className="h-11 rounded-md border border-line bg-bg px-2 font-mono"
              />
            </label>
          </div>
          {pick ? (
            <div className="mt-3 rounded-md border border-line p-3 text-sm">
              <p>
                Assembly <span className="font-mono">{pick.entry.zb}</span> · HW{" "}
                <span className="font-mono">{pick.entry.hw}</span> · SW <span className="font-mono">{pick.entry.sw}</span>
              </p>
              <p className="mt-2">
                Program: <span className="font-mono">{pick.program}</span>{" "}
                <span className={pick.programAvailable ? "text-lamp" : "text-muted"}>
                  {pick.programAvailable ? "· loaded" : "· not loaded"}
                </span>
              </p>
              <p className="mt-1">
                Data: <span className="font-mono">{pick.data}</span>{" "}
                <span className={pick.dataAvailable ? "text-lamp" : "text-muted"}>
                  {pick.dataAvailable ? "· loaded" : "· not loaded"}
                </span>
              </p>
            </div>
          ) : hw.trim() || sw.trim() ? (
            <p className="mt-3 text-sm text-muted">No assembly in the index matches that number.</p>
          ) : null}
        </div>
      )}

      {containers.length > 0 && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-sm font-medium">Loaded containers ({containers.length})</p>
          <div className="mt-2 flex max-h-[28rem] flex-col gap-2 overflow-auto">
            {containers.map((c) => (
              <div key={c.name} className="rounded-md border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-medium">{c.name}</span>
                  <span className="text-muted">{c.header.kind}</span>
                  <span className={c.verify.ok ? "text-lamp" : "text-muted"}>
                    {c.verify.ok ? `✓ ${c.verify.bytes.toLocaleString()} bytes` : `✗ ${c.verify.error ?? "payload error"}`}
                  </span>
                </div>
                <p className="mt-1 font-mono text-sm text-muted">
                  {[
                    c.header.system && `sys ${c.header.system}`,
                    c.header.progstand && `prog ${c.header.progstand}`,
                    c.header.identification,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "no header fields"}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
