import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { encodeWsFrame, parseWsFrames } from "../desktop/ws-frames.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bridgePy = join(root, "public", "xhp-bridge.py");

const hasPython = (() => {
  try {
    const r = spawnSync("python3", ["--version"], { encoding: "utf8" });
    return r.status === 0;
  } catch {
    return false;
  }
})();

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
      socket.on("data", (chunk) => socket.write(chunk));
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function freePort() {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

async function startPyBridge({ listenPort, adapterPort, extraArgs = [] }) {
  const child = spawn(
    "python3",
    [
      "-u",
      bridgePy,
      "--host",
      "127.0.0.1",
      "--ports",
      String(adapterPort),
      "--listen-host",
      "127.0.0.1",
      "--listen-port",
      String(listenPort),
      ...extraArgs,
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONUNBUFFERED: "1" } },
  );
  let output = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`bridge start timeout: ${output}`)), 5000);
    const onChunk = (chunk) => {
      output += chunk.toString();
      if (/Bridge on /.test(output)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`bridge exited ${code}: ${output}`));
    });
  });
  return {
    child,
    async stop() {
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
    },
  };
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

function readHttp(socket, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("HTTP timeout"));
    }, timeoutMs);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) return;
      cleanup();
      const head = buf.subarray(0, end).toString("latin1");
      resolve({
        status: Number(head.match(/^HTTP\/1\.\d (\d+)/)?.[1] || 0),
        head,
        body: buf.subarray(end + 4),
      });
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
    };
    socket.on("data", onData);
  });
}

async function connect(port, origin) {
  const net = await import("node:net");
  const socket = net.connect({ host: "127.0.0.1", port });
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  const key = wsHandshake(socket, { origin });
  const http = await readHttp(socket);
  return { socket, key, ...http };
}

function waitFrames(socket, initial, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.from(initial || []);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("frame timeout"));
    }, timeoutMs);
    const check = () => {
      const parsed = parseWsFrames(buf, { requireMasked: false });
      if (parsed.error) {
        cleanup();
        reject(new Error(parsed.error));
        return;
      }
      buf = parsed.rest;
      if (predicate(parsed.frames)) {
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

describe("python xhp-bridge.py", { skip: !hasPython }, () => {
  it("foreign Origin -> 403; localhost Origin ok; --allow-origin works", async () => {
    const adapter = await listenFakeAdapter();
    const listenPort = await freePort();
    const bridge = await startPyBridge({
      listenPort,
      adapterPort: adapter.port,
      extraArgs: ["--allow-origin", "https://allowed.example"],
    });

    const foreign = await connect(listenPort, "https://evil.example");
    assert.equal(foreign.status, 403);
    foreign.socket.destroy();

    const local = await connect(listenPort, "http://127.0.0.1:5555");
    assert.equal(local.status, 101);
    await waitFrames(local.socket, local.body, (frames) => frames.some((f) => f.payload.toString() === "ok"));
    local.socket.destroy();

    // Give previous session time to clear.
    await new Promise((r) => setTimeout(r, 200));

    const allowed = await connect(listenPort, "https://allowed.example");
    assert.equal(allowed.status, 101);
    await waitFrames(allowed.socket, allowed.body, (frames) => frames.some((f) => f.payload.toString() === "ok"));
    allowed.socket.destroy();

    await bridge.stop();
    adapter.server.close();
  });

  it("busy newcomer rejected without disturbing the live session; close echoed; unmasked dropped", async () => {
    const adapter = await listenFakeAdapter();
    const listenPort = await freePort();
    const bridge = await startPyBridge({ listenPort, adapterPort: adapter.port });

    const first = await connect(listenPort, "http://localhost:1");
    assert.equal(first.status, 101);
    const ok = await waitFrames(first.socket, first.body, (frames) => frames.some((f) => f.payload.toString() === "ok"));

    const second = await connect(listenPort, "http://localhost:1");
    assert.equal(second.status, 101);
    await waitFrames(
      second.socket,
      second.body,
      (frames) => frames.some((f) => /already in use/i.test(f.payload.toString())),
      2500,
    );
    second.socket.destroy();

    const payload = Buffer.from([1, 2, 3]);
    first.socket.write(maskFrame(encodeWsFrame(0x2, payload)));
    await waitFrames(first.socket, ok.rest, (frames) => frames.some((f) => f.opcode === 0x2 && f.payload.equals(payload)));

    first.socket.write(maskFrame(encodeWsFrame(0x8, Buffer.from([0x03, 0xe8]))));
    await waitFrames(first.socket, Buffer.alloc(0), (frames) => frames.some((f) => f.opcode === 0x8), 1000);
    first.socket.destroy();

    await new Promise((r) => setTimeout(r, 200));
    const third = await connect(listenPort, "http://localhost:1");
    assert.equal(third.status, 101);
    await waitFrames(third.socket, third.body, (frames) => frames.some((f) => f.payload.toString() === "ok"));
    const closed = new Promise((resolve) => third.socket.once("close", resolve));
    third.socket.write(encodeWsFrame(0x1, "unmasked"));
    await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error("unmasked not dropped")), 2000))]);

    await bridge.stop();
    adapter.server.close();
  });
});
