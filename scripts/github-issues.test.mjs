import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import {
  DEFAULT_NEW_ISSUE_LIMIT,
  GITHUB_IPC_CHANNELS,
  GITHUB_OWNER,
  GITHUB_REPO,
  RateLimiter,
  assertNoTokenLeak,
  computeFingerprint,
  createDedupeStore,
  createGitHubClient,
  createPendingQueue,
  guardOwnSender,
  isAllowedIssueUrl,
  normalizeErrorSignature,
  pushHistory,
  redactForIssue,
  validateIssueInput,
  validateNewIssueLimit,
  validateTokenFormat,
} from "../desktop/github-issues.mjs";

const BASE_INPUT = {
  title: "Repeated RX timeout",
  summary: "Three timeouts in a row on an established link.",
  severity: "high",
  category: "connection",
  body: "## Summary\nThree timeouts\n",
  initiatedBy: "user",
  fingerprint: "abcd1234efefefef",
};

describe("validateIssueInput", () => {
  it("accepts a strict valid shape", () => {
    const result = validateIssueInput(BASE_INPUT);
    assert.equal(result.ok, true);
    assert.equal(result.value.occurrenceCount, 1);
  });

  it("accepts occurrence / frames / capture fields", () => {
    const result = validateIssueInput({
      ...BASE_INPUT,
      occurrenceCount: 4,
      firstSeen: 100,
      lastSeen: 200,
      frames: ["22 F4 0C", "7F 22 31"],
      attachFullCapture: true,
      fullCapture: "line1\nline2",
    });
    assert.equal(result.ok, true);
    assert.equal(result.value.occurrenceCount, 4);
    assert.equal(result.value.frames.length, 2);
  });

  it("rejects bad shapes, enums, oversize, and unknown fields", () => {
    assert.equal(validateIssueInput(null).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, title: "" }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, title: "x".repeat(201) }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, summary: "x".repeat(4001) }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, body: "x".repeat(60001) }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, severity: "critical" }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, category: "hack" }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, initiatedBy: "bot" }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, fingerprint: "ZZ" }).ok, false);
    assert.equal(validateIssueInput({ ...BASE_INPUT, extra: true }).ok, false);
  });
});

describe("redactForIssue", () => {
  it("strips tokens, user paths, VIN mask, and long hex", () => {
    const text = redactForIssue(
      [
        "xai-abcdefghijklmnopqrstuvwxyz012345",
        "sk-abcdefghijklmnopqrstuvwxyz012345",
        "ghp_abcdefghijklmnopqrstuvwxyz0123",
        "github_pat_abcdefghijklmnopqrstuvwxyz",
        "gho_abcdefghijklmnopqrstuvwxyz0123",
        "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc",
        "key=supersecretvalue1234567890",
        "token=anothersecretvalue123456",
        "C:\\Users\\Alice\\AppData\\Local\\msv",
        "VIN WBA3A5C50EF123456",
        "deadbeefcafebabe0123456789abcdef01234567",
      ].join("\n"),
    );
    assert.doesNotMatch(text, /xai-[a-z]/);
    assert.doesNotMatch(text, /sk-[a-z]/);
    assert.doesNotMatch(text, /ghp_/);
    assert.doesNotMatch(text, /github_pat_/);
    assert.doesNotMatch(text, /gho_/);
    assert.doesNotMatch(text, /Bearer eyJ/);
    assert.doesNotMatch(text, /Alice/);
    assert.match(text, /C:\\Users\\<user>\\/);
    assert.match(text, /WBA\*{10}3456/);
    assert.match(text, /redacted-hex/);
  });
});

describe("computeFingerprint", () => {
  it("is stable under normalization of hex, numbers, timestamps, COM ports", () => {
    const a = computeFingerprint(
      "connection",
      "RX timeout on COM3 at 2024-01-02T03:04:05Z bytes aa bb cc after 12 tries",
    );
    const b = computeFingerprint(
      "connection",
      "rx timeout on COM12 at 2025-11-28T10:11:12Z bytes ff ee dd after 99 tries",
    );
    assert.equal(a, b);
    assert.match(a, /^[a-f0-9]{16}$/);
    const expected = createHash("sha256")
      .update(
        `connection\0${normalizeErrorSignature("RX timeout on COM3 at 2024-01-02T03:04:05Z bytes aa bb cc after 12 tries")}`,
        "utf8",
      )
      .digest("hex")
      .slice(0, 16);
    assert.equal(a, expected);
  });
});

