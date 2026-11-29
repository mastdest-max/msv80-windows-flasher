/**
 * Always-on live learner — watches diagnostics only (Logger + Cable publish).
 * Framework-free core + thin React hooks. Never opens a port, never sends PID/KWP.
 */

import { createElement, useEffect, useSyncExternalStore, type ReactElement } from "react";
import {
  carKeyFor,
  classifyOperatingState,
  emptyKnowledge,
  sampleCountForCar,
  saveSession,
  updateBaseline,
  type KnowledgeStore,
  type OperatingState,
} from "../knowledge.ts";
import { loadKnowledge, saveKnowledge } from "../persist.ts";
import { isJobRunning } from "../autofile.ts";
import { STATIC_RANGES, checkPlausibility } from "../plausibility.ts";
import {
  diagnosticsSnapshot,
  useDiagnostics,
  type DiagnosticsSnapshot,
  type LoggerChannelValue,
} from "../../diagnostics.ts";

const LEARN_SETTING_KEY = "msv-assistant-learn-while-connected";
const SAVE_DEBOUNCE_MS = 4_000;
const SAMPLE_MIN_INTERVAL_MS = 1_000;
const MAX_BUFFER_PER_CHANNEL = 120;
const BUFFER_TTL_MS = 5 * 60_000;

export type LearnControlState = {
  learnWhileConnected: boolean;
  paused: boolean;
};

export type LearningStatusKind =
  | "off"
  | "paused"
  | "job"
  | "not-connected"
  | "waiting-ident"
  | "learning"
  | "demo";

export type LearningStatus = {
  kind: LearningStatusKind;
  text: string;
  carKey: string | null;
  state: OperatingState | null;
  samples: number;
  jobKind: string | null;
};

export type BufferedSample = {
  channelId: string;
  value: number;
  unit: string;
  operatingState: OperatingState;
  t: number;
};

export type LiveLearnerDeps = {
  now?: () => number;
  debounceMs?: number;
  sampleMinIntervalMs?: number;
  maxBufferPerChannel?: number;
  bufferTtlMs?: number;
  getSnapshot: () => DiagnosticsSnapshot;
  /** Called when the learner wants to observe snapshot changes. Return unsubscribe. */
  subscribeDiagnostics?: (listener: () => void) => () => void;
  load?: () => Promise<KnowledgeStore>;
  save?: (store: KnowledgeStore) => Promise<{ ok: boolean; error?: string }>;
  /** Injected control getters (defaults to module singleton). */
  getControl?: () => LearnControlState;
};

type ConnectionRuntime = {
  startedAt: number;
  sessionSaved: boolean;
  samplesThisConnection: number;
  carKey: string | null;
  hadFaultCodes: boolean;
};

// ——— Shared knowledge store (singleton) ———

type KnowledgeListener = () => void;

let knowledgeStore: KnowledgeStore = emptyKnowledge();
let knowledgeLoaded = false;
let knowledgeLoadPromise: Promise<KnowledgeStore> | null = null;
const knowledgeListeners = new Set<KnowledgeListener>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveInFlight: Promise<void> | null = null;
let pendingSave = false;
let injectedSave: ((store: KnowledgeStore) => Promise<{ ok: boolean; error?: string }>) | null = null;
let injectedLoad: (() => Promise<KnowledgeStore>) | null = null;
let debounceMsGlobal = SAVE_DEBOUNCE_MS;

function notifyKnowledge(): void {
  for (const fn of knowledgeListeners) {
    try {
      fn();
    } catch {
      /* ignore subscriber errors */
    }
  }
}

export function getKnowledgeStore(): KnowledgeStore {
  return knowledgeStore;
}

export function subscribeKnowledge(listener: KnowledgeListener): () => void {
  knowledgeListeners.add(listener);
  return () => knowledgeListeners.delete(listener);
}

export function setKnowledgePersistenceFns(opts: {
  load?: () => Promise<KnowledgeStore>;
  save?: (store: KnowledgeStore) => Promise<{ ok: boolean; error?: string }>;
  debounceMs?: number;
}): void {
  if (opts.load) injectedLoad = opts.load;
  if (opts.save) injectedSave = opts.save;
  if (typeof opts.debounceMs === "number") debounceMsGlobal = opts.debounceMs;
}

