"use strict";

const $ = selector => document.querySelector(selector);
const root = $("#app-root");
const state = {
  page: "overview",
  snapshot: null,
  statuses: {},
  logs: [],
  telemetry: [],
  activity: [],
  inventory: null,
  activityCategory: "all",
  activitySearch: "",
  activityLimit: 250,
  activityMeta: { sizeBytes: 0, cachedRecords: 0 },
  backups: [],
  update: { status: "not-configured", message: "Updates are not configured." }
};

const TITLES = { overview: "Overview", server: "Server management", ai: "Activity Center", mind: "Mind", inventory: "Live Inventory", backups: "World backups", system: "System resources", settings: "Settings" };
const activityEntryIds = new WeakMap();
const activityEntriesById = new Map();
let nextActivityEntryId = 0;

function activityEntryId(entry) {
  let id = activityEntryIds.get(entry);
  if (!id) {
    id = String(++nextActivityEntryId);
    activityEntryIds.set(entry, id);
  }
  activityEntriesById.set(id, entry);
  while (activityEntriesById.size > 4000) {
    activityEntriesById.delete(activityEntriesById.keys().next().value);
  }
  return id;
}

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
async function renderAppVersion() {
  const versionLabel = $("#app-version");
  if (!versionLabel) return;
  try {
    const version = await window.minebrain.getAppVersion();
    versionLabel.textContent = version ? `DASHBOARD ${version}` : "DASHBOARD";
  } catch {
    versionLabel.textContent = "DASHBOARD";
  }
}

