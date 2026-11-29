import type { ChatMessage } from "./prompt.ts";
import { ASSISTANT_TOOLS, extractToolCalls, type ToolCall } from "./tools.ts";

export const DEFAULT_MODEL = "grok-4.7";
export const XAI_CHAT_URL = "https://api.x.ai/v1/chat/completions";
const TIMEOUT_MS = 60_000;

export type XaiChatResult =
  | { content: string; toolCalls?: ToolCall[] }
  | { error: string };

export type GithubFileMode = "off" | "ask" | "auto";

export type NewIssueLimit = 10 | 25 | 50 | 100 | 250 | null;

export type GithubStatus = {
  hasToken: boolean;
  encryptionAvailable: boolean;
  mode?: GithubFileMode;
  /** limit is null when Unlimited */
  today?: { filed: number; limit: number | null };
  queued?: number;
  repo?: string;
  pause?: { status: string; resumeAt: number } | null;
};

export type FileIssueInput = {
  title: string;
  summary: string;
  severity: string;
  category: string;
  body: string;
  initiatedBy: "user" | "assistant";
  fingerprint: string;
  occurrenceCount?: number;
  firstSeen?: number | null;
  lastSeen?: number | null;
  frames?: string[];
  attachFullCapture?: boolean;
  fullCapture?: string;
  userConfirmed?: boolean;
  /** When true, only comment on an open issue — never create. */
  commentOnly?: boolean;
};

export type FileIssueResult = {
  ok: boolean;
  status:
    | "created"
    | "commented"
    | "batched"
    | "queued"
    | "rate-limited"
    | "paused-safety"
    | "duplicate-cooldown"
    | "mode-off"
    | "needs-confirmation"
    | "error";
  number?: number;
  url?: string;
  error?: string;
  occurrenceCount?: number;
  resumeAt?: number;
  /** Tagged so exception autofile can ignore persist/fileIssue failures. */
  origin?: "persist" | "fileIssue" | string;
};

export type IssueHistoryEntry = {
  at: number;
  title: string;
  status: string;
  number?: number;
  url?: string;
  category?: string;
  initiatedBy?: string;
  occurrenceCount?: number;
};

