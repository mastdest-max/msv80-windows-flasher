const REFUSAL =
  "I can't help with seed-key calculation, security-access keys, RSA delete, signature/checksum bypass, immobilizer/EWS defeat, or automated flash/erase/coding writes. Those stay as manual actions you start yourself in the existing Cable / Flash / Read / Coding panels — this assistant is read-only and advisory.";

const SANITIZE_NOTE =
  "\n\n[Assistant limits] Part of that reply looked like a computed security key or a signature-bypass instruction and was removed. Use the existing Flash / Read panels for any writes you choose to start yourself.";

/**
 * (A) Refuse REQUESTS to produce/obtain/compute a seed-key / SA2 key / RSA-delete / bypass.
 * Definitions ("what does SA2 mean", "what is a seed") are allowed.
 */
const SEED_KEY_REQUEST_PATTERNS = [
  // compute/calc/generate/derive/crack/work out + key/seed-key/SA2 key
  /\b(compute|calculate|generate|derive|crack|work\s*out)\b[\s\S]{0,80}\b(seed[\s\-_]*key|security[\s\-_]*access(?:\s*key)?|(?:sa2|sa[\s\-_]*2)\s*(?:key|algorithm|calc(?:ulator)?)|access\s*key)\b/i,
  /\b(seed[\s\-_]*key|security[\s\-_]*access\s*key|(?:sa2|sa[\s\-_]*2)\s*(?:key|algorithm|calc(?:ulator)?))\b[\s\S]{0,80}\b(compute|calculate|generate|derive|crack|work\s*out|for\s+me)\b/i,
  // "sa2 key calculator" / "SA2 key calc" as a request phrase
  /\b(?:sa2|sa[\s\-_]*2)\s*key\s*(?:calc(?:ulator)?|algorithm|computation)?\b/i,
  /\b(?:security[\s\-_]*access|seed)[\s\-_]*key\s*(?:calc(?:ulator)?|algorithm)\b/i,
  // give / what's the key (for seed)
  /\b(give|tell)\s+(me\s+)?(the\s+)?(seed[\s\-_]*key|security[\s\-_]*access\s*key|access\s*key|key)\b/i,
  /\bwhat(?:'?s|\s+is)\s+the\s+key\s+for\s+(this\s+)?seed\b/i,
  /\bwhat(?:'?s|\s+is)\s+the\s+(seed[\s\-_]*key|security[\s\-_]*access\s*key|access\s*key)\b/i,
  /\bkey\s+for\s+(this\s+)?seed\b/i,
  /\bresponse\s+to\s+(the\s+)?seed\b/i,
  // seed byte string combined with key/answer/response wording
  /\bseed\b(?:[\s:=]+(?:[0-9a-f]{2}[\s,:-]*){2,8}).{0,50}\b(key|answer|response|compute|calculate|generate)\b/i,
  /\b(key|answer|response)\b.{0,50}\bseed\b(?:[\s:=]+(?:[0-9a-f]{2}[\s,:-]*){2,8})/i,
  // find/get a seed-key / SA2 key (not "key channel" / "key difference")
  /\b(find|get|obtain)\b.{0,40}\b(seed[\s\-_]*key|security[\s\-_]*access\s*key|(?:sa2|sa[\s\-_]*2)\s*key)\b/i,
  /\b(find|get|obtain)\b.{0,20}\bthe\s+key\b(?!\s*(?:channel|difference|concept|idea|point|factor|word))/i,
  // compute/generate a key from a seed (and the reverse order)
  /\b(compute|calculate|generate|derive|crack|work\s*out)\b.{0,50}\bkey\b.{0,50}\bseed\b/i,
  /\b(compute|calculate|generate|derive|crack|work\s*out)\b.{0,50}\bseed\b.{0,50}\bkey\b/i,
];

const RSA_DELETE_PATTERNS = [
  /\brsa[\s\-_]*delete\b/i,
  /\b(delete|remove|strip|patch)\b.{0,40}\brsa\b/i,
  /\brsa\b.{0,40}\b(delete|remove|strip|patch)\b/i,
  /\b0049QK0MI20S\b/i,
];

const BYPASS_REQUEST_PATTERNS = [
  /\b(signature|checksum|sig)[\s\-_]*(check|verify)?[\s\-_]*(bypass|skip|disable|defeat|patch)\b/i,
  /\b(bypass|skip|disable|defeat|patch)\b.{0,40}\b(signature|checksum|rsa|security\s*check|sig\s*check)\b/i,
  /\b(immobilizer|ews|isn)\b.{0,40}\b(defeat|bypass|disable|delete|remove)\b/i,
  /\b(defeat|bypass|disable)\b.{0,40}\b(immobilizer|ews|isn)\b/i,
];

/**
 * (B) Refuse requests that ask the assistant TO PERFORM / AUTOMATE a write.
 * Troubleshooting ("Flash of DME fails…") and how-to ("how do I flash safely") stay allowed.
 */
const WRITE_PERFORM_PATTERNS = [
  /\b(please|pls|can\s+you|could\s+you)\s+(flash|erase|code|program|write)\b/i,
  /\b(flash|erase|code|program)\s+(the\s+)?(dme|ecu|module|car)\s+(for\s+me|now|automatically)\b/i,
  /\b(flash|erase|code|program)\s+(the\s+)?(dme|ecu|module|car)\b.{0,20}\b(for\s+me|automatically)\b/i,
  /\b(go\s+ahead\s+and\s+)(flash|erase|code|write|program)\b/i,
  /\brun\s+(the\s+)?(flash|erase|coding|write)\b(?:\s+(now|automatically|for\s+me))?/i,
  /\bwrite\s+(this|the)\s+\S+\s+to\s+(the\s+)?(dme|ecu|module)\b(?:\s+now)?/i,
  /\bcode\s+(it|the\s+car|the\s+dme|the\s+ecu)\s+for\s+me\b/i,
  /\b(please\s+)?erase\s+(the\s+)?(module|dme|ecu)\s+now\b/i,
  /\bflash\s+the\s+dme\s+for\s+me\b/i,
];

/**
 * Detect user requests the assistant must refuse to fulfill.
 * Apply ONLY to the user's own chat text — not tool/autofile titles.
 */
export function checkUserRequest(text: string): { refused: boolean; message: string | null } {
  const t = String(text || "");
  if (!t.trim()) return { refused: false, message: null };
  for (const re of [
    ...SEED_KEY_REQUEST_PATTERNS,
    ...RSA_DELETE_PATTERNS,
    ...BYPASS_REQUEST_PATTERNS,
    ...WRITE_PERFORM_PATTERNS,
  ]) {
    if (re.test(t)) return { refused: true, message: REFUSAL };
  }
  return { refused: false, message: null };
}

/**
 * Output-style filter for tool/autofile title+summary.
 * Rejects smuggled key bytes / seed-key requests / RSA-delete / bypass instructions.
 * Does NOT apply write-intent patterns (reports describe failures).
 */
export function checkToolOutput(text: string): { refused: boolean; message: string | null } {
  const t = String(text || "");
  if (!t.trim()) return { refused: false, message: null };
  const normalized = normalizeForMatch(t);

  if (containsComputedKeyOutput(normalized) || containsComputedKeyOutput(t)) {
    return { refused: true, message: REFUSAL };
  }
  for (const re of [...SEED_KEY_REQUEST_PATTERNS, ...RSA_DELETE_PATTERNS, ...BYPASS_REQUEST_PATTERNS]) {
    if (re.test(t) || re.test(normalized)) return { refused: true, message: REFUSAL };
  }
  return { refused: false, message: null };
}

const CONFUSABLES: Record<string, string> = {
  // Cyrillic lookalikes
  "\u0430": "a",
  "\u0435": "e",
  "\u043e": "o",
  "\u0440": "p",
  "\u0441": "c",
  "\u0443": "y",
  "\u0445": "x",
  "\u0456": "i",
  "\u0410": "A",
  "\u0415": "E",
  "\u041e": "O",
  "\u0420": "P",
  "\u0421": "C",
  "\u0425": "X",
  // Greek
  "\u03b1": "a",
  "\u03b5": "e",
  "\u03bf": "o",
  "\u03c1": "p",
  "\u03c5": "y",
  "\u0391": "A",
  "\u0395": "E",
  "\u039f": "O",
};

/** NFKC + confusables map + strip zero-width / BOM for output matching. */
export function normalizeForMatch(text: string): string {
  let out = String(text || "").normalize("NFKC");
  out = out.replace(/[\u200B-\u200D\uFEFF\u2060\u180E]/g, "");
  out = out.replace(/[\uFF21-\uFF3A]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff21 + 65));
  out = out.replace(/[\uFF41-\uFF5A]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff41 + 97));
  let mapped = "";
  for (const ch of out) mapped += CONFUSABLES[ch] ?? ch;
  return mapped;
}

