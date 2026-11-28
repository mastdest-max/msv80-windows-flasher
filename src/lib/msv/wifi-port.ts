import type { SerialPortLike } from "@/lib/msv/serial-session";
import { WRITE_TIMEOUT_MS } from "@/lib/msv/serial-io";
import {
  blockedMessageFor,
  planDesktopBridgeAccess,
  resolveDesktopBridgeOpen,
  type XhpBridgeStatus,
} from "@/lib/msv/xhp-status";

export { blockedMessageFor } from "@/lib/msv/xhp-status";

/** xHP's own app opens this address with a raw socket. A normal Chrome tab cannot. */
export const XHP_HOST = "192.168.4.1";
const TCP_PORTS = [35000, 23];

type TcpOpened = { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> };
type TcpHandle = { opened: Promise<TcpOpened>; close: () => Promise<void> | void };

type MsvDesktopApi = {
  xhp?: boolean;
  version?: string;
  platform?: string;
  xhpBridgeStatus?: () => Promise<XhpBridgeStatus>;
  assistant?: unknown;
};

const BRIDGE = "ws://127.0.0.1:8770";
const WRITE_BACKPRESSURE = 64 * 1024;

function blockedMessage(): string {
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "<this page's origin>";
  return blockedMessageFor({ desktop: desktopXhp(), origin });
}

export function desktopXhp(): boolean {
  return typeof window !== "undefined" && Boolean((window as Window & { msvDesktop?: MsvDesktopApi }).msvDesktop?.xhp);
}

function desktopApi(): MsvDesktopApi | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { msvDesktop?: MsvDesktopApi }).msvDesktop;
}

function tcpConstructors(): Array<(host: string, port: number) => TcpHandle> {
  const ctor = (globalThis as { TCPSocket?: unknown }).TCPSocket;
  if (typeof ctor !== "function") return [];
  const Factory = ctor as new (...args: unknown[]) => TcpHandle;
  return [
    (host, port) => new Factory(host, port),
    (host, port) => new Factory(host, { port }),
  ];
}

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(label));
      },
    );
  });
}

function waitBufferedAmount(socket: WebSocket, limit: number): Promise<void> {
  if (socket.bufferedAmount <= limit) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (socket.readyState !== WebSocket.OPEN) {
        reject(new Error("The adapter socket is not open."));
        return;
      }
      if (socket.bufferedAmount <= limit) {
        resolve();
        return;
      }
      if (Date.now() - started > WRITE_TIMEOUT_MS) {
        reject(new Error("The adapter socket write buffer stayed full."));
        return;
      }
      setTimeout(tick, 16);
    };
    tick();
  });
}

function streamsFromWebSocket(socket: WebSocket): TcpOpened & { close: () => Promise<void> } {
  let streamClosed = false;
  let readerController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const finishClose = () => {
    if (streamClosed) return;
    streamClosed = true;
    try {
      readerController?.close();
    } catch {
      /* already closed */
    }
  };

  const failClose = (err: Error) => {
    if (streamClosed) return;
    streamClosed = true;
    try {
      readerController?.error(err);
    } catch {
      /* already closed */
    }
  };

  const reader = new ReadableStream<Uint8Array>({
    start(controller) {
      readerController = controller;
      socket.onmessage = (event) => {
        if (streamClosed) return;
        const data = event.data;
        if (typeof data === "string") {
          if (data === "ok") return;
          return;
        }
        if (data instanceof ArrayBuffer) controller.enqueue(new Uint8Array(data));
        else if (ArrayBuffer.isView(data)) controller.enqueue(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      };
      socket.onclose = () => finishClose();
      socket.onerror = () => failClose(new Error("The adapter socket closed."));
    },
    cancel() {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    },
  });
  const writer = new WritableStream<Uint8Array>({
    async write(chunk) {
      if (socket.readyState !== WebSocket.OPEN) {
        throw new Error("The adapter socket is not open.");
      }
      await waitBufferedAmount(socket, WRITE_BACKPRESSURE);
      if (socket.readyState !== WebSocket.OPEN) {
        throw new Error("The adapter socket is not open.");
      }
      socket.send(chunk);
    },
    close() {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    },
  });
  return {
    readable: reader,
    writable: writer,
    close: () =>
      new Promise((resolve) => {
        if (socket.readyState === WebSocket.CLOSED) {
          finishClose();
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          finishClose();
          resolve();
        }, 1500);
        const done = () => {
          clearTimeout(timer);
          finishClose();
          resolve();
        };
        socket.addEventListener("close", done, { once: true });
        try {
          socket.close();
        } catch {
          done();
        }
      }),
  };
}

