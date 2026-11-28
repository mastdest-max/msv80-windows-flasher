/**
 * Local WebSocket ↔ TCP bridge for the xHP Wi-Fi adapter.
 *
 * Origin: HTTP upgrade requests MUST include Origin and it must match
 * getAllowedOrigins() (normalized). Missing/foreign Origin → HTTP 403 before 101.
 *
 * Busy session: never evict a session that already has a live TCP link. A newcomer
 * waits up to ~1500 ms for that session to leave (reconnect after Disconnect), then
 * is rejected after the 101 with a text frame + close frame — the live session is
 * left alone. A same-origin session still opening (no TCP yet) may be replaced.
 */

import { createHash } from "node:crypto";
import { connect as connectTcp, createServer as createTcpServer } from "node:net";
import {
  MAX_WS_PAYLOAD,
  assembleWsMessages,
  emptyAssembleState,
  encodeWsFrame,
  parseWsFrames,
} from "./ws-frames.mjs";

const DEFAULT_HOST = "192.168.4.1";
const DEFAULT_PORTS = [23, 35000];
const DEFAULT_LISTEN_PORT = 8770;
const DEFAULT_LISTEN_HOST = "127.0.0.1";
const DEFAULT_CONNECT_TIMEOUT_MS = 2000;
const DEFAULT_ATTEMPTS = 8;
const DEFAULT_RETRY_DELAY_MS = 700;
const BUSY_GRACE_MS = 1500;
const BUSY_MESSAGE = "The adapter is already in use by another connection.";
const CLOSE_FLUSH_MS = 1000;

/**
 * @param {string} origin
 * @returns {string}
 */
function normalizeOrigin(origin) {
  try {
    return new URL(origin).origin;
  } catch {
    return "";
  }
}

/**
 * Parse HTTP request headers line-by-line. Header names must match exactly at
 * line start (case-insensitive), so e.g. Sec-WebSocket-Origin cannot satisfy Origin.
 *
 * @param {string} head
 * @returns {{ upgrade: boolean, key: string, origin: string | null, duplicateOrigin: boolean }}
 */
function parseUpgradeHeaders(head) {
  let upgrade = false;
  let key = "";
  /** @type {string | null} */
  let origin = null;
  let duplicateOrigin = false;
  for (const line of head.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (name === "upgrade") {
      if (/^websocket$/i.test(value)) upgrade = true;
    } else if (name === "sec-websocket-key") {
      if (!key) key = value;
    } else if (name === "origin") {
      if (origin !== null) duplicateOrigin = true;
      else origin = value;
    }
  }
  return { upgrade, key, origin, duplicateOrigin };
}

/**
 * @param {import("node:net").Socket | null | undefined} socket
 */
function destroySocket(socket) {
  if (!socket) return;
  try {
    socket.removeAllListeners();
  } catch {
    /* ignore */
  }
  try {
    socket.destroy();
  } catch {
    /* ignore */
  }
}

/**
 * @param {{
 *   host?: string,
 *   ports?: number[],
 *   listenPort?: number,
 *   listenHost?: string,
 *   getAllowedOrigins: () => string[],
 *   log?: (line: string) => void,
 *   connectTimeoutMs?: number,
 *   attempts?: number,
 *   retryDelayMs?: number,
 * }} options
 */
