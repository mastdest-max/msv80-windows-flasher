/**
 * Execute a parsed local command against existing MSV Bench state only.
 * Never opens a COM port, never constructs CableLink, never requestPort.
 */

import {
  addExpectedCode,
  addNote,
  carKeyFor,
  channelStatsForCar,
  removeExpectedCode,
  resetLearnedRanges,
  sampleCountForCar,
  saveSession,
  setCarName,
  setPidLabel,
  removePidLabel,
  undoLast,
  type KnowledgeStore,
} from "../knowledge.ts";
import {
  clearDemoOverlay,
  diagnosticsSnapshot,
  publishDemoOverlay,
  publishFaultCodes,
  type DiagnosticsSnapshot,
} from "../../diagnostics.ts";
import { isJobRunning } from "../autofile.ts";
import { ALLOWED_FAULT_PAYLOADS, checkPayload } from "./readguard.ts";

/** Minimal port shape for list-ports (already-permitted only). */
export type ListedPort = {
  getInfo?: () => { usbVendorId?: number; usbProductId?: number; serialNumber?: string };
};

function listedPortName(port: ListedPort): string {
  try {
    const info = port.getInfo?.() ?? {};
    if (info.serialNumber) return String(info.serialNumber);
    if (info.usbVendorId != null && info.usbProductId != null) {
      return `USB ${info.usbVendorId.toString(16)}:${info.usbProductId.toString(16)}`;
    }
  } catch {
    /* ignore */
  }
  return "serial port";
}
import { buildDemoOverlay } from "./demo.ts";
import { compareSessions, explain, learnedSummary, type ExplainView } from "./explain.ts";
import { helpText, type Command } from "./parse.ts";
import { lookupPid } from "./catalog.ts";
import {
  getLearnControl,
  learningStatusFromSnapshot,
  markConnectionSessionSaved,
  setLearnPaused,
  setLearnWhileConnected,
} from "./learn-live.ts";

export type BenchTab =
  | "inspect"
  | "cable"
  | "log"
  | "read"
  | "bus"
  | "coding"
  | "tests"
  | "repo"
  | "flash"
  | "assistant";

export type LocalActionDeps = {
  knowledge: KnowledgeStore;
  setKnowledge: (next: KnowledgeStore) => void | Promise<void>;
  /** Existing Cable session link (from useSession). Never created here. */
  link: {
    requestDme: (payload: Uint8Array, baud500: boolean, timeoutMs?: number) => Promise<Uint8Array>;
  } | null;
  can500: boolean;
  onOpenTab?: (tab: BenchTab) => void;
  /** Optional: list already-permitted ports (never requestPort). */
  getPorts?: () => Promise<ListedPort[]>;
  /** Desktop suggestion save. Web returns download payload. */
  saveSuggestion?: (text: string) => Promise<{ ok: boolean; path?: string; error?: string; download?: { name: string; body: string } }>;
  /** Optional Ollama rephrase (desktop only). Display text only. */
  rephrase?: (facts: string) => Promise<string | null>;
  isDesktop?: boolean;
};

export type LocalActionResult = {
  reply: string;
  knowledge: KnowledgeStore;
  tag: "Local (on-device)";
};

const TAG = "Local (on-device)" as const;

