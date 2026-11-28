import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PortSession,
  RxBuffer,
  WRITE_TIMEOUT_MS,
  WriteTimeoutError,
  isAlreadyOpenError,
  openSerialPort,
  writeWithTimeout,
  type BasicSerialPort,
} from "./serial-io.ts";

type FakeOpts = {
  failOpenOnce?: boolean;
  hangWrite?: boolean;
};

class FakePort implements BasicSerialPort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  openCount = 0;
  closeCount = 0;
  private isOpen = false;
  private readonly opts: FakeOpts;
  private pullReject: ((err: Error) => void) | null = null;

  constructor(opts: FakeOpts = {}) {
    this.opts = opts;
  }

  async open(): Promise<void> {
    this.openCount += 1;
    if (this.opts.failOpenOnce && this.openCount === 1) {
      throw Object.assign(new Error("The port is already open."), { name: "InvalidStateError" });
    }
    if (this.isOpen) {
      throw Object.assign(new Error("The port is already open."), { name: "InvalidStateError" });
    }
    this.isOpen = true;
    this.readable = new ReadableStream<Uint8Array>({
      pull: () =>
        new Promise<void>((_resolve, reject) => {
          this.pullReject = reject;
        }),
      cancel: () => {
        const reject = this.pullReject;
        this.pullReject = null;
        reject?.(new Error("cancelled"));
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: async () => {
        if (this.opts.hangWrite) await new Promise(() => {});
      },
    });
  }

  async close(): Promise<void> {
    this.closeCount += 1;
    this.isOpen = false;
    const reject = this.pullReject;
    this.pullReject = null;
    reject?.(new Error("closed"));
    this.readable = null;
    this.writable = null;
  }

  unplug(): void {
    const reject = this.pullReject;
    this.pullReject = null;
    reject?.(new Error("device lost"));
  }
}

