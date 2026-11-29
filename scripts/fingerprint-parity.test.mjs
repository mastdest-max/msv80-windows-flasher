import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeFingerprint as desktopFp,
  normalizeErrorSignature as desktopNorm,
  signatureFromError as desktopSig,
} from "../desktop/github-issues.mjs";
import {
  computeFingerprint as srcFp,
  normalizeErrorSignature as srcNorm,
  signatureFromError as srcSig,
} from "../src/lib/msv/assistant/fingerprint.ts";

const VECTORS = [
  "Unexpected byte 5A at 0x40F1C2",
  "Unexpected byte 7C at 0x40F1FF",
  "Negative response 7F 22 31 on COM3 at 2024-01-02T03:04:05Z payload aa bb cc",
  "Negative response 7F 22 31 on COM12 at 2025-11-28T10:11:12Z payload 99 88 77",
  "TypeError: boom \"x\" path=/home/alice/a.ts:10:2",
  "TypeError: boom \"y\" path=/home/bob/b.ts:99:8",
  "channel:coolant frozen",
  "channel:rpm frozen",
  "RX timeout after service 22 on frame 1200",
];

describe("fingerprint parity (src ↔ desktop)", () => {
  it("normalizeErrorSignature and computeFingerprint match on fixed vectors", () => {
    for (const v of VECTORS) {
      assert.equal(srcNorm(v), desktopNorm(v), `norm mismatch: ${v}`);
      assert.equal(srcSig(v), desktopSig(v), `sig mismatch: ${v}`);
      assert.equal(
        srcFp("assistant", srcSig(v)),
        desktopFp("assistant", desktopSig(v)),
        `fp mismatch: ${v}`,
      );
    }
  });

  it("different bytes collapse; different class/NRC diverge (both sides)", () => {
    const a = "Unexpected byte 5A";
    const b = "Unexpected byte 7C";
    assert.equal(srcFp("assistant", srcSig(a)), srcFp("assistant", srcSig(b)));
    assert.equal(desktopFp("assistant", desktopSig(a)), desktopFp("assistant", desktopSig(b)));

    assert.notEqual(
      srcFp("connection", srcSig("7F 22 31")),
      srcFp("connection", srcSig("7F 22 33")),
    );
    assert.notEqual(
      desktopFp("connection", desktopSig("7F 22 31")),
      desktopFp("connection", desktopSig("7F 22 33")),
    );
  });

  it("ordinary words bad/add/dead/cafe/face stay (parity)", () => {
    const msg = "bad add dead cafe face frame";
    assert.equal(srcNorm(msg), desktopNorm(msg));
    assert.match(srcNorm(msg), /\bbad\b/);
    assert.match(srcNorm(msg), /\bdead\b/);
    assert.match(srcNorm(msg), /\bcafe\b/);
  });
});
