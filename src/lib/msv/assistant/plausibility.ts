import { baselineFor, baselineStd, classifyOperatingState, type KnowledgeStore, type OperatingState } from "./knowledge.ts";

export type PlausibilityKind = "range" | "frozen" | "scaling" | "baseline";
export type PlausibilitySeverity = "info" | "warn" | "error";

export type PlausibilityFlag = {
  channelId: string;
  kind: PlausibilityKind;
  severity: PlausibilitySeverity;
  message: string;
};

export type ChannelSample = {
  id: string;
  label?: string;
  unit?: string;
  value: number | null;
  t: number;
};

/** Static plausible ranges for common N52 / OBD channels (ids from logger.ts). */
export const STATIC_RANGES: Record<string, { min: number; max: number; unit: string; label: string }> = {
  rpm: { min: 0, max: 7500, unit: "rpm", label: "Engine speed" },
  dmeRpm: { min: 0, max: 30000, unit: "raw", label: "DME speed" },
  load: { min: 0, max: 100, unit: "%", label: "Engine load" },
  absload: { min: 0, max: 100, unit: "%", label: "Absolute load" },
  speed: { min: 0, max: 300, unit: "km/h", label: "Vehicle speed" },
  voltage: { min: 8, max: 16.5, unit: "V", label: "Module voltage" },
  coolant: { min: -40, max: 130, unit: "°C", label: "Coolant" },
  oil: { min: -40, max: 150, unit: "°C", label: "Engine oil" },
  iat: { min: -40, max: 100, unit: "°C", label: "Intake air" },
  lambda: { min: 0.6, max: 1.5, unit: "λ", label: "Lambda" },
  wideband1: { min: 0.6, max: 1.5, unit: "λ", label: "Wideband bank 1" },
  wideband2: { min: 0.6, max: 1.5, unit: "λ", label: "Wideband bank 2" },
  commandedLambda: { min: 0.7, max: 1.35, unit: "λ", label: "Commanded lambda" },
  maf: { min: 0, max: 250, unit: "g/s", label: "Mass air" },
  throttle: { min: 0, max: 100, unit: "%", label: "Throttle" },
  plate: { min: 0, max: 100, unit: "%", label: "Throttle plate" },
  pedal: { min: 0, max: 100, unit: "%", label: "Accelerator pedal" },
  timing: { min: -30, max: 60, unit: "°", label: "Timing advance" },
  map: { min: 0, max: 255, unit: "kPa", label: "Manifold pressure" },
  baro: { min: 60, max: 110, unit: "kPa", label: "Barometric pressure" },
  stft: { min: -40, max: 40, unit: "%", label: "Short fuel trim" },
  ltft: { min: -40, max: 40, unit: "%", label: "Long fuel trim" },
  o2: { min: 0, max: 1.3, unit: "V", label: "O2 sensor 1" },
  o2b: { min: 0, max: 1.3, unit: "V", label: "O2 sensor 2" },
  cat: { min: -40, max: 1100, unit: "°C", label: "Catalyst bank 1" },
  fuelRate: { min: 0, max: 80, unit: "L/h", label: "Fuel rate" },
};

const FROZEN_CHANNELS = new Set(["rpm", "coolant", "oil", "iat", "voltage", "lambda", "maf", "load", "throttle", "timing"]);
const FROZEN_MIN_SAMPLES = 8;
const FROZEN_WINDOW_MS = 8000;
const BASELINE_Z = 3;

