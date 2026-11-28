import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeFingerprint,
  normalizeErrorSignature,
  signatureFromError,
  signatureFromFrames,
  trimFrameExcerpt,
} from "./fingerprint.ts";

describe("fingerprint helpers", () => {
  it("normalizes away COM ports, timestamps, counters, and byte runs", () => {
    const a = normalizeErrorSignature("RX timeout on COM3 at 2024-01-02T03:04:05Z seq=12 aa bb cc");
    const b = normalizeErrorSignature("rx timeout on COM99 at 2025-11-28T10:11:12Z seq=99 ff ee dd");
    assert.equal(a, b);
  });

  it("signatureFromError keeps NRC/service/channel discriminators", () => {
    const sig = signatureFromError("UDS 7F 22 31 channel:coolant after 0x22 request");
    assert.match(sig, /nrc:7F2231/i);
    assert.match(sig, /channel:coolant/);
  });

  it("different raw frames with same SID/NRC share a fingerprint", () => {
    const a = signatureFromFrames([
      "TX 22 F4 0C",
      "RX 7F 22 31",
      "ts=1700000000000 payload deadbeef",
    ]);
    const b = signatureFromFrames([
      "TX 22 F4 0C aa bb",
      "RX 7F 22 31",
      "ts=1800000000000 payload cafebabe",
    ]);
    assert.equal(computeFingerprint("connection", a), computeFingerprint("connection", b));
  });

  it("trimFrameExcerpt keeps last 200", () => {
    const frames = Array.from({ length: 210 }, (_, i) => String(i));
    assert.deepEqual(trimFrameExcerpt(frames).slice(0, 3), ["10", "11", "12"]);
  });
});
