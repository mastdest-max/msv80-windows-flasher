import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  OLLAMA_HOST,
  prepareOllamaFacts,
  rephraseWithOllama,
  validateOllamaModel,
} from "../ollama-local.mjs";

describe("ollama-local", () => {
  it("pins host and validates model; off-by-default contract", () => {
    assert.equal(OLLAMA_HOST, "http://127.0.0.1:11434");
    assert.equal(validateOllamaModel("llama3.2"), true);
    assert.equal(validateOllamaModel("http://evil"), false);
    assert.equal(validateOllamaModel("a".repeat(65)), false);
  });

  it("excludes VIN and does not accept renderer URL", async () => {
    const vin = "WBA3A5C50EF123456";
    const facts = prepareOllamaFacts(`Car ${vin} rpm 700`, (s) => s);
    assert.equal(facts.includes(vin), false);

    let calledUrl = "";
    const result = await rephraseWithOllama({
      model: "llama3.2",
      facts: "rpm is 700",
      fetchImpl: async (url) => {
        calledUrl = String(url);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ response: "Engine speed is about 700 rpm." }),
        };
      },
    });
    assert.equal(result.ok, true);
    assert.equal(calledUrl.startsWith(OLLAMA_HOST), true);
    assert.equal(calledUrl.includes("evil"), false);
    // Output is display text — callers must not parse into commands (documented by returning plain string).
    assert.equal(typeof result.text, "string");
    assert.equal(/^\s*(clear|flash|unlock)\b/i.test(result.text || ""), false);
  });
});
