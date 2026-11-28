/** Pure helpers for desktop xHP bridge readiness (no DOM / WebSocket). */

export type XhpBridgeStatus = {
  listening: boolean;
  error?: string;
  /** True when another process owns the listen port (EADDRINUSE). */
  external?: boolean;
};

export type XhpBridgePlan = {
  /** Always try openBridge — an external bridge may still answer on 8770. */
  attemptOpen: true;
  /** Message if openBridge fails after a not-ready status. */
  failureMessage: string;
};

/**
 * Decide how the desktop UI should treat bridgeStatus before/after openBridge.
 * listening → try open (success path).
 * not listening (including EADDRINUSE/external) → still try open; only surface failureMessage if connect fails.
 */
export function planDesktopBridgeAccess(status: XhpBridgeStatus): XhpBridgePlan {
  const reason = bridgeNotReadyReason(status);
  return {
    attemptOpen: true,
    failureMessage: `The xHP bridge is not ready (${reason}).`,
  };
}

export function bridgeNotReadyReason(status: XhpBridgeStatus): string {
  const trimmed = status.error?.trim();
  if (trimmed) return trimmed;
  if (status.external) {
    return "another bridge owns the port but did not answer";
  }
  return "port 8770 is not listening";
}

/**
 * After an openBridge attempt: allow on success; otherwise use the planned desktop message.
 */
export function resolveDesktopBridgeOpen(
  status: XhpBridgeStatus,
  openSucceeded: boolean,
): { ok: true } | { ok: false; message: string } {
  if (openSucceeded) return { ok: true };
  const plan = planDesktopBridgeAccess(status);
  return { ok: false, message: plan.failureMessage };
}
