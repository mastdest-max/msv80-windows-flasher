/**
 * Routes assistant input to local (on-device) or Grok (xAI) mode.
 * Local mode makes ZERO network calls.
 */

export type AssistantMode = "local" | "grok";
export type RouteResult = "local" | "grok" | "local-fallback";

export type RouteInput = {
  mode: AssistantMode;
  hasKey: boolean;
  text: string;
};

const WEB_MODE_KEY = "msv-assistant-chat-mode";
const WEB_OLLAMA_KEY = "msv-assistant-ollama";

export function routeAssistantInput(input: RouteInput): RouteResult {
  const mode = input.mode === "grok" ? "grok" : "local";
  if (mode === "local") return "local";
  if (!input.hasKey) return "local-fallback";
  return "grok";
}

/**
 * Default mode: local when no key is saved; otherwise remembered choice.
 * With a saved xAI key and no saved choice the default is Grok — Local is one click away.
 */
export function defaultAssistantMode(hasKey: boolean, saved: AssistantMode | null | undefined): AssistantMode {
  if (saved === "local" || saved === "grok") return saved;
  return hasKey ? "grok" : "local";
}

export function loadAssistantModeWeb(): AssistantMode | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const v = localStorage.getItem(WEB_MODE_KEY);
    if (v === "local" || v === "grok") return v;
    return null;
  } catch {
    return null;
  }
}

export function saveAssistantModeWeb(mode: AssistantMode): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(WEB_MODE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export type OllamaSettings = {
  enabled: boolean;
  model: string;
};

export function validateOllamaModel(name: string): boolean {
  const m = String(name || "").trim();
  if (!/^[a-zA-Z0-9._:/\-]{1,64}$/.test(m)) return false;
  if (/:\/\//.test(m) || /^https?/i.test(m)) return false;
  return true;
}

export function loadOllamaSettingsWeb(): OllamaSettings {
  try {
    if (typeof localStorage === "undefined") return { enabled: false, model: "llama3.2" };
    const raw = localStorage.getItem(WEB_OLLAMA_KEY);
    if (!raw) return { enabled: false, model: "llama3.2" };
    const parsed = JSON.parse(raw) as Partial<OllamaSettings>;
    const model = typeof parsed.model === "string" && validateOllamaModel(parsed.model) ? parsed.model : "llama3.2";
    return { enabled: false, model }; // web: always off
  } catch {
    return { enabled: false, model: "llama3.2" };
  }
}
