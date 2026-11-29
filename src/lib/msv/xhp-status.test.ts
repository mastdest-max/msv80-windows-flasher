import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  blockedMessageFor,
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

describe("blockedMessageFor", () => {
  it("web build mentions python --allow-origin with the page origin", () => {
    const message = blockedMessageFor({
      desktop: false,
      origin: "https://example.test",
    });
    assert.match(message, /python3 xhp-bridge\.py --allow-origin https:\/\/example\.test/);
    assert.doesNotMatch(message, /127\.0\.0\.1:8770/);
    assert.doesNotMatch(message, /built-in bridge/);
  });

  it("desktop build points at the built-in bridge with no python advice", () => {
    const message = blockedMessageFor({
      desktop: true,
      origin: "https://example.test",
    });
    assert.match(message, /built-in bridge on 127\.0\.0\.1:8770/);
    assert.match(message, /192\.168\.4\.1/);
    assert.match(message, /close other MSV Bench windows/i);
    assert.doesNotMatch(message, /python/i);
    assert.doesNotMatch(message, /--allow-origin/);
  });
});
