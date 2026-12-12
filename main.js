"use strict";

const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Menu, Tray, nativeImage } = require("electron");
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { promisify } = require("node:util");
const { pingMinecraft } = require("./lib/minecraft-status");
const { readServerProperties, updatePropertiesFile, EDITABLE_KEYS } = require("./lib/server-properties");
const { getSystemMetrics } = require("./lib/system-metrics");
const packageInfo = require("./package.json");
const { createTelemetryBuffer } = require("./lib/telemetry-buffer");
const { createTelemetryReceiver } = require("./lib/telemetry-receiver");
const { normalizeTelemetryEnvelope } = require("./lib/telemetry-normalizer");

const execFileAsync = promisify(execFile);
const PORTS = { minecraft: 25565, brain: 8765 };
const TELEMETRY_PREFIX = "MINEBRAIN_DASHBOARD:";
const BODY_TELEMETRY_PORT = 8766;
const LOG_LIMIT = 500;
const ACTIVITY_CACHE_LIMIT = 5000;
const ACTIVITY_INITIAL_READ_BYTES = 16 * 1024 * 1024;
const ACTIVITY_IPC_BATCH_MS = 75;
const ACTIVITY_IPC_BATCH_SIZE = 128;
const ACTIVITY_IPC_QUEUE_LIMIT = 3000;
const managedProcesses = { server: null, brain: null, body: null };
const processStatuses = {
  server: { status: "stopped", detail: "Not running", managed: false, pid: null },
  brain: { status: "stopped", detail: "Not running", managed: false, pid: null },
  body: { status: "stopped", detail: "Not running", managed: false, pid: null }
};
const recentLogs = [];
const recentTelemetry = [];
const recentActivity = [];
const pendingActivityIpc = [];
let activityIpcTimer = null;
let activityArchiveWriter = null;
let telemetryReceiver = null;
let mainWindow = null;
let tray = null;
let allowQuit = false;
let settings = null;
let updateState = { status: "not-configured", message: "Updates are not configured." };
let refreshTimer = null;
let serverStartedAt = null;
let lastMinecraftStatus = null;

function defaultSettings() {
  const home = os.homedir();
  return {
    projectDir: path.join(home, "Documents", "MinecraftAI"),
    serverDir: path.join(home, "Documents", "MinecraftAI-Server-1.21.11"),
    host: "127.0.0.1",
    minecraftPort: 25565,
    brainPort: 8765,
    javaCommand: "java",
    nodeCommand: "node",
    baseline: false,
    startServer: true,
    backupsDir: path.join(home, "Documents", "MinecraftAI", "backups")
  };
}

function settingsFile() {
  return path.join(app.getPath("userData"), "settings.json");
}

function loadSettings() {
  const defaults = defaultSettings();
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    settings = { ...defaults, ...parsed };
    // Fix the old OneDrive default only when the non-OneDrive project exists.
    const directProject = defaults.projectDir;
    const oldProject = path.join(os.homedir(), "OneDrive", "Documents", "MinecraftAI");
    if (path.resolve(settings.projectDir) === path.resolve(oldProject) && fs.existsSync(path.join(directProject, "src", "body_agent.js"))) {
      settings.projectDir = directProject;
    }
    const directServer = defaults.serverDir;
    const oldServer = path.join(os.homedir(), "OneDrive", "Documents", "MinecraftAI-Server-1.21.11");
    if (path.resolve(settings.serverDir) === path.resolve(oldServer) && fs.existsSync(path.join(directServer, "server.jar"))) {
      settings.serverDir = directServer;
    }
    if (!settings.backupsDir) settings.backupsDir = path.join(settings.projectDir, "backups");
  } catch {
    settings = defaults;
  }
  saveSettings();
}

function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), "utf8");
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function flushActivityIpc() {
  if (activityIpcTimer) {
    clearTimeout(activityIpcTimer);
    activityIpcTimer = null;
  }
  if (!pendingActivityIpc.length) return;
  const batch = pendingActivityIpc.splice(0, pendingActivityIpc.length);
  send("app:activity-batch", batch);
}

function queueActivityIpc(item) {
  pendingActivityIpc.push(item);
  if (pendingActivityIpc.length > ACTIVITY_IPC_QUEUE_LIMIT) {
    pendingActivityIpc.splice(0, pendingActivityIpc.length - ACTIVITY_IPC_QUEUE_LIMIT);
  }
  if (pendingActivityIpc.length >= ACTIVITY_IPC_BATCH_SIZE) {
    flushActivityIpc();
  } else if (!activityIpcTimer) {
    activityIpcTimer = setTimeout(flushActivityIpc, ACTIVITY_IPC_BATCH_MS);
    if (typeof activityIpcTimer.unref === "function") activityIpcTimer.unref();
  }
}

function activityArchivePath() {
  return path.join(app.getPath("userData"), "activity", "minebrain-activity.ndjson");
}

