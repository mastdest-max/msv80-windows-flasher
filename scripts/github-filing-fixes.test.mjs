import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COMMENT_BATCH_MS,
  COMMENT_HOUR_MS,
  MAX_CAPTURE_COMMENTS_PER_HOUR,
  MIN_REQUEUE_DELAY_MS,
  RateLimiter,
  buildCaptureCommentParts,
  computeNextFlushDelay,
  createAsyncMutex,
  createCommentBatcher,
  createDedupeStore,
  createGitHubClient,
  createPendingQueue,
  decideFilingPermission,
  decideTokenSave,
  decodeCaptureGzipBase64,
  encodeCaptureGzipBase64,
  isGithubRateLimitResponse,
  maskVin,
  pruneBatcherState,
  pruneDedupeState,
  prunePendingState,
  pruneRateState,
  redactForIssue,
  redactPersistedIssueFields,
  stripQueueMetadata,
  validateIssueInput,
} from "../desktop/github-issues.mjs";

const BASE = {
  title: "Repeated RX timeout",
  summary: "Three timeouts",
  severity: "high",
  category: "connection",
  body: "## Summary\nThree timeouts\n",
  initiatedBy: "assistant",
  fingerprint: "abcd1234efefefef",
};

function jsonResponse(data, status = 200, headers = {}) {
  let bodyText = typeof data === "string" ? data : JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const key = name.toLowerCase();
        return headers[key] ?? headers[name] ?? null;
      },
    },
    async json() {
      return typeof data === "string" ? JSON.parse(data) : data;
    },
    async text() {
      return bodyText;
    },
  };
}

describe("decideFilingPermission", () => {
  it("user filing always allowed even when mode is off", () => {
    const d = decideFilingPermission({ mode: "off", initiatedBy: "user" });
    assert.equal(d.allowed, true);
    assert.equal(d.confirmed, true);
  });

  it("assistant + off → mode-off", () => {
    const d = decideFilingPermission({ mode: "off", initiatedBy: "assistant" });
    assert.equal(d.allowed, false);
    assert.equal(d.status, "mode-off");
  });

  it("assistant + ask requires userConfirmed unless confirmed comment", () => {
    assert.equal(
      decideFilingPermission({ mode: "ask", initiatedBy: "assistant" }).status,
      "needs-confirmation",
    );
    assert.equal(
      decideFilingPermission({ mode: "ask", initiatedBy: "assistant", userConfirmed: true }).allowed,
      true,
    );
    assert.equal(
      decideFilingPermission({
        mode: "ask",
        initiatedBy: "assistant",
        isComment: true,
        hasConfirmedIssueForFingerprint: true,
      }).allowed,
      true,
    );
  });

  it("assistant + auto allowed", () => {
    assert.equal(decideFilingPermission({ mode: "auto", initiatedBy: "assistant" }).allowed, true);
  });
});