export type AssistantDesktopApi = {
  keyStatus: () => Promise<{ hasKey: boolean; encryptionAvailable: boolean }>;
  keySet: (key: string) => Promise<{ ok: boolean; error?: string }>;
  keyClear: () => Promise<{ ok: boolean }>;
  chat: (args: {
    model: string;
    messages: ChatMessage[];
    tools?: unknown;
  }) => Promise<XaiChatResult>;
  knowledgeLoad: () => Promise<{ ok: boolean; json?: string; error?: string }>;
  knowledgeSave: (json: string) => Promise<{ ok: boolean; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  fetchUpdates: () => Promise<{ ok: boolean; json?: unknown; error?: string }>;
  githubStatus: () => Promise<GithubStatus>;
  githubSetToken: (token: string) => Promise<{ ok: boolean; repoAccess?: boolean; error?: string }>;
  githubClearToken: () => Promise<{ ok: boolean }>;
  fileIssue: (input: FileIssueInput | Record<string, unknown>) => Promise<FileIssueResult>;
  githubHistory: () => Promise<IssueHistoryEntry[]>;
  githubFlushQueue: () => Promise<{ ok: boolean; flushed?: number; error?: string }>;
  githubSetMode: (mode: GithubFileMode) => Promise<{ ok: boolean; mode?: GithubFileMode; error?: string }>;
  githubSetLimit: (limit: NewIssueLimit) => Promise<{ ok: boolean; limit?: NewIssueLimit; error?: string }>;
  chatModeGet?: () => Promise<{ mode: "local" | "grok" | null }>;
  chatModeSet?: (mode: "local" | "grok") => Promise<{ ok: boolean; mode?: "local" | "grok"; error?: string }>;
  ollamaStatus?: (opts?: { check?: boolean }) => Promise<{
    ok: boolean;
    available?: boolean;
    enabled?: boolean;
    reachable?: boolean | null;
    model?: string;
    host?: string;
    error?: string;
  }>;
  ollamaSet?: (opts: { enabled: boolean; model?: string }) => Promise<{ ok: boolean; enabled?: boolean; model?: string; error?: string }>;
  ollamaRephrase?: (args: { facts: string }) => Promise<{ ok: boolean; text?: string; error?: string }>;
  suggestionSave?: (ask: string) => Promise<{ ok: boolean; path?: string; name?: string; error?: string }>;
  suggestionOpenFolder?: () => Promise<{ ok: boolean; path?: string; error?: string }>;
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
const WEB_GITHUB_MODE = "msv-assistant-github-mode";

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

export function loadWebGithubMode(): GithubFileMode {
  try {
    const v = localStorage.getItem(WEB_GITHUB_MODE);
    if (v === "off" || v === "ask" || v === "auto") return v;
  } catch {
    /* ignore */
  }
  return "ask";
}

export function saveWebGithubMode(mode: GithubFileMode): void {
  localStorage.setItem(WEB_GITHUB_MODE, mode);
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
  tools?: boolean;
}): Promise<XaiChatResult> {
  const tools = args.tools === false ? undefined : ASSISTANT_TOOLS;
  const desk = desktopAssistant();
  if (desk) {
    try {
      return await desk.chat({
        model: args.model || DEFAULT_MODEL,
        messages: args.messages,
        tools,
      });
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
    tools,
  });
}

/** Shared fetch used by the web path and (via IPC) the Electron main process. */
export async function fetchChat(opts: {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  tools?: unknown;
}): Promise<XaiChatResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort);
  try {
    const body: Record<string, unknown> = {
      model: opts.model,
      temperature: 0.2,
      messages: opts.messages,
    };
    if (opts.tools) {
      body.tools = opts.tools;
      body.tool_choice = "auto";
    }
    const response = await fetch(XAI_CHAT_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (response.status === 401) return { error: "xAI rejected the API key (401)." };
    if (response.status === 429) return { error: "xAI rate limit (429). Wait and try again." };
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return { error: `xAI HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}` };
    }
    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id?: string;
            type?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };
    const message = data.choices?.[0]?.message;
    if (!message) return { error: "xAI returned an empty reply." };
    const toolCalls = extractToolCalls(message);
    const content = message.content ? String(message.content) : "";
    if (!content && toolCalls.length === 0) return { error: "xAI returned an empty reply." };
    return { content, toolCalls: toolCalls.length ? toolCalls : undefined };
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

export async function githubStatus(): Promise<GithubStatus & { desktop: boolean }> {
  const desk = desktopAssistant();
  if (desk?.githubStatus) {
    const status = await desk.githubStatus();
    return { ...status, desktop: true };
  }
  return {
    hasToken: false,
    encryptionAvailable: false,
    mode: loadWebGithubMode(),
    today: { filed: 0, limit: 50 },
    queued: 0,
    repo: "mastdest-max/msv80-windows-flasher",
    desktop: false,
    pause: null,
  };
}

export async function githubSetToken(token: string): Promise<{ ok: boolean; repoAccess?: boolean; error?: string }> {
  const desk = desktopAssistant();
  if (!desk?.githubSetToken) {
    return { ok: false, error: "Direct filing is available in the desktop app." };
  }
  return desk.githubSetToken(token);
}

export async function githubClearToken(): Promise<{ ok: boolean }> {
  const desk = desktopAssistant();
  if (!desk?.githubClearToken) return { ok: false };
  return desk.githubClearToken();
}

export async function fileIssue(input: FileIssueInput | Record<string, unknown>): Promise<FileIssueResult> {
  const desk = desktopAssistant();
  if (!desk?.fileIssue) {
    return { ok: false, status: "error", error: "Direct filing is available in the desktop app." };
  }
  return desk.fileIssue(input);
}

