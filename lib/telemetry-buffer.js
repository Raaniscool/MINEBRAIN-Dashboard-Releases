"use strict";

const fs = require("node:fs");
const path = require("node:path");

function createTelemetryBuffer(options = {}) {
  const filePath = options.filePath;
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError("filePath is required.");
  }

  const fsPromises = options.fsPromises || fs.promises;
  const flushIntervalMs = Math.max(25, Number(options.flushIntervalMs) || 250);
  const maxBatchSize = Math.max(1, Number(options.maxBatchSize) || 64);
  const maxQueueSize = Math.max(maxBatchSize, Number(options.maxQueueSize) || 20000);
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const onDrop = typeof options.onDrop === "function" ? options.onDrop : () => {};

  let queue = [];
  let timer = null;
  let flushPromise = null;
  let inFlightCount = 0;
  let closed = false;
  let totalDropped = 0;

  function report(callback, ...args) {
    try {
      callback(...args);
    } catch {
      // Error reporting must not break telemetry collection.
    }
  }

  function scheduleFlush() {
    if (closed || timer || !queue.length) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, flushIntervalMs);
    if (typeof timer.unref === "function") timer.unref();
  }

  function flush() {
    if (flushPromise) return flushPromise;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!queue.length) return Promise.resolve();

    const batch = queue;
    queue = [];
    inFlightCount = batch.length;

    flushPromise = (async () => {
      try {
        await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
        await fsPromises.appendFile(filePath, batch.join(""), "utf8");
      } catch (error) {
        report(onError, error, batch.length);
      } finally {
        inFlightCount = 0;
        flushPromise = null;
        if (queue.length >= maxBatchSize) {
          void flush();
        } else {
          scheduleFlush();
        }
      }
    })();

    return flushPromise;
  }

  function enqueue(record) {
    if (closed) return false;

    let serialized;
    try {
      serialized = JSON.stringify(record) + "\n";
    } catch (error) {
      report(onError, error, 1);
      return false;
    }

    queue.push(serialized);
    if (queue.length > maxQueueSize) {
      const dropped = queue.length - maxQueueSize;
      queue.splice(0, dropped);
      totalDropped += dropped;
      report(onDrop, dropped, totalDropped);
    }

    if (queue.length >= maxBatchSize) {
      void flush();
    } else {
      scheduleFlush();
    }
    return true;
  }

  async function close() {
    closed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    while (flushPromise || queue.length) {
      if (flushPromise) await flushPromise;
      else await flush();
    }
  }

  return {
    enqueue,
    flush,
    close,
    get pendingCount() {
      return queue.length + inFlightCount;
    },
    get totalDropped() {
      return totalDropped;
    }
  };
}

module.exports = { createTelemetryBuffer };
