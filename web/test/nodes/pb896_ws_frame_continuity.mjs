// PB-896: save/load and reconnect state continuity - the wire guards of ws.mjs, graded where they
// are NOT yet graded. The card's sweep named saves, reload and reconnect persistence; the survey
// below found the save-slot layer, the restart/grace/drain contracts, the rejoin-board freshness
// and the 64-bit length header all heavily pinned already, and one surface left open: the guards
// around every frame that carries state and orders across a (re)connect - the 16-bit length form,
// fragmented-message reassembly, the peer buffer cap, the oversized-length refusal, the ping echo,
// and end-to-end delivery over a real socket. This node grades exactly those.
//
// Verify-first (the card's rule) - what this ground is NOT, cited instead of re-pinned:
//   ws_heartbeat           the server's own ping cadence and the production cap under 20 s, and the
//                          64-bit length FORM of a 70 KB frame as written bytes (frame[1], the
//                          length word). This node grades the frames the heartbeat never touches:
//                          the 16-bit form, delivery across a real socket, and the read-path guards.
//   ws_takeover            the second socket replaces the first, close 4001, the older tab does not
//                          reconnect-cycle.
//   reconnect              the page's reconnect policy: schedule, timeout, budget, simulated drops.
//   session_reload         a reload with a valid cookie lands in the same room and the same seat.
//   pb134_clock_seat       a rejoin restores the seat, leaves the clock held, carries the routes
//                          queued before the drop; a dropped socket clears that seat's hold.
//   pb199_endgame          a reload rewrites no end note, result, clock or log line.
//   pb716_crash_reload     every completed round survives SIGKILL (the store's durability).
//   pb809_idle_hold        a restored deploy-drained room (resume spent, no window) is never held;
//                          an idle room is.
//   t034_absence           grace windows survive a restart with their ORIGINAL deadlines; a rejoin
//                          closes the window it walked back into.
//   pb205 / pb326 / pb872  the save-slot layer: named slots, the overwrite refusal, the resume
//                          rules, the seat binding, the slot body IS packMatch's output.
//   pb810_save_throttle    a held room whose row would not change is not written.
//   pb582_steel_removed    a retired resource kind is dropped at the load boundary.
//   pb741_packmatch_roundtrip  the pack/unpack round trip through the store's own encoding.
//   view_deltas            the full/delta frame discipline (FULL_EVERY, clock and mass-move breaks).
//
// Arms:
//   (p896-frame-small)     a payload under 126 bytes leaves with the 7-bit length form, and 125 is
//                          still the 7-bit form.
//   (p896-frame-126)       126, 1000 and 65535 bytes leave with the 16-bit length form: the length
//                          word is written in full and the payload arrives whole.
//   (p896-frame-127)       65536 and 70000 bytes leave with the 64-bit length form: the length is
//                          written in full (high word zero) and the payload arrives whole. The
//                          written-header shape is ws_heartbeat's; this arm adds the payload's
//                          own round trip at both boundaries.
//   (p896-fragment)        a fragmented order is delivered whole, once; a continuation without an
//                          opener is ignored; a fragmented BINARY message is not an order.
//   (p896-buffer-cap)      a peer buffer over 1 MB closes the connection, and the close carries
//                          code 1009 on the wire.
//   (p896-length-reject)   a 64-bit length with a high word is refused with code 1009, and a
//                          well-formed 64-bit frame from a peer is still read.
//   (p896-ping-echo)       a ping is answered with its OWN payload, and a pong writes nothing.
//   (p896-wire-state)      end to end over a real socket: a 70 KB state frame crosses whole and
//                          parses on the far side, and a masked fragmented order from a browser
//                          arrives whole, once.
//
// The port's own rules, marked here so no leg has to guess them (no ledger row is minted - the
// 1990 exe had no network transport, so every contract in this node is the port's own, the same
// standing the existing ws guards carry, none of which mints a row either):
//   * RFC 6455 framing (the length forms, fragmentation, the ping/pong echo) is the port's rule:
//     there is no exe counterpart to grade against, and the arms grade the framing the port ships.
//   * The 1 MB peer-buffer cap and the 1009 refusals are the port's own load guards (PB-605's
//     refusal-path ownership is ws.mjs's stated reason for them); the arms grade them as the
//     port's rule, not as a scenario the manual names.
//
// What breaks if this is removed: a state frame of 126..65535 bytes leaves mis-framed or vanishes
// (the silent drop the live build showed was the 64 KB class - ws_heartbeat pins that class's
// header, nothing pins the 16-bit class beside it); a fragmented order is half-parsed and dropped,
// so a page whose move crossed the wire in two frames loses the move with no error; a peer that
// floods an incomplete frame grows the buffer without bound until the process dies and every live
// room with it; an oversized length word is accepted as a small frame's length; and none of these
// is proven to DELIVER - the wire arm is the one that reads the bytes back on the far side of a
// real socket, which is the only proof a reconnecting page ever gets.
//
// Mutants that must red this file: web/test/mutants/pb896_ws_frame_mutants.py
//
// HEREMETIC ON PURPOSE, like pb895: the mutant battery runs this node through _only.mjs with an
// empty ctx, so the node reads no ctx. Every socket is the node's own (a fake socket for the
// frame arms, a loopback net server on an ephemeral port for the wire arm); nothing here touches
// the shared database, the real room store or a production port.
import { connect, createServer } from "node:net";

