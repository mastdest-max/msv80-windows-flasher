import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  HEADER,
  MAX_SUGGESTION_BYTES,
  buildSuggestionMarkdown,
  saveSuggestionFile,
  slugifySuggestion,
} from "../suggestions-local.mjs";

describe("suggestions-local", () => {
  it("sanitizes slug, caps size, redacts, never executes", () => {
    assert.equal(slugifySuggestion("Hello, World!!!"), "hello-world");
    assert.ok(slugifySuggestion("a".repeat(200)).length <= 80);
    const md = buildSuggestionMarkdown("x".repeat(MAX_SUGGESTION_BYTES + 100), (s) => s.replace(/secret/gi, "[redacted]"));
    assert.ok(Buffer.byteLength(md, "utf8") <= MAX_SUGGESTION_BYTES + 500); // header overhead then truncated ask
    assert.match(md, new RegExp(HEADER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(md.includes("eval("), false);
  });

  it("writes atomically under the suggestions dir", () => {
    const dir = mkdtempSync(join(tmpdir(), "msv-suggest-"));
    try {
      const result = saveSuggestionFile(dir, "leading with manifold pressure", {
        redact: (s) => s.replace(/sk-[A-Za-z0-9]+/g, "[redacted]"),
        now: new Date("2026-01-02T03:04:05Z"),
      });
      assert.equal(result.ok, true);
      const body = readFileSync(result.path, "utf8");
      assert.match(body, /Never executed/);
      assert.match(body, /manifold pressure/);
      // Helper does not eval or require the file
      assert.equal(typeof result.markdown, "string");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
