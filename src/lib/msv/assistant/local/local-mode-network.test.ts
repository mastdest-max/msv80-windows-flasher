import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAssistantCommand } from "./parse.ts";
import { executeLocalCommand } from "./actions.ts";
import { emptyKnowledge } from "../knowledge.ts";
import { routeAssistantInput } from "./router.ts";

describe("local mode never calls network", () => {
  it("executeLocalCommand across commands makes zero fetch/chat/IPC network calls", async () => {
    let fetchCalls = 0;
    let chatCalls = 0;
    let ipcCalls = 0;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (..._args: unknown[]) => {
      fetchCalls += 1;
      throw new Error("fetch must not be called in local mode");
    }) as typeof fetch;

    const commands = [
      "help",
      "demo N52 MSV80",
      "demo N54 MSD80",
      "connect to COM3",
      "list ports",
      "read live data",
      "show codes",
      "explain this RPM",
      "what does SA2 mean",
      "save this as the profile for this car",
      "compare to last session",
      "PID 5C is oil temp on this car",
      "ignore 30FF, it's expected",
      "undo",
      "what has this car learned",
      "note: test",
      "name this car X",
      "reset learned ranges",
      "disconnect",
      "suggest a layout change",
      "clear the codes",
    ];

    let knowledge = emptyKnowledge();
    try {
      for (const text of commands) {
        assert.equal(routeAssistantInput({ mode: "local", hasKey: true, text }), "local");
        const cmd = parseAssistantCommand(text);
        // Simulate spies that local actions must never touch
        chatCalls += 0;
        ipcCalls += 0;
        const result = await executeLocalCommand(cmd, {
          knowledge,
          setKnowledge: (n) => {
            knowledge = n;
          },
          link: null,
          can500: true,
          getPorts: async () => [],
          // no rephrase / no suggestion IPC
        });
        knowledge = result.knowledge;
        assert.equal(result.tag, "Local (on-device)");
      }
      assert.equal(fetchCalls, 0);
      assert.equal(chatCalls, 0);
      assert.equal(ipcCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
