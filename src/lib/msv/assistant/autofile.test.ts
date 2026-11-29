import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptyAutofileState,
  evaluateAutofile,
  isJobRunning,
  isUserCancelError,
  recordOccurrence,
} from "./autofile.ts";

describe("autofile triggers", () => {
  it("raises after >=3 connect failures within 10 min", () => {
    let state = emptyAutofileState();
    const t0 = 1_000_000;
    for (let i = 0; i < 2; i++) {
      const r = evaluateAutofile(
        state,
        { type: "connect-failure", at: t0 + i * 1000, message: "connect failed" },
        { now: t0 + i * 1000 },
      );
      state = r.state;
      assert.equal(r.drafts.length, 0);
    }
    const third = evaluateAutofile(
      state,
      { type: "connect-failure", at: t0 + 2000, message: "connect failed again" },
      { now: t0 + 2000 },
    );
    assert.equal(third.drafts.length, 1);
    assert.equal(third.drafts[0].category, "connection");
    assert.equal(third.drafts[0].occurrenceCount, 1);
    assert.match(third.drafts[0].title, /connect/i);
  });

  it("raises after >=3 RX timeouts in a row on an established link", () => {
    let state = emptyAutofileState();
    for (let i = 0; i < 2; i++) {
      const r = evaluateAutofile(
        state,
        { type: "rx-timeout", linked: true, message: "RX timeout" },
        { now: 1000 + i },
      );
      state = r.state;
      assert.equal(r.drafts.length, 0);
    }
    const third = evaluateAutofile(
      state,
      { type: "rx-timeout", linked: true, message: "RX timeout" },
      { now: 1003 },
    );
    assert.equal(third.drafts.length, 1);
    assert.match(third.drafts[0].title, /RX timeout/i);
  });

  it("raises when frozen/range/scaling flags persist >= 30s", () => {
    let state = emptyAutofileState();
    const flag = {
      channelId: "coolant",
      kind: "frozen" as const,
      severity: "warn" as const,
      message: "coolant stuck",
    };
    const first = evaluateAutofile(state, { type: "plausibility", flags: [flag], at: 0 }, { now: 0 });
    state = first.state;
    assert.equal(first.drafts.length, 0);
    const later = evaluateAutofile(state, { type: "plausibility", flags: [flag], at: 30_000 }, { now: 30_000 });
    assert.equal(later.drafts.length, 1);
    assert.equal(later.drafts[0].category, "data-point");
  });

  it("raises on unexpected exceptions but ignores user-cancel", () => {
    const cancel = evaluateAutofile(
      emptyAutofileState(),
      { type: "exception", message: "Cancelled by user" },
      { now: 1 },
    );
    assert.equal(cancel.drafts.length, 0);
    assert.equal(isUserCancelError("user cancelled"), true);

    const boom = evaluateAutofile(
      emptyAutofileState(),
      { type: "exception", message: "TypeError: boom" },
      { now: 1 },
    );
    assert.equal(boom.drafts.length, 1);
    assert.equal(boom.drafts[0].category, "assistant");
  });

  it("defers drafts while a flash/read/coding job is running", () => {
    assert.equal(isJobRunning({ kind: "flash", active: true }), true);
    assert.equal(isJobRunning({ kind: "coding", active: true }), true);
    assert.equal(isJobRunning({ kind: "read", active: false }), false);
    assert.equal(isJobRunning({ kind: "flash", active: false }), false);
    assert.equal(isJobRunning({ kind: null, active: false }), false);
    // Legacy: kind without active still counts as running
    assert.equal(isJobRunning({ kind: "flash" }), true);
    assert.equal(isJobRunning({ kind: null }), false);

    let state = emptyAutofileState();
    for (let i = 0; i < 3; i++) {
      const r = evaluateAutofile(
        state,
        { type: "connect-failure", at: 1000 + i, message: "fail" },
        { now: 1000 + i, jobRunning: true },
      );
      state = r.state;
      if (i === 2) {
        assert.equal(r.drafts.length, 1);
        assert.equal(r.deferred, true);
      }
    }
  });

  it("aggregates repeats of the same fingerprint (count/first/last)", () => {
    let state = emptyAutofileState();
    const t0 = 5_000;
    // First burst of 3 connect failures
    for (let i = 0; i < 3; i++) {
      const r = evaluateAutofile(
        state,
        {
          type: "connect-failure",
          at: t0 + i,
          message: "fail on COM3 at 2024-01-02T03:04:05Z bytes aa bb cc",
        },
        { now: t0 + i },
      );
      state = r.state;
    }
    assert.equal(Object.keys(state.aggregates).length, 1);
    const fp = Object.keys(state.aggregates)[0];
    assert.equal(state.aggregates[fp].count, 1);

    // Second burst with volatile payload/COM noise → same fingerprint, count increments
    for (let i = 0; i < 3; i++) {
      const r = evaluateAutofile(
        state,
        {
          type: "connect-failure",
          at: t0 + 10_000 + i,
          message: "fail on COM12 at 2025-11-28T10:11:12Z bytes ff ee dd",
        },
        { now: t0 + 10_000 + i },
      );
      state = r.state;
      if (i === 2) {
        assert.equal(r.drafts.length, 1);
        assert.equal(r.drafts[0].fingerprint, fp);
        assert.equal(r.drafts[0].occurrenceCount, 2);
        assert.equal(r.drafts[0].firstSeen, t0 + 2);
      }
    }
  });

  it("recordOccurrence keeps frames trimmed and updates lastSeen", () => {
    const aggregates = {};
    const frames = Array.from({ length: 250 }, (_, i) => `f${i}`);
    const d1 = recordOccurrence(
      aggregates,
      {
        category: "connection",
        signature: "rx-timeout:test",
        title: "t",
        summary: "s",
        severity: "high",
        frames,
      },
      100,
    );
    assert.equal(d1.frames.length, 200);
    assert.equal(d1.occurrenceCount, 1);
    const d2 = recordOccurrence(
      aggregates,
      {
        category: "connection",
        signature: "rx-timeout:test",
        title: "t2",
        summary: "s2",
        severity: "high",
        frames: ["only"],
      },
      200,
    );
    assert.equal(d2.occurrenceCount, 2);
    assert.equal(d2.firstSeen, 100);
    assert.equal(d2.lastSeen, 200);
    assert.deepEqual(d2.frames, ["only"]);
  });
});
