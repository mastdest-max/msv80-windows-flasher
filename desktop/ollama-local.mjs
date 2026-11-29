/**
 * Optional local Ollama rephrase — desktop only, OFF by default.
 * Host is hard-coded; the renderer cannot supply a URL.
 * Output is display text only and must never be parsed into commands.
 */

export const OLLAMA_HOST = "http://127.0.0.1:11434";
export const OLLAMA_TIMEOUT_MS = 30_000;
export const OLLAMA_MAX_RESPONSE = 64 * 1024;

const MODEL_RE = /^[a-zA-Z0-9._:/\-]{1,64}$/;

/** @param {string} model */
export function validateOllamaModel(model) {
  const m = String(model || "").trim();
  if (!MODEL_RE.test(m)) return false;
  // Renderer must never supply a URL; reject anything that looks like one.
  if (/:\/\//.test(m) || /^https?/i.test(m)) return false;
  return true;
}

/**
 * Strip VIN-like tokens and secrets from facts before sending to Ollama.
 * @param {string} facts
 * @param {(s: string) => string} [redact]
 */
export function prepareOllamaFacts(facts, redact) {
  let text = String(facts || "");
  if (typeof redact === "function") text = redact(text);
  // Extra VIN exclusion even if redact missed
  text = text.replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, "this car");
  return text.slice(0, 16_000);
}

/**
 * @param {{ model: string, facts: string, fetchImpl?: typeof fetch, redact?: (s: string) => string }} args
 * @returns {Promise<{ ok: true, text: string } | { ok: false, error: string }>}
 */
export async function rephraseWithOllama(args) {
  const model = String(args.model || "").trim();
  if (!validateOllamaModel(model)) {
    return { ok: false, error: "Invalid Ollama model name." };
  }
  const facts = prepareOllamaFacts(args.facts, args.redact);
  const prompt =
    "You are sitting inside a local car reader on this PC. Rephrase the facts below in plain shop language. Use only these facts. Do not invent measurements, parts, or procedures. Do not suggest clearing codes, coding, security access, or programming the DME.\n\n" +
    facts;
  const body = JSON.stringify({ model, prompt, stream: false });
  const fetchImpl = args.fetchImpl || fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), OLLAMA_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${OLLAMA_HOST}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: ctrl.signal,
    });
    const raw = await res.text();
    const clipped = raw.length > OLLAMA_MAX_RESPONSE ? raw.slice(0, OLLAMA_MAX_RESPONSE) : raw;
    if (!res.ok) {
      return { ok: false, error: `local model returned ${res.status}` };
    }
    let parsed;
    try {
      parsed = JSON.parse(clipped);
    } catch {
      return { ok: false, error: "local model returned non-JSON" };
    }
    const text = typeof parsed.response === "string" ? parsed.response.trim() : "";
    if (!text) return { ok: false, error: "empty rephrase" };
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Ollama request failed" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe whether Ollama is listening on the pinned host.
 * When disabled, skip the network probe entirely (reachable: null).
 * @param {{ fetchImpl?: typeof fetch, enabled?: boolean }} [opts]
 */
export async function ollamaStatus(opts = {}) {
  const enabled = opts.enabled === true;
  if (!enabled) {
    return { ok: true, available: false, enabled: false, reachable: null, host: OLLAMA_HOST };
  }
  const fetchImpl = opts.fetchImpl || fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  try {
    const res = await fetchImpl(`${OLLAMA_HOST}/api/tags`, { signal: ctrl.signal });
    return { ok: true, available: res.ok, enabled: true, reachable: res.ok, host: OLLAMA_HOST };
  } catch {
    return { ok: true, available: false, enabled: true, reachable: false, host: OLLAMA_HOST };
  } finally {
    clearTimeout(timer);
  }
}
