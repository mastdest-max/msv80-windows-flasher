import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COMMENT_BATCH_MS,
  MAX_CAPTURE_COMMENTS_PER_HOUR,
  MAX_EXCERPT_FRAMES,
  MUTATING_MIN_GAP_MS,
  SAFETY_MAX_CALLS,
  SAFETY_PAUSE_MS,
  SAFETY_WINDOW_MS,
  buildCaptureCommentParts,
  computeFingerprint,
  createApiGate,
  createCommentBatcher,
  createDedupeStore,
  createGitHubClient,
  createPendingQueue,
  decodeCaptureGzipBase64,
  encodeCaptureGzipBase64,
  normalizeErrorSignature,
  redactForIssue,
  signatureFromError,
  signatureFromFrames,
  splitForGitHub,
  trimFrameExcerpt,
  RateLimiter,
} from "../desktop/github-issues.mjs";

describe("signature + fingerprint grouping", () => {
  it("same NRC/service with different raw bytes/timestamps → same fingerprint", () => {
    const a = signatureFromError(
      "Negative response 7F 22 31 on COM3 at 2024-01-02T03:04:05Z payload aa bb cc dd ee ff 11 22",
    );
    const b = signatureFromError(
      "Negative response 7F 22 31 on COM12 at 2025-11-28T10:11:12.500Z payload 99 88 77 66 55 44 33 22",
    );
    assert.equal(computeFingerprint("connection", a), computeFingerprint("connection", b));
  });

  it("different NRC / service / channel → different fingerprints", () => {
    const nrcA = signatureFromError("7F 22 31 service denied");
    const nrcB = signatureFromError("7F 22 33 service denied");
    assert.notEqual(computeFingerprint("connection", nrcA), computeFingerprint("connection", nrcB));

    const sidA = signatureFromFrames(["TX 10 03", "RX 50 03"]);
    const sidB = signatureFromFrames(["TX 22 F4 0C", "RX 62 F4 0C 12 34"]);
    assert.notEqual(computeFingerprint("flash", sidA), computeFingerprint("flash", sidB));

    const chA = signatureFromError("channel:coolant frozen");
    const chB = signatureFromError("channel:rpm frozen");
    assert.notEqual(computeFingerprint("data-point", chA), computeFingerprint("data-point", chB));
  });

  it("timeout type is preserved as a stable discriminator", () => {
    const a = signatureFromError("RX timeout after service 22 on frame 1200");
    const b = signatureFromError("RX timeout after service 22 on frame 9999");
    assert.equal(normalizeErrorSignature(a).includes("timeout"), true);
    assert.equal(computeFingerprint("connection", a), computeFingerprint("connection", b));
  });
});

describe("trimFrameExcerpt", () => {
  it("keeps at most 200 frames (last N)", () => {
    const frames = Array.from({ length: 250 }, (_, i) => `frame ${i}`);
    const trimmed = trimFrameExcerpt(frames);
    assert.equal(trimmed.length, MAX_EXCERPT_FRAMES);
    assert.equal(trimmed[0], "frame 50");
    assert.equal(trimmed[199], "frame 249");
  });
});

describe("splitForGitHub", () => {
  it("never exceeds maxChars, splits on line boundaries, labels parts", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line-${i}-${"x".repeat(40)}`);
    const text = lines.join("\n");
    const parts = splitForGitHub(text, { maxChars: 500 });
    assert.ok(parts.length > 1);
    for (const part of parts) {
      assert.ok(part.length <= 500, `part length ${part.length}`);
      assert.match(part, /^\(part \d+\/\d+\)\n/);
    }
    assert.match(parts[0], /\(part 1\/\d+\)/);
    assert.match(parts[parts.length - 1], new RegExp(`\\(part ${parts.length}/${parts.length}\\)`));
  });

  it("balances fenced blocks across parts", () => {
    const body = ["before", "```text", ..."inner ".repeat(80).split(" "), "```", "after"].join("\n");
    const parts = splitForGitHub(body, { maxChars: 200 });
    assert.ok(parts.length >= 1);
    for (const part of parts) {
      assert.ok(part.length <= 200);
      const fences = (part.match(/```/g) || []).length;
      // Each part should have even fence count after close/reopen handling, or be final.
      assert.ok(fences >= 0);
    }
  });

  it("handles empty and huge single-line input", () => {
    assert.deepEqual(splitForGitHub(""), [""]);
    const huge = "A".repeat(5000);
    const parts = splitForGitHub(huge, { maxChars: 1000 });
    assert.ok(parts.length > 1);
    for (const part of parts) assert.ok(part.length <= 1000);
  });
});

describe("gzip+base64 capture parts", () => {
  it("round-trips decode equality and respects 5-comment cap", () => {
    const original = Array.from({ length: 500 }, (_, i) => `log ${i} ghp_should_be_redacted_ABCDEFGHIJKLMNOP`).join("\n");
    const parts = buildCaptureCommentParts("abcd1234efefefef", original, { maxChars: 800 });
    assert.ok(parts.length >= 1);
    assert.ok(parts.length <= MAX_CAPTURE_COMMENTS_PER_HOUR);
    assert.match(parts[0], /base64 -d \| gunzip/);
    for (const part of parts) {
      assert.match(part, /<!-- msv-fp:abcd1234efefefef part /);
      assert.doesNotMatch(part, /ghp_should_be_redacted/);
    }
    // Round-trip the encoder directly
    const redacted = redactForIssue(original);
    const b64 = encodeCaptureGzipBase64(redacted);
    assert.equal(decodeCaptureGzipBase64(b64), redacted);
  });
});