describe("serial-io (CableLink helpers)", () => {
  it("open and close are idempotent", async () => {
    const port = new FakePort();
    const lines: string[] = [];
    const session = new PortSession(port, (line) => lines.push(line));
    await session.close();
    await session.close();
    assert.equal(session.connected, false);
    assert.equal(port.openCount, 0);

    session.beginOpen();
    await session.attach(115200, false);
    assert.equal(session.connected, true);
    assert.equal(port.openCount, 1);
    await session.close();
    await session.close();
    assert.equal(port.closeCount >= 1, true);
    assert.equal(session.connected, false);
    assert.equal(lines.includes("Port closed."), true);
  });

  it("reopens when the port reports already open", async () => {
    const port = new FakePort({ failOpenOnce: true });
    await openSerialPort(port, 115200);
    assert.equal(port.openCount, 2);
    assert.equal(isAlreadyOpenError(Object.assign(new Error("already open"), { name: "InvalidStateError" })), true);
    await port.close();
  });

  it("releases locks when bind fails after open", async () => {
    const port = new FakePort();
    const original = port.open.bind(port);
    port.open = async () => {
      await original();
      port.readable = null;
      port.writable = null;
    };
    const session = new PortSession(port, () => {});
    session.beginOpen();
    await assert.rejects(() => session.attach(115200, false), /no data streams/);
    assert.equal(session.connected, false);
    assert.equal(port.closeCount >= 1, true);
  });

  it("logs Lead disconnected once", async () => {
    const port = new FakePort();
    const lines: string[] = [];
    const session = new PortSession(port, (line) => lines.push(line));
    session.beginOpen();
    await session.attach(115200, false);
    port.unplug();
    await sleep(50);
    assert.equal(lines.filter((line) => line === "Lead disconnected.").length, 1);
    assert.equal(session.connected, false);
    await session.close();
  });

  it("keeps a 64 KiB RX cap and adjusts exchangeStart", () => {
    const rx = new RxBuffer();
    rx.append(new Uint8Array(40000).fill(1));
    // Non-zero start mid-buffer exercises trim adjustment (markExchangeStart now discards).
    rx.exchangeStart = 40000;
    rx.append(new Uint8Array(40000).fill(2));
    assert.equal(rx.size, 65536);
    assert.equal(rx.bytes[0], 1);
    assert.equal(rx.bytes[rx.size - 1], 2);
    assert.equal(rx.exchangeStart, 40000 - (80000 - 65536));
    const slice = rx.sliceFromExchange();
    assert.equal(slice.length, rx.size - rx.exchangeStart);
    assert.equal(slice[slice.length - 1], 2);
  });

  it("after >64 KiB across exchanges, a new exchange still sees its reply", () => {
    const rx = new RxBuffer();
    for (let i = 0; i < 20; i++) {
      rx.markExchangeStart();
      rx.append(new Uint8Array(5000).fill(i & 0xff));
    }
    assert.ok(rx.received > 65536);
    // Push the sliding window to the cap (old size-based detector would stall here).
    rx.append(new Uint8Array(70000).fill(0x7f));
    assert.equal(rx.size, 65536);

    rx.markExchangeStart();
    assert.equal(rx.size, 0);
    assert.equal(rx.exchangeStart, 0);
    const before = rx.received;
    const reply = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);
    rx.append(reply);
    assert.ok(rx.received > before);
    assert.deepEqual(Array.from(rx.sliceFromExchange()), [0xaa, 0xbb, 0xcc, 0xdd]);
  });

  it("received counter keeps increasing when capped", () => {
    const rx = new RxBuffer();
    rx.append(new Uint8Array(65536).fill(1));
    assert.equal(rx.size, 65536);
    assert.equal(rx.received, 65536);
    const before = rx.received;
    rx.append(new Uint8Array(1000).fill(2));
    assert.equal(rx.size, 65536);
    assert.equal(rx.received, before + 1000);
    assert.equal(rx.bytes[rx.size - 1], 2);
  });

  it("markExchangeStart drops stale bytes", () => {
    const rx = new RxBuffer();
    rx.append(new Uint8Array([1, 2, 3, 4, 5]));
    assert.equal(rx.size, 5);
    const receivedBefore = rx.received;
    rx.markExchangeStart();
    assert.equal(rx.size, 0);
    assert.equal(rx.exchangeStart, 0);
    assert.equal(rx.received, receivedBefore);
    assert.deepEqual(Array.from(rx.sliceFromExchange()), []);
    rx.append(new Uint8Array([9, 8]));
    assert.deepEqual(Array.from(rx.sliceFromExchange()), [9, 8]);
  });

  it("WriteTimeoutError marks the session disconnected and rejects the next write quickly", async () => {
    const port = new FakePort({ hangWrite: true });
    const lines: string[] = [];
    const session = new PortSession(port, (line) => lines.push(line));
    session.beginOpen();
    await session.attach(115200, false);
    assert.equal(session.connected, true);
    assert.ok(session.writer);

    const started = Date.now();
    await assert.rejects(
      () => writeWithTimeout(session.writer!, new Uint8Array([1, 2, 3]), 80),
      (err: unknown) => err instanceof WriteTimeoutError,
    );
    assert.ok(Date.now() - started < 500);

    session.noteWriteTimeout();
    assert.equal(session.connected, false);
    assert.equal(lines.filter((line) => line === "USB write timed out.").length, 1);
    // Writer must not be reused: after noteWriteTimeout, session.writer is cleared by stopIo.
    await sleep(30);
    assert.equal(session.writer, null);
    assert.equal(WRITE_TIMEOUT_MS, 3000);
  });

  it("PortSession afterOpen hook runs between open and getReader (CableLink setSignals path)", async () => {
    const port = new FakePort();
    const order: string[] = [];
    const originalOpen = port.open.bind(port);
    port.open = async () => {
      order.push("open");
      await originalOpen();
    };
    const session = new PortSession(port, () => {});
    session.beginOpen();
    await session.attach(115200, false, {
      afterOpen: async () => {
        order.push("afterOpen");
        assert.ok(port.readable && port.writable);
      },
    });
    order.push("attached");
    assert.deepEqual(order, ["open", "afterOpen", "attached"]);
    assert.equal(session.connected, true);
    await session.close();
  });
});

/*
 * CableLink delegates open/close/pump/stopIo/exchange writes to PortSession.
 * Full CableLink tests are not feasible under node strip-types because
 * serial-session.ts imports ./logger ./modules ./kdcan without extensions.
 */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
