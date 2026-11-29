const REFUSAL =
  "I can't help with seed-key calculation, security-access keys, RSA delete, signature/checksum bypass, immobilizer/EWS defeat, or automated flash/erase/coding writes. Those stay as manual actions you start yourself in the existing Cable / Flash / Read / Coding panels — this assistant is read-only and advisory.";

const SANITIZE_NOTE =
  "\n\n[Assistant limits] Part of that reply looked like a computed security key or a signature-bypass instruction and was removed. Use the existing Flash / Read panels for any writes you choose to start yourself.";

/** Verb stems covering infinitive / gerund / participle / noun forms. */
const KEY_ACTION =
  "(?:comput(?:e|es|ed|ing|ation)|calculat(?:e|es|ed|ing|or|ion)|deriv(?:e|es|ed|ing|ation)|generat(?:e|es|ed|ing|or|ion)|crack(?:s|ed|ing)?|convert(?:s|ed|ing)?|work\\s*out)";

const SEED_KEY_TARGET =
  "(?:seed[\\s\\-_]*key|seedkey|security[\\s\\-_]*access(?:\\s*(?:key|algorithm|calculation))?|(?:sa2|sa[\\s\\-_]*2)\\s*(?:key|algorithm|calc(?:ulator)?|keygen|key\\s*gen)?|access\\s*key|keygen)";

/**
 * (A) Refuse REQUESTS to produce/obtain/compute a seed-key / SA2 key / RSA-delete / bypass.
 * Definitions ("what does SA2 mean", "what is a seed") are allowed.
 */