export const name = "pb896_ws_frame_continuity";

function fail(message) {
  throw new Error(message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": got " + a + ", wanted " + b);
}

function ok(label, value) {
  if (!value) fail(label);
}

// A socket that records instead of talking: Peer only ever calls on/write/end/destroy/resume.
function fakeSocket() {
  const handlers = {};
  const sock = {
    writes: [],
    ended: 0,
    on(name, fn) {
      (handlers[name] = handlers[name] || []).push(fn);
    },
    write(chunk) {
      sock.writes.push(Buffer.from(chunk));
      return true;
    },
    end() {
      sock.ended += 1;
    },
    destroy() {},
    resume() {},
  };
  sock.pump = (chunk) => {
    for (const fn of handlers.data || []) fn(chunk);
  };
  return sock;
}

// The close frame Peer.close(1009) must put on the wire: opcode 0x8, two bytes, 1009 big-endian.
const CLOSE_1009 = Buffer.from([0x88, 0x02, 0x03, 0xf1]);

function lastWrite(sock) {
  return sock.writes.length ? sock.writes[sock.writes.length - 1] : null;
}

export async function run() {
  const { Peer, acceptWebSocket } = await import("../../server/ws.mjs");

  // --- (p896-frame-small): the 7-bit form, and its boundary at 125 ------------------------------
  {
    const sock = fakeSocket();
    const peer = new Peer(sock);
    const small = { op: "room", round: 1 };
    const text = JSON.stringify(small);
    peer.send(small);
    eq("(p896-frame-small) a small state frame leaves as one write", sock.writes.length, 1);
    const frame = sock.writes[0];
    eq("(p896-frame-small) a small state frame carries the 7-bit length",
      [frame[0], frame[1], frame.readUInt8(2)], [0x81, text.length, text.charCodeAt(0)]);
    eq("(p896-frame-small) the small frame's payload arrives whole",
      frame.subarray(2).toString("utf8"), text);
    // 125 bytes is still the 7-bit form: the boundary belongs to the 16-bit arm.
    peer._frame(0x1, Buffer.alloc(125, 0x62));
    const at125 = sock.writes[1];
    eq("(p896-frame-small) a 125-byte payload is still the 7-bit form",
      [at125.length, at125[1]], [127, 125]);
    peer.close();
  }

  // --- (p896-frame-126): the 16-bit form at 126, mid-range and just under 64 KB -----------------
  {
    const sock = fakeSocket();
    const peer = new Peer(sock);
    for (const n of [126, 1000, 65535]) {
      const before = sock.writes.length;
      peer._frame(0x1, Buffer.alloc(n, 0x61));
      eq("(p896-frame-126) the " + n + "-byte frame left as one write", sock.writes.length, before + 1);
      const frame = sock.writes[sock.writes.length - 1];
      eq("(p896-frame-126) the " + n + "-byte frame carries the 16-bit length",
        [frame[0], frame[1], frame.readUInt16BE(2)], [0x81, 126, n]);
      eq("(p896-frame-126) the " + n + "-byte frame's payload arrives whole",
        [frame.length, frame.subarray(4).every((byte) => byte === 0x61)], [4 + n, true]);
    }
    // The label the M-1 red must carry, spelled out for the 1000-byte case above.
    peer.close();
  }

  // --- (p896-frame-127): the 64-bit form at both boundaries, payload included --------------------
  {
    const sock = fakeSocket();
    const peer = new Peer(sock);
    for (const n of [65536, 70000]) {
      peer._frame(0x1, Buffer.alloc(n, 0x63));
      const frame = sock.writes[sock.writes.length - 1];
      eq("(p896-frame-127) the " + n + "-byte frame carries the 64-bit length",
        [frame[0], frame[1], frame.readUInt32BE(2), frame.readUInt32BE(6)], [0x81, 127, 0, n]);
      eq("(p896-frame-127) the " + n + "-byte frame's payload arrives whole",
        [frame.length, frame.subarray(10).every((byte) => byte === 0x63)], [10 + n, true]);
    }
    peer.close();
  }

  // --- (p896-fragment): a fragmented order is delivered whole, once ------------------------------
  {
    const sock = fakeSocket();
    const peer = new Peer(sock);
    const got = [];
    peer.ontext = (text) => got.push(text);
    const order = JSON.stringify({ op: "hold", seat: "blue" });
    const half = Math.ceil(order.length / 2);
    // fin=0, opcode 0x1 opens; fin=1, opcode 0x0 continues (both unmasked - a server reading a
    // browser's masked frames exercises the same reassembly one layer up).
    sock.pump(Buffer.concat([Buffer.from([0x01, half]), Buffer.from(order.slice(0, half))]));
    eq("(p896-fragment) an opener alone is not yet an order", got.length, 0);
    sock.pump(Buffer.concat([Buffer.from([0x80, order.length - half]), Buffer.from(order.slice(half))]));
    eq("(p896-fragment) a fragmented order is delivered whole, once", got, [order]);
    // A continuation with no opener is ignored, not concatenated onto nothing.
    const stray = fakeSocket();
    const strayPeer = new Peer(stray);
    const strayGot = [];
    strayPeer.ontext = (text) => strayGot.push(text);
    stray.pump(Buffer.concat([Buffer.from([0x80, 3]), Buffer.from("xyz")]));
    eq("(p896-fragment) a continuation without an opener is ignored", strayGot.length, 0);
    // A fragmented BINARY message (opcode 0x2) is not an order: ontext stays silent.
    const bin = fakeSocket();
    const binPeer = new Peer(bin);
    const binGot = [];
    binPeer.ontext = (text) => binGot.push(text);
    bin.pump(Buffer.concat([Buffer.from([0x02, 2]), Buffer.from("ab")]));
    bin.pump(Buffer.concat([Buffer.from([0x80, 2]), Buffer.from("cd")]));
    eq("(p896-fragment) a fragmented binary message is not an order", binGot.length, 0);
    peer.close();
    strayPeer.close();
    binPeer.close();
  }

  // --- (p896-buffer-cap): a peer buffer over 1 MB closes the connection with 1009 ----------------
  {
    const sock = fakeSocket();
    const peer = new Peer(sock);
    // The cap check runs before the parse loop, so the flood's opcodes do not matter: it is the
    // SIZE that closes. One chunk over the cap is the shape a flooding peer produces.
    const silenced = console.error;
    console.error = () => {};
    try {
      sock.pump(Buffer.alloc(1024 * 1024 + 16, 0x41));
    } finally {
      console.error = silenced;
    }
    ok("(p896-buffer-cap) a peer buffer over 1 MB closes the connection", sock.ended === 1);
    eq("(p896-buffer-cap) the cap's close carries code 1009", lastWrite(sock), CLOSE_1009);
  }

  // --- (p896-length-reject): an oversized length word is refused, a well-formed one is read ------
  {
    const sock = fakeSocket();
    const peer = new Peer(sock);
    const got = [];
    peer.ontext = (text) => got.push(text);
    // 127 form with high word 1: a length of 2^32+16 bytes. Refused, not waited for.
    sock.pump(Buffer.from([0x81, 127, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x10]));
    ok("(p896-length-reject) a 64-bit length with a high word is refused", sock.ended === 1);
    eq("(p896-length-reject) the refusal carries code 1009", lastWrite(sock), CLOSE_1009);
    eq("(p896-length-reject) the refused frame became no order", got.length, 0);
    peer.close();
    // A well-formed 64-bit frame from a peer is read like any other.
    const good = fakeSocket();
    const goodPeer = new Peer(good);
    const goodGot = [];
    goodPeer.ontext = (text) => goodGot.push(text);
    const order = JSON.stringify({ op: "sync" });
    good.pump(Buffer.concat([
      Buffer.from([0x81, 127, 0, 0, 0, 0, 0, 0, 0, order.length]),
      Buffer.from(order),
    ]));
    eq("(p896-length-reject) a well-formed 64-bit frame is still read", goodGot, [order]);
    goodPeer.close();
  }

  // --- (p896-ping-echo): a ping is answered with its own payload; a pong writes nothing ----------
  {
    const sock = fakeSocket();
    const peer = new Peer(sock);
    sock.pump(Buffer.concat([Buffer.from([0x89, 5]), Buffer.from("ping!")]));
    eq("(p896-ping-echo) a ping is answered with one frame", sock.writes.length, 1);
    const pong = sock.writes[0];
    eq("(p896-ping-echo) a ping is answered with its own payload",
      [pong[0], pong[1], pong.subarray(2).toString("utf8")], [0x8a, 5, "ping!"]);
    sock.pump(Buffer.concat([Buffer.from([0x8a, 3]), Buffer.from("xyz")]));
    eq("(p896-ping-echo) a pong writes nothing", sock.writes.length, 1);
    peer.close();
  }

  // --- (p896-wire-state): the far side reads the bytes back, on a real socket --------------------
  {
    const sockets = [];
    const peers = [];
    const orders = [];
    const server = createServer((socket) => {
      sockets.push(socket);
      let head = Buffer.alloc(0);
      let handed = false;
      socket.on("data", (chunk) => {
        head = Buffer.concat([head, chunk]);
        if (handed || !head.includes("\r\n\r\n")) return;
        handed = true;
        acceptWebSocket(
          { headers: { upgrade: "websocket", "sec-websocket-key": "dGhlIHNsbXBsZSBub25jZQ==" } },
          socket,
          (peer) => {
            peers.push(peer);
            peer.ontext = (text) => orders.push(text);
            // The state a reconnecting page is given: a full room frame over 64 KB.
            peer.send({ op: "room", round: 42, blob: "x".repeat(70000) });
          },
        );
      });
      socket.on("error", () => {});
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = server.address().port;

    const client = connect(port, "127.0.0.1");
    sockets.push(client);
    const seen = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(
        "(p896-wire-state) the wire arm did not complete within 5 s")), 5000);
      let buf = Buffer.alloc(0);
      let upgraded = false;
      let parsed = false;
      client.on("error", reject);
      client.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (!upgraded) {
          const cut = buf.indexOf("\r\n\r\n");
          if (cut < 0) return;
          upgraded = true;
          buf = buf.subarray(cut + 4);
        }
        if (parsed) return;
        // One 127-form frame: high word, low word, payload.
        if (buf.length < 10) return;
        if (buf[1] !== 127) {
          clearTimeout(timer);
          reject(new Error("(p896-wire-state) the 70 KB state frame did not take the 64-bit form: length code " + buf[1]));
          return;
        }
        const high = buf.readUInt32BE(2);
        const low = buf.readUInt32BE(6);
        if (buf.length < 10 + low) return;
        const payload = buf.subarray(10, 10 + low).toString("utf8");
        let state = null;
        try {
          state = JSON.parse(payload);
        } catch (err) {
          clearTimeout(timer);
          reject(new Error("(p896-wire-state) the state frame did not parse on the far side: " + err.message));
          return;
        }
        parsed = true;
        if (high !== 0 || state.round !== 42 || !state.blob || state.blob.length !== 70000) {
          clearTimeout(timer);
          reject(new Error("(p896-wire-state) the far side read high=" + high + " round=" + state.round
            + " blob=" + (state.blob ? state.blob.length : "none")));
          return;
        }
        // The other direction: a MASKED, FRAGMENTED order, the shape a browser page produces when
        // its move crosses the wire in two frames.
        const order = JSON.stringify({ op: "hold", seat: "blue" });
        const bytes = Buffer.from(order);
        // Each frame carries its OWN masking key, cycling from that frame's first payload byte.
        const mask1 = Buffer.from([0x11, 0x22, 0x33, 0x44]);
        const mask2 = Buffer.from([0x55, 0x66, 0x77, 0x88]);
        const half = Math.ceil(bytes.length / 2);
        const xored = (part, mask) => {
          const copy = Buffer.from(part);
          for (let i = 0; i < copy.length; i++) copy[i] ^= mask[i % 4];
          return copy;
        };
        client.write(Buffer.concat([
          Buffer.from([0x01, 0x80 | half]), mask1, xored(bytes.subarray(0, half), mask1),
          Buffer.from([0x80, 0x80 | (bytes.length - half)]), mask2, xored(bytes.subarray(half), mask2),
        ]));
        // The reassembly is the server's; give it a beat, then read its collector.
        setTimeout(() => {
          clearTimeout(timer);
          resolve({ state, order, orders: orders.slice() });
        }, 200);
      });
      client.write(
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        + "Sec-WebSocket-Key: dGhlIHNsbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      );
    });
    ok("(p896-wire-state) a 70 KB state frame crosses a real socket whole",
      seen.state.blob.length === 70000 && seen.state.round === 42);
    ok("(p896-wire-state) the rejoined page parses the state it was sent", seen.state.op === "room");
    eq("(p896-wire-state) a masked fragmented order arrives whole, once", seen.orders, [seen.order]);

    for (const socket of sockets) {
      try { socket.destroy(); } catch { /* already gone */ }
    }
    await new Promise((resolve) => server.close(resolve));
  }

  console.log("pb896_ws_frame_continuity: 7-bit/16-bit/64-bit forms, fragments, the 1 MB cap, the "
    + "length refusal, the ping echo, and end-to-end delivery all graded");
}