describe("comment batch nextFlushDelay + busy-spin regression", () => {
  it("with 5 comments in last hour and last >=10 min ago, delay equals oldest age-out", () => {
    const now = 10_000_000;
    const oldest = now - COMMENT_HOUR_MS + 45_000;
    const commentAt = [
      oldest,
      oldest + 1000,
      oldest + 2000,
      oldest + 3000,
      oldest + 4000,
    ];
    const lastCommentAt = now - COMMENT_BATCH_MS - 1;
    const delay = computeNextFlushDelay({
      lastCommentAt,
      commentAt,
      backoffUntil: 0,
      now,
      isFirstFlush: false,
    });
    assert.equal(delay, oldest + COMMENT_HOUR_MS - now);
    assert.ok(delay >= MIN_REQUEUE_DELAY_MS);
  });

  it("first flush of never-commented fingerprint may be 0; re-queue never < 1000", () => {
    assert.equal(computeNextFlushDelay({ now: 1000, isFirstFlush: true }), 0);
    const d = computeNextFlushDelay({
      lastCommentAt: 1,
      commentAt: [],
      backoffUntil: 0,
      now: 1 + COMMENT_BATCH_MS + 5,
      isFirstFlush: false,
    });
    assert.ok(d >= MIN_REQUEUE_DELAY_MS);
  });

  it("failed flush handler does not busy-spin: few timers in 10 simulated minutes, delays >= 1000 after first", () => {
    let now = 1_000_000;
    /** @type {Array<{ ms: number, fn: Function, cleared: boolean }>} */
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
    let flushCalls = 0;
    batcher.setFlushHandler(() => {
      flushCalls += 1;
      // Simulate no-open-issue / cap failure path.
      const agg = batcher.takePending(fp) || { count: 1, firstSeen: now, lastSeen: now };
      batcher.requeueAfterFailure(fp, agg, now);
    });

    batcher.recordOccurrence(fp, { count: 1, firstSeen: now, lastSeen: now, summary: "t" }, now);
    // Drive simulated 10 minutes: fire due timers by advancing clock.
    const end = now + 10 * 60 * 1000;
    let steps = 0;
    while (now < end && steps < 200) {
      steps += 1;
      const live = scheduled.filter((h) => !h.cleared);
      if (live.length === 0) {
        now += 30_000;
        continue;
      }
      live.sort((a, b) => a.ms - b.ms);
      const next = live[0];
      assert.ok(
        flushCalls === 0 || next.ms >= MIN_REQUEUE_DELAY_MS,
        `delay ${next.ms} after first flush`,
      );
      now += Math.max(next.ms, 1);
      next.cleared = true;
      next.fn();
    }

    assert.ok(flushCalls <= 15, `expected <=15 flush-driven cycles, got ${flushCalls}`);
    assert.ok(scheduled.length <= 20, `expected few timers, got ${scheduled.length}`);
    const afterFirst = scheduled.slice(1).filter((h) => !h.cleared || h.ms >= 0);
    for (const h of scheduled.slice(1)) {
      assert.ok(h.ms >= MIN_REQUEUE_DELAY_MS, `re-queue delay ${h.ms}`);
    }
    void afterFirst;
  });
});