async function doLoad(): Promise<KnowledgeStore> {
  const loader = injectedLoad ?? loadKnowledge;
  return loader();
}

async function doSave(store: KnowledgeStore): Promise<{ ok: boolean; error?: string }> {
  const saver = injectedSave ?? saveKnowledge;
  return saver(store);
}

export async function ensureKnowledgeLoaded(): Promise<KnowledgeStore> {
  if (knowledgeLoaded) return knowledgeStore;
  if (knowledgeLoadPromise) return knowledgeLoadPromise;
  knowledgeLoadPromise = doLoad()
    .then((store) => {
      knowledgeStore = store;
      knowledgeLoaded = true;
      notifyKnowledge();
      return knowledgeStore;
    })
    .catch(() => {
      knowledgeStore = emptyKnowledge();
      knowledgeLoaded = true;
      notifyKnowledge();
      return knowledgeStore;
    });
  return knowledgeLoadPromise;
}

export type KnowledgeUpdateOpts = {
  /** default: debounce. "now" flushes immediately. "none" skips persistence. */
  save?: "debounce" | "now" | "none";
};

export function updateKnowledgeStore(
  nextOrUpdater: KnowledgeStore | ((prev: KnowledgeStore) => KnowledgeStore),
  opts: KnowledgeUpdateOpts = {},
): KnowledgeStore {
  const next = typeof nextOrUpdater === "function" ? nextOrUpdater(knowledgeStore) : nextOrUpdater;
  if (next === knowledgeStore) return knowledgeStore;
  knowledgeStore = next;
  notifyKnowledge();
  const mode = opts.save ?? "debounce";
  if (mode === "now") void flushKnowledgeSave();
  else if (mode === "debounce") scheduleKnowledgeSave();
  return knowledgeStore;
}

function scheduleKnowledgeSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushKnowledgeSave();
  }, debounceMsGlobal);
}

export async function flushKnowledgeSave(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (saveInFlight) {
    pendingSave = true;
    await saveInFlight;
    if (pendingSave) {
      pendingSave = false;
      await flushKnowledgeSave();
    }
    return;
  }
  const snapshot = knowledgeStore;
  saveInFlight = (async () => {
    try {
      await doSave(snapshot);
    } finally {
      saveInFlight = null;
    }
  })();
  await saveInFlight;
}

/** Test helper: replace in-memory store without persisting. */
export function resetKnowledgeStoreForTests(store: KnowledgeStore = emptyKnowledge()): void {
  knowledgeStore = store;
  knowledgeLoaded = true;
  knowledgeLoadPromise = null;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  notifyKnowledge();
}

// ——— Learn control (setting + pause) ———

type ControlListener = () => void;
const controlListeners = new Set<ControlListener>();

function readPersistedLearnSetting(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    const raw = localStorage.getItem(LEARN_SETTING_KEY);
    if (raw == null) return true;
    return raw === "1" || raw === "true";
  } catch {
    return true;
  }
}

