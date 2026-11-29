/**
 * Pure / testable GitHub issue filing for MSV Bench Assistant (desktop main).
 * Repo / API constants are fixed here — never taken from the renderer.
 */

import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";

export const GITHUB_OWNER = "mastdest-max";
export const GITHUB_REPO = "msv80-windows-flasher";
export const GITHUB_API_BASE = "https://api.github.com";
export const GITHUB_API_VERSION = "2022-11-28";
export const GITHUB_REPO_SLUG = `${GITHUB_OWNER}/${GITHUB_REPO}`;

export const SEVERITIES = Object.freeze(["low", "medium", "high"]);
export const CATEGORIES = Object.freeze([
  "connection",
  "data-point",
  "flash",
  "coding",
  "assistant",
  "other",
]);
export const INITIATED_BY = Object.freeze(["user", "assistant"]);

export const MAX_TITLE = 200;
export const MAX_SUMMARY = 4000;
export const MAX_BODY = 60_000;
export const GITHUB_BODY_HARD_LIMIT = 65_536;
export const DEFAULT_SPLIT_MAX_CHARS = 60_000;

/** @deprecated Use DEFAULT_NEW_ISSUE_LIMIT / settings; kept for older imports. */
export const MAX_NEW_ISSUES_PER_DAY = 50;

export const NEW_ISSUE_LIMIT_CHOICES = Object.freeze([10, 25, 50, 100, 250, null]);
export const DEFAULT_NEW_ISSUE_LIMIT = 50;

export const COMMENT_BATCH_MS = 10 * 60 * 1000;
export const RATE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_PENDING = 20;
export const PENDING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_HISTORY = 50;
export const REQUEST_TIMEOUT_MS = 30_000;

export const MAX_EXCERPT_FRAMES = 200;
export const MAX_CAPTURE_COMMENTS_PER_HOUR = 5;
export const CAPTURE_AUTO_MAX_PARTS = 3;

export const SAFETY_MAX_CALLS = 30;
export const SAFETY_WINDOW_MS = 60_000;
export const SAFETY_PAUSE_MS = 60_000;
export const MUTATING_MIN_GAP_MS = 1_000;
export const MAX_RATE_LIMIT_WAIT_MS = 60 * 60 * 1000;
export const COMMENT_HOUR_MS = 60 * 60 * 1000;
export const MIN_REQUEUE_DELAY_MS = 1_000;
export const COMMENT_BACKOFF_START_MS = 30_000;
export const COMMENT_BACKOFF_CAP_MS = 30 * 60 * 1000;
export const MAX_DEDUPE_ENTRIES = 500;
export const DEDUPE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_PENDING_CAPTURE_CHARS = 256 * 1024;
export const MAX_BATCH_EXCERPT_FRAMES = 200;
export const BATCH_COMMENT_AT_MAX_AGE_MS = COMMENT_HOUR_MS;
export const BATCH_LAST_COMMENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** @deprecated Replaced by COMMENT_BATCH_MS comment batching. */
export const FINGERPRINT_COOLDOWN_MS = COMMENT_BATCH_MS;

