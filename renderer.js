"use strict";

const $ = selector => document.querySelector(selector);
const root = $("#app-root");
const state = {
  page: "overview",
  snapshot: null,
  statuses: {},
  logs: [],
  telemetry: [],
  backups: [],
  update: { status: "not-configured", message: "Updates are not configured." }
};

const TITLES = { overview: "Overview", server: "Server management", ai: "AI Monitor", backups: "World backups", system: "System resources", settings: "Settings" };

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function bytes(value) {
  const n = Number(value || 0);
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let amount = n / 1024, index = 0;
  while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index++; }
  return `${amount.toFixed(1)} ${units[index]}`;
}
function duration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const d = Math.floor(total / 86400), h = Math.floor((total % 86400) / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${s}s`;
}
function time(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "--:--:--" : date.toLocaleTimeString();
}
function toast(message, tone = "info") {
  const item = document.createElement("div");
  item.className = `toast toast-${tone}`;
  item.textContent = message;
  $("#toast-container").appendChild(item);
  setTimeout(() => item.remove(), 4200);
}
function statusPill(status) {
  const known = ["online", "external", "starting", "stopping", "error", "stopped"];
  const safe = known.includes(status) ? status : "stopped";
  const label = safe === "external" ? "EXTERNAL" : safe.toUpperCase();
  return `<span class="pill pill-${safe}"><i></i>${label}</span>`;
}
function metricCard(label, value, hint, icon, meter = null) {
  return `<article class="metric-card"><div class="metric-top"><span>${esc(label)}</span><span class="metric-icon">${icon}</span></div><div class="metric-value">${esc(value)}</div><div class="metric-hint">${esc(hint)}</div>${meter === null ? "" : `<div class="meter"><span style="width:${Math.max(0, Math.min(100, meter))}%"></span></div>`}</article>`;
}
function processCard(name, title, subtitle) {
  const status = state.statuses[name] || { status: "stopped", detail: "Waiting for status", managed: false };
  return `<article class="process-card"><div class="process-card-top"><div><div class="card-title">${esc(title)}</div><div class="card-subtitle">${esc(subtitle)}</div></div>${statusPill(status.status)}</div><div class="process-detail">${esc(status.detail || "")}</div><div class="process-bottom"><span>${status.pid ? `PID ${esc(status.pid)}` : status.managed ? "Managed by Dashboard" : "Local service"}</span><div class="mini-actions"><button class="button button-xs" data-action="start" data-process="${name}">Start</button><button class="button button-xs button-quiet" data-action="restart" data-process="${name}">Restart</button><button class="button button-xs button-quiet" data-action="stop" data-process="${name}">Stop</button></div></div></article>`;
}
function renderOverview() {
  const s = state.snapshot || {};
  const server = s.server || {};
  const system = s.system || {};
  const players = Array.isArray(server.players) ? server.players : [];
  const playerNames = players.length ? players.map(name => `<span class="player-chip">${esc(name)}</span>`).join("") : `<span class="muted">Names are supplied only when the server exposes a sample list.</span>`;
  const logs = state.logs.slice(-8).reverse();
  root.innerHTML = `
    <div class="welcome-row"><div><div class="eyebrow">YOUR LOCAL MINECRAFT ENVIRONMENT</div><h2>Everything in one place.</h2><p>Manage the Java server, monitor MINEBRAIN, and inspect what's happening without juggling terminals.</p></div><div class="welcome-tag"><span class="pulse"></span> LIVE LOCAL MONITORING</div></div>
    <section class="metrics-grid">
      ${metricCard("Players online", server.online ? `${server.playersOnline ?? 0} / ${server.playersMax ?? "?"}` : "Offline", server.online ? `${server.version || "Java server"}` : "Server not responding", "♟")}
      ${metricCard("CPU usage", system.cpuPercent == null ? "Sampling…" : `${system.cpuPercent}%`, `${system.cpuCores || "?"} logical cores`, "⌁", system.cpuPercent)}
      ${metricCard("Memory in use", system.memoryUsedBytes ? bytes(system.memoryUsedBytes) : "--", system.memoryTotalBytes ? `${bytes(system.memoryTotalBytes)} total` : "System memory", "▥", system.memoryUsedPercent)}
      ${metricCard("Server uptime", s.serverStartedAt ? duration((Date.now() - s.serverStartedAt) / 1000) : server.online ? "External" : "Offline", "Since Dashboard started the server", "◷")}
    </section>
    <div class="section-heading"><div><h3>Services</h3><p>See which parts of the environment are running.</p></div><button class="button button-quiet" data-action="refresh">Refresh now</button></div>
    <section class="process-grid">${processCard("server", "Minecraft server", "Java Edition · Port " + esc(s.settings?.minecraftPort || 25565))}${processCard("brain", "Python brain", "Neural policy · Port " + esc(s.settings?.brainPort || 8765))}${processCard("body", "MINEBRAIN body", "Mineflayer player agent")}</section>
    <section class="two-column-grid">
      <article class="panel"><div class="panel-heading"><div><h3>Players</h3><p>${server.online ? `${server.playersOnline || 0} player(s) online` : "Waiting for server"}</p></div><span class="panel-icon">♟</span></div><div class="player-list">${playerNames}</div><div class="panel-foot">${esc(server.motd || "Server MOTD will appear here when online.")}</div></article>
      <article class="panel"><div class="panel-heading"><div><h3>Recent activity</h3><p>Latest server and process messages</p></div><button class="text-button" data-page="server">Open console →</button></div><div class="activity-list">${logs.length ? logs.map(log => `<div class="activity-row"><span class="activity-time">${time(log.timestamp)}</span><span class="activity-source">${esc(log.source)}</span><span class="activity-message">${esc(log.message)}</span></div>`).join("") : `<div class="empty-state">No activity yet. Start a service to begin collecting logs.</div>`}</div></article>
    </section>`;
}
function renderServer() {
  const s = state.snapshot || {};
  const server = s.server || {};
  const props = s.properties || {};
  const lines = state.logs.filter(log => ["server", "console"].includes(log.source)).slice(-180);
  const players = Array.isArray(server.players) ? server.players : [];
  root.innerHTML = `
    <div class="page-intro"><div><h2>Minecraft server</h2><p>Monitor the Java server, inspect players, edit common settings, and send commands when Dashboard owns the server process.</p></div><div>${statusPill(state.statuses.server?.status || "stopped")}</div></div>
    <section class="server-summary-grid">
      <article class="panel compact-panel"><div class="sub-label">SERVER VERSION</div><div class="large-stat">${esc(server.version || "Offline")}</div><div class="muted">${server.online ? `${server.playersOnline || 0} online · ${server.playersMax || 0} max` : "No response from server"}</div></article>
      <article class="panel compact-panel"><div class="sub-label">ADDRESS</div><div class="large-stat">${esc(s.settings?.host || "127.0.0.1")}:${esc(s.settings?.minecraftPort || 25565)}</div><div class="muted">Local development server</div></article>
      <article class="panel compact-panel"><div class="sub-label">MOTD</div><div class="large-stat small-stat">${esc(server.motd || props.motd || "Not set")}</div><div class="muted">Message of the day</div></article>
    </section>
    <section class="panel console-panel"><div class="panel-heading"><div><h3>Live server console</h3><p>Output from the server process started by Dashboard.</p></div><span class="live-label"><i></i> LIVE LOG</span></div><div class="console-output" id="console-output">${lines.length ? lines.map(log => `<div class="console-line"><span>${time(log.timestamp)}</span><b class="source-${esc(log.source)}">${esc(log.source)}</b><code>${esc(log.message)}</code></div>`).join("") : `<div class="empty-state">No console output yet. Start the server from Dashboard to capture its output.</div>`}</div><form id="command-form" class="command-form"><span class="command-prefix">›</span><input id="server-command" autocomplete="off" placeholder="Enter a server command, e.g. list" ${managedServer() ? "" : "disabled"}><button class="button button-primary" type="submit" ${managedServer() ? "" : "disabled"}>Send command</button></form><div class="hint-line">${managedServer() ? "Commands are sent to the managed server process." : "Console input is available when Dashboard starts the server. External server RCON support is not configured."}</div></section>
    <section class="two-column-grid"><article class="panel"><div class="panel-heading"><div><h3>Online players</h3><p>Names returned by the server list ping response.</p></div><span class="count-badge">${server.playersOnline || 0}</span></div>${players.length ? `<div class="table-list">${players.map(name => `<div class="table-row"><span>♟</span><strong>${esc(name)}</strong><span class="muted">Online</span></div>`).join("")}</div>` : `<div class="empty-state">No player sample names are currently available.</div>`}</article>
      <article class="panel"><div class="panel-heading"><div><h3>Quick player commands</h3><p>These use Minecraft's built-in server console commands.</p></div></div><div class="quick-command-grid"><button class="quick-command" data-command="list">List players</button><button class="quick-command" data-command="save-all">Save world</button><button class="quick-command" data-command="time query daytime">Check time</button><button class="quick-command" data-command="weather query">Check weather</button></div></article></section>
    <section class="panel"><div class="panel-heading"><div><h3>Server properties</h3><p>Common settings from server.properties. Stop the server before saving.</p></div><span class="muted">${s.propertiesExist ? "server.properties found" : "File not found"}</span></div><form id="properties-form" class="properties-grid">
      ${propertyInput("motd", "Message of the day", props.motd || "")}
      ${propertyInput("gamemode", "Game mode", props.gamemode || "survival")}
      ${propertyInput("difficulty", "Difficulty", props.difficulty || "normal")}
      ${propertyInput("max-players", "Maximum players", props["max-players"] || "20", "number")}
      ${propertyInput("view-distance", "View distance", props["view-distance"] || "10", "number")}
      ${propertyInput("simulation-distance", "Simulation distance", props["simulation-distance"] || "10", "number")}
      ${propertyInput("spawn-protection", "Spawn protection", props["spawn-protection"] || "16", "number")}
      <label class="field checkbox-field"><span>Whitelist enabled</span><input name="white-list" type="checkbox" ${String(props["white-list"]).toLowerCase() === "true" ? "checked" : ""}></label>
      <div class="form-actions"><button class="button button-primary" type="submit" ${s.propertiesExist ? "" : "disabled"}>Save properties</button><span class="muted">Changes require a server restart.</span></div>
    </form></section>`;
}
function managedServer() { return Boolean(state.statuses.server?.managed && ["online", "starting"].includes(state.statuses.server?.status)); }
function propertyInput(name, label, value, type = "text") {
  return `<label class="field"><span>${esc(label)}</span><input name="${esc(name)}" type="${type}" value="${esc(value)}"></label>`;
}
function renderAi() {
  const items = state.telemetry.slice(-120).reverse();
  const body = state.statuses.body || {};
  const latest = items[0];
  const action = latest?.data?.action_name || latest?.data?.policy_action_name || latest?.data?.executed_action_name || "Waiting for telemetry";
  const observation = latest?.data?.observation_sequence ?? latest?.data?.observation_number ?? "--";
  root.innerHTML = `<div class="page-intro"><div><h2>AI activity monitor</h2><p>Follow events emitted by the MINEBRAIN body, including actions, observations, safety overrides, and interactions.</p></div>${statusPill(body.status || "stopped")}</div>
    <section class="metrics-grid ai-metrics">${metricCard("Body status", body.status || "stopped", body.detail || "", "◈")}${metricCard("Latest action", String(action), "From the most recent telemetry event", "↗")}${metricCard("Observation", String(observation), "Sequence or observation number", "⌗")}${metricCard("Events captured", String(state.telemetry.length), "In this dashboard session", "≋")}</section>
    <article class="panel"><div class="panel-heading"><div><h3>AI activity timeline</h3><p>Newest events first. Raw console output is still available under Server.</p></div><button class="text-button" data-action="clear-telemetry">Clear view</button></div><div class="telemetry-list">${items.length ? items.map(item => `<div class="telemetry-row"><div class="timeline-marker"></div><div class="telemetry-main"><div class="telemetry-meta"><strong>${esc(item.eventType)}</strong><time>${time(item.timestamp)}</time></div><pre>${esc(JSON.stringify(item.data, null, 2))}</pre></div></div>`).join("") : `<div class="empty-state large-empty"><div class="empty-icon">◈</div><strong>No AI telemetry received yet</strong><p>Install the dashboard telemetry hook in your MinecraftAI project, then restart the body agent.</p></div>`}</div></article>`;
}
function renderBackups() {
  root.innerHTML = `<div class="page-intro"><div><h2>World backups</h2><p>Create and organize compressed copies of your Minecraft world.</p></div><button class="button button-primary" data-action="create-backup">＋ Create backup</button></div>
    <div class="notice notice-warning"><strong>Before backing up:</strong> stop the Minecraft server first. A live copy can miss files while the world is being written.</div>
    <article class="panel"><div class="panel-heading"><div><h3>Backup archive list</h3><p>ZIP files in your configured backups folder.</p></div><button class="button button-quiet" data-action="open-backups">Open folder</button></div><div id="backup-list" class="backup-list">${state.backups.length ? state.backups.map(backup => `<div class="backup-row"><div class="backup-icon">▣</div><div class="backup-info"><strong>${esc(backup.name)}</strong><small>${new Date(backup.modifiedAt).toLocaleString()} · ${bytes(backup.sizeBytes)}</small></div><button class="button button-xs" data-action="show-backup" data-path="${esc(backup.path)}">Show file</button></div>`).join("") : `<div class="empty-state">No backups found yet. Stop the server and create your first backup.</div>`}</div></article>`;
}
function renderSystem() {
  const sys = state.snapshot?.system || {};
  const cpu = sys.cpuPercent == null ? 0 : sys.cpuPercent;
  const ram = sys.memoryUsedPercent || 0;
  root.innerHTML = `<div class="page-intro"><div><h2>System resources</h2><p>Live information about this computer. Metrics are sampled locally by the Dashboard process.</p></div><span class="subtle-tag">${esc(sys.platform || "Unknown OS")} ${esc(sys.release || "")}</span></div>
    <section class="metrics-grid">${metricCard("CPU utilization", sys.cpuPercent == null ? "Sampling…" : `${cpu}%`, `${sys.cpuCores || "?"} logical processors`, "⌁", cpu)}${metricCard("RAM utilization", `${ram}%`, `${bytes(sys.memoryUsedBytes)} used`, "▥", ram)}${metricCard("Available RAM", bytes(sys.memoryFreeBytes), `${bytes(sys.memoryTotalBytes)} total`, "◫")}${metricCard("Operating system uptime", duration(sys.uptimeSeconds), esc(sys.hostname || "This computer"), "◷")}</section>
    <article class="panel"><div class="panel-heading"><div><h3>Process monitoring</h3><p>Status of the Minecraft services managed or detected by Dashboard.</p></div></div><div class="table-list">${["server", "brain", "body"].map(name => { const p = state.statuses[name] || {}; return `<div class="table-row"><strong>${esc(name === "body" ? "MINEBRAIN body" : name === "brain" ? "Python brain" : "Minecraft server")}</strong><span>${statusPill(p.status || "stopped")}</span><span class="muted">${esc(p.pid ? `PID ${p.pid}` : p.detail || "Not running")}</span></div>`; }).join("")}</div></article>
    <article class="panel"><div class="panel-heading"><div><h3>About this computer</h3><p>Local environment details</p></div></div><div class="details-grid"><div><small>Hostname</small><strong>${esc(sys.hostname || "--")}</strong></div><div><small>Platform</small><strong>${esc(sys.platform || "--")}</strong></div><div><small>OS release</small><strong>${esc(sys.release || "--")}</strong></div><div><small>CPU cores</small><strong>${esc(sys.cpuCores || "--")}</strong></div></div></article>`;
}
function renderSettings() {
  const s = state.snapshot?.settings || {};
  root.innerHTML = `<div class="page-intro"><div><h2>Dashboard settings</h2><p>Set the actual MinecraftAI and Minecraft server folders. These paths are saved between launches.</p></div></div>
    <article class="panel"><form id="settings-form" class="settings-form">
      ${settingFolder("projectDir", "MinecraftAI project folder", s.projectDir)}
      ${settingFolder("serverDir", "Minecraft server folder", s.serverDir)}
      ${settingFolder("backupsDir", "World backups folder", s.backupsDir)}
      <div class="form-grid">${settingText("host", "Server host", s.host || "127.0.0.1")}${settingText("minecraftPort", "Minecraft port", s.minecraftPort || 25565, "number")}${settingText("brainPort", "Python brain port", s.brainPort || 8765, "number")}${settingText("javaCommand", "Java command", s.javaCommand || "java")}${settingText("nodeCommand", "Node command", s.nodeCommand || "node")}</div>
      <label class="toggle-row"><input type="checkbox" name="baseline" ${s.baseline ? "checked" : ""}><span><strong>Start Python brain in baseline mode</strong><small>Disables PPO updates for controlled testing.</small></span></label>
      <label class="toggle-row"><input type="checkbox" name="startServer" ${s.startServer ? "checked" : ""}><span><strong>Start Minecraft server with Start All</strong><small>Turn this off when you always start the server separately.</small></span></label>
      <div class="form-actions"><button class="button button-primary" type="submit">Save settings</button><button class="button button-quiet" type="button" data-action="check-paths">Check folders</button></div>
    </form></article>
    <article class="panel"><div class="panel-heading"><div><h3>Software updates</h3><p>${esc(state.update.message || "Check the configured GitHub Releases feed.")}</p></div>${statusPill(state.update.status === "available" ? "online" : state.update.status === "error" ? "error" : state.update.status === "current" ? "online" : "stopped")}</div><div class="form-actions"><button class="button button-quiet" data-action="check-updates">Check GitHub Releases</button><button class="button button-primary" data-action="download-update" ${state.update.status === "available" ? "" : "disabled"}>Download update</button><button class="button button-primary" data-action="install-update" ${state.update.status === "downloaded" ? "" : "disabled"}>Restart to install</button></div><div class="hint-line">The GitHub release owner/repository must be configured when the app is packaged. Portable ZIP builds need manual replacement; the NSIS installer target supports electron-updater.</div></article>`;
}
function settingFolder(name, label, value) {
  return `<div class="folder-field"><label class="field"><span>${esc(label)}</span><input name="${esc(name)}" value="${esc(value || "")}" required></label><button class="button button-quiet" type="button" data-action="browse-folder" data-folder="${name}">Browse</button></div>`;
}
function settingText(name, label, value, type = "text") {
  return `<label class="field"><span>${esc(label)}</span><input name="${esc(name)}" type="${type}" value="${esc(value)}"></label>`;
}
function render() {
  $("#page-title").textContent = TITLES[state.page] || "Overview";
  document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.page === state.page));
  if (state.page === "overview") renderOverview();
  else if (state.page === "server") renderServer();
  else if (state.page === "ai") renderAi();
  else if (state.page === "backups") renderBackups();
  else if (state.page === "system") renderSystem();
  else if (state.page === "settings") renderSettings();
  const statuses = Object.values(state.statuses);
  const online = statuses.filter(item => ["online", "external"].includes(item.status)).length;
  $("#overall-dot").className = `status-dot ${online ? "is-online" : ""}`;
  $("#overall-label").textContent = online ? `${online} service(s) detected` : "No services online";
  $("#overall-detail").textContent = online ? "Local services connected" : "Ready when you are";
  $("#footer-state").textContent = state.snapshot ? `Last refresh ${new Date().toLocaleTimeString()}` : "Waiting for first status check";
}

async function refresh() {
  try {
    const snapshot = await window.minebrain.getState();
    state.snapshot = snapshot;
    state.statuses = snapshot.processes || state.statuses;
    state.logs = snapshot.logs || state.logs;
    state.telemetry = snapshot.telemetry || state.telemetry;
    if (state.page === "backups" && !state.backups.length) state.backups = await window.minebrain.listBackups();
    render();
  } catch (error) { toast(error.message, "error"); }
}
async function callAction(action, name) {
  try {
    if (action === "start") await window.minebrain.startProcess(name);
    else if (action === "stop") await window.minebrain.stopProcess(name);
    else if (action === "restart") await window.minebrain.restartProcess(name);
    else if (action === "refresh") await refresh();
    await refresh();
    toast(`${name || "Dashboard"} action complete.`, "success");
  } catch (error) { toast(error.message, "error"); }
}

$("#navigation").addEventListener("click", event => {
  const button = event.target.closest("[data-page]");
  if (!button) return;
  state.page = button.dataset.page;
  render();
  if (state.page === "backups") window.minebrain.listBackups().then(items => { state.backups = items; render(); });
});
$("#app-root").addEventListener("click", async event => {
  const nav = event.target.closest("[data-page]");
  if (nav) { state.page = nav.dataset.page; render(); return; }
  const command = event.target.closest("[data-command]");
  if (command) { try { await window.minebrain.sendServerCommand(command.dataset.command); toast("Command sent.", "success"); } catch (error) { toast(error.message, "error"); } return; }
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  try {
    if (action === "start" || action === "stop" || action === "restart" || action === "refresh") {
      if (action === "restart" && button.dataset.process === "server" && !confirm("Restart the Minecraft server? Dashboard will send the normal stop command first so the world can save.")) return;
      return callAction(action, button.dataset.process);
    }
    if (action === "create-backup") {
      if (!confirm("Create a ZIP backup of the current world? The Minecraft server must be stopped.")) return;
      const result = await window.minebrain.createBackup(); state.backups = result.backups || []; toast(`Backup created: ${result.path}`, "success"); render();
    } else if (action === "open-backups") await window.minebrain.openBackupFolder();
    else if (action === "show-backup") await window.minebrain.openPath(button.dataset.path);
    else if (action === "browse-folder") {
      const value = await window.minebrain.browseFolder(button.dataset.folder);
      if (value) { toast(`Folder saved: ${value}`, "success"); await refresh(); }
    } else if (action === "check-paths") {
      const result = await window.minebrain.checkPaths();
      const projectOkay = result.projectDir.exists && result.projectDir.bodyAgent && result.projectDir.pythonEnvironment;
      const serverOkay = result.serverDir.exists && result.serverDir.serverJar;
      toast(`Project: ${projectOkay ? "ready" : "check folder"}. Server: ${serverOkay ? "ready" : "check folder"}.`, projectOkay && serverOkay ? "success" : "warning");
    } else if (action === "check-updates") {
      state.update = await window.minebrain.checkUpdates(); render(); toast(state.update.message, "info");
    } else if (action === "download-update") {
      await window.minebrain.downloadUpdate(); toast("Update download started.", "success");
    } else if (action === "install-update") await window.minebrain.installUpdate();
    else if (action === "clear-telemetry") { state.telemetry = []; render(); }
  } catch (error) { toast(error.message, "error"); }
});

$("#app-root").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.target;
  try {
    if (form.id === "command-form") {
      const input = form.querySelector("#server-command");
      await window.minebrain.sendServerCommand(input.value);
      input.value = "";
      toast("Command sent to server.", "success");
    } else if (form.id === "settings-form") {
      const data = new FormData(form);
      const updates = Object.fromEntries(data.entries());
      updates.baseline = form.elements.baseline.checked;
      updates.startServer = form.elements.startServer.checked;
      await window.minebrain.saveSettings(updates);
      toast("Settings saved.", "success");
      await refresh();
    } else if (form.id === "properties-form") {
      const data = new FormData(form);
      const changes = Object.fromEntries(data.entries());
      changes["white-list"] = form.elements["white-list"].checked ? "true" : "false";
      await window.minebrain.saveServerProperties(changes);
      toast("Server properties saved. Restart the server to apply them.", "success");
      await refresh();
    }
  } catch (error) { toast(error.message, "error"); }
});

$("#start-all").addEventListener("click", async () => {
  const result = await window.minebrain.startAll({ baseline: state.snapshot?.settings?.baseline ?? true });
  if (result.ok) toast("Start All finished. Existing services were detected where possible.", "success");
  else toast(result.error, "error");
  await refresh();
});
$("#stop-all").addEventListener("click", async () => {
  if (!confirm("Stop all processes managed by Dashboard? External processes will not be stopped.")) return;
  try { await window.minebrain.stopAll(); toast("Managed processes stopped.", "success"); } catch (error) { toast(error.message, "warning"); }
  await refresh();
});
$("#check-updates").addEventListener("click", async () => {
  try { state.update = await window.minebrain.checkUpdates(); toast(state.update.message, "info"); } catch (error) { toast(error.message, "error"); }
  if (state.page === "settings") render();
});
window.minebrain.onSnapshot(snapshot => {
  state.snapshot = snapshot;
  state.statuses = snapshot.processes || state.statuses;
  state.logs = snapshot.logs || state.logs;
  state.telemetry = snapshot.telemetry || state.telemetry;
  render();
});
window.minebrain.onStatus(value => { if (value.processes) state.statuses = value.processes; render(); });
window.minebrain.onLog(item => { state.logs.push(item); if (state.logs.length > 500) state.logs.shift(); render(); });
window.minebrain.onTelemetry(item => { state.telemetry.push(item); if (state.telemetry.length > 500) state.telemetry.shift(); render(); });
window.minebrain.onUpdate(value => { state.update = value; if (state.page === "settings") render(); });
setInterval(() => { $("#clock").textContent = new Date().toLocaleTimeString(); }, 1000);
setInterval(refresh, 3000);
refresh();
