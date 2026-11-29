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

export type ExpectedCode = {
  code: string;
  reason: string;
  added: number;
};

export type ChannelRangeSnap = {
  min: number;
  max: number;
  mean: number;
  n: number;
  unit?: string;
};

export type SavedSession = {
  at: string;
  samples: number;
  codes: string[];
  ranges: Record<string, ChannelRangeSnap>;
  demo: false;
};

export type UndoKind =
  | "name"
  | "label"
  | "label-remove"
  | "expected-add"
  | "expected-remove"
  | "session-save"
  | "note"
  | "reset-ranges";

export type UndoEntry = {
  id: string;
  at: number;
  carKey: string;
  kind: UndoKind;
  summary: string;
  /** Previous car JSON (without undo stack) for restore */
  beforeCar: string;
};

export type CarKnowledge = {
  carKey: string;
  label: string;
  /** Optional friendly name ("name this car …") */
  name?: string;
  dmeIdent?: string;
  baselines: { [channelId: string]: { [state: string]: BaselineStat } };
  knownErrors: KnownError[];
  corrections: Correction[];
  notes: CarNote[];
  supportedPids: string[];
  pidLabels: Record<string, string>;
  expectedCodes: ExpectedCode[];
  sessions: SavedSession[];
};

export type KnowledgeStore = {
  version: 2;
  cars: { [carKey: string]: CarKnowledge };
  undo: UndoEntry[];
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
  pidLabels: Record<string, string>;
  expectedCodes: ExpectedCode[];
  lastSession: SavedSession | null;
  name?: string;
};

const MAX_JSON_CHARS = 2 * 1024 * 1024;
const MAX_ENTRIES = 500;
const MAX_FIELD = 2000;
const MAX_SESSIONS = 20;
const MAX_UNDO = 50;

export function emptyKnowledge(): KnowledgeStore {
  return { version: 2, cars: {}, undo: [] };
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

function emptyCarFields(): Pick<
  CarKnowledge,
  "supportedPids" | "pidLabels" | "expectedCodes" | "sessions"
> {
  return { supportedPids: [], pidLabels: {}, expectedCodes: [], sessions: [] };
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
    ...emptyCarFields(),
  };
  store.cars[carKey] = car;
  return car;
}

function carSnapshotJson(car: CarKnowledge): string {
  return JSON.stringify(car);
}

function pushUndo(store: KnowledgeStore, entry: Omit<UndoEntry, "id" | "at">): void {
  const full: UndoEntry = {
    id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    ...entry,
  };
  store.undo = [...store.undo, full].slice(-MAX_UNDO);
}

/** Welford online update for mean / variance (m2). Never call with demo data. */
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

/** Flatten baselines across states into min/max/mean/n for explainer compare. */
export function channelStatsForCar(car: CarKnowledge | undefined): Record<string, { min: number; max: number; mean: number; n: number }> {
  const out: Record<string, { min: number; max: number; mean: number; n: number }> = {};
  if (!car) return out;
  for (const [channelId, byState] of Object.entries(car.baselines)) {
    let min = Infinity;
    let max = -Infinity;
    let n = 0;
    let meanAcc = 0;
    for (const st of Object.values(byState)) {
      if (!st || st.n <= 0) continue;
      min = Math.min(min, st.min);
      max = Math.max(max, st.max);
      meanAcc += st.mean * st.n;
      n += st.n;
    }
    if (n > 0) out[channelId] = { min, max, mean: meanAcc / n, n };
  }
  return out;
}

