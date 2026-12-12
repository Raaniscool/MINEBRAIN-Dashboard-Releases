"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeTelemetryEnvelope } = require("../lib/telemetry-normalizer");

test("unwraps body-agent event details for inventory rendering", () => {
  const inventory = {
    captured_at: "2026-12-12T07:00:00.000Z",
    slots: [{ slot: 9, item: { name: "dirt", count: 1 } }],
    totals: { dirt: 1 }
  };
  const envelope = {
    type: "event",
    payload: {
      event_type: "inventory_snapshot",
      timestamp: "2026-12-12T07:00:01.000Z",
      data: inventory
    }
  };

  const normalized = normalizeTelemetryEnvelope(envelope);

  assert.equal(normalized.eventType, "inventory_snapshot");
  assert.equal(normalized.recordType, "event");
  assert.equal(normalized.timestamp, envelope.payload.timestamp);
  assert.deepEqual(normalized.data, inventory);
  assert.deepEqual(normalized.data.slots, inventory.slots);
});

test("preserves observation snapshots without event-data unwrapping", () => {
  const observation = {
    observation_number: 17,
    player: { health: 20, hunger: 18 }
  };
  const normalized = normalizeTelemetryEnvelope({
    type: "snapshot",
    payload: observation
  });

  assert.equal(normalized.eventType, "observation");
  assert.equal(normalized.recordType, "snapshot");
  assert.deepEqual(normalized.data, observation);
});

test("keeps event payloads intact when no details object is supplied", () => {
  const payload = {
    event_type: "run_started",
    timestamp: "2026-12-12T07:00:02.000Z"
  };
  const normalized = normalizeTelemetryEnvelope({ type: "event", payload });

  assert.equal(normalized.eventType, "run_started");
  assert.deepEqual(normalized.data, payload);
});
