// pb611_coldwar_setup_buy — PB-611: the second human seat must have an army to take over.
//
// THE DEFECT (measured on the served 78c5de1, tests/e2e/pb607-capital-live.mjs): a 2023 room with
// two human seats carries ZERO red pieces in red's own seat frame after op:"sync", so the player
// who took the far side cannot move. 2023 places no opening pieces (match.mjs openingPieces), so
// the computer's only army is what it BUYS in the cold war's setup window - and the lobby skipped
// the whole bot pass while a peace was on (T-035), purchases included. A Solo to Two-Player
// handover therefore handed the second human an empty seat.
//
// THE PINS, all read from a SEAT'S OWN FRAME (what the page gets), never a server object:
//   a  2023 solo -> Solo to Two-Player: red's frame carries red's pieces, and the board the frame
//      is cut from carries the same number (a frame cannot invent or drop what the board holds);
//   b  plain two-human 2023 launch: each seat buys its own opening army and each frame carries its
//      own side (the human path never depended on the bot);
//   c  every era (1942, 1986, 2023, 9999): after the handover, red's frame carries red's pieces;
//   d  the cold war still issues no ORDER: no red piece carries a path and botActions holds no
//      order row while the peace is on (T-035 stays true - the setup pass buys and nothing else).
//
// The lobby writes rooms to SQLite, so OPENCHQ_WEB_DATA points at a throwaway directory BEFORE
// lobby.mjs is imported: a test must never touch the operator's room store.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb611_coldwar_setup_buy";

const ERAS = ["1942", "1986", "2023", "9999"];
const TICKS = 60;
const TICK_MS = 250;

function fakePeer() {
  const box = [];
  return {
    box,
    closed: false,
    send(message) { box.push(message); },
    close() { this.closed = true; },
    onclose: null,
  };
}

function lastRoom(peer) {
  const frames = peer.box.filter((m) => m && (m.op === "room" || m.op === "welcome") && m.room);
  return frames.length ? frames[frames.length - 1].room : null;
}

function ownOf(room, side) {
  return (room.pieces || []).filter((piece) => piece && piece.side === side);
}

// The first cell this seat may buy on: an owned city (a dock is a berth, not a producer).
function ownedCity(room, side) {
  const own = (room.sites || []).filter((site) => site && site.owner === side);
  return own.find((site) => String(site.kind) === "city") || own.find((site) => String(site.kind) === "capital") || null;
}

async function handover(gate, from, to, peerTo, fail) {
  const offer = gate.handle(from, { op: "solo_to_two", user: to });
  if (!offer || offer.error) fail("the Solo to Two-Player offer was refused: " + JSON.stringify(offer));
  const invite = peerTo.box.filter((m) => m && m.op === "invite").pop();
  if (!invite) fail(to + " never received the handover offer");
  const accept = gate.handle(to, { op: "answer", id: invite.invite.id, accept: true });
  if (!accept || accept.error) fail("the handover accept was refused: " + JSON.stringify(accept));
  gate.handle(to, { op: "sync" });
  return lastRoom(peerTo);
}