describe("RateLimiter", () => {
  it("enforces configurable rolling 24h new-issue cap (default 50)", () => {
    let now = 1_000_000;
    const rate = new RateLimiter({}, { now: () => now, newIssueLimit: 10 });
    assert.equal(rate.newIssueLimit, 10);
    for (let i = 0; i < 10; i++) {
      const fp = `fp${i.toString(16).padStart(14, "a")}`;
      assert.equal(rate.check(fp).ok, true);
      rate.markFiled(fp);
      now += 1000;
    }
    assert.equal(rate.check("fp5aaaaaaaaaaaaa").ok, false);
    assert.equal(rate.check("fp5aaaaaaaaaaaaa").status, "rate-limited");

    // Unlimited
    const unlim = new RateLimiter({}, { now: () => now, newIssueLimit: null });
    for (let i = 0; i < 60; i++) unlim.markFiled(`u${i.toString(16).padStart(14, "0")}`);
    assert.equal(unlim.check("newwnewwnewwneww").ok, true);

    // Default 50
    assert.equal(DEFAULT_NEW_ISSUE_LIMIT, 50);
    assert.equal(validateNewIssueLimit(50).ok, true);
    assert.equal(validateNewIssueLimit("Unlimited").limit, null);
    assert.equal(validateNewIssueLimit(999).ok, false);
    assert.equal(new RateLimiter({}).newIssueLimit, 50);

    // Rolling window frees a slot after 24h
    now = 1_000_000;
    const rate3 = new RateLimiter({}, { now: () => now, newIssueLimit: 10 });
    for (let i = 0; i < 10; i++) {
      rate3.markFiled(`zz${i.toString(16).padStart(14, "a")}`);
      now += 10;
    }
    now += 24 * 60 * 60 * 1000 + 1;
    assert.equal(rate3.check("newwnewwnewwneww").ok, true);

    // No per-fingerprint cooldown anymore
    now = 1_000_000;
    const rate2 = new RateLimiter({}, { now: () => now, newIssueLimit: 50 });
    rate2.markFiled("abc12345abcdef00");
    assert.equal(rate2.check("abc12345abcdef00").ok, true);
  });
});

