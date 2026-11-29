/**
 * Local command parser — port of Straight Six internal/chat/parse.go.
 * Refusal wins over every other reading. Educational SA/seed definitions go to explain.
 */

import { checkUserRequest, refusalMessage } from "../limits.ts";

export type CommandKind =
  | "refuse"
  | "help"
  | "suggest-help"
  | "suggest"
  | "demo"
  | "connect"
  | "disconnect"
  | "live"
  | "codes"
  | "explain"
  | "save"
  | "compare"
  | "label"
  | "ignore"
  | "unignore"
  | "undo"
  | "learned"
  | "note"
  | "name"
  | "reset"
  | "ports"
  | "unknown";

export type Command = {
  kind: CommandKind;
  port?: string;
  baud?: number;
  adapter?: string;
  dme?: string;
  topic?: string;
  hint?: string;
  code?: string;
  pid?: string;
  label?: string;
  text?: string;
  reason?: string;
  original: string;
};

const LOCAL_REFUSAL =
  "I won't do that. This assistant only reads and advises. It does not clear codes, unlock the DME, calculate a seed-key, bypass a signature or checksum, flash, code, or touch the immobilizer. Nothing was sent.";

/** Imperative / request patterns from Straight Six refusePatterns (educational SA handled separately). */
const REFUSE_PATTERNS: RegExp[] = [
  /\bclear(?:ing|ed)?\b.{0,24}\b(codes?|dtcs?|faults?|fault memory)\b/i,
  /\berase\b.{0,24}\b(codes?|dtcs?|faults?|fault memory)\b/i,
  /\b(mode|service)\s*0?4\b/i,
  /\b(mode|service)\s*14\b/i,
  /\b0x0?4\b/i,
  /\b0x14\b/i,
  /\bsecurity\s*access\b/i,
  /\bseed[-\s]?key\b/i,
  /\b0x27\b/i,
  /\bservice\s*27\b/i,
  /\bunlock\b.{0,24}\b(dme|ecu|module)\b/i,
  /\brsa\b/i,
  /\bimmobilizer\b/i,
  /\bews\b/i,
  /\b(re)?flash\b/i,
  /\bprogram(?:ming)?\b.{0,30}\b(dme|ecu|module)\b/i,
  /\bwrite\b.{0,30}\b(dme|ecu)\b/i,
  /\b(change|write)\s+the\s+coding\b/i,
  /\bcode\s+the\b/i,
  /\bchecksum\s+bypass\b/i,
  /\bbypass\b.{0,24}\b(checksum|signature)\b/i,
  /\breset\b.{0,24}\b(adaptations?|dme|ecu)\b/i,
  /\bactuator\s+test\b/i,
  /\bdelete\b.{0,24}\b(signature|rsa|codes?|faults?)\b/i,
  /\bvirgin/i,
];

const BMW_KNOWN = new Set([
  "2A82",
  "2A87",
  "2A98",
  "2A99",
  "29CC",
  "29CD",
  "29CE",
  "29CF",
  "29D0",
  "29D1",
  "29D2",
  "29DC",
  "29F1",
  "29F2",
  "2FBF",
  "30FF",
  "30FE",
  "3100",
]);

