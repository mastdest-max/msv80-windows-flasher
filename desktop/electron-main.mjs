import {
  createReadStream,
  existsSync,
  mkdirSync,
  appendFileSync,
  statSync,
  renameSync,
  unlinkSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } from "electron";
import { resolveStaticPath } from "./static-path.mjs";
import { createXhpBridge } from "./xhp-bridge.mjs";
import {
  DEFAULT_NEW_ISSUE_LIMIT,
  GITHUB_REPO_SLUG,
  MAX_HISTORY,
  RateLimiter,
  assertNoTokenLeak,
  createApiGate,
  createAsyncMutex,
  createCommentBatcher,
  createDedupeStore,
  createGitHubClient,
  createPendingQueue,
  decideFilingPermission,
  decideTokenSave,
  guardOwnSender,
  isAllowedIssueUrl,
  pruneBatcherState,
  pruneDedupeState,
  prunePendingState,
  pruneRateState,
  pushHistory,
  redactForIssue,
  stripQueueMetadata,
  validateIssueInput,
  validateNewIssueLimit,
  validateTokenFormat,
} from "./github-issues.mjs";
import { SYSTEM_PROMPT } from "./assistant-prompt.mjs";
import { filterToolCalls, sanitizeChatRequest } from "./assistant-chat.mjs";
import { atomicWriteJson as atomicWriteJsonFile, readJsonFile as readJsonFileSafe } from "./atomic-json.mjs";
import { ollamaStatus, rephraseWithOllama, validateOllamaModel } from "./ollama-local.mjs";
import { saveSuggestionFile, listSuggestionFiles } from "./suggestions-local.mjs";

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

/** @type {ReturnType<typeof setInterval> | null} */
let githubFlushTimer = null;
/** @type {ReturnType<typeof createCommentBatcher> | null} */
let githubBatcher = null;
/** @type {ReturnType<typeof createApiGate> | null} */
let githubApiGate = null;
/** In-memory singletons for rate/dedupe/pending/history/settings (loaded once). */
/** @type {RateLimiter | null} */
let githubRate = null;
/** @type {ReturnType<typeof createDedupeStore> | null} */
let githubDedupe = null;
/** @type {ReturnType<typeof createPendingQueue> | null} */
let githubPending = null;
/** @type {Array<Record<string, unknown>> | null} */
let githubHistory = null;
/** @type {{ mode: string, newIssueLimit: number | null } | null} */
let githubSettingsCache = null;
/** Single async mutex around file-issue / flush / settings mutations. */
const githubMutex = createAsyncMutex();
/** Keep SYSTEM_PROMPT referenced so the pinned chat prompt stays in the main bundle. */
void SYSTEM_PROMPT;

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

  if (githubFlushTimer) {
    clearInterval(githubFlushTimer);
    githubFlushTimer = null;
  }

  // Best-effort flush of pending comment aggregates (non-blocking).
  try {
    void flushPendingCommentBatches({ bestEffort: true });
  } catch {
    /* ignore */
  }
  try {
    if (githubBatcher) githubBatcher.clearAllTimers();
  } catch {
    /* ignore */
  }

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

const ASSISTANT_ISSUE_PREFIX = "https://github.com/mastdest-max/msv80-windows-flasher/issues/new?";
const ASSISTANT_UPDATES_URL =
  "https://raw.githubusercontent.com/mastdest-max/msv80-windows-flasher/main/assistant/knowledge-updates.json";
const ASSISTANT_MAX_JSON = 2 * 1024 * 1024;
const ASSISTANT_STATE_MAX = 512 * 1024;
const XAI_CHAT_URL = "https://api.x.ai/v1/chat/completions";

