"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { derive } = require("../mind-state");
const now = Date.parse("2026-12-30T03:00:00.000Z");
function telemetry(eventType, data, offsetMs = 0, recordType = "event") {
  return {
    kind: "telemetry",
    timestamp: new Date(now + offsetMs).toISOString(),
    data: { eventType, recordType, timestamp: new Date(now + offsetMs).toISOString(), data: data || {} }
  };
}
test("does not invent emotion values without telemetry", () => {
  const mind = derive([], now);
  assert.equal(mind.available, false);
  assert.equal(mind.dominant, null);
  assert.equal(mind.emotions.every(item => item.value === null), true);
});
test("hostile detection and low health increase the caution estimate", () => {
  const mind = derive([
    telemetry("observation", { health: 6, hunger: 11, navigation: { hostile_count: 1, nearest_hostile: { name: "zombie", distance: 2.5 } }, nearby_entities: [{ name: "zombie", hostile: true, distance: 2.5 }] }, 0, "snapshot"),
    telemetry("entity_entered_range", { entity: { name: "zombie", hostile: true, distance: 2.5 } }, -1000),
    telemetry("health_decreased", { previous: 12, current: 6 }, -2000)
  ], now);
  const caution = mind.emotions.find(item => item.id === "caution");
  assert.ok(caution.value >= 70);
  assert.equal(mind.nearbyHostiles, 1);
  assert.match(caution.reason, /zombie/);
});
test("verified dirt placement contributes to curiosity and satisfaction", () => {
  const mind = derive([
    telemetry("block_place_started", { item_name: "dirt", intent: "mark_exploration_route" }, -3000),
    telemetry("block_place_verified", { item_name: "dirt", intent: "mark_exploration_route" }, -2000),
    telemetry("block_autonomy_action_finished", { success: true, action: "place_marker" }, -1000)
  ], now);
  assert.ok(mind.emotions.find(item => item.id === "curiosity").value > 12);
  assert.ok(mind.emotions.find(item => item.id === "satisfaction").value > 5);
  assert.ok(mind.history.some(item => /Block placement verified/.test(item.title)));
});
test("rejected and failed actions increase the frustration estimate", () => {
  const mind = derive([
    telemetry("action_rejected", { action_name: "forward", reason: "not_allowlisted" }, -3000),
    telemetry("block_place_failed", { message: "Placement failed" }, -2000),
    telemetry("interaction_failed", { reason: "target unavailable" }, -1000)
  ], now);
  assert.ok(mind.emotions.find(item => item.id === "frustration").value >= 50);
  assert.ok(mind.history.some(item => item.emotion === "Frustration"));
});
test("ignores telemetry older than the live five-minute window", () => {
  const mind = derive([telemetry("death", {}, -6 * 60 * 1000)], now);
  assert.equal(mind.available, false);
});
test("ordinary Dashboard process logs do not count as emotion telemetry", () => {
  const mind = derive([
    { kind: "log", timestamp: new Date(now).toISOString(), data: { source: "body", message: "Body process started", level: "info" } }
  ], now);
  assert.equal(mind.available, false);
  assert.equal(mind.dominant, null);
});
