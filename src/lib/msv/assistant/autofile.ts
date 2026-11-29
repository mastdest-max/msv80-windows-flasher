import type { PlausibilityFlag } from "./plausibility.ts";
import { computeFingerprint, signatureFromError, trimFrameExcerpt } from "./fingerprint.ts";

export type AutofileCategory =
  | "connection"
  | "data-point"
  | "flash"
  | "coding"
  | "assistant"
  | "other";

export type AutofileDraft = {
  category: AutofileCategory;
  signature: string;
  title: string;
  summary: string;
  severity: "low" | "medium" | "high";
  fingerprint: string;
  occurrenceCount: number;
  firstSeen: number;
  lastSeen: number;
  frames: string[];
};

/** Per-fingerprint occurrence aggregate (renderer-side, before IPC). */
export type FingerprintAggregate = {
  fingerprint: string;
  category: AutofileCategory;
  signature: string;
  title: string;
  summary: string;
  severity: "low" | "medium" | "high";
  count: number;
  firstSeen: number;
  lastSeen: number;
  frames: string[];
};

export type AutofileEvent =
  | { type: "connect-failure"; at?: number; message?: string; frames?: string[] }
  | { type: "rx-timeout"; at?: number; linked?: boolean; message?: string; frames?: string[] }
  | { type: "plausibility"; at?: number; flags: PlausibilityFlag[]; frames?: string[] }
  | {
      type: "exception";
      at?: number;
      message: string;
      kind?: "error" | "unhandledrejection";
      frames?: string[];
    };

export type AutofileState = {
  connectFailures: number[];
  rxTimeouts: number[];
  /** channelId:kind → firstSeen ms */
  persistentFlags: Record<string, number>;
  /** Aggregated occurrences per fingerprint (count / first / last). */
  aggregates: Record<string, FingerprintAggregate>;
};

export type AutofileOptions = {
  now?: number;
  jobRunning?: boolean;
  ignoreUserCancel?: boolean;
  /** Optional log/frame excerpt attached to any draft raised this tick. */
  frames?: string[];
};

const CONNECT_WINDOW_MS = 10 * 60 * 1000;
const CONNECT_THRESHOLD = 3;
const RX_TIMEOUT_THRESHOLD = 3;
const FLAG_PERSIST_MS = 30_000;
const HIGH_FLAG_KINDS = new Set(["frozen", "range", "scaling"]);

const USER_CANCEL_RE =
  /\b(user[\s_-]*cancell?ed|cancell?ed[\s_-]*by[\s_-]*user|aborted[\s_-]*by[\s_-]*user|user[\s_-]*aborted)\b/i;

export function emptyAutofileState(): AutofileState {
  return {
    connectFailures: [],
    rxTimeouts: [],
    persistentFlags: {},
    aggregates: {},
  };
}

/**
 * True only for a live in-progress job. Prefer explicit `active` when present;
 * a stale kind left after done/error must not block codes/autofile forever.
 */
export function isJobRunning(
  job: { kind?: string | null; active?: boolean } | null | undefined,
): boolean {
  if (!job) return false;
  if (typeof job.active === "boolean") return job.active === true;
  // Legacy snapshots without active: treat known kinds as running.
  const kind = job.kind;
  return kind === "flash" || kind === "read" || kind === "coding";
}

export function isUserCancelError(message: string): boolean {
  return USER_CANCEL_RE.test(String(message || ""));
}

/**
 * Record an occurrence against a fingerprint aggregate (pure helper).
 */
export function recordOccurrence(
  aggregates: Record<string, FingerprintAggregate>,
  partial: Omit<AutofileDraft, "fingerprint" | "occurrenceCount" | "firstSeen" | "lastSeen" | "frames"> & {
    frames?: string[];
  },
  now: number,
): AutofileDraft {
  const signature = partial.signature;
  const fingerprint = computeFingerprint(partial.category, signature);
  const frames = trimFrameExcerpt(partial.frames ?? []);
  const existing = aggregates[fingerprint];
  if (!existing) {
    const agg: FingerprintAggregate = {
      fingerprint,
      category: partial.category,
      signature,
      title: partial.title,
      summary: partial.summary,
      severity: partial.severity,
      count: 1,
      firstSeen: now,
      lastSeen: now,
      frames,
    };
    aggregates[fingerprint] = agg;
    return {
      ...partial,
      fingerprint,
      occurrenceCount: 1,
      firstSeen: now,
      lastSeen: now,
      frames,
    };
  }
  existing.count += 1;
  existing.lastSeen = now;
  existing.title = partial.title;
  existing.summary = partial.summary;
  existing.severity = partial.severity;
  if (frames.length) existing.frames = frames;
  return {
    category: existing.category,
    signature: existing.signature,
    title: existing.title,
    summary: existing.summary,
    severity: existing.severity,
    fingerprint,
    occurrenceCount: existing.count,
    firstSeen: existing.firstSeen,
    lastSeen: existing.lastSeen,
    frames: existing.frames,
  };
}

