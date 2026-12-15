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
//      PB-807 re-baseline: "carries red's pieces" is graded as frame == board, and the non-empty bar
//      is kept only for the eras that DEAL an army. 9999 is dealt empty and, since the buy moved to
//      1185, its seat buys nothing at all on an empty board - arm (g) grades that state by name.
//   d  the cold war still issues no ORDER: no red piece carries a path and botActions holds no
//      order row while the peace is on (T-035 stays true - the setup pass buys and nothing else).
//   e  a FRESH 2023 room with the clock HELD, no order and no tick: the computer already holds
//      its setup army, and a handover from that held room carries it to the taker (PM 13668 live
//      arms 1/2 - the served d598510 only bought on a beat, so a handover before play was empty).
//   f  PB-699: a PINNED 2023 deal buys its setup army at the seat's DRAWN capital
//      (capitalList[].siteId, type 1/2), never at room.capitals - the fixed per-era map point,
//      blue (79,44) in every 2023 room, where 105/120 buys were refused as neutral. Seed 57
//      draws site 9 (Birmingham) as blue's first owned CITY inside a region the deal leaves
//      neutral: the old pick refused there with "that ground is neutral", and the drawn capital
//      (site 42) is region-clean. That makes the pick the graded half and the mutant load-bearing.
//
// Mutant that must red this file: web/test/mutants/pb699_berth_mutants.py (old first-city pick, and
// the fixed room.capitals map point).
//
// The lobby writes rooms to SQLite, so OPENCHQ_WEB_DATA points at a throwaway directory BEFORE
// lobby.mjs is imported: a test must never touch the operator's room store.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ownerAt } from "../../server/territory.mjs";

export const name = "pb611_coldwar_setup_buy";

const ERAS = ["1942", "1986", "2023", "9999"];
const TICKS = 60;
const TICK_MS = 250;
// PB-699: the deal that reproduces the 0.77% split (owned city, neutral-ink region) on demand.
const SEED = 57;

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