let scheduledRenderTimer = null;
function scheduleRender() {
  if (scheduledRenderTimer !== null) return;
  scheduledRenderTimer = setTimeout(() => {
    scheduledRenderTimer = null;
    render();
  }, 180);
}
function appendBounded(target, items, limit) {
  if (!Array.isArray(items) || !items.length) return;
  target.push(...items);
  if (target.length > limit) target.splice(0, target.length - limit);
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
      ${metricCard("Players online", server.online ? `${server.playersOnline ?? 0} / ${server.playersMax ?? "?"}` : "Offline", server.online ? `${server.version || "Java server"}` : "Server not responding", "\u265F")}
      ${metricCard("CPU usage", system.cpuPercent == null ? "Sampling..." : `${system.cpuPercent}%`, `${system.cpuCores || "?"} logical cores`, "\u2301", system.cpuPercent)}
      ${metricCard("Memory in use", system.memoryUsedBytes ? bytes(system.memoryUsedBytes) : "--", system.memoryTotalBytes ? `${bytes(system.memoryTotalBytes)} total` : "System memory", "\u25A5", system.memoryUsedPercent)}
      ${metricCard("Server uptime", s.serverStartedAt ? duration((Date.now() - s.serverStartedAt) / 1000) : server.online ? "External" : "Offline", "Since Dashboard started the server", "\u25F7")}
    </section>
    <div class="section-heading"><div><h3>Services</h3><p>See which parts of the environment are running.</p></div><button class="button button-quiet" data-action="refresh">Refresh now</button></div>
    <section class="process-grid">${processCard("server", "Minecraft server", "Java Edition  |  Port " + esc(s.settings?.minecraftPort || 25565))}${processCard("brain", "Python brain", "Neural policy  |  Port " + esc(s.settings?.brainPort || 8765))}${processCard("body", "MINEBRAIN body", "Mineflayer player agent")}</section>
    <section class="two-column-grid">
      <article class="panel"><div class="panel-heading"><div><h3>Players</h3><p>${server.online ? `${server.playersOnline || 0} player(s) online` : "Waiting for server"}</p></div><span class="panel-icon">\u265F</span></div><div class="player-list">${playerNames}</div><div class="panel-foot">${esc(server.motd || "Server MOTD will appear here when online.")}</div></article>
      <article class="panel"><div class="panel-heading"><div><h3>Recent activity</h3><p>Latest server and process messages</p></div><button class="text-button" data-page="server">Open console \u2192</button></div><div class="activity-list">${logs.length ? logs.map(log => `<div class="activity-row"><span class="activity-time">${time(log.timestamp)}</span><span class="activity-source">${esc(log.source)}</span><span class="activity-message">${esc(log.message)}</span></div>`).join("") : `<div class="empty-state">No activity yet. Start a service to begin collecting logs.</div>`}</div></article>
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
      <article class="panel compact-panel"><div class="sub-label">SERVER VERSION</div><div class="large-stat">${esc(server.version || "Offline")}</div><div class="muted">${server.online ? `${server.playersOnline || 0} online  |  ${server.playersMax || 0} max` : "No response from server"}</div></article>
      <article class="panel compact-panel"><div class="sub-label">ADDRESS</div><div class="large-stat">${esc(s.settings?.host || "127.0.0.1")}:${esc(s.settings?.minecraftPort || 25565)}</div><div class="muted">Local development server</div></article>
      <article class="panel compact-panel"><div class="sub-label">MOTD</div><div class="large-stat small-stat">${esc(server.motd || props.motd || "Not set")}</div><div class="muted">Message of the day</div></article>
    </section>
    <section class="panel console-panel"><div class="panel-heading"><div><h3>Live server console</h3><p>Output from the server process started by Dashboard.</p></div><span class="live-label"><i></i> LIVE LOG</span></div><div class="console-output" id="console-output">${lines.length ? lines.map(log => `<div class="console-line"><span>${time(log.timestamp)}</span><b class="source-${esc(log.source)}">${esc(log.source)}</b><code>${esc(log.message)}</code></div>`).join("") : `<div class="empty-state">No console output yet. Start the server from Dashboard to capture its output.</div>`}</div><form id="command-form" class="command-form"><span class="command-prefix">></span><input id="server-command" autocomplete="off" placeholder="Enter a server command, e.g. list" ${managedServer() ? "" : "disabled"}><button class="button button-primary" type="submit" ${managedServer() ? "" : "disabled"}>Send command</button></form><div class="hint-line">${managedServer() ? "Commands are sent to the managed server process." : "Console input is available when Dashboard starts the server. External server RCON support is not configured."}</div></section>
    <section class="two-column-grid"><article class="panel"><div class="panel-heading"><div><h3>Online players</h3><p>Names returned by the server list ping response.</p></div><span class="count-badge">${server.playersOnline || 0}</span></div>${players.length ? `<div class="table-list">${players.map(name => `<div class="table-row"><span>\u265F</span><strong>${esc(name)}</strong><span class="muted">Online</span></div>`).join("")}</div>` : `<div class="empty-state">No player sample names are currently available.</div>`}</article>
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
function activityCategory(entry) {
  const item = entry?.data || {};
  if (entry?.kind === "log") {
    const message = String(item.message || "").toLowerCase();
    if (item.level === "error" || /error|failed|exception|rejected|kicked/.test(message)) return "errors";
    if (/ppo update|training|checkpoint/.test(message)) return "training";
    if (item.source === "brain" || item.source === "body") return "actions";
    return "system";
  }
  const type = String(item.eventType || "").toLowerCase();
  const recordType = String(item.recordType || "").toLowerCase();
  if (type === "inventory_snapshot") return "inventory";
  if (recordType === "decision" || /action_applied|action_rejected|action_started|action_finished/.test(type)) return "actions";
  if (/death|hostile|entity_entered_range|entity_left_range|health_decreased|health_increased|safety_override/.test(type)) return "combat";
  if (/navigation|path_|goal_|stuck|policy_movement_/.test(type)) return "navigation";
  if (/interaction|window|craft|block_/.test(type)) return "interaction";
  if (/ppo|training|checkpoint/.test(type)) return "training";
  if (/error|failed|rejected|kicked|disconnect/.test(type)) return "errors";
  if (recordType === "snapshot" || type === "observation") return "observations";
  return "system";
}

function activitySummary(entry) {
  const item = entry?.data || {};
  if (entry?.kind === "log") {
    const source = String(item.source || "dashboard").toUpperCase();
    return `${source}: ${String(item.message || "Log message")}`;
  }
  const type = String(item.eventType || "event");
  const data = item.data || {};
  if (item.recordType === "snapshot") {
    const player = data.player || {};
    const pos = player.position || {};
    const position = [pos.x, pos.y, pos.z].every(Number.isFinite)
      ? `  |  position ${pos.x}, ${pos.y}, ${pos.z}` : "";
    const nearby = Array.isArray(data.nearby_entities) ? data.nearby_entities.length : 0;
    return `Observation ${data.observation_number ?? ""}  |  health ${player.health ?? "?"}/20  |  hunger ${player.hunger ?? "?"}/20  |  ${nearby} nearby entities${position}`;
  }
  if (item.recordType === "decision") {
    const action = data.action || {};
    const params = action.parameters && Object.keys(action.parameters).length
      ? `  |  ${Object.entries(action.parameters).map(([key, value]) => `${key}=${value}`).join(", ")}` : "";
    return `Policy chose ${action.name || "unknown action"}${params}`;
  }
  if (type === "inventory_snapshot") {
    const occupied = Array.isArray(data.slots) ? data.slots.filter(slot => slot.item).length : 0;
    const total = Object.values(data.totals || {}).reduce((sum, count) => sum + Number(count || 0), 0);
    return `Inventory changed  |  ${occupied} occupied slots  |  ${total} total items`;
  }
  if (type === "control_override" || type === "safety_override") {
    return `${data.controller || "External controller"} took control${data.policy_action ? ` from ${data.policy_action}` : ""}${data.reason ? `  |  ${data.reason}` : ""}`;
  }
  if (type === "entity_entered_range") return `${data.entity_name || data.name || "Entity"} entered detection range${Number.isFinite(Number(data.distance)) ? `  |  ${Number(data.distance).toFixed(1)} blocks away` : ""}`;
  if (type === "entity_left_range") return `${data.entity_name || data.name || "Entity"} left detection range`;
  if (type === "policy_movement_stalled") return `Movement stalled: ${data.action_name || data.movement_group || "movement"} made no horizontal progress across ${data.consecutive_no_progress_samples || "several"} checks`;
  if (type === "policy_movement_recovered") return `Movement resumed: ${data.action_name || data.movement_group || "movement"} moved ${Number(data.distance_moved || 0).toFixed(2)} blocks horizontally`;
  if (type === "action_applied") return `Executed ${data.executed_action || data.action_name || "an action"}`;
  if (type === "death") return `MINEBRAIN died${data.message ? `  |  ${data.message}` : ""}`;
  if (type === "health_decreased") return `Health decreased${data.health != null ? `  |  now ${data.health}` : ""}`;
  if (type === "health_increased") return `Health recovered${data.health != null ? `  |  now ${data.health}` : ""}`;
  if (type === "spawned") return "MINEBRAIN spawned into the world";
  if (type === "run_started") return "A new MINEBRAIN run started";
  if (type === "run_ended") return "MINEBRAIN run ended";
  if (type === "interaction_completed") return `Interaction completed${data.action_name ? `  |  ${data.action_name}` : ""}`;
  if (type === "interaction_action_rejected" || type === "interaction_failed") return `Interaction did not complete${data.reason ? `  |  ${data.reason}` : ""}`;
  const readable = type.replace(/_/g, " ");
  const details = [data.reason, data.message, data.action_name, data.entity_name].filter(Boolean).join("  |  ");
  return details ? `${readable}  |  ${details}` : readable;
}

function activityMatches(entry) {
  const category = activityCategory(entry);
  if (state.activityCategory !== "all" && category !== state.activityCategory) return false;
  const search = state.activitySearch.trim().toLowerCase();
  if (!search) return true;
  const haystack = `${activitySummary(entry)} ${JSON.stringify(entry.data || {})}`.toLowerCase();
  return haystack.includes(search);
}

function renderActivityFeed() {
  const filtered = state.activity.filter(activityMatches);
  const limit = Number(state.activityLimit) || 250;
  const items = filtered.slice(-limit).reverse();
  const feed = root.querySelector(".activity-feed");
  if (feed) {
    feed.innerHTML = items.length
      ? items.map(renderActivityEntry).join("")
      : `<div class="empty-state large-empty"><div class="empty-icon">LOG</div><strong>No matching activity</strong><p>Start the brain and body from Dashboard, or change the filters.</p></div>`;
  }
  const metrics = root.querySelectorAll(".ai-metrics .metric-value");
  if (metrics[1]) metrics[1].textContent = String(filtered.length);
  if (metrics[2]) metrics[2].textContent = items.length ? activityCategory(items[0]) : "Waiting";

  const hint = root.querySelector(".activity-center-panel .hint-line");
  if (hint) {
    hint.textContent = `Showing ${items.length} of ${filtered.length} matching cached records. The full archive is retained separately on disk.`;
  }
  const copyButtons = root.querySelectorAll('[data-action="copy-activity"], [data-action="copy-activity-raw"]');
  copyButtons.forEach(button => {
    button.disabled = items.length === 0;
  });
}

function renderActivityEntry(entry) {
  const category = activityCategory(entry);
  const id = activityEntryId(entry);
  return `<article class="activity-entry"><div class="activity-entry-heading"><span class="activity-category activity-category-${esc(category)}">${esc(category)}</span><time>${new Date(entry.timestamp).toLocaleString()}</time></div><div class="activity-entry-summary">${esc(activitySummary(entry))}</div><details data-activity-id="${id}"><summary>View recorded details</summary><pre></pre></details></article>`;
}

function appendActivityBatchToFeed(entries) {
  const feed = root.querySelector(".activity-feed");
  if (!feed) {
    scheduleRender();
    return;
  }

  const matching = entries.filter(activityMatches);
  for (const entry of matching.slice().reverse()) {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = renderActivityEntry(entry);
    if (wrapper.firstElementChild) feed.prepend(wrapper.firstElementChild);
  }

  const limit = Number(state.activityLimit) || 250;
  while (feed.children.length > limit) feed.lastElementChild.remove();

  const filtered = state.activity.filter(activityMatches);
  const visibleCount = Math.min(limit, filtered.length);
  const metrics = root.querySelectorAll(".ai-metrics .metric-value");
  if (metrics[0]) metrics[0].textContent = String(state.activity.length);
  if (metrics[1]) metrics[1].textContent = String(filtered.length);
  if (metrics[2]) metrics[2].textContent = filtered.length ? activityCategory(filtered[filtered.length - 1]) : "Waiting";

  const hint = root.querySelector(".activity-center-panel .hint-line");
  if (hint) hint.textContent = `Showing ${visibleCount} of ${filtered.length} matching cached records. The full archive is retained separately on disk.`;
  root.querySelectorAll('[data-action="copy-activity"], [data-action="copy-activity-raw"]').forEach(button => {
    button.disabled = visibleCount === 0;
  });
}

function renderAi() {
  const filtered = state.activity.filter(activityMatches);
  const limit = Number(state.activityLimit) || 250;
  const items = filtered.slice(-limit).reverse();
  const categories = ["all", "actions", "combat", "inventory", "navigation", "interaction", "training", "errors", "observations", "system"];
  const options = categories.map(category => `<option value="${category}" ${state.activityCategory === category ? "selected" : ""}>${category === "all" ? "All activity" : category[0].toUpperCase() + category.slice(1)}</option>`).join("");
  const archiveBytes = bytes(state.activityMeta.sizeBytes || 0);
  const captured = state.activity.length;
  root.innerHTML = `<div class="page-intro"><div><h2>Activity Center</h2><p>A readable timeline of MINEBRAIN decisions, observations, inventory changes, navigation, training, and process logs.</p></div><span class="subtle-tag">LIVE  |  FULL ARCHIVE</span></div>
    <section class="metrics-grid ai-metrics">${metricCard("Records loaded", String(captured), "Recent records available in this view", "LOG")}${metricCard("Filtered results", String(filtered.length), "Matching the current filters", "\u2315")}${metricCard("Latest category", items.length ? activityCategory(items[0]) : "Waiting", "Most recent visible record", "\u25C8")}${metricCard("Archive size", archiveBytes, "Full history stored locally", "\u25A4")}</section>
    <article class="panel activity-center-panel"><div class="panel-heading"><div><h3>Recorded activity</h3><p>Details are collapsed by default so large sessions stay readable. Nothing is deleted when you change filters.</p></div><div class="activity-actions"><button class="button button-quiet" data-action="copy-activity" ${items.length ? "" : "disabled"}>Copy readable</button><button class="button button-quiet" data-action="copy-activity-raw" ${items.length ? "" : "disabled"}>Copy raw rows</button><button class="button button-primary" data-action="export-activity">Export full archive</button></div></div>
      <div class="activity-toolbar"><label class="field"><span>Category</span><select id="activity-category">${options}</select></label><label class="field"><span>Search activity</span><input id="activity-search" value="${esc(state.activitySearch)}" placeholder="Search events, actions, entities..."></label><label class="field"><span>Show latest</span><select id="activity-limit">${[50, 100, 250, 500, 1000].map(value => `<option value="${value}" ${limit === value ? "selected" : ""}>${value} records</option>`).join("")}</select></label></div>
      <div class="activity-archive-note">Every received body telemetry record and Dashboard process log is appended to a local NDJSON archive. Export Full Archive includes the complete raw records, not just the visible rows.</div>
      <div class="activity-feed">${items.length ? items.map(renderActivityEntry).join("") : `<div class="empty-state large-empty"><div class="empty-icon">LOG</div><strong>No matching activity</strong><p>Start the brain and body from Dashboard, or change the filters.</p></div>`}</div>
      <div class="hint-line">Showing ${items.length} of ${filtered.length} matching cached records. The full archive is retained separately on disk.</div>
    </article>`;
}


function renderMind() {
  const mind = window.MinebrainMind
    ? window.MinebrainMind.derive(state.activity)
    : { available: false, emotions: [], history: [], movement: { status: "waiting", lastActionName: null, stallCount: 0, recoveryCount: 0, lastNoProgressSamples: 0 }, coverage: 0, coverageLabel: "Unavailable", eventCount: 0, observationCount: 0 };
  const dominant = mind.dominant;
  const emotionCards = (mind.emotions || []).map(item => {
    const value = item.value === null || item.value === undefined ? null : Number(item.value);
    const valueText = value === null ? "--" : value + "%";
    const width = value === null ? 0 : Math.max(0, Math.min(100, value));
    return "<article class=\"mind-emotion-card mind-" + esc(item.id) + "\">"
      + "<div class=\"mind-emotion-top\"><span>" + esc(item.label) + "</span><strong>" + valueText + "</strong></div>"
      + "<div class=\"mind-track\"><span style=\"width:" + width + "%\"></span></div>"
      + "<p>" + esc(item.reason) + "</p></article>";
  }).join("");
  const history = (mind.history || []).map(item => {
    return "<div class=\"mind-history-row\"><span class=\"mind-history-dot\"></span><div class=\"mind-history-content\">"
      + "<div class=\"mind-history-head\"><strong>" + esc(item.title) + "</strong><time>" + esc(time(item.timestamp)) + "</time></div>"
      + "<p>" + esc(item.detail) + "</p><span class=\"mind-history-emotion\">" + esc(item.emotion) + "</span>"
      + "</div></div>";
  }).join("");
  const healthText = mind.health === null || mind.health === undefined ? "--" : mind.health + " / 20";
  const hungerText = mind.hunger === null || mind.hunger === undefined ? "--" : mind.hunger + " / 20";
  const threatText = mind.nearestHostile
    ? esc(mind.nearestHostile.name) + (mind.nearestHostile.distance === null ? "" : " · " + mind.nearestHostile.distance.toFixed(1) + " blocks")
    : "None currently reported";
  const movement = mind.movement || {};
  const movementStatus = ["stalled", "rechecking", "recovered", "monitoring", "waiting"].includes(movement.status)
    ? movement.status
    : "waiting";
  const movementLabels = {
    stalled: "STALLED",
    rechecking: "RECHECKING",
    recovered: "PROGRESS RESUMED",
    monitoring: "MONITORING",
    waiting: "WAITING FOR DATA"
  };
  const movementSummaries = {
    stalled: "Repeated actions in the same direction have not produced enough horizontal movement. MINEBRAIN has not yet recorded a successful recovery.",
    rechecking: "MINEBRAIN selected a different movement direction after the stall. Waiting for fresh position samples to confirm whether it is making progress.",
    recovered: "Horizontal movement resumed after a previously detected stall.",
    monitoring: "Movement actions are appearing in telemetry. No stall has been confirmed in the current movement sequence.",
    waiting: "No neural-policy movement feedback has been recorded yet."
  };
  const movementActionText = movement.lastActionName ? movement.lastActionName.replace(/_/g, " ") : "--";
  const movementNoProgressText = movement.lastNoProgressSamples ? String(movement.lastNoProgressSamples) + " checks" : "--";
  const movementPanel = "<section class=\"panel mind-movement-panel\">"
    + "<div class=\"panel-heading\"><div><h3>Movement feedback</h3><p>Horizontal progress from neural-policy movement actions</p></div>"
    + "<span class=\"mind-movement-status mind-movement-" + movementStatus + "\">" + movementLabels[movementStatus] + "</span></div>"
    + "<p class=\"mind-movement-summary\">" + esc(movementSummaries[movementStatus]) + "</p>"
    + "<div class=\"mind-movement-metrics\">"
    + "<div><small>Last movement action</small><strong>" + esc(movementActionText) + "</strong></div>"
    + "<div><small>Stall detections · 5 min</small><strong>" + Number(movement.stallCount || 0) + "</strong></div>"
    + "<div><small>Recoveries · 5 min</small><strong>" + Number(movement.recoveryCount || 0) + "</strong></div>"
    + "<div><small>No-progress checks</small><strong>" + esc(movementNoProgressText) + "</strong></div>"
    + "</div><div class=\"hint-line\">This is movement telemetry, not an automatic steering system. The neural policy still chooses MINEBRAIN's next action.</div></section>";
  root.innerHTML = "<div class=\"page-intro\"><div><h2>MINEBRAIN Mind</h2><p>Emotion-like signals estimated from MINEBRAIN activity, observations, and verified outcomes. This is a telemetry-based model, not a claim that the agent subjectively feels emotions.</p></div><span class=\"subtle-tag\">LIVE SIGNAL MODEL · " + (mind.available ? "ACTIVE" : "WAITING") + "</span></div>"
    + "<section class=\"mind-top-grid\"><article class=\"panel mind-current-panel\"><div class=\"sub-label\">LEADING INTERNAL SIGNAL</div>"
    + (dominant ? "<div class=\"mind-dominant-name\">" + esc(dominant.label) + "</div><div class=\"mind-dominant-value\">" + dominant.value + "<span>%</span></div><p>" + esc(dominant.reason) + "</p>" : "<div class=\"mind-dominant-name\">Waiting for telemetry</div><p>Start MINEBRAIN and wait for its first observations or recorded events. The dashboard will not invent emotion values when no data is available.</p>")
    + "<div class=\"mind-coverage\"><span>Telemetry coverage</span><strong>" + esc(mind.coverageLabel || "Waiting") + " · " + Number(mind.coverage || 0) + "%</strong></div><div class=\"mind-track\"><span style=\"width:" + Number(mind.coverage || 0) + "%\"></span></div></article>"
    + "<article class=\"panel mind-vitals-panel\"><div class=\"panel-heading\"><div><h3>Context signals</h3><p>Latest values reported by the body agent</p></div></div>"
    + "<div class=\"mind-vital-grid\"><div><small>Health</small><strong>" + esc(healthText) + "</strong></div><div><small>Hunger</small><strong>" + esc(hungerText) + "</strong></div><div><small>Nearby hostiles</small><strong>" + esc(mind.nearbyHostiles ?? "--") + "</strong></div><div><small>Nearest threat</small><strong>" + threatText + "</strong></div></div>"
    + "<div class=\"mind-data-counts\"><span>" + Number(mind.observationCount || 0) + " observations</span><span>" + Number(mind.eventCount || 0) + " events · last " + Number(mind.windowMinutes || 5) + " min</span></div></article></section>"
    + movementPanel
    + "<div class=\"section-heading\"><div><h3>Current emotion-like signals</h3><p>Values are heuristic estimates based on recent telemetry. Each card shows the evidence behind its estimate.</p></div></div>"
    + "<section class=\"mind-emotion-grid\">" + (emotionCards || "<article class=\"panel empty-state\">No emotion signals available yet.</article>") + "</section>"
    + "<article class=\"panel mind-history-panel\"><div class=\"panel-heading\"><div><h3>Emotion history</h3><p>Recent events that can shift MINEBRAIN internal-state estimates.</p></div><span class=\"count-badge\">" + (mind.history || []).length + " signals</span></div>"
    + (history ? "<div class=\"mind-history-list\">" + history + "</div>" : "<div class=\"empty-state\">No emotion-shaping events recorded yet. The timeline will populate when MINEBRAIN encounters something, changes health, completes an action, or runs into a failure.</div>")
    + "<div class=\"hint-line\">The model uses recent five-minute telemetry. Curiosity can rise with novel entities, varied actions, movement between observed areas, or verified exploration-marker placement. Caution responds to nearby hostiles and negative health events. Success and failure indicators use recorded outcomes rather than assuming every action worked.</div></article>";
}

function inventoryIcon(name = "") {
  const value = String(name).toLowerCase();
  if (/sword|trident|mace/.test(value)) return "\u2694\uFE0F";
  if (/pickaxe|axe|shovel|hoe/.test(value)) return "\u26CF\uFE0F";
  if (/helmet|chestplate|leggings|boots|shield/.test(value)) return "\u{1F6E1}\uFE0F";
  if (/apple|carrot|potato|bread|beef|pork|chicken|mutton|fish|stew|berry|melon|cookie/.test(value)) return "\u{1F34E}";
  if (/log|wood|planks|stick/.test(value)) return "\u{1FAB5}";
  if (/stone|cobblestone|deepslate|ore|coal|iron|gold|diamond|emerald/.test(value)) return "\u{1F48E}";
  if (/potion|bottle|bucket/.test(value)) return "\u{1F9EA}";
  if (/torch|lantern|glowstone/.test(value)) return "\u{1F526}";
  return "\u{1F4E6}";
}

function renderInventorySlot(slotNumber, label = "") {
  const slots = state.inventory?.slots || [];
  const slot = slots.find(item => item.slot === slotNumber) || { slot: slotNumber, item: null };
  const item = slot.item;
  const selected = state.inventory?.selected_hotbar_slot === slotNumber - 36;
  const name = item ? (item.display_name || item.name || "Unknown item") : "Empty";
  const tooltip = item ? `${name}  |  Mineflayer slot ${slotNumber}  |  count ${item.count}` : `Mineflayer slot ${slotNumber}  |  empty`;
  return `<div class="inventory-slot ${item ? "is-filled" : "is-empty"} ${selected ? "is-selected" : ""}" title="${esc(tooltip)}"><div class="inventory-slot-top"><span>Slot ${slotNumber}</span>${selected ? `<b>SELECTED</b>` : ""}</div><div class="inventory-slot-content"><span class="inventory-slot-icon">${item ? inventoryIcon(item.name) : "\u00B7"}</span><span class="inventory-slot-count">${item ? `x${esc(item.count)}` : ""}</span></div><div class="inventory-slot-name">${esc(name)}</div>${label ? `<div class="inventory-slot-label">${esc(label)}</div>` : ""}</div>`;
}

function renderInventory() {
  const inventory = state.inventory;
  if (!inventory || !Array.isArray(inventory.slots)) {
    root.innerHTML = `<div class="page-intro"><div><h2>Live Inventory</h2><p>See MINEBRAIN's current items, exact Mineflayer slot numbers, equipment, and hotbar selection.</p></div><span class="subtle-tag">WAITING FOR BODY DATA</span></div><article class="panel"><div class="empty-state large-empty"><div class="empty-icon">\u25A6</div><strong>No inventory snapshot received yet</strong><p>Start the body agent with Dashboard telemetry enabled. MINEBRAIN sends a snapshot when its inventory changes, including an initial snapshot when it spawns.</p></div></article>`;
    return;
  }
  const slots = inventory.slots;
  const occupied = slots.filter(slot => slot.item).length;
  const totals = inventory.totals || {};
  const itemUnits = Object.values(totals).reduce((sum, count) => sum + Number(count || 0), 0);
  const itemTypes = Object.keys(totals).length;
  const hotbarSelection = Number.isInteger(inventory.selected_hotbar_slot) ? `Slot ${36 + inventory.selected_hotbar_slot}` : "Not reported";
  const inventoryTimestamp = inventory.captured_at ? new Date(inventory.captured_at).toLocaleString() : "Time unavailable";
  root.innerHTML = `<div class="page-intro"><div><h2>Live Inventory</h2><p>Actual MINEBRAIN inventory snapshot, updated whenever an item, stack, equipment slot, or hotbar selection changes.</p></div><span class="subtle-tag">LAST UPDATE  |  ${esc(inventoryTimestamp)}</span></div>
    <section class="metrics-grid inventory-metrics">${metricCard("Occupied slots", `${occupied} / ${slots.length}`, "All tracked Mineflayer slots", "\u25A6")}${metricCard("Total items", String(itemUnits), "Sum of stack counts", "\u25A4")}${metricCard("Item types", String(itemTypes), "Distinct item names", "\u25C7")}${metricCard("Selected hotbar", hotbarSelection, "Current quick-bar selection", "\u2197")}</section>
    <div class="inventory-layout"><div class="inventory-left">
      <article class="panel"><div class="panel-heading"><div><h3>Main inventory</h3><p>27 storage slots  |  Mineflayer slots 9-35</p></div><span class="count-badge">27 slots</span></div><div class="inventory-slot-grid">${Array.from({ length: 27 }, (_, index) => renderInventorySlot(9 + index)).join("")}</div></article>
      <article class="panel"><div class="panel-heading"><div><h3>Hotbar</h3><p>Quick-access slots  |  Mineflayer slots 36-44</p></div><span class="count-badge">${esc(hotbarSelection)}</span></div><div class="inventory-slot-grid">${Array.from({ length: 9 }, (_, index) => renderInventorySlot(36 + index, `Hotbar ${index + 1}`)).join("")}</div></article>
      <article class="panel"><div class="panel-heading"><div><h3>Crafting</h3><p>Player crafting output and 2x2 grid  |  slots 0-4</p></div></div><div class="crafting-layout"><div>${renderInventorySlot(0, "Output")}</div><div class="crafting-grid">${[1, 2, 3, 4].map(slot => renderInventorySlot(slot)).join("")}</div></div></article>
    </div><div class="inventory-right">
      <article class="panel"><div class="panel-heading"><div><h3>Equipment</h3><p>Armor and offhand slots</p></div></div><div class="equipment-grid">${[[5, "Helmet"], [6, "Chestplate"], [7, "Leggings"], [8, "Boots"], [45, "Offhand"]].map(([slot, label]) => renderInventorySlot(slot, label)).join("")}</div></article>
      <article class="panel"><div class="panel-heading"><div><h3>Item totals</h3><p>Stacks combined by item type</p></div></div><div class="inventory-totals">${Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([name, count]) => `<div class="inventory-total-row"><span>${inventoryIcon(name)} ${esc(name.replace(/_/g, " "))}</span><strong>${esc(count)}</strong></div>`).join("") || `<div class="muted">No items currently held.</div>`}</div></article>
    </div></div><div class="hint-line">Slot numbers match the body agent's raw Mineflayer inventory array. Empty slots are shown so item positions remain unambiguous.</div>`;
}

function restoreInventoryFromActivity() {
  const latest = [...state.activity].reverse().find(entry =>
    entry.kind === "telemetry" &&
    entry.data?.eventType === "inventory_snapshot"
  );
  const payload = latest?.data?.data;
  // New telemetry records store inventory directly; older activity archives
  // retain the original body envelope with inventory nested in payload.data.
  const inventory = Array.isArray(payload?.slots)
    ? payload
    : Array.isArray(payload?.data?.slots)
      ? payload.data
      : null;
  if (inventory) state.inventory = inventory;
}

function renderBackups() {
  root.innerHTML = `<div class="page-intro"><div><h2>World backups</h2><p>Create and organize compressed copies of your Minecraft world.</p></div><button class="button button-primary" data-action="create-backup">+ Create backup</button></div>
    <div class="notice notice-warning"><strong>Before backing up:</strong> stop the Minecraft server first. A live copy can miss files while the world is being written.</div>
    <article class="panel"><div class="panel-heading"><div><h3>Backup archive list</h3><p>ZIP files in your configured backups folder.</p></div><button class="button button-quiet" data-action="open-backups">Open folder</button></div><div id="backup-list" class="backup-list">${state.backups.length ? state.backups.map(backup => `<div class="backup-row"><div class="backup-icon">ZIP</div><div class="backup-info"><strong>${esc(backup.name)}</strong><small>${new Date(backup.modifiedAt).toLocaleString()}  |  ${bytes(backup.sizeBytes)}</small></div><button class="button button-xs" data-action="show-backup" data-path="${esc(backup.path)}">Show file</button></div>`).join("") : `<div class="empty-state">No backups found yet. Stop the server and create your first backup.</div>`}</div></article>`;
}
function renderSystem() {
  const sys = state.snapshot?.system || {};
  const cpu = sys.cpuPercent == null ? 0 : sys.cpuPercent;
  const ram = sys.memoryUsedPercent || 0;
  root.innerHTML = `<div class="page-intro"><div><h2>System resources</h2><p>Live information about this computer. Metrics are sampled locally by the Dashboard process.</p></div><span class="subtle-tag">${esc(sys.platform || "Unknown OS")} ${esc(sys.release || "")}</span></div>
    <section class="metrics-grid">${metricCard("CPU utilization", sys.cpuPercent == null ? "Sampling..." : `${cpu}%`, `${sys.cpuCores || "?"} logical processors`, "\u2301", cpu)}${metricCard("RAM utilization", `${ram}%`, `${bytes(sys.memoryUsedBytes)} used`, "\u25A5", ram)}${metricCard("Available RAM", bytes(sys.memoryFreeBytes), `${bytes(sys.memoryTotalBytes)} total`, "\u25EB")}${metricCard("Operating system uptime", duration(sys.uptimeSeconds), esc(sys.hostname || "This computer"), "\u25F7")}</section>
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
  const activeElement = document.activeElement;
  const activeIsInsideRoot = root.contains(activeElement);
  const activeId = activeIsInsideRoot ? activeElement.id : "";
  const activeValue = activeIsInsideRoot && "value" in activeElement ? activeElement.value : undefined;
  const selectionStart = activeIsInsideRoot && typeof activeElement.selectionStart === "number" ? activeElement.selectionStart : null;
  const selectionEnd = activeIsInsideRoot && typeof activeElement.selectionEnd === "number" ? activeElement.selectionEnd : null;
  const activeForm = activeIsInsideRoot ? activeElement.closest("form") : null;
  const activeFormId = activeForm?.id || "";
  const activeFormIndex = activeForm ? Array.from(activeForm.elements).indexOf(activeElement) : -1;
  const activeFormValues = activeForm ? Array.from(activeForm.elements).map((element, index) => ({
    index,
    type: element.type,
    value: element.value,
    checked: element.checked
  })) : null;

  $("#page-title").textContent = TITLES[state.page] || "Overview";
  document.querySelectorAll(".nav-item").forEach(button => {
    const active = button.dataset.page === state.page;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (state.page === "overview") renderOverview();
  else if (state.page === "server") renderServer();
  else if (state.page === "ai") renderAi();
  else if (state.page === "mind") renderMind();
  else if (state.page === "inventory") renderInventory();
  else if (state.page === "backups") renderBackups();
  else if (state.page === "system") renderSystem();
  else if (state.page === "settings") renderSettings();
  const statuses = Object.values(state.statuses);
  const online = statuses.filter(item => ["online", "external"].includes(item.status)).length;
  $("#overall-dot").className = `status-dot ${online ? "is-online" : ""}`;
  $("#overall-label").textContent = online ? `${online} service(s) detected` : "No services online";
  $("#overall-detail").textContent = online ? "Local services connected" : "Ready when you are";
  $("#footer-state").textContent = state.snapshot ? `Last refresh ${new Date().toLocaleTimeString()}` : "Waiting for first status check";

  if (activeFormId) {
    const nextForm = document.getElementById(activeFormId);
    if (nextForm && activeFormValues) {
      for (const saved of activeFormValues) {
        const target = nextForm.elements[saved.index];
        if (!target) continue;
        if (saved.type === "checkbox" || saved.type === "radio") target.checked = saved.checked;
        else if ("value" in target) target.value = saved.value;
      }
      const nextActive = nextForm.elements[activeFormIndex];
      if (nextActive) {
        nextActive.focus({ preventScroll: true });
        if (selectionStart !== null && selectionEnd !== null && typeof nextActive.setSelectionRange === "function") {
          try { nextActive.setSelectionRange(selectionStart, selectionEnd); } catch {}
        }
      }
    }
  } else if (activeId) {
    const nextActive = document.getElementById(activeId);
    if (nextActive) {
      if (activeValue !== undefined && "value" in nextActive) nextActive.value = activeValue;
      nextActive.focus({ preventScroll: true });
      if (selectionStart !== null && selectionEnd !== null && typeof nextActive.setSelectionRange === "function") {
        try { nextActive.setSelectionRange(selectionStart, selectionEnd); } catch {}
      }
    }
  }
}

async function refresh() {
  try {
    const snapshot = await window.minebrain.getState();
    state.snapshot = snapshot;
    state.statuses = snapshot.processes || state.statuses;
    state.logs = snapshot.logs || state.logs;
    state.telemetry = snapshot.telemetry || state.telemetry;
    state.activity = snapshot.activity || state.activity;
    state.activityMeta = snapshot.activityMeta || state.activityMeta;
    restoreInventoryFromActivity();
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
  const detailSummary = event.target.closest(".activity-entry details summary");
  if (detailSummary) {
    const details = detailSummary.parentElement;
    setTimeout(() => {
      if (!details.open || details.dataset.loaded === "true") return;
      const entry = activityEntriesById.get(details.dataset.activityId);
      if (!entry) return;
      const raw = entry.kind === "telemetry" ? (entry.data.raw || entry.data.data || entry.data) : entry.data;
      const pre = details.querySelector("pre");
      if (pre) pre.textContent = JSON.stringify(raw, null, 2);
      details.dataset.loaded = "true";
    }, 0);
    return;
  }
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
    else if (action === "copy-activity") {
      const filtered = state.activity.filter(activityMatches);
      const limit = Number(state.activityLimit) || 250;
      const text = filtered.slice(-limit).reverse().map(entry => {
        const stamp = new Date(entry.timestamp).toLocaleString();
        const category = activityCategory(entry).toUpperCase();
        return `${stamp} [${category}] ${activitySummary(entry)}`;
      }).join("\n");
      if (!text) { toast("There are no visible activity records to copy.", "warning"); return; }
      await window.minebrain.copyText(text);
      toast(`Copied ${Math.min(filtered.length, limit)} readable activity records.`, "success");
    } else if (action === "copy-activity-raw") {
      const filtered = state.activity.filter(activityMatches);
      const limit = Number(state.activityLimit) || 250;
      const text = filtered.slice(-limit).reverse().map(entry => JSON.stringify(entry)).join("\n");
      if (!text) { toast("There are no visible activity records to copy.", "warning"); return; }
      await window.minebrain.copyText(text);
      toast(`Copied ${Math.min(filtered.length, limit)} raw activity records.`, "success");
    } else if (action === "export-activity") {
      const result = await window.minebrain.exportActivityArchive();
      if (!result.canceled) toast(`Full activity archive exported: ${result.path}`, "success");
    }
  } catch (error) { toast(error.message, "error"); }
});


$("#app-root").addEventListener("input", event => {
  if (event.target.id !== "activity-search") return;
  state.activitySearch = event.target.value;
  renderActivityFeed();
});

$("#app-root").addEventListener("change", event => {
  if (event.target.id === "activity-category") state.activityCategory = event.target.value;
  else if (event.target.id === "activity-limit") state.activityLimit = Number(event.target.value) || 250;
  else return;
  render();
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
  state.activity = snapshot.activity || state.activity;
  state.activityMeta = snapshot.activityMeta || state.activityMeta;
  restoreInventoryFromActivity();
  if (state.page !== "ai") render();
});
window.minebrain.onStatus(value => {
  if (value.processes) state.statuses = value.processes;
  if (state.page !== "ai") scheduleRender();
});
window.minebrain.onActivityBatch(items => {
  if (!Array.isArray(items) || !items.length) return;
  appendBounded(state.activity, items, 3000);
  for (const entry of items) {
    if (entry.kind === "log" && entry.data) appendBounded(state.logs, [entry.data], 500);
    if (entry.kind === "telemetry" && entry.data) {
      appendBounded(state.telemetry, [entry.data], 500);
      if (entry.data.eventType === "inventory_snapshot" && entry.data.data?.slots) {
        state.inventory = entry.data.data;
      }
    }
  }
  state.activityMeta.cachedRecords = Math.max(state.activityMeta.cachedRecords || 0, state.activity.length);
  if (state.page === "ai") appendActivityBatchToFeed(items);
  else if (["overview", "server", "mind", "inventory"].includes(state.page)) scheduleRender();
});
window.minebrain.onUpdate(value => { state.update = value; if (state.page === "settings") render(); });
setInterval(() => { $("#clock").textContent = new Date().toLocaleTimeString(); }, 1000);
renderAppVersion();
refresh();
