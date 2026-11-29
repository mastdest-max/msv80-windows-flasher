import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAssistantMode, routeAssistantInput } from "./router.ts";

describe("router", () => {
  it("defaults to local without a key", () => {
    assert.equal(defaultAssistantMode(false, null), "local");
    assert.equal(defaultAssistantMode(true, null), "grok");
    assert.equal(defaultAssistantMode(true, "local"), "local");
    assert.equal(defaultAssistantMode(false, "grok"), "grok");
  });

  it("routes local / grok / local-fallback", () => {
    assert.equal(routeAssistantInput({ mode: "local", hasKey: false, text: "hi" }), "local");
    assert.equal(routeAssistantInput({ mode: "local", hasKey: true, text: "hi" }), "local");
    assert.equal(routeAssistantInput({ mode: "grok", hasKey: true, text: "hi" }), "grok");
    assert.equal(routeAssistantInput({ mode: "grok", hasKey: false, text: "hi" }), "local-fallback");
  });
});
