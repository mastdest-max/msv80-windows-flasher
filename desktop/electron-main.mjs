import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, appendFileSync, statSync, renameSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { connect as connectTcp, createServer as createTcpServer } from "node:net";
import { extname, join, normalize } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron";
import {
  MAX_WS_PAYLOAD,
  assembleWsMessages,
  emptyAssembleState,
  encodeWsFrame,
  parseWsFrames,
} from "./ws-frames.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const dist = join(here, "dist");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".py": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const XHP_HOST = "192.168.4.1";
const XHP_PORTS = [23, 35000];
const BRIDGE_PORT = 8770;

/** @type {{listening: boolean, error?: string}} */
let bridgeStatus = { listening: false };
/** @type {import("node:net").Server | null} */
let bridgeServer = null;
/** @type {import("node:http").Server | null} */
let httpServer = null;
/** @type {Set<import("node:net").Socket>} */
const adapterSockets = new Set();
/** @type {Set<import("node:net").Socket>} */
const browserSockets = new Set();
/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {string} */
let localOrigin = "";
let shuttingDown = false;
let logPath = "";

function logLine(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try {
    if (!logPath) return;
    mkdirSync(join(logPath, ".."), { recursive: true });
    try {
      const st = statSync(logPath);
      if (st.size > 1024 * 1024) {
        const rotated = `${logPath}.1`;
        try {
          unlinkSync(rotated);
        } catch {
          /* none */
        }
        renameSync(logPath, rotated);
      }
    } catch {
      /* no existing log */
    }
    appendFileSync(logPath, line);
  } catch {
    /* logging must never throw */
  }
  try {
    console.error(message);
  } catch {
    /* ignore */
  }
}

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

