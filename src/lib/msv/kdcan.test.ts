import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bmwChecksum,
  createIsoTpTelegram,
  ignitionRequest,
  kwpBodies,
  kwpFrame,
  parseEchoReply,
  versionRequest,
  voltageRequest,
  withChecksum,
} from "./kdcan.ts";

describe("kdcan", () => {
  it("checksums match known adapter telegrams", () => {
    const ignition = ignitionRequest();
    assert.deepEqual([...ignition], [0x82, 0xf1, 0xf1, 0xfe, 0xfe, bmwChecksum(Uint8Array.of(0x82, 0xf1, 0xf1, 0xfe, 0xfe))]);
    assert.equal(versionRequest()[3], 0xfd);
    assert.equal(voltageRequest()[3], 0xfc);
    assert.equal(withChecksum([1, 2, 3, 0])[3], bmwChecksum(Uint8Array.of(1, 2, 3)));
  });

  it("createIsoTpTelegram keeps type 03 framing and rejects huge payloads", () => {
    const payload = Uint8Array.of(0x1a, 0x90);
    const telegram = createIsoTpTelegram(0x6f1, 0x612, payload, true);
    assert.equal(telegram[1], 0x03);
    assert.equal(telegram[3], 0x01);
    assert.equal(telegram[7], 0x06);
    assert.equal(telegram[8], 0xf1);
    assert.equal(telegram[9], 0x06);
    assert.equal(telegram[10], 0x12);
    assert.equal(telegram[11], 0);
    assert.equal(telegram[12], 2);
    assert.equal(telegram[telegram.length - 1], bmwChecksum(telegram.subarray(0, telegram.length - 1)));
    assert.throws(() => createIsoTpTelegram(0x6f1, 0x612, new Uint8Array(0x10000)), /too long/);
  });

  it("parseEchoReply finds a checksummed reply after the echo", () => {
    const sent = ignitionRequest();
    const reply = withChecksum([0x82, 0xf1, 0xf1, 0xfe, 0x01, 0x00]);
    const rx = new Uint8Array(sent.length + reply.length);
    rx.set(sent, 0);
    rx.set(reply, sent.length);
    const found = parseEchoReply(sent, rx, 6);
    assert.ok(found);
    assert.deepEqual([...found!], [...reply]);
  });

  it("kwpFrame short and long forms", () => {
    const short = kwpFrame(0x12, Uint8Array.of(0x1a, 0x90));
    assert.equal(short[0], 0x80 | 2);
    assert.equal(short[1], 0x12);
    assert.equal(short[2], 0xf1);
    assert.equal(short[short.length - 1], bmwChecksum(short.subarray(0, short.length - 1)));

    const longPayload = new Uint8Array(64).fill(0x11);
    const long = kwpFrame(0x12, longPayload);
    assert.equal(long[0], 0x80);
    assert.equal(long[3], 64);
    assert.equal(long.length, 64 + 5);
  });

  it("kwpBodies parses ok and NRC frames", () => {
    const okFrame = withChecksum([0x80 | 3, 0xf1, 0x12, 0x5a, 0x90, 0x41, 0x00]);
    const nrcFrame = withChecksum([0x80 | 3, 0xf1, 0x12, 0x7f, 0x22, 0x33, 0x00]);
    const bodies = kwpBodies(Uint8Array.of(...okFrame, ...nrcFrame));
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].kind, "ok");
    if (bodies[0].kind === "ok") {
      assert.equal(bodies[0].service, 0x5a);
      assert.deepEqual([...bodies[0].data], [0x90, 0x41]);
    }
    assert.equal(bodies[1].kind, "nrc");
    if (bodies[1].kind === "nrc") {
      assert.equal(bodies[1].service, 0x22);
      assert.equal(bodies[1].nrc, 0x33);
    }
  });
});
