"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTelemetryBuffer } = require("../lib/telemetry-buffer");

async function temporaryArchive() {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "minebrain-dashboard-"));
  return {
    directory,
    filePath: path.join(directory, "activity", "activity.ndjson"),
    cleanup: () => fs.promises.rm(directory, { recursive: true, force: true })
  };
}

test("buffers records into one asynchronous archive append", async () => {
  const temp = await temporaryArchive();
  let appendCalls = 0;
  const fsPromises = {
    mkdir: (...args) => fs.promises.mkdir(...args),
    appendFile: async (...args) => {
      appendCalls += 1;
      return fs.promises.appendFile(...args);
    }
  };
  const writer = createTelemetryBuffer({
    filePath: temp.filePath,
    fsPromises,
    maxBatchSize: 50,
    flushIntervalMs: 10000
  });

  try {
    for (let id = 1; id <= 20; id += 1) {
      assert.equal(writer.enqueue({ id }), true);
    }
    await writer.close();

    const rows = (await fs.promises.readFile(temp.filePath, "utf8"))
      .trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.equal(appendCalls, 1);
    assert.deepEqual(rows.map(row => row.id), Array.from({ length: 20 }, (_, index) => index + 1));
    assert.equal(writer.pendingCount, 0);
  } finally {
    await temp.cleanup();
  }
});

test("preserves order across multiple batches and flushes on close", async () => {
  const temp = await temporaryArchive();
  const writer = createTelemetryBuffer({
    filePath: temp.filePath,
    maxBatchSize: 2,
    flushIntervalMs: 10000
  });

  try {
    for (let id = 1; id <= 7; id += 1) writer.enqueue({ id });
    await writer.close();

    const rows = (await fs.promises.readFile(temp.filePath, "utf8"))
      .trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(rows.map(row => row.id), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(writer.pendingCount, 0);
    assert.equal(writer.enqueue({ id: 8 }), false);
  } finally {
    await temp.cleanup();
  }
});

test("bounds queued records and reports dropped records", async () => {
  const temp = await temporaryArchive();
  let dropReport = null;
  let releaseWrite;
  const writeGate = new Promise(resolve => { releaseWrite = resolve; });
  const writer = createTelemetryBuffer({
    filePath: temp.filePath,
    maxBatchSize: 10,
    maxQueueSize: 2,
    fsPromises: {
      mkdir: (...args) => fs.promises.mkdir(...args),
      appendFile: async (...args) => {
        await writeGate;
        return fs.promises.appendFile(...args);
      }
    },
    onDrop: (count, total) => { dropReport = { count, total }; }
  });

  try {
    writer.enqueue({ id: 1 });
    writer.enqueue({ id: 2 });
    writer.enqueue({ id: 3 });
    assert.deepEqual(dropReport, { count: 1, total: 1 });
    assert.equal(writer.pendingCount, 2);
    const closing = writer.close();
    releaseWrite();
    await closing;
    const rows = (await fs.promises.readFile(temp.filePath, "utf8"))
      .trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(rows.map(row => row.id), [2, 3]);
  } finally {
    await temp.cleanup();
  }
});
