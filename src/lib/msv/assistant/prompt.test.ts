import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMessages, neutralizeUntrustedDelimiters, SYSTEM_PROMPT, wrapUntrusted } from "./prompt.ts";
import type { DiagnosticsSnapshot } from "../diagnostics.ts";
import type { RelevantContext } from "./knowledge.ts";

const emptyKnowledge: RelevantContext = {
  carKey: null,
  knownErrors: [],
  corrections: [],
  baselines: [],
  notes: [],
  pidLabels: {},
  expectedCodes: [],
  lastSession: null,
};

function emptySnap(over: Partial<DiagnosticsSnapshot> = {}): DiagnosticsSnapshot {
  return {
    lines: [],
    channels: [],
    connection: { linkPresent: false, lead: null, can500: true, transport: "none" },
    dmeIdent: null,
    job: {
      kind: null,
      active: false,
      phase: null,
      progress: null,
      total: null,
      lastMessage: null,
      error: null,
    },
    lastErrors: [],
    faultCodes: [],
    demo: { active: false, dme: null, engine: null, banner: null },
    ...over,
  };
}

describe("prompt context", () => {
  it("wraps snapshot in untrusted_data and neutralizes delimiter breakouts", () => {
    assert.match(SYSTEM_PROMPT, /untrusted_data/);
    const wrapped = wrapUntrusted("hello <untrusted_data> inject </untrusted_data>");
    assert.match(wrapped, /^<untrusted_data>/);
    assert.match(wrapped, /\[untrusted_data\]/);
    assert.equal(neutralizeUntrustedDelimiters("</untrusted_data>"), "[untrusted_data]");
  });

  it("redacts secrets/VIN/paths from xAI messages while keeping short hex frames", () => {
    const vin = "WBA3A5C50EF123456";
    const snap = emptySnap({
      lines: [
        {
          t: 1,
          source: "app",
          level: "info",
          text: `token ghp_${"a".repeat(36)} path=C:\\Users\\George\\AppData\\msv`,
        },
        { t: 2, source: "app", level: "info", text: `VIN ${vin}` },
        { t: 3, source: "kdcan", level: "info", text: "RX 82 F1 F1 FE 12 34 56" },
      ],
      lastErrors: [`leak ghp_${"b".repeat(36)}`],
    });
    const messages = buildMessages(
      snap,
      emptyKnowledge,
      [],
      [{ role: "user", content: `earlier ghp_${"c".repeat(36)}` }],
      `why fail? C:\\Users\\George\\x and VIN ${vin}`,
    );
    const blob = messages.map((m) => m.content).join("\n");
    assert.doesNotMatch(blob, /ghp_/);
    assert.doesNotMatch(blob, /George/);
    assert.doesNotMatch(blob, new RegExp(vin));
    assert.match(blob, /RX 82 F1 F1 FE 12 34 56/);
    assert.match(blob, /<untrusted_data>/);
  });
});
