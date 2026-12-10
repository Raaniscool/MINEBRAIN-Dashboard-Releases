"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeVarInt, decodeVarInt, parseStatusResponse, flattenMotd } = require("../lib/minecraft-status");

function frame(payload) {
  return Buffer.concat([encodeVarInt(payload.length), payload]);
}

test("VarInt round-trips common Minecraft protocol values", () => {
  for (const value of [0, 1, 127, 128, 255, 25565, 2097151]) {
    const encoded = encodeVarInt(value);
    assert.equal(decodeVarInt(encoded).value, value);
  }
});

test("parses a Minecraft server status response", () => {
  const data = { version: { name: "1.21.11", protocol: 767 }, players: { max: 20, online: 2, sample: [{ name: "Alex" }, { name: "Sam" }] }, description: { text: "Test world" } };
  const json = Buffer.from(JSON.stringify(data));
  const response = Buffer.concat([encodeVarInt(0), encodeVarInt(json.length), json]);
  const parsed = parseStatusResponse(frame(response));
  assert.equal(parsed.version.name, "1.21.11");
  assert.equal(parsed.players.online, 2);
});

test("flattens a structured MOTD", () => {
  assert.equal(flattenMotd({ text: "Hello ", extra: [{ text: "world" }] }), "Hello world");
});
