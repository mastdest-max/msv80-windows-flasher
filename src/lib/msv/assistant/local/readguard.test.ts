import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkPayload, guardPayload } from "./readguard.ts";

describe("readguard", () => {
  it("allows documented reads", () => {
    assert.equal(checkPayload([0x01, 0x0c]).ok, true);
    assert.equal(checkPayload([0x02, 0x05, 0x00]).ok, true);
    assert.equal(checkPayload([0x03]).ok, true);
    assert.equal(checkPayload([0x07]).ok, true);
    assert.equal(checkPayload([0x09, 0x00]).ok, true);
    assert.equal(checkPayload([0x09, 0x02]).ok, true);
    assert.equal(checkPayload([0x09, 0x0a]).ok, true);
    assert.equal(checkPayload([0x1a, 0x80]).ok, true);
    assert.equal(checkPayload([0x1a, 0x90]).ok, true);
    assert.equal(checkPayload([0x18, 0x02, 0xff, 0xff]).ok, true);
    assert.equal(checkPayload([0x18, 0x02, 0xff, 0x00]).ok, true);
  });

  it("denies writes and unknown services", () => {
    const denied = [
      [0x04],
      [0x10, 0x86],
      [0x14],
      [0x27, 0x01],
      [0x2c, 0x01],
      [0x2e, 0x01, 0x02],
      [0x31, 0x01],
      [0x34, 0x00],
      [0x36, 0x00],
      [0x37],
      [0x3e],
      [0x18, 0x00, 0xff, 0x00],
      [0x01],
      [0x01, 0x0c, 0x0d],
      [0x09, 0x01],
      [0x1a, 0x99],
    ];
    for (const p of denied) {
      assert.equal(checkPayload(p).ok, false, `should deny ${p.map((b) => b.toString(16)).join(" ")}`);
    }
    assert.throws(() => guardPayload([0x27, 0x01]));
  });
});
