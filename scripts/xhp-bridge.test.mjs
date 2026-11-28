import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { describe, it } from "node:test";
import { createXhpBridge } from "../desktop/xhp-bridge.mjs";
import { encodeWsFrame, parseWsFrames } from "../desktop/ws-frames.mjs";

function maskFrame(raw, mask = randomBytes(4)) {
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

function listenFakeAdapter() {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.on("data", (chunk) => {
        socket.write(chunk);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function wsHandshake(socket, { origin, key = "dGhlIHNhbXBsZSBub25jZQ==" } = {}) {
  const lines = [
    "GET / HTTP/1.1",
    "Host: 127.0.0.1",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Key: ${key}`,
    "Sec-WebSocket-Version: 13",
  ];
  if (origin !== undefined) lines.push(`Origin: ${origin}`);
  lines.push("", "");
  socket.write(lines.join("\r\n"));
  return key;
}

function readHttpAndBody(socket, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timed out waiting for HTTP response"));
    }, timeoutMs);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) return;
      cleanup();
      const head = buf.subarray(0, end).toString("latin1");
      const body = buf.subarray(end + 4);
      const status = Number(head.match(/^HTTP\/1\.\d (\d+)/)?.[1] || 0);
      resolve({ status, head, body, raw: buf });
    };
    const onErr = (err) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onErr);
      socket.off("close", onClose);
    };
    const onClose = () => {
      cleanup();
      const end = buf.indexOf("\r\n\r\n");
      if (end >= 0) {
        const head = buf.subarray(0, end).toString("latin1");
        resolve({ status: Number(head.match(/^HTTP\/1\.\d (\d+)/)?.[1] || 0), head, body: buf.subarray(end + 4), raw: buf });
      } else {
        reject(new Error("closed before HTTP response"));
      }
    };
    socket.on("data", onData);
    socket.on("error", onErr);
    socket.on("close", onClose);
  });
}

function expectAccept(key) {
  return createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
}

async function connectWs(port, origin) {
  const net = await import("node:net");
  const socket = net.connect({ host: "127.0.0.1", port });
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  const key = wsHandshake(socket, { origin });
  const { status, head, body } = await readHttpAndBody(socket);
  assert.equal(status, 101);
  assert.ok(head.toLowerCase().includes(`sec-websocket-accept: ${expectAccept(key)}`.toLowerCase()));
  return { socket, pending: body };
}

function takeFrames(buffer) {
  const parsed = parseWsFrames(buffer, { requireMasked: false });
  return parsed;
}

function waitFrames(socket, initial, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.from(initial || []);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timed out waiting for frames"));
    }, timeoutMs);
    const check = () => {
      const parsed = takeFrames(buf);
      if (parsed.error) {
        cleanup();
        reject(new Error(parsed.error));
        return;
      }
      buf = parsed.rest;
      if (predicate(parsed.frames, buf)) {
        cleanup();
        resolve({ frames: parsed.frames, rest: buf });
      }
    };
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      check();
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
    };
    socket.on("data", onData);
    check();
  });
}

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const listenPort = probe.address().port;
  probe.close();
  await new Promise((r) => probe.once("close", r));
  return listenPort;
}

describe("createXhpBridge", () => {
  it("allowed origin connects, gets ok, echoes bytes both ways", async () => {
    const adapter = await listenFakeAdapter();
    const listenPort = await freePort();
    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [adapter.port],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://127.0.0.1:9"],
      connectTimeoutMs: 500,
      attempts: 3,
      retryDelayMs: 20,
      log: () => {},
    });
    const st = await bridge.start();
    assert.equal(st.listening, true);

    const { socket, pending } = await connectWs(listenPort, "http://127.0.0.1:9");
    const ok = await waitFrames(socket, pending, (frames) => frames.some((f) => f.opcode === 0x1 && f.payload.toString() === "ok"));
    const payload = Buffer.from([0x10, 0x20, 0x30]);
    socket.write(maskFrame(encodeWsFrame(0x2, payload)));
    const echoed = await waitFrames(socket, ok.rest, (frames) => frames.some((f) => f.opcode === 0x2 && f.payload.equals(payload)));
    assert.ok(echoed.frames.length >= 1);

    socket.destroy();
    await bridge.stop();
    adapter.server.close();
  });

  it("missing or foreign Origin gets 403", async () => {
    const listenPort = await freePort();

    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [9],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://127.0.0.1:9"],
      attempts: 1,
      retryDelayMs: 10,
      connectTimeoutMs: 100,
      log: () => {},
    });
    await bridge.start();

    for (const origin of [undefined, "https://evil.example"]) {
      const net = await import("node:net");
      const socket = net.connect({ host: "127.0.0.1", port: listenPort });
      await new Promise((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("error", reject);
      });
      wsHandshake(socket, { origin });
      const { status } = await readHttpAndBody(socket);
      assert.equal(status, 403);
      socket.destroy();
    }

    await bridge.stop();
  });

  it("X-Origin with no real Origin gets 403 (header name must match exactly)", async () => {
    const listenPort = await freePort();
    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [9],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://allowed"],
      attempts: 1,
      retryDelayMs: 10,
      connectTimeoutMs: 100,
      log: () => {},
    });
    await bridge.start();

    const net = await import("node:net");
    const socket = net.connect({ host: "127.0.0.1", port: listenPort });
    await new Promise((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    socket.write(
      [
        "GET / HTTP/1.1",
        "Host: 127.0.0.1",
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "X-Origin: http://allowed",
        "",
        "",
      ].join("\r\n"),
    );
    const { status } = await readHttpAndBody(socket);
    assert.equal(status, 403);
    socket.destroy();
    await bridge.stop();
  });

  it("duplicate Origin headers get 400", async () => {
    const listenPort = await freePort();
    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [9],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://127.0.0.1:9"],
      attempts: 1,
      retryDelayMs: 10,
      connectTimeoutMs: 100,
      log: () => {},
    });
    await bridge.start();

    const net = await import("node:net");
    const socket = net.connect({ host: "127.0.0.1", port: listenPort });
    await new Promise((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    socket.write(
      [
        "GET / HTTP/1.1",
        "Host: 127.0.0.1",
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "Origin: http://127.0.0.1:9",
        "Origin: https://evil.example",
        "",
        "",
      ].join("\r\n"),
    );
    const { status } = await readHttpAndBody(socket);
    assert.equal(status, 400);
    socket.destroy();
    await bridge.stop();
  });

  it("second connection while live session exists is rejected; first keeps working", async () => {
    const adapter = await listenFakeAdapter();
    const listenPort = await freePort();

    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [adapter.port],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://127.0.0.1:9"],
      connectTimeoutMs: 500,
      attempts: 3,
      retryDelayMs: 20,
      log: () => {},
    });
    await bridge.start();

    const first = await connectWs(listenPort, "http://127.0.0.1:9");
    const ok1 = await waitFrames(first.socket, first.pending, (frames) =>
      frames.some((f) => f.opcode === 0x1 && f.payload.toString() === "ok"),
    );

    const second = await connectWs(listenPort, "http://127.0.0.1:9");
    const busy = await waitFrames(second.socket, second.pending, (frames) =>
      frames.some((f) => f.opcode === 0x1 && /already in use/i.test(f.payload.toString())),
      2500,
    );
    assert.ok(busy.frames.length >= 1);
    second.socket.destroy();

    const payload = Buffer.from([0xaa, 0xbb]);
    first.socket.write(maskFrame(encodeWsFrame(0x2, payload)));
    const echoed = await waitFrames(first.socket, ok1.rest, (frames) =>
      frames.some((f) => f.opcode === 0x2 && f.payload.equals(payload)),
    );
    assert.ok(echoed.frames.length >= 1);

    first.socket.destroy();
    await bridge.stop();
    adapter.server.close();
  });

  it("client close frame gets a close frame back promptly and TCP side closes", async () => {
    let adapterClosed = false;
    const adapter2 = await new Promise((resolve) => {
      const server = createServer((socket) => {
        socket.on("data", (chunk) => socket.write(chunk));
        socket.on("close", () => {
          adapterClosed = true;
        });
      });
      server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
    });
    const listenPort = await freePort();

    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [adapter2.port],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://127.0.0.1:9"],
      connectTimeoutMs: 500,
      attempts: 3,
      retryDelayMs: 20,
      log: () => {},
    });
    await bridge.start();
    const { socket, pending } = await connectWs(listenPort, "http://127.0.0.1:9");
    const ok = await waitFrames(socket, pending, (frames) => frames.some((f) => f.opcode === 0x1 && f.payload.toString() === "ok"));

    const started = Date.now();
    socket.write(maskFrame(encodeWsFrame(0x8, Buffer.from([0x03, 0xe8]))));
    await waitFrames(socket, ok.rest, (frames) => frames.some((f) => f.opcode === 0x8), 300);
    assert.ok(Date.now() - started < 300);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(adapterClosed, true);

    socket.destroy();
    await bridge.stop();
    adapter2.server.close();
  });

  it("stop() closes everything and frees the port", async () => {
    const listenPort = await freePort();

    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [9],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://127.0.0.1:9"],
      attempts: 1,
      connectTimeoutMs: 50,
      retryDelayMs: 10,
      log: () => {},
    });
    assert.equal((await bridge.start()).listening, true);
    await bridge.stop();
    assert.equal(bridge.status().listening, false);

    const again = createServer();
    await new Promise((resolve, reject) => {
      again.once("error", reject);
      again.listen(listenPort, "127.0.0.1", resolve);
    });
    again.close();
  });

  it("listening on an already-used port reports external:true and does not throw", async () => {
    const holder = createServer().listen(0, "127.0.0.1");
    await new Promise((r) => holder.once("listening", r));
    const listenPort = holder.address().port;

    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [9],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => [],
      log: () => {},
    });
    const st = await bridge.start();
    assert.equal(st.listening, false);
    assert.equal(st.external, true);
    assert.match(st.error || "", /already in use/i);
    await bridge.stop();
    holder.close();
  });

  it("frames with unknown opcode / unmasked / oversized drop the connection", async () => {
    const adapter = await listenFakeAdapter();
    const listenPort = await freePort();

    const bridge = createXhpBridge({
      host: "127.0.0.1",
      ports: [adapter.port],
      listenPort,
      listenHost: "127.0.0.1",
      getAllowedOrigins: () => ["http://127.0.0.1:9"],
      connectTimeoutMs: 500,
      attempts: 3,
      retryDelayMs: 20,
      log: () => {},
    });
    await bridge.start();

    async function expectDrop(send) {
      const { socket, pending } = await connectWs(listenPort, "http://127.0.0.1:9");
      await waitFrames(socket, pending, (frames) => frames.some((f) => f.opcode === 0x1 && f.payload.toString() === "ok"));
      const closed = new Promise((resolve) => socket.once("close", resolve));
      send(socket);
      await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error("not dropped")), 2000))]);
    }

    await expectDrop((socket) => {
      // unknown opcode 0x3, masked
      const raw = Buffer.from([0x83, 0x80, 1, 2, 3, 4]);
      socket.write(raw);
    });
    await expectDrop((socket) => {
      // unmasked text
      socket.write(encodeWsFrame(0x1, "nope"));
    });
    await expectDrop((socket) => {
      const huge = encodeWsFrame(0x2, Buffer.alloc(1024 * 1024 + 1, 1));
      socket.write(maskFrame(huge));
    });

    await bridge.stop();
    adapter.server.close();
  });
});
