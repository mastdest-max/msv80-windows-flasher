import { useEffect, useMemo, useState } from "react";
import { loadNcsReference, type NcsReference } from "@/lib/msv/ncs-load";
import type { FaWordKind } from "@/lib/msv/ncs-daten";

const KIND_LABEL: Record<FaWordKind, string> = {
  K: "Customer-codeable",
  E: "Development",
  H: "Retrofit / history",
};
const KIND_ORDER: FaWordKind[] = ["K", "E", "H"];

/**
 * Read-only NCS vehicle-order (FA/VO) reference. It translates the 4-character
 * E/H/K codes in the car's vehicle order into their plain German descriptions
 * (straight from the SP-DATEN AT.ZUS file), and shows the SGFAM module -> CABD
 * family map. Nothing here is written to the car — it's a lookup to make the
 * raw codes readable. The live coding write path lives in the Coding tab.
 */
export function FaVoPanel({ onLock: _onLock }: { onLock?: (locked: boolean) => void }) {
  const [ref, setRef] = useState<NcsReference | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kinds, setKinds] = useState<Set<FaWordKind>>(new Set(KIND_ORDER));

  useEffect(() => {
    let live = true;
    loadNcsReference()
      .then((r) => live && setRef(r))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "The NCS reference could not be loaded."));
    return () => {
      live = false;
    };
  }, []);

  const shownCodes = useMemo(() => {
    if (!ref) return [];
    const needle = query.trim().toUpperCase();
    return ref.faCodes.filter((c) => {
      if (!kinds.has(c.kind)) return false;
      if (!needle) return true;
      return c.code.toUpperCase().includes(needle) || c.description.toUpperCase().includes(needle);
    });
  }, [ref, query, kinds]);

  const shownModules = useMemo(() => {
    if (!ref) return [];
    const needle = query.trim().toUpperCase();
    if (!needle) return ref.sgFam;
    return ref.sgFam.filter(
      (m) => m.sg.toUpperCase().includes(needle) || m.sgbd.toUpperCase().includes(needle) || m.cabdRef.toUpperCase().includes(needle)
    );
  }, [ref, query]);

  function toggleKind(k: FaWordKind) {
    setKinds((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  if (error) {
    return (
      <div className="rounded-lg border border-line bg-surface p-4">
        <p className="text-sm font-medium">VO coding reference</p>
        <p className="mt-2 text-sm text-muted">{error}</p>
      </div>
    );
  }

  if (!ref) {
    return (
      <div className="rounded-lg border border-line bg-surface p-4">
        <p className="text-sm text-muted">Loading the coding reference…</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-line bg-surface p-4">
        <p className="text-sm font-medium">VO coding reference · {ref.chassis}</p>
        <p className="mt-1 text-sm text-muted">
          Every vehicle-order code translated to its factory description — a read-only lookup, nothing is written to the car.
          {" "}
          {ref.faCodes.length} codes, {ref.sgFam.length} modules.
        </p>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search code or description (e.g. MTFL, Tagfahrlicht, battery)…"
          className="mt-3 h-11 w-full rounded-md border border-line bg-bg px-3 text-sm"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {KIND_ORDER.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => toggleKind(k)}
              className={`h-9 rounded-md border border-line px-3 text-sm ${kinds.has(k) ? "bg-lamp text-bg font-medium" : "text-muted"}`}
            >
              {k} · {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-line bg-surface p-4">
        <p className="text-sm font-medium">Vehicle-order codes</p>
        {shownCodes.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No codes match.</p>
        ) : (
          <div className="mt-2 flex max-h-[28rem] flex-col gap-1 overflow-auto">
            {shownCodes.map((c, i) => (
              <div key={`${c.code}-${i}`} className="flex items-baseline gap-3 text-sm">
                <span className="w-16 shrink-0 font-mono">{c.code}</span>
                <span className="w-6 shrink-0 text-muted" title={KIND_LABEL[c.kind]}>
                  {c.kind}
                </span>
                <span>{c.description}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-line bg-surface p-4">
        <p className="text-sm font-medium">Module → CABD family</p>
        <p className="mt-1 text-sm text-muted">Which coding-description file family backs each control module.</p>
        {shownModules.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No modules match.</p>
        ) : (
          <div className="mt-2 flex max-h-80 flex-col gap-1 overflow-auto font-mono text-sm">
            {shownModules.map((m, i) => (
              <div key={`${m.sg}-${i}`} className="flex items-baseline gap-3">
                <span className="w-24 shrink-0">{m.sg}</span>
                <span className="w-24 shrink-0 text-muted">{m.cabdRef}</span>
                <span>{m.sgbd}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
