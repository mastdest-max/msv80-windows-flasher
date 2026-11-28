import { createReadStream, existsSync, mkdirSync, appendFileSync, statSync, renameSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron";
import { resolveStaticPath } from "./static-path.mjs";
import { createXhpBridge } from "./xhp-bridge.mjs";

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

/** @type {import("node:http").Server | null} */
let httpServer = null;
/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {string} */
let localOrigin = "";
let shuttingDown = false;
let logPath = "";

/** @type {ReturnType<typeof createXhpBridge> | null} */
let xhpBridge = null;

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

      const resolved = resolveStaticPath(dist, url.pathname);
      if (!resolved.ok) {
        res.statusCode = resolved.status;
        res.end(resolved.status === 400 ? "Bad request" : "Not found");
        return;
      }
      const file = resolved.file;
      if (!existsSync(file) || !statSync(file).isFile()) {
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

  if (xhpBridge) {
    try {
      void xhpBridge.stop();
    } catch {
      /* ignore */
    }
  }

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

  xhpBridge = createXhpBridge({
    host: "192.168.4.1",
    ports: [23, 35000],
    listenPort: 8770,
    listenHost: "127.0.0.1",
    getAllowedOrigins: () => (localOrigin ? [localOrigin] : []),
    log: logLine,
  });

  ipcMain.handle("xhp-bridge-status", () => (xhpBridge ? xhpBridge.status() : { listening: false }));

  allowUsbLead();
  await xhpBridge.start();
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