export function sampleCountForCar(car: CarKnowledge | undefined): number {
  if (!car) return 0;
  let n = 0;
  for (const byState of Object.values(car.baselines)) {
    for (const st of Object.values(byState)) n += st.n;
  }
  return n;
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

export function addNote(store: KnowledgeStore, carKey: string, text: string): KnowledgeStore {
  const cleaned = String(text || "").trim().slice(0, MAX_FIELD);
  if (!cleaned) return store;
  const next = cloneStore(store);
  const car = ensureCar(next, carKey);
  pushUndo(next, {
    carKey,
    kind: "note",
    summary: "Updated the note",
    beforeCar: carSnapshotJson(car),
  });
  const id = `note-${Date.now()}`;
  car.notes = [...car.notes, { id, text: cleaned, added: Date.now() }].slice(-MAX_ENTRIES);
  return next;
}

export function setCarName(store: KnowledgeStore, carKey: string, name: string): KnowledgeStore {
  const cleaned = String(name || "").trim().slice(0, 128);
  if (!cleaned) return store;
  const next = cloneStore(store);
  const car = ensureCar(next, carKey);
  pushUndo(next, {
    carKey,
    kind: "name",
    summary: `Named this car ${cleaned}`,
    beforeCar: carSnapshotJson(car),
  });
  car.name = cleaned;
  car.label = cleaned;
  return next;
}

/** Two-hex PIDs → uppercase; channel/name keys → lowercased, whitespace collapsed (≤64). */
export function normalizePidLabelKey(pidOrChannel: string): string {
  const key = String(pidOrChannel || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 64);
  if (!key) return "";
  if (/^[0-9a-fA-F]{2}$/.test(key)) return key.toUpperCase();
  return key.toLowerCase();
}

/** Case-insensitive lookup in pidLabels (exact normalized key first). */
export function lookupPidLabel(
  labels: Record<string, string> | null | undefined,
  pidOrChannel: string,
): { key: string; label: string } | null {
  if (!labels) return null;
  const want = normalizePidLabelKey(pidOrChannel);
  if (!want) return null;
  const direct = labels[want];
  if (direct != null && String(direct).length > 0) return { key: want, label: String(direct) };
  const wantLow = want.toLowerCase();
  for (const [k, v] of Object.entries(labels)) {
    if (k.toLowerCase() === wantLow && v != null && String(v).length > 0) {
      return { key: k, label: String(v) };
    }
  }
  return null;
}

export function setPidLabel(store: KnowledgeStore, carKey: string, pidOrChannel: string, label: string): KnowledgeStore {
  const key = normalizePidLabelKey(pidOrChannel);
  const cleaned = String(label || "").trim().slice(0, 128);
  if (!key || !cleaned) return store;
  const next = cloneStore(store);
  const car = ensureCar(next, carKey);
  pushUndo(next, {
    carKey,
    kind: "label",
    summary: `Labeled ${key} as ${cleaned}`,
    beforeCar: carSnapshotJson(car),
  });
  car.pidLabels = { ...car.pidLabels, [key]: cleaned };
  return next;
}

/** Remove a parameter label (case-insensitive key match). Undoable via beforeCar snapshot. */
export function removePidLabel(
  store: KnowledgeStore,
  carKey: string,
  pidOrChannel: string,
): { store: KnowledgeStore; removed: string | null } {
  const car = store.cars[carKey];
  if (!car) return { store, removed: null };
  const found = lookupPidLabel(car.pidLabels, pidOrChannel);
  if (!found) return { store, removed: null };
  const next = cloneStore(store);
  const nextCar = ensureCar(next, carKey);
  pushUndo(next, {
    carKey,
    kind: "label-remove",
    summary: `Removed label for ${found.key}`,
    beforeCar: carSnapshotJson(nextCar),
  });
  const labels = { ...nextCar.pidLabels };
  delete labels[found.key];
  nextCar.pidLabels = labels;
  return { store: next, removed: found.label };
}

export function addExpectedCode(store: KnowledgeStore, carKey: string, code: string, reason = "expected on this car"): KnowledgeStore {
  const c = String(code || "").trim().toUpperCase().slice(0, 16);
  if (!c) return store;
  const next = cloneStore(store);
  const car = ensureCar(next, carKey);
  pushUndo(next, {
    carKey,
    kind: "expected-add",
    summary: `Marked ${c} as expected`,
    beforeCar: carSnapshotJson(car),
  });
  const entry: ExpectedCode = { code: c, reason: String(reason).slice(0, 200), added: Date.now() };
  car.expectedCodes = [...car.expectedCodes.filter((e) => e.code !== c), entry].slice(-MAX_ENTRIES);
  return next;
}

export function removeExpectedCode(store: KnowledgeStore, carKey: string, code: string): KnowledgeStore {
  const c = String(code || "").trim().toUpperCase();
  const next = cloneStore(store);
  const car = next.cars[carKey];
  if (!car) return store;
  pushUndo(next, {
    carKey,
    kind: "expected-remove",
    summary: `Cleared the expected mark on ${c || "code"}`,
    beforeCar: carSnapshotJson(car),
  });
  car.expectedCodes = car.expectedCodes.filter((e) => e.code !== c);
  return next;
}

export function saveSession(
  store: KnowledgeStore,
  carKey: string,
  codes: string[],
): KnowledgeStore {
  const next = cloneStore(store);
  const car = ensureCar(next, carKey);
  pushUndo(next, {
    carKey,
    kind: "session-save",
    summary: "Saved a session",
    beforeCar: carSnapshotJson(car),
  });
  const stats = channelStatsForCar(car);
  const ranges: Record<string, ChannelRangeSnap> = {};
  for (const [id, st] of Object.entries(stats)) {
    ranges[id] = { min: st.min, max: st.max, mean: st.mean, n: st.n };
  }
  const session: SavedSession = {
    at: new Date().toISOString(),
    samples: sampleCountForCar(car),
    codes: codes.map((c) => String(c).toUpperCase()).slice(0, 64),
    ranges,
    demo: false,
  };
  car.sessions = [...car.sessions, session].slice(-MAX_SESSIONS);
  return next;
}

export function resetLearnedRanges(store: KnowledgeStore, carKey: string): KnowledgeStore {
  const next = cloneStore(store);
  const car = next.cars[carKey];
  if (!car) return store;
  pushUndo(next, {
    carKey,
    kind: "reset-ranges",
    summary: "Reset learned ranges",
    beforeCar: carSnapshotJson(car),
  });
  car.baselines = {};
  return next;
}

export function undoLast(store: KnowledgeStore, carKey?: string | null): { store: KnowledgeStore; summary: string | null } {
  const next = cloneStore(store);
  let idx = -1;
  for (let i = next.undo.length - 1; i >= 0; i--) {
    if (!carKey || next.undo[i].carKey === carKey) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return { store, summary: null };
  const entry = next.undo[idx];
  next.undo = [...next.undo.slice(0, idx), ...next.undo.slice(idx + 1)];
  try {
    const prev = JSON.parse(entry.beforeCar) as CarKnowledge;
    next.cars[entry.carKey] = normalizeCar(prev, entry.carKey);
  } catch {
    return { store, summary: null };
  }
  return { store: next, summary: entry.summary };
}

export function removeEntry(
  store: KnowledgeStore,
  carKey: string,
  kind: "knownErrors" | "corrections" | "notes" | "baselines" | "expectedCodes" | "pidLabels" | "sessions",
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
  else if (kind === "expectedCodes") car.expectedCodes = car.expectedCodes.filter((e) => e.code !== id && e.code !== id.toUpperCase());
  else if (kind === "pidLabels") {
    const labels = { ...car.pidLabels };
    delete labels[id];
    car.pidLabels = labels;
  } else if (kind === "sessions") car.sessions = car.sessions.filter((s) => s.at !== id);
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
  next.undo = next.undo.filter((u) => u.carKey !== carKey);
  return next;
}

export function clearAll(_store: KnowledgeStore): KnowledgeStore {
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

  const sessions = car?.sessions ?? [];
  return {
    carKey,
    knownErrors: knownErrors.slice(0, 40),
    corrections: corrections.slice(0, 40),
    baselines: baselines.slice(0, 80),
    notes: [...(shared?.notes ?? []), ...(car?.notes ?? [])].slice(0, 20),
    pidLabels: { ...(car?.pidLabels ?? {}) },
    expectedCodes: [...(car?.expectedCodes ?? [])].slice(0, 40),
    lastSession: sessions.length ? sessions[sessions.length - 1]! : null,
    name: car?.name,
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
  const ver = obj.version;
  if (ver !== 1 && ver !== 2) throw new Error("Unsupported knowledge version.");
  if (!obj.cars || typeof obj.cars !== "object" || Array.isArray(obj.cars)) throw new Error("Knowledge cars map is required.");
  const cars: KnowledgeStore["cars"] = {};
  for (const [key, value] of Object.entries(obj.cars as Record<string, unknown>)) {
    if (!value || typeof value !== "object") throw new Error(`Bad car entry: ${key}`);
    cars[key] = normalizeCar(value as Record<string, unknown>, key);
  }
  const undo = migrateUndo(obj.undo);
  // v1 → v2 is a safe in-memory migration; persisted on next save.
  return { version: 2, cars, undo };
}

function migrateUndo(raw: unknown): UndoEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: UndoEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    if (typeof e.carKey !== "string" || typeof e.beforeCar !== "string" || typeof e.kind !== "string") continue;
    out.push({
      id: typeof e.id === "string" ? e.id : `u-${out.length}`,
      at: typeof e.at === "number" ? e.at : Date.now(),
      carKey: e.carKey,
      kind: e.kind as UndoKind,
      summary: typeof e.summary === "string" ? e.summary : "undo",
      beforeCar: e.beforeCar,
    });
  }
  return out.slice(-MAX_UNDO);
}

function normalizeCar(value: Record<string, unknown> | CarKnowledge, key: string): CarKnowledge {
  const car = value as Record<string, unknown>;
  if (typeof car.carKey !== "string" || typeof car.label !== "string") {
    // tolerate migrated shapes that used key as carKey
    if (typeof (value as CarKnowledge).carKey === "string" && typeof (value as CarKnowledge).label === "string") {
      return finalizeCar(value as CarKnowledge);
    }
    throw new Error(`Car ${key} missing carKey/label.`);
  }
  if (!car.baselines || typeof car.baselines !== "object") throw new Error(`Car ${key} missing baselines.`);
  if (!Array.isArray(car.knownErrors) || !Array.isArray(car.corrections) || !Array.isArray(car.notes)) {
    throw new Error(`Car ${key} has invalid lists.`);
  }
  return finalizeCar({
    carKey: car.carKey as string,
    label: car.label as string,
    name: typeof car.name === "string" ? car.name : undefined,
    dmeIdent: typeof car.dmeIdent === "string" ? car.dmeIdent : undefined,
    baselines: car.baselines as CarKnowledge["baselines"],
    knownErrors: car.knownErrors as KnownError[],
    corrections: car.corrections as Correction[],
    notes: car.notes as CarNote[],
    supportedPids: Array.isArray(car.supportedPids)
      ? (car.supportedPids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 256)
      : [],
    pidLabels: normalizeStringMap(car.pidLabels),
    expectedCodes: normalizeExpected(car.expectedCodes),
    sessions: normalizeSessions(car.sessions),
  });
}

function finalizeCar(car: CarKnowledge): CarKnowledge {
  return {
    ...car,
    supportedPids: car.supportedPids ?? [],
    pidLabels: car.pidLabels ?? {},
    expectedCodes: car.expectedCodes ?? [],
    sessions: (car.sessions ?? []).filter((s) => s && s.demo === false).slice(-MAX_SESSIONS),
  };
}

function normalizeStringMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string" && k.length <= 64) out[k.slice(0, 64)] = v.slice(0, 128);
  }
  return out;
}

function normalizeExpected(raw: unknown): ExpectedCode[] {
  if (!Array.isArray(raw)) return [];
  const out: ExpectedCode[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    if (typeof e.code !== "string") continue;
    out.push({
      code: e.code.toUpperCase().slice(0, 16),
      reason: typeof e.reason === "string" ? e.reason.slice(0, 200) : "expected on this car",
      added: typeof e.added === "number" ? e.added : Date.now(),
    });
  }
  return out.slice(-MAX_ENTRIES);
}

function normalizeSessions(raw: unknown): SavedSession[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedSession[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (s.demo === true) continue; // never keep demo sessions
    if (typeof s.at !== "string") continue;
    const ranges =
      s.ranges && typeof s.ranges === "object" && !Array.isArray(s.ranges)
        ? (s.ranges as Record<string, ChannelRangeSnap>)
        : {};
    out.push({
      at: s.at,
      samples: typeof s.samples === "number" ? s.samples : 0,
      codes: Array.isArray(s.codes) ? s.codes.filter((c): c is string => typeof c === "string") : [],
      ranges,
      demo: false,
    });
  }
  return out.slice(-MAX_SESSIONS);
}

function cloneStore(store: KnowledgeStore): KnowledgeStore {
  return parse(serialize(store));
}