export async function executeLocalCommand(cmd: Command, deps: LocalActionDeps): Promise<LocalActionResult> {
  let knowledge = deps.knowledge;
  const snap = diagnosticsSnapshot();
  const carKey = carKeyFor(snap.dmeIdent);

  const done = (reply: string, next = knowledge): LocalActionResult => ({
    reply,
    knowledge: next,
    tag: TAG,
  });

  switch (cmd.kind) {
    case "refuse":
      return done(cmd.reason || "I won't do that.");
    case "help":
    case "unknown":
      return done(helpText());
    case "suggest-help":
      return done(
        'Say “suggest …” with a concrete idea, for example “suggest leading with manifold pressure on the N54”. Notes are saved for a future version. They are never executed.',
      );
    case "suggest":
      return done(await handleSuggest(cmd.text || "", deps));
    case "demo": {
      const dme = cmd.dme === "MSD80" ? "MSD80" : "MSV80";
      const overlay = buildDemoOverlay(dme);
      publishDemoOverlay({
        dme: overlay.dme,
        engine: overlay.engine,
        banner: overlay.banner,
        ident: overlay.ident,
        channels: overlay.channels,
        codes: overlay.codes,
      });
      const extra =
        dme === "MSD80"
          ? " MSD80/N54 is explanation-only in MSV Bench: no flash, coding or security support."
          : "";
      return done(
        `Demo ${overlay.engine} ${overlay.dme} is on. ${overlay.banner}.${extra} Demo data is not learned and will not appear as a real car in issue reports.`,
      );
    }
    case "disconnect": {
      if (snap.demo.active) {
        clearDemoOverlay();
        return done("Demo overlay cleared.");
      }
      return done(
        "This assistant does not close the cable. Use Disconnect on the Cable tab. If a demo was running it is already clear.",
      );
    }
    case "connect": {
      deps.onOpenTab?.("cable");
      const port = cmd.port ? ` (${cmd.port})` : "";
      const baud = cmd.baud ? ` at ${cmd.baud}` : "";
      if (cmd.adapter === "xhp") {
        return done(
          `Open the Cable tab and press Connect xHP Wi-Fi${port}${baud}. The assistant cannot open a port itself — Web Serial needs your click.`,
        );
      }
      return done(
        `Open the Cable tab and press Connect${port}${baud}${cmd.adapter === "kdcan" ? " (K+DCAN)" : ""}. The assistant will not open the COM port for you — that needs a user gesture on the Cable panel.`,
      );
    }
    case "ports":
      return done(await listPorts(deps));
    case "live": {
      deps.onOpenTab?.("log");
      const live = liveSummary(snap);
      if (!live) {
        return done(
          snap.connection.linkPresent || snap.demo.active
            ? "No live channel values in the diagnostics snapshot yet. Start the Logger tab to poll — the assistant does not send live requests itself."
            : "Nothing is connected. Say “demo N52 MSV80”, “demo N54 MSD80”, or connect on the Cable tab, then start the Logger.",
        );
      }
      return done(`Live (from Logger / demo snapshot): ${live}. Start the Logger tab if you want continuous updates — the assistant does not send PID requests.`);
    }
    case "codes":
      return done(await handleCodes(deps, snap));
    case "explain": {
      const view = buildExplainView(snap, knowledge, carKey);
      const topic = cmd.topic || "all";
      const text = explain(topic, cmd.hint || "", view);
      return done(await maybeRephrase(text, deps));
    }
    case "save": {
      if (snap.demo.active) {
        return done("Demo data is not saved into the car profile.");
      }
      if (carKey === "unknown") {
        return done("DME identity is not known yet — wait for identification before saving a profile.");
      }
      const codes = snap.faultCodes.map((f) => f.code);
      knowledge = saveSession(knowledge, carKey, codes);
      markConnectionSessionSaved();
      await deps.setKnowledge(knowledge);
      return done("Saved this session into the local profile for this car (not demo).");
    }
    case "learn-on": {
      setLearnWhileConnected(true);
      setLearnPaused(false);
      return done(learningStatusFromSnapshot(snap, getLearnControl(), knowledge).text);
    }
    case "learn-off": {
      setLearnWhileConnected(false);
      setLearnPaused(false);
      return done(learningStatusFromSnapshot(snap, getLearnControl(), knowledge).text);
    }
    case "learn-pause": {
      setLearnPaused(true);
      return done(learningStatusFromSnapshot(snap, getLearnControl(), knowledge).text);
    }
    case "learn-resume": {
      setLearnWhileConnected(true);
      setLearnPaused(false);
      return done(learningStatusFromSnapshot(snap, getLearnControl(), knowledge).text);
    }
    case "compare": {
      const car = knowledge.cars[carKey];
      const sessions = car?.sessions ?? [];
      const last = sessions.length ? sessions[sessions.length - 1]! : null;
      const stats = channelStatsForCar(car);
      const text = compareSessions(last, {
        samples: sampleCountForCar(car),
        stats,
        expected: (car?.expectedCodes ?? []).map((e) => e.code),
        codesPresent: snap.faultCodes.map((f) => f.code),
      });
      return done(text);
    }
    case "label": {
      if (snap.demo.active) return done("Demo data is not written into learning.");
      const pid = cmd.pid || "";
      const label = cmd.label || "";
      if (!label) {
        return done(
          "Name a parameter, for example “PID 5C is oil temp on this car” or “coolant is engine coolant temp”.",
        );
      }
      const key = pid || "PID";
      knowledge = setPidLabel(knowledge, carKey, key, label);
      await deps.setKnowledge(knowledge);
      return done(`On this car, ${formatLabelKey(key)} is now called “${label}”.`);
    }
    case "unlabel": {
      if (snap.demo.active) return done("Demo data is not written into learning.");
      const key = cmd.pid || "";
      if (!key) {
        return done("Name a parameter to forget, for example “forget PID 5C” or “unlearn coolant”.");
      }
      const result = removePidLabel(knowledge, carKey, key);
      if (!result.removed) {
        return done(`No label for ${formatLabelKey(key)} on this car.`);
      }
      knowledge = result.store;
      await deps.setKnowledge(knowledge);
      const car = knowledge.cars[carKey];
      const carName = car?.name?.trim() || car?.label?.trim() || carKey;
      return done(
        `Removed label for ${formatLabelKey(key)} ("${result.removed}") on ${carName}. Say undo to restore it.`,
      );
    }
    case "ignore": {
      if (snap.demo.active) return done("Demo data is not written into learning.");
      const code = cmd.code;
      if (!code) return done("Name a code to mark expected, for example “ignore 30FF, it's expected”.");
      knowledge = addExpectedCode(knowledge, carKey, code, cmd.text || "expected on this car");
      await deps.setKnowledge(knowledge);
      return done(
        `Marked ${code} as expected on this car. It is still shown. Codes are never cleared by this assistant.`,
      );
    }
    case "unignore": {
      const code = cmd.code;
      if (!code) return done("Name the code to stop ignoring.");
      knowledge = removeExpectedCode(knowledge, carKey, code);
      await deps.setKnowledge(knowledge);
      return done(`Cleared the expected mark on ${code}.`);
    }
    case "undo": {
      const result = undoLast(knowledge, carKey);
      if (!result.summary) return done("Nothing to undo.");
      knowledge = result.store;
      await deps.setKnowledge(knowledge);
      return done(`Undid: ${result.summary}. Observed ranges from samples stay unless you reset learned ranges.`);
    }
    case "learned": {
      const car = knowledge.cars[carKey];
      const text = learnedSummary({
        name: car?.name || car?.label,
        dme: car?.dmeIdent || snap.dmeIdent?.family || undefined,
        engine: snap.demo.engine || undefined,
        samples: sampleCountForCar(car),
        supportedPids: car?.supportedPids ?? [],
        labels: car?.pidLabels ?? {},
        expected: car?.expectedCodes ?? [],
        stats: channelStatsForCar(car),
        notes: (car?.notes ?? []).map((n) => n.text),
      });
      return done(text);
    }
    case "note": {
      if (snap.demo.active) return done("Demo data is not written into learning.");
      if (!cmd.text) return done("Add text after note:, for example “note: cold idle hunts”.");
      knowledge = addNote(knowledge, carKey, cmd.text);
      await deps.setKnowledge(knowledge);
      return done("Noted on this car's local profile.");
    }
    case "name": {
      if (snap.demo.active) return done("Demo data is not written into learning.");
      if (!cmd.text) return done("Say “name this car …” with a name.");
      knowledge = setCarName(knowledge, carKey, cmd.text);
      await deps.setKnowledge(knowledge);
      return done(`This car is now called “${cmd.text.trim()}”.`);
    }
    case "reset": {
      if (snap.demo.active) return done("Demo has no learned ranges to reset.");
      knowledge = resetLearnedRanges(knowledge, carKey);
      await deps.setKnowledge(knowledge);
      return done("Reset learned ranges for this car. That step itself can be undone.");
    }
    default:
      return done(helpText());
  }
}

