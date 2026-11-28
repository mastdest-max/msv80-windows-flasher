const { contextBridge, ipcRenderer } = require("electron");

const CHANNEL = "xhp-bridge-status";

function readArg(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => typeof arg === "string" && arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : "";
}

contextBridge.exposeInMainWorld("msvDesktop", {
  xhp: true,
  version: readArg("msv-desktop-version") || "1.1.0",
  platform: process.platform,
  xhpBridgeStatus() {
    return ipcRenderer.invoke(CHANNEL);
  },
});
