export type OperatingState = "key_on_engine_off" | "idle" | "cruise" | "load" | "unknown";

export type BaselineStat = {
  n: number;
  mean: number;
  m2: number;
  min: number;
  max: number;
  unit: string;
  updated: number;
};

export type KnownError = {
  id: string;
  pattern: string;
  explanation: string;
  fix: string;
  source: "user" | "developer" | "bot";
  added: number;
};

export type Correction = {
  id: string;
  channelId?: string;
  text: string;
  expected?: number;
  unit?: string;
  source: "user" | "developer" | "bot";
  added: number;
};

export type CarNote = {
  id: string;
  text: string;
  added: number;
};

export type CarKnowledge = {
  carKey: string;
  label: string;
  dmeIdent?: string;
  baselines: { [channelId: string]: { [state: string]: BaselineStat } };
  knownErrors: KnownError[];
  corrections: Correction[];
  notes: CarNote[];
};

export type KnowledgeStore = {
  version: 1;
  cars: { [carKey: string]: CarKnowledge };
};

export type DeveloperUpdates = {
  version: number;
  updated?: string;
  knownErrors?: Array<Partial<KnownError> & { id: string; pattern: string; explanation: string; fix: string }>;
  corrections?: Array<Partial<Correction> & { id: string; text: string }>;
};

export type RelevantContext = {
  carKey: string | null;
  knownErrors: KnownError[];
  corrections: Correction[];
  baselines: Array<{ channelId: string; state: string; stat: BaselineStat }>;
  notes: CarNote[];
};

const MAX_JSON_CHARS = 2 * 1024 * 1024;
const MAX_ENTRIES = 500;
const MAX_FIELD = 2000;

export function emptyKnowledge(): KnowledgeStore {
  return { version: 1, cars: {} };
}

export function carKeyFor(ident: { program?: string | null; family?: string | null; label?: string | null } | string | null | undefined): string {
  if (ident == null) return "unknown";
  if (typeof ident === "string") {
    const cleaned = ident.trim().replace(/\s+/g, "_").slice(0, 64);
    return cleaned || "unknown";
  }
  const program = (ident.program ?? "").trim();
  const family = (ident.family ?? "").trim();
  if (program) return program.replace(/\s+/g, "_").slice(0, 64);
  if (family) return family.replace(/\s+/g, "_").slice(0, 64);
  if (ident.label) return String(ident.label).trim().replace(/\s+/g, "_").slice(0, 64) || "unknown";
  return "unknown";
}

export function classifyOperatingState(channels: {
  rpm?: number | null;
  load?: number | null;
  speed?: number | null;
  [id: string]: number | null | undefined;
}): OperatingState {
  const rpm = num(channels.rpm) ?? num(channels.dmeRpm);
  const load = num(channels.load) ?? num(channels.absload) ?? num(channels.dmeLoad);
  const speed = num(channels.speed);

  if (rpm == null && load == null && speed == null) return "unknown";
  if (rpm != null && rpm < 100) return "key_on_engine_off";
  if (rpm != null && rpm >= 500 && rpm <= 1100 && (speed == null || speed < 5) && (load == null || load < 30)) {
    return "idle";
  }
  if (speed != null && speed >= 30 && (load == null || load < 55) && (rpm == null || rpm < 3500)) {
    return "cruise";
  }
  if ((load != null && load >= 55) || (rpm != null && rpm >= 3500)) return "load";
  if (rpm != null && rpm >= 500) return "idle";
  return "unknown";
}

