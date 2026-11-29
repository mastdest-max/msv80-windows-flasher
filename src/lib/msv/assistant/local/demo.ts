/**
 * Read-only demo overlay. Feeds synthetic channel values + labeled ident into
 * the diagnostics store. Never attaches a CableLink, never learns baselines,
 * never triggers autofile as real data.
 *
 * N52 values mirror logger sampleLog mid-trace shape (verified constants).
 * N54 values reuse Straight Six model.go Values at t≈0 (includes rail pressure).
 *
 * Intentionally does not import logger.ts (extensionless kdcan chain breaks Node tests).
 */

import type { DmeIdentSnapshot, LoggerChannelValue } from "../../diagnostics.ts";

export type DemoKind = "MSV80" | "MSD80";

export type DemoOverlay = {
  demo: true;
  dme: DemoKind;
  engine: "N52" | "N54";
  ident: DmeIdentSnapshot;
  channels: LoggerChannelValue[];
  codes: string[];
  banner: string;
};

const BANNER_BASE = "DEMO DATA — not from a car";
const BANNER_N54 =
  "DEMO DATA — not from a car. MSD80/N54 is explanation-only in MSV Bench: no flash, coding or security support.";

/** Channel meta aligned with logger.ts CHANNELS ids/units (subset used by demo/explain). */
const CHANNEL_META: Array<{ id: string; label: string; group: string; unit: string }> = [
  { id: "rpm", label: "Engine speed", group: "Engine", unit: "rpm" },
  { id: "load", label: "Engine load", group: "Engine", unit: "%" },
  { id: "timing", label: "Timing advance", group: "Engine", unit: "°" },
  { id: "speed", label: "Vehicle speed", group: "Engine", unit: "km/h" },
  { id: "voltage", label: "Module voltage", group: "Engine", unit: "V" },
  { id: "runtime", label: "Run time", group: "Engine", unit: "s" },
  { id: "plate", label: "Throttle plate", group: "Air", unit: "%" },
  { id: "map", label: "Manifold pressure", group: "Air", unit: "kPa" },
  { id: "baro", label: "Barometric pressure", group: "Air", unit: "kPa" },
  { id: "maf", label: "Mass air", group: "Air", unit: "g/s" },
  { id: "iat", label: "Intake air", group: "Air", unit: "°C" },
  { id: "stft", label: "Short fuel trim", group: "Fuel", unit: "%" },
  { id: "ltft", label: "Long fuel trim", group: "Fuel", unit: "%" },
  { id: "stft2", label: "Short trim bank 2", group: "Fuel", unit: "%" },
  { id: "ltft2", label: "Long trim bank 2", group: "Fuel", unit: "%" },
  { id: "rail", label: "Fuel rail pressure", group: "Fuel", unit: "kPa" },
  { id: "coolant", label: "Coolant", group: "Temperature", unit: "°C" },
  { id: "oil", label: "Engine oil", group: "Temperature", unit: "°C" },
];

/** N52 mid-sample from sampleLog()-style fixture (idle-ish with a small blip). */
const N52_FIXTURE: Record<string, number> = {
  rpm: 740,
  load: 18,
  timing: 6,
  speed: 0,
  voltage: 13.8,
  runtime: 120,
  plate: 12,
  map: 32,
  baro: 98,
  maf: 4.0,
  iat: 28,
  stft: -1.5,
  ltft: 2.4,
  stft2: -1,
  ltft2: 1.8,
  coolant: 86,
  oil: 90,
};

/** Static N54 snapshot derived from Straight Six Model.Values at t≈0. */
const N54_FIXTURE: Record<string, number> = {
  load: 14,
  coolant: 49,
  stft: 0,
  ltft: 2.2,
  stft2: 0,
  ltft2: 1.6,
  map: 48,
  rpm: 680,
  speed: 0,
  timing: 7,
  iat: 21,
  maf: 15,
  plate: 7,
  runtime: 0,
  baro: 101,
  voltage: 14.2,
  oil: 44,
  rail: 4800,
};

/** Build a demo overlay. Does not touch useSession or knowledge. */
export function buildDemoOverlay(dme: DemoKind, now = Date.now()): DemoOverlay {
  if (dme === "MSD80") {
    return {
      demo: true,
      dme: "MSD80",
      engine: "N54",
      ident: {
        program: "DEMO-N54B30",
        family: "MSD80",
        note: "Demo N54 MSD80 (explanation-only)",
        voltage: 14.2,
        ignitionOn: true,
      },
      channels: channelsFromMap(N54_FIXTURE, now),
      codes: ["30FF", "29CC", "P0301"],
      banner: BANNER_N54,
    };
  }

  return {
    demo: true,
    dme: "MSV80",
    engine: "N52",
    ident: {
      program: "DEMO-N52B30",
      family: "MSV80",
      note: "Demo N52 MSV80",
      voltage: 13.8,
      ignitionOn: true,
    },
    channels: channelsFromMap(N52_FIXTURE, now),
    codes: ["2A82", "P0128"],
    banner: BANNER_BASE,
  };
}

export function demoBanner(dme: DemoKind): string {
  return dme === "MSD80" ? BANNER_N54 : BANNER_BASE;
}

function channelsFromMap(map: Record<string, number>, t: number): LoggerChannelValue[] {
  const out: LoggerChannelValue[] = [];
  for (const ch of CHANNEL_META) {
    const value = map[ch.id];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    out.push({
      id: ch.id,
      label: ch.label,
      group: ch.group,
      unit: ch.unit,
      value,
      t,
    });
  }
  return out;
}

export function isDemoIdent(ident: DmeIdentSnapshot | null | undefined): boolean {
  if (!ident) return false;
  const program = (ident.program ?? "").toUpperCase();
  const note = (ident.note ?? "").toLowerCase();
  return program.startsWith("DEMO-") || note.includes("demo");
}