describe("dedupe + createIssue flows", () => {
  it("comments on existing open issue and creates when closed / missing", async () => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, method: init.method || "GET", body: init.body, headers: init.headers });
      if (url.includes("/search/issues")) {
        return jsonResponse({
          items: [
            {
              number: 42,
              state: "open",
              html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/42",
            },
          ],
        });
      }
      if (url.includes("/comments")) {
        return jsonResponse({
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/42#issuecomment-1",
        });
      }
      return jsonResponse({
        number: 99,
        html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/99",
      });
    };

    const token = "ghp_testtoken_never_leak_1234567890";
    const client = createGitHubClient({ token, version: "1.2.1", fetchImpl });
    const stores = {
      rate: new RateLimiter({}, { now: () => 1_000_000 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };

    const commented = await client.fileIssue(BASE_INPUT, stores);
    assert.equal(commented.status, "commented");
    assert.equal(commented.number, 42);
    assert.ok(assertNoTokenLeak(commented, token));
    assert.ok(calls.some((c) => c.method === "POST" && String(c.url).includes("/comments")));
    assert.ok(calls.every((c) => !JSON.stringify(c.body || "").includes(token)));
    assert.ok(calls.some((c) => c.headers && String(c.headers.Authorization).includes(token)));

    // Closed local → create new
    const stores2 = {
      rate: new RateLimiter({}, { now: () => 2_000_000 }),
      dedupe: createDedupeStore({
        [BASE_INPUT.fingerprint]: {
          number: 7,
          url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/7",
          state: "closed",
          lastSeen: 1,
        },
      }),
      pending: createPendingQueue(),
    };
    const fetch2 = async (url, init = {}) => {
      calls.push({ url, method: init.method || "GET", body: init.body, headers: init.headers });
      if (url.includes("/search/issues")) return jsonResponse({ items: [] });
      if (String(url).endsWith("/issues") && init.method === "POST") {
        const body = JSON.parse(init.body);
        assert.ok(body.labels.includes("app-report"));
        assert.ok(!body.labels.includes("auto-filed"));
        assert.match(body.body, /<!-- msv-fp:/);
        assert.match(body.body, /Filed by MSV Bench Assistant v1\.2\.1 \(manual\)/);
        return jsonResponse({
          number: 100,
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/100",
        });
      }
      return jsonResponse({});
    };
    const client2 = createGitHubClient({ token, version: "1.2.1", fetchImpl: fetch2 });
    const created = await client2.fileIssue(BASE_INPUT, stores2);
    assert.equal(created.status, "created");
    assert.equal(created.number, 100);
  });

  it("adds auto-filed for assistant and retries without it on 422", async () => {
    let attempt = 0;
    const fetchImpl = async (url, init = {}) => {
      if (url.includes("/search/issues")) return jsonResponse({ items: [] });
      if (String(url).endsWith("/issues") && init.method === "POST") {
        attempt += 1;
        const body = JSON.parse(init.body);
        if (attempt === 1) {
          assert.deepEqual(body.labels, ["app-report", "auto-filed"]);
          return jsonResponse({ message: "Validation Failed" }, 422);
        }
        assert.deepEqual(body.labels, ["app-report"]);
        return jsonResponse({
          number: 55,
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/55",
        });
      }
      return jsonResponse({});
    };
    const client = createGitHubClient({
      token: "ghp_abcdef_token_for_tests_xx",
      version: "1.2.1",
      fetchImpl,
    });
    const stores = {
      rate: new RateLimiter({}, { now: () => 3_000_000 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    const result = await client.fileIssue(
      { ...BASE_INPUT, initiatedBy: "assistant", fingerprint: "aaaaaaaaaaaaaaaa" },
      stores,
    );
    assert.equal(result.status, "created");
    assert.equal(attempt, 2);
  });

  it("handles 401/403/404/429 and network errors", async () => {
    const token = "ghp_error_path_token_123456789";

    async function run(status) {
      const fetchImpl = async () => jsonResponse({ message: "no" }, status, { "retry-after": "2" });
      const client = createGitHubClient({ token, version: "1.2.1", fetchImpl });
      const stores = {
        rate: new RateLimiter({}, { now: () => 4_000_000 }),
        dedupe: createDedupeStore(),
        pending: createPendingQueue(),
      };
      return client.fileIssue({ ...BASE_INPUT, fingerprint: "bbbbbbbbbbbbbbbb" }, stores);
    }

    const a = await run(401);
    assert.equal(a.status, "error");
    assert.match(a.error, /401|403|Issues read\/write/i);

    const b = await run(404);
    assert.equal(b.status, "error");
    assert.match(b.error, /404/);

    const c = await run(429);
    assert.equal(c.status, "queued");

    const fetchNet = async () => {
      throw new Error("offline");
    };
    const client = createGitHubClient({ token, version: "1.2.1", fetchImpl: fetchNet });
    const stores = {
      rate: new RateLimiter({}, { now: () => 5_000_000 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    const queued = await client.fileIssue({ ...BASE_INPUT, fingerprint: "cccccccccccccccc" }, stores);
    assert.equal(queued.status, "queued");
    assert.equal(stores.pending.size(), 1);
  });
});

describe("pending queue", () => {
  it("persists, backs off, and expires after 7 days", () => {
    let now = 10_000;
    const q = createPendingQueue();
    q.enqueue({ fingerprint: "dddddddddddddddd", title: "t" }, now);
    assert.equal(q.size(), 1);
    q.markFailed("dddddddddddddddd", now);
    const item = q.list()[0];
    assert.ok(item.nextAttemptAt > now);
    assert.equal(q.due(now).length, 0);
    assert.equal(q.due(item.nextAttemptAt).length, 1);

    now += 7 * 24 * 60 * 60 * 1000 + 1;
    q.prune(now);
    assert.equal(q.size(), 0);
  });
});

describe("token never leaves main-facing results", () => {
  it("return values never contain the token string", async () => {
    const token = "ghp_super_secret_token_VALUE_999";
    const fetchImpl = async (url, init = {}) => {
      assert.equal(init.headers.Authorization, `Bearer ${token}`);
      assert.ok(!String(init.body || "").includes(token));
      if (url.includes("/search/issues")) return jsonResponse({ items: [] });
      return jsonResponse({
        number: 1,
        html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/1",
      });
    };
    const client = createGitHubClient({ token, version: "1.2.1", fetchImpl });
    const stores = {
      rate: new RateLimiter({}, { now: () => 6_000_000 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    const result = await client.fileIssue({ ...BASE_INPUT, fingerprint: "eeeeeeeeeeeeeeee" }, stores);
    assert.ok(assertNoTokenLeak(result, token));
    const hist = pushHistory([], {
      title: "t",
      status: result.status,
      number: result.number,
      url: result.url,
    });
    assert.ok(assertNoTokenLeak(hist, token));
  });
});

describe("ipc guard + allow-list", () => {
  it("guardOwnSender rejects foreign senders", () => {
    const webContents = { id: 1 };
    const win = { isDestroyed: () => false, webContents };
    assert.equal(guardOwnSender({ sender: webContents }, win), true);
    assert.equal(guardOwnSender({ sender: { id: 2 } }, win), false);
    assert.equal(guardOwnSender({ sender: webContents }, null), false);
    assert.equal(guardOwnSender({ sender: webContents }, { isDestroyed: () => true, webContents }), false);
  });

  it("lists github IPC channels and validates issue URLs", () => {
    assert.ok(GITHUB_IPC_CHANNELS.includes("assistant:file-issue"));
    assert.ok(GITHUB_IPC_CHANNELS.includes("assistant:github-set-limit"));
    assert.ok(
      isAllowedIssueUrl("https://github.com/mastdest-max/msv80-windows-flasher/issues/new?labels=app-report"),
    );
    assert.ok(isAllowedIssueUrl("https://github.com/mastdest-max/msv80-windows-flasher/issues/12"));
    assert.equal(isAllowedIssueUrl("https://evil.example/issues/1"), false);
    assert.equal(validateTokenFormat("ghp_abc").ok, true);
    assert.equal(validateTokenFormat("short").ok, false);
    assert.equal(GITHUB_OWNER, "mastdest-max");
    assert.equal(GITHUB_REPO, "msv80-windows-flasher");
  });
});

function jsonResponse(data, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return headers[name.toLowerCase()] ?? headers[name] ?? null;
      },
    },
    async json() {
      return data;
    },
    async text() {
      return JSON.stringify(data);
    },
  };
}
