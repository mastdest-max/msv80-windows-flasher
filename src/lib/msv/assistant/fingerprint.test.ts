import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeFingerprint,
  fingerprintForToolDraft,
  normalizeErrorSignature,
  normalizeTitleForFingerprint,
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

  it("does not collapse ordinary words bad/add/dead/cafe/face as hex tokens", () => {
    const kept = normalizeErrorSignature("bad add dead cafe face frame");
    assert.match(kept, /\bbad\b/);
    assert.match(kept, /\badd\b/);
    assert.match(kept, /\bdead\b/);
    assert.match(kept, /\bcafe\b/);
    assert.match(kept, /\bface\b/);
    // Digit-containing hex tokens still collapse
    assert.equal(normalizeErrorSignature("byte 5A"), normalizeErrorSignature("byte 7C"));
  });

  it("same exception with different hex bytes/addresses → same fingerprint", () => {
    const a = signatureFromError("Unexpected byte 5A at 0x40F1C2");
    const b = signatureFromError("Unexpected byte 7C at 0x40F1FF");
    assert.equal(computeFingerprint("assistant", a), computeFingerprint("assistant", b));

    const c = signatureFromError('ProtocolError: bad frame "deadbeef" path=C:\\Users\\A\\x.ts:12:3');
    const d = signatureFromError('ProtocolError: bad frame "cafebabe" path=C:\\Users\\B\\y.ts:99:1');
    assert.equal(computeFingerprint("assistant", c), computeFingerprint("assistant", d));
  });

  it("different exception class / NRC / service / channel → different", () => {
    const exA = signatureFromError("TypeError: unexpected");
    const exB = signatureFromError("RangeError: unexpected");
    assert.notEqual(computeFingerprint("assistant", exA), computeFingerprint("assistant", exB));

    const nrcA = signatureFromError("7F 22 31 service denied");
    const nrcB = signatureFromError("7F 22 33 service denied");
    assert.notEqual(computeFingerprint("connection", nrcA), computeFingerprint("connection", nrcB));

    const sidA = signatureFromFrames(["TX 10 03", "RX 50 03"]);
    const sidB = signatureFromFrames(["TX 22 F4 0C", "RX 62 F4 0C 12 34"]);
    assert.notEqual(computeFingerprint("flash", sidA), computeFingerprint("flash", sidB));

    const chA = signatureFromError("channel:coolant frozen");
    const chB = signatureFromError("channel:rpm frozen");
    assert.notEqual(computeFingerprint("data-point", chA), computeFingerprint("data-point", chB));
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

  it("tool draft fingerprint ignores free-form summary; uses errors or normalized title", () => {
    const a = fingerprintForToolDraft({
      category: "flash",
      title: "Flash failed at block 3",
      lastErrors: ["Unexpected byte 5A"],
    });
    const b = fingerprintForToolDraft({
      category: "flash",
      title: "Flash failed at block 3 — totally different summary text",
      lastErrors: ["Unexpected byte 7C"],
    });
    assert.equal(a, b);

    const titleOnly = fingerprintForToolDraft({
      category: "other",
      title: "Repeated connect failure on COM3 at 12:00",
    });
    const titleOnly2 = fingerprintForToolDraft({
      category: "other",
      title: "Repeated connect failure on COM12 at 99:00",
    });
    assert.equal(titleOnly, titleOnly2);
    assert.equal(
      normalizeTitleForFingerprint("Hello COM3 123"),
      normalizeTitleForFingerprint("Hello COM99 456"),
    );
  });

  it("trimFrameExcerpt keeps last 200", () => {
    const frames = Array.from({ length: 210 }, (_, i) => String(i));
    assert.deepEqual(trimFrameExcerpt(frames).slice(0, 3), ["10", "11", "12"]);
  });
});