function num(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function ensureCar(store: KnowledgeStore, carKey: string, label?: string): CarKnowledge {
  const existing = store.cars[carKey];
  if (existing) return existing;
  const car: CarKnowledge = {
    carKey,
    label: label ?? carKey,
    baselines: {},
    knownErrors: [],
    corrections: [],
    notes: [],
  };
  store.cars[carKey] = car;
  return car;
}

/** Welford online update for mean / variance (m2). */
export function updateBaseline(
  store: KnowledgeStore,
  carKey: string,
  channelId: string,
  state: OperatingState | string,
  value: number,
  unit: string,
  label?: string,
): KnowledgeStore {
  if (!Number.isFinite(value) || !channelId) return store;
  const next = cloneStore(store);
  const car = ensureCar(next, carKey, label);
  const byState = car.baselines[channelId] ?? (car.baselines[channelId] = {});
  const prev = byState[state];
  const now = Date.now();
  if (!prev || prev.n <= 0) {
    byState[state] = { n: 1, mean: value, m2: 0, min: value, max: value, unit, updated: now };
    return next;
  }
  const n = prev.n + 1;
  const delta = value - prev.mean;
  const mean = prev.mean + delta / n;
  const delta2 = value - mean;
  byState[state] = {
    n,
    mean,
    m2: prev.m2 + delta * delta2,
    min: Math.min(prev.min, value),
    max: Math.max(prev.max, value),
    unit: unit || prev.unit,
    updated: now,
  };
  return next;
}

export function baselineFor(
  store: KnowledgeStore,
  carKey: string,
  channelId: string,
  state: OperatingState | string,
): BaselineStat | null {
  return store.cars[carKey]?.baselines?.[channelId]?.[state] ?? null;
}

export function baselineStd(stat: BaselineStat): number {
  if (stat.n < 2) return 0;
  return Math.sqrt(stat.m2 / (stat.n - 1));
}

export function addKnownError(store: KnowledgeStore, carKey: string, entry: Omit<KnownError, "added"> & { added?: number }): KnowledgeStore {
  const next = cloneStore(store);
  const car = ensureCar(next, carKey);
  const id = String(entry.id || "").slice(0, 128);
  if (!id) return store;
  const cleaned: KnownError = {
    id,
    pattern: String(entry.pattern || "").slice(0, MAX_FIELD),
    explanation: String(entry.explanation || "").slice(0, MAX_FIELD),
    fix: String(entry.fix || "").slice(0, MAX_FIELD),
    source: entry.source === "developer" || entry.source === "bot" ? entry.source : "user",
    added: entry.added ?? Date.now(),
  };
  car.knownErrors = [...car.knownErrors.filter((e) => e.id !== id), cleaned].slice(-MAX_ENTRIES);
  return next;
}

export function addCorrection(
  store: KnowledgeStore,
  carKey: string,
  entry: Omit<Correction, "added"> & { added?: number },
): KnowledgeStore {
  const next = cloneStore(store);
  const car = ensureCar(next, carKey);
  const id = String(entry.id || "").slice(0, 128);
  if (!id || !entry.text) return store;
  const cleaned: Correction = {
    id,
    text: String(entry.text).slice(0, MAX_FIELD),
    source: entry.source === "developer" || entry.source === "bot" ? entry.source : "user",
    added: entry.added ?? Date.now(),
  };
  if (entry.channelId) cleaned.channelId = String(entry.channelId).slice(0, 64);
  if (typeof entry.expected === "number" && Number.isFinite(entry.expected)) cleaned.expected = entry.expected;
  if (entry.unit) cleaned.unit = String(entry.unit).slice(0, 32);
  car.corrections = [...car.corrections.filter((e) => e.id !== id), cleaned].slice(-MAX_ENTRIES);
  return next;
}

export function removeEntry(
  store: KnowledgeStore,
  carKey: string,
  kind: "knownErrors" | "corrections" | "notes" | "baselines",
  id: string,
  channelId?: string,
  state?: string,
): KnowledgeStore {
  const next = cloneStore(store);
  const car = next.cars[carKey];
  if (!car) return store;
  if (kind === "knownErrors") car.knownErrors = car.knownErrors.filter((e) => e.id !== id);
  else if (kind === "corrections") car.corrections = car.corrections.filter((e) => e.id !== id);
  else if (kind === "notes") car.notes = car.notes.filter((e) => e.id !== id);
  else if (kind === "baselines" && channelId) {
    if (state && car.baselines[channelId]) {
      delete car.baselines[channelId][state];
      if (Object.keys(car.baselines[channelId]).length === 0) delete car.baselines[channelId];
    } else {
      delete car.baselines[channelId];
    }
  }
  return next;
}

export function clearCar(store: KnowledgeStore, carKey: string): KnowledgeStore {
  const next = cloneStore(store);
  delete next.cars[carKey];
  return next;
}

export function clearAll(store: KnowledgeStore): KnowledgeStore {
  return emptyKnowledge();
}

export function mergeDeveloperUpdates(store: KnowledgeStore, updates: unknown, carKey = "_shared"): { store: KnowledgeStore; added: number; skipped: number; error?: string } {
  const parsed = validateDeveloperUpdates(updates);
  if ("error" in parsed) return { store, added: 0, skipped: 0, error: parsed.error };

  let next = cloneStore(store);
  let added = 0;
  let skipped = 0;
  ensureCar(next, carKey, "Shared developer fixes");
  const now = Date.now();
  const seenErrors = new Set((next.cars[carKey]?.knownErrors ?? []).map((e) => e.id));
  const seenCorrections = new Set((next.cars[carKey]?.corrections ?? []).map((e) => e.id));

  for (const err of parsed.knownErrors) {
    if (seenErrors.has(err.id)) {
      skipped += 1;
      continue;
    }
    seenErrors.add(err.id);
    next = addKnownError(next, carKey, { ...err, source: "developer", added: now });
    added += 1;
  }
  for (const corr of parsed.corrections) {
    if (seenCorrections.has(corr.id)) {
      skipped += 1;
      continue;
    }
    seenCorrections.add(corr.id);
    next = addCorrection(next, carKey, { ...corr, source: "developer", added: now });
    added += 1;
  }
  return { store: next, added, skipped };
}

function validateDeveloperUpdates(updates: unknown):
  | { knownErrors: KnownError[]; corrections: Correction[] }
  | { error: string } {
  if (updates == null || typeof updates !== "object") return { error: "Updates must be a JSON object." };
  const raw = updates as Record<string, unknown>;
  if (raw.version !== 1 && raw.version !== "1") return { error: "Unsupported updates version." };
  const knownErrors: KnownError[] = [];
  const corrections: Correction[] = [];
  const errs = Array.isArray(raw.knownErrors) ? raw.knownErrors : [];
  const corrs = Array.isArray(raw.corrections) ? raw.corrections : [];
  if (errs.length + corrs.length > MAX_ENTRIES) return { error: "Too many update entries." };

  for (const item of errs) {
    if (!item || typeof item !== "object") return { error: "Invalid knownErrors entry." };
    const e = item as Record<string, unknown>;
    if (typeof e.id !== "string" || typeof e.pattern !== "string" || typeof e.explanation !== "string" || typeof e.fix !== "string") {
      return { error: "knownErrors entries need id, pattern, explanation, fix." };
    }
    if (e.id.length > 128 || e.pattern.length > MAX_FIELD || e.explanation.length > MAX_FIELD || e.fix.length > MAX_FIELD) {
      return { error: "knownErrors entry is oversized." };
    }
    knownErrors.push({
      id: e.id,
      pattern: e.pattern,
      explanation: e.explanation,
      fix: e.fix,
      source: "developer",
      added: Date.now(),
    });
  }
  for (const item of corrs) {
    if (!item || typeof item !== "object") return { error: "Invalid corrections entry." };
    const e = item as Record<string, unknown>;
    if (typeof e.id !== "string" || typeof e.text !== "string") return { error: "corrections need id and text." };
    if (e.id.length > 128 || e.text.length > MAX_FIELD) return { error: "corrections entry is oversized." };
    const corr: Correction = { id: e.id, text: e.text, source: "developer", added: Date.now() };
    if (typeof e.channelId === "string") corr.channelId = e.channelId.slice(0, 64);
    if (typeof e.expected === "number" && Number.isFinite(e.expected)) corr.expected = e.expected;
    if (typeof e.unit === "string") corr.unit = e.unit.slice(0, 32);
    corrections.push(corr);
  }
  return { knownErrors, corrections };
}

export function relevantEntries(
  knowledge: KnowledgeStore,
  carKey: string | null,
  context: { logText?: string; channelIds?: string[]; errorText?: string } = {},
): RelevantContext {
  const shared = knowledge.cars["_shared"];
  const car = carKey ? knowledge.cars[carKey] : undefined;
  const hay = `${context.logText ?? ""}\n${context.errorText ?? ""}`.toLowerCase();

  const knownErrors: KnownError[] = [];
  for (const list of [shared?.knownErrors, car?.knownErrors]) {
    if (!list) continue;
    for (const entry of list) {
      if (!hay || hay.includes(entry.pattern.toLowerCase()) || entry.pattern.length < 3) {
        knownErrors.push(entry);
      } else if (entry.pattern.split(/\s+/).some((p) => p.length >= 4 && hay.includes(p.toLowerCase()))) {
        knownErrors.push(entry);
      }
    }
  }

  const channelSet = new Set(context.channelIds ?? []);
  const corrections: Correction[] = [];
  for (const list of [shared?.corrections, car?.corrections]) {
    if (!list) continue;
    for (const entry of list) {
      if (!entry.channelId || channelSet.size === 0 || channelSet.has(entry.channelId)) corrections.push(entry);
    }
  }

  const baselines: RelevantContext["baselines"] = [];
  if (car) {
    for (const [channelId, byState] of Object.entries(car.baselines)) {
      if (channelSet.size && !channelSet.has(channelId)) continue;
      for (const [state, stat] of Object.entries(byState)) {
        baselines.push({ channelId, state, stat });
      }
    }
  }

  return {
    carKey,
    knownErrors: knownErrors.slice(0, 40),
    corrections: corrections.slice(0, 40),
    baselines: baselines.slice(0, 80),
    notes: [...(shared?.notes ?? []), ...(car?.notes ?? [])].slice(0, 20),
  };
}

export function serialize(store: KnowledgeStore): string {
  return JSON.stringify(store);
}

export function parse(raw: unknown): KnowledgeStore {
  let data: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > MAX_JSON_CHARS) throw new Error("Knowledge JSON is too large.");
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error("Knowledge JSON is not valid.");
    }
  }
  if (!data || typeof data !== "object") throw new Error("Knowledge must be an object.");
  const obj = data as Record<string, unknown>;
  if (obj.version !== 1) throw new Error("Unsupported knowledge version.");
  if (!obj.cars || typeof obj.cars !== "object" || Array.isArray(obj.cars)) throw new Error("Knowledge cars map is required.");
  const cars: KnowledgeStore["cars"] = {};
  for (const [key, value] of Object.entries(obj.cars as Record<string, unknown>)) {
    if (!value || typeof value !== "object") throw new Error(`Bad car entry: ${key}`);
    const car = value as Record<string, unknown>;
    if (typeof car.carKey !== "string" || typeof car.label !== "string") throw new Error(`Car ${key} missing carKey/label.`);
    if (!car.baselines || typeof car.baselines !== "object") throw new Error(`Car ${key} missing baselines.`);
    if (!Array.isArray(car.knownErrors) || !Array.isArray(car.corrections) || !Array.isArray(car.notes)) {
      throw new Error(`Car ${key} has invalid lists.`);
    }
    cars[key] = {
      carKey: car.carKey,
      label: car.label,
      dmeIdent: typeof car.dmeIdent === "string" ? car.dmeIdent : undefined,
      baselines: car.baselines as CarKnowledge["baselines"],
      knownErrors: car.knownErrors as KnownError[],
      corrections: car.corrections as Correction[],
      notes: car.notes as CarNote[],
    };
  }
  return { version: 1, cars };
}

function cloneStore(store: KnowledgeStore): KnowledgeStore {
  return parse(serialize(store));
}
