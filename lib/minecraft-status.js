"use strict";

const net = require("node:net");

function encodeVarInt(value) {
  let remaining = value >>> 0;
  const bytes = [];
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining !== 0);
  return Buffer.from(bytes);
}

function decodeVarInt(buffer, offset = 0) {
  let value = 0;
  let position = offset;
  let count = 0;
  while (position < buffer.length) {
    const byte = buffer[position++];
    value |= (byte & 0x7f) << (7 * count);
    count += 1;
    if (count > 5) throw new Error("Invalid VarInt: exceeds five bytes");
    if ((byte & 0x80) === 0) return { value: value >>> 0, bytes: count };
  }
  return null;
}

function encodeString(value) {
  const data = Buffer.from(String(value), "utf8");
  return Buffer.concat([encodeVarInt(data.length), data]);
}

function framePacket(payload) {
  return Buffer.concat([encodeVarInt(payload.length), payload]);
}

function parseStatusResponse(buffer) {
  const packetLength = decodeVarInt(buffer, 0);
  if (!packetLength) throw new Error("Incomplete status packet length");
  const packetStart = packetLength.bytes;
  if (buffer.length < packetStart + packetLength.value) throw new Error("Incomplete status packet");
  const packetId = decodeVarInt(buffer, packetStart);
  if (!packetId || packetId.value !== 0) throw new Error("Unexpected Minecraft status packet");
  const stringLength = decodeVarInt(buffer, packetStart + packetId.bytes);
  if (!stringLength) throw new Error("Incomplete Minecraft status JSON length");
  const jsonStart = packetStart + packetId.bytes + stringLength.bytes;
  const jsonEnd = jsonStart + stringLength.value;
  if (buffer.length < jsonEnd) throw new Error("Incomplete Minecraft status JSON");
  return JSON.parse(buffer.subarray(jsonStart, jsonEnd).toString("utf8"));
}

function pingMinecraft({ host = "127.0.0.1", port = 25565, timeoutMs = 1800 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let received = Buffer.alloc(0);
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };

    socket.setTimeout(timeoutMs, () => finish(new Error("Minecraft status ping timed out")));
    socket.once("error", error => finish(error));
    socket.once("connect", () => {
      const hostBuffer = encodeString(host);
      const handshake = Buffer.concat([
        encodeVarInt(0),
        encodeVarInt(0),
        hostBuffer,
        Buffer.from([(port >> 8) & 0xff, port & 0xff]),
        encodeVarInt(1)
      ]);
      const statusRequest = Buffer.from([1, 0]);
      socket.write(Buffer.concat([framePacket(handshake), statusRequest]));
    });
    socket.on("data", chunk => {
      received = Buffer.concat([received, chunk]);
      try {
        const status = parseStatusResponse(received);
        finish(null, {
          online: true,
          version: status.version && status.version.name ? status.version.name : "Unknown",
          protocol: status.version && Number.isFinite(status.version.protocol) ? status.version.protocol : null,
          playersOnline: status.players && Number.isFinite(status.players.online) ? status.players.online : 0,
          playersMax: status.players && Number.isFinite(status.players.max) ? status.players.max : 0,
          players: status.players && Array.isArray(status.players.sample)
            ? status.players.sample.map(player => String(player.name || "Unknown")).slice(0, 50)
            : [],
          motd: flattenMotd(status.description),
          favicon: typeof status.favicon === "string"
        });
      } catch (error) {
        if (!/Incomplete/.test(error.message)) finish(error);
      }
    });
  });
}

function flattenMotd(value) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  const ownText = typeof value.text === "string" ? value.text : "";
  const children = Array.isArray(value.extra) ? value.extra.map(flattenMotd) : [];
  return ownText + children.join("");
}

module.exports = { encodeVarInt, decodeVarInt, parseStatusResponse, pingMinecraft, flattenMotd };
