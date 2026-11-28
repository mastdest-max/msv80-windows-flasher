import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const scriptsStore = join(here, "repository-store.mjs");
const desktopStore = join(here, "..", "desktop", "repository-store.mjs");

describe("repository-store", () => {
  it("exports handleRepository and repositoryPlugin", async () => {
    const mod = await import(pathToFileURL(scriptsStore).href);
    assert.equal(typeof mod.handleRepository, "function");
    assert.equal(typeof mod.repositoryPlugin, "function");
  });

  it("desktop and scripts copies both export handleRepository", async () => {
    const scriptsMod = await import(pathToFileURL(scriptsStore).href);
    const desktopMod = await import(pathToFileURL(desktopStore).href);
    assert.equal(typeof scriptsMod.handleRepository, "function");
    assert.equal(typeof desktopMod.handleRepository, "function");
    // desktop:build copies scripts → desktop; keep sources aligned so that copy stays valid
    assert.equal(readFileSync(scriptsStore, "utf8"), readFileSync(desktopStore, "utf8"));
  });
});