function assistantDir() {
  const dir = join(app.getPath("userData"), "assistant");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function keyPath() {
  return join(assistantDir(), "xai-key.bin");
}

function knowledgePath() {
  return join(assistantDir(), "knowledge.json");
}

function githubTokenPath() {
  return join(assistantDir(), "github-token.bin");
}

function githubSettingsPath() {
  return join(assistantDir(), "settings.json");
}

function githubRatePath() {
  return join(assistantDir(), "github-rate.json");
}

function githubDedupePath() {
  return join(assistantDir(), "github-dedupe.json");
}

function githubPendingPath() {
  return join(assistantDir(), "github-pending.json");
}

function githubHistoryPath() {
  return join(assistantDir(), "issue-history.json");
}

function githubBatchPath() {
  return join(assistantDir(), "github-batch.json");
}

function isOwnSender(event) {
  return guardOwnSender(event, mainWindow);
}

function atomicWriteJson(file, text, opts = {}) {
  return atomicWriteJsonFile(file, text, { maxBytes: opts.maxBytes ?? ASSISTANT_STATE_MAX });
}

function readJsonFile(file, fallback, opts = {}) {
  return readJsonFileSafe(file, fallback, {
    maxBytes: opts.maxBytes ?? ASSISTANT_STATE_MAX,
    onQuarantine: (msg) => logLine(msg),
  });
}

function suggestionsDir() {
  const dir = join(assistantDir(), "suggestions");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function loadGithubSettings() {
  if (githubSettingsCache) return githubSettingsCache;
  const data = readJsonFile(githubSettingsPath(), { mode: "ask", newIssueLimit: DEFAULT_NEW_ISSUE_LIMIT });
  const mode = data && (data.mode === "off" || data.mode === "ask" || data.mode === "auto") ? data.mode : "ask";
  const limitResult = validateNewIssueLimit(
    data && Object.prototype.hasOwnProperty.call(data, "newIssueLimit")
      ? data.newIssueLimit
      : DEFAULT_NEW_ISSUE_LIMIT,
  );
  const chatMode = data && (data.chatMode === "local" || data.chatMode === "grok") ? data.chatMode : null;
  const ollamaEnabled = Boolean(data && data.ollamaEnabled === true);
  const ollamaModel =
    data && typeof data.ollamaModel === "string" && validateOllamaModel(data.ollamaModel)
      ? data.ollamaModel
      : "llama3.2";
  githubSettingsCache = {
    mode,
    newIssueLimit: limitResult.ok ? limitResult.limit : DEFAULT_NEW_ISSUE_LIMIT,
    chatMode,
    ollamaEnabled,
    ollamaModel,
  };
  return githubSettingsCache;
}

function saveGithubSettings(settings) {
  const mode = settings.mode || "ask";
  const limitResult = validateNewIssueLimit(
    Object.prototype.hasOwnProperty.call(settings, "newIssueLimit")
      ? settings.newIssueLimit
      : DEFAULT_NEW_ISSUE_LIMIT,
  );
  const newIssueLimit = limitResult.ok ? limitResult.limit : DEFAULT_NEW_ISSUE_LIMIT;
  const chatMode =
    settings.chatMode === "local" || settings.chatMode === "grok" ? settings.chatMode : githubSettingsCache?.chatMode ?? null;
  const ollamaEnabled = Boolean(settings.ollamaEnabled);
  const ollamaModel =
    typeof settings.ollamaModel === "string" && validateOllamaModel(settings.ollamaModel)
      ? settings.ollamaModel
      : githubSettingsCache?.ollamaModel || "llama3.2";
  githubSettingsCache = { mode, newIssueLimit, chatMode, ollamaEnabled, ollamaModel };
  atomicWriteJson(
    githubSettingsPath(),
    JSON.stringify({ mode, newIssueLimit, chatMode, ollamaEnabled, ollamaModel }),
  );
}

function loadRateLimiter() {
  if (githubRate) return githubRate;
  const settings = loadGithubSettings();
  const raw = pruneRateState(readJsonFile(githubRatePath(), {}));
  githubRate = new RateLimiter(raw, { newIssueLimit: settings.newIssueLimit });
  return githubRate;
}

function saveRateLimiter(rate) {
  atomicWriteJson(githubRatePath(), JSON.stringify(pruneRateState(rate.toJSON())));
}

function loadDedupe() {
  if (githubDedupe) return githubDedupe;
  githubDedupe = createDedupeStore(pruneDedupeState(readJsonFile(githubDedupePath(), {})));
  return githubDedupe;
}

function saveDedupe(dedupe) {
  atomicWriteJson(githubDedupePath(), JSON.stringify(pruneDedupeState(dedupe.toJSON())));
}

function loadPending() {
  if (githubPending) return githubPending;
  githubPending = createPendingQueue(prunePendingState(readJsonFile(githubPendingPath(), [])));
  return githubPending;
}

function savePending(pending) {
  atomicWriteJson(githubPendingPath(), JSON.stringify(prunePendingState(pending.toJSON())));
}

function loadHistory() {
  if (githubHistory) return githubHistory;
  const data = readJsonFile(githubHistoryPath(), []);
  githubHistory = Array.isArray(data) ? data.slice(-MAX_HISTORY) : [];
  return githubHistory;
}

function saveHistory(history) {
  githubHistory = Array.isArray(history) ? history.slice(-MAX_HISTORY) : [];
  atomicWriteJson(githubHistoryPath(), JSON.stringify(githubHistory));
}

function readGithubToken() {
  if (!existsSync(githubTokenPath())) return "";
  if (!safeStorage.isEncryptionAvailable()) return "";
  try {
    return safeStorage.decryptString(readFileSync(githubTokenPath()));
  } catch {
    return "";
  }
}

function ensureGithubBatcher() {
  if (githubBatcher) return githubBatcher;
  const state = pruneBatcherState(readJsonFile(githubBatchPath(), {}));
  githubBatcher = createCommentBatcher(state);
  githubBatcher.setFlushHandler((fingerprint) => {
    void githubMutex(() => flushOneCommentBatch(fingerprint)).catch(() => {});
  });
  return githubBatcher;
}

function ensureGithubApiGate() {
  if (!githubApiGate) githubApiGate = createApiGate();
  return githubApiGate;
}

function persistBatcher() {
  if (!githubBatcher) return;
  try {
    atomicWriteJson(githubBatchPath(), JSON.stringify(pruneBatcherState(githubBatcher.toJSON())));
  } catch (err) {
    logLine(`persist batcher failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** In-memory singletons — loaded once, never reloaded from disk per call. */
function githubStores() {
  return {
    rate: loadRateLimiter(),
    dedupe: loadDedupe(),
    pending: loadPending(),
    batcher: ensureGithubBatcher(),
  };
}

/**
 * Persist assistant GitHub stores. Never throws — oversized captures are pruned
 * and retried once so IPC can always return a structured result.
 */
function persistStores(stores) {
  const stripCaptures = () => {
    try {
      const list = stores?.pending?.list?.() ?? [];
      for (const item of list) {
        if (item && typeof item.fullCapture === "string" && item.fullCapture.length > 0) {
          item.fullCapture = "";
        }
      }
    } catch {
      /* keep queue in memory */
    }
  };
  try {
    saveRateLimiter(stores.rate);
    saveDedupe(stores.dedupe);
    savePending(stores.pending);
    persistBatcher();
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logLine(`persistStores failed: ${msg}`);
    stripCaptures();
    try {
      saveRateLimiter(stores.rate);
      saveDedupe(stores.dedupe);
      savePending(stores.pending);
      persistBatcher();
      return { ok: true, pruned: true };
    } catch (err2) {
      const msg2 = err2 instanceof Error ? err2.message : String(err2);
      logLine(`persistStores retry failed: ${msg2}`);
      // Keep queue in memory; never reject IPC callers.
      return { ok: false, error: `persist:${msg2}`, origin: "persist" };
    }
  }
}

/**
 * Whether current mode allows flushing this assistant/user queue or batch item.
 * Skipped items stay queued (not dropped).
 */
function mayFlushItem(item, settings, stores) {
  const initiatedBy = item?.initiatedBy === "assistant" ? "assistant" : "user";
  const fingerprint = typeof item?.fingerprint === "string" ? item.fingerprint : "";
  const hasConfirmed = fingerprint ? stores.dedupe.hasConfirmed(fingerprint) : false;
  const isComment = hasConfirmed;
  const decision = decideFilingPermission({
    mode: settings.mode,
    initiatedBy,
    userConfirmed: item?.confirmed === true || item?.userConfirmed === true,
    hasConfirmedIssueForFingerprint: hasConfirmed,
    isComment,
  });
  return decision;
}

async function flushOneCommentBatch(fingerprint) {
  const settings = loadGithubSettings();
  const stores = githubStores();
  const agg = stores.batcher.peekPending(fingerprint);
  if (agg) {
    const decision = mayFlushItem(
      { ...agg, fingerprint, initiatedBy: agg.initiatedBy || "assistant" },
      settings,
      stores,
    );
    if (!decision.allowed) {
      // Mode off / unconfirmed ask — keep pending, do not file.
      return { ok: true, status: "skipped-mode", error: decision.status };
    }
  }
  const token = readGithubToken();
  if (!token) return { ok: false, status: "error", error: "No token." };
  const client = createGitHubClient({
    token,
    version: app.getVersion(),
    apiGate: ensureGithubApiGate(),
  });
  const result = await client.flushComment(fingerprint, stores);
  persistStores(stores);
  if (result.status === "commented") {
    const history = pushHistory(loadHistory(), {
      at: Date.now(),
      title: `Comment batch (${result.occurrenceCount ?? "?"} occurrences)`,
      status: "commented",
      number: result.number,
      url: result.url,
      occurrenceCount: result.occurrenceCount,
    });
    saveHistory(history);
  }
  return result;
}

async function flushPendingCommentBatches(opts = {}) {
  const batcher = ensureGithubBatcher();
  const fps = batcher.pendingFingerprints();
  if (fps.length === 0) return { ok: true, flushed: 0 };
  if (opts.bestEffort) {
    for (const fp of fps) {
      void githubMutex(() => flushOneCommentBatch(fp)).catch(() => {});
    }
    persistBatcher();
    return { ok: true, flushed: 0 };
  }
  let flushed = 0;
  for (const fp of fps) {
    const result = await flushOneCommentBatch(fp);
    if (result.status === "commented") flushed += 1;
  }
  return { ok: true, flushed };
}

async function flushGithubQueue() {
  return githubMutex(async () => {
    const token = readGithubToken();
    if (!token) return { ok: true, flushed: 0 };
    await flushPendingCommentBatches();
    const settings = loadGithubSettings();
    const stores = githubStores();
    const due = stores.pending.due();
    if (due.length === 0) return { ok: true, flushed: 0 };
    const client = createGitHubClient({
      token,
      version: app.getVersion(),
      apiGate: ensureGithubApiGate(),
    });
    let flushed = 0;
    let history = loadHistory();
    for (const item of due) {
      const decision = mayFlushItem(item, settings, stores);
      if (!decision.allowed) {
        // Keep queued; do not drop; never create a new issue for unconfirmed items.
        continue;
      }
      // Never create a NEW issue for an unconfirmed ask-mode item (comment-only ok via hasConfirmed).
      const stripped = stripQueueMetadata(item);
      const local = stores.dedupe.get(stripped.fingerprint);
      const wouldCreateNew = !local || local.state !== "open";
      if (wouldCreateNew && settings.mode === "ask" && item.confirmed !== true && item.initiatedBy === "assistant") {
        continue;
      }
      const result = await client.fileIssue(
        { ...stripped, userConfirmed: item.confirmed === true || stripped.userConfirmed === true },
        stores,
      );
      if (result.status === "created" || result.status === "commented") {
        flushed += 1;
        history = pushHistory(history, {
          at: Date.now(),
          title: item.title,
          status: result.status,
          number: result.number,
          url: result.url,
          category: item.category,
          initiatedBy: item.initiatedBy,
          occurrenceCount: result.occurrenceCount,
        });
      } else if (result.status === "queued" || result.status === "paused-safety" || result.status === "rate-limited") {
        stores.pending.markFailed(item.fingerprint);
      } else if (result.status === "error" && /401|403|404/.test(result.error || "")) {
        break;
      }
    }
    persistStores(stores);
    saveHistory(history);
    return { ok: true, flushed };
  });
}

function registerAssistantIpc() {
  ipcMain.handle("assistant:key-status", (event) => {
    if (!isOwnSender(event)) return { hasKey: false, encryptionAvailable: false };
    const encryptionAvailable = safeStorage.isEncryptionAvailable();
    let hasKey = false;
    try {
      hasKey = existsSync(keyPath()) && statSync(keyPath()).size > 0;
    } catch {
      hasKey = false;
    }
    return { hasKey, encryptionAvailable };
  });

  ipcMain.handle("assistant:key-set", (event, key) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    if (!safeStorage.isEncryptionAvailable()) {
      return { ok: false, error: "Windows secure storage is not available; the API key was not saved." };
    }
    if (typeof key !== "string" || !key.trim()) return { ok: false, error: "API key is empty." };
    try {
      const encrypted = safeStorage.encryptString(key.trim());
      writeFileSync(keyPath(), encrypted);
      return { ok: true };
    } catch (err) {
      logLine(`assistant key-set failed: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, error: "Could not encrypt and store the API key." };
    }
  });

  ipcMain.handle("assistant:key-clear", (event) => {
    if (!isOwnSender(event)) return { ok: false };
    try {
      if (existsSync(keyPath())) unlinkSync(keyPath());
    } catch {
      /* ignore */
    }
    return { ok: true };
  });

  ipcMain.handle("assistant:chat", async (event, args) => {
    if (!isOwnSender(event)) return { error: "Unauthorized sender." };
    let apiKey = "";
    try {
      if (!existsSync(keyPath())) return { error: "No xAI API key saved." };
      if (!safeStorage.isEncryptionAvailable()) return { error: "Secure storage is not available." };
      const buf = readFileSync(keyPath());
      apiKey = safeStorage.decryptString(buf);
    } catch (err) {
      logLine(`assistant key decrypt failed: ${err instanceof Error ? err.message : String(err)}`);
      return { error: "Could not decrypt the stored API key." };
    }
    if (!apiKey) return { error: "Stored API key is empty." };

    const sanitized = sanitizeChatRequest(args);
    if (!sanitized.ok) return { error: sanitized.error };
    const { model, messages, tools } = sanitized;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const body = { model, temperature: 0.2, messages };
      if (tools) {
        body.tools = tools;
        body.tool_choice = "auto";
      }
      const response = await fetch(XAI_CHAT_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (response.status === 401) return { error: "xAI rejected the API key (401)." };
      if (response.status === 429) return { error: "xAI rate limit (429). Wait and try again." };
      if (!response.ok) {
        return { error: `xAI HTTP ${response.status}` };
      }
      const data = await response.json();
      const message = data && data.choices && data.choices[0] && data.choices[0].message;
      if (!message) return { error: "xAI returned an empty reply." };
      const content = message.content ? String(message.content) : "";
      const toolCalls = filterToolCalls(message.tool_calls);
      if (!content && toolCalls.length === 0) return { error: "xAI returned an empty reply." };
      return { content, toolCalls: toolCalls.length ? toolCalls : undefined };
    } catch (err) {
      if (err && err.name === "AbortError") return { error: "xAI request timed out after 60s." };
      return { error: err instanceof Error ? err.message : "Network error talking to xAI." };
    } finally {
      clearTimeout(timer);
      apiKey = "";
    }
  });

  ipcMain.handle("assistant:knowledge-load", (event) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    try {
      if (!existsSync(knowledgePath())) return { ok: true, json: JSON.stringify({ version: 2, cars: {}, undo: [] }) };
      const json = readFileSync(knowledgePath(), "utf8");
      if (json.length > ASSISTANT_MAX_JSON) return { ok: false, error: "Knowledge file is too large." };
      return { ok: true, json };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not load knowledge." };
    }
  });

  ipcMain.handle("assistant:knowledge-save", (event, json) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    if (typeof json !== "string") return { ok: false, error: "Knowledge must be a JSON string." };
    if (json.length > ASSISTANT_MAX_JSON) return { ok: false, error: "Knowledge JSON exceeds 2 MB." };
    try {
      JSON.parse(json);
      atomicWriteJson(knowledgePath(), json, { maxBytes: ASSISTANT_MAX_JSON });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not save knowledge." };
    }
  });

  ipcMain.handle("assistant:open-external", async (event, target) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    if (typeof target !== "string" || !isAllowedIssueUrl(target)) {
      return { ok: false, error: "Only MSV Bench GitHub issue URLs are allowed." };
    }
    try {
      await shell.openExternal(target);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not open URL." };
    }
  });

  ipcMain.handle("assistant:fetch-updates", async (event) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(ASSISTANT_UPDATES_URL, { signal: controller.signal });
      if (!response.ok) return { ok: false, error: `Fetch failed (${response.status}).` };
      const text = await response.text();
      if (text.length > ASSISTANT_MAX_JSON) return { ok: false, error: "Updates file is too large." };
      const json = JSON.parse(text);
      return { ok: true, json };
    } catch (err) {
      if (err && err.name === "AbortError") return { ok: false, error: "Updates fetch timed out." };
      return { ok: false, error: err instanceof Error ? err.message : "Could not fetch updates." };
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle("assistant:github-status", (event) => {
    if (!isOwnSender(event)) {
      return { hasToken: false, encryptionAvailable: false, repo: GITHUB_REPO_SLUG };
    }
    const encryptionAvailable = safeStorage.isEncryptionAvailable();
    let hasToken = false;
    try {
      hasToken = existsSync(githubTokenPath()) && statSync(githubTokenPath()).size > 0;
    } catch {
      hasToken = false;
    }
    const rate = loadRateLimiter();
    const pending = loadPending();
    pending.prune();
    const settings = loadGithubSettings();
    const gate = ensureGithubApiGate().status();
    return {
      hasToken,
      encryptionAvailable,
      mode: settings.mode,
      today: { filed: rate.todayCount(), limit: settings.newIssueLimit },
      queued: pending.size() + ensureGithubBatcher().pendingFingerprints().length,
      repo: GITHUB_REPO_SLUG,
      pause: gate.paused
        ? { status: gate.status, resumeAt: gate.resumeAt }
        : null,
    };
  });

  ipcMain.handle("assistant:github-set-token", async (event, token) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    if (!safeStorage.isEncryptionAvailable()) {
      return { ok: false, error: "Windows secure storage is not available; the token was not saved." };
    }
    const checked = validateTokenFormat(token);
    if (!checked.ok) return { ok: false, error: checked.error };

    const client = createGitHubClient({
      token: checked.token,
      version: app.getVersion(),
      apiGate: ensureGithubApiGate(),
    });
    const verify = await client.verifyRepoAccess();
    const decision = decideTokenSave({
      verifyOk: verify.ok === true,
      repoAccess: Boolean(verify.repoAccess),
      httpStatus: verify.httpStatus,
      networkError: verify.networkError === true,
      error: verify.error,
    });

    if (!decision.save) {
      const result = { ok: false, error: decision.error };
      if (!assertNoTokenLeak(result, checked.token)) {
        return { ok: false, error: "Token/permission error." };
      }
      return result;
    }

    try {
      const encrypted = safeStorage.encryptString(checked.token);
      writeFileSync(githubTokenPath(), encrypted);
    } catch (err) {
      logLine(`assistant github-set-token failed: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, error: "Could not encrypt and store the GitHub token." };
    }

    const result = {
      ok: true,
      repoAccess: Boolean(verify.repoAccess),
      warning: decision.warning,
      error: verify.repoAccess ? undefined : verify.error,
    };
    if (!assertNoTokenLeak(result, checked.token)) {
      return { ok: true, repoAccess: result.repoAccess, warning: decision.warning };
    }
    return result;
  });

  ipcMain.handle("assistant:github-clear-token", (event) => {
    if (!isOwnSender(event)) return { ok: false };
    try {
      if (existsSync(githubTokenPath())) unlinkSync(githubTokenPath());
    } catch {
      /* ignore */
    }
    return { ok: true };
  });

  ipcMain.handle("assistant:file-issue", async (event, input) => {
    if (!isOwnSender(event)) return { ok: false, status: "error", error: "Unauthorized sender.", origin: "fileIssue" };
    try {
    return await githubMutex(async () => {
      const validated = validateIssueInput(input);
      if (!validated.ok) return { ok: false, status: "error", error: validated.error, origin: "fileIssue" };

      const settings = loadGithubSettings();
      const stores = githubStores();
      const hasConfirmed = stores.dedupe.hasConfirmed(validated.value.fingerprint);
      const local = stores.dedupe.get(validated.value.fingerprint);
      const isComment = Boolean(local && local.state === "open");
      // Approved/comment-only: assistant repeats for a user-confirmed fingerprint may only
      // comment. If the dedupe store has no record (issue closed / pruned), require confirmation again.
      if (
        validated.value.initiatedBy === "assistant" &&
        validated.value.userConfirmed === true &&
        !local
      ) {
        return {
          ok: false,
          status: "needs-confirmation",
          error: "Confirmation required before creating a new issue (no open record for this fingerprint).",
          origin: "fileIssue",
        };
      }
      if (
        validated.value.initiatedBy === "assistant" &&
        hasConfirmed &&
        local &&
        local.state !== "open"
      ) {
        return {
          ok: false,
          status: "needs-confirmation",
          error: "Fingerprint was confirmed before but the issue is no longer open — confirm to file a new one.",
          origin: "fileIssue",
        };
      }
      const decision = decideFilingPermission({
        mode: settings.mode,
        initiatedBy: validated.value.initiatedBy,
        userConfirmed: validated.value.userConfirmed === true,
        hasConfirmedIssueForFingerprint: hasConfirmed,
        isComment,
      });
      if (!decision.allowed) {
        return {
          ok: false,
          status: decision.status,
          error:
            decision.status === "mode-off"
              ? "GitHub auto-filing is Off. Manual File still works when initiatedBy is user."
              : "Confirmation required before filing this assistant draft.",
          origin: "fileIssue",
        };
      }
      // Ask-mode unconfirmed must never create a NEW issue (comments only if confirmed fingerprint exists).
      if (
        validated.value.initiatedBy === "assistant" &&
        settings.mode === "ask" &&
        validated.value.userConfirmed !== true &&
        !isComment
      ) {
        return {
          ok: false,
          status: "needs-confirmation",
          error: "Confirmation required before creating a new issue.",
          origin: "fileIssue",
        };
      }

      const value = {
        ...validated.value,
        title: redactForIssue(validated.value.title),
        summary: redactForIssue(validated.value.summary),
        body: redactForIssue(validated.value.body),
        userConfirmed: decision.confirmed || validated.value.userConfirmed === true,
      };

      const token = readGithubToken();
      if (!token) {
        return {
          ok: false,
          status: "error",
          error: "No GitHub token saved. Add one in Assistant settings, or use Open prefilled issue.",
          origin: "fileIssue",
        };
      }

      const client = createGitHubClient({
        token,
        version: app.getVersion(),
        apiGate: ensureGithubApiGate(),
      });
      const result = await client.fileIssue(value, stores);
      if (
        (result.status === "created" || result.status === "commented") &&
        (value.userConfirmed || value.initiatedBy === "user" || settings.mode === "auto")
      ) {
        const entry = stores.dedupe.get(value.fingerprint);
        if (entry) {
          stores.dedupe.set(value.fingerprint, { ...entry, confirmed: true });
        }
      }
      const persisted = persistStores(stores);
      if (!persisted.ok) {
        return {
          ok: false,
          status: "error",
          error: persisted.error || "persist failed",
          origin: "persist",
          number: result.number,
          url: result.url,
        };
      }
      if (result.status === "created" || result.status === "commented") {
        const history = pushHistory(loadHistory(), {
          at: Date.now(),
          title: value.title,
          status: result.status,
          number: result.number,
          url: result.url,
          category: value.category,
          initiatedBy: value.initiatedBy,
          occurrenceCount: result.occurrenceCount,
        });
        saveHistory(history);
      } else if (
        result.status === "queued" ||
        result.status === "paused-safety" ||
        result.status === "rate-limited" ||
        result.status === "batched"
      ) {
        // Remember confirmation on queued items so flush can replay.
        if (result.status === "queued" || result.status === "paused-safety" || result.status === "rate-limited") {
          const pendingItem = stores.pending.list().find((q) => q.fingerprint === value.fingerprint);
          if (pendingItem) pendingItem.confirmed = value.userConfirmed === true || decision.confirmed;
          persistStores(stores);
        }
        const history = pushHistory(loadHistory(), {
          at: Date.now(),
          title: value.title,
          status: result.status,
          number: result.number,
          url: result.url,
          category: value.category,
          initiatedBy: value.initiatedBy,
          occurrenceCount: result.occurrenceCount ?? value.occurrenceCount,
        });
        saveHistory(history);
      }
      const safe = {
        ok: result.ok,
        status: result.status,
        number: result.number,
        url: result.url,
        error: result.error,
        occurrenceCount: result.occurrenceCount,
        resumeAt: result.resumeAt,
      };
      if (!assertNoTokenLeak(safe, token)) {
        return { ok: false, status: "error", error: "Internal error.", origin: "fileIssue" };
      }
      return safe;
    });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logLine(`assistant:file-issue failed: ${msg}`);
      return {
        ok: false,
        status: "error",
        error: `persist:${msg}`,
        origin: /persist|atomicWrite|oversized/i.test(msg) ? "persist" : "fileIssue",
      };
    }
  });

  ipcMain.handle("assistant:github-history", (event) => {
    if (!isOwnSender(event)) return [];
    return loadHistory();
  });

  ipcMain.handle("assistant:github-flush-queue", async (event) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    try {
      return await flushGithubQueue();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Flush failed." };
    }
  });

  ipcMain.handle("assistant:github-set-mode", async (event, mode) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    if (mode !== "off" && mode !== "ask" && mode !== "auto") {
      return { ok: false, error: 'mode must be "off", "ask", or "auto".' };
    }
    return githubMutex(async () => {
      const settings = loadGithubSettings();
      saveGithubSettings({ ...settings, mode });
      // Off mode: batch timers must not file — flush handler re-reads mode each run.
      return { ok: true, mode };
    });
  });

  ipcMain.handle("assistant:github-set-limit", async (event, limit) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    const checked = validateNewIssueLimit(limit);
    if (!checked.ok) return { ok: false, error: checked.error };
    return githubMutex(async () => {
      const settings = loadGithubSettings();
      saveGithubSettings({ ...settings, newIssueLimit: checked.limit });
      const rate = loadRateLimiter();
      rate.setNewIssueLimit(checked.limit);
      saveRateLimiter(rate);
      return { ok: true, limit: checked.limit };
    });
  });

  ipcMain.handle("assistant:chat-mode-get", (event) => {
    if (!isOwnSender(event)) return { mode: null };
    const settings = loadGithubSettings();
    return { mode: settings.chatMode ?? null };
  });

  ipcMain.handle("assistant:chat-mode-set", (event, mode) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    if (mode !== "local" && mode !== "grok") return { ok: false, error: "mode must be local or grok" };
    const settings = loadGithubSettings();
    saveGithubSettings({ ...settings, chatMode: mode });
    return { ok: true, mode };
  });

  ipcMain.handle("assistant:ollama-status", async (event, opts) => {
    if (!isOwnSender(event)) return { ok: false, available: false, enabled: false, reachable: null };
    const settings = loadGithubSettings();
    const enabled = settings.ollamaEnabled === true;
    const forceCheck = opts && opts.check === true;
    // Skip loopback probe when disabled unless the user presses Check.
    const status = await ollamaStatus({ enabled: enabled || forceCheck });
    return {
      ok: true,
      available: enabled || forceCheck ? status.available : false,
      enabled,
      reachable: enabled || forceCheck ? status.reachable : null,
      model: settings.ollamaModel || "llama3.2",
      host: status.host,
    };
  });

  ipcMain.handle("assistant:ollama-set", (event, opts) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    const settings = loadGithubSettings();
    const enabled = Boolean(opts && opts.enabled);
    const model =
      opts && typeof opts.model === "string" && validateOllamaModel(opts.model)
        ? opts.model.trim()
        : settings.ollamaModel || "llama3.2";
    if (opts && typeof opts.model === "string" && !validateOllamaModel(opts.model)) {
      return { ok: false, error: "Invalid Ollama model name." };
    }
    saveGithubSettings({ ...settings, ollamaEnabled: enabled, ollamaModel: model });
    return { ok: true, enabled, model };
  });

  ipcMain.handle("assistant:ollama-rephrase", async (event, args) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    const settings = loadGithubSettings();
    if (!settings.ollamaEnabled) {
      return { ok: false, error: "Ollama rephrase is off (default)." };
    }
    const facts = typeof args?.facts === "string" ? args.facts : "";
    const result = await rephraseWithOllama({
      model: settings.ollamaModel || "llama3.2",
      facts,
      redact: redactForIssue,
    });
    return result;
  });

  ipcMain.handle("assistant:suggestion-save", (event, ask) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    if (typeof ask !== "string" || !ask.trim()) return { ok: false, error: "Empty suggestion." };
    return saveSuggestionFile(suggestionsDir(), ask.trim(), { redact: redactForIssue });
  });

  ipcMain.handle("assistant:suggestion-open-folder", (event) => {
    if (!isOwnSender(event)) return { ok: false, error: "Unauthorized sender." };
    const dir = suggestionsDir();
    const files = listSuggestionFiles(dir);
    if (files.length > 0) {
      shell.showItemInFolder(files[files.length - 1].path);
    } else {
      shell.openPath(dir);
    }
    return { ok: true, path: dir };
  });

  // Keep ASSISTANT_ISSUE_PREFIX referenced so the new-issue URL path stays documented.
  void ASSISTANT_ISSUE_PREFIX;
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
  registerAssistantIpc();

  ensureGithubBatcher();
  ensureGithubApiGate();

  // Retry queued GitHub reports on start and every 10 minutes while open.
  void flushGithubQueue().catch(() => {});
  if (githubFlushTimer) clearInterval(githubFlushTimer);
  githubFlushTimer = setInterval(() => {
    void flushGithubQueue().catch(() => {});
  }, 10 * 60 * 1000);
  if (typeof githubFlushTimer.unref === "function") githubFlushTimer.unref();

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
