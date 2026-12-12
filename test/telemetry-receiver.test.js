"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { createTelemetryReceiver } = require("../lib/telemetry-receiver");

test("receives newline-delimited telemetry records and parses split packets", async () => {
  const records = [];
  const errors = [];
  const receiver = createTelemetryReceiver({
    port: 0,
    onMessage: record => records.push(record),
    onError: error => errors.push(error)
  });
  const address = await receiver.listen();
  const client = net.createConnection({ host: "127.0.0.1", port: address.port });
  await new Promise((resolve, reject) => {
    client.once("connect", resolve);
    client.once("error", reject);
  });

  try {
    const payload = JSON.stringify({
      type: "event",
      payload: {
        event_type: "inventory_snapshot",
        data: { slots: [{ slot: 0, item: { name: "oak_log", count: 3 } }] }
      }
    }) + "\n";
    client.write(payload.slice(0, 30));
    client.write(payload.slice(30));

    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Telemetry record was not received.")), 2000);
      const poll = setInterval(() => {
        if (records.length) {
          clearTimeout(deadline);
          clearInterval(poll);
          resolve();
        }
      }, 10);
    });

    assert.equal(records.length, 1);
    assert.equal(records[0].payload.event_type, "inventory_snapshot");
    assert.equal(records[0].payload.data.slots[0].item.name, "oak_log");
    assert.equal(errors.length, 0);
  } finally {
    client.destroy();
    await receiver.close();
  }
});

test("rejects malformed telemetry without crashing the receiver", async () => {
  const errors = [];
  const receiver = createTelemetryReceiver({ port: 0, onError: error => errors.push(error) });
  const address = await receiver.listen();
  const client = net.createConnection({ host: "127.0.0.1", port: address.port });
  await new Promise((resolve, reject) => {
    client.once("connect", resolve);
    client.once("error", reject);
  });

  try {
    client.write("{not-json}\n");
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /invalid Dashboard telemetry JSON/i);
  } finally {
    client.destroy();
    await receiver.close();
  }
});

test("closes active body connections when Dashboard shuts down", async () => {
  const receiver = createTelemetryReceiver({ port: 0 });
  const address = await receiver.listen();
  const client = net.createConnection({ host: "127.0.0.1", port: address.port });
  await new Promise((resolve, reject) => {
    client.once("connect", resolve);
    client.once("error", reject);
  });

  try {
    await receiver.close();
    if (!client.destroyed) await new Promise(resolve => client.once("close", resolve));
    assert.equal(client.destroyed, true);
  } finally {
    client.destroy();
  }
});

