"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const renderer = fs.readFileSync(path.join(root, "renderer.js"), "utf8");
const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
const preload = fs.readFileSync(path.join(root, "preload.js"), "utf8");
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");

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
  assert.match(renderer, /button\.disabled = items\.length === 0/);
});

test("empty inventory slots use a centered dot placeholder", () => {
  assert.ok(renderer.includes(': "\\u00B7"'));
});

test("form value restoration uses stable form element indexes", () => {
  assert.match(renderer, /Array\.from\(activeForm\.elements\)\.map\(\(element, index\) => \(\{/);
  assert.match(renderer, /index,\s*type: element\.type/);
  assert.match(renderer, /const target = nextForm\.elements\[saved\.index\]/);
  assert.doesNotMatch(renderer, /saved\.name/);
});

test("activity archive writes do not synchronously block the Electron main process", () => {
  assert.match(main, /createWriteStream\(archivePath, \{ flags: "a", encoding: "utf8" \}\)/);
  assert.doesNotMatch(main, /appendFileSync\(archivePath/);
});

test("live activity is sent to the renderer in batches", () => {
  assert.match(main, /app:activity-batch/);
  assert.match(preload, /onActivityBatch/);
  assert.match(renderer, /window\.minebrain\.onActivityBatch\(receiveActivityBatch\)/);
  assert.match(renderer, /function receiveActivityBatch\(batch\)/);
});

test("dashboard uses one push-based status refresh and coalesces UI renders", () => {
  assert.match(main, /SNAPSHOT_INTERVAL_MS = 5000/);
  assert.match(main, /getSnapshot\(\{ includeHistory: false \}\)/);
  assert.doesNotMatch(renderer, /setInterval\(refresh,\s*3000\)/);
  assert.match(renderer, /function scheduleRender\(delay = 350\)/);
});

test("Activity Center caps rendered rows to keep large sessions responsive", () => {
  assert.match(renderer, /Math\.min\(250, Number\(state\.activityLimit\) \|\| 250\)/);
  assert.doesNotMatch(renderer, /\[50, 100, 250, 500, 1000\]/);
});

test("Activity Center loads large JSON details only when expanded", () => {
  const entryRenderer = renderer.match(/function renderActivityEntry\(entry\) \{[\\s\\S]*?\\n\}/)?.[0] || "";
  assert.ok(entryRenderer.length > 0);
  assert.doesNotMatch(entryRenderer, /JSON\.stringify/);
  assert.match(renderer, /addEventListener\("toggle", event => \{/);
  assert.match(renderer, /pre\.textContent = JSON\.stringify\(raw, null, 2\)/);
});
