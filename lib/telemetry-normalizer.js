"use strict";

function normalizeTelemetryEnvelope(event) {
  const envelope = event && typeof event === "object"
    ? event
    : { payload: { value: event } };
  const payload = envelope.payload && typeof envelope.payload === "object"
    ? envelope.payload
    : envelope;
  const recordType = String(envelope.type || "event");

  // Body-agent event envelopes keep event-specific details inside payload.data.
  // Snapshot records already use payload as the observation itself.
  const data = recordType === "event" &&
    payload.data &&
    typeof payload.data === "object"
    ? payload.data
    : payload;

  return {
    eventType: String(
      payload.event_type ||
      (recordType === "snapshot" ? "observation" : recordType)
    ),
    recordType,
    timestamp: envelope.timestamp || payload.timestamp || new Date().toISOString(),
    data,
    raw: envelope
  };
}

module.exports = { normalizeTelemetryEnvelope };