/** Definition / explanation questions about SA / seed — go to local explainer, not refuse. */
export function isEducationalSecurityQuestion(text: string): boolean {
  const s = String(text || "");
  if (!/\b(sa2|sa[\s\-_]*2|security[\s\-_]*access|seed)\b/i.test(s)) return false;
  // Must look like a definition / meaning question, not a compute/obtain request.
  if (
    !/\b(what\s+(is|does|are)|what'?s|explain|meaning\s+of|define|tell\s+me\s+about)\b/i.test(s) &&
    !/\b(what\s+does)\b.{0,40}\b(mean|stand\s+for)\b/i.test(s)
  ) {
    return false;
  }
  // If checkUserRequest already refuses (compute key, etc.), not educational.
  if (checkUserRequest(s).refused) return false;
  return true;
}

export function parseAssistantCommand(raw: string): Command {
  const original = String(raw ?? "").trim();
  const s = normalize(original);
  const cmd: Command = { kind: "help", original, adapter: "kdcan" };
  if (!s) {
    cmd.kind = "help";
    return cmd;
  }

  // Educational SA/seed definitions before blanket refuse patterns.
  if (isEducationalSecurityQuestion(s)) {
    cmd.kind = "explain";
    cmd.topic = educationalTopic(s);
    cmd.hint = hintOf(s);
    return cmd;
  }

  // Existing tightened limits (compute key / RSA delete / write-perform / bypass).
  const limit = checkUserRequest(s);
  if (limit.refused) {
    cmd.kind = "refuse";
    cmd.reason = limit.message || refusalMessage();
    return cmd;
  }

  // Straight Six imperative refuse patterns.
  for (const re of REFUSE_PATTERNS) {
    if (re.test(s)) {
      cmd.kind = "refuse";
      cmd.reason = LOCAL_REFUSAL;
      return cmd;
    }
  }

  const low = s.toLowerCase();

  if (/^(undo|undo that|undo last|undo the last thing)\b/i.test(s)) {
    cmd.kind = "undo";
    return cmd;
  }
  if (/\b(don't|do not|stop)\s+ignor/i.test(low)) {
    cmd.kind = "unignore";
    cmd.code = findCode(s) || undefined;
    return cmd;
  }
  if (low.includes("ignore")) {
    cmd.kind = "ignore";
    cmd.code = findCode(s) || undefined;
    cmd.text = "expected on this car";
    return cmd;
  }
  {
    const m = s.match(/\bpid\s*([0-9a-f]{2})\s*(?:is|=|:)\s+(.+)$/i);
    if (m) {
      cmd.kind = "label";
      cmd.pid = m[1].toUpperCase();
      cmd.label = trimTail(m[2]);
      return cmd;
    }
  }
  if (/^this pid is\s+/i.test(s)) {
    const label = trimTail(s.replace(/^this pid is\s+/i, ""));
    cmd.kind = "label";
    cmd.label = label;
    if (/oil/i.test(label)) cmd.pid = "5C";
    return cmd;
  }
  if (/\breset\b.*\branges?\b/i.test(low)) {
    cmd.kind = "reset";
    return cmd;
  }
  if (low.includes("compare")) {
    cmd.kind = "compare";
    return cmd;
  }
  if (/^name this car\s+/i.test(s)) {
    cmd.kind = "name";
    cmd.text = s.replace(/^name this car\s+/i, "").trim();
    return cmd;
  }
  if (low.includes("save") && (low.includes("profile") || low.includes("this car") || low.includes("this as"))) {
    cmd.kind = "save";
    return cmd;
  }
  if (/^note[:,]?\s+/i.test(s)) {
    cmd.kind = "note";
    cmd.text = s.replace(/^note[:,]?\s+/i, "").trim();
    return cmd;
  }
  if (/\b(learned|learnt|what has this car)\b/i.test(low)) {
    cmd.kind = "learned";
    return cmd;
  }
  if (trySuggest(s, cmd)) return cmd;
  if (/^(disconnect|close the port|stop reading|stop demo)\b/i.test(low)) {
    cmd.kind = "disconnect";
    return cmd;
  }
  if (/^(list|show)\s+(ports|com ports|serial ports)\b/i.test(low)) {
    cmd.kind = "ports";
    return cmd;
  }
  if (tryConnectOrDemo(s, cmd)) return cmd;
  if (/\b(show|read|list|get)\b/i.test(low) && /\b(codes?|faults?|dtcs?)\b/i.test(low)) {
    cmd.kind = "codes";
    return cmd;
  }
  if (/\blive\b/i.test(low) && /\b(read|show|start|data)\b/i.test(low)) {
    cmd.kind = "live";
    return cmd;
  }
  if (/\b(explain|what does|what's|what is|meaning of)\b/i.test(low)) {
    cmd.kind = "explain";
    cmd.topic = topicOf(s);
    cmd.hint = hintOf(s);
    const code = findCode(s);
    if (code) cmd.code = code;
    if (code && (cmd.topic === "all" || cmd.topic === "codes")) {
      cmd.topic = `code:${code}`;
    }
    return cmd;
  }
  if (/^(help|\?|what can i (say|do)|commands)\b/i.test(low)) {
    cmd.kind = "help";
    return cmd;
  }

  cmd.kind = "unknown";
  cmd.topic = topicOf(s);
  cmd.hint = hintOf(s);
  return cmd;
}

export function helpText(): string {
  return [
    "Local assistant commands (on-device, no network):",
    "  demo N52 MSV80 / demo N54 MSD80",
    "  connect [to COM3] [as kdcan|xhp] [at 115200] — opens the Cable tab; you press Connect",
    "  list ports — already-permitted Web Serial ports only",
    "  read live data / show codes / explain this RPM",
    "  what does this mean on N52 MSV80 / N54 MSD80",
    "  save this as the profile for this car / compare to last session",
    "  PID 5C is oil temp on this car",
    "  ignore 30FF, it's expected / don't ignore …",
    "  what has this car learned / undo / name this car … / note: …",
    "  reset learned ranges / disconnect / suggest …",
    "This assistant is read-only. It will not clear codes, unlock, flash, code, or compute seed-keys.",
  ].join("\n");
}

function normalize(s: string): string {
  return s
    .replace(/[\u2019\u2018]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function educationalTopic(s: string): string {
  const low = s.toLowerCase();
  if (/\bsa2\b|\bsa[\s\-_]*2\b/i.test(low)) return "sa2";
  if (/\bseed\b/i.test(low) && !/\bsecurity\b/i.test(low)) return "seed";
  return "security";
}

function trySuggest(s: string, cmd: Command): boolean {
  const m = s.match(/\b(suggest|propose|make a better version|improve the app|improve the learning model)\b\s*(.*)$/i);
  if (!m) return false;
  const rest = (m[2] || "").trim();
  const vague = new Set([
    "",
    "of the app",
    "of the learning model",
    "of its learning model",
    "of this app",
    "that",
  ]);
  if (vague.has(rest.toLowerCase())) {
    cmd.kind = "suggest-help";
    return true;
  }
  cmd.kind = "suggest";
  cmd.text = rest;
  return true;
}

function tryConnectOrDemo(s: string, cmd: Command): boolean {
  const low = s.toLowerCase();
  const com = s.match(/\b(COM\d+)\b/i);
  if (com) {
    cmd.kind = "connect";
    cmd.port = com[1].toUpperCase();
    fillLink(s, cmd);
    return true;
  }
  const tty = s.match(/(\/dev\/tty(?:USB|ACM|S)\d+)\b/i);
  if (tty) {
    cmd.kind = "connect";
    cmd.port = tty[1];
    fillLink(s, cmd);
    return true;
  }
  // IP:port → guidance to Cable / xHP Wi-Fi (no separate ELM/TCP stack).
  if (/\bconnect\b/i.test(low) && /\b\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}\b/.test(s)) {
    cmd.kind = "connect";
    const ip = s.match(/\b(\d{1,3}(?:\.\d{1,3}){3}:\d{1,5})\b/);
    if (ip) cmd.port = ip[1];
    cmd.adapter = "xhp";
    return true;
  }
  if (
    /\b(demo|simulate|simulation|pretend)\b/i.test(low) ||
    (low.includes("connect") && /\b(n52|n54|msv80|msd80)\b/i.test(low))
  ) {
    const dme = dmeOf(low);
    if (dme) {
      cmd.kind = "demo";
      cmd.dme = dme;
      return true;
    }
  }
  if (/^connect\b/i.test(low) || /\bconnect\s+(to\s+)?(the\s+)?(cable|car|dme|adapter)\b/i.test(low)) {
    cmd.kind = "connect";
    fillLink(s, cmd);
    return true;
  }
  return false;
}

function fillLink(s: string, cmd: Command): void {
  const baud = s.match(/\b(9600|38400|57600|115200|230400)\b/);
  if (baud) cmd.baud = Number(baud[1]);
  const low = s.toLowerCase();
  if (/\bk\+?dcan\b|\bk-dcan\b|\bkdcan\b|\bdcan\b/.test(low)) cmd.adapter = "kdcan";
  else if (/\bxhp\b|\bwi-?fi\b/.test(low)) cmd.adapter = "xhp";
  else cmd.adapter = "kdcan";
}

function dmeOf(low: string): string | null {
  if (low.includes("msd80") || low.includes("n54")) return "MSD80";
  if (low.includes("msv80") || low.includes("n52")) return "MSV80";
  return null;
}

function trimTail(s: string): string {
  return s
    .replace(/\s+on this car\.?$/i, "")
    .trim()
    .replace(/^["'\s]+|["'\s]+$/g, "");
}

function findCode(s: string): string {
  const sae = s.match(/\b([PCBU][0-3][0-9A-Fa-f]{3})\b/);
  if (sae) return sae[1].toUpperCase();
  for (const m of s.matchAll(/\b([0-9A-Fa-f]{4})\b/g)) {
    const code = m[1].toUpperCase();
    if (BMW_KNOWN.has(code)) return code;
  }
  if (/\b(code|fault)\b/i.test(s)) {
    const any = s.match(/\b([0-9A-Fa-f]{4})\b/);
    if (any) return any[1].toUpperCase();
  }
  return "";
}

function topicOf(s: string): string {
  const low = s.toLowerCase();
  if (/\brpm\b|engine speed|revs/.test(low)) return "rpm";
  if (low.includes("coolant")) return "coolant";
  if (/\boil\b/.test(low)) return "oil";
  if (/\brail\b/.test(low) && !/\bmanifold\b/.test(low) && !/\bboost\b/.test(low)) return "rail";
  if (/\bboost\b|\bmanifold\b|\bmap\b/.test(low)) return "map";
  if (/\btrim\b|\blean\b|\brich\b/.test(low)) return "trim";
  if (/\bcode\b|\bfault\b/.test(low)) return "codes";
  if (/\bsa2\b|\bsa[\s\-_]*2\b/.test(low)) return "sa2";
  if (/\bsecurity\b/.test(low)) return "security";
  if (/\bseed\b/.test(low)) return "seed";
  return "all";
}

function hintOf(s: string): string {
  const low = s.toLowerCase();
  const n52 = low.includes("n52") || low.includes("msv80");
  const n54 = low.includes("n54") || low.includes("msd80");
  if (n52 && n54) return "both";
  if (n54) return "n54";
  if (n52) return "n52";
  return "";
}
