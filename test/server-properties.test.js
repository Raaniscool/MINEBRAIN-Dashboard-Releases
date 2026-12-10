"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseProperties } = require("../lib/server-properties");

test("parses comments, separators, and common properties", () => {
  const parsed = parseProperties("# comment\nmotd=My Server\nmax-players:24\nwhite-list = true\n");
  assert.equal(parsed.motd, "My Server");
  assert.equal(parsed["max-players"], "24");
  assert.equal(parsed["white-list"], "true");
});

test("updates only allowlisted properties and preserves comments", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { updatePropertiesFile } = require("../lib/server-properties");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "minebrain-properties-"));
  try {
    fs.writeFileSync(path.join(dir, "server.properties"), "# keep this comment\ndifficulty=normal\nmax-players=20\n", "utf8");
    const values = updatePropertiesFile(dir, { difficulty: "hard", "max-players": "30" });
    const content = fs.readFileSync(path.join(dir, "server.properties"), "utf8");
    assert.match(content, /^# keep this comment/m);
    assert.equal(values.difficulty, "hard");
    assert.equal(values["max-players"], "30");
    assert.throws(() => updatePropertiesFile(dir, { "enable-rcon": "true" }), /cannot be edited/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
