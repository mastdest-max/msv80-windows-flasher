const { contextBridge, ipcRenderer } = require("electron");

const CHANNEL = "xhp-bridge-status";

function readArg(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => typeof arg === "string" && arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : "";
}

contextBridge.exposeInMainWorld("msvDesktop", {
  xhp: true,
  version: readArg("msv-desktop-version") || "1.2.0",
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
  },
});
