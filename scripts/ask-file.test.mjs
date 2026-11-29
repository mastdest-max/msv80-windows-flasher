import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RateLimiter,
  computeFingerprint,
  computeFingerprintLegacy,
  createDedupeStore,
  createGitHubClient,
  createPendingQueue,
  decideFileIssue,
  lookupDedupeEntry,
  validateIssueInput,
} from "../desktop/github-issues.mjs";

const BASE_INPUT = {
  title: "Flash of DME fails at block 3",
  summary: "Block transfer stalls.",
  severity: "high",
  category: "flash",
  body: "details",
  initiatedBy: "assistant",
  fingerprint: "abcdef0123456789",
};

function jsonResponse(data, status = 200, headers = {}) {
  const bodyText = typeof data === "string" ? data : JSON.stringify(data);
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

describe("decideFileIssue (Ask File / commentOnly)", () => {
  it("(1) Ask mode, assistant, userConfirmed:true, no commentOnly, NEW fingerprint → create", () => {
    const r = decideFileIssue({
      mode: "ask",
      input: { ...BASE_INPUT, userConfirmed: true },
      local: null,
      hasConfirmed: false,
    });
    assert.equal(r.allowed, true);
    assert.equal(r.asComment, false);
  });

  it('(2) Ask + userConfirmed, closed record → allowed to create', () => {
    const r = decideFileIssue({
      mode: "ask",
      input: { ...BASE_INPUT, userConfirmed: true },
      local: { state: "closed", number: 42, url: "https://example/42" },
      hasConfirmed: true,
    });
    assert.equal(r.allowed, true);
    assert.equal(r.asComment, false);
  });

  it("(3) commentOnly:true with no record → needs-confirmation (no create)", () => {
    const r = decideFileIssue({
      mode: "ask",
      input: { ...BASE_INPUT, userConfirmed: true, commentOnly: true },
      local: null,
      hasConfirmed: false,
    });
    assert.equal(r.allowed, false);
    assert.equal(r.status, "needs-confirmation");
    assert.match(r.error || "", /No open issue/i);
  });

  it("(4) commentOnly:true with open record → allowed as comment", () => {
    const r = decideFileIssue({
      mode: "ask",
      input: { ...BASE_INPUT, userConfirmed: true, commentOnly: true },
      local: { state: "open", number: 7, url: "https://example/7" },
      hasConfirmed: true,
    });
    assert.equal(r.allowed, true);
    assert.equal(r.asComment, true);
  });

  it("(5) ask mode assistant unconfirmed new → needs-confirmation", () => {
    const r = decideFileIssue({
      mode: "ask",
      input: { ...BASE_INPUT },
      local: null,
      hasConfirmed: false,
    });
    assert.equal(r.allowed, false);
    assert.equal(r.status, "needs-confirmation");
  });

  it("(6) mode off: assistant blocked; user allowed", () => {
    const a = decideFileIssue({
      mode: "off",
      input: { ...BASE_INPUT, userConfirmed: true },
      local: null,
      hasConfirmed: false,
    });
    assert.equal(a.allowed, false);
    assert.equal(a.status, "mode-off");

    const u = decideFileIssue({
      mode: "off",
      input: { ...BASE_INPUT, initiatedBy: "user", userConfirmed: true },
      local: null,
      hasConfirmed: false,
    });
    assert.equal(u.allowed, true);
  });

  it("(7) auto assistant without userConfirmed new → allowed", () => {
    const r = decideFileIssue({
      mode: "auto",
      input: { ...BASE_INPUT },
      local: null,
      hasConfirmed: false,
    });
    assert.equal(r.allowed, true);
    assert.equal(r.asComment, false);
  });

  it("(8) ask + commentOnly + open + hasConfirmed → comment", () => {
    const r = decideFileIssue({
      mode: "ask",
      input: { ...BASE_INPUT, commentOnly: true },
      local: { state: "open", number: 9, url: "https://example/9" },
      hasConfirmed: true,
    });
    assert.equal(r.allowed, true);
    assert.equal(r.asComment, true);
  });
});

describe("validateIssueInput commentOnly", () => {
  it("accepts optional commentOnly boolean", () => {
    const r = validateIssueInput({ ...BASE_INPUT, commentOnly: true, userConfirmed: true });
    assert.equal(r.ok, true);
    assert.equal(r.value.commentOnly, true);
    assert.equal(r.value.userConfirmed, true);
  });

  it("defaults commentOnly to false when omitted", () => {
    const r = validateIssueInput(BASE_INPUT);
    assert.equal(r.ok, true);
    assert.equal(r.value.commentOnly, false);
  });
});

describe("fileIssue commentOnly (no create without open issue)", () => {
  const token = "ghp_ask_file_comment_only_token_xx";

  it("commentOnly + no open record → needs-confirmation, zero create calls", async () => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || "GET" });
      if (String(url).includes("/search/issues")) return jsonResponse({ items: [] });
      if (String(url).endsWith("/issues") && init.method === "POST") {
        return jsonResponse({
          number: 99,
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/99",
        });
      }
      return jsonResponse({});
    };
    const client = createGitHubClient({ token, version: "1.3.1", fetchImpl, now: () => 5_000_000 });
    const stores = {
      rate: new RateLimiter({}, { now: () => 5_000_000 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    const result = await client.fileIssue(
      { ...BASE_INPUT, userConfirmed: true, commentOnly: true },
      stores,
    );
    assert.equal(result.ok, false);
    assert.equal(result.status, "needs-confirmation");
    assert.match(result.error || "", /No open issue/i);
    assert.equal(
      calls.filter((c) => c.method === "POST" && c.url.endsWith("/issues")).length,
      0,
    );
    assert.equal(stores.pending.list().length, 0);
  });

  it("commentOnly + open record → comments (no create)", async () => {
    const now = Date.now();
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || "GET" });
      if (String(url).includes("/comments") && init.method === "POST") {
        return jsonResponse({
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/7#issuecomment-1",
        });
      }
      return jsonResponse({});
    };
    const client = createGitHubClient({ token, version: "1.3.1", fetchImpl, now: () => now });
    const stores = {
      rate: new RateLimiter({}, { now: () => now }),
      dedupe: createDedupeStore({
        [BASE_INPUT.fingerprint]: {
          number: 7,
          url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/7",
          state: "open",
          lastSeen: now,
          confirmed: true,
        },
      }),
      pending: createPendingQueue(),
    };
    const result = await client.fileIssue(
      { ...BASE_INPUT, userConfirmed: true, commentOnly: true },
      stores,
    );
    assert.equal(result.ok, true);
    assert.equal(result.status, "commented");
    assert.equal(result.number, 7);
    assert.equal(
      calls.filter((c) => c.method === "POST" && c.url.endsWith("/issues")).length,
      0,
    );
    assert.ok(calls.some((c) => c.method === "POST" && c.url.includes("/comments")));
  });

  it("no commentOnly + userConfirmed → creates", async () => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || "GET" });
      if (String(url).includes("/search/issues")) return jsonResponse({ items: [] });
      if (String(url).endsWith("/issues") && init.method === "POST") {
        return jsonResponse({
          number: 88,
          html_url: "https://github.com/mastdest-max/msv80-windows-flasher/issues/88",
        });
      }
      return jsonResponse({});
    };
    const client = createGitHubClient({ token, version: "1.3.1", fetchImpl, now: () => 5_200_000 });
    const stores = {
      rate: new RateLimiter({}, { now: () => 5_200_000 }),
      dedupe: createDedupeStore(),
      pending: createPendingQueue(),
    };
    const result = await client.fileIssue(
      { ...BASE_INPUT, userConfirmed: true, fingerprint: "fedcba9876543210" },
      stores,
    );
    assert.equal(result.ok, true);
    assert.equal(result.status, "created");
    assert.equal(result.number, 88);
    assert.equal(
      calls.filter((c) => c.method === "POST" && c.url.endsWith("/issues")).length,
      1,
    );
  });
});

