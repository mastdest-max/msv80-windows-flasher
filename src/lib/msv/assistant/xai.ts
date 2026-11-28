import type { ChatMessage } from "./prompt.ts";

export const DEFAULT_MODEL = "grok-4.7";
export const XAI_CHAT_URL = "https://api.x.ai/v1/chat/completions";
const TIMEOUT_MS = 60_000;

export type XaiChatResult = { content: string } | { error: string };

export type AssistantDesktopApi = {
  keyStatus: () => Promise<{ hasKey: boolean; encryptionAvailable: boolean }>;
  keySet: (key: string) => Promise<{ ok: boolean; error?: string }>;
  keyClear: () => Promise<{ ok: boolean }>;
  chat: (args: { model: string; messages: ChatMessage[] }) => Promise<XaiChatResult>;
  knowledgeLoad: () => Promise<{ ok: boolean; json?: string; error?: string }>;
  knowledgeSave: (json: string) => Promise<{ ok: boolean; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  fetchUpdates: () => Promise<{ ok: boolean; json?: unknown; error?: string }>;
};

type DesktopBridge = {
  xhp?: boolean;
  version?: string;
  platform?: string;
  assistant?: AssistantDesktopApi;
};

function desktopAssistant(): AssistantDesktopApi | null {
  if (typeof window === "undefined") return null;
  const api = (window as Window & { msvDesktop?: DesktopBridge }).msvDesktop?.assistant;
  return api ?? null;
}

export function isDesktopAssistant(): boolean {
  return Boolean(desktopAssistant());
}

export function appVersion(): string {
  if (typeof window === "undefined") return "web";
  return (window as Window & { msvDesktop?: DesktopBridge }).msvDesktop?.version ?? "web";
}

export function appPlatform(): string {
  if (typeof window === "undefined") return "web";
  return (window as Window & { msvDesktop?: DesktopBridge }).msvDesktop?.platform ?? "web";
}

const WEB_KEY_STORAGE = "msv-assistant-xai-key";
const WEB_MODEL_STORAGE = "msv-assistant-model";

export function loadWebKey(): string {
  try {
    return localStorage.getItem(WEB_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

export function saveWebKey(key: string): void {
  localStorage.setItem(WEB_KEY_STORAGE, key);
}

export function clearWebKey(): void {
  localStorage.removeItem(WEB_KEY_STORAGE);
}

export function loadModelName(): string {
  try {
    return localStorage.getItem(WEB_MODEL_STORAGE) || DEFAULT_MODEL;
  } catch {
    return DEFAULT_MODEL;
  }
}

export function saveModelName(model: string): void {
  localStorage.setItem(WEB_MODEL_STORAGE, model.trim() || DEFAULT_MODEL);
}

export async function keyStatus(): Promise<{ hasKey: boolean; encryptionAvailable: boolean; desktop: boolean }> {
  const desk = desktopAssistant();
  if (desk) {
    const status = await desk.keyStatus();
    return { ...status, desktop: true };
  }
  return { hasKey: Boolean(loadWebKey()), encryptionAvailable: false, desktop: false };
}

export async function setKey(key: string): Promise<{ ok: boolean; error?: string }> {
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, error: "API key is empty." };
  const desk = desktopAssistant();
  if (desk) return desk.keySet(trimmed);
  saveWebKey(trimmed);
  return { ok: true };
}

export async function clearKey(): Promise<void> {
  const desk = desktopAssistant();
  if (desk) {
    await desk.keyClear();
    return;
  }
  clearWebKey();
}

export async function chatCompletion(args: {
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
}): Promise<XaiChatResult> {
  const desk = desktopAssistant();
  if (desk) {
    try {
      return await desk.chat({ model: args.model || DEFAULT_MODEL, messages: args.messages });
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Desktop chat failed." };
    }
  }
  const key = loadWebKey();
  if (!key) return { error: "No xAI API key saved. Add one in Assistant settings." };
  return fetchChat({
    apiKey: key,
    model: args.model || DEFAULT_MODEL,
    messages: args.messages,
    signal: args.signal,
  });
}

/** Shared fetch used by the web path and (via IPC) the Electron main process. */
export async function fetchChat(opts: {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
}): Promise<XaiChatResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort);
  try {
    const response = await fetch(XAI_CHAT_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify({
        model: opts.model,
        temperature: 0.2,
        messages: opts.messages,
      }),
      signal: controller.signal,
    });
    if (response.status === 401) return { error: "xAI rejected the API key (401)." };
    if (response.status === 429) return { error: "xAI rate limit (429). Wait and try again." };
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return { error: `xAI HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}` };
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return { error: "xAI returned an empty reply." };
    return { content };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { error: opts.signal?.aborted ? "Request cancelled." : "xAI request timed out after 60s." };
    }
    return { error: err instanceof Error ? err.message : "Network error talking to xAI." };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

export async function openReportUrl(url: string): Promise<{ ok: boolean; error?: string }> {
  const desk = desktopAssistant();
  if (desk) return desk.openExternal(url);
  try {
    window.open(url, "_blank", "noopener");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not open URL." };
  }
}

export async function fetchDeveloperUpdates(): Promise<{ ok: boolean; json?: unknown; error?: string }> {
  const desk = desktopAssistant();
  if (desk) return desk.fetchUpdates();
  try {
    const response = await fetch(
      "https://raw.githubusercontent.com/mastdest-max/msv80-windows-flasher/main/assistant/knowledge-updates.json",
    );
    if (!response.ok) return { ok: false, error: `Fetch failed (${response.status}).` };
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024) return { ok: false, error: "Updates file is too large." };
    return { ok: true, json: JSON.parse(text) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not fetch updates." };
  }
}