export async function run(ctx) {
  const { fail } = ctx;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb611-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();
    const peers = new Map();
    const join = (user) => {
      const peer = fakePeer();
      peers.set(user, peer);
      gate.join(user, peer);
      return peer;
    };

    // ---- (a) 2023 solo -> handover: red's frame carries red's pieces -------------------------
    {
      const a = "pb611_solo2023";
      const b = "pb611_taker2023";
      const aPeer = join(a);
      const bPeer = join(b);
      const started = gate.handle(a, { op: "bot", era: "2023", side: "blue", level: "3" });
      if (!started || started.error) fail("(a) the 2023 solo war did not start: " + JSON.stringify(started));
      const roomId = lastRoom(aPeer).id;
      gate.handle(a, { op: "speed", speed: 6 });
      gate.handle(a, { op: "run" });
      let stamp = Date.now();
      for (let i = 0; i < TICKS; i += 1) {
        stamp += TICK_MS;
        gate.tickRooms(stamp);
      }
      const beforeHandover = lastRoom(aPeer);
      if (!(beforeHandover.peace && beforeHandover.peace.active === true)) {
        fail("(a) the 2023 room left the cold war without a human press");
      }
      const board = gate.debugRoom(roomId).pieces || [];
      const boardRed = board.filter((piece) => piece.side === "red");
      if (boardRed.length === 0) {
        fail("(a) the computer bought no 2023 army in the cold war: the board has 0 red pieces " +
          "(T-035 skipped the whole pass, purchases included)");
      }

      const redRoom = await handover(gate, a, b, bPeer, fail);
      const frameRed = ownOf(redRoom, "red");
      if (frameRed.length === 0) {
        fail("(a) red's seat frame carries 0 red pieces after op:\"sync\" (board holds " + boardRed.length + ")");
      }
      if (frameRed.length !== boardRed.length) {
        fail("(a) red's frame carries " + frameRed.length + " red pieces and the board holds " + boardRed.length);
      }
      if (redRoom.you !== "red") fail("(a) the accepting seat does not hold red: " + redRoom.you);

      // ---- (d) the cold war still issues no ORDER -------------------------------------------
      const actions = gate.debugRoom(roomId).botActions || [];
      const orders = actions.filter((row) => row && (row.type === "order" || row.type === "replan"));
      if (orders.length) fail("(d) the bot issued an order in the cold war: " + JSON.stringify(orders.slice(0, 3)));
      const walking = boardRed.filter((piece) => Array.isArray(piece.path) && piece.path.length > 0);
      if (walking.length) fail("(d) a red piece carries a path in the cold war: " + JSON.stringify(walking.slice(0, 3)));
      gate.handle(a, { op: "leave" });
      gate.handle(b, { op: "leave" });
    }

    // ---- (b) plain two-human 2023 launch: each seat's own buy rides its own frame -------------
    {
      const a = "pb611_h2_blue";
      const b = "pb611_h2_red";
      const aPeer = join(a);
      const bPeer = join(b);
      const inv = gate.handle(a, { op: "invite", user: b, era: "2023", side: "blue" });
      if (!inv || inv.error) fail("(b) the invite was refused: " + JSON.stringify(inv));
      const invite = bPeer.box.filter((m) => m && m.op === "invite").pop();
      const acc = gate.handle(b, { op: "answer", id: invite.invite.id, accept: true });
      if (!acc || acc.error) fail("(b) the accept was refused: " + JSON.stringify(acc));

      for (const [user, peer] of [[a, aPeer], [b, bPeer]]) {
        const room = lastRoom(peer);
        const spot = ownedCity(room, room.you);
        if (!spot) fail("(b) the " + room.you + " seat owns no city to buy on");
        const bought = gate.handle(user, { op: "buy", kind: "infantry", x: spot.x, y: spot.y, id: "pb611_" + room.you });
        if (!bought || bought.error) fail("(b) the " + room.you + " seat's setup buy was refused: " + JSON.stringify(bought));
      }
      gate.handle(a, { op: "sync" });
      gate.handle(b, { op: "sync" });
      const blueRoom = lastRoom(aPeer);
      const redRoom = lastRoom(bPeer);
      if (ownOf(blueRoom, "blue").length === 0) fail("(b) blue's frame carries 0 blue pieces after its own buy");
      if (ownOf(redRoom, "red").length === 0) fail("(b) red's frame carries 0 red pieces after its own buy");
      gate.handle(a, { op: "leave" });
      gate.handle(b, { op: "leave" });
    }

    // ---- (c) every era: red's frame carries red's pieces after the handover -------------------
    for (const era of ERAS) {
      if (era === "2023") continue; // arm (a) is this era, in full
      const a = "pb611_era_" + era;
      const b = "pb611_era_take_" + era;
      const aPeer = join(a);
      const bPeer = join(b);
      const started = gate.handle(a, { op: "bot", era, side: "blue", level: "3" });
      if (!started || started.error) fail("(c) the " + era + " solo war did not start: " + JSON.stringify(started));
      const roomId = lastRoom(aPeer).id;
      gate.handle(a, { op: "speed", speed: 6 });
      gate.handle(a, { op: "run" });
      let stamp = Date.now();
      for (let i = 0; i < TICKS; i += 1) {
        stamp += TICK_MS;
        gate.tickRooms(stamp);
      }
      const redRoom = await handover(gate, a, b, bPeer, fail);
      const frameRed = ownOf(redRoom, "red");
      if (frameRed.length === 0) {
        fail("(c) " + era + ": red's seat frame carries 0 red pieces after the handover (round " +
          redRoom.round + ", board red " + (gate.debugRoom(roomId).pieces || []).filter((p) => p.side === "red").length + ")");
      }
      gate.handle(a, { op: "leave" });
      gate.handle(b, { op: "leave" });
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}