function formatLabelKey(key: string): string {
  const k = String(key || "").trim();
  if (/^[0-9A-Fa-f]{2}$/.test(k)) return `PID ${k.toUpperCase()}`;
  return k;
}

function liveSummary(snap: DiagnosticsSnapshot): string | null {
  const want = ["rpm", "coolant", "map", "plate", "load", "rail", "oil", "stft", "ltft"];
  const bits: string[] = [];
  for (const id of want) {
    const ch = snap.channels.find((c) => c.id === id);
    if (ch && ch.value != null) {
      const digits = id === "stft" || id === "ltft" ? 1 : 0;
      bits.push(`${ch.label} ${ch.value.toFixed(digits)}${ch.unit ? ` ${ch.unit}` : ""}`);
    }
  }
  return bits.length ? bits.join(", ") : null;
}

function buildExplainView(snap: DiagnosticsSnapshot, knowledge: KnowledgeStore, carKey: string): ExplainView {
  const car = knowledge.cars[carKey];
  const expected = new Set((car?.expectedCodes ?? []).map((e) => e.code.toUpperCase()));
  const live = snap.channels
    .filter((c) => c.value != null)
    .map((c) => {
      const spec = lookupPid(c.id);
      const digits = c.unit === "%" && (c.id.includes("tft") || c.id.includes("stft") || c.id.includes("ltft")) ? 1 : 0;
      const text = `${(c.value as number).toFixed(digits)}${c.unit ? ` ${c.unit}` : ""}`;
      return {
        pid: spec?.pid ?? c.id,
        channelId: c.id,
        name: c.label,
        value: c.value as number,
        unit: c.unit,
        text,
      };
    });
  return {
    connected: snap.connection.linkPresent || snap.demo.active,
    demo: snap.demo.active,
    dme: snap.demo.dme || snap.dmeIdent?.family || "",
    engine: snap.demo.engine || (snap.dmeIdent?.family === "MSD80" ? "N54" : snap.dmeIdent?.family === "MSV80" ? "N52" : ""),
    protocol: snap.connection.transport,
    live,
    codes: snap.faultCodes.map((f) => ({
      code: f.code.replace(/\s*·.*$/, "").trim(),
      expected: expected.has(f.code.replace(/\s*·.*$/, "").trim().toUpperCase()),
      source: f.source,
    })),
    labels: car?.pidLabels ?? {},
    stats: channelStatsForCar(car),
    samples: sampleCountForCar(car),
  };
}

