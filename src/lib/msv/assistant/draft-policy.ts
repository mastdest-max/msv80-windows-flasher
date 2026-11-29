/**
 * Pure decision logic for assistant/autofile issue drafts.
 * Renderer keeps per-fingerprint state; this module decides the next action.
 */

export type FilingMode = "off" | "ask" | "auto";
export type FingerprintDecision = "unknown" | "pending" | "approved" | "declined";
export type DraftInitiator = "user" | "assistant";

export type DraftAction =
  | "drop"
  | "show-draft"
  | "aggregate-into-pending-draft"
  | "submit"
  | "submit-comment-only";

export type DecideDraftActionInput = {
  mode: FilingMode;
  desktop: boolean;
  hasToken: boolean;
  state: FingerprintDecision;
  initiatedBy: DraftInitiator;
};

/**
 * Decide what to do with an incoming draft occurrence.
 *
 * Rules:
 * - mode off → drop
 * - declined → drop (never auto-file or re-prompt this session)
 * - pending → aggregate into the shown draft (don't stack)
 * - ask + unknown → show-draft (await File/Discard)
 * - ask + approved → submit-comment-only with userConfirmed (repeat after File)
 * - auto + desktop+token → submit (no userConfirmed)
 * - auto/ask without token (or web) → show-draft; never auto-open a prefilled URL
 * - user-initiated with token → submit; without → show-draft
 */
export function decideDraftAction(input: DecideDraftActionInput): DraftAction {
  const mode = input.mode;
  const state = input.state;
  const initiatedBy = input.initiatedBy;
  const canDirectFile = Boolean(input.desktop && input.hasToken);

  if (mode === "off") return "drop";
  if (state === "declined") return "drop";
  if (state === "pending") return "aggregate-into-pending-draft";

  if (initiatedBy === "user") {
    return canDirectFile ? "submit" : "show-draft";
  }

  // assistant-initiated
  if (mode === "ask") {
    if (state === "approved") return "submit-comment-only";
    return "show-draft"; // unknown
  }

  // automatic
  if (state === "approved") {
    return canDirectFile ? "submit-comment-only" : "show-draft";
  }
  if (canDirectFile) return "submit";
  return "show-draft";
}

/** True when the IPC call must include userConfirmed:true (ask File / approved repeat). */
export function requiresUserConfirmed(action: DraftAction): boolean {
  return action === "submit-comment-only";
}

/**
 * Derive IPC confirmation flags from a draft action.
 * - submit-comment-only → userConfirmed + commentOnly (never creates a new issue)
 * - submit (auto) → neither
 * Explicit File click is not an action here — the panel sends { userConfirmed:true } with no commentOnly.
 */
export function filePayloadFlags(action: DraftAction): {
  userConfirmed?: true;
  commentOnly?: true;
} {
  if (action === "submit-comment-only") return { userConfirmed: true, commentOnly: true };
  return {};
}

/** Assistant-initiated path must never auto-open a prefilled GitHub URL. */
export function mayAutoOpenReportUrl(args: {
  initiatedBy: DraftInitiator;
  explicitUserClick: boolean;
}): boolean {
  if (args.explicitUserClick) return true;
  return false;
}

export function nextFingerprintState(
  current: FingerprintDecision,
  event: "show" | "file" | "discard" | "undo-decline",
): FingerprintDecision {
  if (event === "undo-decline") return "unknown";
  if (event === "discard") return "declined";
  if (event === "file") return "approved";
  if (event === "show") {
    if (current === "approved" || current === "declined") return current;
    return "pending";
  }
  return current;
}

export function getFingerprintState(
  map: Record<string, FingerprintDecision>,
  fingerprint: string,
): FingerprintDecision {
  return map[fingerprint] ?? "unknown";
}

export function countDeclined(map: Record<string, FingerprintDecision>): number {
  let n = 0;
  for (const v of Object.values(map)) if (v === "declined") n += 1;
  return n;
}
