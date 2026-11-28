/** Pure helpers for desktop xHP bridge readiness (no DOM / WebSocket). */

/** Pure helper: desktop vs web blocked-connect copy (no DOM). */
export function blockedMessageFor(opts: { desktop: boolean; origin: string }): string {
  if (opts.desktop) {
    return "The built-in bridge on 127.0.0.1:8770 could not reach the adapter. Join the adapter Wi-Fi 192.168.4.1, keep the scanner plugged in, close other MSV Bench windows, then press Connect again.";
  }
  return `This window cannot open the adapter port by itself. On the website, run python3 xhp-bridge.py --allow-origin ${opts.origin}, join the adapter Wi-Fi, then press Connect again.`;
}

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