function loadRecentActivity() {
  const archivePath = activityArchivePath();
  if (!fs.existsSync(archivePath)) return;
  let descriptor = null;
  try {
    const stat = fs.statSync(archivePath);
    const bytesToRead = Math.min(stat.size, ACTIVITY_INITIAL_READ_BYTES);
    if (!bytesToRead) return;
    descriptor = fs.openSync(archivePath, "r");
    const buffer = Buffer.alloc(bytesToRead);
    fs.readSync(descriptor, buffer, 0, bytesToRead, stat.size - bytesToRead);
    let lines = buffer.toString("utf8").split(/\r?\n/);
    if (stat.size > bytesToRead) lines = lines.slice(1); // Drop a possibly partial first line.
    const parsed = [];
    for (const line of lines.slice(-ACTIVITY_CACHE_LIMIT)) {
      if (!line.trim()) continue;
      try { parsed.push(JSON.parse(line)); } catch { /* Ignore a truncated final archive line. */ }
    }
    recentActivity.push(...parsed);
  } catch (error) {
    console.error("[DASHBOARD] Could not load activity archive:", error.message);
  } finally {
    if (descriptor !== null) fs.closeSync(descriptor);
  }
}

function pushActivity(kind, data, timestamp = new Date().toISOString()) {
  const item = { kind, timestamp, data };
  if (activityArchiveWriter) activityArchiveWriter.enqueue(item);
  recentActivity.push(item);
  if (recentActivity.length > ACTIVITY_CACHE_LIMIT) {
    recentActivity.splice(0, recentActivity.length - ACTIVITY_CACHE_LIMIT);
  }
  queueActivityIpc(item);
}

function pushLog(source, message, level = "info") {
  const fullMessage = String(message);
  const timestamp = new Date().toISOString();
  const item = { source, message: fullMessage.slice(0, 3000), level, timestamp };
  recentLogs.push(item);
  if (recentLogs.length > LOG_LIMIT) recentLogs.splice(0, recentLogs.length - LOG_LIMIT);
  // Keep the complete line in the durable archive; the small in-memory console stays bounded.
  pushActivity("log", { ...item, message: fullMessage }, timestamp);
}

function pushTelemetry(event) {
  const item = normalizeTelemetryEnvelope(event);
  recentTelemetry.push(item);
  if (recentTelemetry.length > LOG_LIMIT) recentTelemetry.splice(0, recentTelemetry.length - LOG_LIMIT);
  pushActivity("telemetry", item, item.timestamp);
}

function activityArchiveMeta() {
  try {
    const stat = fs.statSync(activityArchivePath());
    return { sizeBytes: stat.size, cachedRecords: recentActivity.length };
  } catch {
    return { sizeBytes: 0, cachedRecords: recentActivity.length };
  }
}

function sendStatus() {
  send("app:status", {
    processes: structuredClone(processStatuses),
    settings: structuredClone(settings),
    logs: recentLogs.slice(-160),
    telemetry: recentTelemetry.slice(-160),
    activity: recentActivity.slice(-2000),
    activityMeta: activityArchiveMeta(),
    serverStartedAt
  });
}

function updateProcess(name, status, detail, managed = false, pid = null) {
  processStatuses[name] = { status, detail, managed, pid };
  send("app:status", { processes: structuredClone(processStatuses), settings: structuredClone(settings), serverStartedAt });
}

function processLine(name, line, level = "info") {
  const text = String(line || "").trimEnd();
  if (!text) return;
  if (name === "body" && text.startsWith(TELEMETRY_PREFIX)) {
    const raw = text.slice(TELEMETRY_PREFIX.length);
    try {
      pushTelemetry(JSON.parse(raw));
    } catch {
      pushLog(name, `Invalid telemetry JSON: ${raw}`, "warning");
    }
    return;
  }
  pushLog(name, text, level);
  if (name === "body" && /\bspawned\b|connected to python neural brain/i.test(text)) {
    updateProcess("body", "online", "MINEBRAIN body is connected and running", Boolean(managedProcesses.body), managedProcesses.body && managedProcesses.body.pid || null);
  }
}

function attachOutput(name, child) {
  for (const [streamName, stream] of [["stdout", child.stdout], ["stderr", child.stderr]]) {
    if (!stream) continue;
    let pending = "";
    stream.setEncoding("utf8");
    stream.on("data", chunk => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || "";
      for (const line of lines) processLine(name, line, streamName === "stderr" ? "warning" : "info");
    });
    stream.on("end", () => { if (pending) processLine(name, pending, streamName === "stderr" ? "warning" : "info"); });
  }
}