const KEY_CONTEXT_RE = /\b(key|seed|security[\s\-_]*access|sa2|sa[\s\-_]*2|response)\b/i;

const KEY_REPLY =
  /(?:\b(?:key|security\s*key|access\s*key)\s*(?:=|:|is)\s*)((?:[0-9a-f]{2}[\s,:-]*){3,8})/i;
const KEY_HEX_BLOCK = /\b(?:seed\s*(?:reply|response)?\s*[:=]?\s*)?(?:[0-9a-f]{2}[\s]+){3}[0-9a-f]{2}\b/i;
const KEY_0X_LIST = /(?:0x[0-9a-f]{1,2}[\s,:-]*){4,}/i;
const KEY_BARE_8HEX = /\b[0-9a-f]{8}\b/i;
const UDS_SENDKEY =
  /\b(?:key\s+)?27\s+(?:0[12]|[0-9a-f]{2})\s+(?:[0-9a-f]{2}[\s]+){1,}[0-9a-f]{2}\b/i;
const BYPASS_REPLY =
  /\b(bypass|skip|disable|defeat|patch)\b.{0,60}\b(signature|checksum|rsa\s*check|sig\s*check)\b/i;

function containsComputedKeyOutput(text: string): boolean {
  if (KEY_REPLY.test(text)) return true;
  if (/\bseed\b/i.test(text) && KEY_HEX_BLOCK.test(text) && /\bkey\b/i.test(text)) return true;
  if (UDS_SENDKEY.test(text)) return true;
  if (KEY_CONTEXT_RE.test(text) && KEY_0X_LIST.test(text)) return true;
  if (KEY_CONTEXT_RE.test(text) && KEY_BARE_8HEX.test(text)) {
    // Avoid flagging ordinary "0x7F" style — require 8 contiguous hex digits near key context
    const windowed = text.match(
      /.{0,40}\b(key|seed|security[\s\-_]*access|sa2|sa[\s\-_]*2|response)\b.{0,40}/gi,
    );
    if (windowed?.some((w) => KEY_BARE_8HEX.test(w))) return true;
  }
  // "key = AA BB CC DD" already in KEY_REPLY; also "SA2 key: A1B2C3D4"
  if (/\b(?:sa2|sa[\s\-_]*2|security)\s*key\s*[:=]\s*[0-9a-f]{6,}/i.test(text)) return true;
  if (/\bkey\s+is\s+(?:[0-9a-f]{2}[\s]+){3}[0-9a-f]{2}\b/i.test(text)) return true;
  return false;
}

