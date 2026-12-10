"use strict";

const PREFIX = "MINEBRAIN_DASHBOARD:";

function emit(event) {
  try {
    process.stdout.write(`${PREFIX}${JSON.stringify(event)}\n`);
  } catch {
    // Telemetry must never interrupt the body agent.
  }
}

module.exports = { PREFIX, emit };
