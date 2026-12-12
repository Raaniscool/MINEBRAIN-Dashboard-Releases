"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("minebrain", {
  getState: () => ipcRenderer.invoke("app:get-state"),
  startAll: options => ipcRenderer.invoke("process:start-all", options || {}),
  startProcess: name => ipcRenderer.invoke("process:start", name),
  stopProcess: name => ipcRenderer.invoke("process:stop", name),
  restartProcess: name => ipcRenderer.invoke("process:restart", name),
  stopAll: () => ipcRenderer.invoke("process:stop-all"),
  sendServerCommand: command => ipcRenderer.invoke("server:command", command),
  saveServerProperties: changes => ipcRenderer.invoke("server:save-properties", changes),
  listBackups: () => ipcRenderer.invoke("backup:list"),
  createBackup: () => ipcRenderer.invoke("backup:create"),
  openBackupFolder: () => ipcRenderer.invoke("backup:open-folder"),
  saveSettings: updates => ipcRenderer.invoke("settings:save", updates),
  browseFolder: key => ipcRenderer.invoke("settings:browse", key),
  checkPaths: () => ipcRenderer.invoke("settings:check-paths"),
  checkUpdates: () => ipcRenderer.invoke("app:check-updates"),
  downloadUpdate: () => ipcRenderer.invoke("app:download-update"),
  installUpdate: () => ipcRenderer.invoke("app:install-update"),
  openPath: target => ipcRenderer.invoke("app:open-path", target),
  copyText: text => ipcRenderer.invoke("activity:copy-text", text),
  exportActivityArchive: () => ipcRenderer.invoke("activity:export-archive"),
  onStatus: callback => ipcRenderer.on("app:status", (_event, value) => callback(value)),
  onSnapshot: callback => ipcRenderer.on("app:snapshot", (_event, value) => callback(value)),
  onLog: callback => ipcRenderer.on("app:log", (_event, value) => callback(value)),
  onTelemetry: callback => ipcRenderer.on("app:telemetry", (_event, value) => callback(value)),
  onActivity: callback => ipcRenderer.on("app:activity", (_event, value) => callback(value)),
  onActivityBatch: callback => ipcRenderer.on("app:activity-batch", (_event, value) => callback(value)),
  onUpdate: callback => ipcRenderer.on("app:update", (_event, value) => callback(value))
});