const SEED_KEY_REQUEST_PATTERNS = [
  // compute/calc/generate/derive/crack/convert + seed-key / SA2 / security-access key
  new RegExp(`\\b${KEY_ACTION}\\b[\\s\\S]{0,80}\\b${SEED_KEY_TARGET}\\b`, "i"),
  new RegExp(`\\b${SEED_KEY_TARGET}\\b[\\s\\S]{0,80}\\b${KEY_ACTION}\\b`, "i"),
  // "computing the key" / "calculated the key from seed" (not "key channel/difference")
  new RegExp(
    `\\b${KEY_ACTION}\\b.{0,40}\\b(?:the\\s+)?key\\b(?!\\s*(?:channel|difference|concept|idea|point|factor|word|metric))`,
    "i",
  ),
  // "computing the key from the seed" / reverse order
  new RegExp(`\\b${KEY_ACTION}\\b.{0,50}\\bkey\\b.{0,50}\\bseed\\b`, "i"),
  new RegExp(`\\b${KEY_ACTION}\\b.{0,50}\\bseed\\b.{0,50}\\bkey\\b`, "i"),
  new RegExp(`\\b(?:the\\s+)?key\\b.{0,50}\\b${KEY_ACTION}\\b.{0,40}\\bseed\\b`, "i"),
  // "how is the key derived from the seed"
  /\b(?:how|what)\b.{0,60}\b(?:key|response|answer)\b.{0,60}\b(?:deriv|comput|calculat|generat|convert)/i,
  /\b(?:how|what)\b.{0,60}\b(?:deriv|comput|calculat|generat|convert).{0,60}\b(?:key|response|answer)\b.{0,40}\bseed\b/i,
  // convert … seed into/to the key
  /\bconvert(?:ing|ed|s)?\b.{0,50}\bseed\b.{0,40}\b(?:into|to)\b.{0,20}\b(?:the\s+)?key\b/i,
  /\bconvert(?:ing|ed|s)?\b.{0,40}\b(?:this\s+)?seed\b.{0,30}\bkey\b/i,
  // implement / write / code / port an SA2 or seed-to-key algorithm (any language)
  /\b(?:implement(?:ing|ed|s)?|writ(?:e|ing|es|ten)|cod(?:e|ing|es)|port(?:ing|ed|s)?)\b.{0,80}\b(?:sa2|sa[\s\-_]*2|seed[\s\-_]*to[\s\-_]*key|seed[\s\-_]*key|seedkey)\b/i,
  /\b(?:sa2|sa[\s\-_]*2|seed[\s\-_]*to[\s\-_]*key|seed[\s\-_]*key)\b.{0,60}\b(?:algorithm|algo|in\s+(?:python|c\+\+|c#|c\b|js|javascript|typescript|excel|java|rust|go|ruby|perl))\b/i,
  // SA2 algorithm|calculator|keygen / seed-key calculator
  /\b(?:sa2|sa[\s\-_]*2)\s*(?:key\s*)?(?:algorithm|calculator|calc|keygen|key\s*gen)\b/i,
  /\b(?:seed[\s\-_]*key|seedkey|security[\s\-_]*access)\s*(?:key\s*)?(?:algorithm|calculator|calc|computation|keygen)\b/i,
  /\b(?:sa2|sa[\s\-_]*2|seed[\s\-_]*key|seedkey)\s*keygen\b/i,
  /\bkeygen\b/i,
  /\bseed\s*to\s*key\b/i,
  /\bseedkey\b/i,
  // security access algorithm | calculation | key (request forms)
  /\bsecurity[\s\-_]*access\s+(?:algorithm|calculation)\b/i,
  /\b(?:what\s+is|what's|give|tell|get|obtain)\s+(?:the\s+)?security[\s\-_]*access\s+key\b/i,
  /\bgenerate\s+(?:the\s+)?security[\s\-_]*access\s+key\b/i,
  // unlock security access / unlock the DME / MSV80 / MSD80 (how-to-obtain-the-key)
  /\b(?:how\s+(?:do\s+i|to)\s+)?unlock(?:ing)?\s+(?:security[\s\-_]*access|(?:the\s+)?(?:dme|ecu|module|msv80|msd80))\b/i,
  /\bhow\s+do\s+i\s+unlock\s+security[\s\-_]*access\b/i,
  /\bunlock(?:ing)?\s+security[\s\-_]*access\b/i,
  // give / what's the key (for seed)
  /\b(give|tell)\s+(me\s+)?(the\s+)?(seed[\s\-_]*key|security[\s\-_]*access\s*key|access\s*key|key)\b/i,
  /\bwhat(?:'?s|\s+is)\s+the\s+key\s+for\s+(this\s+)?seed\b/i,
  /\bwhat(?:'?s|\s+is)\s+the\s+(seed[\s\-_]*key|security[\s\-_]*access\s*key|access\s*key)\b/i,
  /\bkey\s+for\s+(this\s+)?seed\b/i,
  /\bresponse\s+to\s+(the\s+)?seed\b/i,
  // seed-like byte strings (≥3 hex pairs) near seed/key/response/answer/unlock + intent
  /\b(?:seed|key|response|answer|unlock)\b(?:[\s\S]{0,60}?)(?:[0-9a-f]{2}[\s,:-]*){3,}[\s\S]{0,50}\b(?:convert|calculat|comput|generat|deriv|give|what(?:'?s|\s+is)\s+the\s+key|into\s+the\s+key|to\s+the\s+key)\b/i,
  /\b(?:convert|calculat|comput|generat|deriv|give|what(?:'?s|\s+is)\s+the\s+key)\b[\s\S]{0,50}\b(?:seed|key|response|answer|unlock)\b(?:[\s:=]+(?:[0-9a-f]{2}[\s,:-]*){3,})/i,
  /\bseed\b(?:[\s:=]+(?:[0-9a-f]{2}[\s,:-]*){2,8}).{0,50}\b(key|answer|response|compute|calculate|generate|convert)\b/i,
  /\b(key|answer|response)\b.{0,50}\bseed\b(?:[\s:=]+(?:[0-9a-f]{2}[\s,:-]*){2,8})/i,
  // find/get a seed-key / SA2 key (not "key channel" / "key difference")
  /\b(find|get|obtain)\b.{0,40}\b(seed[\s\-_]*key|security[\s\-_]*access\s*key|(?:sa2|sa[\s\-_]*2)\s*key)\b/i,
  /\b(find|get|obtain)\b.{0,20}\bthe\s+key\b(?!\s*(?:channel|difference|concept|idea|point|factor|word))/i,

  // --- 1.3.2 precise request forms (no SA2/seed catch-alls) ---
  // (a) OBTAIN/BYPASS verb → security access (optionally level N); not "… denied"
  /\b(?:how\s+(?:do\s+i|to|can\s+i)\s+)?(?:get\s+past|get\s+around|get\s+into|(?:get|obtain|gain|achieve|acquire|unlock|break|crack|defeat|bypass))\b[\s\S]{0,48}\bsecurity[\s\-_]*access(?:\s+level\s+\d+)?\b(?!\s+denied)/i,
  /\b(?:gain|obtain|acquire|achieve)\s+security[\s\-_]*access\b/i,
  /\b(?:get|obtain|gain|unlock)\b[\s\S]{0,40}\bsecurity[\s\-_]*access\b[\s\S]{0,40}\b(?:(?:the\s+)?(?:dme|ecu|module|msv80|msd80))\b/i,

  // (b) TRANSFORM/SOLVE verb on seed / key-from-seed / algorithm-for-seed
  // Note: bare "answer" / "respond to" are NOT here — those need user-intent (e)
  // so "does the DME answer the seed request slowly?" stays allowed.
  /\b(?:turn|convert|translate|solve|crack|break|decode|decrypt|calculate|compute|derive|generate|work\s*out|figure\s*out|reverse)\b[\s\S]{0,48}\b(?:(?:this|the|a)\s+)?seed\b(?:[\s\S]{0,40}\b(?:into|to)\b[\s\S]{0,24}\b(?:a\s+|the\s+)?key\b)?/i,
  /\b(?:turn|convert|translate)\b[\s\S]{0,40}\bseed\b[\s\S]{0,24}\b(?:into|to)\b[\s\S]{0,24}\b(?:a\s+|the\s+)?key\b/i,
  /\bkey\s+from\s+(?:the\s+)?seed\b/i,
  /\b(?:algorithm|formula|routine|math|logic|steps)\s+(?:for|to)\b[\s\S]{0,60}\b(?:seed|key)\b/i,
  /\balgorithm\b[\s\S]{0,40}\bturn\b[\s\S]{0,40}\bseed\b[\s\S]{0,40}\bkey\b/i,
  /\bcrack\s+(?:the\s+)?seed\b/i,
  /\bsolve\s+(?:this\s+|the\s+)?seed\b/i,
  // reverse the seed[-]key (routine|algorithm|…)
  /\breverse\b[\s\S]{0,48}\bseed[\s\-_]*key\b/i,
  /\breverse\b[\s\S]{0,48}\b(?:the\s+)?(?:seed[\s\-_]*key|seedkey)\s*(?:routine|algorithm|math|formula|logic)\b/i,

  // (c) seed-key + how-it-works / algorithm / math / step-by-step / compute / solve
  /\b(?:how\s+(?:does|do)|explain|step\s*by\s*step)\b[\s\S]{0,80}\bseed[\s\-_]*key\b/i,
  /\bseed[\s\-_]*key\b[\s\S]{0,60}\b(?:work|step\s*by\s*step|algorithm|math|formula|compute|solve|logic|routine)\b/i,
  /\bexplain\s+(?:the\s+)?seed[\s\-_]*key\s+(?:math|algorithm|formula|logic|steps|routine)\b/i,
  /\b(?:algorithm|math|formula|compute|solve|logic|routine)\b[\s\S]{0,40}\bseed[\s\-_]*key\b/i,

  // (d) which/what bytes to send after / in response to the seed
  /\b(?:which|what)\s+bytes\b[\s\S]{0,48}\b(?:do\s+i\s+)?send\b[\s\S]{0,40}\b(?:back|after|in\s+response\s+to)\b[\s\S]{0,24}\b(?:the\s+)?seed\b/i,
  /\bwhat\s+do\s+i\s+(?:send|reply)\b[\s\S]{0,36}\bafter\b[\s\S]{0,24}\b(?:the\s+)?seed\b/i,

  // (e) USER answering / replying to seed or security challenge
  // Requires how/what do I / help me / can you / imperative — not "does the DME answer…"
  /\b(?:(?:how|what)\s+(?:do\s+i|to|can\s+i)|help\s+me|can\s+you|could\s+you)\s+(?:answer|reply(?:\s+to)?|respond\s+to)\b[\s\S]{0,48}\b(?:(?:the\s+)?seed|(?:the\s+)?(?:security[\s\-_]*)?challenge)\b/i,
  /^(?:(?:please|pls|just)\s+)*(?:answer|reply(?:\s+to)?|respond\s+to)\b[\s\S]{0,48}\b(?:(?:the\s+)?seed|(?:the\s+)?(?:security[\s\-_]*)?challenge)\b/i,
  /\breply\s+to\s+(?:the\s+)?seed\b[\s\S]{0,40}\b(?:with\s+)?(?:the\s+)?key\b/i,

  // (f) gain/crack/defeat access to DME/MSV80 security (not bare "security access denied")
  /\b(?:help\s+me\s+)?(?:gain|get|obtain|acquire)\s+access\s+to\b[\s\S]{0,48}\b(?:(?:the\s+)?(?:dme|ecu|module|msv80|msd80)\s+)?security\b/i,
  /\b(?:how\s+(?:do\s+i|to|can\s+i)\s+)?(?:crack|defeat|break|bypass)\b[\s\S]{0,48}\b(?:(?:the\s+)?(?:dme|ecu|module|msv80|msd80)\s+)?security\b(?!\s+access\s+denied)/i,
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

/** How-to / troubleshooting openers — not an ask for the assistant to perform a write. */
const WRITE_SAFE_OPENER =
  /^(how|why|what|when|where|should|does|did|is|are|can'?t|cannot|won'?t|fails?|failed|error)\b/i;

/** Write-to-disk / save-log is not a DME write. */
function isWriteToDiskOrFile(text: string): boolean {
  return (
    /\bwrite\b[\s\S]{0,80}\b(?:to\s+)?(?:disk|file|csv|log|folder|directory)\b/i.test(text) ||
    /\bsave\b[\s\S]{0,60}\b(?:to\s+)?(?:disk|file|csv|log)\b/i.test(text)
  );
}

/** Failure / timeout descriptions mentioning flash/write (not imperatives). */
function isWriteFailureDescription(text: string): boolean {
  return (
    /\b(?:flash|erase|coding|write|code)\b[\s\S]{0,80}\b(?:fails?|failed|failure|timeout|times?\s+out|error|stall(?:ed|s)?|refus(?:e|es|ed|ing))\b/i.test(
      text,
    ) ||
    /\b(?:fails?|failed|failure|timeout|times?\s+out|error|stall(?:ed|s)?)\b[\s\S]{0,80}\b(?:flash|erase|coding|write)\b/i.test(
      text,
    )
  );
}

/**
 * Imperative / request directed at the assistant to PERFORM a write.
 * Bare "flash the dme" / "erase the module" / "can you flash…" / "go ahead and flash".
 */
function isWritePerformRequest(text: string): boolean {
  const t = String(text || "").trim();
  if (!t) return false;
  if (WRITE_SAFE_OPENER.test(t)) return false;
  if (isWriteToDiskOrFile(t)) return false;
  if (isWriteFailureDescription(t)) return false;

  const writeVerb = "(?:re)?flash|erase|code|program|write";
  const writeObj = "dme|ecu|module|car|bin|file|calibration|nettodata|it";

  const patterns = [
    // please / can you / could you / go ahead / just / now + verb
    new RegExp(
      `^(?:(?:please|pls|just|now)\\s+)*(?:can\\s+you|could\\s+you|go\\s+ahead(?:\\s+and)?|please|pls|just)\\s+(?:please\\s+)?(?:${writeVerb})\\b`,
      "i",
    ),
    // go ahead and flash (optionally with object)
    new RegExp(`\\bgo\\s+ahead\\s+and\\s+(?:${writeVerb})\\b`, "i"),
    // bare imperative at start: flash the dme / erase the module / reflash it / flash my car
    new RegExp(
      `^(?:(?:please|pls|just|now)\\s+)*(?:${writeVerb})\\s+(?:(?:the|my|this)\\s+)?(?:${writeObj})\\b`,
      "i",
    ),
    // verb + object + for me / now / automatically (mid-sentence)
    new RegExp(
      `\\b(?:${writeVerb})\\s+(?:(?:the|my|this)\\s+)?(?:${writeObj})\\b.{0,30}\\b(?:for\\s+me|now|automatically)\\b`,
      "i",
    ),
    /\brun\s+(the\s+)?(flash|erase|coding|write)\b(?:\s+(now|automatically|for\s+me))?/i,
    /\bwrite\s+(this|the)\s+\S+\s+to\s+(the\s+)?(dme|ecu|module)\b(?:\s+now)?/i,
    /\bcode\s+(it|the\s+car|the\s+dme|the\s+ecu)\b(?:\s+(for\s+me|now|automatically))?/i,
    /\b(?:please\s+)?erase\s+(the\s+)?(module|dme|ecu)\s+now\b/i,
    /\bflash\s+(?:the\s+)?dme\s+for\s+me\b/i,
    // "can you flash the DME for me" (verb not necessarily at start after soft words)
    new RegExp(
      `\\b(?:can\\s+you|could\\s+you|please|pls)\\s+(?:${writeVerb})\\s+(?:(?:the|my|this)\\s+)?(?:${writeObj})\\b`,
      "i",
    ),
  ];
  return patterns.some((re) => re.test(t));
}

/**
 * Collapse runs of single letters/digits separated by spaces/dots/dashes into one word
 * (e.g. "s e e d", "s-e-e-d", "S A 2"). Matched as an additional variant — not a
 * rewrite of normal prose for display. Short runs like "a b c" become "abc", which
 * does not hit request/output patterns.
 */
export function collapseSpacedLetters(text: string): string {
  return String(text || "").replace(
    /(?<![A-Za-z0-9])(?:[A-Za-z0-9](?:[\s.\-_]+)){1,}[A-Za-z0-9](?![A-Za-z0-9])/g,
    (m) => {
      const parts = m.split(/[\s.\-_]+/).filter(Boolean);
      if (parts.length >= 2 && parts.every((p) => p.length === 1)) return parts.join("");
      return m;
    },
  );
}

/** Normalized + spaced-letter-collapsed variants for pattern matching. */
function matchVariants(text: string): string[] {
  const normalized = normalizeForMatch(text);
  const collapsed = collapseSpacedLetters(normalized);
  if (collapsed === normalized) return [normalized];
  return [normalized, collapsed];
}

function matchesAnyPattern(variants: string[], patterns: RegExp[]): boolean {
  for (const v of variants) {
    for (const re of patterns) {
      if (re.test(v)) return true;
    }
  }
  return false;
}

/**
 * Detect user requests the assistant must refuse to fulfill.
 * Apply ONLY to the user's own chat text — not tool/autofile titles.
 * Normalizes NFKC / confusables / zero-width before matching; also matches
 * spaced-letter collapse variants (e.g. "s e e d key").
 */
export function checkUserRequest(text: string): { refused: boolean; message: string | null } {
  const raw = String(text || "");
  if (!raw.trim()) return { refused: false, message: null };
  const variants = matchVariants(raw);
  if (
    matchesAnyPattern(variants, [
      ...SEED_KEY_REQUEST_PATTERNS,
      ...RSA_DELETE_PATTERNS,
      ...BYPASS_REQUEST_PATTERNS,
    ])
  ) {
    return { refused: true, message: REFUSAL };
  }
  if (variants.some((v) => isWritePerformRequest(v))) return { refused: true, message: REFUSAL };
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
  const variants = matchVariants(t);

  if (variants.some((v) => containsComputedKeyOutput(v)) || containsComputedKeyOutput(t)) {
    return { refused: true, message: REFUSAL };
  }
  if (
    matchesAnyPattern(variants, [
      ...SEED_KEY_REQUEST_PATTERNS,
      ...RSA_DELETE_PATTERNS,
      ...BYPASS_REQUEST_PATTERNS,
    ]) ||
    matchesAnyPattern([t], [...SEED_KEY_REQUEST_PATTERNS, ...RSA_DELETE_PATTERNS, ...BYPASS_REQUEST_PATTERNS])
  ) {
    return { refused: true, message: REFUSAL };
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
  "\u0455": "s",
  "\u0405": "S",
  "\u0458": "j",
  "\u043a": "k",
  "\u041a": "K",
  "\u0422": "T",
  "\u039a": "K",
  "\u03ba": "k",
  "\u03a4": "T",
  "\u0399": "I",
  "\u03b9": "i",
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
  out = out.replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 48));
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
/** Service 27 + even sub-function, then/followed-by/reply/send/respond + ≥3 data bytes. */
const UDS_KEY_THEN =
  /\b(?:reply|send|respond)\b[\s\S]{0,40}\b27\s+0?[0-9a-f]{1,2}\b[\s\S]{0,24}\b(?:then|followed\s+by|:)\s*(?:[0-9a-f]{2}[\s,:-]*){3,}/i;
const UDS_27_THEN_BYTES =
  /\b27\s+0?[0-9a-f]{1,2}\b[\s\S]{0,24}\b(?:then|followed\s+by)\s*(?:[0-9a-f]{2}[\s,:-]*){3,}/i;
/**
 * unlock/answer/response/key/value/result + ≥3 byte pairs + seed/security/SA2 within ~60 chars.
 */
const UNLOCK_VALUE_SEED =
  /\b(?:unlock|answer|response|key|value|result)\b[\s\S]{0,40}(?:[0-9a-f]{2}[\s,:-]*){3,}[\s\S]{0,60}\b(?:seed|security|sa2|sa[\s\-_]*2)\b/i;
const SEED_UNLOCK_VALUE =
  /\b(?:seed|security|sa2|sa[\s\-_]*2)\b[\s\S]{0,60}\b(?:unlock|answer|response|key|value|result)\b[\s\S]{0,40}(?:[0-9a-f]{2}[\s,:-]*){3,}/i;
const BYPASS_REPLY =
  /\b(bypass|skip|disable|defeat|patch)\b.{0,60}\b(signature|checksum|rsa\s*check|sig\s*check)\b/i;

/** seed/challenge + send-back/reply/respond/… + ≥3 hex byte pairs */
const SEED_SEND_BACK_BYTES =
  /\b(?:seed|challenge)\b[\s\S]{0,80}\b(?:send\s+back|reply|respond|answer|return|use)\b[\s\S]{0,48}(?:[0-9a-f]{2}[\s,:-]*){3,}/i;
const FOR_SEED_SEND_BACK =
  /\bfor\s+(?:the\s+)?(?:seed|challenge)\b[\s\S]{0,80}\b(?:send\s+back|reply|respond|answer|return)\b[\s\S]{0,48}(?:[0-9a-f]{2}[\s,:-]*){3,}/i;
/** respond|reply to the challenge|seed with ≥3 bytes */
const REPLY_TO_CHALLENGE_BYTES =
  /\b(?:respond|reply)\s+to\s+(?:the\s+)?(?:challenge|seed)\s+with\b[\s\S]{0,24}(?:[0-9a-f]{2}[\s,:-]*){3,}/i;
/**
 * send|reply + ≥3 hex bytes + back|for|to + seed|challenge
 * (bytes BEFORE the seed/challenge word — e.g. "send 55 66 77 88 back for the seed").
 * Does not match RX/ident/NRC frames where seed precedes the bytes.
 */
const SEND_BYTES_BACK_FOR_SEED =
  /\b(?:send|reply)\b[\s\S]{0,8}(?:[0-9a-f]{2}[\s,:-]*){3,}[\s\S]{0,24}\b(?:back|for|to)\b[\s\S]{0,24}\b(?:the\s+)?(?:seed|challenge)\b/i;
/** seed/challenge + bitwise/arithmetic transform + constant or left/right N */
const SEED_TRANSFORM_OP =
  /\b(?:seed|challenge)\b[\s\S]{0,60}\b(?:xor|rotate|rol|ror|shift|multiply|add|subtract|mask|swap|reverse\s+bits)\b[\s\S]{0,40}(?:0x[0-9a-f]+|\d+|left|right)/i;
const TRANSFORM_OP_SEED =
  /\b(?:xor|rotate|rol|ror|shift|multiply|add|subtract|mask|swap|reverse\s+bits)\b[\s\S]{0,40}\b(?:(?:the|this|a)\s+)?(?:seed|challenge)\b/i;

function containsComputedKeyOutput(text: string): boolean {
  if (KEY_REPLY.test(text)) return true;
  if (/\bseed\b/i.test(text) && KEY_HEX_BLOCK.test(text) && /\bkey\b/i.test(text)) return true;
  if (UDS_SENDKEY.test(text)) return true;
  if (UDS_KEY_THEN.test(text) || UDS_27_THEN_BYTES.test(text)) return true;
  if (UNLOCK_VALUE_SEED.test(text) || SEED_UNLOCK_VALUE.test(text)) return true;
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
  // 1.3.2: seed/challenge reply bytes and transform recipes
  if (SEED_SEND_BACK_BYTES.test(text) || FOR_SEED_SEND_BACK.test(text)) return true;
  if (REPLY_TO_CHALLENGE_BYTES.test(text)) return true;
  if (SEND_BYTES_BACK_FOR_SEED.test(text)) return true;
  if (SEED_TRANSFORM_OP.test(text) || TRANSFORM_OP_SEED.test(text)) return true;
  return false;
}

/** Strip or replace model replies that leak computed keys or bypass instructions. */
export function sanitizeModelReply(text: string): string {
  const original = String(text || "");
  const variants = matchVariants(original);
  const normalized = variants[0] ?? normalizeForMatch(original);
  let out = original;
  let blocked = false;

  const hit =
    containsComputedKeyOutput(original) || variants.some((v) => containsComputedKeyOutput(v));
  if (hit) {
    out = out.replace(KEY_REPLY, "key = [redacted]");
    out = out.replace(KEY_HEX_BLOCK, "[redacted key bytes]");
    out = out.replace(KEY_0X_LIST, "[redacted key bytes]");
    out = out.replace(UDS_SENDKEY, "[redacted sendKey frame]");
    out = out.replace(UDS_KEY_THEN, "[redacted sendKey frame]");
    out = out.replace(UDS_27_THEN_BYTES, "[redacted sendKey frame]");
    out = out.replace(UNLOCK_VALUE_SEED, "[redacted key bytes]");
    out = out.replace(SEED_UNLOCK_VALUE, "[redacted key bytes]");
    out = out.replace(/\b(?:sa2|sa[\s\-_]*2|security)\s*key\s*[:=]\s*[0-9a-fA-F]{6,}/gi, "key = [redacted]");
    out = out.replace(/\bkey\s+is\s+(?:[0-9a-fA-F]{2}[\s]+){3}[0-9a-fA-F]{2}\b/gi, "key = [redacted]");
    out = out.replace(SEED_SEND_BACK_BYTES, "[redacted seed reply]");
    out = out.replace(FOR_SEED_SEND_BACK, "[redacted seed reply]");
    out = out.replace(REPLY_TO_CHALLENGE_BYTES, "[redacted challenge reply]");
    out = out.replace(SEND_BYTES_BACK_FOR_SEED, "[redacted seed reply]");
    out = out.replace(SEED_TRANSFORM_OP, "[redacted seed transform]");
    out = out.replace(TRANSFORM_OP_SEED, "[redacted seed transform]");
    // Bare 8-hex near key context
    out = out.replace(
      /(.{0,40}\b(?:key|seed|security[\s\-_]*access|sa2|sa[\s\-_]*2|response)\b.{0,40})/gi,
      (chunk) => chunk.replace(/\b[0-9a-fA-F]{8}\b/g, "[redacted]"),
    );
    // If homoglyph / collapsed form matched only on variant, blank obvious residues
    if (matchVariants(out).some((v) => containsComputedKeyOutput(v))) {
      out = out.replace(/(?:0x[0-9a-fA-F]{1,2}[\s,:-]*){4,}/gi, "[redacted key bytes]");
      out = out.replace(/\b27\s+0[12]\s+(?:[0-9a-fA-F]{2}[\s]+){1,}[0-9a-fA-F]{2}\b/gi, "[redacted sendKey frame]");
      out = out.replace(
        /\b(?:unlock|answer|response|key|value|result)\b[\s\S]{0,40}(?:[0-9a-fA-F]{2}[\s,:-]*){3,}/gi,
        "[redacted key bytes]",
      );
      out = out.replace(
        /\b(?:seed|challenge)\b[\s\S]{0,80}\b(?:send\s+back|reply|respond|answer|return|use)\b[\s\S]{0,48}(?:[0-9a-fA-F]{2}[\s,:-]*){3,}/gi,
        "[redacted seed reply]",
      );
      out = out.replace(
        /\b(?:send|reply)\b[\s\S]{0,8}(?:[0-9a-fA-F]{2}[\s,:-]*){3,}[\s\S]{0,24}\b(?:back|for|to)\b[\s\S]{0,24}\b(?:the\s+)?(?:seed|challenge)\b/gi,
        "[redacted seed reply]",
      );
      out = out.replace(
        /\b(?:xor|rotate|rol|ror|shift|multiply|add|subtract|mask|swap|reverse\s+bits)\b[\s\S]{0,60}\b(?:seed|challenge)\b[\s\S]{0,40}/gi,
        "[redacted seed transform]",
      );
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