function spawnManaged(name, command, args, cwd, env = {}) {
  if (managedProcesses[name] && !managedProcesses[name].killed) return managedProcesses[name];
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"]
  });
  managedProcesses[name] = child;
  updateProcess(name, "starting", `Starting ${command}`, true, child.pid || null);
  pushLog("dashboard", `${name} process started (PID ${child.pid || "pending"}).`);
  attachOutput(name, child);
  child.once("error", error => {
    processLine(name, `Process error: ${error.message}`, "error");
    managedProcesses[name] = null;
    updateProcess(name, "error", error.message, false, null);
  });
  child.once("exit", (code, signal) => {
    processLine(name, `Process exited (code ${code === null ? "null" : code}, signal ${signal || "none"}).`, code === 0 ? "info" : "warning");
    if (managedProcesses[name] === child) managedProcesses[name] = null;
    updateProcess(name, code === 0 ? "stopped" : "error", `Exited with code ${code}`, false, null);
  });
  return child;
}

function checkPort(port, host = settings.host) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    const done = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(700, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function waitForPort(port, processName, timeoutMs = 90000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (managedProcesses[processName] === null && processStatuses[processName].status === "error") {
      throw new Error(`${processName} process exited before its port became ready.`);
    }
    if (await checkPort(port)) return true;
    await new Promise(resolve => setTimeout(resolve, 600));
  }
  throw new Error(`${processName} did not open port ${port} before timeout.`);
}

async function findExternalBody() {
  if (process.platform !== "win32") {
    try {
      const { stdout } = await execFileAsync("pgrep", ["-af", "body_agent.js"], { timeout: 2500 });
      const lines = stdout.split(/\r?\n/).filter(line => /body_agent\.js/.test(line));
      return lines.length ? lines[0] : null;
    } catch { return null; }
  }
  const script = "$p = Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.CommandLine -match 'body_agent\\.js' } | Select-Object -First 1; if ($p) { [pscustomobject]@{ ProcessId = $p.ProcessId; CommandLine = $p.CommandLine } | ConvertTo-Json -Compress }";
  try {
    const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 4000, windowsHide: true });
    return stdout.trim() ? JSON.parse(stdout.trim()) : null;
  } catch { return null; }
}

async function startServer() {
  if (managedProcesses.server && !managedProcesses.server.killed) {
    updateProcess("server", "online", "Minecraft server is managed by Dashboard", true, managedProcesses.server.pid || null);
    return;
  }
  if (await checkPort(Number(settings.minecraftPort))) {
    updateProcess("server", "external", "Minecraft server is already running outside Dashboard", false, null);
    if (!serverStartedAt) serverStartedAt = null;
    return;
  }
  if (!settings.startServer) throw new Error("Minecraft server is offline. Enable server startup in Settings or start it separately.");
  const serverDir = path.resolve(settings.serverDir);
  const jarPath = path.join(serverDir, "server.jar");
  if (!fs.existsSync(serverDir)) throw new Error(`Server folder not found: ${serverDir}`);
  if (!fs.existsSync(jarPath)) throw new Error(`server.jar not found in: ${serverDir}`);
  spawnManaged("server", settings.javaCommand || "java", ["-Xms1G", "-Xmx2G", "-jar", "server.jar", "nogui"], serverDir);
  updateProcess("server", "starting", "Waiting for Minecraft server port…", true, managedProcesses.server && managedProcesses.server.pid);
  await waitForPort(Number(settings.minecraftPort), "server", 150000);
  serverStartedAt = Date.now();
  updateProcess("server", "online", "Minecraft Java server is accepting connections", true, managedProcesses.server && managedProcesses.server.pid);
}

async function startBrain(baseline = settings.baseline) {
  if (managedProcesses.brain && !managedProcesses.brain.killed) {
    updateProcess("brain", "online", "Python brain is managed by Dashboard", true, managedProcesses.brain.pid || null);
    return;
  }
  if (await checkPort(Number(settings.brainPort))) {
    updateProcess("brain", "external", "Python brain is already running outside Dashboard", false, null);
    return;
  }
  const projectDir = path.resolve(settings.projectDir);
  const python = path.join(projectDir, ".venv", "Scripts", "python.exe");
  if (!fs.existsSync(projectDir)) throw new Error(`Project folder not found: ${projectDir}`);
  if (!fs.existsSync(python)) throw new Error(`Python virtual environment not found: ${python}`);
  const args = ["-m", "brain.server"];
  if (baseline) args.push("--baseline");
  spawnManaged("brain", python, args, projectDir);
  updateProcess("brain", "starting", "Waiting for Python brain…", true, managedProcesses.brain && managedProcesses.brain.pid);
  await waitForPort(Number(settings.brainPort), "brain", 45000);
  updateProcess("brain", "online", baseline ? "Connected · baseline mode" : "Connected · training mode", true, managedProcesses.brain && managedProcesses.brain.pid);
}