function tryAdapterPort(port) {
  return new Promise((resolve, reject) => {
    const socket = connectTcp({ host: XHP_HOST, port, noDelay: true });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    }, 2000);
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
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const port of XHP_PORTS) {
      if (refused && port === 35000) continue;
      try {
        return await tryAdapterPort(port);
      } catch (err) {
        const code = err && err.code;
        if (code === "ECONNREFUSED" && port === 35000) refused = true;
        else if (code === "ENETUNREACH" || code === "EHOSTUNREACH" || code === "ENETDOWN" || code === "EHOSTDOWN") offline = true;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  if (offline) {
    throw new Error("Windows is not on the adapter Wi-Fi. Turn off Connect automatically on your home Wi-Fi, join the adapter, and leave the scanner plugged in.");
  }
  throw new Error("The adapter did not open. Leave it plugged in, join its Wi-Fi, and press Connect again.");
}

function startXhpBridge() {
  /** @type {{browser: import("node:net").Socket, tcp: import("node:net").Socket | null} | null} */
  let activeSession = null;

  const closeSession = (session) => {
    if (!session) return;
    if (activeSession === session) activeSession = null;
    if (session.tcp) {
      adapterSockets.delete(session.tcp);
      destroySocket(session.tcp);
      session.tcp = null;
    }
    if (session.browser) {
      browserSockets.delete(session.browser);
      destroySocket(session.browser);
    }
  };

  const server = createTcpServer((browser) => {
    browserSockets.add(browser);
    let buffer = Buffer.alloc(0);
    let opened = false;
    let gone = false;
    const assemble = emptyAssembleState();
    /** @type {{browser: import("node:net").Socket, tcp: import("node:net").Socket | null}} */
    const session = { browser, tcp: null };

    const drop = () => {
      if (gone) return;
      gone = true;
      closeSession(session);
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
          try {
            writeBrowser(encodeWsFrame(0x8, ctrl.payload));
          } catch {
            /* ignore */
          }
          browser.end();
          drop();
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
        const upgrade = /Upgrade:\s*websocket/i.test(head);
        const key = head.match(/Sec-WebSocket-Key:\s*(.+)/i)?.[1]?.trim() ?? "";
        if (!upgrade || !key) {
          try {
            browser.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
          } catch {
            /* ignore */
          }
          drop();
          return;
        }
        const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
        browser.write(
          `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
        );
        opened = true;

        if (activeSession && activeSession !== session) {
          closeSession(activeSession);
        }
        activeSession = session;

        openAdapter()
          .then((socket) => {
            if (gone || browser.destroyed) {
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
              if (!browser.destroyed) browser.end();
              drop();
            });
            socket.on("error", () => {
              adapterSockets.delete(socket);
              if (!browser.destroyed) browser.end();
              drop();
            });
            if (buffer.length) takeFrames();
          })
          .catch((err) => {
            writeBrowser(encodeWsFrame(0x1, err instanceof Error ? err.message : "The adapter did not open."));
            browser.end();
            drop();
          });
        return;
      }
      takeFrames();
    });
    browser.on("close", drop);
    browser.on("error", drop);
  });

  bridgeServer = server;
  server.on("error", (err) => {
    const code = err && err.code ? String(err.code) : "error";
    const message =
      code === "EADDRINUSE"
        ? `Port ${BRIDGE_PORT} is already in use. Close the other bridge or program using it, then restart MSV Bench.`
        : `xHP bridge failed to listen on 127.0.0.1:${BRIDGE_PORT} (${code}).`;
    bridgeStatus = { listening: false, error: message };
    logLine(message);
  });
  server.listen(BRIDGE_PORT, "127.0.0.1", () => {
    bridgeStatus = { listening: true };
    logLine(`xHP bridge listening on 127.0.0.1:${BRIDGE_PORT}`);
  });
}

function allowUsbLead() {
  const ses = session.defaultSession;
  const ourOrigin = () => localOrigin.replace(/\/$/, "");

  ses.setPermissionCheckHandler((contents, permission, requestingOrigin) => {
    if (permission !== "serial") return false;
    const origin = requestingOrigin || (() => {
      try {
        return new URL(contents?.getURL?.() || "").origin;
      } catch {
        return "";
      }
    })();
    if (!localOrigin) return false;
    try {
      return new URL(origin).origin === new URL(ourOrigin()).origin;
    } catch {
      return false;
    }
  });
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission !== "serial") {
      callback(false);
      return;
    }
    const origin = details?.requestingOrigin || (() => {
      try {
        return new URL(contents?.getURL?.() || "").origin;
      } catch {
        return "";
      }
    })();
    try {
      callback(localOrigin && new URL(origin).origin === new URL(ourOrigin()).origin);
    } catch {
      callback(false);
    }
  });
  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType !== "serial") return false;
    if (!localOrigin) return false;
    try {
      return new URL(details.origin || "").origin === new URL(ourOrigin()).origin;
    } catch {
      return false;
    }
  });
  ses.on("select-serial-port", (event, portList, _contents, callback) => {
    event.preventDefault();
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    if (portList.length === 0) {
      const box = win
        ? dialog.showMessageBox(win, { type: "warning", title: "USB lead", message: "No USB lead is plugged in.", buttons: ["OK"] })
        : dialog.showMessageBox({ type: "warning", title: "USB lead", message: "No USB lead is plugged in.", buttons: ["OK"] });
      box.catch(() => {}).finally(() => callback(""));
      return;
    }
    const labels = portList.map((port) => port.displayName || port.portName || "Serial port");
    const opts = {
      type: "question",
      buttons: [...labels, "Cancel"],
      defaultId: 0,
      cancelId: labels.length,
      title: "USB lead",
      message: "Choose the cable.",
    };
    const box = win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
    box
      .then(({ response }) => {
        callback(response >= 0 && response < portList.length ? portList[response].portId : "");
      })
      .catch(() => callback(""));
  });
  ses.on("serial-port-added", () => {
    /* Chromium notifies; nothing to do — avoid unhandled. */
  });
  ses.on("serial-port-removed", () => {
    /* Chromium notifies; nothing to do — avoid unhandled. */
  });
}

function serve(handleRepository) {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/api/repository") {
        if (typeof handleRepository !== "function") {
          logLine("TypeError: handleRepository is not a function");
          res.statusCode = 500;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Repository handler unavailable." }));
          return;
        }
        try {
          await handleRepository(req, res);
        } catch (err) {
          logLine(`repository handler failed: ${err instanceof Error ? err.stack || err.message : String(err)}`);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: "Repository request failed." }));
          }
        }
        return;
      }
      const relative = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
      const wanted = relative === "/" || relative === "\\" ? "index.html" : relative.replace(/^[/\\]+/, "");
      const file = join(dist, wanted);
      if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) {
        res.statusCode = 404;
        res.end("Not found");
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
      createReadStream(file).pipe(res);
    });
    httpServer = server;
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(`http://127.0.0.1:${address.port}/`);
    });
  });
}

function shutdownResources() {
  if (shuttingDown) return;
  shuttingDown = true;
  logLine("Shutting down.");

  for (const socket of adapterSockets) destroySocket(socket);
  adapterSockets.clear();
  for (const socket of browserSockets) destroySocket(socket);
  browserSockets.clear();

  if (bridgeServer) {
    try {
      bridgeServer.close();
    } catch {
      /* ignore */
    }
    try {
      bridgeServer.closeAllConnections?.();
    } catch {
      /* ignore */
    }
    bridgeServer = null;
  }
  bridgeStatus = { listening: false, error: "Bridge stopped." };

  if (httpServer) {
    try {
      httpServer.closeAllConnections?.();
    } catch {
      /* ignore */
    }
    try {
      httpServer.close();
    } catch {
      /* ignore */
    }
    httpServer = null;
  }
}

function offerReload(reason) {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (!win) return;
  dialog
    .showMessageBox(win, {
      type: "warning",
      title: "MSV Bench",
      message: reason,
      detail: "Reload the window?",
      buttons: ["Reload", "Close"],
      defaultId: 0,
      cancelId: 1,
    })
    .then(({ response }) => {
      if (response === 0 && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.reload();
      }
    })
    .catch(() => {});
}

let unresponsiveDialogOpen = false;

function offerUnresponsiveWait(win) {
  if (unresponsiveDialogOpen) return;
  unresponsiveDialogOpen = true;
  dialog
    .showMessageBox(win, {
      type: "warning",
      title: "MSV Bench",
      message: "The window is not responding. Reloading during a flash or read stops it.",
      buttons: ["Wait", "Reload"],
      defaultId: 0,
      cancelId: 0,
    })
    .then(({ response }) => {
      unresponsiveDialogOpen = false;
      if (response === 1 && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.reload();
      }
    })
    .catch(() => {
      unresponsiveDialogOpen = false;
    });
}

async function open() {
  logPath = join(app.getPath("userData"), "logs", "main.log");
  mkdirSync(join(app.getPath("userData"), "logs"), { recursive: true });

  // repository-store.mjs roots files under process.cwd()/repository
  try {
    process.chdir(app.getPath("userData"));
  } catch (err) {
    logLine(`chdir failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const store = join(here, "repository-store.mjs");
  const devStore = join(here, "..", "scripts", "repository-store.mjs");
  const { handleRepository } = await import(pathToFileURL(existsSync(store) ? store : devStore).href);

  ipcMain.handle("xhp-bridge-status", () => ({ ...bridgeStatus }));

  allowUsbLead();
  startXhpBridge();
  const url = await serve(handleRepository);
  localOrigin = url;

  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: "MSV Bench",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: join(here, "preload.cjs"),
      additionalArguments: [`--msv-desktop-version=${app.getVersion()}`],
    },
  });
  mainWindow = window;

  window.webContents.setWindowOpenHandler(({ url: target }) => {
    try {
      const parsed = new URL(target);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        shell.openExternal(target).catch(() => {});
      }
    } catch {
      /* ignore */
    }
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, target) => {
    try {
      const next = new URL(target);
      const allowed = new URL(localOrigin);
      if (next.origin !== allowed.origin) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });

  window.webContents.on("render-process-gone", (_event, details) => {
    logLine(`render-process-gone: ${details.reason}`);
    offerReload("The window stopped. You can reload and continue.");
  });

  window.on("unresponsive", () => {
    logLine("window unresponsive");
    offerUnresponsiveWait(window);
  });

  window.on("responsive", () => {
    logLine("window responsive");
  });

  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });

  await window.loadURL(url);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  process.on("uncaughtException", (err) => {
    logLine(`uncaughtException: ${err && err.stack ? err.stack : String(err)}`);
  });
  process.on("unhandledRejection", (reason) => {
    logLine(`unhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
  });

  const stopSignals = () => {
    shutdownResources();
    app.quit();
  };
  process.on("SIGINT", stopSignals);
  process.on("SIGTERM", stopSignals);

  app.on("before-quit", () => {
    shutdownResources();
  });
  app.on("will-quit", () => {
    shutdownResources();
  });
  app.on("window-all-closed", () => {
    shutdownResources();
    app.quit();
  });

  app.whenReady().then(open).catch((err) => {
    logLine(`startup failed: ${err instanceof Error ? err.stack || err.message : String(err)}`);
    app.quit();
  });
}