export function checkPlausibility(opts: {
  channels: ChannelSample[];
  history?: ChannelSample[][];
  knowledge?: KnowledgeStore | null;
  carKey?: string | null;
  state?: OperatingState | string | null;
}): PlausibilityFlag[] {
  const flags: PlausibilityFlag[] = [];
  const latest = opts.channels.filter((c) => c.value != null && Number.isFinite(c.value));
  const byId: Record<string, number> = {};
  for (const ch of latest) {
    if (ch.value != null) byId[ch.id] = ch.value;
  }

  const state =
    opts.state ??
    classifyOperatingState({
      rpm: byId.rpm,
      load: byId.load,
      speed: byId.speed,
    });

  for (const ch of latest) {
    const value = ch.value as number;
    const range = STATIC_RANGES[ch.id];
    if (range) {
      if (value < range.min || value > range.max) {
        flags.push({
          channelId: ch.id,
          kind: "range",
          severity: "warn",
          message: `${range.label} ${value}${ch.unit ? ` ${ch.unit}` : ""} is outside the usual ${range.min}–${range.max} ${range.unit}.`,
        });
      }
    }

    const scaling = scalingHint(ch.id, value, ch.unit);
    if (scaling) flags.push(scaling);
  }

  if (opts.history && opts.history.length >= FROZEN_MIN_SAMPLES) {
    const engineRunning = (byId.rpm ?? 0) >= 500;
    if (engineRunning) {
      for (const id of FROZEN_CHANNELS) {
        const series = opts.history
          .map((snap) => snap.find((s) => s.id === id))
          .filter((s): s is ChannelSample => Boolean(s && s.value != null));
        if (series.length < FROZEN_MIN_SAMPLES) continue;
        const window = series.slice(-FROZEN_MIN_SAMPLES);
        const t0 = window[0].t;
        const t1 = window[window.length - 1].t;
        if (t1 - t0 < FROZEN_WINDOW_MS * 0.5) continue;
        const values = window.map((s) => s.value as number);
        const min = Math.min(...values);
        const max = Math.max(...values);
        const epsilon = id === "rpm" ? 5 : id === "voltage" ? 0.05 : 0.5;
        if (max - min <= epsilon) {
          flags.push({
            channelId: id,
            kind: "frozen",
            severity: "warn",
            message: `${id} has not changed for ~${Math.round((t1 - t0) / 1000)}s while the engine appears running — the stream may be stuck.`,
          });
        }
      }
    }
  }

  if (opts.knowledge && opts.carKey) {
    for (const ch of latest) {
      const value = ch.value as number;
      const stat = baselineFor(opts.knowledge, opts.carKey, ch.id, state);
      if (!stat || stat.n < 5) continue;
      const std = baselineStd(stat);
      if (std <= 0) continue;
      const z = Math.abs(value - stat.mean) / std;
      if (z >= BASELINE_Z) {
        flags.push({
          channelId: ch.id,
          kind: "baseline",
          severity: z >= 5 ? "error" : "warn",
          message: `${ch.label ?? ch.id} ${value} is ${z.toFixed(1)}σ from the learned ${state} baseline (mean ${stat.mean.toFixed(2)}, n=${stat.n}).`,
        });
      }
    }
  }

  return flags;
}

function scalingHint(id: string, value: number, unit?: string): PlausibilityFlag | null {
  const tempIds = new Set(["coolant", "oil", "iat", "cat", "cat2", "cat1b", "cat2b", "egt"]);
  if (tempIds.has(id) && value > 200 && value < 400) {
    return {
      channelId: id,
      kind: "scaling",
      severity: "warn",
      message: `${id} reads ${value}${unit ? ` ${unit}` : ""} — that looks like Kelvin or a missing −40 offset rather than °C.`,
    };
  }
  if (id === "voltage" && value > 20 && value < 200) {
    return {
      channelId: id,
      kind: "scaling",
      severity: "warn",
      message: `Voltage ${value} looks like tenths of a volt (×10) instead of volts.`,
    };
  }
  if (id === "rpm" && value > 8000 && value < 32000) {
    return {
      channelId: id,
      kind: "scaling",
      severity: "warn",
      message: `RPM ${value} looks like the raw OBD count before ÷4.`,
    };
  }
  if ((id === "lambda" || id === "wideband1" || id === "wideband2") && value > 1.99) {
    return {
      channelId: id,
      kind: "scaling",
      severity: "info",
      message: `${id} ≈ ${value} is often a stub / not-ready reading on this DME.`,
    };
  }
  return null;
}
