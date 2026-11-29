/**
 * Pure helpers for assistant:chat main-process sanitization (testable without Electron).
 */

import { SYSTEM_PROMPT } from "./assistant-prompt.mjs";
import { CATEGORIES, SEVERITIES, redactForIssue } from "./github-issues.mjs";

export const DEFAULT_CHAT_MODEL = "grok-4.7";
export const MODEL_RE = /^grok-[a-z0-9.\-]+$/;
export const MAX_CHAT_MESSAGES = 40;
export const MAX_CHAT_CHARS = 60_000;
export const FILE_GITHUB_ISSUE_TOOL = "file_github_issue";

/** Pinned tool schema — main never forwards the renderer's tool object. */
export const PINNED_FILE_ISSUE_TOOL = Object.freeze({
  type: "function",
  function: {
    name: FILE_GITHUB_ISSUE_TOOL,
    description:
      "Draft a developer GitHub issue for a repeated app/protocol bug (connection failure, timeout, frozen/implausible channel, unexpected exception). The app attaches the diagnostic report. Never include keys, tokens, VINs, or personal paths. Call at most once per reply.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title", "summary", "severity", "category"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 200 },
        summary: { type: "string", maxLength: 4000 },
        severity: { type: "string", enum: [...SEVERITIES] },
        category: { type: "string", enum: [...CATEGORIES] },
      },
    },
  },
});

/**
 * Sanitize renderer chat args for the xAI request.
 * @param {unknown} args
 * @returns {{ ok: true, model: string, messages: Array<{role:string,content:string}>, tools?: typeof PINNED_FILE_ISSUE_TOOL[] } | { ok: false, error: string }}
 */
export function sanitizeChatRequest(args) {
  const obj = args && typeof args === "object" && !Array.isArray(args) ? /** @type {Record<string, unknown>} */ (args) : {};
  const rawModel = typeof obj.model === "string" ? obj.model.trim() : "";
  const model = MODEL_RE.test(rawModel) ? rawModel : DEFAULT_CHAT_MODEL;

  const rawMessages = Array.isArray(obj.messages) ? obj.messages : [];
  /** @type {Array<{ role: string, content: string }>} */
  const filtered = [];
  let totalChars = SYSTEM_PROMPT.length;
  for (const msg of rawMessages) {
    if (!msg || typeof msg !== "object") continue;
    const role = /** @type {any} */ (msg).role;
    // Drop system (and any other) roles from renderer — main pins the system prompt.
    if (role !== "user" && role !== "assistant") continue;
    if (typeof /** @type {any} */ (msg).content !== "string") continue;
    const content = redactForIssue(/** @type {any} */ (msg).content);
    if (filtered.length >= MAX_CHAT_MESSAGES) break;
    if (totalChars + content.length > MAX_CHAT_CHARS) {
      const room = MAX_CHAT_CHARS - totalChars;
      if (room <= 0) break;
      filtered.push({ role, content: content.slice(0, room) });
      totalChars += room;
      break;
    }
    filtered.push({ role, content });
    totalChars += content.length;
  }

  if (filtered.length === 0) {
    return { ok: false, error: "No messages to send." };
  }

  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...filtered];

  // Renderer tools array is an on/off flag only — never forward its schema.
  let tools;
  if (Array.isArray(obj.tools) && obj.tools.length > 0) {
    tools = [PINNED_FILE_ISSUE_TOOL];
  }

  return { ok: true, model, messages, tools };
}

/**
 * Only return file_github_issue tool calls whose arguments parse to an object.
 * @param {unknown} toolCalls
 */
export function filterToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  /** @type {Array<{ id?: string, name: string, arguments: Record<string, unknown> }>} */
  const out = [];
  for (const c of toolCalls) {
    if (!c || typeof c !== "object") continue;
    const name =
      /** @type {any} */ (c).name ||
      (/** @type {any} */ (c).function && /** @type {any} */ (c).function.name) ||
      "";
    if (name !== FILE_GITHUB_ISSUE_TOOL) continue;
    let args =
      /** @type {any} */ (c).arguments != null
        ? /** @type {any} */ (c).arguments
        : /** @type {any} */ (c).function && /** @type {any} */ (c).function.arguments != null
          ? /** @type {any} */ (c).function.arguments
          : {};
    if (typeof args === "string") {
      try {
        args = JSON.parse(args);
      } catch {
        continue;
      }
    }
    if (args == null || typeof args !== "object" || Array.isArray(args)) continue;
    out.push({
      id: /** @type {any} */ (c).id,
      name: FILE_GITHUB_ISSUE_TOOL,
      arguments: args,
    });
  }
  return out;
}