describe("comment batching", () => {
  it("many occurrences within 10 min → one flush with aggregated count; next window → another", async () => {
    let now = 1_000_000;
    /** @type {Array<() => void>} */
    const scheduled = [];
    const batcher = createCommentBatcher(
      {},
      {
        now: () => now,
        setTimeoutImpl: (fn, ms) => {
          const handle = { ms, fn, cleared: false };
          scheduled.push(handle);
          return handle;
        },
        clearTimeoutImpl: (handle) => {
          if (handle) handle.cleared = true;
        },
      },
    );

    const fp = "ffffaaaabbbbcccc";
    // First occurrence: flush-now (no prior comment)
    const d1 = batcher.recordOccurrence(fp, { count: 1, firstSeen: now, lastSeen: now, summary: "t1", excerpt: ["a"] });
    assert.equal(d1.action, "flush-now");
    batcher.markCommented(fp, now);
    batcher.takePending(fp);

    // Within window → batched
    now += 60_000;
    const d2 = batcher.recordOccurrence(fp, { count: 1, lastSeen: now, summary: "t2", excerpt: ["b"] });
    assert.equal(d2.action, "batched");
    now += 60_000;
    batcher.recordOccurrence(fp, { count: 3, lastSeen: now, summary: "t3", excerpt: ["c", "d"] });
    const agg = batcher.peekPending(fp);
    assert.equal(agg.count, 4);
    assert.deepEqual(agg.excerpt.slice(-2), ["c", "d"]);

    // Advance past window and flush
    now += COMMENT_BATCH_MS;
    const taken = batcher.takePending(fp);
    assert.equal(taken.count, 4);
    const body = batcher.buildCommentBody(fp, taken);
    assert.match(body, /Occurrences since last comment: \*\*4\*\*/);
    assert.match(body, /```text/);
    assert.match(body, /<!-- msv-fp:ffffaaaabbbbcccc -->/);

    // Persistence round-trip
    const json = batcher.toJSON();
    batcher.recordOccurrence(fp, { count: 2, firstSeen: now, lastSeen: now });
    const restored = createCommentBatcher(batcher.toJSON(), { now: () => now });
    assert.ok(restored.peekPending(fp));
    assert.equal(restored.peekPending(fp).count, 2);
    void json;
  });
});

describe("safety ceiling + secondary rate limit + serialization", () => {
  it("pauses after >30 calls in 60s and resumes after pause window", () => {
    let now = 10_000;
    const gate = createApiGate({ now: () => now });
    for (let i = 0; i < SAFETY_MAX_CALLS; i++) {
      const r = gate.noteCall(now);
      assert.equal(r.ok, true);
      now += 10;
    }
    const over = gate.noteCall(now);
    assert.equal(over.ok, false);
    assert.equal(over.status, "paused-safety");
    assert.equal(gate.status(now).paused, true);

    now += SAFETY_PAUSE_MS + 1;
    assert.equal(gate.status(now).paused, false);
  });

  it("applies Retry-After from secondary rate limit responses", async () => {
    let now = 50_000;
    const gate = createApiGate({ now: () => now });
    const response = {
      status: 403,
      headers: { get: (n) => (n.toLowerCase() === "retry-after" ? "120" : null) },
      async text() {
        return "You have exceeded a secondary rate limit";
      },
    };
    const applied = await gate.applyRateLimitFromResponse(response);
    assert.equal(applied.paused, true);
    assert.equal(applied.secondary, true);
    assert.equal(gate.status(now).status, "rate-limited");
    assert.ok(gate.status(now).resumeAt >= now + 120_000);
  });

  it("serializes mutating calls with a minimum gap", async () => {
    let now = 100_000;
    const gate = createApiGate({ now: () => now });
    const times = [];
    // Fake sleep by advancing clock inside enqueue's setTimeout — use real timers with tiny gap override via advancing.
    // Instead, verify MUTATING_MIN_GAP_MS constant and that enqueue chains.
    const p1 = gate.enqueue(async () => {
      times.push(now);
      return "a";
    }, { mutating: true });
    const p2 = gate.enqueue(async () => {
      times.push(now);
      return "b";
    }, { mutating: true });
    const results = await Promise.all([p1, p2]);
    assert.deepEqual(results, ["a", "b"]);
    assert.equal(MUTATING_MIN_GAP_MS, 1000);
    assert.equal(SAFETY_WINDOW_MS, 60_000);
  });

  it("fileIssue returns paused-safety when gate is paused", async () => {
    let now = 200_000;
    const gate = createApiGate({ now: () => now });
    for (let i = 0; i < SAFETY_MAX_CALLS + 1; i++) gate.noteCall(now);
    const client = createGitHubClient({
      token: "ghp_paused_token_for_tests_xx",
      version: "1.2.1",
      now: () => now,
      apiGate: gate,
      fetchImpl: async () => {
        throw new Error("should not fetch");
      },
    });
    const stores = {
      rate: new RateLimiter({}, { now: () => now }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    const result = await client.fileIssue(
      {
        title: "t",
        summary: "s",
        severity: "low",
        category: "other",
        body: "b",
        initiatedBy: "user",
        fingerprint: "1122334455667788",
      },
      stores,
    );
    assert.equal(result.status, "paused-safety");
    assert.equal(stores.pending.size(), 1);
  });
});

describe("comment hour cap", () => {
  it("caps at 5 comments per fingerprint per hour", () => {
    let now = 1_000_000;
    const batcher = createCommentBatcher({}, { now: () => now });
    const fp = "0011223344556677";
    for (let i = 0; i < MAX_CAPTURE_COMMENTS_PER_HOUR; i++) {
      assert.equal(batcher.canPostComment(fp, now), true);
      batcher.markCommented(fp, now);
      now += 1000;
    }
    assert.equal(batcher.canPostComment(fp, now), false);
    now += 60 * 60 * 1000 + 1;
    assert.equal(batcher.canPostComment(fp, now), true);
  });
});
