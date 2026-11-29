/**
 * Fingerprint helpers shared by the renderer autofile path.
 * Algorithm must match desktop/github-issues.mjs computeFingerprint / signature helpers.
 */

const NRC_RE = /\b7[fF][\s:,-]*([0-9a-fA-F]{2})[\s:,-]*([0-9a-fA-F]{2})\b/;
const SERVICE_RE =
  /\b(?:service|sid|uds)\s*[#:=]?\s*(0x)?([0-9a-fA-F]{2})\b|\b(?:req|request)\s*[:=]?\s*(0x)?([0-9a-fA-F]{2})\b/i;
const TIMEOUT_RE =
  /\b((?:rx|tx|response|request|link|connect)\s*timeout|timeout\s+after\s+service\s+\S+)/i;
const CHANNEL_RE = /\b(?:channel|ch)\s*[#:=]?\s*([a-zA-Z][a-zA-Z0-9_\-]{1,40})\b/i;
const EXCEPTION_RE = /\b([A-Za-z][A-Za-z0-9_.]*Error|[A-Za-z][A-Za-z0-9_.]*Exception)\b/;

/**
 * Normalize volatile tokens so the same bug collapses to one fingerprint.
 * Hex addresses/bytes, quoted values, paths, URLs, line:col, uuids → placeholders.
 * Keep exception class names and stable discriminator prefixes (nrc:/sid:/…).
 */
export function normalizeErrorSignature(signature: string): string {
  const preserved: string[] = [];
  const park = (m: string) => {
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
 * Title-only fallback for tool drafts when no stable error signature exists.
 * Lowercase; strip numbers, hex, COM ports, timestamps — never use free-form summary.
 */
export function normalizeTitleForFingerprint(title: string): string {
  return normalizeErrorSignature(String(title || ""));
}

/** Stable signature from an error / log message (NRC, SID, timeout, channel, exception). */
export function signatureFromError(error: string): string {
  const text = String(error || "");
  const parts: string[] = [];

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

  if (parts.length === 0) return normalizeErrorSignature(text);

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

/** Stable signature from request/response frame lines (ignores raw payload variance). */
export function signatureFromFrames(frames: string[] | string): string {
  const list = Array.isArray(frames) ? frames.map((f) => String(f ?? "")) : [String(frames || "")];
  const joined = list.join("\n");
  const parts: string[] = [];

  const nrc = joined.match(NRC_RE);
  if (nrc) parts.push(`nrc:7F${nrc[1].toUpperCase()}${nrc[2].toUpperCase()}`);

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

/**
 * Fingerprint for a model tool draft: prefer stable error/flag discriminators;
 * never hash the free-form summary.
 */
export function fingerprintForToolDraft(args: {
  category: string;
  title: string;
  lastErrors?: string[];
  flagKeys?: Array<{ channelId: string; kind: string }>;
}): string {
  const errLines = (args.lastErrors ?? []).filter(Boolean).slice(-5);
  const flagParts = (args.flagKeys ?? [])
    .slice(0, 3)
    .map((f) => `channel:${f.channelId}:${f.kind}`);
  const combined = [...errLines, ...flagParts].join("\n").trim();
  if (combined) {
    const sig = signatureFromError(combined);
    if (sig) return computeFingerprint(args.category, sig);
  }
  return computeFingerprint(args.category, normalizeTitleForFingerprint(args.title));
}

export function computeFingerprint(category: string, errorSignature: string): string {
  const cat = String(category || "other");
  const norm = normalizeErrorSignature(errorSignature);
  return sha256Hex(`${cat}\0${norm}`).slice(0, 16);
}

export const MAX_EXCERPT_FRAMES = 200;

export function trimFrameExcerpt(frames: string[], max = MAX_EXCERPT_FRAMES): string[] {
  const list = Array.isArray(frames) ? frames.map((f) => String(f ?? "")) : [];
  if (list.length <= max) return list;
  return list.slice(-max);
}

/** Sync SHA-256 (browser-safe; matches node:crypto for UTF-8 input). */
function sha256Hex(message: string): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;
  const withPad = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  withPad.set(bytes);
  withPad[bytes.length] = 0x80;
  const view = new DataView(withPad.buffer);
  view.setUint32(withPad.length - 4, bitLen >>> 0, false);
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < withPad.length; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, "0")).join("");
}