export function createXhpBridge(options) {
  const host = options.host ?? DEFAULT_HOST;
  const ports = options.ports ?? DEFAULT_PORTS;
  const listenPort = options.listenPort ?? DEFAULT_LISTEN_PORT;
  const listenHost = options.listenHost ?? DEFAULT_LISTEN_HOST;
  const getAllowedOrigins = options.getAllowedOrigins;
  const log = options.log ?? ((line) => console.error(line));
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  /** @type {{listening: boolean, error?: string, external?: boolean}} */
  let bridgeStatus = { listening: false };
  /** @type {import("node:net").Server | null} */
  let bridgeServer = null;
  /** @type {Set<import("node:net").Socket>} */
  const adapterSockets = new Set();
  /** @type {Set<import("node:net").Socket>} */
  const browserSockets = new Set();
  /** @type {{browser: import("node:net").Socket, tcp: import("node:net").Socket | null} | null} */
  let activeSession = null;

  function tryAdapterPort(port) {
    return new Promise((resolve, reject) => {
      const socket = connectTcp({ host, port, noDelay: true });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
      }, connectTimeoutMs);
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async function openAdapter() {
    let refused = false;
    let offline = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      for (const port of ports) {
        if (refused && port === 35000) continue;
        try {
          return await tryAdapterPort(port);
        } catch (err) {
          const code = err && err.code;
          if (code === "ECONNREFUSED" && port === 35000) refused = true;
          else if (code === "ENETUNREACH" || code === "EHOSTUNREACH" || code === "ENETDOWN" || code === "EHOSTDOWN") {
            offline = true;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
    if (offline) {
      throw new Error(
        "Windows is not on the adapter Wi-Fi. Turn off Connect automatically on your home Wi-Fi, join the adapter, and leave the scanner plugged in.",
      );
    }
    throw new Error("The adapter did not open. Leave it plugged in, join its Wi-Fi, and press Connect again.");
  }

  function closeSession(session, { flushCloseFrame = null } = {}) {
    if (!session) return;
    if (activeSession === session) activeSession = null;

    if (session.tcp) {
      adapterSockets.delete(session.tcp);
      destroySocket(session.tcp);
      session.tcp = null;
    }

    const browser = session.browser;
    if (!browser) return;
    browserSockets.delete(browser);

    if (flushCloseFrame && !browser.destroyed) {
      // Close TCP immediately above; let the browser socket flush the close frame.
      // Final destroy runs on 'finish'/'close', with a short unref'd fallback (~1 s).
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(fallback);
        destroySocket(browser);
      };
      const fallback = setTimeout(finish, CLOSE_FLUSH_MS);
      try {
        fallback.unref?.();
      } catch {
        /* ignore */
      }
      try {
        browser.once("finish", finish);
        browser.once("close", finish);
        browser.end(flushCloseFrame);
      } catch {
        finish();
      }
      return;
    }

    destroySocket(browser);
  }

  function originAllowed(rawOrigin) {
    if (!rawOrigin) return false;
    const want = normalizeOrigin(rawOrigin);
    if (!want) return false;
    const allowed = (getAllowedOrigins() || []).map(normalizeOrigin).filter(Boolean);
    return allowed.includes(want);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitForBusyClear(maxMs) {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      if (!activeSession) return;
      if (!activeSession.tcp || activeSession.tcp.destroyed) return;
      await sleep(50);
    }
  }

  function attachBrowser(browser) {
    browserSockets.add(browser);
    let buffer = Buffer.alloc(0);
    let opened = false;
    let gone = false;
    const assemble = emptyAssembleState();
    /** @type {{browser: import("node:net").Socket, tcp: import("node:net").Socket | null}} */
    const session = { browser, tcp: null };

    const drop = (flushCloseFrame = null) => {
      if (gone) return;
      gone = true;
      closeSession(session, { flushCloseFrame });
    };

    const writeBrowser = (chunk) => {
      if (browser.destroyed || gone) return false;
      const ok = browser.write(chunk);
      if (!ok && session.tcp && !session.tcp.isPaused()) {
        session.tcp.pause();
        browser.once("drain", () => {
          if (session.tcp && !session.tcp.destroyed) session.tcp.resume();
        });
      }
      return ok;
    };

    const rejectBusy = () => {
      // After 101: text frame + close. Live session is never touched.
      writeBrowser(encodeWsFrame(0x1, BUSY_MESSAGE));
      drop(encodeWsFrame(0x8, Buffer.alloc(0)));
    };

    const takeFrames = () => {
      const parsed = parseWsFrames(buffer, { maxPayload: MAX_WS_PAYLOAD, requireMasked: true });
      buffer = parsed.rest;
      if (parsed.error) {
        drop();
        return;
      }
      const assembled = assembleWsMessages(parsed.frames, assemble, MAX_WS_PAYLOAD);
      if (assembled.error) {
        drop();
        return;
      }
      for (const ctrl of assembled.control) {
        if (ctrl.opcode === 0x8) {
          // Peer close: answer with a close frame and flush; tear down TCP immediately.
          drop(encodeWsFrame(0x8, ctrl.payload));
          return;
        }
        if (ctrl.opcode === 0x9) {
          writeBrowser(encodeWsFrame(0x0a, ctrl.payload));
          continue;
        }
        // 0xA pong: ignore
      }
      for (const msg of assembled.messages) {
        if (session.tcp && (msg.opcode === 0x1 || msg.opcode === 0x2) && msg.payload.length) {
          const ok = session.tcp.write(msg.payload);
          if (!ok && !browser.isPaused()) {
            browser.pause();
            session.tcp.once("drain", () => {
              if (!browser.destroyed) browser.resume();
            });
          }
        }
      }
    };

    const beginAdapter = () => {
      if (activeSession && activeSession !== session) {
        // Only replace a same-origin session that has no TCP link yet.
        if (!activeSession.tcp || activeSession.tcp.destroyed) {
          closeSession(activeSession);
        }
      }
      activeSession = session;

      openAdapter()
        .then((socket) => {
          if (gone || browser.destroyed || activeSession !== session) {
            socket.destroy();
            return;
          }
          try {
            socket.setKeepAlive(true, 10000);
            socket.setNoDelay(true);
          } catch {
            /* ignore */
          }
          adapterSockets.add(socket);
          session.tcp = socket;
          writeBrowser(encodeWsFrame(0x1, "ok"));
          socket.on("data", (data) => {
            if (!browser.destroyed && !gone) writeBrowser(encodeWsFrame(0x2, data));
          });
          socket.on("close", () => {
            adapterSockets.delete(socket);
            if (session.tcp === socket) session.tcp = null;
            // Server-initiated: flush an empty close so the client sees a proper handshake.
            drop(encodeWsFrame(0x8, Buffer.alloc(0)));
          });
          socket.on("error", () => {
            adapterSockets.delete(socket);
            if (session.tcp === socket) session.tcp = null;
            drop(encodeWsFrame(0x8, Buffer.alloc(0)));
          });
          if (buffer.length) takeFrames();
        })
        .catch((err) => {
          writeBrowser(encodeWsFrame(0x1, err instanceof Error ? err.message : "The adapter did not open."));
          drop(encodeWsFrame(0x8, Buffer.alloc(0)));
        });
    };

    browser.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!opened) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) {
          if (buffer.length > 8192) drop();
          return;
        }
        const head = buffer.subarray(0, end).toString("latin1");
        buffer = buffer.subarray(end + 4);
        const { upgrade, key, origin: originHeader, duplicateOrigin } = parseUpgradeHeaders(head);

        if (!upgrade || !key || duplicateOrigin) {
          try {
            browser.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
          } catch {
            /* ignore */
          }
          drop();
          return;
        }

        // Require Origin and reject before 101 when missing or not allowed.
        if (!originAllowed(originHeader)) {
          try {
            browser.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
          } catch {
            /* ignore */
          }
          drop();
          return;
        }

        const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
        try {
          browser.write(
            `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
          );
        } catch {
          drop();
          return;
        }
        opened = true;

        const liveBusy = activeSession && activeSession !== session && activeSession.tcp && !activeSession.tcp.destroyed;
        if (liveBusy) {
          void (async () => {
            await waitForBusyClear(BUSY_GRACE_MS);
            if (gone || browser.destroyed) return;
            if (activeSession && activeSession !== session && activeSession.tcp && !activeSession.tcp.destroyed) {
              rejectBusy();
              return;
            }
            beginAdapter();
            if (buffer.length) takeFrames();
          })();
          return;
        }

        beginAdapter();
        if (buffer.length) takeFrames();
        return;
      }
      takeFrames();
    });
    browser.on("close", () => drop());
    browser.on("error", () => drop());
  }

  function start() {
    return new Promise((resolve) => {
      if (bridgeServer) {
        resolve({ ...bridgeStatus });
        return;
      }

      const server = createTcpServer((browser) => {
        attachBrowser(browser);
      });
      bridgeServer = server;

      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        resolve({ ...bridgeStatus });
      };

      server.on("error", (err) => {
        const code = err && err.code ? String(err.code) : "error";
        if (code === "EADDRINUSE") {
          const message = `Port ${listenPort} is already in use. Close the other bridge or program using it, then restart MSV Bench.`;
          bridgeStatus = { listening: false, error: message, external: true };
          log(message);
        } else {
          const message = `xHP bridge failed to listen on ${listenHost}:${listenPort} (${code}).`;
          bridgeStatus = { listening: false, error: message };
          log(message);
        }
        bridgeServer = null;
        settle();
      });

      server.listen(listenPort, listenHost, () => {
        bridgeStatus = { listening: true };
        log(`xHP bridge listening on ${listenHost}:${listenPort}`);
        settle();
      });
    });
  }

  function stop() {
    return new Promise((resolve) => {
      for (const socket of adapterSockets) destroySocket(socket);
      adapterSockets.clear();
      for (const socket of browserSockets) destroySocket(socket);
      browserSockets.clear();
      activeSession = null;

      const server = bridgeServer;
      bridgeServer = null;
      bridgeStatus = { listening: false, error: "Bridge stopped." };

      if (!server) {
        resolve();
        return;
      }
      try {
        server.closeAllConnections?.();
      } catch {
        /* ignore */
      }
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
      // Avoid hanging if close never fires.
      setTimeout(resolve, 500).unref?.();
    });
  }

  function status() {
    return { ...bridgeStatus };
  }

  function sessionCount() {
    return activeSession ? 1 : 0;
  }

  return { start, stop, status, sessionCount };
}
