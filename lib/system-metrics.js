"use strict";

const os = require("node:os");

let lastCpuSample = null;

function cpuTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const times = cpu.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total, cores: cpus.length };
}

function getSystemMetrics() {
  const sample = cpuTotals();
  let cpuPercent = null;
  if (lastCpuSample) {
    const totalDelta = sample.total - lastCpuSample.total;
    const idleDelta = sample.idle - lastCpuSample.idle;
    if (totalDelta > 0) cpuPercent = Math.round((1 - idleDelta / totalDelta) * 1000) / 10;
  }
  lastCpuSample = sample;
  const totalMemory = os.totalmem();
  const freeMemory = os.freemem();
  const usedMemory = totalMemory - freeMemory;
  return {
    cpuPercent,
    cpuCores: sample.cores,
    memoryTotalBytes: totalMemory,
    memoryUsedBytes: usedMemory,
    memoryFreeBytes: freeMemory,
    memoryUsedPercent: Math.round((usedMemory / totalMemory) * 1000) / 10,
    uptimeSeconds: os.uptime(),
    platform: os.platform(),
    release: os.release(),
    hostname: os.hostname()
  };
}

module.exports = { getSystemMetrics };
