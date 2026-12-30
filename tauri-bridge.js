"use strict";

(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  const listen = window.__TAURI__?.event?.listen;
  const callbacks = new Map();
  const subscriptions = new Map();

  function subscribe(channel, callback) {
    if (typeof callback !== "function") return;
    if (!callbacks.has(channel)) callbacks.set(channel, new Set());
    callbacks.get(channel).add(callback);
    if (listen && !subscriptions.has(channel)) {
      listen(channel, event => {
        for (const fn of callbacks.get(channel) || []) {
          try { fn(event.payload); } catch (error) { console.error(error); }
        }
      }).then(unlisten => subscriptions.set(channel, unlisten)).catch(console.error);
    }
  }

  const call = (command, args = {}) => {
    if (!invoke) return Promise.reject(new Error("Native dashboard bridge is unavailable."));
    return invoke(command, args);
  };

  window.minebrain = {
    getAppVersion: () => call("get_app_version"),
    getState: () => call("get_state"),
    startAll: options => call("start_all", { options: options || {} }),
    startProcess: name => call("start_process", { name }),
    stopProcess: name => call("stop_process", { name }),
    restartProcess: name => call("restart_process", { name }),
    stopAll: () => call("stop_all"),
    sendServerCommand: command => call("send_server_command", { command }),
    saveServerProperties: changes => call("save_server_properties", { changes }),
    listBackups: () => call("list_backups"),
    createBackup: () => call("create_backup"),
    openBackupFolder: () => call("open_backup_folder"),
    saveSettings: updates => call("save_settings", { updates }),
    browseFolder: key => call("browse_folder", { key }),
    checkPaths: () => call("check_paths"),
    checkUpdates: () => call("check_updates"),
    downloadUpdate: () => call("download_update"),
    installUpdate: () => call("install_update"),
    openPath: target => call("open_path", { target }),
    copyText: text => navigator.clipboard.writeText(String(text || "")),
    exportActivityArchive: () => call("export_activity_archive"),
    onStatus: callback => subscribe("app:status", callback),
    onSnapshot: callback => subscribe("app:snapshot", callback),
    onLog: callback => subscribe("app:log", callback),
    onTelemetry: callback => subscribe("app:telemetry", callback),
    onActivityBatch: callback => subscribe("app:activity-batch", callback),
    onUpdate: callback => subscribe("app:update", callback)
  };

  // The native shell refreshes the full snapshot through Tauri commands.
  // This mirrors Electron's periodic snapshot event without bundling Node or Chromium.
  setInterval(async () => {
    try {
      const snapshot = await call("get_state");
      for (const fn of callbacks.get("app:snapshot") || []) fn(snapshot);
    } catch (error) {
      console.warn("Dashboard refresh failed:", error);
    }
  }, 5000);
})();
