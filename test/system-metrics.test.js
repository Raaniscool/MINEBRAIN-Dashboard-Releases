"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getSystemMetrics } = require("../lib/system-metrics");

test("returns sensible local system metrics", () => {
  const first = getSystemMetrics();
  const second = getSystemMetrics();
  assert.ok(first.memoryTotalBytes > 0);
  assert.ok(first.memoryUsedBytes >= 0);
  assert.ok(first.memoryUsedPercent >= 0 && first.memoryUsedPercent <= 100);
  assert.ok(first.cpuCores > 0);
  assert.ok(second.cpuPercent === null || (second.cpuPercent >= 0 && second.cpuPercent <= 100));
});