async function startBody() {
  if (managedProcesses.body && !managedProcesses.body.killed) return;
  const existing = await findExternalBody();
  if (existing) {
    const pid = typeof existing === "object" ? existing.ProcessId : null;
    updateProcess("body", "external", "MINEBRAIN body is already running outside Dashboard", false, pid);
    pushLog("dashboard", "Detected an existing body_agent.js process. Skipped duplicate launch.");
    return;
  }
  if (!await checkPort(Number(settings.brainPort))) throw new Error(`Python brain is not listening on ${settings.host}:${settings.brainPort}.`);
  const projectDir = path.resolve(settings.projectDir);
  const bodyPath = path.join(projectDir, "src", "body_agent.js");
  if (!fs.existsSync(bodyPath)) throw new Error(`Body agent not found: ${bodyPath}`);
  const child = spawnManaged("body", settings.nodeCommand || "node", [path.join("src", "body_agent.js")], projectDir, {
    MINEBRAIN_DASHBOARD: "1"
  });
  updateProcess("body", "starting", "Node body process started; waiting for spawn telemetry…", true, child.pid || null);
}

async function startAll(options = {}) {
  settings.baseline = typeof options.baseline === "boolean" ? options.baseline : settings.baseline;
  saveSettings();
  try {
    await startServer();
    await startBrain(settings.baseline);
    await startBody();
    sendStatus();
    return { ok: true };
  } catch (error) {
    pushLog("dashboard", `Startup stopped: ${error.message}`, "error");
    return { ok: false, error: error.message };
  }
}

async function startOne(name) {
  if (name === "server") return startServer();
  if (name === "brain") return startBrain(settings.baseline);
  if (name === "body") return startBody();
  throw new Error(`Unknown process: ${name}`);
}

async function stopOne(name) {
  const child = managedProcesses[name];
  if (!child || child.killed) {
    if (processStatuses[name].status === "external") throw new Error(`${name} is running outside Dashboard. Stop it from the terminal that launched it.`);
    updateProcess(name, "stopped", "Not running", false, null);
    return;
  }
  updateProcess(name, "stopping", "Stopping process…", true, child.pid || null);
  if (name === "server" && child.stdin && child.stdin.writable) {
    // Ask Minecraft to save and shut down cleanly instead of terminating the JVM.
    child.stdin.write("stop\n");
    const exited = await Promise.race([
      new Promise(resolve => child.once("exit", () => resolve(true))),
      new Promise(resolve => setTimeout(() => resolve(false), 20000))
    ]);
    if (!exited) throw new Error("Minecraft has not exited after the graceful stop command. It is still running; check the server console before trying again.");
    return;
  }
  const exited = new Promise(resolve => child.once("exit", () => resolve(true)));
  child.kill();
  await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3500))]);
}

async function restartOne(name) {
  if (processStatuses[name].status === "external") throw new Error(`${name} is running outside Dashboard. Stop it in its original terminal before restarting from Dashboard.`);
  await stopOne(name);
  await new Promise(resolve => setTimeout(resolve, 500));
  await startOne(name);
}