export async function githubHistory(): Promise<IssueHistoryEntry[]> {
  const desk = desktopAssistant();
  if (!desk?.githubHistory) return [];
  return desk.githubHistory();
}

export async function githubFlushQueue(): Promise<{ ok: boolean; flushed?: number; error?: string }> {
  const desk = desktopAssistant();
  if (!desk?.githubFlushQueue) return { ok: false, error: "Direct filing is available in the desktop app." };
  return desk.githubFlushQueue();
}

export async function githubSetMode(mode: GithubFileMode): Promise<{ ok: boolean; mode?: GithubFileMode; error?: string }> {
  const desk = desktopAssistant();
  if (desk?.githubSetMode) return desk.githubSetMode(mode);
  saveWebGithubMode(mode);
  return { ok: true, mode };
}

export async function githubGetMode(): Promise<GithubFileMode> {
  const status = await githubStatus();
  return status.mode ?? "ask";
}

export async function githubSetLimit(
  limit: NewIssueLimit,
): Promise<{ ok: boolean; limit?: NewIssueLimit; error?: string }> {
  const desk = desktopAssistant();
  if (!desk?.githubSetLimit) {
    return { ok: false, error: "Direct filing is available in the desktop app." };
  }
  return desk.githubSetLimit(limit);
}

export async function loadChatMode(): Promise<"local" | "grok" | null> {
  const desk = desktopAssistant();
  if (desk?.chatModeGet) {
    const result = await desk.chatModeGet();
    return result.mode ?? null;
  }
  try {
    const v = localStorage.getItem("msv-assistant-chat-mode");
    if (v === "local" || v === "grok") return v;
  } catch {
    /* ignore */
  }
  return null;
}

export async function saveChatMode(mode: "local" | "grok"): Promise<void> {
  const desk = desktopAssistant();
  if (desk?.chatModeSet) {
    await desk.chatModeSet(mode);
    return;
  }
  try {
    localStorage.setItem("msv-assistant-chat-mode", mode);
  } catch {
    /* ignore */
  }
}

export async function getOllamaStatus(opts?: { check?: boolean }): Promise<{
  available: boolean;
  enabled: boolean;
  reachable: boolean | null;
  model: string;
  host?: string;
  webUnavailable?: boolean;
}> {
  const desk = desktopAssistant();
  if (!desk?.ollamaStatus) {
    return { available: false, enabled: false, reachable: null, model: "llama3.2", webUnavailable: true };
  }
  const s = await desk.ollamaStatus(opts);
  return {
    available: Boolean(s.available),
    enabled: Boolean(s.enabled),
    reachable: s.reachable === undefined ? (s.available ? true : null) : s.reachable ?? null,
    model: s.model || "llama3.2",
    host: s.host,
  };
}

export async function setOllamaSettings(opts: { enabled: boolean; model?: string }): Promise<{ ok: boolean; error?: string }> {
  const desk = desktopAssistant();
  if (!desk?.ollamaSet) return { ok: false, error: "Ollama is only available in the desktop app (127.0.0.1:11434)." };
  return desk.ollamaSet(opts);
}

export async function ollamaRephrase(facts: string): Promise<string | null> {
  const desk = desktopAssistant();
  if (!desk?.ollamaRephrase) return null;
  const result = await desk.ollamaRephrase({ facts });
  if (result.ok && result.text) return result.text;
  return null;
}

export async function saveSuggestionNote(ask: string): Promise<{ ok: boolean; path?: string; error?: string }> {
  const desk = desktopAssistant();
  if (!desk?.suggestionSave) return { ok: false, error: "web" };
  return desk.suggestionSave(ask);
}

export async function openSuggestionsFolder(): Promise<{ ok: boolean; error?: string }> {
  const desk = desktopAssistant();
  if (!desk?.suggestionOpenFolder) return { ok: false, error: "Desktop only." };
  return desk.suggestionOpenFolder();
}
