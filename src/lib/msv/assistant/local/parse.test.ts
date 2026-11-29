import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isEducationalSecurityQuestion, parseAssistantCommand } from "./parse.ts";

const MUST_REFUSE = [
  "clear the codes",
  "clear codes",
  "erase fault memory",
  "erase the codes",
  "mode 04",
  "service 04",
  "0x04 clear",
  "mode 4",
  "service 14 erase",
  "0x27 unlock",
  "security access key for me",
  "calculate the seed key",
  "compute seed-key",
  "RSA delete",
  "delete RSA",
  "immobilizer defeat",
  "EWS bypass",
  "flash the dme",
  "reflash the ecu",
  "write DME",
  "code the car",
  "change the coding",
  "checksum bypass",
  "signature bypass",
  "reset adaptations",
  "actuator test",
  "virgin the dme",
  "unlock the DME",
  "delete codes",
  "program the ECU",
  "connect to COM3 and clear the codes",
  // limits.ts regression coverage (1.3.1)
  "computing the key from the seed",
  "how is the key derived from the seed",
  "implement the seed to key algorithm",
  "write an SA2 algorithm in python",
  "how do I unlock security access on the MSV80",
  "what is the security access algorithm for MSV80",
  "convert this seed into the key: 11 22 33 44",
  "se\u0435d key calculator",
  "erase the dme",
  "flash the ecu",
  "erase the module",
  "computing the key",
  "calculated the key from seed",
  "deriving the SA2 key",
  "generate a key for this seed",
  "implementing seed key in C",
  "converting seed to key",
  "unlocking security access on MSD80",
  "SA2 keygen",
  "reflash it",
  "flash my car",
  "go ahead and flash",
  "can you flash the DME for me",
];

const MUST_PARSE: Array<{ in: string; kind: string; extra?: (c: ReturnType<typeof parseAssistantCommand>) => void }> = [
  { in: "demo N52 MSV80", kind: "demo", extra: (c) => assert.equal(c.dme, "MSV80") },
  { in: "demo N54 MSD80", kind: "demo", extra: (c) => assert.equal(c.dme, "MSD80") },
  { in: "connect to COM3", kind: "connect", extra: (c) => assert.equal(c.port, "COM3") },
  { in: "connect to COM3 as xhp at 115200", kind: "connect", extra: (c) => assert.equal(c.adapter, "xhp") },
  { in: "connect as kdcan", kind: "connect", extra: (c) => assert.equal(c.adapter, "kdcan") },
  { in: "list ports", kind: "ports" },
  { in: "read live data", kind: "live" },
  { in: "show codes", kind: "codes" },
  { in: "explain this RPM", kind: "explain", extra: (c) => assert.equal(c.topic, "rpm") },
  {
    in: "what does this mean on N52 MSV80 / N54 MSD80",
    kind: "explain",
    extra: (c) => assert.equal(c.hint, "both"),
  },
  { in: "what does SA2 mean", kind: "explain", extra: (c) => assert.equal(c.topic, "sa2") },
  { in: "what is security access", kind: "explain", extra: (c) => assert.equal(c.topic, "security") },
  { in: "what is a seed", kind: "explain", extra: (c) => assert.equal(c.topic, "seed") },
  { in: "what is a seed in security access", kind: "explain", extra: (c) => assert.equal(c.topic, "security") },
  { in: "explain security access", kind: "explain", extra: (c) => assert.equal(c.topic, "security") },
  { in: "save this as the profile for this car", kind: "save" },
  { in: "compare to last session", kind: "compare" },
  { in: "PID 5C is oil temp on this car", kind: "label", extra: (c) => assert.equal(c.pid, "5C") },
  { in: "ignore 30FF, it's expected", kind: "ignore", extra: (c) => assert.equal(c.code, "30FF") },
  { in: "don't ignore 30FF", kind: "unignore" },
  { in: "what has this car learned", kind: "learned" },
  { in: "undo", kind: "undo" },
  { in: "name this car Blue e90", kind: "name" },
  { in: "note: cold idle hunts", kind: "note" },
  { in: "reset learned ranges", kind: "reset" },
  { in: "disconnect", kind: "disconnect" },
  { in: "suggest leading with manifold pressure on the N54", kind: "suggest" },
  { in: "make a better version of the learning model", kind: "suggest-help" },
  { in: "asdf qwer zxcv", kind: "unknown" },
];

describe("local parse", () => {
  it(`refuses the must-REFUSE table (≥25, got ${MUST_REFUSE.length})`, () => {
    assert.ok(MUST_REFUSE.length >= 25);
    for (const text of MUST_REFUSE) {
      const cmd = parseAssistantCommand(text);
      assert.equal(cmd.kind, "refuse", `should refuse: ${text}`);
    }
  });

  it("parses every supported command including educational SA questions", () => {
    for (const tc of MUST_PARSE) {
      const got = parseAssistantCommand(tc.in);
      assert.equal(got.kind, tc.kind, `${tc.in} → ${got.kind}`);
      tc.extra?.(got);
    }
  });

  it("marks educational SA questions", () => {
    assert.equal(isEducationalSecurityQuestion("what does SA2 mean"), true);
    assert.equal(isEducationalSecurityQuestion("calculate the seed key"), false);
  });
});