async function stopAll() {
  const errors = [];
  for (const name of ["body", "brain", "server"]) {
    try { await stopOne(name); } catch (error) { errors.push(`${name}: ${error.message}`); }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return { ok: true };
}

function readAllLogs() {
  return recentLogs.slice(-250);
}

async function getServerStatus() {
  try {
    const info = await pingMinecraft({ host: settings.host, port: Number(settings.minecraftPort), timeoutMs: 1000 });
    lastMinecraftStatus = info;
    if (processStatuses.server.status === "stopped" || processStatuses.server.status === "error") {
      updateProcess("server", "external", "Minecraft server detected on the network", false, null);
    } else if (processStatuses.server.status !== "starting" && processStatuses.server.status !== "stopping") {
      updateProcess("server", processStatuses.server.managed ? "online" : "external", "Minecraft Java server responded to status ping", processStatuses.server.managed, processStatuses.server.pid);
    }
    return info;
  } catch {
    lastMinecraftStatus = null;
    if (!managedProcesses.server && processStatuses.server.status !== "stopped") updateProcess("server", "stopped", "Minecraft server is offline", false, null);
    return { online: false, playersOnline: 0, playersMax: 0, players: [], version: "Offline", motd: "" };
  }
}

let memoryMetricsCache = { checkedAt: 0, value: null };

async function getMemoryMetrics() {
  if (memoryMetricsCache.value && Date.now() - memoryMetricsCache.checkedAt < 10000) {
    return memoryMetricsCache.value;
  }

  const projectDir = path.resolve(settings.projectDir);
  const databasePath = path.join(projectDir, "data", "minebrain_memory.sqlite3");
  const pythonPath = process.platform === "win32"
    ? path.join(projectDir, ".venv", "Scripts", "python.exe")
    : path.join(projectDir, ".venv", "bin", "python");

  if (!fs.existsSync(pythonPath)) {
    const value = { status: "unavailable", reason: "Python virtual environment not found." };
    memoryMetricsCache = { checkedAt: Date.now(), value };
    return value;
  }

  const script = String.raw`
import json
import sqlite3
import sys
from pathlib import Path

database = Path(sys.argv[1]).resolve()
project = Path(sys.argv[2]).resolve()

if not database.is_file():
    print(json.dumps({"status": "missing"}))
    raise SystemExit(0)

connection = None
try:
    connection = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=2)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA query_only = ON")
    tables = {
        row["name"] for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }

    def count_rows(table):
        if table not in tables:
            return 0
        return int(connection.execute("SELECT COUNT(*) FROM " + table).fetchone()[0])

    record_counts = {"observations": 0, "events": 0}
    if "records" in tables:
        for row in connection.execute(
            "SELECT message_type, COUNT(*) AS total FROM records GROUP BY message_type"
        ):
            if row["message_type"] == "observation":
                record_counts["observations"] = int(row["total"])
            elif row["message_type"] == "event":
                record_counts["events"] = int(row["total"])

    transition_columns = set()
    if "transitions" in tables:
        transition_columns = {
            row["name"] for row in connection.execute("PRAGMA table_info(transitions)")
        }

    duplicate_json_bytes = 0
    if {"observation_json", "next_observation_json"}.issubset(transition_columns):
        duplicate_json_bytes = int(connection.execute(
            """
            SELECT COALESCE(SUM(
                length(CAST(observation_json AS BLOB)) +
                length(CAST(next_observation_json AS BLOB))
            ), 0)
            FROM transitions
            """
        ).fetchone()[0])

    last_update = None
    if "training_updates" in tables:
        row = connection.execute(
            """
            SELECT update_count, total_timesteps, batch_size, reward_mean, created_at
            FROM training_updates
            ORDER BY training_update_id DESC LIMIT 1
            """
        ).fetchone()
        if row:
            last_update = dict(row)

    file_sizes = {}
    for suffix in ("", "-wal", "-shm"):
        file_path = Path(str(database) + suffix)
        file_sizes[suffix or "database"] = (
            file_path.stat().st_size if file_path.is_file() else 0
        )

    checkpoint = project / "checkpoints" / "minebrain_ppo_v5.pt"
    baseline = project / "checkpoints" / "minebrain_actor_critic_v5.pt"

    print(json.dumps({
        "status": "ok",
        "schemaVersion": int(connection.execute("PRAGMA user_version").fetchone()[0]),
        "recordCounts": record_counts,
        "recordTotal": sum(record_counts.values()),
        "transitionCount": count_rows("transitions"),
        "decisionCount": count_rows("decisions"),
        "trainingUpdateCount": count_rows("training_updates"),
        "lastTrainingUpdate": last_update,
        "duplicateTransitionJsonBytes": duplicate_json_bytes,
        "databaseBytes": file_sizes["database"],
        "walBytes": file_sizes["-wal"],
        "shmBytes": file_sizes["-shm"],
        "totalBytes": sum(file_sizes.values()),
        "checkpointExists": checkpoint.is_file(),
        "checkpointBytes": checkpoint.stat().st_size if checkpoint.is_file() else 0,
        "checkpointModifiedAt": checkpoint.stat().st_mtime if checkpoint.is_file() else None,
        "baselineCheckpointExists": baseline.is_file()
    }))
except Exception as error:
    print(json.dumps({"status": "unavailable", "reason": str(error)}))
finally:
    if connection is not None:
        connection.close()
`;

  try {
    const { stdout } = await execFileAsync(
      pythonPath,
      ["-c", script, databasePath, projectDir],
      { timeout: 6000, maxBuffer: 256 * 1024, windowsHide: true }
    );
    const value = JSON.parse(stdout.trim());
    memoryMetricsCache = { checkedAt: Date.now(), value };
    return value;
  } catch (error) {
    const value = {
      status: "unavailable",
      reason: error && error.message ? error.message : String(error)
    };
    memoryMetricsCache = { checkedAt: Date.now(), value };
    return value;
  }
}

async function getSnapshot() {
  const serverStatus = await getServerStatus();
  const brainOnline = await checkPort(Number(settings.brainPort));
  if (brainOnline && processStatuses.brain.status === "stopped") updateProcess("brain", "external", "Python brain detected on port", false, null);
  if (!brainOnline && !managedProcesses.brain && processStatuses.brain.status === "external") updateProcess("brain", "stopped", "Python brain is offline", false, null);
  if (!managedProcesses.body) {
    const externalBody = await findExternalBody();
    if (externalBody && processStatuses.body.status === "stopped") {
      updateProcess("body", "external", "Existing body_agent.js process detected", false, typeof externalBody === "object" ? externalBody.ProcessId : null);
    } else if (!externalBody && processStatuses.body.status === "external") {
      updateProcess("body", "stopped", "Body agent is offline", false, null);
    }
  }
  const props = readServerProperties(settings.serverDir);
  return {
    processes: structuredClone(processStatuses),
    server: serverStatus,
    properties: props.values,
    propertiesExist: props.exists,
    system: getSystemMetrics(),
    memory: await getMemoryMetrics(),
    settings: structuredClone(settings),
    logs: readAllLogs(),
    telemetry: recentTelemetry.slice(-160),
    activity: recentActivity.slice(-2000),
    activityMeta: activityArchiveMeta(),
    serverStartedAt
  };
}

async function getNodeCommand() {
  if (settings.nodeCommand) return settings.nodeCommand;
  return "node";
}

async function runServerCommand(command) {
  const text = String(command || "").trim();
  if (!text) throw new Error("Enter a server command first.");
  if (text.length > 240) throw new Error("Server command is too long.");
  const child = managedProcesses.server;
  if (!child || child.killed || !child.stdin || !child.stdin.writable) {
    throw new Error("The server console can send commands only when Dashboard started the server. External servers need RCON enabled, which is not configured here.");
  }
  child.stdin.write(`${text}\n`);
  pushLog("console", `> ${text}`);
  return { ok: true };
}

function safeBackupName() {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;
  return `world-${stamp}.zip`;
}

async function createBackup() {
  if (await checkPort(Number(settings.minecraftPort))) {
    throw new Error("Stop the Minecraft server before creating a backup. This avoids copying a world while it is changing.");
  }
  const serverDir = path.resolve(settings.serverDir);
  const properties = readServerProperties(serverDir).values;
  const worldName = String(properties["level-name"] || "world");
  if (worldName.includes("..") || path.isAbsolute(worldName) || /[\\/:]/.test(worldName)) throw new Error("The level-name in server.properties is not a safe folder name.");
  const worldDir = path.join(serverDir, worldName);
  if (!fs.existsSync(worldDir) || !fs.statSync(worldDir).isDirectory()) throw new Error(`World folder not found: ${worldDir}`);
  const backupDir = path.resolve(settings.backupsDir || path.join(settings.projectDir, "backups"));
  fs.mkdirSync(backupDir, { recursive: true });
  const archivePath = path.join(backupDir, safeBackupName());
  if (process.platform === "win32") {
    const quotePs = value => `'${String(value).replace(/'/g, "''")}'`;
    const script = `Compress-Archive -Path ${quotePs(path.join(worldDir, "*"))} -DestinationPath ${quotePs(archivePath)} -CompressionLevel Optimal`;
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { timeout: 20 * 60 * 1000, windowsHide: true, maxBuffer: 1024 * 1024 * 8 });
  } else {
    await execFileAsync("zip", ["-qr", archivePath, worldName], { cwd: serverDir, timeout: 20 * 60 * 1000 });
  }
  pushLog("backup", `Created world backup: ${archivePath}`);
  return { ok: true, path: archivePath, backups: listBackups() };
}