function writePersistedLearnSetting(on: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LEARN_SETTING_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

let controlState: LearnControlState = {
  learnWhileConnected: readPersistedLearnSetting(),
  paused: false,
};

function notifyControl(): void {
  for (const fn of controlListeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

export function getLearnControl(): LearnControlState {
  return { ...controlState };
}

export function subscribeLearnControl(listener: ControlListener): () => void {
  controlListeners.add(listener);
  return () => controlListeners.delete(listener);
}

export function setLearnWhileConnected(on: boolean): LearnControlState {
  controlState = { ...controlState, learnWhileConnected: on };
  writePersistedLearnSetting(on);
  notifyControl();
  return getLearnControl();
}

export function setLearnPaused(paused: boolean): LearnControlState {
  controlState = { ...controlState, paused };
  notifyControl();
  return getLearnControl();
}

export function resetLearnControlForTests(partial?: Partial<LearnControlState>): void {
  controlState = {
    learnWhileConnected: partial?.learnWhileConnected ?? true,
    paused: partial?.paused ?? false,
  };
  notifyControl();
}

// ——— Status ———

export function formatLearningStatus(input: {
  linked: boolean;
  demo: boolean;
  control: LearnControlState;
  jobRunning: boolean;
  jobKind: string | null;
  carKey: string | null;
  operatingState: OperatingState | null;
  samples: number;
  channelCount: number;
}): LearningStatus {
  const { linked, demo, control, jobRunning, jobKind, carKey, operatingState, samples, channelCount } = input;

  if (demo) {
    return {
      kind: "demo",
      text: "Off (demo — never learned)",
      carKey: null,
      state: null,
      samples: 0,
      jobKind: null,
    };
  }
  if (!control.learnWhileConnected) {
    return { kind: "off", text: "Off", carKey: null, state: null, samples: 0, jobKind: null };
  }
  if (!linked) {
    return { kind: "not-connected", text: "Not connected", carKey: null, state: null, samples: 0, jobKind: null };
  }
  if (control.paused) {
    return { kind: "paused", text: "Paused", carKey, state: operatingState, samples, jobKind: null };
  }
  if (jobRunning) {
    const kind = jobKind || "job";
    return {
      kind: "job",
      text: `Paused, ${kind} running`,
      carKey,
      state: operatingState,
      samples,
      jobKind: kind,
    };
  }
  if (!carKey || carKey === "unknown") {
    return {
      kind: "waiting-ident",
      text: "Waiting for DME ident",
      carKey: null,
      state: operatingState,
      samples,
      jobKind: null,
    };
  }
  const stateLabel = (operatingState ?? "unknown").replace(/_/g, " ");
  let text = `Learning this car (${carKey}) · ${stateLabel} · ${samples} samples`;
  if (samples === 0 && channelCount === 0) {
    text += " — start the Logger to give it data";
  }
  return {
    kind: "learning",
    text,
    carKey,
    state: operatingState,
    samples,
    jobKind: null,
  };
}

export function learningStatusFromSnapshot(
  snap: DiagnosticsSnapshot,
  control: LearnControlState = getLearnControl(),
  knowledge: KnowledgeStore = getKnowledgeStore(),
): LearningStatus {
  const carKey = carKeyFor(snap.dmeIdent);
  const channelMap: Record<string, number | null> = {};
  for (const ch of snap.channels) channelMap[ch.id] = ch.value;
  const operatingState = classifyOperatingState(channelMap);
  const car = carKey !== "unknown" ? knowledge.cars[carKey] : undefined;
  const samples = sampleCountForCar(car);
  return formatLearningStatus({
    linked: snap.connection.linkPresent,
    demo: snap.demo.active,
    control,
    jobRunning: isJobRunning(snap.job),
    jobKind: snap.job.kind,
    carKey: carKey === "unknown" ? null : carKey,
    operatingState,
    samples,
    channelCount: snap.channels.filter((c) => c.value != null).length,
  });
}

// ——— Plausibility gate for learning ———

export function isValuePlausibleForLearning(
  channelId: string,
  value: number,
  unit?: string,
): boolean {
  if (!Number.isFinite(value)) return false;
  const range = STATIC_RANGES[channelId];
  if (range && (value < range.min || value > range.max)) return false;
  const flags = checkPlausibility({
    channels: [{ id: channelId, value, unit, t: 0 }],
  });
  return !flags.some((f) => f.kind === "range" || f.kind === "scaling");
}

// ——— Unknown-car migration (same connection only) ———

export function migrateUnknownCarIfSameConnection(
  store: KnowledgeStore,
  targetCarKey: string,
  connectionStartedAt: number,
): KnowledgeStore {
  if (!targetCarKey || targetCarKey === "unknown") return store;
  const unknown = store.cars.unknown;
  if (!unknown) return store;

  let touchedThisConnection = false;
  for (const byState of Object.values(unknown.baselines)) {
    for (const st of Object.values(byState)) {
      if (st && typeof st.updated === "number" && st.updated >= connectionStartedAt) {
        touchedThisConnection = true;
        break;
      }
    }
    if (touchedThisConnection) break;
  }
  if (!touchedThisConnection) {
    for (const note of unknown.notes ?? []) {
      if (note.added >= connectionStartedAt) {
        touchedThisConnection = true;
        break;
      }
    }
  }
  if (!touchedThisConnection) {
    for (const session of unknown.sessions ?? []) {
      const at = Date.parse(session.at);
      if (Number.isFinite(at) && at >= connectionStartedAt) {
        touchedThisConnection = true;
        break;
      }
    }
  }
  if (!touchedThisConnection) return store;

  let next: KnowledgeStore = {
    version: 2,
    cars: { ...store.cars },
    undo: store.undo.slice(),
  };
  const target = next.cars[targetCarKey]
    ? { ...next.cars[targetCarKey]!, baselines: { ...next.cars[targetCarKey]!.baselines } }
    : {
        carKey: targetCarKey,
        label: targetCarKey,
        baselines: {} as KnowledgeStore["cars"][string]["baselines"],
        knownErrors: [] as KnowledgeStore["cars"][string]["knownErrors"],
        corrections: [] as KnowledgeStore["cars"][string]["corrections"],
        notes: [] as KnowledgeStore["cars"][string]["notes"],
        supportedPids: [] as string[],
        pidLabels: {} as Record<string, string>,
        expectedCodes: [] as KnowledgeStore["cars"][string]["expectedCodes"],
        sessions: [] as KnowledgeStore["cars"][string]["sessions"],
      };

  for (const [channelId, byState] of Object.entries(unknown.baselines)) {
    const dest = target.baselines[channelId] ? { ...target.baselines[channelId] } : {};
    for (const [state, stat] of Object.entries(byState)) {
      if (!stat || stat.n <= 0) continue;
      if (typeof stat.updated === "number" && stat.updated < connectionStartedAt) continue;
      const existing = dest[state];
      if (!existing || existing.n <= 0) {
        dest[state] = { ...stat };
      } else {
        const n = existing.n + stat.n;
        const mean = (existing.mean * existing.n + stat.mean * stat.n) / n;
        dest[state] = {
          n,
          mean,
          m2: existing.m2 + stat.m2,
          min: Math.min(existing.min, stat.min),
          max: Math.max(existing.max, stat.max),
          unit: existing.unit || stat.unit,
          updated: Math.max(existing.updated, stat.updated),
        };
      }
    }
    target.baselines[channelId] = dest;
  }

  // Merge labels / expected / notes touched this connection lightly
  target.pidLabels = { ...unknown.pidLabels, ...target.pidLabels };
  const expectedCodes = [...(target.expectedCodes ?? [])];
  for (const e of unknown.expectedCodes ?? []) {
    if (!expectedCodes.some((x) => x.code === e.code)) expectedCodes.push(e);
  }
  target.expectedCodes = expectedCodes;
  target.notes = [...(target.notes ?? []), ...(unknown.notes ?? []).filter((n) => n.added >= connectionStartedAt)];
  target.sessions = [
    ...(target.sessions ?? []),
    ...(unknown.sessions ?? []).filter((s) => {
      const at = Date.parse(s.at);
      return Number.isFinite(at) && at >= connectionStartedAt;
    }),
  ].slice(-20);

  next.cars[targetCarKey] = target;
  delete next.cars.unknown;
  next.undo = next.undo.filter((u) => u.carKey !== "unknown");
  return next;
}

// ——— Live learner core ———

export type LiveLearnerHandle = {
  stop: () => void;
  /** Drive one observation (also used by tests). */
  tick: (snap?: DiagnosticsSnapshot) => void;
  getBuffer: () => Map<string, BufferedSample[]>;
  getRuntime: () => ConnectionRuntime | null;
  markSessionSaved: () => void;
  /** Force flush of pending knowledge save. */
  flush: () => Promise<void>;
  /** Last computed status. */
  getStatus: () => LearningStatus;
};

let activeLearner: LiveLearnerHandle | null = null;
let sessionSavedFlag = false;

/** Mark that the current connection already saved a session (explicit user save). */
export function markConnectionSessionSaved(): void {
  sessionSavedFlag = true;
  if (activeLearner) activeLearner.markSessionSaved();
}

export function createLiveLearner(deps: LiveLearnerDeps): LiveLearnerHandle {
  const now = deps.now ?? (() => Date.now());
  const sampleMin = deps.sampleMinIntervalMs ?? SAMPLE_MIN_INTERVAL_MS;
  const maxBuf = deps.maxBufferPerChannel ?? MAX_BUFFER_PER_CHANNEL;
  const bufTtl = deps.bufferTtlMs ?? BUFFER_TTL_MS;
  const getControl = deps.getControl ?? getLearnControl;

  if (deps.save || deps.load || deps.debounceMs != null) {
    setKnowledgePersistenceFns({
      load: deps.load,
      save: deps.save,
      debounceMs: deps.debounceMs,
    });
  }

  const lastSampleAt = new Map<string, { value: number; t: number }>();
  const buffer = new Map<string, BufferedSample[]>();
  let runtime: ConnectionRuntime | null = null;
  let wasLinked = false;
  let lastStatus: LearningStatus = formatLearningStatus({
    linked: false,
    demo: false,
    control: getControl(),
    jobRunning: false,
    jobKind: null,
    carKey: null,
    operatingState: null,
    samples: 0,
    channelCount: 0,
  });
  let stopped = false;

  function clearBuffer(): void {
    buffer.clear();
  }

  function pruneBuffer(t: number): void {
    for (const [id, samples] of buffer) {
      const kept = samples.filter((s) => t - s.t <= bufTtl).slice(-maxBuf);
      if (kept.length) buffer.set(id, kept);
      else buffer.delete(id);
    }
  }

  function pushBuffer(sample: BufferedSample): void {
    const list = buffer.get(sample.channelId) ?? [];
    list.push(sample);
    while (list.length > maxBuf) list.shift();
    buffer.set(sample.channelId, list);
  }

  function channelMapOf(channels: LoggerChannelValue[]): Record<string, number | null> {
    const map: Record<string, number | null> = {};
    for (const ch of channels) map[ch.id] = ch.value;
    return map;
  }

  function applySample(
    store: KnowledgeStore,
    carKey: string,
    channelId: string,
    state: OperatingState,
    value: number,
    unit: string,
  ): KnowledgeStore {
    if (carKey === "unknown") return store;
    if (!isValuePlausibleForLearning(channelId, value, unit)) return store;
    return updateBaseline(store, carKey, channelId, state, value, unit, carKey);
  }

  function flushBufferToCar(carKey: string): void {
    if (carKey === "unknown" || buffer.size === 0) {
      clearBuffer();
      return;
    }
    updateKnowledgeStore(
      (prev) => {
        let next = migrateUnknownCarIfSameConnection(
          prev,
          carKey,
          runtime?.startedAt ?? now(),
        );
        for (const samples of buffer.values()) {
          for (const s of samples) {
            next = applySample(next, carKey, s.channelId, s.operatingState, s.value, s.unit);
            if (runtime) runtime.samplesThisConnection += 1;
          }
        }
        return next;
      },
      { save: "debounce" },
    );
    clearBuffer();
  }

  function maybeAutoSaveSession(snap: DiagnosticsSnapshot): void {
    if (!runtime || runtime.sessionSaved || sessionSavedFlag) return;
    if (snap.demo.active) return;
    const carKey = runtime.carKey;
    if (!carKey || carKey === "unknown") return;
    const codes = snap.faultCodes.map((f) => f.code);
    const hadCodes = runtime.hadFaultCodes || codes.length > 0;
    if (runtime.samplesThisConnection <= 0 && !hadCodes) return;
    runtime.sessionSaved = true;
    sessionSavedFlag = true;
    updateKnowledgeStore(
      (prev) => saveSession(prev, carKey, codes),
      { save: "now" },
    );
  }

  function onDisconnect(snap: DiagnosticsSnapshot): void {
    maybeAutoSaveSession(snap);
    clearBuffer();
    lastSampleAt.clear();
    runtime = null;
    wasLinked = false;
    sessionSavedFlag = false;
    void flushKnowledgeSave();
  }

  function collectSamples(
    snap: DiagnosticsSnapshot,
    carKey: string | null,
    mode: "buffer" | "learn",
  ): void {
    const t = now();
    const opState = classifyOperatingState(channelMapOf(snap.channels));
    const accepted: Array<{ channelId: string; value: number; unit: string }> = [];
    for (const ch of snap.channels) {
      if (ch.value == null || !Number.isFinite(ch.value)) continue;
      if (!isValuePlausibleForLearning(ch.id, ch.value, ch.unit)) continue;
      const prev = lastSampleAt.get(ch.id);
      // Skip unchanged values; rate-limit ~1 Hz per channel while changing
      if (prev && prev.value === ch.value) continue;
      if (prev && t - prev.t < sampleMin) continue;
      // Skip stale channel timestamps older than buffer TTL
      if (typeof ch.t === "number" && ch.t > 0 && t - ch.t > bufTtl) continue;

      lastSampleAt.set(ch.id, { value: ch.value, t });

      if (mode === "buffer") {
        pushBuffer({
          channelId: ch.id,
          value: ch.value,
          unit: ch.unit || "",
          operatingState: opState,
          t,
        });
        pruneBuffer(t);
        continue;
      }

      if (!carKey || carKey === "unknown") continue;
      accepted.push({ channelId: ch.id, value: ch.value, unit: ch.unit || "" });
    }

    if (mode === "learn" && carKey && carKey !== "unknown" && accepted.length) {
      updateKnowledgeStore(
        (prev) => {
          let next = prev;
          for (const s of accepted) {
            next = applySample(next, carKey, s.channelId, opState, s.value, s.unit);
          }
          return next;
        },
        { save: "debounce" },
      );
      if (runtime) runtime.samplesThisConnection += accepted.length;
    }
  }

  function tick(snapIn?: DiagnosticsSnapshot): void {
    if (stopped) return;
    const snap = snapIn ?? deps.getSnapshot();
    const control = getControl();
    const linked = snap.connection.linkPresent === true;
    const demo = snap.demo.active === true;
    const carKeyRaw = carKeyFor(snap.dmeIdent);
    const carKey = carKeyRaw === "unknown" ? null : carKeyRaw;
    const jobRunning = isJobRunning(snap.job);
    const channelMap = channelMapOf(snap.channels);
    const operatingState = classifyOperatingState(channelMap);
    const knowledge = getKnowledgeStore();
    const samples = carKey ? sampleCountForCar(knowledge.cars[carKey]) : 0;
    const liveChannels = snap.channels.filter((c) => c.value != null).length;

    lastStatus = formatLearningStatus({
      linked,
      demo,
      control,
      jobRunning,
      jobKind: snap.job.kind,
      carKey,
      operatingState,
      samples,
      channelCount: liveChannels,
    });

    // Connection edge: drop
    if (wasLinked && (!linked || demo)) {
      onDisconnect(snap);
      // Recompute status after disconnect handling
      lastStatus = formatLearningStatus({
        linked: snap.connection.linkPresent,
        demo: snap.demo.active,
        control,
        jobRunning,
        jobKind: snap.job.kind,
        carKey,
        operatingState,
        samples,
        channelCount: liveChannels,
      });
      return;
    }

    if (demo || !linked) {
      return;
    }

    // Connection edge: rise
    if (!wasLinked) {
      wasLinked = true;
      sessionSavedFlag = false;
      clearBuffer();
      lastSampleAt.clear();
      runtime = {
        startedAt: now(),
        sessionSaved: false,
        samplesThisConnection: 0,
        carKey: null,
        hadFaultCodes: snap.faultCodes.length > 0,
      };
    }

    if (runtime) {
      if (snap.faultCodes.length > 0) runtime.hadFaultCodes = true;
    }

    // Two-car switch mid-connection: flush save, reset buffer, do not mix
    if (runtime && runtime.carKey && carKey && runtime.carKey !== carKey) {
      clearBuffer();
      lastSampleAt.clear();
      void flushKnowledgeSave();
      runtime.carKey = carKey;
      runtime.samplesThisConnection = 0;
      // Continue learning the new car (fresh)
    }

    const canLearn =
      control.learnWhileConnected && !control.paused && !jobRunning && !demo && linked;

    if (!canLearn) {
      return;
    }

    if (!carKey) {
      // Hold buffer until ident arrives — never write "unknown"
      collectSamples(snap, null, "buffer");
      return;
    }

    // Ident just arrived (or first tick with ident)
    if (runtime && runtime.carKey !== carKey) {
      flushBufferToCar(carKey);
      // Also migrate any same-connection unknown profile
      updateKnowledgeStore(
        (prev) => migrateUnknownCarIfSameConnection(prev, carKey, runtime!.startedAt),
        { save: "debounce" },
      );
      runtime.carKey = carKey;
    } else if (buffer.size > 0) {
      flushBufferToCar(carKey);
    }

    collectSamples(snap, carKey, "learn");
  }

  const unsubs: Array<() => void> = [];
  if (deps.subscribeDiagnostics) {
    unsubs.push(deps.subscribeDiagnostics(() => tick()));
  }

  // Initial load + first tick
  void ensureKnowledgeLoaded().then(() => {
    if (!stopped) tick();
  });

  const handle: LiveLearnerHandle = {
    stop: () => {
      stopped = true;
      for (const u of unsubs) u();
      if (activeLearner === handle) activeLearner = null;
    },
    tick,
    getBuffer: () => buffer,
    getRuntime: () => runtime,
    markSessionSaved: () => {
      sessionSavedFlag = true;
      if (runtime) runtime.sessionSaved = true;
    },
    flush: () => flushKnowledgeSave(),
    getStatus: () => lastStatus,
  };

  activeLearner = handle;
  return handle;
}

/** Subscribe diagnostics via zustand; used by the React hook. */
function subscribeDiagnosticsStore(listener: () => void): () => void {
  return useDiagnostics.subscribe(listener);
}

let hookLearner: LiveLearnerHandle | null = null;
let hookStarted = false;

/**
 * Mount once from BenchApp so learning runs on every tab.
 * Safe to call from multiple components — only one core learner is started.
 */
export function useLiveLearner(): LearningStatus {
  const control = useSyncExternalStore(subscribeLearnControl, getLearnControl, getLearnControl);
  const knowledge = useSyncExternalStore(subscribeKnowledge, getKnowledgeStore, getKnowledgeStore);
  const diag = useDiagnostics();

  useEffect(() => {
    void ensureKnowledgeLoaded();
    if (hookStarted && hookLearner) return;
    hookStarted = true;

    const learner = createLiveLearner({
      getSnapshot: () => diagnosticsSnapshot(),
      subscribeDiagnostics: subscribeDiagnosticsStore,
    });
    hookLearner = learner;

    const onVis = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        void flushKnowledgeSave();
      }
    };
    const onUnload = () => {
      void flushKnowledgeSave();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVis);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", onUnload);
      window.addEventListener("beforeunload", onUnload);
    }

    return () => {
      // Keep learner alive across remounts of a single hook host; only tear down on true unmount of BenchApp.
      // BenchApp stays mounted for the session, so this cleanup runs on app teardown.
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVis);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onUnload);
        window.removeEventListener("beforeunload", onUnload);
      }
      void flushKnowledgeSave();
      learner.stop();
      hookLearner = null;
      hookStarted = false;
    };
  }, []);

  // Recompute status from live diagnostics + shared store
  const snap = diag.snapshot();
  // Touch fields so zustand re-renders when they change
  void diag.connection;
  void diag.channels;
  void diag.dmeIdent;
  void diag.job;
  void diag.demo;
  void diag.faultCodes;
  void control;
  void knowledge;
  return learningStatusFromSnapshot(snap, control, knowledge);
}

export function useSharedKnowledge(): KnowledgeStore {
  useEffect(() => {
    void ensureKnowledgeLoaded();
  }, []);
  return useSyncExternalStore(subscribeKnowledge, getKnowledgeStore, getKnowledgeStore);
}

export function useLearnControl(): LearnControlState {
  return useSyncExternalStore(subscribeLearnControl, getLearnControl, getLearnControl);
}

export function useLearningStatus(): LearningStatus {
  const control = useLearnControl();
  const knowledge = useSharedKnowledge();
  const diag = useDiagnostics();
  const snap = diag.snapshot();
  void diag.connection;
  void diag.channels;
  void diag.dmeIdent;
  void diag.job;
  void diag.demo;
  void control;
  void knowledge;
  return learningStatusFromSnapshot(snap, control, knowledge);
}

/** Short React status line for Cable / Logger / Assistant. */
export function LearningStatusLine({ className }: { className?: string } = {}): ReactElement {
  const status = useLearningStatus();
  return createElement(
    "p",
    { className: className ?? "text-xs text-muted", "aria-live": "polite" },
    status.text,
  );
}
