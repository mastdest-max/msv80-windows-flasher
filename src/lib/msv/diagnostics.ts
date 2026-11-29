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
  kind: "flash" | "read" | "coding" | null;
  /** True only while a flash/read/coding operation is in progress. Cleared on done/error/cancel. */
  active: boolean;
  phase: string | null;
  progress: number | null;
  total: number | null;
  lastMessage: string | null;
  error: string | null;
};

export type FaultCodeEntry = {
  code: string;
  source?: string;
  detail?: string;
  t: number;
};

export type DemoSnapshot = {
  active: boolean;
  dme: string | null;
  engine: string | null;
  banner: string | null;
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
  faultCodes: FaultCodeEntry[];
  demo: DemoSnapshot;
};

const emptyConnection = (): ConnectionSnapshot => ({
  linkPresent: false,
  lead: null,
  can500: true,
  transport: "none",
});

const emptyJob = (): JobStatus => ({
  kind: null,
  active: false,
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
  setFaultCodes: (codes: FaultCodeEntry[]) => void;
  setDemo: (demo: DemoSnapshot) => void;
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
  faultCodes: FaultCodeEntry[];
  demo: DemoSnapshot;
};

const emptyDemo = (): DemoSnapshot => ({
  active: false,
  dme: null,
  engine: null,
  banner: null,
});

export const useDiagnostics = create<Store>((set, get) => ({
  lines: [],
  lastErrors: [],
  connection: emptyConnection(),
  dmeIdent: null,
  channels: {},
  job: {
    kind: null,
    active: false,
    phase: null,
    progress: null,
    total: null,
    lastMessage: null,
    error: null,
  },
  faultCodes: [],
  demo: emptyDemo(),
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
  setFaultCodes: (codes) => {
    set({ faultCodes: codes.slice(0, 64) });
  },
  setDemo: (demo) => {
    set({ demo: { ...demo } });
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
      faultCodes: state.faultCodes.slice(),
      demo: { ...state.demo },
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

/** Passive publish of last-read fault codes (Bus/Tests/assistant). Never clears the DME. */
export function publishFaultCodes(codes: Array<string | FaultCodeEntry>): void {
  safeCall(() => {
    const now = Date.now();
    const entries: FaultCodeEntry[] = codes.map((c) =>
      typeof c === "string" ? { code: c, t: now } : { ...c, t: c.t || now },
    );
    useDiagnostics.getState().setFaultCodes(entries);
  });
}

/** Apply a synthetic demo overlay. Does not attach a session link. */
export function publishDemoOverlay(args: {
  dme: string;
  engine: string;
  banner: string;
  ident: DmeIdentSnapshot;
  channels: LoggerChannelValue[];
  codes: string[];
}): void {
  safeCall(() => {
    const store = useDiagnostics.getState();
    store.setDemo({ active: true, dme: args.dme, engine: args.engine, banner: args.banner });
    store.setDmeIdent(args.ident);
    store.setChannels(args.channels);
    store.setFaultCodes(args.codes.map((code) => ({ code, source: "demo", t: Date.now() })));
    store.pushLine({ source: "app", text: args.banner, level: "warn" });
  });
}

/** Clear demo overlay channels/ident/codes. Real connect should call this first. */
export function clearDemoOverlay(): void {
  safeCall(() => {
    const store = useDiagnostics.getState();
    if (!store.demo.active) return;
    store.setDemo(emptyDemo());
    store.setChannels([]);
    store.setFaultCodes([]);
    // Only clear demo-looking ident
    const ident = store.dmeIdent;
    if (ident && ((ident.program ?? "").startsWith("DEMO-") || (ident.note ?? "").toLowerCase().includes("demo"))) {
      store.setDmeIdent(null);
    }
    store.pushLine({ source: "app", text: "Demo overlay cleared.", level: "info" });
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
      faultCodes: [],
      demo: emptyDemo(),
    };
  }
}
