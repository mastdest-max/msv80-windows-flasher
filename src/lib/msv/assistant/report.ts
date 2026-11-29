import type { DiagnosticsSnapshot } from "../diagnostics.ts";
import type { RelevantContext } from "./knowledge.ts";
import type { PlausibilityFlag } from "./plausibility.ts";

export type ReportInput = {
  appVersion: string;
  platform: string;
  dmeIdent?: DiagnosticsSnapshot["dmeIdent"];
  connection?: DiagnosticsSnapshot["connection"];
  logExcerpt?: string;
  error?: string | null;
  flags?: PlausibilityFlag[];
  userNote?: string;
  knowledgeEntries?: RelevantContext | null;
  fingerprint?: string;
  initiatedBy?: "user" | "assistant";
  category?: string;
  severity?: string;
};

export type BuiltReport = {
  title: string;
  body: string;
};

const ISSUE_PREFIX = "https://github.com/mastdest-max/msv80-windows-flasher/issues/new?";
const MAX_URL = 7500;

/** Keep in sync with desktop/github-issues.mjs redactForIssue (mirrored rules). */
const SECRET_TOKEN_RE =
  /(?:(?:xai-|sk-)\s*[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9._\-+=/]{20,}|(?:api[_-]?key|token|secret)\s*[:=]\s*['"]?[A-Za-z0-9+/=_-]{16,})/gi;
const KEY_VALUE_RE =
  /(?:^|[\s;,])(?:api[_-]?key|key|token|secret)\s*[:=]\s*['"]?[A-Za-z0-9+/=_\-.]{16,}['"]?/gi;
const LONG_B64_RE = /\b(?:[A-Za-z0-9+/]{40,}={0,2})\b/g;
const LONG_HEX_RE = /\b(?:[0-9a-fA-F]{32,})\b/g;
const WIN_USER_RE = /([A-Za-z]:[/\\]Users[/\\])([^/\\]+)([/\\]|$)/gi;
/** UNC \\host\share\user\... — only the username segment (3rd path part), not share or filename. */
const WIN_UNC_USER_RE = /(\\\\[^\\/]+\\[^\\/]+\\)([^\\/]+)(?=\\)/gi;
const FILE_URL_USER_RE = /(file:\/\/\/[A-Za-z]:[/\\]Users[/\\])([^/\\]+)([/\\]|$)/gi;
const POSIX_HOME_RE = /(\/(?:home|Users)\/)([^/\s]+)(\/|$)/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const VIN_CANDIDATE_RE = /\b([A-HJ-NPR-Z0-9]{17})\b/g;
const HEX_BYTE_RUN_RE = /\b(?:[0-9A-Fa-f]{2}(?:\s+[0-9A-Fa-f]{2}){16,})\b/g;

function isVinCandidate(s: string): boolean {
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(s)) return false;
  return /[A-HJ-NPR-Z]/.test(s) && /[0-9]/.test(s);
}

function maskVin(vin: string): string {
  if (vin.length !== 17) return "[redacted-vin]";
  return `${"*".repeat(14)}${vin.slice(-3)}`;
}

function redactVinMatches(text: string): string {
  return text.replace(VIN_CANDIDATE_RE, (m) => (isVinCandidate(m) ? maskVin(m) : m));
}

/**
 * Mask identification payloads: any run of ≥17 hex byte pairs that decode to
 * printable ASCII (VIN, serial/part strings). Short framed hex stays intact.
 * VIN windows keep only the last 3 characters visible.
 */
/**
 * Mask identification payloads: ≥17 printable ASCII hex pairs.
 * Linear scan over the decoded run (avoid O(n²) windowing on very long runs).
 */
function redactAsciiHexPrintableRuns(text: string): string {
  return text.replace(HEX_BYTE_RUN_RE, (run) => {
    const pairs = run.trim().split(/\s+/);
    if (pairs.length < 17) return run;
    let decoded = "";
    for (const p of pairs) {
      const n = Number.parseInt(p, 16);
      if (!Number.isFinite(n) || n < 0x20 || n > 0x7e) {
        // Non-printable breaks the printable run; fall back to per-segment decode of full run
        decoded = "";
        break;
      }
      decoded += String.fromCharCode(n);
    }
    if (!decoded) {
      // Mixed run: try contiguous printable prefix/segments linearly
      let foundVin: string | null = null;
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
        } else if (buf.length > 0 && /^[\x20-\x7e]+$/.test(buf) && buf.length >= 17) {
          foundAscii = true;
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
          // Sliding: keep last 64 chars so VIN windows stay O(n)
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
    // Fully printable: single linear VIN window scan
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
function redactSplitVins(text: string): string {
  const linePrefix =
    "(?:\\[[^\\]\\n]{1,32}\\]\\s*)?(?:\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?\\s+)?(?:(?:RX|TX)\\s+)?";
  const part = "[A-HJ-NPR-Z0-9]{4,16}";
  // 2-line split
  const two = new RegExp(
    `\\b(${part})\\r?\\n${linePrefix}(${part})\\b`,
    "gi",
  );
  // 3-line split
  const three = new RegExp(
    `\\b(${part})\\r?\\n${linePrefix}(${part})\\r?\\n${linePrefix}([A-HJ-NPR-Z0-9]{1,11})\\b`,
    "gi",
  );
  let out = text.replace(three, (full, a, b, c) => {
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

export function redactSecrets(text: string): string {
  let out = String(text || "");
  out = out.replace(SECRET_TOKEN_RE, "[redacted-key]");
  out = out.replace(KEY_VALUE_RE, (m) => m.replace(/[:=].*$/, "=[redacted]"));
  out = out.replace(EMAIL_RE, "[redacted-email]");
  out = out.replace(FILE_URL_USER_RE, "$1<user>$3");
  out = out.replace(WIN_USER_RE, "$1<user>$3");
  out = out.replace(WIN_UNC_USER_RE, "$1<user>");
  out = out.replace(POSIX_HOME_RE, "$1<user>$3");
  out = redactSplitVins(out);
  out = redactAsciiHexPrintableRuns(out);
  out = redactVinMatches(out);
  out = out.replace(LONG_HEX_RE, "[redacted-hex]");
  out = out.replace(LONG_B64_RE, "[redacted-b64]");
  return out;
}

/** Alias used by GitHub filing path — same redaction rules including VIN mask. */
export function redactForIssue(text: string): string {
  return redactSecrets(text);
}

export function buildReport(input: ReportInput): BuiltReport {
  const conn = input.connection;
  const ident = input.dmeIdent;
  const program = ident?.program ?? "unknown";
  const title = `MSV Bench report: ${program} / ${conn?.transport ?? "no-link"}`;

  const flags = (input.flags ?? [])
    .slice(0, 20)
    .map((f) => `- **${f.channelId}** (${f.kind}/${f.severity}): ${f.message}`)
    .join("\n");

  const known = (input.knowledgeEntries?.knownErrors ?? [])
    .slice(0, 10)
    .map((e) => `- \`${e.pattern}\` — ${e.explanation}`)
    .join("\n");

  const meta: string[] = [];
  if (input.category) meta.push(`- Category: ${input.category}`);
  if (input.severity) meta.push(`- Severity: ${input.severity}`);
  if (input.initiatedBy) meta.push(`- Initiated by: ${input.initiatedBy}`);
  if (input.fingerprint) meta.push(`- Fingerprint: ${input.fingerprint}`);

  const demoNote =
    ident &&
    ((ident.program ?? "").startsWith("DEMO-") || (ident.note ?? "").toLowerCase().includes("demo"))
      ? "\n\n**Demo data** — this report includes synthetic demo overlay values, not a live car.\n"
      : "";

  const body = redactSecrets(
    [
      "## Summary",
      input.userNote?.trim() || "(no note)",
      demoNote,
      "",
      "## Environment",
      `- App version: ${input.appVersion}`,
      `- Platform: ${input.platform}`,
      `- Transport: ${conn?.transport ?? "none"}`,
      `- Lead: ${conn?.lead ?? "none"}`,
      `- Link present: ${conn?.linkPresent ?? false}`,
      `- CAN 500: ${conn?.can500 ?? "?"}`,
      "",
      "## DME identification",
      `- Program: ${ident?.program ?? "—"}`,
      `- Family: ${ident?.family ?? "—"}`,
      `- Ignition: ${ident?.ignitionOn ?? "—"}`,
      `- Voltage: ${ident?.voltage ?? "—"}`,
      `- Note: ${ident?.note ?? "—"}`,
      "",
      "## Error",
      input.error?.trim() || "(none)",
      "",
      "## Plausibility flags",
      flags || "(none)",
      "",
      "## Related knowledge",
      known || "(none)",
      "",
      "## Log excerpt",
      "```",
      (input.logExcerpt || "(empty)").slice(0, 6000),
      "```",
      "",
      meta.length ? `## Filing metadata\n${meta.join("\n")}\n` : "",
      "_Generated by MSV Bench Assistant. Review before submitting._",
      input.fingerprint ? `<!-- msv-fp:${input.fingerprint} -->` : "",
    ]
      .filter((line) => line !== "")
      .join("\n"),
  );

  return { title: redactSecrets(title).slice(0, 200), body };
}

export function issueUrl(report: BuiltReport): string {
  const labels = "app-report";
  let body = report.body;
  let truncated = false;

  const encode = (title: string, b: string) =>
    `${ISSUE_PREFIX}labels=${encodeURIComponent(labels)}&title=${encodeURIComponent(title)}&body=${encodeURIComponent(b)}`;

  let url = encode(report.title, body);
  while (url.length > MAX_URL && body.length > 200) {
    truncated = true;
    body = body.slice(0, Math.floor(body.length * 0.85));
    url = encode(report.title, body);
  }
  if (truncated) {
    const note = "\n\n_…truncated for GitHub URL length limit._";
    body = body.slice(0, Math.max(0, body.length - note.length)) + note;
    url = encode(report.title, body);
    while (url.length > MAX_URL && body.length > 200) {
      body = body.slice(0, Math.floor(body.length * 0.9));
      url = encode(report.title, body + "\n\n_…truncated for GitHub URL length limit._");
    }
  }
  return url;
}

export { ISSUE_PREFIX };
