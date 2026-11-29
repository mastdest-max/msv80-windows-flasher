const { contextBridge, ipcRenderer } = require("electron");

const CHANNEL = "xhp-bridge-status";

function readArg(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => typeof arg === "string" && arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : "";
}

contextBridge.exposeInMainWorld("msvDesktop", {
  xhp: true,
  version: readArg("msv-desktop-version") || "1.3.1",
  platform: process.platform,
  xhpBridgeStatus() {
    return ipcRenderer.invoke(CHANNEL);
  },
  assistant: {
    keyStatus() {
      return ipcRenderer.invoke("assistant:key-status");
    },
    keySet(key) {
      return ipcRenderer.invoke("assistant:key-set", key);
    },
    keyClear() {
      return ipcRenderer.invoke("assistant:key-clear");
    },
    chat(args) {
      return ipcRenderer.invoke("assistant:chat", args);
    },
    knowledgeLoad() {
      return ipcRenderer.invoke("assistant:knowledge-load");
    },
    knowledgeSave(json) {
      return ipcRenderer.invoke("assistant:knowledge-save", json);
    },
    openExternal(url) {
      return ipcRenderer.invoke("assistant:open-external", url);
    },
    fetchUpdates() {
      return ipcRenderer.invoke("assistant:fetch-updates");
    },
    githubStatus() {
      return ipcRenderer.invoke("assistant:github-status");
    },
    githubSetToken(token) {
      return ipcRenderer.invoke("assistant:github-set-token", token);
    },
    githubClearToken() {
      return ipcRenderer.invoke("assistant:github-clear-token");
    },
    fileIssue(input) {
      return ipcRenderer.invoke("assistant:file-issue", input);
    },
    githubHistory() {
      return ipcRenderer.invoke("assistant:github-history");
    },
    githubFlushQueue() {
      return ipcRenderer.invoke("assistant:github-flush-queue");
    },
    githubSetMode(mode) {
      return ipcRenderer.invoke("assistant:github-set-mode", mode);
    },
    githubSetLimit(limit) {
      return ipcRenderer.invoke("assistant:github-set-limit", limit);
    },
    chatModeGet() {
      return ipcRenderer.invoke("assistant:chat-mode-get");
    },
    chatModeSet(mode) {
      return ipcRenderer.invoke("assistant:chat-mode-set", mode);
    },
    ollamaStatus(opts) {
      return ipcRenderer.invoke("assistant:ollama-status", opts || {});
    },
    ollamaSet(opts) {
      return ipcRenderer.invoke("assistant:ollama-set", opts);
    },
    ollamaRephrase(args) {
      return ipcRenderer.invoke("assistant:ollama-rephrase", args);
    },
    suggestionSave(ask) {
      return ipcRenderer.invoke("assistant:suggestion-save", ask);
    },
    suggestionOpenFolder() {
      return ipcRenderer.invoke("assistant:suggestion-open-folder");
    },
  },
});
