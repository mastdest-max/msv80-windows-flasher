import { create } from "zustand";

export type TransportSource = "kdcan" | "xhp" | "app";
export type LogLevel = "info" | "warn" | "error";

export type DiagnosticsLogLine = {
  t: number;
  source: TransportSource;
  text: string;
  level: LogLevel;
};

export type DmeIdentSnapshot = {
  program: string | null;
  family: string | null;
  note: string | null;
  voltage: number | null;
  ignitionOn: boolean | null;
};

export type LoggerChannelValue = {
  id: string;
  label: string;
  group: string;
  unit: string;
  value: number | null;
  t: number;
};

export type JobStatus = {
  kind: "flash" | "read" | null;
  phase: string | null;
  progress: number | null;
  total: number | null;
  lastMessage: string | null;
  error: string | null;
};

export type ConnectionSnapshot = {
  linkPresent: boolean;
  lead: string | null;
  can500: boolean;
  transport: "kdcan" | "xhp" | "none";
};

const RING = 400;

export type DiagnosticsState = {
  lines: DiagnosticsLogLine[];
  lastErrors: string[];
  connection: ConnectionSnapshot;
  dmeIdent: DmeIdentSnapshot | null;
  channels: Record<string, LoggerChannelValue>;
  job: JobStatus;
};

const emptyConnection = (): ConnectionSnapshot => ({
  linkPresent: false,
  lead: null,
  can500: true,
  transport: "none",
});

const emptyJob = (): JobStatus => ({
  kind: null,
  phase: null,
  progress: null,
  total: null,
  lastMessage: null,
  error: null,
});

function inferLevel(text: string): LogLevel {
  if (/timeout|error|fail|refused|denied|disconnect|silent|unreachable/i.test(text)) return "error";
  if (/warn|only echoed|nothing at|miss/i.test(text)) return "warn";
  return "info";
}

function safeCall(fn: () => void): void {
  try {
    fn();
  } catch {
    /* publishing must never throw into callers */
  }
}

type Store = DiagnosticsState & {
  pushLine: (line: Omit<DiagnosticsLogLine, "t" | "level"> & { t?: number; level?: LogLevel }) => void;
  setConnection: (partial: Partial<ConnectionSnapshot>) => void;
  setDmeIdent: (ident: DmeIdentSnapshot | null) => void;
  setChannels: (channels: LoggerChannelValue[]) => void;
  setJob: (partial: Partial<JobStatus>) => void;
  pushError: (message: string) => void;
  snapshot: () => DiagnosticsSnapshot;
};

export type DiagnosticsSnapshot = {
  lines: DiagnosticsLogLine[];
  lastErrors: string[];
  connection: ConnectionSnapshot;
  dmeIdent: DmeIdentSnapshot | null;
  channels: LoggerChannelValue[];
  job: JobStatus;
};

export const useDiagnostics = create<Store>((set, get) => ({
  lines: [],
  lastErrors: [],
  connection: emptyConnection(),
  dmeIdent: null,
  channels: {},
  job: {
    kind: null,
    phase: null,
    progress: null,
    total: null,
    lastMessage: null,
    error: null,
  },
  pushLine: (line) => {
    const entry: DiagnosticsLogLine = {
      t: line.t ?? Date.now(),
      source: line.source,
      text: line.text,
      level: line.level ?? inferLevel(line.text),
    };
    set((state) => {
      const lines = state.lines.length >= RING ? [...state.lines.slice(-(RING - 1)), entry] : [...state.lines, entry];
      const lastErrors =
        entry.level === "error"
          ? [...state.lastErrors, entry.text].slice(-20)
          : state.lastErrors;
      return { lines, lastErrors };
    });
  },
  setConnection: (partial) => {
    set((state) => ({ connection: { ...state.connection, ...partial } }));
  },
  setDmeIdent: (ident) => set({ dmeIdent: ident }),
  setChannels: (channels) => {
    const map: Record<string, LoggerChannelValue> = {};
    for (const ch of channels) map[ch.id] = ch;
    set({ channels: map });
  },
  setJob: (partial) => {
    set((state) => ({ job: { ...state.job, ...partial } }));
  },
  pushError: (message) => {
    set((state) => ({ lastErrors: [...state.lastErrors, message].slice(-20) }));
  },
  snapshot: () => {
    const state = get();
    return {
      lines: state.lines.slice(),
      lastErrors: state.lastErrors.slice(),
      connection: { ...state.connection },
      dmeIdent: state.dmeIdent ? { ...state.dmeIdent } : null,
      channels: Object.values(state.channels),
      job: { ...state.job },
    };
  },
}));

/** Passive publish helpers — never throw into the caller. */
export function publishLogLine(source: TransportSource, text: string, level?: LogLevel): void {
  safeCall(() => useDiagnostics.getState().pushLine({ source, text, level }));
}

export function publishConnection(partial: Partial<ConnectionSnapshot>): void {
  safeCall(() => useDiagnostics.getState().setConnection(partial));
}

export function publishDmeIdent(ident: DmeIdentSnapshot | null): void {
  safeCall(() => useDiagnostics.getState().setDmeIdent(ident));
}

export function publishChannels(channels: LoggerChannelValue[]): void {
  safeCall(() => useDiagnostics.getState().setChannels(channels));
}

export function publishJob(partial: Partial<JobStatus>): void {
  safeCall(() => useDiagnostics.getState().setJob(partial));
}

export function publishError(message: string): void {
  safeCall(() => {
    useDiagnostics.getState().pushError(message);
    useDiagnostics.getState().pushLine({ source: "app", text: message, level: "error" });
  });
}

export function diagnosticsSnapshot(): DiagnosticsSnapshot {
  try {
    return useDiagnostics.getState().snapshot();
  } catch {
    return {
      lines: [],
      lastErrors: [],
      connection: emptyConnection(),
      dmeIdent: null,
      channels: [],
      job: emptyJob(),
    };
  }
}
