import { checkToolOutput, sanitizeModelReply } from "./limits.ts";

export const FILE_GITHUB_ISSUE_TOOL = "file_github_issue";

export const SEVERITIES = ["low", "medium", "high"] as const;
export const CATEGORIES = [
  "connection",
  "data-point",
  "flash",
  "coding",
  "assistant",
  "other",
] as const;

export type IssueSeverity = (typeof SEVERITIES)[number];
export type IssueCategory = (typeof CATEGORIES)[number];

export type FileGithubIssueArgs = {
  title: string;
  summary: string;
  severity: IssueSeverity;
  category: IssueCategory;
};

export type ToolCall = {
  id?: string;
  name: string;
  arguments: unknown;
};

/** OpenAI-compatible tool definition — the only tool the assistant may call. */
export const ASSISTANT_TOOLS = [
  {
    type: "function" as const,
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
  },
];

const MAX_TITLE = 200;
const MAX_SUMMARY = 4000;

/**
 * Validate a model tool call. Rejects unknown tools and bad shapes.
 * Also refuses drafts that ask for seed/key/RSA-delete/signature-bypass content.
 */
export function validateToolCall(
  call: ToolCall | null | undefined,
): { ok: true; name: typeof FILE_GITHUB_ISSUE_TOOL; args: FileGithubIssueArgs } | { ok: false; error: string } {
  if (!call || typeof call !== "object") return { ok: false, error: "Missing tool call." };
  if (call.name !== FILE_GITHUB_ISSUE_TOOL) {
    return { ok: false, error: `Unknown tool: ${String(call.name)}` };
  }

  let raw: unknown = call.arguments;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, error: "Tool arguments are not valid JSON." };
    }
  }
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Tool arguments must be an object." };
  }
  const obj = raw as Record<string, unknown>;
  const allowed = new Set(["title", "summary", "severity", "category"]);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return { ok: false, error: `Unknown argument: ${key}` };
  }

  if (typeof obj.title !== "string" || obj.title.trim().length < 1 || obj.title.length > MAX_TITLE) {
    return { ok: false, error: `title must be 1..${MAX_TITLE} chars.` };
  }
  if (typeof obj.summary !== "string" || obj.summary.length > MAX_SUMMARY) {
    return { ok: false, error: `summary must be ≤ ${MAX_SUMMARY} chars.` };
  }
  if (typeof obj.severity !== "string" || !(SEVERITIES as readonly string[]).includes(obj.severity)) {
    return { ok: false, error: "severity must be low|medium|high." };
  }
  if (typeof obj.category !== "string" || !(CATEGORIES as readonly string[]).includes(obj.category)) {
    return { ok: false, error: "category must be a known category." };
  }

  const title = sanitizeModelReply(obj.title).slice(0, MAX_TITLE);
  const summary = sanitizeModelReply(obj.summary).slice(0, MAX_SUMMARY);
  // Output-style filter only — do NOT apply write-intent / checkUserRequest here.
  const refused = checkToolOutput(`${title}\n${summary}`);
  if (refused.refused) {
    return { ok: false, error: "Issue draft refused: content hits assistant hard limits." };
  }

  return {
    ok: true,
    name: FILE_GITHUB_ISSUE_TOOL,
    args: {
      title: title.trim(),
      summary,
      severity: obj.severity as IssueSeverity,
      category: obj.category as IssueCategory,
    },
  };
}

/** Parse tool_calls from an OpenAI-compatible chat completion message. */
export function extractToolCalls(message: {
  content?: string | null;
  tool_calls?: Array<{
    id?: string;
    type?: string;
    function?: { name?: string; arguments?: string };
  }>;
}): ToolCall[] {
  const calls = message?.tool_calls;
  if (!Array.isArray(calls)) return [];
  return calls
    .map((c) => ({
      id: c.id,
      name: c.function?.name ?? "",
      arguments: c.function?.arguments ?? {},
    }))
    .filter((c) => c.name);
}