describe("offline queue replay", () => {
  it("file while offline → queued → flush with network creates once", async () => {
    let online = false;
    let creates = 0;
    const fetchImpl = async (url, init = {}) => {
      if (!online) throw new Error("offline");
      if (String(url).includes("/search/issues")) return jsonResponse({ items: [] });
      if (String(url).endsWith("/issues") && init.method === "POST") {
        creates += 1;
        return jsonResponse({
          number: 77,
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/77",
        });
      }
      return jsonResponse({});
    };

    const stores = {
      rate: new RateLimiter({}, { newIssueLimit: 50 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    const client = createGitHubClient({
      token: "ghp_offline_queue_token_abcdefg",
      version: "1.2.2",
      fetchImpl,
    });

    const queued = await client.fileIssue({ ...BASE, initiatedBy: "user", fingerprint: "1111222233334444" }, stores);
    assert.equal(queued.status, "queued");
    assert.equal(stores.pending.size(), 1);

    // Persisted shape must validate after stripQueueMetadata
    const raw = stores.pending.toJSON()[0];
    assert.ok(raw);
    const stripped = stripQueueMetadata(raw);
    assert.equal(validateIssueInput(stripped).ok, true);
    assert.equal("createdAt" in stripped, false);

    online = true;
    const item = stores.pending.due()[0];
    assert.ok(item);
    const replayed = await client.fileIssue(item, stores);
    assert.equal(replayed.status, "created");
    assert.equal(creates, 1);
    assert.equal(stores.pending.size(), 0);

    // Second replay would comment or no-op create — item gone
    assert.equal(stores.pending.due().length, 0);
  });

  it("redacts queue before persist JSON", () => {
    const item = redactPersistedIssueFields({
      title: "t",
      body: "path C:\\Users\\George\\msv ghp_abcdefghijklmnopqrstuvwxyz0123 VIN WBAPN13506PT12345",
      fullCapture: "user@example.com /home/george/x",
      frames: ["RX 82 F1 F1 FE 12 34"],
      fingerprint: "aaaaaaaaaaaaaaaa",
    });
    const json = JSON.stringify(prunePendingState([item]));
    assert.doesNotMatch(json, /ghp_/);
    assert.doesNotMatch(json, /WBAPN13506PT12345/);
    assert.doesNotMatch(json, /George/);
    assert.doesNotMatch(json, /george@|user@example/);
    assert.match(json, /RX 82 F1 F1 FE 12 34/);
  });
});

describe("capture base64 survives postComment", () => {
  it("round-trips via real postComment path with alreadyRedacted", async () => {
    const capture = ["line 1 ok", "RX 22 F4 0C", "line 3"].join("\n");
    const redacted = redactForIssue(capture);
    const parts = buildCaptureCommentParts("abcd1234efefefef", capture);
    assert.ok(parts.length >= 1);
    const expectedB64 = encodeCaptureGzipBase64(redacted);
    const now = Date.now();

    /** @type {string[]} */
    const postedBodies = [];
    const fetchImpl = async (url, init = {}) => {
      if (String(url).includes("/comments") && init.method === "POST") {
        postedBodies.push(JSON.parse(init.body).body);
        return jsonResponse({ html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/1#ic" });
      }
      if (String(url).includes("/search")) return jsonResponse({ items: [] });
      return jsonResponse({});
    };
    const client = createGitHubClient({
      token: "ghp_capture_test_token_abcdefghi",
      version: "1.2.2",
      fetchImpl,
      now: () => now,
    });
    const stores = {
      rate: new RateLimiter({}, { now: () => now }),
      dedupe: createDedupeStore({
        abcd1234efefefef: {
          number: 1,
          url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/1",
          state: "open",
          lastSeen: now,
          confirmed: true,
        },
      }),
      pending: createPendingQueue(),
      batcher: createCommentBatcher({}, { now: () => now }),
    };
    const result = await client.fileIssue(
      {
        ...BASE,
        initiatedBy: "user",
        attachFullCapture: true,
        fullCapture: capture,
      },
      stores,
    );
    assert.ok(result.status === "commented" || result.status === "batched", result.status);
    assert.equal(decodeCaptureGzipBase64(expectedB64), redacted);
    // redactForIssue alone would destroy b64 — confirm the bug premise
    assert.notEqual(redactForIssue(parts[0]), parts[0]);
    // Posted capture comment(s) must still contain the exact base64
    const capturePost = postedBodies.find((b) => b.includes(expectedB64));
    assert.ok(capturePost, "expected posted body to contain exact gzip base64");
    assert.equal(decodeCaptureGzipBase64(expectedB64), redacted);
  });

  it("capture with ghp_ and VIN never appear in posted body or decoded payload", async () => {
    const capture = [
      "secret ghp_abcdefghijklmnopqrstuvwxyz0123",
      "VIN WBAPN13506PT12345",
      "RX 82 F1 F1 FE 12 34 56",
    ].join("\n");
    const parts = buildCaptureCommentParts("bbbbccccddddeeee", capture);
    for (const part of parts) {
      assert.doesNotMatch(part, /ghp_/);
      assert.doesNotMatch(part, /WBAPN13506PT12345/);
      const m = part.match(/```text\n([\s\S]*?)```/);
      if (m) {
        const decoded = decodeCaptureGzipBase64(m[1].replace(/\s+/g, ""));
        assert.doesNotMatch(decoded, /ghp_/);
        assert.doesNotMatch(decoded, /WBAPN13506PT12345/);
        assert.equal(redactForIssue(decoded), decoded);
        assert.match(decoded, /RX 82 F1 F1 FE 12 34 56/);
      }
    }

    let posted = "";
    const fetchImpl = async (url, init = {}) => {
      if (init.method === "POST" && String(url).includes("/comments")) {
        posted = JSON.parse(init.body).body;
        return jsonResponse({ html_url: "http://example/c" });
      }
      if (String(url).includes("/search")) return jsonResponse({ items: [] });
      return jsonResponse({ number: 9, html_url: "http://example/9" });
    };
    const now = Date.now();
    const client = createGitHubClient({
      token: "ghp_vin_capture_token_abcdefghij",
      version: "1.2.2",
      fetchImpl,
      now: () => now,
    });
    const stores = {
      rate: new RateLimiter({}, { now: () => now }),
      dedupe: createDedupeStore({
        bbbbccccddddeeee: {
          number: 9,
          url: "http://example/9",
          state: "open",
          lastSeen: now,
          confirmed: true,
        },
      }),
      pending: createPendingQueue(),
      batcher: createCommentBatcher({}, { now: () => now }),
    };
    await client.fileIssue(
      {
        ...BASE,
        fingerprint: "bbbbccccddddeeee",
        initiatedBy: "user",
        attachFullCapture: true,
        fullCapture: capture,
      },
      stores,
    );
    if (posted) {
      assert.doesNotMatch(posted, /ghp_abcdefghijklmnopqrstuvwxyz0123/);
      assert.doesNotMatch(posted, /WBAPN13506PT12345/);
    }
  });
});

describe("redaction gaps", () => {
  it("redacts forward-slash paths, UNC, file URL, POSIX homes, emails, spaced tokens", () => {
    const text = redactForIssue(
      [
        "C:/Users/George/AppData/msv",
        "\\\\PC\\share\\George\\file.txt",
        "file:///C:/Users/George/doc",
        "/home/george/project",
        "/Users/george/Library",
        "contact me@example.com please",
        "xai- abcdefghijklmnopqrstuvwxyz012345",
        "sk- abcdefghijklmnopqrstuvwxyz012345",
        "Bearer  eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abcde",
      ].join("\n"),
    );
    assert.doesNotMatch(text, /George/);
    assert.doesNotMatch(text, /george/);
    assert.doesNotMatch(text, /me@example\.com/);
    assert.match(text, /\[redacted-email\]/);
    assert.doesNotMatch(text, /xai-\s*abc/);
    assert.doesNotMatch(text, /sk-\s*abc/);
    assert.doesNotMatch(text, /Bearer\s+eyJ/);
    // UNC: only username (3rd path part), share preserved
    assert.match(text, /\\\\PC\\share\\<user>\\file\.txt/);
    const bareFile = redactForIssue("\\\\host\\share\\readme.txt");
    assert.match(bareFile, /readme\.txt/);
    assert.doesNotMatch(bareFile, /<user>/);
    const bareUser = redactForIssue("\\\\srv\\share\\user");
    assert.match(bareUser, /\\\\srv\\share\\<user>/);
    assert.doesNotMatch(bareUser, /\\\\srv\\share\\user$/);
  });

  it("redacts VIN hex split across consecutive [source] RX frames", () => {
    const before = [
      "[kdcan] RX 57 42 41 50 4E 31 33 35",
      "[kdcan] RX 30 36 50 54 31 32 33 34 35",
      "[xhp] TX 82 F1 F1 FE 12 34 56",
    ].join("\n");
    const after = redactForIssue(before);
    assert.match(after, /\*{14}345/);
    assert.doesNotMatch(after, /57 42 41 50 4E/);
    assert.match(after, /82 F1 F1 FE 12 34 56/);
  });

  it("masks VIN keeping only last 3; ASCII-hex VIN; split VIN; leaves hex frames", () => {
    assert.equal(maskVin("WBAPN13506PT12345"), `${"*".repeat(14)}345`);
    const plain = redactForIssue("VIN WBAPN13506PT12345");
    assert.match(plain, /\*{14}345/);
    assert.doesNotMatch(plain, /WBAPN/);

    const hex = "57 42 41 50 4E 31 33 35 30 36 50 54 31 32 33 34 35";
    const hexRed = redactForIssue(`bytes ${hex} end`);
    // VIN decoded from ≥17 printable ASCII hex pairs — keep only last 3
    assert.match(hexRed, /\*{14}345/);
    assert.doesNotMatch(hexRed, /57 42 41 50 4E/);

    const split = redactForIssue("WBAPN135\nRX 06PT12345");
    assert.match(split, /\*{14}345/);

    const tagged = redactForIssue("[kdcan] RX WBAPN135\n[app] 06PT12345");
    assert.match(tagged, /\*{14}345/);

    const three = redactForIssue("WBAPN1\nRX 3506P\nTX T12345");
    assert.match(three, /\*{14}345/);

    const frame = "RX 82 F1 F1 FE 12 34 56 78 9A BC DE F0 11 22 33 44";
    assert.equal(redactForIssue(frame), frame);

    // 17-char letter-only (no digit) must not be treated as a VIN
    const notVin = "ABCDEFGHJKLMNPRST";
    assert.equal(redactForIssue(notVin), notVin);
  });
});

describe("concurrent filing + mutex", () => {
  it("N concurrent same fingerprint → 1 create and rest comments/batched", async () => {
    let creates = 0;
    let comments = 0;
    const fetchImpl = async (url, init = {}) => {
      if (String(url).includes("/search/issues")) return jsonResponse({ items: [] });
      if (String(url).endsWith("/issues") && init.method === "POST") {
        creates += 1;
        return jsonResponse({
          number: 50,
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/50",
        });
      }
      if (String(url).includes("/comments")) {
        comments += 1;
        return jsonResponse({ html_url: "https://github.com/x/50#c" });
      }
      return jsonResponse({});
    };
    const runExclusive = createAsyncMutex();
    const stores = {
      rate: new RateLimiter({}, { now: () => Date.now(), newIssueLimit: 50 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
      batcher: createCommentBatcher({}),
    };
    const client = createGitHubClient({
      token: "ghp_concurrent_same_fp_token_xxxx",
      version: "1.2.2",
      fetchImpl,
    });
    const N = 5;
    const results = await Promise.all(
      Array.from({ length: N }, (_, i) =>
        runExclusive(() =>
          client.fileIssue(
            {
              ...BASE,
              initiatedBy: "user",
              fingerprint: "9999888877776666",
              occurrenceCount: 1,
              title: `t${i}`,
            },
            stores,
          ),
        ),
      ),
    );
    assert.equal(creates, 1);
    assert.equal(results.filter((r) => r.status === "created").length, 1);
    const rest = results.filter((r) => r.status !== "created");
    assert.equal(rest.length, N - 1);
    assert.ok(rest.every((r) => r.status === "commented" || r.status === "batched"));
    void comments;
  });

  it("N concurrent distinct fingerprints with limit 3 → exactly 3 created", async () => {
    let creates = 0;
    const fetchImpl = async (url, init = {}) => {
      if (String(url).includes("/search/issues")) return jsonResponse({ items: [] });
      if (String(url).endsWith("/issues") && init.method === "POST") {
        creates += 1;
        return jsonResponse({
          number: creates,
          html_url: `https://github.com/mastdest-max/msv80-windows-flasher/issues/${creates}`,
        });
      }
      return jsonResponse({});
    };
    const runExclusive = createAsyncMutex();
    // Choices don't include 3 — force the in-memory limit for the race test.
    const rate = new RateLimiter({}, { now: () => Date.now(), newIssueLimit: 10 });
    rate.newIssueLimit = 3;
    const stores = {
      rate,
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
      batcher: createCommentBatcher({}),
    };
    const client = createGitHubClient({
      token: "ghp_concurrent_limit_token_yyyyy",
      version: "1.2.2",
      fetchImpl,
    });
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        runExclusive(() =>
          client.fileIssue(
            {
              ...BASE,
              initiatedBy: "user",
              fingerprint: `aa${i.toString(16).padStart(14, "0")}`,
            },
            stores,
          ),
        ),
      ),
    );
    assert.equal(creates, 3);
    assert.equal(results.filter((r) => r.status === "created").length, 3);
    assert.ok(results.some((r) => r.status === "rate-limited"));
  });
});

describe("prune + no truncate helpers", () => {
  it("prunes rate/dedupe/pending/batcher caps", () => {
    const now = Date.now();
    const rate = pruneRateState({
      filedAt: [now - 1000, now - 50 * 60 * 60 * 1000],
      cooldownUntil: { x: 1 },
      newIssueLimit: 50,
    }, now);
    assert.equal(rate.filedAt.length, 1);

    const many = {};
    for (let i = 0; i < 600; i++) {
      many[`fp${i.toString(16).padStart(14, "0")}`] = {
        number: i,
        url: `u${i}`,
        state: "open",
        lastSeen: now - i * 1000,
      };
    }
    const dedupe = pruneDedupeState(many, now);
    assert.ok(Object.keys(dedupe).length <= 500);

    const pending = prunePendingState(
      Array.from({ length: 30 }, (_, i) => ({
        fingerprint: `p${i.toString(16).padStart(15, "0")}`,
        title: "t",
        createdAt: now,
        body: "ghp_abcdefghijklmnopqrstuvwxyz0123",
      })),
      now,
    );
    assert.ok(pending.length <= 20);
    assert.doesNotMatch(JSON.stringify(pending), /ghp_/);

    const batch = pruneBatcherState(
      {
        pending: {
          aaaaaaaaaaaaaaaa: {
            count: 1,
            excerpt: Array.from({ length: 300 }, (_, i) => `f${i}`),
            body: "C:\\Users\\Eve\\x",
          },
        },
        lastCommentAt: { aaaaaaaaaaaaaaaa: now - 8 * 24 * 60 * 60 * 1000 },
        commentAt: { aaaaaaaaaaaaaaaa: [now - 2 * 60 * 60 * 1000, now - 1000] },
      },
      now,
    );
    assert.ok(!batch.lastCommentAt.aaaaaaaaaaaaaaaa);
    assert.equal(batch.commentAt.aaaaaaaaaaaaaaaa.length, 1);
    assert.ok(batch.pending.aaaaaaaaaaaaaaaa.excerpt.length <= 200);
    assert.doesNotMatch(JSON.stringify(batch), /Eve/);
  });
});

describe("403 auth vs rate limit + token save", () => {
  it("auth 403 does not pause; rate-limit 403 does", async () => {
    const auth = isGithubRateLimitResponse(
      { status: 403, headers: { get: () => null } },
      "Resource not accessible by personal access token",
    );
    assert.equal(auth, false);

    const rl = isGithubRateLimitResponse(
      {
        status: 403,
        headers: {
          get: (n) => (n.toLowerCase() === "retry-after" ? "30" : null),
        },
      },
      "secondary rate limit",
    );
    assert.equal(rl, true);

    const rem = isGithubRateLimitResponse(
      {
        status: 403,
        headers: {
          get: (n) => (n.toLowerCase() === "x-ratelimit-remaining" ? "0" : null),
        },
      },
      "API rate limit exceeded",
    );
    assert.equal(rem, true);
  });

  it("decideTokenSave: offline saves with warning; 401/403/404 do not save", () => {
    assert.deepEqual(decideTokenSave({ verifyOk: false, repoAccess: false, networkError: true }), {
      save: true,
      ok: true,
      warning: "could not verify (offline)",
    });
    const denied = decideTokenSave({ verifyOk: false, repoAccess: false, httpStatus: 403 });
    assert.equal(denied.save, false);
    assert.equal(denied.ok, false);
    assert.match(denied.error, /fine-grained|Issues Read/i);
    assert.equal(decideTokenSave({ verifyOk: true, repoAccess: true }).save, true);
  });
});

describe("dedupe search omits label qualifier", () => {
  it("search URL uses repo + is:issue + marker without label:", async () => {
    /** @type {string[]} */
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(String(url));
      if (String(url).includes("/search/issues")) return jsonResponse({ items: [] });
      return jsonResponse({ number: 1, html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/1" });
    };
    const client = createGitHubClient({
      token: "ghp_search_label_token_abcdefgh",
      version: "1.2.2",
      fetchImpl,
    });
    const stores = {
      rate: new RateLimiter({}, { now: () => 9_000_000 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    await client.fileIssue({ ...BASE, initiatedBy: "user", fingerprint: "cafebabecafebabe" }, stores);
    const search = urls.find((u) => u.includes("/search/issues"));
    assert.ok(search);
    const decoded = decodeURIComponent(search);
    assert.match(decoded, /repo:mastdest-max\/msv80-windows-flasher/);
    assert.match(decoded, /is:issue/);
    assert.match(decoded, /msv-fp:cafebabecafebabe/);
    assert.doesNotMatch(decoded, /label:/);
  });
});

describe("validateIssueInput userConfirmed", () => {
  it("accepts optional userConfirmed boolean", () => {
    const r = validateIssueInput({ ...BASE, initiatedBy: "user", userConfirmed: true });
    assert.equal(r.ok, true);
    assert.equal(r.value.userConfirmed, true);
  });
});