describe("fingerprint legacy migration", () => {
  it("lookupDedupeEntry finds open legacy fingerprint and aliases new key", () => {
    const sig = "bad cable dead cafe on flash";
    const legacyFp = computeFingerprintLegacy("flash", sig);
    const newFp = computeFingerprint("flash", sig);
    assert.notEqual(legacyFp, newFp);

    const dedupe = createDedupeStore({
      [legacyFp]: {
        number: 99,
        url: "https://example/99",
        state: "open",
        lastSeen: Date.now(),
        confirmed: true,
      },
    });
    const resolved = lookupDedupeEntry(dedupe, newFp, { category: "flash", signature: sig });
    assert.ok(resolved.entry);
    assert.equal(resolved.entry.number, 99);
    assert.equal(resolved.alias, true);
    // New fingerprint now aliases the same open issue (comment, don't create)
    assert.equal(dedupe.get(newFp)?.number, 99);
    assert.equal(dedupe.get(newFp)?.state, "open");
  });

  it("prefix match aliases shorter/longer open fingerprint", () => {
    const short = "abcdef0123456789";
    const long = "abcdef0123456789dead";
    const dedupe = createDedupeStore({
      [short]: { number: 3, url: "https://example/3", state: "open", lastSeen: Date.now() },
    });
    const resolved = lookupDedupeEntry(dedupe, long);
    assert.equal(resolved.entry?.number, 3);
    assert.equal(resolved.alias, true);
  });
});