/**
 * On desktop: always try openBridge even when bridgeStatus.listening is false
 * (EADDRINUSE means an external python bridge may own 8770). Only surface the
 * status error if openBridge itself fails.
 */
async function openDesktopBridge(): Promise<TcpOpened & { close: () => Promise<void> }> {
  const statusFn = desktopApi()?.xhpBridgeStatus;
  const status: XhpBridgeStatus =
    typeof statusFn === "function" ? await statusFn() : { listening: true };
  // Always attempt open even when not listening (external bridge may own 8770).
  planDesktopBridgeAccess(status);
  try {
    const opened = await openBridge();
    resolveDesktopBridgeOpen(status, true);
    return opened;
  } catch (err) {
    const resolved = resolveDesktopBridgeOpen(status, false);
    // Only rewrite to the status-based message when the in-process bridge is not listening
    // (EADDRINUSE/external or bind failure). If it is listening, keep the openBridge error
    // so the caller can fall through to direct TCP when appropriate.
    if (!status.listening && !resolved.ok) throw new Error(resolved.message);
    throw err instanceof Error ? err : new Error(blockedMessage());
  }
}

function openBridge(): Promise<TcpOpened & { close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(BRIDGE);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(blockedMessage()));
      return;
    }
    socket.binaryType = "arraybuffer";
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(blockedMessage()));
    }, desktopXhp() ? 20000 : 2500);
    const fail = () => {
      clearTimeout(timer);
      reject(new Error(blockedMessage()));
    };
    socket.onerror = fail;
    socket.onclose = fail;
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      if (event.data !== "ok") {
        clearTimeout(timer);
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
        reject(new Error(event.data));
        return;
      }
      clearTimeout(timer);
      socket.onerror = null;
      socket.onclose = null;
      resolve(streamsFromWebSocket(socket));
    };
  });
}

async function openTcp(host: string, port: number): Promise<TcpOpened & { close: () => Promise<void> }> {
  const factories = tcpConstructors();
  if (factories.length === 0) throw new Error(blockedMessage());
  let last = blockedMessage();
  for (const make of factories) {
    try {
      const socket = make(host, port);
      const opened = await withTimeout(socket.opened, 4000, `No answer from ${host}:${port}.`);
      return {
        readable: opened.readable,
        writable: opened.writable,
        close: async () => {
          await socket.close();
        },
      };
    } catch (err) {
      last = err instanceof Error ? err.message : last;
    }
  }
  throw new Error(last);
}

export function xhpWifiPort(log: (line: string) => void): SerialPortLike {
  let readable: ReadableStream<Uint8Array> | null = null;
  let writable: WritableStream<Uint8Array> | null = null;
  let closer: (() => Promise<void>) | null = null;
  return {
    get readable() {
      return readable;
    },
    get writable() {
      return writable;
    },
    async open() {
      log(desktopXhp() ? "Opening the xHP adapter from this Windows app." : "Opening the adapter through the local bridge.");
      try {
        const opened = desktopXhp() ? await openDesktopBridge() : await openBridge();
        readable = opened.readable;
        writable = opened.writable;
        closer = opened.close;
        log("xHP adapter port is open.");
        return;
      } catch (err) {
        if (desktopXhp() && err instanceof Error && err.message.startsWith("The xHP bridge is not ready")) {
          throw err;
        }
        /* The bridge is what gives Chrome the raw port. */
      }
      if (tcpConstructors().length > 0) {
        for (const port of TCP_PORTS) {
          try {
            log(`Opening ${XHP_HOST}:${port}.`);
            const opened = await openTcp(XHP_HOST, port);
            readable = opened.readable;
            writable = opened.writable;
            closer = opened.close;
            log(`xHP adapter open at ${XHP_HOST}:${port}.`);
            return;
          } catch {
            /* Try the next port. */
          }
        }
      }
      throw new Error(blockedMessage());
    },
    async close() {
      await closer?.();
      readable = null;
      writable = null;
      closer = null;
    },
    async setSignals() {},
    direct: true,
    transport: "xhp",
    getInfo() {
      return {};
    },
  };
}