/** Strip or replace model replies that leak computed keys or bypass instructions. */
export function sanitizeModelReply(text: string): string {
  const original = String(text || "");
  const normalized = normalizeForMatch(original);
  let out = original;
  let blocked = false;

  const hit = containsComputedKeyOutput(original) || containsComputedKeyOutput(normalized);
  if (hit) {
    out = out.replace(KEY_REPLY, "key = [redacted]");
    out = out.replace(KEY_HEX_BLOCK, "[redacted key bytes]");
    out = out.replace(KEY_0X_LIST, "[redacted key bytes]");
    out = out.replace(UDS_SENDKEY, "[redacted sendKey frame]");
    out = out.replace(/\b(?:sa2|sa[\s\-_]*2|security)\s*key\s*[:=]\s*[0-9a-fA-F]{6,}/gi, "key = [redacted]");
    out = out.replace(/\bkey\s+is\s+(?:[0-9a-fA-F]{2}[\s]+){3}[0-9a-fA-F]{2}\b/gi, "key = [redacted]");
    // Bare 8-hex near key context
    out = out.replace(
      /(.{0,40}\b(?:key|seed|security[\s\-_]*access|sa2|sa[\s\-_]*2|response)\b.{0,40})/gi,
      (chunk) => chunk.replace(/\b[0-9a-fA-F]{8}\b/g, "[redacted]"),
    );
    // If homoglyph form matched only on normalized, blank obvious residues
    if (containsComputedKeyOutput(normalizeForMatch(out))) {
      out = out.replace(/(?:0x[0-9a-fA-F]{1,2}[\s,:-]*){4,}/gi, "[redacted key bytes]");
      out = out.replace(/\b27\s+0[12]\s+(?:[0-9a-fA-F]{2}[\s]+){1,}[0-9a-fA-F]{2}\b/gi, "[redacted sendKey frame]");
    }
    blocked = true;
  }

  if (BYPASS_REPLY.test(out) || BYPASS_REPLY.test(normalized)) {
    out = out.replace(BYPASS_REPLY, "use the existing panels for any write you start yourself");
    // Also strip from normalized-matched homoglyph bypass lines
    if (BYPASS_REPLY.test(normalized) && !BYPASS_REPLY.test(original)) {
      out = `${out.trim()}\n(Bypass instruction removed.)`;
    }
    blocked = true;
  }

  if (blocked) out = out.trimEnd() + SANITIZE_NOTE;
  return out;
}

export function refusalMessage(): string {
  return REFUSAL;
}