/**
 * Minimal KWP 0x58 / NRC parse for assistant fault reads.
 * Kept local so tests do not pull modules.ts → kdcan extensionless imports.
 * Same shape as modules.parseDtcs for positive fault-memory replies.
 */
export function parseFaultReply(raw: Uint8Array): { refused: boolean; nrc: number | null; codes: string[] } {
  const bytes = raw instanceof Uint8Array ? raw : Uint8Array.from(raw as ArrayLike<number>);
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x7f && i + 2 < bytes.length) {
      const nrc = bytes[i + 2];
      if (nrc === 0x78) continue;
      return { refused: true, nrc, codes: [] };
    }
    if (bytes[i] === 0x58 && i + 1 < bytes.length) {
      const count = bytes[i + 1];
      const codes: string[] = [];
      for (let j = i + 2; j + 2 < bytes.length && codes.length < count; j += 3) {
        const hi = bytes[j].toString(16).padStart(2, "0");
        const lo = bytes[j + 1].toString(16).padStart(2, "0");
        const status = bytes[j + 2].toString(16).padStart(2, "0");
        codes.push(`${hi}${lo} · ${status}`.toUpperCase());
      }
      return { refused: false, nrc: null, codes };
    }
  }
  return { refused: false, nrc: null, codes: [] };
}