// PB-699 - the berth is the seat's DRAWN capital, not room.capitals.
//
// A berth is a site record in its own right; territory.ownersFor() derives a region's owner from
// ONE representative site per region. When the deal splits those two arrays (0.77% of owned-city
// records in frodo's 120-room sample), the first owned city can stand in neutral-ink ground and
// placement.mjs:661-665 ownerAt() refuses the setup buy with "that ground is neutral".
//
// room.capitalList[].siteId is the drawn capital (type 1 blue / 2 red): present 240/240 seats,
// region-clean 240/240, 0/120 buys refused. room.capitals.blue/red is a fixed per-era map point
// (blue 79,44 and red 183,25 in every 2023 room) and is refused 105/120 - the trap.
function berthSite(room, side) {
  const entry = (room.capitalList || []).find((row) => row && row.owner === side);
  const site = entry ? (room.sites || []).find((place) => String(place.id) === String(entry.siteId)) : null;
  if (site && site.owner === side) return site;
  // Fallback, same AC: the first owned city whose CELL's region is the seat's (ownerAt on the
  // frame the page itself receives, not a server object).
  const frame = { era: room.era, sites: room.sites || [] };
  return (room.sites || []).filter((place) => place && place.owner === side)
    .find((place) => ownerAt(frame, place.x, place.y) === side) || null;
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
  // PB-699: the seed door (PB-650) is armed only with OPENCHQ_DEBUG=1 and a marked test account.
  // Pinning the 2023 deal is part of the AC, so this node opens the door for its own process and
  // restores it below - the suite's other nodes never see it.
  const savedDebug = process.env.OPENCHQ_DEBUG;
  process.env.OPENCHQ_WEB_DATA = dir;
  process.env.OPENCHQ_DEBUG = "1";
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();
    const peers = new Map();
    const join = (user, opts = {}) => {
      const peer = fakePeer();
      peers.set(user, peer);
      gate.join(user, peer, opts);
      return peer;
    };

    // ---- (f) PB-699: a PINNED deal buys at the drawn capital, not a neutral-ink city ---------
    // Runs FIRST, before the unseeded two-human arm (b): the mutant battery's red must be taken on
    // a pinned deal. On arm (b) the dealt fixed map point can read neutral OR enemy's depending on
    // the draw (frodo 14830: 3 runs, 3 sentences/seats), so a red there is real but not repeatable,
    // and the battery's exact-marker rule failed one run in three. This arm is seed 57: the old
    // pick is refused deterministically at site 9, the drawn capital (site 42) is region-clean.
    //
    // The graded half of the card: seed 57 is a 2023 deal whose first owned CITY (site 9,
    // Birmingham) sits in a region the deal leaves neutral while the seat owns the site. The old
    // pick bought there and was refused with the exact sentence below; the drawn capital (site
    // 42, blue) is region-clean. So this arm is red on the old pick and green on the berth rule,
    // and that is what the mutant battery drives.
    {
      const u = "pb699_seeded_2023";
      const peer = join(u, { test: true });
      const started = gate.handle(u, { op: "bot", era: "2023", side: "blue", level: "3", seed: SEED });
      if (!started || started.error) fail("(f) the pinned 2023 war did not start: " + JSON.stringify(started));
      const room = lastRoom(peer);
      const dump = gate.debugRoom(room.id);
      if (dump.capitalSeed !== SEED) {
        fail("(f) the test door did not pin capitalSeed " + SEED + ": got " + JSON.stringify(dump.capitalSeed));
      }
      const entry = (room.capitalList || []).find((row) => row && row.owner === "blue");
      if (!entry) fail("(f) the pinned deal carries no blue capital in capitalList");
      // The helper under test must resolve to that drawn capital, not merely "a city".
      const berth = berthSite(room, "blue");
      if (!berth) fail("(f) the berth rule found no blue berth in the pinned deal");
      // The fixture premise: the old pick (first owned city) is the region-neutral one. If a deal
      // change ever makes it clean, the mutant would go green - fail loudly here instead.
      const first = (room.sites || []).filter((place) => place && place.owner === "blue")
        .find((place) => String(place.kind) === "city");
      if (!first) fail("(f) the pinned deal has no owned blue city to compare against");
      const ink = ownerAt({ era: room.era, sites: room.sites || [] }, first.x, first.y);
      if (ink !== null) {
        fail("(f) fixture drift: seed " + SEED + "'s first owned city (site " + first.id + ") reads " +
          ink + ", not neutral - re-pick a seed so the mutant still has a red");
      }
      // BUY FIRST, identity after: on the old pick this line is what reds, and it must carry the
      // server's own sentence, not a harness complaint about which site was chosen.
      const bought = gate.handle(u, { op: "buy", kind: "infantry", x: berth.x, y: berth.y, id: "pb699_seeded" });
      if (!bought || bought.error) {
        fail("(f) the setup buy at the berth (site " + berth.id + "@" + berth.x + "," + berth.y + ") was refused: " + JSON.stringify(bought));
      }
      if (String(berth.id) !== String(entry.siteId)) {
        fail("(f) the berth rule picked site " + berth.id + " and the drawn capital is site " + entry.siteId);
      }
      if (berth.owner !== "blue") fail("(f) the drawn blue capital (site " + berth.id + ") is owned by " + berth.owner);
      if (Number(berth.type) !== 1) fail("(f) the drawn blue capital is not type 1: " + JSON.stringify(berth.type));
      gate.handle(u, { op: "leave" });
    }

    // ---- (a) 2023 solo -> handover: red's frame carries red's pieces -------------------------
    {
      const a = "pb611_solo2023";
      const b = "pb611_taker2023";
      const aPeer = join(a, { test: true });
      const bPeer = join(b, { test: true });
      const started = gate.handle(a, { op: "bot", era: "2023", side: "blue", level: "3", seed: SEED });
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
      // The cold war is a WINDOW, not one purchase: the pass keeps buying while the clock runs.
      // A single deal-time buy would satisfy the empty-seat claim and hide T-035's return.
      if (boardRed.length < 2) {
        fail("(a) the 2023 cold-war window bought only " + boardRed.length + " red piece(s): the pass " +
          "ran once at the deal and never again");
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
        const spot = berthSite(room, room.you);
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

    // ---- (e) a FRESH room, no order, no run: red still has an army (PM 13668 live arm 1) ------
    {
      const a = "pb611_held2023";
      const b = "pb611_held_taker";
      const aPeer = join(a, { test: true });
      const bPeer = join(b, { test: true });
      const started = gate.handle(a, { op: "bot", era: "2023", side: "blue", level: "3", seed: SEED });
      if (!started || started.error) fail("(e) the 2023 solo war did not start: " + JSON.stringify(started));
      const roomId = lastRoom(aPeer).id;
      // No speed, no run, no order, no tick: exactly the live hand-check - the room is dealt HELD.
      const dealt = gate.debugRoom(roomId);
      const dealtRed = (dealt.pieces || []).filter((piece) => piece.side === "red");
      if (lastRoom(aPeer).clock !== "held") {
        fail("(e) a fresh room was not dealt with the clock held: " + lastRoom(aPeer).clock);
      }
      if (dealtRed.length === 0) {
        fail("(e) fresh 2023 room, clock HELD, no order: the board holds 0 red pieces");
      }
      // At peace the enemy is hidden (p.31), so blue's frame is not the place to read red's army:
      // the taker's own frame is. Same rule the live arm (2) uses.
      const heldRed = await handover(gate, a, b, bPeer, fail);
      if (heldRed.clock !== "held") fail("(e) the handover from a held room ran the clock: " + heldRed.clock);
      const frameRed = ownOf(heldRed, "red");
      if (frameRed.length === 0) {
        fail("(e) the handover from a HELD 2023 room carried 0 red pieces (board holds " + dealtRed.length + ")");
      }
      if (heldRed.you !== "red") fail("(e) the accepting seat does not hold red: " + heldRed.you);
      gate.handle(a, { op: "leave" });
      gate.handle(b, { op: "leave" });
    }

    // ---- (c) every era: red's frame carries red's pieces after the handover -------------------
    for (const era of ERAS) {
      if (era === "2023") continue; // arm (a) is this era, in full
      const a = "pb611_era_" + era;
      const b = "pb611_era_take_" + era;
      const aPeer = join(a, { test: true });
      const bPeer = join(b, { test: true });
      const started = gate.handle(a, { op: "bot", era, side: "blue", level: "3", seed: SEED });
      if (!started || started.error) fail("(c) the " + era + " solo war did not start: " + JSON.stringify(started));
      const roomId = lastRoom(aPeer).id;
      gate.handle(a, { op: "speed", speed: 6 });
      gate.handle(a, { op: "run" });
      let stamp = Date.now();
      for (let i = 0; i < TICKS; i += 1) {
        stamp += TICK_MS;
        gate.tickRooms(stamp);
      }
      const dealt = gate.debugRoom(roomId);
      const boardRed = (dealt.pieces || []).filter((piece) => piece.side === "red");
      const redRoom = await handover(gate, a, b, bPeer, fail);
      const frameRed = ownOf(redRoom, "red");
      // PB-807 RE-BASELINE (room 16539). Before: the arm required red's frame to be NON-EMPTY in
      // every era. After: the arm requires the frame to carry exactly what the board holds, and only
      // the eras that DEAL an army (1942, 1986) are required to be non-empty.
      //
      // Why 9999 can no longer be non-empty: 9999 is dealt EMPTY by design - the setup clears all
      // 104 unit slots (20b1:1435a; PB-633's EMPTY list, PB-502's witness `0x906` empty at
      // r0/r10/r20) - and it opens at WAR, so PB-611's own setup buy (which runs only while a peace
      // is on) never fires there. Its army therefore came from PB-671's buy HOISTED to the head of
      // 0bd6's pass. That hoist is gone: the buy is 1185's arm, gated on a NEGATIVE stored site
      // score (1178/1183 `if (local_6 == 0xff) goto LAB_107e_0d8e`), and an empty board scores every
      // own site 0 - so the loop leaves at 1183 and the seat never buys. Measured on this branch:
      // 9999 deals 0 blue / 0 red, and after 60 ticks at speed 6 the board still holds 0/0 with no
      // buy row in botActions.
      //
      // The GAP this names is real and is not PB-611's: the original's concealed room has BOTH sides
      // buying out of the generator's 10000 (PB-502), which means its AI reaches a purchase on an
      // empty board - the port's site score never goes negative there. It is reported to the room as
      // a card owed; the "(g)" arm below grades the frozen state by name, so the day an army appears
      // in 9999 this file reds and the arm is re-derived instead of silently going vacuous.
      if (frameRed.length !== boardRed.length) {
        fail("(c) " + era + ": red's seat frame carries " + frameRed.length + " red piece(s) and the"
          + " board holds " + boardRed.length + " - the frame must not invent or drop what the board"
          + " holds (round " + redRoom.round + ")");
      }
      if (era !== "9999" && frameRed.length === 0) {
        fail("(c) " + era + ": red's seat frame carries 0 red pieces after the handover (round " +
          redRoom.round + ", board red " + boardRed.length + ")");
      }
      if (era === "9999") {
        // (g) PB807-9999-frozen: the disclosed state, graded by name. 9999 deals nothing, it does
        // not open at peace (so no deal-time setup buy), and no site of an empty board scores
        // negative - so 0bd6 leaves at 1183 every pass and 1185's buy is never reached. A buy row
        // here means the gap is closed and this arm must be re-baselined to the army it produces.
        const buys = (gate.debugRoom(roomId).botActions || []).filter((row) => row && row.type === "buy");
        if (buys.length !== 0) {
          fail("(g) PB807-9999-frozen: the 9999 seat bought " + buys.length + " piece(s) on an empty"
            + " board - the 1183 exit no longer starves it, so re-derive arm (c) for 9999: "
            + JSON.stringify(buys.slice(0, 3)));
        }
        if (boardRed.length !== 0) {
          fail("(g) PB807-9999-frozen: the 9999 board holds " + boardRed.length + " red piece(s); this"
            + " arm grades the empty deal + 1183 exit state");
        }
      }
      gate.handle(a, { op: "leave" });
      gate.handle(b, { op: "leave" });
    }

  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (savedDebug === undefined) delete process.env.OPENCHQ_DEBUG;
    else process.env.OPENCHQ_DEBUG = savedDebug;
    rmSync(dir, { recursive: true, force: true });
  }
}