/**
 * Pure trigger evaluator. Mutates a copy of state and returns drafts to raise.
 * Occurrences of the same fingerprint are aggregated (count / firstSeen / lastSeen)
 * before anything is sent to main — never one issue per raw hex frame.
 */
export function evaluateAutofile(
  state: AutofileState,
  event: AutofileEvent,
  opts: AutofileOptions = {},
): { state: AutofileState; drafts: AutofileDraft[]; deferred: boolean } {
  const now = opts.now ?? Date.now();
  const next: AutofileState = {
    connectFailures: state.connectFailures.slice(),
    rxTimeouts: state.rxTimeouts.slice(),
    persistentFlags: { ...state.persistentFlags },
    aggregates: { ...state.aggregates },
  };
  // Deep-copy aggregate objects so mutations don't leak into prior state.
  for (const key of Object.keys(next.aggregates)) {
    next.aggregates[key] = { ...next.aggregates[key], frames: next.aggregates[key].frames.slice() };
  }
  const drafts: AutofileDraft[] = [];
  const deferred = Boolean(opts.jobRunning);
  const eventFrames = trimFrameExcerpt(event.frames ?? opts.frames ?? []);

  if (event.type === "connect-failure") {
    const at = event.at ?? now;
    next.connectFailures = next.connectFailures.filter((t) => now - t < CONNECT_WINDOW_MS);
    next.connectFailures.push(at);
    if (next.connectFailures.length >= CONNECT_THRESHOLD) {
      const sig = signatureFromError(`connect-failure:${event.message ?? "dme connect failed"}`);
      maybePush(drafts, next, {
        category: "connection",
        signature: sig,
        title: "Repeated DME connect failures",
        summary: `At least ${CONNECT_THRESHOLD} DME connect failures within 10 minutes. ${trimMsg(event.message)}`,
        severity: "high",
        frames: eventFrames,
      }, now);
      next.connectFailures = [];
    }
  } else if (event.type === "rx-timeout") {
    if (event.linked === false) {
      next.rxTimeouts = [];
    } else {
      next.rxTimeouts.push(event.at ?? now);
      if (next.rxTimeouts.length >= RX_TIMEOUT_THRESHOLD) {
        const sig = signatureFromError(`rx-timeout:${event.message ?? "rx timeout"}`);
        maybePush(drafts, next, {
          category: "connection",
          signature: sig,
          title: "Repeated RX timeouts on established link",
          summary: `At least ${RX_TIMEOUT_THRESHOLD} RX timeouts in a row while linked. ${trimMsg(event.message)}`,
          severity: "high",
          frames: eventFrames,
        }, now);
        next.rxTimeouts = [];
      }
    }
  } else if (event.type === "plausibility") {
    const activeKeys = new Set<string>();
    for (const flag of event.flags) {
      if (!HIGH_FLAG_KINDS.has(flag.kind)) continue;
      if (flag.severity !== "error" && flag.severity !== "warn") continue;
      const key = `${flag.channelId}:${flag.kind}`;
      activeKeys.add(key);
      if (next.persistentFlags[key] == null) next.persistentFlags[key] = event.at ?? now;
      const first = next.persistentFlags[key];
      if (now - first >= FLAG_PERSIST_MS) {
        const sig = signatureFromError(`plausibility:channel:${flag.channelId}:${flag.kind}:${flag.message}`);
        maybePush(drafts, next, {
          category: "data-point",
          signature: sig,
          title: `Persistent ${flag.kind} flag on ${flag.channelId}`,
          summary: `${flag.message} (persisted ≥ ${Math.round(FLAG_PERSIST_MS / 1000)}s).`,
          severity: "high",
          frames: eventFrames,
        }, now);
        // Reset so we don't spam every tick; require another 30s persistence.
        next.persistentFlags[key] = now;
      }
    }
    for (const key of Object.keys(next.persistentFlags)) {
      if (!activeKeys.has(key)) delete next.persistentFlags[key];
    }
  } else if (event.type === "exception") {
    const message = String(event.message || "");
    if (opts.ignoreUserCancel !== false && isUserCancelError(message)) {
      return { state: next, drafts, deferred };
    }
    const sig = signatureFromError(`exception:${event.kind ?? "error"}:${message}`);
    maybePush(drafts, next, {
      category: "assistant",
      signature: sig,
      title: "Unexpected exception in Assistant",
      summary: trimMsg(message) || "Unhandled exception while Assistant was mounted.",
      severity: "high",
      frames: eventFrames,
    }, now);
  }

  return { state: next, drafts, deferred };
}

function maybePush(
  drafts: AutofileDraft[],
  state: AutofileState,
  partial: Omit<AutofileDraft, "fingerprint" | "occurrenceCount" | "firstSeen" | "lastSeen"> & {
    frames?: string[];
  },
  now: number,
): void {
  const draft = recordOccurrence(state.aggregates, partial, now);
  drafts.push(draft);
}

function trimMsg(message?: string): string {
  return String(message || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}