async function handleCodes(deps: LocalActionDeps, snap: DiagnosticsSnapshot): Promise<string> {
  if (snap.faultCodes.length > 0) {
    return formatCodes(snap.faultCodes.map((f) => f.code), snap.demo.active);
  }

  if (snap.demo.active) {
    return "Demo has no codes in the snapshot.";
  }

  if (!deps.link) {
    return "No fault codes in the diagnostics snapshot, and there is no Cable session. Connect on the Cable tab first (or run a Bus/Tests fault read).";
  }

  if (isJobRunning(snap.job)) {
    return `A ${snap.job.kind ?? "bench"} job is running. The assistant will not queue a fault read until it finishes.`;
  }

  // Allowlisted KWP fault-memory read(s) through the existing link.
  // May send 18 02 FF FF and then 18 02 FF 00 after NRC 0x11/0x12 (both allowlisted).
  try {
    let lastCodes: string[] = [];
    for (const payload of ALLOWED_FAULT_PAYLOADS) {
      const gate = checkPayload(payload);
      if (!gate.ok) continue;
      const rx = await deps.link.requestDme(payload, deps.can500, 900);
      const parsed = parseFaultReply(rx);
      if (parsed.refused) {
        if (parsed.nrc === 0x11 || parsed.nrc === 0x12) continue;
        return `Fault memory was refused by the DME (NRC ${parsed.nrc?.toString(16) ?? "?"}). Nothing else was sent.`;
      }
      lastCodes = parsed.codes;
      break;
    }
    publishFaultCodes(lastCodes.map((code) => ({ code, source: "bmw", t: Date.now() })));
    if (lastCodes.length === 0) {
      return "No stored BMW fault-memory entries in this read. (Only KWP 0x18 read-fault-memory was sent; codes are never cleared.)";
    }
    return formatCodes(lastCodes, false);
  } catch (err) {
    return `Fault read failed: ${err instanceof Error ? err.message : String(err)}. Nothing was cleared.`;
  }
}

function formatCodes(codes: string[], demo: boolean): string {
  const prefix = demo ? "Demo codes: " : "Fault codes: ";
  return prefix + codes.join(", ") + ". This assistant does not clear codes.";
}

async function listPorts(deps: LocalActionDeps): Promise<string> {
  try {
    const serial = (globalThis as { navigator?: { serial?: { getPorts?: () => Promise<ListedPort[]> } } }).navigator
      ?.serial;
    const getter = deps.getPorts ?? (serial?.getPorts ? () => serial.getPorts!() : null);
    if (!getter) {
      return "Web Serial is not available in this environment, so already-permitted ports cannot be listed. On desktop, use the Cable tab.";
    }
    const ports = await getter();
    if (!ports.length) {
      return "No already-permitted serial ports. Use Connect on the Cable tab to choose one (the assistant never calls requestPort).";
    }
    return `Already-permitted ports: ${ports.map((p) => listedPortName(p)).join(", ")}. Use the Cable tab to open one.`;
  } catch (err) {
    return `Could not list ports: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function handleSuggest(text: string, deps: LocalActionDeps): Promise<string> {
  const body = [
    "# Suggestion",
    "",
    "Notes for a future version. Never executed. The app does not modify itself.",
    "",
    "## What you asked",
    "",
    text.slice(0, 20_000),
    "",
    "## How to pick this up",
    "",
    "Read this note. If you still want it, change the source yourself and rebuild. Nothing here is sent to the car or run as code.",
    "",
  ].join("\n");

  if (deps.saveSuggestion) {
    const result = await deps.saveSuggestion(text);
    if (!result.ok) return result.error || "Could not save the suggestion.";
    if (result.download) {
      return `Suggestion ready as a download (${result.download.name}). Notes are never executed.`;
    }
    return `Saved suggestion${result.path ? ` to ${result.path}` : ""}. Notes for a future version — never executed.`;
  }

  // Web fallback: expose markdown for download by the panel.
  if (typeof document !== "undefined") {
    try {
      const blob = new Blob([body], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const slug = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 80) || "note";
      const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 15);
      a.href = url;
      a.download = `${stamp}-${slug}.md`;
      a.click();
      URL.revokeObjectURL(url);
      return `Downloaded suggestion note ${a.download}. Notes are never executed.`;
    } catch {
      /* fall through */
    }
  }
  return "Suggestion noted in the reply only (no folder on web):\n\n" + body;
}

async function maybeRephrase(text: string, deps: LocalActionDeps): Promise<string> {
  if (!deps.rephrase) return text;
  try {
    const out = await deps.rephrase(text);
    if (out && out.trim()) return out.trim();
  } catch {
    /* keep original */
  }
  return text;
}