const FINGERPRINT_RE = /^[a-f0-9]{8,64}$/;
const TOKEN_PREFIX_RE = /^(ghp_|github_pat_|gho_)/;
const ISSUE_URL_RE =
  /^https:\/\/github\.com\/mastdest-max\/msv80-windows-flasher\/issues\/(\d+)(?:[/?#]|$)/i;

/** Tokens with optional whitespace after the prefix (e.g. "xai- key…", "Bearer  token"). */
const SECRET_TOKEN_RE =
  /(?:(?:xai-|sk-)\s*[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9._\-+=/]{20,})/gi;
const KEY_VALUE_RE =
  /(?:^|[\s;,])(?:api[_-]?key|key|token|secret)\s*[:=]\s*['"]?[A-Za-z0-9+/=_\-.]{16,}['"]?/gi;
const LONG_B64_RE = /\b(?:[A-Za-z0-9+/]{40,}={0,2})\b/g;
const LONG_HEX_RE = /\b(?:[0-9a-fA-F]{32,})\b/g;
const WIN_USER_RE = /([A-Za-z]:[/\\]Users[/\\])([^/\\]+)([/\\]|$)/gi;
/** UNC \\host\share\user\... — username (3rd path part) when followed by more path. */
const WIN_UNC_USER_RE = /(\\\\[^\\/]+\\[^\\/]+\\)([^\\/]+)(?=\\)/gi;
/** Bare UNC \\host\share\user (no trailing path) — mask username-like 3rd segment (no file extension). */
const WIN_UNC_BARE_USER_RE = /(\\\\[^\\/]+\\[^\\/]+\\)([^\\/.\s]+)(?=\s|$)/gi;
const FILE_URL_USER_RE = /(file:\/\/\/[A-Za-z]:[/\\]Users[/\\])([^/\\]+)([/\\]|$)/gi;
const POSIX_HOME_RE = /(\/(?:home|Users)\/)([^/\s]+)(\/|$)/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
/** 17-char VIN: no I/O/Q, must contain ≥1 letter and ≥1 digit. */
const VIN_CANDIDATE_RE = /\b([A-HJ-NPR-Z0-9]{17})\b/g;
const HEX_BYTE_RUN_RE = /\b(?:[0-9A-Fa-f]{2}(?:\s+[0-9A-Fa-f]{2}){16,})\b/g;
const QUEUE_META_KEYS = Object.freeze([
  "createdAt",
  "attempts",
  "nextAttemptAt",
  "lastError",
  "confirmed",
]);

const NRC_RE = /\b7[fF][\s:,-]*([0-9a-fA-F]{2})[\s:,-]*([0-9a-fA-F]{2})\b/;
const SERVICE_RE =
  /\b(?:service|sid|uds)\s*[#:=]?\s*(0x)?([0-9a-fA-F]{2})\b|\b(?:req|request)\s*[:=]?\s*(0x)?([0-9a-fA-F]{2})\b/i;
const TIMEOUT_RE =
  /\b((?:rx|tx|response|request|link|connect)\s*timeout|timeout\s+after\s+service\s+\S+)/i;
const CHANNEL_RE = /\b(?:channel|ch)\s*[#:=]?\s*([a-zA-Z][a-zA-Z0-9_\-]{1,40})\b/i;
const EXCEPTION_RE = /\b([A-Za-z][A-Za-z0-9_.]*Error|[A-Za-z][A-Za-z0-9_.]*Exception)\b/;

/**
 * @param {unknown} input
 * @returns {{ ok: true, value: {
 *   title: string, summary: string, severity: string, category: string,
 *   body: string, initiatedBy: string, fingerprint: string,
 *   occurrenceCount: number, firstSeen: number | null, lastSeen: number | null,
 *   frames: string[], attachFullCapture: boolean, fullCapture: string
 * } } | { ok: false, error: string }}
 */
export function validateIssueInput(input) {
  if (input == null || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Issue input must be an object." };
  }
  const obj = /** @type {Record<string, unknown>} */ (input);
  const allowed = new Set([
    "title",
    "summary",
    "severity",
    "category",
    "body",
    "initiatedBy",
    "fingerprint",
    "occurrenceCount",
    "firstSeen",
    "lastSeen",
    "frames",
    "attachFullCapture",
    "fullCapture",
    "userConfirmed",
    "commentOnly",
  ]);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return { ok: false, error: `Unknown field: ${key}` };
  }

  if (typeof obj.title !== "string" || obj.title.length < 1 || obj.title.length > MAX_TITLE) {
    return { ok: false, error: `title must be a string of length 1..${MAX_TITLE}.` };
  }
  if (typeof obj.summary !== "string" || obj.summary.length > MAX_SUMMARY) {
    return { ok: false, error: `summary must be a string of length 0..${MAX_SUMMARY}.` };
  }
  if (typeof obj.severity !== "string" || !SEVERITIES.includes(obj.severity)) {
    return { ok: false, error: "severity must be low|medium|high." };
  }
  if (typeof obj.category !== "string" || !CATEGORIES.includes(obj.category)) {
    return { ok: false, error: "category must be a known category." };
  }
  if (typeof obj.body !== "string" || obj.body.length > MAX_BODY) {
    return { ok: false, error: `body must be a string of length 0..${MAX_BODY}.` };
  }
  if (typeof obj.initiatedBy !== "string" || !INITIATED_BY.includes(obj.initiatedBy)) {
    return { ok: false, error: 'initiatedBy must be "user" or "assistant".' };
  }
  if (typeof obj.fingerprint !== "string" || !FINGERPRINT_RE.test(obj.fingerprint)) {
    return { ok: false, error: "fingerprint must be 8..64 lowercase hex chars." };
  }

  let occurrenceCount = 1;
  if (obj.occurrenceCount != null) {
    if (typeof obj.occurrenceCount !== "number" || !Number.isFinite(obj.occurrenceCount) || obj.occurrenceCount < 1) {
      return { ok: false, error: "occurrenceCount must be a positive number." };
    }
    occurrenceCount = Math.min(1_000_000, Math.floor(obj.occurrenceCount));
  }

  let firstSeen = null;
  if (obj.firstSeen != null) {
    if (typeof obj.firstSeen !== "number" || !Number.isFinite(obj.firstSeen)) {
      return { ok: false, error: "firstSeen must be a number." };
    }
    firstSeen = obj.firstSeen;
  }
  let lastSeen = null;
  if (obj.lastSeen != null) {
    if (typeof obj.lastSeen !== "number" || !Number.isFinite(obj.lastSeen)) {
      return { ok: false, error: "lastSeen must be a number." };
    }
    lastSeen = obj.lastSeen;
  }

  let frames = [];
  if (obj.frames != null) {
    if (!Array.isArray(obj.frames)) return { ok: false, error: "frames must be an array of strings." };
    if (obj.frames.length > 5_000) return { ok: false, error: "frames array is too large." };
    frames = obj.frames.map((f) => String(f ?? ""));
  }

  const attachFullCapture = obj.attachFullCapture === true;
  let fullCapture = "";
  if (obj.fullCapture != null) {
    if (typeof obj.fullCapture !== "string") return { ok: false, error: "fullCapture must be a string." };
    if (obj.fullCapture.length > 2_000_000) return { ok: false, error: "fullCapture is too large." };
    fullCapture = obj.fullCapture;
  }

  const userConfirmed = obj.userConfirmed === true;
  const commentOnly = obj.commentOnly === true;

  return {
    ok: true,
    value: {
      title: obj.title,
      summary: obj.summary,
      severity: obj.severity,
      category: obj.category,
      body: obj.body,
      initiatedBy: obj.initiatedBy,
      fingerprint: obj.fingerprint,
      occurrenceCount,
      firstSeen,
      lastSeen,
      frames,
      attachFullCapture,
      fullCapture,
      userConfirmed,
      commentOnly,
    },
  };
}

/** True when a 17-char candidate is a VIN-shaped token (letter+digit, no I/O/Q). */
export function isVinCandidate(s) {
  const v = String(s || "");
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(v)) return false;
  return /[A-HJ-NPR-Z]/.test(v) && /[0-9]/.test(v);
}

/** Mask a VIN keeping only the last 3 characters. */
export function maskVin(vin) {
  const v = String(vin || "");
  if (v.length !== 17) return "[redacted-vin]";
  return `${"*".repeat(14)}${v.slice(-3)}`;
}

function redactVinMatches(text) {
  return String(text || "").replace(VIN_CANDIDATE_RE, (m) => (isVinCandidate(m) ? maskVin(m) : m));
}

/**
 * Mask identification payloads: ≥17 printable ASCII hex pairs.
 * Linear scan over the decoded run (avoid O(n²) windowing on very long runs).
 */
function redactAsciiHexPrintableRuns(text) {
  return String(text || "").replace(HEX_BYTE_RUN_RE, (run) => {
    const pairs = run.trim().split(/\s+/);
    if (pairs.length < 17) return run;
    let decoded = "";
    for (const p of pairs) {
      const n = Number.parseInt(p, 16);
      if (!Number.isFinite(n) || n < 0x20 || n > 0x7e) {
        decoded = "";
        break;
      }
      decoded += String.fromCharCode(n);
    }
    if (!decoded) {
      let foundVin = null;
      let foundAscii = false;
      let buf = "";
      const flush = () => {
        if (buf.length >= 17) {
          foundAscii = true;
          for (let j = 0; j <= buf.length - 17; j++) {
            const win = buf.slice(j, j + 17);
            if (isVinCandidate(win)) {
              foundVin = win;
              return true;
            }
          }
        }
        buf = "";
        return false;
      };
      for (const p of pairs) {
        const n = Number.parseInt(p, 16);
        if (!Number.isFinite(n) || n < 0x20 || n > 0x7e) {
          if (flush()) break;
          continue;
        }
        buf += String.fromCharCode(n);
        if (buf.length > 64) {
          for (let j = 0; j <= buf.length - 17; j++) {
            const win = buf.slice(j, j + 17);
            if (isVinCandidate(win)) {
              foundVin = win;
              break;
            }
          }
          if (foundVin) break;
          foundAscii = true;
          buf = buf.slice(-16);
        }
      }
      if (!foundVin) flush();
      if (foundVin) return maskVin(foundVin);
      if (foundAscii) return "[redacted-ascii-hex]";
      return run;
    }
    if (decoded.length >= 17) {
      for (let j = 0; j <= decoded.length - 17; j++) {
        const win = decoded.slice(j, j + 17);
        if (isVinCandidate(win)) return maskVin(win);
      }
      return "[redacted-ascii-hex]";
    }
    return run;
  });
}

/**
 * Mask VINs split across up to 3 lines, with optional [source] / timestamp / RX|TX prefixes.
 * e.g. "[kdcan] RX WBAPN135" / "[xhp] TX …" / "[app] …"
 */
function redactSplitVins(text) {
  const linePrefix =
    "(?:\\[[^\\]\\n]{1,32}\\]\\s*)?(?:\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?\\s+)?(?:(?:RX|TX)\\s+)?";
  const part = "[A-HJ-NPR-Z0-9]{4,16}";
  const two = new RegExp(`\\b(${part})\\r?\\n${linePrefix}(${part})\\b`, "gi");
  const three = new RegExp(
    `\\b(${part})\\r?\\n${linePrefix}(${part})\\r?\\n${linePrefix}([A-HJ-NPR-Z0-9]{1,11})\\b`,
    "gi",
  );
  let out = String(text || "").replace(three, (full, a, b, c) => {
    const combined = `${a}${b}${c}`;
    if (combined.length === 17 && isVinCandidate(combined.toUpperCase())) {
      return maskVin(combined.toUpperCase());
    }
    return full;
  });
  out = out.replace(two, (full, a, b) => {
    const combined = `${a}${b}`;
    if (combined.length === 17 && isVinCandidate(combined.toUpperCase())) {
      return maskVin(combined.toUpperCase());
    }
    return full;
  });
  return out;
}

/**
 * Mask a VIN encoded as hex byte pairs split across up to 3 consecutive
 * `[source] RX|TX` / `RX|TX` frame lines (e.g. WBA… as `57 42 41 …`).
 */
function redactSplitHexVins(text) {
  const lines = String(text || "").split(/(\r?\n)/);
  const contentIdx = [];
  for (let i = 0; i < lines.length; i += 2) contentIdx.push(i);

  const frameRe =
    /^(?:\[([^\]]{1,32})\]\s+)?(?:\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s+)?(RX|TX)\s+((?:[0-9A-Fa-f]{2}(?:\s+[0-9A-Fa-f]{2})*)+)\s*$/;

  /** @type {{ contentPos: number, lineIndex: number, pairs: string[], prefix: string }[]} */
  const frames = [];
  for (let pos = 0; pos < contentIdx.length; pos++) {
    const lineIndex = contentIdx[pos];
    const line = lines[lineIndex] ?? "";
    const m = line.match(frameRe);
    if (!m) continue;
    const hex = m[3];
    const pairs = hex.trim().split(/\s+/).filter(Boolean);
    if (pairs.length < 1) continue;
    const hexStart = line.indexOf(hex);
    frames.push({
      contentPos: pos,
      lineIndex,
      pairs,
      prefix: hexStart >= 0 ? line.slice(0, hexStart) : line,
    });
  }

  for (let start = 0; start < frames.length; start++) {
    for (let n = 3; n >= 2; n--) {
      if (start + n > frames.length) continue;
      const group = frames.slice(start, start + n);
      let consecutive = true;
      for (let k = 1; k < group.length; k++) {
        if (group[k].contentPos !== group[0].contentPos + k) {
          consecutive = false;
          break;
        }
      }
      if (!consecutive) continue;

      const allPairs = group.flatMap((g) => g.pairs);
      if (allPairs.length < 17) continue;

      let decoded = "";
      for (const p of allPairs) {
        const num = Number.parseInt(p, 16);
        if (!Number.isFinite(num) || num < 0x20 || num > 0x7e) {
          decoded = "";
          break;
        }
        decoded += String.fromCharCode(num);
      }
      if (!decoded || decoded.length < 17) continue;

      let foundVin = null;
      for (let j = 0; j <= decoded.length - 17; j++) {
        const win = decoded.slice(j, j + 17);
        if (isVinCandidate(win)) {
          foundVin = win;
          break;
        }
      }
      if (!foundVin) continue;

      const first = group[0];
      const last = group[group.length - 1];
      const from = first.lineIndex;
      const to = last.lineIndex;
      const masked = maskVin(foundVin);
      const rebuilt = [...lines.slice(0, from), masked, ...lines.slice(to + 1)];
      return redactSplitHexVins(rebuilt.join(""));
    }
  }
  return lines.join("");
}

/**
 * Strip secrets / PII before anything is filed or shown.
 * @param {unknown} text
 * @param {{ skipLongBinary?: boolean }} [opts] skipLongBinary skips long-b64 / long-hex (for pre-redacted capture fences)
 */
export function redactForIssue(text, opts = {}) {
  let out = String(text || "");
  out = out.replace(SECRET_TOKEN_RE, "[redacted-token]");
  out = out.replace(KEY_VALUE_RE, (m) => m.replace(/[:=].*$/, "=[redacted]"));
  out = out.replace(EMAIL_RE, "[redacted-email]");
  out = out.replace(FILE_URL_USER_RE, "$1<user>$3");
  out = out.replace(WIN_USER_RE, "$1<user>$3");
  out = out.replace(WIN_UNC_USER_RE, "$1<user>");
  out = out.replace(WIN_UNC_BARE_USER_RE, "$1<user>");
  out = out.replace(POSIX_HOME_RE, "$1<user>$3");
  out = redactSplitVins(out);
  out = redactSplitHexVins(out);
  out = redactAsciiHexPrintableRuns(out);
  out = redactVinMatches(out);
  if (!opts.skipLongBinary) {
    out = out.replace(LONG_HEX_RE, "[redacted-hex]");
    out = out.replace(LONG_B64_RE, "[redacted-b64]");
  }
  return out;
}

/**
 * Redact comment text while preserving already-redacted gzip+base64 capture fences.
 * Non-fence text gets full redaction; fence payload skips long-b64/hex but still strips tokens/paths/emails/VIN.
 * @param {string} body
 */
export function redactCommentPreservingCapture(body) {
  const raw = String(body || "");
  /** @type {string[]} */
  const out = [];
  let idx = 0;
  const fenceRe = /```([^\n]*)\n([\s\S]*?)```/g;
  let m;
  while ((m = fenceRe.exec(raw))) {
    out.push(redactForIssue(raw.slice(idx, m.index)));
    const lang = m[1] || "";
    const payload = m[2];
    const redactedPayload = redactForIssue(payload, { skipLongBinary: true });
    out.push("```" + lang + "\n" + redactedPayload + "```");
    idx = m.index + m[0].length;
  }
  out.push(redactForIssue(raw.slice(idx)));
  return out.join("");
}

/**
 * Verify a capture comment's gzip+base64 payload is already clean; refuse if not.
 * @param {string} commentBody
 * @returns {{ ok: true, body: string } | { ok: false, error: string }}
 */
export function prepareCaptureCommentForPost(commentBody) {
  const body = redactCommentPreservingCapture(commentBody);
  const fenceRe = /```[^\n]*\n([\s\S]*?)```/g;
  let m;
  while ((m = fenceRe.exec(body))) {
    const payload = m[1].trim();
    if (!/^[A-Za-z0-9+/=\s]+$/.test(payload) || payload.length < 40) continue;
    try {
      const decoded = decodeCaptureGzipBase64(payload.replace(/\s+/g, ""));
      if (redactForIssue(decoded) !== decoded) {
        return { ok: false, error: "Capture payload still contains secrets after redaction; refusing to post." };
      }
    } catch {
      // Not a gzip capture fence — leave as-is.
    }
  }
  return { ok: true, body };
}

/**
 * Mode / confirmation gate for GitHub filing (main-process).
 * Manual user-initiated filing is always allowed (even when mode is Off).
 * Mode governs only assistant/auto-initiated filing.
 * @param {{
 *   mode: string,
 *   initiatedBy: string,
 *   userConfirmed?: boolean,
 *   hasConfirmedIssueForFingerprint?: boolean,
 *   isComment?: boolean,
 * }} args
 */
export function decideFilingPermission(args) {
  const mode = args.mode === "off" || args.mode === "ask" || args.mode === "auto" ? args.mode : "ask";
  const initiatedBy = args.initiatedBy === "assistant" ? "assistant" : "user";
  if (initiatedBy === "user") {
    return { allowed: true, status: "allowed", confirmed: true };
  }
  if (mode === "off") {
    return { allowed: false, status: "mode-off", confirmed: false };
  }
  if (mode === "auto") {
    return { allowed: true, status: "allowed", confirmed: true };
  }
  // ask
  if (args.userConfirmed === true) {
    return { allowed: true, status: "allowed", confirmed: true };
  }
  if (args.isComment && args.hasConfirmedIssueForFingerprint) {
    return { allowed: true, status: "allowed", confirmed: false };
  }
  return { allowed: false, status: "needs-confirmation", confirmed: false };
}

/**
 * Pure decision for assistant:file-issue (testable).
 * commentOnly gates comment-vs-create — never inferred from userConfirmed alone.
 * @param {{
 *   mode: string,
 *   input: { initiatedBy?: string, userConfirmed?: boolean, commentOnly?: boolean },
 *   local: { state?: string } | null | undefined,
 *   hasConfirmed: boolean,
 * }} args
 * @returns {{
 *   allowed: boolean,
 *   status: string,
 *   confirmed: boolean,
 *   asComment: boolean,
 *   error?: string,
 * }}
 */
export function decideFileIssue(args) {
  const mode = args.mode === "off" || args.mode === "ask" || args.mode === "auto" ? args.mode : "ask";
  const input = args.input || {};
  const initiatedBy = input.initiatedBy === "assistant" ? "assistant" : "user";
  const commentOnly = input.commentOnly === true;
  const userConfirmed = input.userConfirmed === true;
  const local = args.local || null;
  const hasConfirmed = args.hasConfirmed === true;
  const isOpen = Boolean(local && local.state === "open");

  // Explicit comment-only with no open record: never create; surface draft for File.
  if (commentOnly && !isOpen) {
    return {
      allowed: false,
      status: "needs-confirmation",
      confirmed: false,
      asComment: false,
      error: "No open issue for this fingerprint; review and click File to create one.",
    };
  }

  const isComment = isOpen && (commentOnly || (!userConfirmed && hasConfirmed));
  const decision = decideFilingPermission({
    mode,
    initiatedBy,
    userConfirmed,
    hasConfirmedIssueForFingerprint: hasConfirmed,
    isComment,
  });

  if (!decision.allowed) {
    return {
      allowed: false,
      status: decision.status,
      confirmed: false,
      asComment: false,
      error:
        decision.status === "mode-off"
          ? "GitHub auto-filing is Off. Manual File still works when initiatedBy is user."
          : "Confirmation required before filing this assistant draft.",
    };
  }

  return {
    allowed: true,
    status: "allowed",
    confirmed: decision.confirmed === true || userConfirmed,
    asComment: commentOnly && isOpen,
  };
}

/**
 * Compute delay until the next eligible comment flush.
 * @param {{
 *   lastCommentAt?: number,
 *   commentAt?: number[],
 *   backoffUntil?: number,
 *   now: number,
 *   isFirstFlush?: boolean,
 * }} state
 */
export function computeNextFlushDelay(state) {
  const now = state.now;
  const last = typeof state.lastCommentAt === "number" ? state.lastCommentAt : 0;
  const backoffUntil = typeof state.backoffUntil === "number" ? state.backoffUntil : 0;
  const comments = Array.isArray(state.commentAt)
    ? state.commentAt.filter((t) => now - t < COMMENT_HOUR_MS)
    : [];

  const neverCommented = !last;
  const batchEligibleAt = neverCommented ? now : last + COMMENT_BATCH_MS;

  let hourEligibleAt = now;
  if (comments.length >= MAX_CAPTURE_COMMENTS_PER_HOUR) {
    const oldest = Math.min(...comments);
    hourEligibleAt = oldest + COMMENT_HOUR_MS;
  }

  const eligibleAt = Math.max(batchEligibleAt, hourEligibleAt, backoffUntil);
  let delay = Math.max(0, eligibleAt - now);

  const isFirstFlush = state.isFirstFlush === true || (neverCommented && backoffUntil <= now);
  if (!isFirstFlush && delay < MIN_REQUEUE_DELAY_MS) {
    delay = MIN_REQUEUE_DELAY_MS;
  }
  return delay;
}

/** Serialize async work through a promise chain (filing mutex). */
export function createAsyncMutex() {
  /** @type {Promise<unknown>} */
  let chain = Promise.resolve();
  /**
   * @template T
   * @param {() => Promise<T> | T} fn
   * @returns {Promise<T>}
   */
  return function runExclusive(fn) {
    const run = () => Promise.resolve().then(fn);
    const next = chain.then(run, run);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
}

/**
 * Strip queue metadata / unwrap `{ input }` before validateIssueInput.
 * @param {unknown} item
 */
export function stripQueueMetadata(item) {
  if (item == null || typeof item !== "object" || Array.isArray(item)) return item;
  const obj = /** @type {Record<string, unknown>} */ (item);
  const base =
    obj.input && typeof obj.input === "object" && !Array.isArray(obj.input)
      ? { .../** @type {Record<string, unknown>} */ (obj.input) }
      : { ...obj };
  for (const key of QUEUE_META_KEYS) delete base[key];
  delete base.input;
  return base;
}

/**
 * Redact sensitive fields on a queue / batch aggregate before disk persist.
 * @param {Record<string, unknown>} item
 */
export function redactPersistedIssueFields(item) {
  if (!item || typeof item !== "object") return item;
  const out = { ...item };
  for (const key of ["title", "summary", "body", "fullCapture", "lastError"]) {
    if (typeof out[key] === "string") out[key] = redactForIssue(out[key]);
  }
  if (Array.isArray(out.frames)) {
    out.frames = out.frames.map((f) => redactForIssue(String(f ?? "")));
  }
  if (Array.isArray(out.excerpt)) {
    out.excerpt = out.excerpt.map((f) => redactForIssue(String(f ?? "")));
  }
  if (out.input && typeof out.input === "object" && !Array.isArray(out.input)) {
    out.input = redactPersistedIssueFields(/** @type {Record<string, unknown>} */ (out.input));
  }
  return out;
}

/**
 * Decide whether a 403/429 is a real rate limit (pause) vs auth/permission error.
 * @param {{ status: number, headers: { get: (n: string) => string | null } }} response
 * @param {string} [bodyText]
 */
export function isGithubRateLimitResponse(response, bodyText = "") {
  if (response.status === 429) return true;
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter != null && String(retryAfter).trim() !== "") return true;
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (remaining === "0") return true;
  if (/rate\s*limit/i.test(bodyText || "")) return true;
  return false;
}

/**
 * Pure helper: whether to save a GitHub token after verifyRepoAccess.
 * @param {{
 *   verifyOk: boolean,
 *   repoAccess: boolean,
 *   httpStatus?: number,
 *   networkError?: boolean,
 *   error?: string,
 * }} result
 */
export function decideTokenSave(result) {
  const clearMsg =
    "Token needs a fine-grained personal access token with Issues Read & write on mastdest-max/msv80-windows-flasher only.";
  if (result.networkError) {
    return { save: true, ok: true, warning: "could not verify (offline)" };
  }
  if (result.repoAccess) {
    return { save: true, ok: true };
  }
  const status = result.httpStatus;
  if (status === 401 || status === 403 || status === 404) {
    return { save: false, ok: false, error: clearMsg };
  }
  const err = String(result.error || "");
  if (/401|403|404|rejected|cannot see/i.test(err)) {
    return { save: false, ok: false, error: clearMsg };
  }
  return { save: false, ok: false, error: clearMsg };
}

/**
 * Prune rate / dedupe / pending / batcher JSON models so serialized size stays under caps.
 * Never truncates JSON text — prunes the data model.
 */
export function pruneRateState(state, now = Date.now()) {
  const filedAt = Array.isArray(state?.filedAt)
    ? state.filedAt.filter((t) => typeof t === "number" && now - t < RATE_WINDOW_MS)
    : [];
  return {
    filedAt,
    cooldownUntil: {},
    newIssueLimit: state?.newIssueLimit !== undefined ? state.newIssueLimit : DEFAULT_NEW_ISSUE_LIMIT,
  };
}

/**
 * @param {Record<string, { number?: number, url?: string, state?: string, lastSeen?: number, confirmed?: boolean }>} map
 */
export function pruneDedupeState(map, now = Date.now()) {
  /** @type {Array<[string, { number: number, url: string, state: string, lastSeen: number, confirmed?: boolean }]>} */
  const entries = [];
  for (const [fp, entry] of Object.entries(map || {})) {
    if (!entry || typeof entry !== "object") continue;
    const lastSeen = typeof entry.lastSeen === "number" ? entry.lastSeen : 0;
    if (now - lastSeen > DEDUPE_MAX_AGE_MS) continue;
    entries.push([
      fp,
      {
        number: entry.number || 0,
        url: String(entry.url || ""),
        state: entry.state || "open",
        lastSeen,
        confirmed: entry.confirmed === true,
      },
    ]);
  }
  entries.sort((a, b) => b[1].lastSeen - a[1].lastSeen);
  const kept = entries.slice(0, MAX_DEDUPE_ENTRIES);
  return Object.fromEntries(kept);
}

/**
 * Cap pending queue item sizes and redact before persist.
 * @param {Array<Record<string, unknown>>} items
 */
export function prunePendingState(items, now = Date.now()) {
  let list = Array.isArray(items) ? items.slice() : [];
  list = list.filter((item) => {
    const created = typeof item.createdAt === "number" ? item.createdAt : now;
    return now - created < PENDING_MAX_AGE_MS;
  });
  if (list.length > MAX_PENDING) list = list.slice(-MAX_PENDING);
  return list.map((item) => {
    const redacted = redactPersistedIssueFields(item);
    if (typeof redacted.fullCapture === "string" && redacted.fullCapture.length > MAX_PENDING_CAPTURE_CHARS) {
      redacted.fullCapture = redacted.fullCapture.slice(0, MAX_PENDING_CAPTURE_CHARS);
    }
    if (redacted.input && typeof redacted.input === "object") {
      const inp = /** @type {Record<string, unknown>} */ (redacted.input);
      if (typeof inp.fullCapture === "string" && inp.fullCapture.length > MAX_PENDING_CAPTURE_CHARS) {
        inp.fullCapture = inp.fullCapture.slice(0, MAX_PENDING_CAPTURE_CHARS);
      }
      if (Array.isArray(inp.frames) && inp.frames.length > MAX_EXCERPT_FRAMES) {
        inp.frames = inp.frames.slice(-MAX_EXCERPT_FRAMES);
      }
    }
    if (Array.isArray(redacted.frames) && redacted.frames.length > MAX_EXCERPT_FRAMES) {
      redacted.frames = redacted.frames.slice(-MAX_EXCERPT_FRAMES);
    }
    return redacted;
  });
}

/**
 * @param {{ pending?: Record<string, Record<string, unknown>>, lastCommentAt?: Record<string, number>, commentAt?: Record<string, number[]>, backoffUntil?: Record<string, number>, backoffStep?: Record<string, number> }} state
 */
export function pruneBatcherState(state, now = Date.now()) {
  const pending = {};
  for (const [fp, agg] of Object.entries(state?.pending || {})) {
    if (!agg || typeof agg !== "object") continue;
    const redacted = redactPersistedIssueFields(agg);
    if (Array.isArray(redacted.excerpt) && redacted.excerpt.length > MAX_BATCH_EXCERPT_FRAMES) {
      redacted.excerpt = redacted.excerpt.slice(-MAX_BATCH_EXCERPT_FRAMES);
    }
    pending[fp] = redacted;
  }
  /** @type {Record<string, number>} */
  const lastCommentAt = {};
  for (const [fp, t] of Object.entries(state?.lastCommentAt || {})) {
    if (typeof t === "number" && now - t < BATCH_LAST_COMMENT_MAX_AGE_MS) lastCommentAt[fp] = t;
  }
  /** @type {Record<string, number[]>} */
  const commentAt = {};
  for (const [fp, list] of Object.entries(state?.commentAt || {})) {
    const filtered = (Array.isArray(list) ? list : []).filter(
      (t) => typeof t === "number" && now - t < BATCH_COMMENT_AT_MAX_AGE_MS,
    );
    if (filtered.length) commentAt[fp] = filtered;
  }
  return {
    pending,
    lastCommentAt,
    commentAt,
    backoffUntil: { ...(state?.backoffUntil || {}) },
    backoffStep: { ...(state?.backoffStep || {}) },
  };
}

/** Normalize error signatures so the same bug collapses to one fingerprint. */
export function normalizeErrorSignature(signature) {
  /** @type {string[]} */
  const preserved = [];
  const park = (m) => {
    preserved.push(m.toLowerCase());
    return `__p${preserved.length - 1}__`;
  };
  // Park discriminators first so sid:/nrc: bytes are not eaten by hex collapsing.
  let text = String(signature || "").replace(
    /\b(nrc:7f[0-9a-fA-F]{4}|sid:[0-9a-fA-F]{2}|channel:[a-zA-Z0-9_\-]+|ex:[a-zA-Z0-9_.]+|timeout:[a-zA-Z0-9\-]+)\b/gi,
    (m) => park(m),
  );
  // All-caps byte pairs that contain a letter (AA/FF/5A) — not pure digit pairs like 03/12.
  text = text.replace(/\b(?=[0-9A-F]*[A-F])[0-9A-F]{2}\b/g, "<hex>");
  text = text
    .toLowerCase()
    .replace(/\b0x[0-9a-f]+\b/g, "<hex>")
    .replace(/\b[0-9a-f]{2}(?:[\s:,-][0-9a-f]{2}){2,}\b/g, "<bytes>")
    .replace(/"[^"]{1,200}"/g, "<q>")
    .replace(/'[^']{1,200}'/g, "<q>")
    .replace(/\bhttps?:\/\/\S+/gi, "<url>")
    .replace(/\bfile:\/\/\S+/gi, "<url>")
    .replace(/\b[a-z]:\\[^\s]+/gi, "<path>")
    .replace(/\\\\[^\s]+/g, "<path>")
    .replace(/\/(?:home|users|var|tmp|opt|etc)\/[^\s]+/gi, "<path>")
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "<id>")
    // Timestamps before line:col so "10:11:12" inside ISO times is not split
    .replace(/\b\d{4}-\d{2}-\d{2}[t\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?\b/gi, "<ts>")
    .replace(/\b\d{10,13}\b/g, "<ts>")
    .replace(/\b\d+:\d{1,5}\b/g, "<loc>")
    .replace(/\bcom\d+\b/gi, "comN")
    .replace(/\b(?:frame|seq|counter|cnt|idx|index|n)\s*[:=#]?\s*\d+\b/gi, "<counter>")
    // Standalone 1–8 char hex tokens that contain at least one digit (e.g. "5a" / "7c")
    // — skips letter-only words like bad/add/dead/cafe/face.
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{1,8}\b/g, "<hex>")
    .replace(/\b\d+\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
  return text.replace(/__p(\d+)__/g, (_, i) => preserved[Number(i)] || "");
}

/**
 * Build a stable signature from an error / log message.
 * Keeps NRC, service ID, timeout type, channel id, exception class — drops raw payloads.
 */
export function signatureFromError(error) {
  const text = String(error || "");
  const parts = [];

  const nrc = text.match(NRC_RE);
  if (nrc) parts.push(`nrc:7F${nrc[1].toUpperCase()}${nrc[2].toUpperCase()}`);

  const svc = text.match(SERVICE_RE);
  if (svc) {
    const sid = (svc[2] || svc[4] || "").toUpperCase();
    if (sid) parts.push(`sid:${sid}`);
  }

  const timeout = text.match(TIMEOUT_RE);
  if (timeout) parts.push(`timeout:${timeout[1].toLowerCase().replace(/\s+/g, "-")}`);

  const channel = text.match(CHANNEL_RE);
  if (channel) parts.push(`channel:${channel[1]}`);

  const ex = text.match(EXCEPTION_RE);
  if (ex) parts.push(`ex:${ex[1]}`);

  if (parts.length === 0) {
    // Fall back to normalized message with payloads already stripped by normalize.
    return normalizeErrorSignature(text);
  }

  // Include a short normalized remainder so similar messages with same NRC still group,
  // but strip volatile payload bytes / counters / timestamps.
  const remainder = normalizeErrorSignature(
    text
      .replace(NRC_RE, " ")
      .replace(SERVICE_RE, " ")
      .replace(TIMEOUT_RE, " ")
      .replace(CHANNEL_RE, " ")
      .replace(EXCEPTION_RE, " "),
  );
  if (remainder) parts.push(remainder);
  return parts.join("|");
}

/**
 * Build a stable signature from request/response frame lines.
 * @param {unknown} frames
 */
export function signatureFromFrames(frames) {
  const list = Array.isArray(frames) ? frames.map((f) => String(f ?? "")) : [String(frames || "")];
  const joined = list.join("\n");
  const parts = [];

  const nrc = joined.match(NRC_RE);
  if (nrc) parts.push(`nrc:7F${nrc[1].toUpperCase()}${nrc[2].toUpperCase()}`);

  // Prefer first non-echo request service byte when present (common UDS: 1x / 2x / 3x).
  for (const line of list) {
    const bytes = line.match(/\b[0-9a-fA-F]{2}(?:[\s:,-][0-9a-fA-F]{2})+\b/);
    if (!bytes) continue;
    const first = bytes[0].split(/[\s:,-]+/)[0]?.toUpperCase();
    if (first && first !== "7F") {
      parts.push(`sid:${first}`);
      break;
    }
  }

  const timeout = joined.match(TIMEOUT_RE);
  if (timeout) parts.push(`timeout:${timeout[1].toLowerCase().replace(/\s+/g, "-")}`);

  const channel = joined.match(CHANNEL_RE);
  if (channel) parts.push(`channel:${channel[1]}`);

  if (parts.length === 0) return normalizeErrorSignature(joined);
  return parts.join("|");
}

export function computeFingerprint(category, errorSignature) {
  const cat = String(category || "other");
  const norm = normalizeErrorSignature(errorSignature);
  const hash = createHash("sha256").update(`${cat}\0${norm}`, "utf8").digest("hex");
  return hash.slice(0, 16);
}

/**
 * Pre-1.3.1 normalize: standalone 1–8 hex tokens included letter-only words (bad/dead/cafe).
 * Used only for dedupe migration so an already-open issue is found and commented.
 */
export function normalizeErrorSignatureLegacy(signature) {
  /** @type {string[]} */
  const preserved = [];
  const park = (m) => {
    preserved.push(m.toLowerCase());
    return `__p${preserved.length - 1}__`;
  };
  const text = String(signature || "")
    .toLowerCase()
    .replace(
      /\b(nrc:7f[0-9a-f]{4}|sid:[0-9a-f]{2}|channel:[a-z0-9_\-]+|ex:[a-z0-9_.]+|timeout:[a-z0-9\-]+)\b/g,
      park,
    )
    .replace(/\b0x[0-9a-f]+\b/g, "<hex>")
    .replace(/\b[0-9a-f]{2}(?:[\s:,-][0-9a-f]{2}){2,}\b/g, "<bytes>")
    .replace(/"[^"]{1,200}"/g, "<q>")
    .replace(/'[^']{1,200}'/g, "<q>")
    .replace(/\bhttps?:\/\/\S+/gi, "<url>")
    .replace(/\bfile:\/\/\S+/gi, "<url>")
    .replace(/\b[a-z]:\\[^\s]+/gi, "<path>")
    .replace(/\\\\[^\s]+/g, "<path>")
    .replace(/\/(?:home|users|var|tmp|opt|etc)\/[^\s]+/gi, "<path>")
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b\d{4}-\d{2}-\d{2}[t\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?\b/gi, "<ts>")
    .replace(/\b\d{10,13}\b/g, "<ts>")
    .replace(/\b\d+:\d{1,5}\b/g, "<loc>")
    .replace(/\bcom\d+\b/gi, "comN")
    .replace(/\b(?:frame|seq|counter|cnt|idx|index|n)\s*[:=#]?\s*\d+\b/gi, "<counter>")
    .replace(/\b[0-9a-f]{1,8}\b/g, "<hex>")
    .replace(/\b\d+\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
  return text.replace(/__p(\d+)__/g, (_, i) => preserved[Number(i)] || "");
}

export function computeFingerprintLegacy(category, errorSignature) {
  const cat = String(category || "other");
  const norm = normalizeErrorSignatureLegacy(errorSignature);
  const hash = createHash("sha256").update(`${cat}\0${norm}`, "utf8").digest("hex");
  return hash.slice(0, 16);
}

/**
 * Look up an open dedupe record by current fingerprint, legacy fingerprint, or prefix.
 * When a legacy/prefix open hit is found, also alias it under the new fingerprint (no extra issue).
 * @param {{ get: Function, set: Function, toJSON: Function }} dedupe
 * @param {string} fingerprint
 * @param {{ category?: string, signature?: string }} [opts]
 */
export function lookupDedupeEntry(dedupe, fingerprint, opts = {}) {
  const fp = String(fingerprint || "");
  let entry = dedupe.get(fp);
  if (entry) return { fingerprint: fp, entry, alias: false };

  const category = opts.category;
  const signature = opts.signature;
  if (category != null && signature != null) {
    const legacyFp = computeFingerprintLegacy(category, signature);
    if (legacyFp && legacyFp !== fp) {
      entry = dedupe.get(legacyFp);
      if (entry && entry.state === "open") {
        dedupe.set(fp, { ...entry });
        return { fingerprint: legacyFp, entry, alias: true };
      }
    }
  }

  const all = typeof dedupe.toJSON === "function" ? dedupe.toJSON() : {};
  for (const [key, e] of Object.entries(all || {})) {
    if (!e || e.state !== "open") continue;
    if (!key || key === fp) continue;
    if (fp.startsWith(key) || key.startsWith(fp)) {
      dedupe.set(fp, { ...e });
      return { fingerprint: key, entry: e, alias: true };
    }
  }
  return { fingerprint: fp, entry: null, alias: false };
}

export function fingerprintMarker(fingerprint, partLabel) {
  if (partLabel) return `<!-- msv-fp:${fingerprint} part ${partLabel} -->`;
  return `<!-- msv-fp:${fingerprint} -->`;
}

export function issueFooter(version, initiatedBy) {
  const mode = initiatedBy === "assistant" ? "auto" : "manual";
  return `Filed by MSV Bench Assistant v${version} (${mode})`;
}

export function validateTokenFormat(token) {
  const t = String(token || "").trim();
  if (!t) return { ok: false, error: "Token is empty." };
  if (TOKEN_PREFIX_RE.test(t) || t.length >= 20) return { ok: true, token: t };
  return { ok: false, error: "Token format looks invalid (expected ghp_/github_pat_/gho_ or length ≥ 20)." };
}

/**
 * @param {unknown} value
 * @returns {{ ok: true, limit: number | null } | { ok: false, error: string }}
 */
export function validateNewIssueLimit(value) {
  if (value === null || value === undefined) return { ok: true, limit: null };
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if (lowered === "unlimited" || lowered === "null" || lowered === "") return { ok: true, limit: null };
    const n = Number(lowered);
    if (NEW_ISSUE_LIMIT_CHOICES.includes(n)) return { ok: true, limit: n };
    return { ok: false, error: "newIssueLimit must be 10|25|50|100|250|Unlimited." };
  }
  if (typeof value === "number" && NEW_ISSUE_LIMIT_CHOICES.includes(value)) {
    return { ok: true, limit: value };
  }
  return { ok: false, error: "newIssueLimit must be 10|25|50|100|250|Unlimited." };
}

export function isAllowedIssueUrl(url) {
  if (typeof url !== "string") return false;
  if (url.startsWith("https://github.com/mastdest-max/msv80-windows-flasher/issues/new?")) return true;
  return ISSUE_URL_RE.test(url);
}

export function githubUserAgent(version) {
  return `MSV-Bench/${version || "0"}`;
}

/** Keep the last N frame / log lines for issue excerpts. */
export function trimFrameExcerpt(frames, max = MAX_EXCERPT_FRAMES) {
  const list = Array.isArray(frames) ? frames.map((f) => String(f ?? "")) : [];
  if (list.length <= max) return list;
  return list.slice(-max);
}

/**
 * Format frame lines as a fenced text block (already expected redacted by caller when needed).
 * @param {string[]} frames
 */
export function formatExcerptBlock(frames) {
  const trimmed = trimFrameExcerpt(frames);
  if (trimmed.length === 0) return "";
  return ["```text", ...trimmed, "```"].join("\n");
}

/**
 * Split text for GitHub bodies on line boundaries. Never exceeds maxChars.
 * Labels each part "(part i/n)" and balances fenced code blocks across parts.
 * @param {string} text
 * @param {{ maxChars?: number }} [opts]
 * @returns {string[]}
 */
export function splitForGitHub(text, opts = {}) {
  const maxChars = typeof opts.maxChars === "number" && opts.maxChars > 32 ? opts.maxChars : DEFAULT_SPLIT_MAX_CHARS;
  const raw = String(text || "");
  if (!raw) return [""];

  // Reserve room for part label + fence reopen overhead.
  const reserve = 80;
  const budget = Math.max(64, maxChars - reserve);

  /** @type {string[]} */
  const chunks = [];
  const lines = raw.split("\n");
  let current = "";
  let fenceOpen = false;
  /** @type {string} language suffix after opening fence, e.g. "text" */
  let fenceLang = "";

  function closeFenceSuffix() {
    return fenceOpen ? `${current.endsWith("\n") || !current ? "" : "\n"}\`\`\`` : "";
  }

  function openFencePrefix() {
    return fenceOpen ? `\`\`\`${fenceLang}\n` : "";
  }

  function flush(forceCloseFence) {
    let body = current;
    if (forceCloseFence && fenceOpen) {
      if (body && !body.endsWith("\n")) body += "\n";
      body += "```";
    }
    chunks.push(body);
    current = forceCloseFence && fenceOpen ? openFencePrefix() : "";
  }

  for (const line of lines) {
    const trimmed = line.trimStart();
    const fenceMatch = trimmed.match(/^(`{3,})(.*)$/);
    const isFence = Boolean(fenceMatch);
    const candidate = current ? `${current}\n${line}` : line;

    if (line.length > budget) {
      if (current) {
        flush(true);
        current = openFencePrefix();
      }
      let offset = 0;
      while (offset < line.length) {
        const room = budget - current.length;
        const piece = line.slice(offset, offset + Math.max(1, room));
        offset += piece.length;
        current += piece;
        if (offset < line.length) {
          flush(true);
          current = openFencePrefix();
        }
      }
      if (isFence) {
        if (!fenceOpen) {
          fenceOpen = true;
          fenceLang = (fenceMatch?.[2] || "").trim().split(/\s+/)[0] || "";
        } else {
          fenceOpen = false;
          fenceLang = "";
        }
      }
      continue;
    }

    if (candidate.length > budget && current) {
      flush(true);
      current = openFencePrefix() + line;
    } else {
      current = candidate;
    }

    if (isFence) {
      if (!fenceOpen) {
        fenceOpen = true;
        fenceLang = (fenceMatch?.[2] || "").trim().split(/\s+/)[0] || "";
      } else {
        fenceOpen = false;
        fenceLang = "";
      }
    }
  }

  if (current || chunks.length === 0) {
    // Final part: leave fences as-is (already balanced in source if well-formed).
    chunks.push(current);
  }

  void closeFenceSuffix;

  const n = chunks.length;
  return chunks.map((chunk, i) => {
    const label = `(part ${i + 1}/${n})`;
    if (chunk.length + label.length + 1 <= maxChars) return `${label}\n${chunk}`;
    // Label alone should always fit; trim chunk if somehow over (huge single line edge).
    return `${label}\n${chunk.slice(0, Math.max(0, maxChars - label.length - 1))}`;
  });
}

/**
 * gzip + base64 encode capture text. Input should already be redacted.
 * @param {string} text
 */
export function encodeCaptureGzipBase64(text) {
  const gz = gzipSync(Buffer.from(String(text || ""), "utf8"));
  return gz.toString("base64");
}

/**
 * Round-trip helper for tests.
 * @param {string} b64
 */
export function decodeCaptureGzipBase64(b64) {
  return gunzipSync(Buffer.from(String(b64 || ""), "base64")).toString("utf8");
}

/**
 * Build comment bodies for a full capture (redact → gzip+b64 → split).
 * Caps at MAX_CAPTURE_COMMENTS_PER_HOUR parts.
 * @param {string} fingerprint
 * @param {string} captureText
 * @param {{ maxChars?: number, maxParts?: number }} [opts]
 */
export function buildCaptureCommentParts(fingerprint, captureText, opts = {}) {
  const redacted = redactForIssue(captureText);
  const b64 = encodeCaptureGzipBase64(redacted);
  const decodeHint = "Decode: `base64 -d | gunzip`";
  const wrapped = [
    "### Full capture (gzip+base64)",
    decodeHint,
    "",
    "```text",
    b64,
    "```",
  ].join("\n");
  const maxParts = opts.maxParts ?? MAX_CAPTURE_COMMENTS_PER_HOUR;
  const parts = splitForGitHub(wrapped, { maxChars: opts.maxChars ?? DEFAULT_SPLIT_MAX_CHARS }).slice(0, maxParts);
  return parts.map((part, i) => {
    const label = `${i + 1}/${parts.length}`;
    const hint = i === 0 ? "" : `${decodeHint}\n\n`;
    return `${fingerprintMarker(fingerprint, label)}\n${hint}${part}`;
  });
}

/**
 * Rolling 24h new-issue cap. Comment batching is handled separately.
 * State is plain JSON so callers persist it.
 */
export class RateLimiter {
  /**
   * @param {{ filedAt?: number[], cooldownUntil?: Record<string, number>, newIssueLimit?: number | null }} [state]
   * @param {{ now?: () => number, newIssueLimit?: number | null }} [opts]
   */
  constructor(state = {}, opts = {}) {
    this.filedAt = Array.isArray(state.filedAt) ? state.filedAt.slice() : [];
    // Legacy field kept for persistence compatibility; unused for gating.
    this.cooldownUntil =
      state.cooldownUntil && typeof state.cooldownUntil === "object" ? { ...state.cooldownUntil } : {};
    this.now = typeof opts.now === "function" ? opts.now : () => Date.now();
    const fromOpts = opts.newIssueLimit !== undefined ? opts.newIssueLimit : state.newIssueLimit;
    const validated = validateNewIssueLimit(fromOpts === undefined ? DEFAULT_NEW_ISSUE_LIMIT : fromOpts);
    this.newIssueLimit = validated.ok ? validated.limit : DEFAULT_NEW_ISSUE_LIMIT;
  }

  toJSON() {
    return {
      filedAt: this.filedAt.slice(),
      cooldownUntil: { ...this.cooldownUntil },
      newIssueLimit: this.newIssueLimit,
    };
  }

  setNewIssueLimit(limit) {
    const validated = validateNewIssueLimit(limit);
    if (!validated.ok) return validated;
    this.newIssueLimit = validated.limit;
    return { ok: true, limit: this.newIssueLimit };
  }

  prune(now = this.now()) {
    this.filedAt = this.filedAt.filter((t) => now - t < RATE_WINDOW_MS);
    for (const [fp, until] of Object.entries(this.cooldownUntil)) {
      if (until <= now) delete this.cooldownUntil[fp];
    }
  }

  todayCount(now = this.now()) {
    this.prune(now);
    return this.filedAt.length;
  }

  /**
   * @param {string} _fingerprint
   * @param {{ countAsNew?: boolean }} [opts]
   */
  check(_fingerprint, opts = {}) {
    const now = this.now();
    this.prune(now);
    if (opts.countAsNew !== false && this.newIssueLimit != null && this.filedAt.length >= this.newIssueLimit) {
      return {
        ok: false,
        status: "rate-limited",
        error: `Rolling 24h limit of ${this.newIssueLimit} new issues reached.`,
        today: this.filedAt.length,
        limit: this.newIssueLimit,
      };
    }
    return { ok: true, today: this.filedAt.length, limit: this.newIssueLimit };
  }

  /** @deprecated no-op kept for callers; comment batching replaced cooldowns. */
  markCooldown(_fingerprint, _now = this.now()) {
    /* intentionally empty */
  }

  /** Record a newly created issue (counts toward the daily cap). */
  markFiled(fingerprint, now = this.now()) {
    this.filedAt.push(now);
    this.markCooldown(fingerprint, now);
    this.prune(now);
  }
}

/**
 * Pending comment aggregates per fingerprint + flush scheduling.
 * @param {{
 *   pending?: Record<string, Record<string, unknown>>,
 *   lastCommentAt?: Record<string, number>,
 *   commentAt?: Record<string, number[]>,
 *   backoffUntil?: Record<string, number>,
 *   backoffStep?: Record<string, number>,
 * }} [state]
 * @param {{ now?: () => number, setTimeoutImpl?: typeof setTimeout, clearTimeoutImpl?: typeof clearTimeout }} [opts]
 */
export function createCommentBatcher(state = {}, opts = {}) {
  const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();
  const setTimeoutImpl = opts.setTimeoutImpl || setTimeout;
  const clearTimeoutImpl = opts.clearTimeoutImpl || clearTimeout;

  const pruned = pruneBatcherState(state, nowFn());

  /** @type {Record<string, {
   *   count: number, firstSeen: number, lastSeen: number,
   *   title?: string, summary?: string, severity?: string, category?: string,
   *   excerpt?: string[], body?: string, initiatedBy?: string, confirmed?: boolean
   * }>} */
  let pending =
    pruned.pending && typeof pruned.pending === "object"
      ? /** @type {typeof pending} */ ({ ...pruned.pending })
      : {};
  /** @type {Record<string, number>} */
  let lastCommentAt = { ...pruned.lastCommentAt };
  /** @type {Record<string, number[]>} */
  let commentAt = Object.fromEntries(
    Object.entries(pruned.commentAt).map(([k, v]) => [k, Array.isArray(v) ? v.slice() : []]),
  );
  /** @type {Record<string, number>} */
  let backoffUntil = { ...pruned.backoffUntil };
  /** @type {Record<string, number>} */
  let backoffStep = { ...pruned.backoffStep };

  /** @type {Map<string, ReturnType<typeof setTimeout>>} */
  const timers = new Map();
  /** @type {(fingerprint: string) => void | Promise<void>} */
  let onFlush = () => {};

  function toJSON() {
    return pruneBatcherState(
      {
        pending: { ...pending },
        lastCommentAt: { ...lastCommentAt },
        commentAt: { ...commentAt },
        backoffUntil: { ...backoffUntil },
        backoffStep: { ...backoffStep },
      },
      nowFn(),
    );
  }

  function setFlushHandler(handler) {
    onFlush = typeof handler === "function" ? handler : () => {};
  }

  function clearTimer(fingerprint) {
    const t = timers.get(fingerprint);
    if (t) {
      clearTimeoutImpl(t);
      timers.delete(fingerprint);
    }
  }

  function clearAllTimers() {
    for (const fp of [...timers.keys()]) clearTimer(fp);
  }

  function schedule(fingerprint, delayMs) {
    clearTimer(fingerprint);
    const delay = Math.max(0, delayMs);
    const timer = setTimeoutImpl(() => {
      timers.delete(fingerprint);
      void Promise.resolve(onFlush(fingerprint)).catch(() => {});
    }, delay);
    if (typeof timer === "object" && timer && typeof timer.unref === "function") timer.unref();
    timers.set(fingerprint, timer);
  }

  function commentsInLastHour(fingerprint, now = nowFn()) {
    const list = (commentAt[fingerprint] || []).filter((t) => now - t < COMMENT_HOUR_MS);
    commentAt[fingerprint] = list;
    return list.length;
  }

  function canPostComment(fingerprint, now = nowFn()) {
    return commentsInLastHour(fingerprint, now) < MAX_CAPTURE_COMMENTS_PER_HOUR;
  }

  function clearBackoff(fingerprint) {
    delete backoffUntil[fingerprint];
    delete backoffStep[fingerprint];
  }

  /**
   * Exponential backoff per fingerprint: 30s, 1m, 2m … cap 30m.
   * @param {string} fingerprint
   */
  function noteFlushFailure(fingerprint, now = nowFn()) {
    const step = backoffStep[fingerprint] || 0;
    const delay = Math.min(COMMENT_BACKOFF_CAP_MS, COMMENT_BACKOFF_START_MS * 2 ** step);
    backoffStep[fingerprint] = step + 1;
    backoffUntil[fingerprint] = Math.max(backoffUntil[fingerprint] || 0, now + delay);
    return backoffUntil[fingerprint];
  }

  function markCommented(fingerprint, now = nowFn()) {
    const list = (commentAt[fingerprint] || []).filter((t) => now - t < COMMENT_HOUR_MS);
    list.push(now);
    commentAt[fingerprint] = list;
    lastCommentAt[fingerprint] = now;
    clearBackoff(fingerprint);
  }

  /**
   * Pure delay until next eligible flush for this fingerprint.
   * @param {string} fingerprint
   */
  function nextFlushDelay(fingerprint, now = nowFn()) {
    const last = lastCommentAt[fingerprint] || 0;
    const neverCommented = !last;
    const noBackoff = !backoffUntil[fingerprint] || backoffUntil[fingerprint] <= now;
    return computeNextFlushDelay({
      lastCommentAt: last,
      commentAt: commentAt[fingerprint] || [],
      backoffUntil: backoffUntil[fingerprint] || 0,
      now,
      isFirstFlush: neverCommented && noBackoff,
    });
  }

  /**
   * Record an occurrence against an existing issue. Returns whether to post now or wait.
   * @param {string} fingerprint
   * @param {Record<string, unknown>} occurrence
   */
  function recordOccurrence(fingerprint, occurrence, now = nowFn()) {
    const count = typeof occurrence.count === "number" ? occurrence.count : 1;
    const existing = pending[fingerprint];
    const excerpt = Array.isArray(occurrence.excerpt)
      ? trimFrameExcerpt(occurrence.excerpt)
      : existing?.excerpt || [];
    if (existing) {
      existing.count += count;
      existing.lastSeen = typeof occurrence.lastSeen === "number" ? occurrence.lastSeen : now;
      if (typeof occurrence.firstSeen === "number") {
        existing.firstSeen = Math.min(existing.firstSeen, occurrence.firstSeen);
      }
      existing.excerpt = excerpt;
      if (occurrence.title) existing.title = String(occurrence.title);
      if (occurrence.summary) existing.summary = String(occurrence.summary);
      if (occurrence.severity) existing.severity = String(occurrence.severity);
      if (occurrence.category) existing.category = String(occurrence.category);
      if (occurrence.body) existing.body = String(occurrence.body);
      if (occurrence.initiatedBy) existing.initiatedBy = String(occurrence.initiatedBy);
      if (occurrence.confirmed === true) existing.confirmed = true;
    } else {
      pending[fingerprint] = {
        count,
        firstSeen: typeof occurrence.firstSeen === "number" ? occurrence.firstSeen : now,
        lastSeen: typeof occurrence.lastSeen === "number" ? occurrence.lastSeen : now,
        title: occurrence.title ? String(occurrence.title) : undefined,
        summary: occurrence.summary ? String(occurrence.summary) : undefined,
        severity: occurrence.severity ? String(occurrence.severity) : undefined,
        category: occurrence.category ? String(occurrence.category) : undefined,
        excerpt,
        body: occurrence.body ? String(occurrence.body) : undefined,
        initiatedBy: occurrence.initiatedBy ? String(occurrence.initiatedBy) : undefined,
        confirmed: occurrence.confirmed === true,
      };
    }

    const delay = nextFlushDelay(fingerprint, now);
    const last = lastCommentAt[fingerprint] || 0;
    const flushNow =
      delay === 0 && (!last || now - last >= COMMENT_BATCH_MS) && (!backoffUntil[fingerprint] || backoffUntil[fingerprint] <= now);

    if (!timers.has(fingerprint)) schedule(fingerprint, delay);
    if (flushNow) {
      return { action: "flush-now", aggregate: pending[fingerprint], flushAt: now + delay };
    }
    return {
      action: "batched",
      aggregate: pending[fingerprint],
      flushAt: now + delay,
    };
  }

  /**
   * Re-queue after a failed flush (no open issue / cap / gate / error) with backoff.
   * @param {string} fingerprint
   * @param {Record<string, unknown>} aggregate
   */
  function requeueAfterFailure(fingerprint, aggregate, now = nowFn()) {
    noteFlushFailure(fingerprint, now);
    return recordOccurrence(fingerprint, aggregate, now);
  }

  function takePending(fingerprint) {
    const agg = pending[fingerprint] || null;
    if (agg) delete pending[fingerprint];
    clearTimer(fingerprint);
    return agg;
  }

  function peekPending(fingerprint) {
    return pending[fingerprint] || null;
  }

  function pendingFingerprints() {
    return Object.keys(pending);
  }

  function buildCommentBody(fingerprint, aggregate) {
    const marker = fingerprintMarker(fingerprint);
    const count = aggregate?.count || 1;
    const first = aggregate?.firstSeen ? new Date(aggregate.firstSeen).toISOString() : "?";
    const last = aggregate?.lastSeen ? new Date(aggregate.lastSeen).toISOString() : "?";
    const excerpt = formatExcerptBlock(aggregate?.excerpt || []);
    const summary = redactForIssue(String(aggregate?.summary || aggregate?.title || "Recurrence"));
    return [
      "### Recurrence update",
      summary,
      "",
      `- Occurrences since last comment: **${count}**`,
      `- First seen: ${first}`,
      `- Last seen: ${last}`,
      aggregate?.severity ? `- Severity: ${aggregate.severity}` : "",
      aggregate?.category ? `- Category: ${aggregate.category}` : "",
      "",
      excerpt ? "#### Hex / log excerpt" : "",
      excerpt,
      "",
      marker,
    ]
      .filter((line) => line !== "")
      .join("\n");
  }

  return {
    toJSON,
    setFlushHandler,
    clearAllTimers,
    recordOccurrence,
    requeueAfterFailure,
    takePending,
    peekPending,
    pendingFingerprints,
    buildCommentBody,
    canPostComment,
    markCommented,
    commentsInLastHour,
    schedule,
    nextFlushDelay,
    noteFlushFailure,
    clearBackoff,
  };
}

/**
 * Safety ceiling + secondary rate-limit pause + serialized mutating gap.
 * @param {{ now?: () => number }} [opts]
 */
export function createApiGate(opts = {}) {
  const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();
  /** @type {number[]} */
  let callAt = [];
  let pauseUntil = 0;
  let pauseReason = /** @type {null | "paused-safety" | "rate-limited"} */ (null);
  let lastMutatingAt = 0;
  /** @type {Promise<unknown>} */
  let chain = Promise.resolve();

  function prune(now = nowFn()) {
    callAt = callAt.filter((t) => now - t < SAFETY_WINDOW_MS);
  }

  function status(now = nowFn()) {
    if (pauseUntil > now) {
      return { paused: true, status: pauseReason || "rate-limited", resumeAt: pauseUntil };
    }
    if (pauseUntil && pauseUntil <= now) {
      pauseUntil = 0;
      pauseReason = null;
    }
    return { paused: false, status: null, resumeAt: 0 };
  }

  function noteCall(now = nowFn()) {
    prune(now);
    callAt.push(now);
    if (callAt.length > SAFETY_MAX_CALLS) {
      pauseUntil = now + SAFETY_PAUSE_MS;
      pauseReason = "paused-safety";
      return { ok: false, status: "paused-safety", resumeAt: pauseUntil };
    }
    return { ok: true };
  }

  function pauseForRetry(ms, reason = "rate-limited", now = nowFn()) {
    const wait = Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(0, ms));
    pauseUntil = Math.max(pauseUntil, now + wait);
    pauseReason = reason;
    return pauseUntil;
  }

  /**
   * Parse GitHub 403/429 headers / body for secondary rate limits.
   * Only pauses for real rate limits — not auth/permission 403s.
   * @param {{ status: number, headers: { get: (n: string) => string | null }, text?: () => Promise<string> }} response
   */
  async function applyRateLimitFromResponse(response) {
    const now = nowFn();
    let waitMs = SAFETY_PAUSE_MS;
    const retryAfter = Number(response.headers.get("retry-after") || "");
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      waitMs = retryAfter * 1000;
    } else {
      const reset = Number(response.headers.get("x-ratelimit-reset") || "");
      if (Number.isFinite(reset) && reset > 0) {
        waitMs = Math.max(0, reset * 1000 - now);
      }
    }
    let body = "";
    try {
      if (typeof response.text === "function") body = await response.text();
    } catch {
      /* ignore */
    }
    const secondary = /secondary rate limit/i.test(body);
    if (!isGithubRateLimitResponse(response, body) && !secondary) {
      return { paused: false, resumeAt: 0, secondary: false, authError: response.status === 403 };
    }
    pauseForRetry(Math.min(MAX_RATE_LIMIT_WAIT_MS, waitMs || SAFETY_PAUSE_MS), "rate-limited", now);
    return { paused: true, resumeAt: pauseUntil, secondary };
  }

  /**
   * Serialize work through one promise chain. Mutating requests wait MUTATING_MIN_GAP_MS.
   * @template T
   * @param {() => Promise<T>} fn
   * @param {{ mutating?: boolean }} [reqOpts]
   * @returns {Promise<T | { ok: false, status: string, error: string, resumeAt?: number }>}
   */
  function enqueue(fn, reqOpts = {}) {
    const run = async () => {
      const now = nowFn();
      const st = status(now);
      if (st.paused) {
        return {
          __githubGate: true,
          ok: false,
          status: st.status || "rate-limited",
          error:
            st.status === "paused-safety"
              ? "GitHub filing paused (safety ceiling: >30 API calls/min)."
              : `GitHub rate-limited; paused until ${new Date(st.resumeAt).toISOString()}.`,
          resumeAt: st.resumeAt,
        };
      }
      if (reqOpts.mutating) {
        const gap = MUTATING_MIN_GAP_MS - (now - lastMutatingAt);
        if (gap > 0) {
          await new Promise((r) => setTimeout(r, gap));
        }
      }
      const noted = noteCall(nowFn());
      if (!noted.ok) {
        return {
          __githubGate: true,
          ok: false,
          status: "paused-safety",
          error: "GitHub filing paused (safety ceiling: >30 API calls/min).",
          resumeAt: noted.resumeAt,
        };
      }
      const result = await fn();
      if (reqOpts.mutating) lastMutatingAt = nowFn();
      return result;
    };

    const next = chain.then(run, run);
    // Keep chain alive even if a job rejects.
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    status,
    noteCall,
    pauseForRetry,
    applyRateLimitFromResponse,
    enqueue,
    /** @internal test helper */
    _callAt: () => callAt.slice(),
  };
}

/**
 * Local fingerprint → issue map (dedupe store).
 * @param {Record<string, { number: number, url: string, state: string, lastSeen: number, confirmed?: boolean }>} [map]
 */
export function createDedupeStore(map = {}) {
  /** @type {Record<string, { number: number, url: string, state: string, lastSeen: number, confirmed?: boolean }>} */
  let store = pruneDedupeState(map);

  return {
    get(fingerprint) {
      return store[fingerprint] || null;
    },
    set(fingerprint, entry) {
      store[fingerprint] = {
        number: entry.number,
        url: entry.url,
        state: entry.state || "open",
        lastSeen: entry.lastSeen ?? Date.now(),
        confirmed: entry.confirmed === true || store[fingerprint]?.confirmed === true,
      };
      store = pruneDedupeState(store);
    },
    hasConfirmed(fingerprint) {
      const e = store[fingerprint];
      return Boolean(e && e.confirmed === true);
    },
    prune(now = Date.now()) {
      store = pruneDedupeState(store, now);
      return Object.keys(store).length;
    },
    toJSON() {
      return pruneDedupeState(store);
    },
  };
}

/**
 * Pending offline / retry queue.
 * Items store validated issue fields plus metadata (createdAt/attempts/…).
 * fileIssue / replay must call stripQueueMetadata before validateIssueInput.
 * @param {Array<Record<string, unknown>>} [items]
 */
export function createPendingQueue(items = []) {
  let queue = prunePendingState(Array.isArray(items) ? items : []);

  return {
    list() {
      return queue.slice();
    },
    size() {
      return queue.length;
    },
    toJSON() {
      return prunePendingState(queue);
    },
    prune(now = Date.now()) {
      queue = prunePendingState(queue, now);
      return queue.length;
    },
    /**
     * @param {Record<string, unknown>} item validated issue fields (+ optional confirmed)
     */
    enqueue(item, now = Date.now()) {
      this.prune(now);
      const fp =
        typeof item.fingerprint === "string"
          ? item.fingerprint
          : item.input && typeof item.input === "object" && typeof /** @type {any} */ (item.input).fingerprint === "string"
            ? /** @type {any} */ (item.input).fingerprint
            : "";
      const issueFields = stripQueueMetadata(item);
      const entry = {
        ...issueFields,
        fingerprint: fp || issueFields.fingerprint,
        initiatedBy: issueFields.initiatedBy || item.initiatedBy,
        confirmed: item.confirmed === true || issueFields.userConfirmed === true,
        createdAt: typeof item.createdAt === "number" ? item.createdAt : now,
        attempts: typeof item.attempts === "number" ? item.attempts : 0,
        nextAttemptAt: typeof item.nextAttemptAt === "number" ? item.nextAttemptAt : now,
        lastError: typeof item.lastError === "string" ? item.lastError : undefined,
      };
      if (typeof entry.fullCapture === "string" && entry.fullCapture.length > MAX_PENDING_CAPTURE_CHARS) {
        entry.fullCapture = entry.fullCapture.slice(0, MAX_PENDING_CAPTURE_CHARS);
      }
      if (Array.isArray(entry.frames) && entry.frames.length > MAX_EXCERPT_FRAMES) {
        entry.frames = entry.frames.slice(-MAX_EXCERPT_FRAMES);
      }
      const idx = queue.findIndex((q) => q.fingerprint === entry.fingerprint);
      if (idx >= 0) queue[idx] = entry;
      else {
        if (queue.length >= MAX_PENDING) queue.shift();
        queue.push(entry);
      }
      return entry;
    },
    remove(fingerprint) {
      queue = queue.filter((q) => q.fingerprint !== fingerprint);
    },
    /** Next backoff delay after `attempts` failures (ms). */
    backoffMs(attempts) {
      const n = Math.max(0, attempts | 0);
      return Math.min(60 * 60 * 1000, 30_000 * 2 ** Math.min(n, 6));
    },
    markFailed(fingerprint, now = Date.now()) {
      const item = queue.find((q) => q.fingerprint === fingerprint);
      if (!item) return null;
      item.attempts = (item.attempts || 0) + 1;
      item.nextAttemptAt = now + this.backoffMs(item.attempts);
      item.lastError = "retry";
      return item;
    },
    due(now = Date.now()) {
      this.prune(now);
      return queue.filter((q) => (q.nextAttemptAt || 0) <= now);
    },
  };
}

/**
 * @param {{
 *   token: string,
 *   version: string,
 *   fetchImpl?: typeof fetch,
 *   now?: () => number,
 *   apiGate?: ReturnType<typeof createApiGate>,
 * }} opts
 */
export function createGitHubClient(opts) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const now = opts.now || (() => Date.now());
  const version = opts.version || "0";
  const token = opts.token;
  const apiGate = opts.apiGate || createApiGate({ now });

  function headers(extra = {}) {
    return {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": githubUserAgent(version),
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      ...extra,
    };
  }

  async function rawRequest(path, init = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`${GITHUB_API_BASE}${path}`, {
        ...init,
        headers: headers(init.headers || {}),
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * All GitHub calls go through the gate (safety ceiling + serialization).
   * @param {string} path
   * @param {RequestInit & { mutating?: boolean }} [init]
   */
  async function request(path, init = {}) {
    const mutating = Boolean(init.mutating) || (init.method && init.method !== "GET");
    const gated = await apiGate.enqueue(async () => rawRequest(path, init), { mutating });
    if (gated && typeof gated === "object" && gated.__githubGate && gated.ok === false) {
      const err = new Error(gated.error || gated.status);
      err.code = gated.status;
      err.resumeAt = gated.resumeAt;
      throw err;
    }
    return gated;
  }

  async function verifyRepoAccess() {
    try {
      const response = await request(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}`);
      if (response.status === 401 || response.status === 403) {
        if (response.status === 403) {
          const applied = await apiGate.applyRateLimitFromResponse(response);
          if (applied.paused) {
            return {
              ok: false,
              repoAccess: false,
              httpStatus: 403,
              error: "GitHub rate-limited while verifying token.",
              status: "rate-limited",
            };
          }
        }
        return {
          ok: false,
          repoAccess: false,
          httpStatus: response.status,
          error:
            "GitHub rejected the token (401/403). Check that it has Issues read/write on mastdest-max/msv80-windows-flasher only.",
        };
      }
      if (response.status === 404) {
        return {
          ok: false,
          repoAccess: false,
          httpStatus: 404,
          error: "Token cannot see the repository (404). Confirm repository access on the fine-grained token.",
        };
      }
      if (!response.ok) {
        return { ok: false, repoAccess: false, httpStatus: response.status, error: `GitHub HTTP ${response.status}` };
      }
      return { ok: true, repoAccess: true, httpStatus: response.status };
    } catch (err) {
      if (err && (err.code === "paused-safety" || err.code === "rate-limited")) {
        return { ok: false, repoAccess: false, error: err.message, status: err.code };
      }
      return {
        ok: false,
        repoAccess: false,
        networkError: true,
        error: err instanceof Error ? err.message : "Network error verifying token.",
      };
    }
  }

  /**
   * Search GitHub for an open issue with the fingerprint marker.
   * @param {string} fingerprint
   * @param {ReturnType<typeof createDedupeStore>} dedupe
   */
  async function findExistingIssue(fingerprint, dedupe) {
    const local = dedupe.get(fingerprint);
    if (local && local.state === "open") {
      return { source: "local", number: local.number, url: local.url, state: "open" };
    }

    // Search by body marker only (no label qualifier — labels may be dropped).
    const q = encodeURIComponent(
      `repo:${GITHUB_OWNER}/${GITHUB_REPO} is:issue "msv-fp:${fingerprint}" in:body`,
    );
    const response = await request(`/search/issues?q=${q}&per_page=5`);
    if (response.status === 401 || response.status === 403) {
      if (response.status === 403) {
        const applied = await apiGate.applyRateLimitFromResponse(response);
        if (applied.paused) {
          const err = new Error("GitHub rate limit.");
          err.code = "rate-limit";
          err.resumeAt = applied.resumeAt;
          throw err;
        }
      }
      const err = new Error(
        "GitHub rejected the token (401/403). Check that it has Issues read/write on this repo only.",
      );
      err.code = "auth";
      err.status = response.status;
      throw err;
    }
    if (response.status === 404) {
      const err = new Error("Token cannot see the repository (404).");
      err.code = "not-found";
      err.status = 404;
      throw err;
    }
    if (response.status === 429) {
      await apiGate.applyRateLimitFromResponse(response);
      const err = new Error("GitHub rate limit (429).");
      err.code = "rate-limit";
      err.retryAfter = Math.ceil((apiGate.status().resumeAt - now()) / 1000) || 60;
      throw err;
    }
    if (!response.ok) {
      const err = new Error(`GitHub search HTTP ${response.status}`);
      err.code = "http";
      err.status = response.status;
      throw err;
    }
    const data = await response.json();
    const items = Array.isArray(data.items) ? data.items : [];
    const open = items.find((it) => it && it.state === "open" && typeof it.number === "number");
    if (open) {
      const url = open.html_url || `https://github.com/${GITHUB_REPO_SLUG}/issues/${open.number}`;
      dedupe.set(fingerprint, { number: open.number, url, state: "open", lastSeen: now() });
      return { source: "search", number: open.number, url, state: "open" };
    }
    if (local && local.state === "closed") {
      return { source: "local", number: local.number, url: local.url, state: "closed" };
    }
    const closed = items.find((it) => it && it.state === "closed");
    if (closed) {
      const url = closed.html_url || `https://github.com/${GITHUB_REPO_SLUG}/issues/${closed.number}`;
      dedupe.set(fingerprint, { number: closed.number, url, state: "closed", lastSeen: now() });
      return { source: "search", number: closed.number, url, state: "closed" };
    }
    return null;
  }

  /**
   * @param {number} number
   * @param {string} body
   * @param {{ alreadyRedacted?: boolean }} [postOpts]
   */
  async function postComment(number, body, postOpts = {}) {
    let text;
    if (postOpts.alreadyRedacted) {
      const prepared = prepareCaptureCommentForPost(body);
      if (!prepared.ok) {
        const err = new Error(prepared.error);
        err.code = "redact";
        throw err;
      }
      text = prepared.body;
    } else {
      text = redactForIssue(body);
    }
    const response = await request(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/issues/${number}/comments`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text.slice(0, GITHUB_BODY_HARD_LIMIT - 1) }),
        mutating: true,
      },
    );
    return handleMutationResponse(response, "comment");
  }

  async function createIssue({ title, body, labels }) {
    const response = await request(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/issues`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: redactForIssue(title).slice(0, MAX_TITLE),
        body: redactForIssue(body).slice(0, MAX_BODY),
        labels,
      }),
      mutating: true,
    });

    if (response.status === 422 && labels.includes("auto-filed")) {
      // Label may not exist — retry without auto-filed.
      return createIssue({ title, body, labels: labels.filter((l) => l !== "auto-filed") });
    }
    return handleMutationResponse(response, "create");
  }

  async function handleMutationResponse(response, kind) {
    if (response.status === 401 || response.status === 403) {
      if (response.status === 403) {
        const applied = await apiGate.applyRateLimitFromResponse(response);
        if (applied.paused) {
          const err = new Error("GitHub rate limit.");
          err.code = "rate-limit";
          err.resumeAt = applied.resumeAt;
          throw err;
        }
      }
      const err = new Error(
        "GitHub token/permission error (401/403). Use a fine-grained token with Issues Read & write on mastdest-max/msv80-windows-flasher only.",
      );
      err.code = "auth";
      err.status = response.status;
      throw err;
    }
    if (response.status === 404) {
      const err = new Error("Token cannot see the repository (404).");
      err.code = "not-found";
      err.status = 404;
      throw err;
    }
    if (response.status === 429) {
      await apiGate.applyRateLimitFromResponse(response);
      const err = new Error("GitHub rate limit (429). Queued for retry.");
      err.code = "rate-limit";
      err.retryAfter = Math.ceil((apiGate.status().resumeAt - now()) / 1000) || 60;
      throw err;
    }
    if (!response.ok) {
      let detail = "";
      try {
        detail = (await response.text()).slice(0, 200);
      } catch {
        /* ignore */
      }
      const err = new Error(`GitHub ${kind} HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
      err.code = "http";
      err.status = response.status;
      throw err;
    }
    const data = await response.json();
    if (kind === "create") {
      return {
        number: data.number,
        url: data.html_url || `https://github.com/${GITHUB_REPO_SLUG}/issues/${data.number}`,
      };
    }
    return {
      number: data.issue_url ? Number(String(data.issue_url).split("/").pop()) : undefined,
      url: data.html_url,
    };
  }

  function appendExcerptToBody(body, frames) {
    const block = formatExcerptBlock(trimFrameExcerpt(frames));
    if (!block) return body;
    if (body.includes("```text")) return body;
    return `${body.trimEnd()}\n\n#### Hex / log excerpt\n${block}`;
  }

  /**
   * File or comment on an issue. Never returns the token.
   * @param {ReturnType<typeof validateIssueInput> extends {ok:true, value:infer V} ? V : never} input
   * @param {{
   *   rate: RateLimiter,
   *   dedupe: ReturnType<typeof createDedupeStore>,
   *   pending: ReturnType<typeof createPendingQueue>,
   *   batcher?: ReturnType<typeof createCommentBatcher>,
   * }} stores
   */
  async function fileIssue(input, stores) {
    const stripped = stripQueueMetadata(input);
    const validated = validateIssueInput(stripped);
    if (!validated.ok) {
      return { ok: false, status: "error", error: validated.error };
    }
    const value = validated.value;
    const confirmedFlag =
      value.userConfirmed === true ||
      (input && typeof input === "object" && /** @type {any} */ (input).confirmed === true);

    const gate = apiGate.status();
    if (gate.paused) {
      stores.pending.enqueue({ ...value, confirmed: confirmedFlag }, now());
      return {
        ok: true,
        status: gate.status || "rate-limited",
        error:
          gate.status === "paused-safety"
            ? "GitHub filing paused (safety ceiling)."
            : "GitHub rate-limited; queued.",
        resumeAt: gate.resumeAt,
      };
    }

    const title = redactForIssue(value.title).slice(0, MAX_TITLE);
    const summary = redactForIssue(value.summary).slice(0, MAX_SUMMARY);
    let body = redactForIssue(value.body).slice(0, MAX_BODY);
    body = appendExcerptToBody(body, value.frames);
    body = redactForIssue(body).slice(0, MAX_BODY);
    const marker = fingerprintMarker(value.fingerprint);
    if (!body.includes(marker)) {
      body = `${body.trimEnd()}\n\n${marker}`;
    }
    const footer = issueFooter(version, value.initiatedBy);
    if (!body.includes(footer)) {
      body = `${body.trimEnd()}\n\n${footer}`;
    }
    body = body.slice(0, MAX_BODY);

    const frames = trimFrameExcerpt(value.frames);
    const batcher = stores.batcher;

    try {
      // Prefer an already-open local record under current or legacy fingerprint (1.3.1 migration).
      const resolved = lookupDedupeEntry(stores.dedupe, value.fingerprint, {
        category: value.category,
        signature: value.title || value.summary,
      });
      const existing = await findExistingIssue(resolved.fingerprint, stores.dedupe);
      if (existing && existing.state === "open") {
        if (resolved.alias && resolved.fingerprint !== value.fingerprint) {
          stores.dedupe.set(value.fingerprint, {
            number: existing.number,
            url: existing.url,
            state: "open",
            lastSeen: now(),
          });
        }
        if (!batcher) {
          // Fallback without batcher: single immediate comment (tests).
          const commentBody = [
            "### Recurrence update",
            summary || title,
            "",
            `- Occurrences since last comment: **${value.occurrenceCount}**`,
            `Severity: ${value.severity} · Category: ${value.category}`,
            frames.length ? formatExcerptBlock(frames) : "",
            marker,
          ]
            .filter(Boolean)
            .join("\n");
          const parts = splitForGitHub(commentBody);
          let commented = null;
          for (const part of parts) {
            commented = await postComment(existing.number, part);
          }
          stores.dedupe.set(value.fingerprint, {
            number: existing.number,
            url: existing.url,
            state: "open",
            lastSeen: now(),
          });
          stores.pending.remove(value.fingerprint);
          return {
            ok: true,
            status: "commented",
            number: existing.number,
            url: existing.url || commented?.url,
            occurrenceCount: value.occurrenceCount,
          };
        }

        const decision = batcher.recordOccurrence(value.fingerprint, {
          count: value.occurrenceCount,
          firstSeen: value.firstSeen ?? now(),
          lastSeen: value.lastSeen ?? now(),
          title,
          summary,
          severity: value.severity,
          category: value.category,
          excerpt: frames,
          body,
          initiatedBy: value.initiatedBy,
        });

        if (decision.action === "batched") {
          return {
            ok: true,
            status: "batched",
            number: existing.number,
            url: existing.url,
            occurrenceCount: decision.aggregate?.count,
            flushAt: decision.flushAt,
          };
        }

        // flush-now
        if (!batcher.canPostComment(value.fingerprint)) {
          return {
            ok: true,
            status: "batched",
            number: existing.number,
            url: existing.url,
            error: "Comment cap (5/hour) reached for this fingerprint; will retry later.",
          };
        }

        const agg = batcher.takePending(value.fingerprint);
        const commentBody = batcher.buildCommentBody(value.fingerprint, agg || decision.aggregate);
        const parts = splitForGitHub(commentBody);
        let commented = null;
        let posted = 0;
        for (const part of parts) {
          if (!batcher.canPostComment(value.fingerprint)) break;
          commented = await postComment(existing.number, part);
          batcher.markCommented(value.fingerprint);
          posted += 1;
        }

        // Optional full capture as extra comments.
        const wantCapture =
          value.attachFullCapture ||
          (value.fullCapture &&
            buildCaptureCommentParts(value.fingerprint, value.fullCapture).length <= CAPTURE_AUTO_MAX_PARTS &&
            value.initiatedBy === "assistant" &&
            value.fullCapture.length > 0);
        if (wantCapture && value.fullCapture) {
          const captureParts = buildCaptureCommentParts(value.fingerprint, value.fullCapture);
          for (const part of captureParts) {
            if (!batcher.canPostComment(value.fingerprint)) break;
            await postComment(existing.number, part, { alreadyRedacted: true });
            batcher.markCommented(value.fingerprint);
            posted += 1;
          }
        }

        stores.dedupe.set(value.fingerprint, {
          number: existing.number,
          url: existing.url,
          state: "open",
          lastSeen: now(),
          confirmed: confirmedFlag || stores.dedupe.hasConfirmed?.(value.fingerprint),
        });
        stores.pending.remove(value.fingerprint);
        return {
          ok: true,
          status: "commented",
          number: existing.number,
          url: existing.url || commented?.url,
          occurrenceCount: agg?.count || value.occurrenceCount,
          commentsPosted: posted,
        };
      }

      // commentOnly must never create: no open record → surface for explicit File click.
      if (value.commentOnly === true) {
        return {
          ok: false,
          status: "needs-confirmation",
          error: "No open issue for this fingerprint; review and click File to create one.",
        };
      }

      const rateCheckNew = stores.rate.check(value.fingerprint, { countAsNew: true });
      if (!rateCheckNew.ok) {
        return {
          ok: false,
          status: rateCheckNew.status,
          error: rateCheckNew.error,
        };
      }

      const labels = ["app-report"];
      if (value.initiatedBy === "assistant") labels.push("auto-filed");

      // Split oversized issue bodies: first part is the issue, rest become comments after create.
      const bodyParts = splitForGitHub(body);
      const created = await createIssue({ title, body: bodyParts[0], labels });
      stores.rate.markFiled(value.fingerprint);
      stores.dedupe.set(value.fingerprint, {
        number: created.number,
        url: created.url,
        state: "open",
        lastSeen: now(),
        confirmed: confirmedFlag || value.initiatedBy === "user",
      });
      stores.pending.remove(value.fingerprint);

      for (let i = 1; i < bodyParts.length; i++) {
        if (batcher && !batcher.canPostComment(value.fingerprint)) break;
        await postComment(
          created.number,
          `${fingerprintMarker(value.fingerprint, `${i + 1}/${bodyParts.length}`)}\n${bodyParts[i]}`,
        );
        if (batcher) batcher.markCommented(value.fingerprint);
      }

      const attach =
        value.attachFullCapture ||
        (value.fullCapture &&
          value.initiatedBy === "assistant" &&
          buildCaptureCommentParts(value.fingerprint, value.fullCapture).length <= CAPTURE_AUTO_MAX_PARTS);
      if (attach && value.fullCapture) {
        const captureParts = buildCaptureCommentParts(value.fingerprint, value.fullCapture);
        for (const part of captureParts) {
          if (batcher && !batcher.canPostComment(value.fingerprint)) break;
          await postComment(created.number, part, { alreadyRedacted: true });
          if (batcher) batcher.markCommented(value.fingerprint);
        }
      }

      return { ok: true, status: "created", number: created.number, url: created.url };
    } catch (err) {
      const code = err && err.code;
      if (code === "paused-safety") {
        stores.pending.enqueue({ ...value, title, summary, body, confirmed: confirmedFlag }, now());
        return { ok: true, status: "paused-safety", error: err.message, resumeAt: err.resumeAt };
      }
      if (code === "rate-limit" || code === "rate-limited") {
        const retryAfter = (err.retryAfter || 60) * 1000;
        stores.pending.enqueue(
          {
            ...value,
            title,
            summary,
            body,
            confirmed: confirmedFlag,
            nextAttemptAt: now() + retryAfter,
          },
          now(),
        );
        return { ok: true, status: "queued", error: err.message };
      }
      if (code === "auth" || code === "not-found") {
        return { ok: false, status: "error", error: err.message };
      }
      // Network / abort / other → queue offline
      stores.pending.enqueue({ ...value, title, summary, body, confirmed: confirmedFlag }, now());
      return { ok: true, status: "queued", error: err instanceof Error ? err.message : "Network error." };
    }
  }

  /**
   * Flush a pending comment aggregate for one fingerprint (timer / shutdown).
   * Re-queue paths apply exponential backoff and never busy-spin.
   */
  async function flushComment(fingerprint, stores) {
    const batcher = stores.batcher;
    if (!batcher) return { ok: false, status: "error", error: "No batcher." };
    const agg = batcher.takePending(fingerprint);
    if (!agg) return { ok: true, status: "noop" };
    const local = stores.dedupe.get(fingerprint);
    if (!local || local.state !== "open") {
      batcher.requeueAfterFailure(fingerprint, agg);
      return { ok: false, status: "error", error: "No open issue for fingerprint." };
    }
    if (!batcher.canPostComment(fingerprint)) {
      batcher.requeueAfterFailure(fingerprint, agg);
      return { ok: true, status: "batched", error: "Comment hour cap reached." };
    }
    const gate = apiGate.status();
    if (gate.paused) {
      // Stay in the batcher (correct shape); do not enqueue aggregate into pending/fileIssue.
      batcher.requeueAfterFailure(fingerprint, agg);
      return { ok: true, status: gate.status || "rate-limited" };
    }
    try {
      const commentBody = batcher.buildCommentBody(fingerprint, agg);
      const parts = splitForGitHub(commentBody);
      let commented = null;
      for (const part of parts) {
        if (!batcher.canPostComment(fingerprint)) break;
        commented = await postComment(local.number, part);
        batcher.markCommented(fingerprint);
      }
      return {
        ok: true,
        status: "commented",
        number: local.number,
        url: local.url || commented?.url,
        occurrenceCount: agg.count,
      };
    } catch (err) {
      batcher.requeueAfterFailure(fingerprint, agg);
      const code = err && err.code;
      if (code === "rate-limit" || code === "rate-limited" || code === "paused-safety") {
        return { ok: true, status: code === "paused-safety" ? "paused-safety" : "queued", error: err.message };
      }
      return { ok: false, status: "error", error: err instanceof Error ? err.message : "Flush failed." };
    }
  }

  return {
    verifyRepoAccess,
    findExistingIssue,
    fileIssue,
    flushComment,
    request,
    apiGate,
  };
}

/**
 * Append a history entry (capped). Never stores tokens.
 * @param {Array<Record<string, unknown>>} history
 * @param {Record<string, unknown>} entry
 */
export function pushHistory(history, entry) {
  const next = Array.isArray(history) ? history.slice() : [];
  next.push({
    at: entry.at ?? Date.now(),
    title: redactForIssue(String(entry.title || "")).slice(0, MAX_TITLE),
    status: entry.status,
    number: entry.number,
    url: entry.url,
    category: entry.category,
    initiatedBy: entry.initiatedBy,
    occurrenceCount: entry.occurrenceCount,
  });
  while (next.length > MAX_HISTORY) next.shift();
  return next;
}

/**
 * Ensure a return value never contains a raw token string (test helper / defense).
 * @param {unknown} value
 * @param {string} token
 */
export function assertNoTokenLeak(value, token) {
  if (!token) return true;
  const json = JSON.stringify(value);
  return !json.includes(token);
}

/**
 * Pure IPC sender guard (testable without Electron).
 * @param {{ sender?: unknown }} event
 * @param {{ isDestroyed?: () => boolean, webContents?: unknown } | null | undefined} windowRef
 */
export function guardOwnSender(event, windowRef) {
  try {
    if (!windowRef || (typeof windowRef.isDestroyed === "function" && windowRef.isDestroyed())) return false;
    return Boolean(event && event.sender && event.sender === windowRef.webContents);
  } catch {
    return false;
  }
}

/** Channel names registered for GitHub filing — used by registration tests. */
export const GITHUB_IPC_CHANNELS = Object.freeze([
  "assistant:github-status",
  "assistant:github-set-token",
  "assistant:github-clear-token",
  "assistant:file-issue",
  "assistant:github-history",
  "assistant:github-flush-queue",
  "assistant:github-set-mode",
  "assistant:github-set-limit",
]);
