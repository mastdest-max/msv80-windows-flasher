import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { atomicWriteJson, readJsonFile } from "../desktop/atomic-json.mjs";

describe("atomicWriteJson / readJsonFile", () => {
  it("never truncates; 1.5 MB JSON round-trips intact", () => {
    const dir = mkdtempSync(join(tmpdir(), "msv-atomic-"));
    try {
      const file = join(dir, "knowledge.json");
      const payload = { version: 1, blob: "x".repeat(1_500_000) };
      const text = JSON.stringify(payload);
      assert.ok(text.length > 1_500_000);
      atomicWriteJson(file, text, { maxBytes: 2 * 1024 * 1024 });
      const round = JSON.parse(readFileSync(file, "utf8"));
      assert.equal(round.blob.length, 1_500_000);
      assert.equal(round.version, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses writes over maxBytes instead of truncating", () => {
    const dir = mkdtempSync(join(tmpdir(), "msv-atomic-"));
    try {
      const file = join(dir, "state.json");
      assert.throws(() => atomicWriteJson(file, "y".repeat(1000), { maxBytes: 100 }));
      assert.equal(existsSync(file), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("oversized pending capture can be stripped and retried under 512 KB cap", () => {
    const dir = mkdtempSync(join(tmpdir(), "msv-atomic-"));
    try {
      const file = join(dir, "pending.json");
      const huge = "x".repeat(400_000);
      const items = [
        { fingerprint: "aaaaaaaaaaaaaaaa", fullCapture: huge, title: "a" },
        { fingerprint: "bbbbbbbbbbbbbbbb", fullCapture: huge, title: "b" },
      ];
      const oversized = JSON.stringify(items);
      assert.ok(oversized.length > 512 * 1024);
      assert.throws(() => atomicWriteJson(file, oversized, { maxBytes: 512 * 1024 }));
      for (const item of items) item.fullCapture = "";
      const pruned = JSON.stringify(items);
      assert.ok(pruned.length < 512 * 1024);
      atomicWriteJson(file, pruned, { maxBytes: 512 * 1024 });
      assert.equal(JSON.parse(readFileSync(file, "utf8")).length, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("quarantines corrupt / oversize files instead of silent reset without rename", () => {
    const dir = mkdtempSync(join(tmpdir(), "msv-atomic-"));
    try {
      const file = join(dir, "bad.json");
      writeFileSync(file, "{not json", "utf8");
      const logs = [];
      const value = readJsonFile(file, { ok: true }, { onQuarantine: (m) => logs.push(m) });
      assert.deepEqual(value, { ok: true });
      assert.equal(existsSync(file), false);
      assert.ok(logs.some((l) => /corrupt|quarantined/i.test(l)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