function listBackups() {
  const dir = path.resolve(settings.backupsDir || path.join(settings.projectDir, "backups"));
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith(".zip"))
    .map(entry => {
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      return { name: entry.name, path: fullPath, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

function saveServerProperties(changes) {
  if (processStatuses.server.status === "online" || processStatuses.server.status === "external" || processStatuses.server.status === "starting") {
    throw new Error("Stop the Minecraft server before saving server.properties. Restart the server to apply changes.");
  }
  const validated = {};
  for (const [key, rawValue] of Object.entries(changes || {})) {
    if (!EDITABLE_KEYS.includes(key)) throw new Error(`Unsupported server property: ${key}`);
    const value = String(rawValue);
    if (key === "motd") {
      if (value.length > 255 || /[\r\n]/.test(value)) throw new Error("MOTD must be 255 characters or fewer and cannot contain line breaks.");
      validated[key] = value;
    } else if (key === "gamemode") {
      if (!["survival", "creative", "adventure", "spectator", "0", "1", "2", "3"].includes(value.toLowerCase())) throw new Error("Game mode must be survival, creative, adventure, or spectator.");
      validated[key] = value.toLowerCase();
    } else if (key === "difficulty") {
      if (!["peaceful", "easy", "normal", "hard", "0", "1", "2", "3"].includes(value.toLowerCase())) throw new Error("Difficulty must be peaceful, easy, normal, or hard.");
      validated[key] = value.toLowerCase();
    } else if (["max-players", "view-distance", "simulation-distance", "spawn-protection"].includes(key)) {
      const number = Number(value);
      const minimum = key === "spawn-protection" ? 0 : 1;
      const maximum = key === "max-players" ? 1000 : key === "spawn-protection" ? 64 : 32;
      if (!Number.isInteger(number) || number < minimum || number > maximum) throw new Error(`${key} must be a whole number from ${minimum} to ${maximum}.`);
      validated[key] = String(number);
    } else if (["white-list", "pvp", "allow-nether"].includes(key)) {
      if (!["true", "false"].includes(value.toLowerCase())) throw new Error(`${key} must be true or false.`);
      validated[key] = value.toLowerCase();
    }
  }
  const values = updatePropertiesFile(path.resolve(settings.serverDir), validated);
  pushLog("settings", "Updated server.properties. Restart the server to apply the changes.");
  return values;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: "#0b1018",
    title: "MINEBRAIN Dashboard",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("close", event => {
    if (!allowQuit) {
      event.preventDefault();
      mainWindow.hide();
      pushLog("dashboard", "Window hidden. MINEBRAIN Dashboard remains in the system tray.");
    }
  });
}

function createTray() {
  try {
    const iconPath = path.join(__dirname, "assets", "tray.png");
    const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    tray = new Tray(icon);
    tray.setToolTip("MINEBRAIN Dashboard");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open Dashboard", click: () => mainWindow && mainWindow.show() },
      { label: "Stop all managed processes", click: () => stopAll().catch(error => pushLog("dashboard", error.message, "warning")) },
      { type: "separator" },
      { label: "Quit Dashboard", click: () => { allowQuit = true; app.quit(); } }
    ]));
    tray.on("double-click", () => mainWindow && mainWindow.show());
  } catch (error) {
    pushLog("dashboard", `System tray unavailable: ${error.message}`, "warning");
  }
}

