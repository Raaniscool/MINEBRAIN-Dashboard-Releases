"use strict";

const fs = require("node:fs");
const path = require("node:path");

const EDITABLE_KEYS = [
  "motd",
  "gamemode",
  "difficulty",
  "max-players",
  "view-distance",
  "simulation-distance",
  "white-list",
  "pvp",
  "spawn-protection",
  "allow-nether"
];

function parseProperties(text) {
  const result = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const match = line.match(/^([^=:\s]+)\s*(?:=|:)\s*(.*)$/) || line.match(/^([^=:\s]+)\s+(.+)$/);
    if (!match) {
      result[unescapeProperty(line)] = "";
      continue;
    }
    const key = unescapeProperty(match[1].trim());
    const value = unescapeProperty(match[2].trim());
    result[key] = value;
  }
  return result;
}

function unescapeProperty(value) {
  return String(value).replace(/\\([ :=#!\\])/g, "$1");
}

function updatePropertiesFile(serverDir, changes) {
  const filePath = path.join(serverDir, "server.properties");
  if (!fs.existsSync(filePath)) throw new Error(`server.properties not found: ${filePath}`);
  const allowed = new Set(EDITABLE_KEYS);
  for (const key of Object.keys(changes || {})) {
    if (!allowed.has(key)) throw new Error(`Property cannot be edited from Dashboard: ${key}`);
  }
  let lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  const handled = new Set();
  lines = lines.map(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("!")) return line;
    const match = line.match(/^\s*([^=:\s]+)\s*[=:]\s*(.*)$/);
    if (!match || !Object.prototype.hasOwnProperty.call(changes, match[1])) return line;
    handled.add(match[1]);
    return `${match[1]}=${String(changes[match[1]])}`;
  });
  for (const [key, value] of Object.entries(changes || {})) {
    if (!handled.has(key)) lines.push(`${key}=${String(value)}`);
  }
  fs.writeFileSync(filePath, lines.join("\n"), "utf8");
  return parseProperties(fs.readFileSync(filePath, "utf8"));
}

function readServerProperties(serverDir) {
  const filePath = path.join(serverDir, "server.properties");
  if (!fs.existsSync(filePath)) return { exists: false, values: {} };
  return { exists: true, values: parseProperties(fs.readFileSync(filePath, "utf8")) };
}

module.exports = { EDITABLE_KEYS, parseProperties, readServerProperties, updatePropertiesFile };
