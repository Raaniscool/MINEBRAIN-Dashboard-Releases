"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const renderer = fs.readFileSync(path.join(root, "renderer.js"), "utf8");
const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
const compactTheme = fs.readFileSync(path.join(root, "compact-theme.css"), "utf8");
const preload = fs.readFileSync(path.join(root, "preload.js"), "utf8");

const c = (...codes) => String.fromCharCode(...codes);
const knownBrokenSequences = [
  c(0x00e2,0x2122,0x0178), c(0x00e2,0x20ac,0x00a6),
  c(0x00e2,0x0152,0x0081), c(0x00e2,0x2013,0x00a5),
  c(0x00e2,0x2014,0x00b7), c(0x00c2,0x00b7),
  c(0x00e2,0x2020,0x2019), c(0x00e2,0x20ac,0x00ba),
  c(0x00e2,0x2030,0x2039), c(0x00e2,0x0152,0x2022),
  c(0x00e2,0x2014,0x02c6), c(0x00e2,0x2013,0x00a4),
  c(0x00e2,0x0161,0x201d,0x00ef,0x00b8,0x008f),
  c(0x00e2,0x203a,0x008f,0x00ef,0x00b8,0x008f),
  c(0x00f0,0x0178,0x203a,0x00a1,0x00ef,0x00b8,0x008f),
  c(0x00f0,0x0178,0x008d,0x017d), c(0x00f0,0x0178,0x00aa,0x00b5),
  c(0x00f0,0x0178,0x2019,0x017d), c(0x00f0,0x0178,0x00a7,0x00aa),
  c(0x00f0,0x0178,0x201d,0x00a6), c(0x00f0,0x0178,0x201c,0x00a6),
  c(0x00e2,0x2013,0x00a6), c(0x00e2,0x2014,0x2021),
  c(0x00e2,0x2020,0x2014), c(0x00e2,0x20ac,0x201c),
  c(0x00c3,0x2014), c(0x00ef,0x00bc,0x2039),
  c(0x00e2,0x2013,0x00a3), c(0x00e2,0x2014,0x00ab)
];

test("renderer contains no known UTF-8 mojibake sequences", () => {
  const found = knownBrokenSequences.filter(sequence => renderer.includes(sequence));
  assert.deepEqual(found, []);
});

test("README contains no corrupted en-dash sequence", () => {
  assert.equal(readme.includes(c(0x00e2,0x20ac,0x201c)), false);
});

test("Activity Center search updates while typing", () => {
  assert.match(renderer, /addEventListener\("input", event => \{/);
  assert.match(renderer, /state\.activitySearch = event\.target\.value/);
  assert.match(renderer, /renderActivityFeed\(\)/);
});

test("Activity Center live filtering refreshes count and copy controls", () => {
  assert.match(renderer, /const hint = root\.querySelector\("\.activity-center-panel \.hint-line"\)/);
  assert.match(renderer, /hint\.textContent = `Showing \$\{items\.length\} of \$\{filtered\.length\} matching cached records\./);
  assert.ok(renderer.includes("const copyButtons = root.querySelectorAll('[data-action=\"copy-activity\"], [data-action=\"copy-activity-raw\"]')"));
  assert.match(renderer, /button\.setAttribute\("aria-current", "page"\)/);
});

test("empty inventory slots use a centered dot placeholder", () => {
  assert.ok(renderer.includes(': "\\u00B7"'));
});

test("inventory restoration supports normalized and legacy archived snapshots", () => {
  assert.match(renderer, /const payload = latest\?\.data\?\.data/);
  assert.match(renderer, /Array\.isArray\(payload\?\.slots\)/);
  assert.match(renderer, /Array\.isArray\(payload\?\.data\?\.slots\)/);
});

test("fresh Dashboard settings enable PPO training by default", () => {
  assert.match(main, /baseline:\s*false/);
});

test("form value restoration uses stable form element indexes", () => {
  assert.match(renderer, /Array\.from\(activeForm\.elements\)\.map\(\(element, index\) => \(\{/);
  assert.match(renderer, /index,\s*type: element\.type/);
  assert.match(renderer, /const target = nextForm\.elements\[saved\.index\]/);
  assert.doesNotMatch(renderer, /saved\.name/);
});


test("sidebar displays the exact packaged Dashboard version", () => {
  assert.match(index, /class="sidebar-version" id="app-version">DASHBOARD<\/div>/);
  assert.doesNotMatch(index, /DASHBOARD\s+0\.2\.\d+/);
  assert.match(main, /ipcMain\.handle\("app:get-version", \(\) => app\.getVersion\(\)\)/);
  assert.match(preload, /getAppVersion:\s*\(\) => ipcRenderer\.invoke\("app:get-version"\)/);
  assert.match(renderer, /await window\.minebrain\.getAppVersion\(\)/);
  assert.match(renderer, /versionLabel\.textContent = version \?/);
});


test("compact operations theme is loaded after the component styles", () => {
  assert.match(index, /href="styles\.css"[\s\S]*href="compact-theme\.css"/);
  assert.match(compactTheme, /width: 190px/);
  assert.match(compactTheme, /min-height: 65px/);
  assert.match(compactTheme, /@media \(max-width: 980px\)/);
});

test("desktop navigation has accessible labels and announces its active page", () => {
  assert.match(index, /aria-label="Main navigation"/);
  assert.match(index, /data-page="overview" title="Overview" aria-label="Overview"/);
  assert.match(renderer, /button\.setAttribute\("aria-current", "page"\)/);
});


test("Mind page is wired into the sidebar and Tauri frontend", () => {
  assert.match(index, /data-page="mind" title="Mind" aria-label="Mind"/);
  assert.match(renderer, /mind: "Mind"/);
  assert.match(renderer, /else if \(state\.page === "mind"\) renderMind\(\)/);
  assert.match(index, /src="mind-state\.js"/);
  assert.match(compactTheme, /MINEBRAIN Mind: evidence-led emotion signal monitor/);
});

test("Mind page labels its values as telemetry-based estimates", () => {
  assert.match(renderer, /Emotion-like signals estimated from MINEBRAIN activity/);
  assert.match(renderer, /not a claim that the agent subjectively feels emotions/);
  assert.match(renderer, /window\.MinebrainMind\.derive\(state\.activity\)/);
});

test("Mind page renders neural-policy movement stall and recovery telemetry", () => {
  assert.match(renderer, /<h3>Movement feedback<\/h3>/);
  assert.match(renderer, /policy_movement_stalled|movement\.stallCount/);
  assert.match(renderer, /movement\.recoveryCount/);
  assert.match(renderer, /The neural policy still chooses MINEBRAIN/);
  assert.match(compactTheme, /Neural-policy movement feedback/);
});

test("Mind page renders neural-policy movement stall and recovery telemetry", () => {
  assert.match(renderer, /<h3>Movement feedback<\\/h3>/);
  assert.match(renderer, /movement\\.stallCount/);
  assert.match(renderer, /movement\\.recoveryCount/);
  assert.match(renderer, /policy_movement_stalled/);
  assert.match(renderer, /policy_movement_recovered/);
  assert.match(renderer, /The neural policy still chooses MINEBRAIN/);
  assert.match(compactTheme, /Neural-policy movement feedback/);
});

test("Activity Center classifies movement feedback as navigation", () => {
  assert.match(renderer, /policy_movement_\\/\.test\(type\)\) return "navigation"/);
});