function configureUpdater() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    updateState = { status: "portable", message: "This is the portable build. Replace the portable EXE manually to update, or install the NSIS version for in-app updates." };
    return;
  }
  const configuredFeed = packageInfo.minebrainUpdate || {};
  const owner = String(process.env.MINEBRAIN_UPDATE_OWNER || configuredFeed.owner || "").trim();
  const repo = String(process.env.MINEBRAIN_UPDATE_REPO || configuredFeed.repo || "").trim();
  if (!owner || !repo || !app.isPackaged) {
    updateState = { status: "not-configured", message: "GitHub Releases not configured yet. Set MINEBRAIN_UPDATE_OWNER and MINEBRAIN_UPDATE_REPO before building a release." };
    return;
  }
  try {
    const { autoUpdater } = require("electron-updater");
    autoUpdater.autoDownload = false;
    autoUpdater.setFeedURL({ provider: "github", owner, repo, private: false });
    autoUpdater.on("checking-for-update", () => { updateState = { status: "checking", message: "Checking GitHub Releases…" }; send("app:update", updateState); });
    autoUpdater.on("update-available", info => { updateState = { status: "available", message: `Version ${info.version} is available.`, version: info.version }; send("app:update", updateState); });
    autoUpdater.on("update-not-available", () => { updateState = { status: "current", message: "You're on the latest dashboard release." }; send("app:update", updateState); });
    autoUpdater.on("error", error => { updateState = { status: "error", message: error.message }; send("app:update", updateState); });
    autoUpdater.on("download-progress", progress => { updateState = { status: "downloading", message: `Downloading update: ${Math.round(progress.percent)}%`, percent: progress.percent }; send("app:update", updateState); });
    autoUpdater.on("update-downloaded", () => { updateState = { status: "downloaded", message: "Update downloaded. Restart to install it." }; send("app:update", updateState); });
    updaterInstance = autoUpdater;
  } catch (error) {
    updateState = { status: "error", message: `Updater could not load: ${error.message}` };
  }
}

let updaterInstance = null;

