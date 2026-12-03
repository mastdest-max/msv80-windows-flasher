import { useMemo, useState } from "react";

type How = "menu" | "coding" | "firmware";

interface ClusterTweak {
  area: string;
  name: string;
  what: string;
  how: How;
  note?: string;
}

// Curated guide to what's actually changeable on an E90/E9x KOMBI (KMBI_PL2).
// Described at the feature level; the exact FSW/PSW token is confirmed against
// your own cluster's coding trace (per-bit option names aren't in the SP-DATEN
// DATEN set — they live in the SGBD/SWT tables). Applying a coding change is
// done on the Coding tab against KOMBI, backup-first.
const TWEAKS: ClusterTweak[] = [
  {
    area: "Displays",
    name: "Digital speed readout",
    what: "Show numeric speed in the lower display (the classic 'hidden menu' / BC-stalk feature, firmed up by coding on some builds).",
    how: "coding",
  },
  {
    area: "Displays",
    name: "Consumption / range field",
    what: "Enable or reorder the instantaneous/average consumption and range fields in the on-board computer.",
    how: "coding",
  },
  {
    area: "Displays",
    name: "Condition Based Service (CBS) detail",
    what: "Show full CBS service items and remaining distances rather than the summary icon.",
    how: "coding",
  },
  {
    area: "Warnings & chimes",
    name: "Seatbelt reminder gong",
    what: "Enable or disable the seatbelt warning chime/light.",
    how: "coding",
    note: "Legal-equipment item in many places — know your local rules before disabling.",
  },
  {
    area: "Warnings & chimes",
    name: "Lights-on / key reminder",
    what: "Adjust the exterior-lights-left-on and key-in reminder behaviour.",
    how: "coding",
  },
  {
    area: "Lighting",
    name: "Welcome / needle sweep",
    what: "Enable the gauge needle sweep and instrument welcome lighting at ignition on.",
    how: "coding",
  },
  {
    area: "On-cluster menu",
    name: "Units, language, time/date",
    what: "Temperature and distance units, display language, 12/24h clock.",
    how: "menu",
    note: "These are in the cluster's own BC menu — no coding needed.",
  },
  {
    area: "On-cluster menu",
    name: "Brightness / display content",
    what: "Dimming and which BC fields cycle with the stalk button.",
    how: "menu",
  },
  {
    area: "Startup image",
    name: "Custom boot image / splash",
    what: "A custom image when the cluster powers up.",
    how: "firmware",
    note:
      "Not an E90 cluster coding option. The E90 KOMBI shows a fixed illumination/needle sweep, not a bitmap you can replace. A custom image would mean modifying cluster firmware (brick/mileage/VIN risk) — a separate, much riskier project, not NCS coding. If you have a CIC/NBT head unit, its iDrive splash is a different target again.",
  },
];

const HOW_LABEL: Record<How, string> = {
  menu: "On-cluster menu",
  coding: "Coding (KOMBI)",
  firmware: "Firmware mod — not coding",
};

export function ClusterPanel({ onLock: _onLock }: { onLock?: (locked: boolean) => void }) {
  const [filter, setFilter] = useState<How | "all">("all");

  const areas = useMemo(() => {
    const shown = TWEAKS.filter((t) => filter === "all" || t.how === filter);
    const byArea = new Map<string, ClusterTweak[]>();
    for (const t of shown) {
      const list = byArea.get(t.area) ?? [];
      list.push(t);
      byArea.set(t.area, list);
    }
    return Array.from(byArea.entries());
  }, [filter]);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-line bg-surface p-4">
        <p className="text-sm font-medium">Instrument cluster (KOMBI) modding</p>
        <p className="mt-1 text-sm text-muted">
          What's changeable on the E90/E9x cluster, grouped by where you change it. Coding changes are applied on the{" "}
          <span className="font-medium">Coding</span> tab against <span className="font-mono">KOMBI</span> — it backs up the
          current coding first, so your stock features are preserved and reversible. The exact code token is confirmed from
          your own cluster's trace.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(["all", "coding", "menu", "firmware"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`h-9 rounded-md border border-line px-3 text-sm ${filter === f ? "bg-lamp text-bg font-medium" : "text-muted"}`}
            >
              {f === "all" ? "All" : HOW_LABEL[f]}
            </button>
          ))}
        </div>
      </div>

      {areas.map(([area, tweaks]) => (
        <div key={area} className="rounded-lg border border-line bg-surface p-4">
          <p className="text-sm font-medium">{area}</p>
          <div className="mt-2 flex flex-col gap-3">
            {tweaks.map((t) => (
              <div key={t.name} className="rounded-md border border-line p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{t.name}</span>
                  <span className={`text-sm ${t.how === "firmware" ? "text-muted" : "text-lamp"}`}>{HOW_LABEL[t.how]}</span>
                </div>
                <p className="mt-1 text-sm text-muted">{t.what}</p>
                {t.note ? <p className="mt-1 text-sm">{t.note}</p> : null}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
