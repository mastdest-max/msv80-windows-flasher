import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_WS_PAYLOAD,
  assembleWsMessages,
  emptyAssembleState,
  encodeWsFrame,
  parseWsFrames,
} from "../desktop/ws-frames.mjs";

function maskFrame(raw, mask = Buffer.from([1, 2, 3, 4])) {
  const second = raw[1];
  const lenField = second & 0x7f;
  let headerLen = 2;
  if (lenField === 126) headerLen = 4;
  else if (lenField === 127) headerLen = 10;
  const payload = raw.subarray(headerLen);
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
  const out = Buffer.alloc(headerLen + 4 + masked.length);
  raw.copy(out, 0, 0, headerLen);
  out[1] = second | 0x80;
  mask.copy(out, headerLen);
  masked.copy(out, headerLen + 4);
  return out;
}

describe("ws-frames", () => {
  it("encodes small, 16-bit, and 64-bit lengths", () => {
    const small = encodeWsFrame(0x1, "ok");
    assert.equal(small[0] & 0x0f, 0x1);
    assert.equal(small[1], 2);

    const mid = encodeWsFrame(0x2, Buffer.alloc(200, 7));
    assert.equal(mid[1], 126);
    assert.equal(mid.readUInt16BE(2), 200);

    const big = encodeWsFrame(0x2, Buffer.alloc(70000, 9));
    assert.equal(big[1], 127);
    assert.equal(big.readUInt32BE(2), 0);
    assert.equal(big.readUInt32BE(6), 70000);
  });

  it("parses a masked text frame and leaves remainder", () => {
    const framed = maskFrame(encodeWsFrame(0x1, "ok"));
    const extra = Buffer.from([0xaa]);
    const parsed = parseWsFrames(Buffer.concat([framed, extra]));
    assert.equal(parsed.frames.length, 1);
    assert.equal(parsed.frames[0].opcode, 0x1);
    assert.equal(parsed.frames[0].payload.toString(), "ok");
    assert.deepEqual(parsed.rest, extra);
    assert.equal(parsed.error, undefined);
  });

  it("rejects unmasked client frames", () => {
    const raw = encodeWsFrame(0x1, "ok");
    const parsed = parseWsFrames(raw, { requireMasked: true });
    assert.equal(parsed.error, "unmasked client frame");
  });

  it("rejects oversized payloads and high 64-bit lengths", () => {
    const over = encodeWsFrame(0x2, Buffer.alloc(MAX_WS_PAYLOAD + 1, 1));
    const parsed = parseWsFrames(maskFrame(over));
    assert.equal(parsed.error, "payload too large");

    const header = Buffer.alloc(10);
    header[0] = 0x82;
    header[1] = 0x7f;
    header.writeUInt32BE(1, 2);
    header.writeUInt32BE(0, 6);
    const bad = parseWsFrames(Buffer.concat([header, Buffer.alloc(4)]));
    assert.equal(bad.error, "payload length exceeds 32-bit range");
  });

  it("assembles fragmented messages and handles close/ping/pong", () => {
    const state = emptyAssembleState();
    const part1 = { opcode: 0x2, fin: false, payload: Buffer.from([1, 2]) };
    const part2 = { opcode: 0x0, fin: true, payload: Buffer.from([3]) };
    const mid = assembleWsMessages([part1], state);
    assert.equal(mid.messages.length, 0);
    const done = assembleWsMessages([part2], state);
    assert.equal(done.messages.length, 1);
    assert.deepEqual(done.messages[0].payload, Buffer.from([1, 2, 3]));

    const ctrl = assembleWsMessages(
      [
        { opcode: 0x8, fin: true, payload: Buffer.from([0x03, 0xe8]) },
        { opcode: 0x9, fin: true, payload: Buffer.from("ping") },
        { opcode: 0xa, fin: true, payload: Buffer.alloc(0) },
      ],
      emptyAssembleState(),
    );
    assert.equal(ctrl.control.length, 3);
    assert.equal(ctrl.messages.length, 0);
  });

  it("rejects non-zero RSV bits and unknown/reserved opcodes", () => {
    const rsv = Buffer.from([0x91, 0x80, 1, 2, 3, 4]); // text opcode with RSV1
    assert.equal(parseWsFrames(rsv).error, "RSV bits must be clear");

    // Build masked opcode-3 frame explicitly:
    const op3 = Buffer.from([0x83, 0x80, 1, 2, 3, 4]);
    assert.equal(parseWsFrames(op3).error, "unknown opcode");

    const reservedCtrl = Buffer.from([0x8b, 0x80, 1, 2, 3, 4]); // opcode 0xB
    assert.equal(parseWsFrames(reservedCtrl).error, "unknown opcode");

    const assembled = assembleWsMessages([{ opcode: 0x3, fin: true, payload: Buffer.alloc(0) }], emptyAssembleState());
    assert.equal(assembled.error, "unknown opcode");
  });
});
