"use strict";

const net = require("node:net");

function createTelemetryReceiver(options = {}) {
  const host = options.host || "127.0.0.1";
  const port = Number.isInteger(Number(options.port)) ? Number(options.port) : 8766;
  const maxLineBytes = Math.max(1024, Number(options.maxLineBytes) || 2 * 1024 * 1024);
  const netApi = options.net || net;
  const onMessage = typeof options.onMessage === "function" ? options.onMessage : () => {};
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const clients = new Set();

  function report(error) {
    try {
      onError(error);
    } catch {
      // Diagnostics must not interrupt the receiver.
    }
  }

  const server = netApi.createServer(socket => {
    clients.add(socket);
    socket.once("close", () => clients.delete(socket));
    socket.setEncoding("utf8");
    let pending = "";

    socket.on("data", chunk => {
      pending += chunk;
      let boundary;
      while ((boundary = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, boundary);
        pending = pending.slice(boundary + 1);
        if (!line.trim()) continue;
        if (Buffer.byteLength(line, "utf8") > maxLineBytes) {
          report(new Error("Rejected oversized Dashboard telemetry record."));
          socket.destroy();
          return;
        }
        try {
          const record = JSON.parse(line);
          onMessage(record);
        } catch (error) {
          report(new Error("Rejected invalid Dashboard telemetry JSON: " + error.message));
        }
      }

      if (Buffer.byteLength(pending, "utf8") > maxLineBytes) {
        report(new Error("Rejected oversized incomplete Dashboard telemetry record."));
        pending = "";
        socket.destroy();
      }
    });

    socket.on("error", report);
  });

  server.on("error", report);

  function listen() {
    return new Promise((resolve, reject) => {
      const onListening = () => {
        server.removeListener("error", onListenError);
        resolve(server.address());
      };
      const onListenError = error => {
        server.removeListener("listening", onListening);
        reject(error);
      };
      server.once("listening", onListening);
      server.once("error", onListenError);
      try {
        server.listen(port, host);
      } catch (error) {
        server.removeListener("listening", onListening);
        server.removeListener("error", onListenError);
        reject(error);
      }
    });
  }

  function close() {
    for (const socket of clients) socket.destroy();
    if (!server.listening) return Promise.resolve();
    return new Promise(resolve => server.close(() => resolve()));
  }

  return { listen, close, address: () => server.address() };
}

module.exports = { createTelemetryReceiver };
