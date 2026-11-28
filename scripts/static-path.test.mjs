import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { join } from "node:path";
import { resolveStaticPath } from "../desktop/static-path.mjs";

const dist = join("/tmp", "msv-static-dist");

describe("resolveStaticPath", () => {
  it("maps root to index.html", () => {
    const r = resolveStaticPath(dist, "/");
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.file, join(dist, "index.html"));
  });

  it("rejects traversal ..%2f", () => {
    const r = resolveStaticPath(dist, "/..%2fetc/passwd");
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.status === 404 || r.status === 400);
  });

  it("rejects encoded %2e%2e/", () => {
    const r = resolveStaticPath(dist, "/%2e%2e/secret");
    assert.equal(r.ok, false);
  });

  it("rejects backslashes escaping the root", () => {
    const r = resolveStaticPath(dist, "/..\\..\\windows\\system32");
    assert.equal(r.ok, false);
  });

  it("answers 400 for bad percent-encoding", () => {
    const r = resolveStaticPath(dist, "/%E0%A4%A");
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.status, 400);
  });

  it("rejects NUL bytes", () => {
    const r = resolveStaticPath(dist, "/%00index.html");
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.status, 400);
  });

  it("rejects sibling dir prefix like dist-evil", () => {
    const evil = resolveStaticPath(dist, "/../msv-static-dist-evil/x");
    assert.equal(evil.ok, false);
    // Also ensure a path that would startWith(dist) but escape via rename trick is contained.
    const contained = resolveStaticPath(dist, "/assets/app.js");
    assert.equal(contained.ok, true);
    if (contained.ok) assert.equal(contained.file, join(dist, "assets", "app.js"));
  });
});
