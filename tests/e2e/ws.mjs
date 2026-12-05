// A small WebSocket client for the live legs: one upgrade over http/https with a Cookie header,
// text frames in and out. Node's built-in WebSocket takes no request headers, and every leg here
// signs in with a session cookie, so the handshake is done by hand.
//
// usage:
//   import { connectWebSocket } from "./ws.mjs";
//   const peer = await connectWebSocket("https://host", "openchq_session=...");
//   peer.send({ op: "invite", user: "Name", era: "1942", side: "blue" });
//   const frame = await peer.waitFor((m) => m.op === "invite", 8000);
//   peer.close();

import http from "node:http";
import https from "node:https";
import { randomBytes } from "node:crypto";

function frameBytes(opcode, data) {
  const mask = randomBytes(4);
  const len = data.length;
  let head;
  if (len < 126) {
    head = Buffer.from([0x80 | opcode, 0x80 | len]);
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 0x80 | 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.from(data);
  for (let i = 0; i < masked.length; i += 1) masked[i] ^= mask[i % 4];
  return Buffer.concat([head, mask, masked]);
}

export function connectWebSocket(base, cookie, label = "sock") {
  const url = new URL(base);
  const secure = url.protocol === "https:";
  const lib = secure ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      hostname: url.hostname,
      port: url.port || (secure ? 443 : 80),
      path: "/ws",
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": randomBytes(16).toString("base64"),
        ...(cookie ? { cookie } : {}),
      },
    });
    // `head` is whatever arrived with the 101 - the server writes its welcome frame the moment it
    // accepts, and Node hands those bytes here rather than re-emitting them as a `data` event.
    // Dropping them loses the welcome and the leg then waits out a timeout with a connected socket.
    req.on("upgrade", (res, socket, head) => {
      const frames = [];
      const listeners = [];
      const peer = {
        label,
        socket,
        frames,
        closed: false,
        send(obj) {
          if (peer.closed) return false;
          socket.write(frameBytes(0x1, Buffer.from(JSON.stringify(obj))));
          return true;
        },
        close() {
          if (peer.closed) return;
          peer.closed = true;
          try { socket.end(); } catch { /* already gone */ }
        },
        async waitFor(predicate, ms = 8000, from = 0) {
          const deadline = Date.now() + ms;
          for (;;) {
            const found = frames.slice(from).find(predicate);
            if (found) return found;
            if (Date.now() > deadline) return null;
            await new Promise((r) => setTimeout(r, 40));
          }
        },
        onFrame(fn) { listeners.push(fn); },
      };
      let buf = Buffer.alloc(0);
      const feed = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        for (;;) {
          if (buf.length < 2) break;
          const opcode = buf[0] & 0x0f;
          let len = buf[1] & 0x7f;
          let off = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            off = 4;
          } else if (len === 127) {
            if (buf.length < 10) return;
            len = Number(buf.readBigUInt64BE(2));
            off = 10;
          }
          if (buf.length < off + len) return;
          const data = buf.subarray(off, off + len);
          buf = buf.subarray(off + len);
          if (opcode === 0x1) {
            let message;
            try { message = JSON.parse(data.toString()); } catch { message = { op: "_raw", text: data.toString() }; }
            frames.push(message);
            for (const fn of listeners) fn(message);
          } else if (opcode === 0x8) {
            frames.push({ op: "_close" });
            peer.close();
          }
        }
      };
      socket.on("data", feed);
      if (head && head.length) feed(head);
      socket.on("error", () => { peer.closed = true; });
      socket.on("close", () => { peer.closed = true; });
      resolve(peer);
    });
    req.on("response", (res) => reject(new Error(label + ": upgrade refused (HTTP " + res.statusCode + ")")));
    req.on("error", reject);
    req.end();
  });
}
