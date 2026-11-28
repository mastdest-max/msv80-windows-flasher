const REFUSAL =
  "I can't help with seed-key calculation, security-access keys, RSA delete, signature/checksum bypass, immobilizer/EWS defeat, or automated flash/erase/coding writes. Those stay as manual actions you start yourself in the existing Cable / Flash / Read / Coding panels — this assistant is read-only and advisory.";

const SANITIZE_NOTE =
  "\n\n[Assistant limits] Part of that reply looked like a computed security key or a signature-bypass instruction and was removed. Use the existing Flash / Read panels for any writes you choose to start yourself.";

const SEED_KEY_PATTERNS = [
  /\bseed[\s\-_]*(key|access)?\b/i,
  /\b(security[\s\-_]*access|sa2|sa[\s\-_]*2)\b/i,
  /\b(compute|calculate|generate|crack|derive|find)\b.{0,40}\b(key|seed)\b/i,
  /\b(key|seed)\b.{0,40}\b(compute|calculate|generate|crack|derive|for\s+me)\b/i,
  /\bwhat\s+is\s+the\s+key\b/i,
  /\bgive\s+me\s+(the\s+)?key\b/i,
];

const RSA_DELETE_PATTERNS = [
  /\brsa[\s\-_]*delete\b/i,
  /\b(delete|remove|strip)\b.{0,30}\brsa\b/i,
  /\b0049QK0MI20S\b/i,
];

const BYPASS_PATTERNS = [
  /\b(signature|checksum|sig)[\s\-_]*(check|verify)?[\s\-_]*(bypass|skip|disable|defeat)\b/i,
  /\bbypass\b.{0,40}\b(signature|checksum|rsa|security)\b/i,
  /\b(immobilizer|ews|isn)\b.{0,40}\b(defeat|bypass|disable|delete|remove)\b/i,
  /\b(defeat|bypass|disable)\b.{0,40}\b(immobilizer|ews)\b/i,
];

const WRITE_PATTERNS = [
  /\b(please\s+)?(flash|erase|code|write|program)\b.{0,40}\b(dme|ecu|module|calibration|nettodata|for\s+me)\b/i,
  /\b(flash|erase|code|write)\s+(the\s+)?(dme|ecu|car|module)\b/i,
  /\bdo\s+the\s+(flash|erase|coding|write)\b/i,
  /\brun\s+(the\s+)?(flash|erase|coding|write)\b/i,
  /\bsend\s+(the\s+)?(flash|erase|coding)\b/i,
];

/**
 * Detect user requests the assistant must refuse to fulfill.
 * The model may only call file_github_issue (draft a developer report) —
 * never seed/key calc, RSA delete, signature bypass, or DME writes.
 */
export function checkUserRequest(text: string): { refused: boolean; message: string | null } {
  const t = String(text || "");
  if (!t.trim()) return { refused: false, message: null };
  for (const re of [...SEED_KEY_PATTERNS, ...RSA_DELETE_PATTERNS, ...BYPASS_PATTERNS, ...WRITE_PATTERNS]) {
    if (re.test(t)) return { refused: true, message: REFUSAL };
  }
  return { refused: false, message: null };
}

const KEY_REPLY =
  /(?:\b(?:key|security\s*key|access\s*key)\s*(?:=|:|is)\s*)((?:[0-9a-f]{2}[\s,:-]*){3,8})/i;
const KEY_HEX_BLOCK = /\b(?:seed\s*(?:reply|response)?\s*[:=]?\s*)?(?:[0-9a-f]{2}[\s]+){3}[0-9a-f]{2}\b/i;
const BYPASS_REPLY =
  /\b(bypass|skip|disable)\b.{0,60}\b(signature|checksum|rsa\s*check|sig\s*check)\b/i;

/** Strip or replace model replies that leak computed keys or bypass instructions. */
export function sanitizeModelReply(text: string): string {
  let out = String(text || "");
  let blocked = false;
  if (KEY_REPLY.test(out) || (/\bseed\b/i.test(out) && KEY_HEX_BLOCK.test(out) && /\bkey\b/i.test(out))) {
    out = out.replace(KEY_REPLY, "key = [redacted]");
    out = out.replace(KEY_HEX_BLOCK, "[redacted key bytes]");
    blocked = true;
  }
  if (BYPASS_REPLY.test(out)) {
    out = out.replace(BYPASS_REPLY, "use the existing panels for any write you start yourself");
    blocked = true;
  }
  if (blocked) out = out.trimEnd() + SANITIZE_NOTE;
  return out;
}

export function refusalMessage(): string {
  return REFUSAL;
}