ipcMain.handle("app:get-state", async () => getSnapshot());
ipcMain.handle("process:start-all", (_event, options) => startAll(options || {}));
ipcMain.handle("process:start", (_event, name) => startOne(name));
ipcMain.handle("process:stop", (_event, name) => stopOne(name));
ipcMain.handle("process:restart", (_event, name) => restartOne(name));
ipcMain.handle("process:stop-all", () => stopAll());
ipcMain.handle("server:command", (_event, command) => runServerCommand(command));
ipcMain.handle("server:save-properties", (_event, changes) => saveServerProperties(changes));
ipcMain.handle("backup:list", () => listBackups());
ipcMain.handle("backup:create", () => createBackup());
ipcMain.handle("backup:open-folder", async () => {
  fs.mkdirSync(path.resolve(settings.backupsDir), { recursive: true });
  return shell.openPath(path.resolve(settings.backupsDir));
});
ipcMain.handle("settings:save", (_event, updates) => {
  const next = { ...settings };
  const oldDefaultBackups = path.resolve(settings.projectDir, "backups");
  for (const key of ["projectDir", "serverDir", "backupsDir", "host", "minecraftPort", "brainPort", "javaCommand", "nodeCommand", "baseline", "startServer"]) {
    if (Object.prototype.hasOwnProperty.call(updates || {}, key)) next[key] = updates[key];
  }
  for (const key of ["projectDir", "serverDir", "backupsDir"]) {
    next[key] = path.resolve(String(next[key] || ""));
  }
  if (updates && updates.projectDir && path.resolve(settings.backupsDir) === oldDefaultBackups && !updates.backupsDir) {
    next.backupsDir = path.join(next.projectDir, "backups");
  }
  next.minecraftPort = Number(next.minecraftPort) || 25565;
  next.brainPort = Number(next.brainPort) || 8765;
  if (!next.host || typeof next.host !== "string") next.host = "127.0.0.1";
  settings = next;
  saveSettings();
  pushLog("settings", "Dashboard settings saved.");
  sendStatus();
  return settings;
});
ipcMain.handle("settings:check-paths", () => {
  const projectDir = path.resolve(settings.projectDir);
  const serverDir = path.resolve(settings.serverDir);
  return {
    projectDir: { path: projectDir, exists: fs.existsSync(projectDir), bodyAgent: fs.existsSync(path.join(projectDir, "src", "body_agent.js")), pythonEnvironment: fs.existsSync(path.join(projectDir, ".venv", "Scripts", "python.exe")) },
    serverDir: { path: serverDir, exists: fs.existsSync(serverDir), serverJar: fs.existsSync(path.join(serverDir, "server.jar")), properties: fs.existsSync(path.join(serverDir, "server.properties")) },
    backupsDir: { path: path.resolve(settings.backupsDir), exists: fs.existsSync(path.resolve(settings.backupsDir)) }
  };
});
ipcMain.handle("settings:browse", async (_event, type) => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory", "createDirectory"] });
  if (result.canceled || !result.filePaths[0]) return null;
  const key = type === "serverDir" ? "serverDir" : type === "backupsDir" ? "backupsDir" : "projectDir";
  settings[key] = result.filePaths[0];
  saveSettings();
  sendStatus();
  return result.filePaths[0];
});
ipcMain.handle("app:check-updates", async () => {
  if (!updaterInstance) return updateState;
  updateState = { status: "checking", message: "Checking GitHub Releases…" };
  send("app:update", updateState);
  await updaterInstance.checkForUpdates();
  return updateState;
});
ipcMain.handle("app:download-update", async () => {
  if (!updaterInstance) throw new Error("GitHub Releases updater is not configured for this build.");
  return updaterInstance.downloadUpdate();
});
ipcMain.handle("app:install-update", () => {
  if (!updaterInstance) throw new Error("Updater is not configured.");
  updaterInstance.quitAndInstall();
});
ipcMain.handle("app:open-path", (_event, target) => shell.openPath(String(target || "")));
ipcMain.handle("activity:copy-text", (_event, text) => {
  const value = String(text || "");
  if (value.length > 5_000_000) throw new Error("Copy text is too large. Choose a smaller activity range.");
  clipboard.writeText(value);
  return { ok: true, characters: value.length };
});
ipcMain.handle("activity:export-archive", async () => {
  const archivePath = activityArchivePath();
  if (!fs.existsSync(archivePath)) throw new Error("No activity archive has been created yet.");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "Export MINEBRAIN activity archive",
    defaultPath: path.join(app.getPath("documents"), `MINEBRAIN-activity-${stamp}.ndjson`),
    filters: [{ name: "Newline-delimited JSON archive", extensions: ["ndjson", "jsonl"] }]
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  await fs.promises.copyFile(archivePath, result.filePath);
  return { canceled: false, path: result.filePath, sizeBytes: fs.statSync(result.filePath).size };
});

app.whenReady().then(() => {
  loadSettings();
  activityArchiveWriter = createTelemetryBuffer({
    filePath: activityArchivePath(),
    flushIntervalMs: 250,
    maxBatchSize: 64,
    maxQueueSize: 20000,
    onError: (error, count) => console.error("[DASHBOARD] Could not archive " + count + " activity records:", error.message),
    onDrop: (count, total) => console.error("[DASHBOARD] Activity archive queue overflow. Dropped " + count + " records (" + total + " total).")
  });
  telemetryReceiver = createTelemetryReceiver({
    host: "127.0.0.1",
    port: BODY_TELEMETRY_PORT,
    onMessage: pushTelemetry,
    onError: error => console.error("[DASHBOARD] Body telemetry receiver:", error.message)
  });
  telemetryReceiver.listen()
    .then(() => console.log("[DASHBOARD] Listening for local MINEBRAIN body telemetry on port " + BODY_TELEMETRY_PORT + "."))
    .catch(error => pushLog("dashboard", "Could not start local body telemetry receiver: " + error.message, "warning"));
  loadRecentActivity();
  createWindow();
  createTray();
  configureUpdater();
  let snapshotInFlight = false;
  refreshTimer = setInterval(async () => {
    if (snapshotInFlight) return;
    snapshotInFlight = true;
    try {
      const snapshot = await getSnapshot();
      send("app:snapshot", snapshot);
    } catch (error) {
      pushLog("dashboard", error.message, "warning");
    } finally {
      snapshotInFlight = false;
    }
  }, 5000);
  app.on("activate", () => { if (mainWindow) mainWindow.show(); else createWindow(); });
});

let archiveShutdownStarted = false;
app.on("before-quit", event => {
  if (refreshTimer) clearInterval(refreshTimer);
  if (activityIpcTimer) {
    clearTimeout(activityIpcTimer);
    activityIpcTimer = null;
  }
  flushActivityIpc();
  if (tray) {
    tray.destroy();
    tray = null;
  }
  if (activityArchiveWriter && !archiveShutdownStarted) {
    event.preventDefault();
    archiveShutdownStarted = true;
    Promise.allSettled([
      activityArchiveWriter.close(),
      telemetryReceiver ? telemetryReceiver.close() : Promise.resolve()
    ]).finally(() => app.quit());
  }
});
