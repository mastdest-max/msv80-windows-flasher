import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bridgeNotReadyReason,
  planDesktopBridgeAccess,
  resolveDesktopBridgeOpen,
} from "./xhp-status.ts";

describe("xhp-status desktop bridge decision", () => {
  it("listening: always attempt open; success resolves ok", () => {
    const status = { listening: true as const };
    const plan = planDesktopBridgeAccess(status);
    assert.equal(plan.attemptOpen, true);
    assert.deepEqual(resolveDesktopBridgeOpen(status, true), { ok: true });
  });

  it("EADDRINUSE external: still attempt open; success works without surfacing error", () => {
    const status = {
      listening: false as const,
      external: true as const,
      error: "Port 8770 is already in use. Close the other bridge or program using it, then restart MSV Bench.",
    };
    const plan = planDesktopBridgeAccess(status);
    assert.equal(plan.attemptOpen, true);
    assert.deepEqual(resolveDesktopBridgeOpen(status, true), { ok: true });
    assert.match(plan.failureMessage, /already in use/);
  });

  it("bind failed and connect fails: surface not-ready message with status reason", () => {
    const status = {
      listening: false as const,
      error: "xHP bridge failed to listen on 127.0.0.1:8770 (EACCES).",
    };
    const plan = planDesktopBridgeAccess(status);
    assert.equal(plan.attemptOpen, true);
    const failed = resolveDesktopBridgeOpen(status, false);
    assert.equal(failed.ok, false);
    if (!failed.ok) {
      assert.equal(failed.message, plan.failureMessage);
      assert.match(failed.message, /The xHP bridge is not ready \(xHP bridge failed to listen/);
    }
    assert.equal(bridgeNotReadyReason({ listening: false, external: true }), "another bridge owns the port but did not answer");
  });
});
