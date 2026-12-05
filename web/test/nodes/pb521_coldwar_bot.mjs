// pb521_coldwar_bot — PB-521: the cold war ends when a HUMAN presses Begin Hostilities.
//
// The measurement the rule rests on (PB-517, room 12536, PM 12538):
//   two 1986 rooms, human idle, the mandatory counter ran out at ~128 s wall and the board then sat
//   at TIME LEFT 0:00.0 for 9 minutes with 0 RED ORDER and 0 MOVE on either side. Manual p.31 says
//   "after that, either player CAN start the war by pressing Begin Hostilities/Cease Fire" - the
//   counter ARMS the press, it does not take it. Evidence:
//   /mnt/nas/host-ops/openchq/pb517/evidence/arm1-watch.log, arm2-watch.log.
//   PM ruling: canResume is necessary, never sufficient, for the bot.
//
// What breaks if this is removed (each arm is written so cutting the rule reds it):
//   a  the bot presses Begin Hostilities for itself the first tick the counter allows it, so a 1986
//      bot room leaves the peace with nobody having asked
//   c  the counter reaching zero prints no line, so the player is never told the war is theirs
//   d  a room past expiry does not stay at peace for 50 round intervals, and the one human press is
//      not the thing that starts the war (2023 arm)
//   f  report arm: the bot issues ORDERS and pieces move during the cold war (the exe moved
//      nothing). PB-611: a cold-war PURCHASE is not an order - it is the setup window's buy, and on
//      a 2023 board it is the only army the computer ever has - so this arm reads motion and
//      orders, and a piece that first appears is not a piece that moved.
//
// The lobby writes rooms to SQLite, so this node points OPENCHQ_WEB_DATA at a throwaway directory
// BEFORE importing lobby.mjs. Like pb507, it grades the SHIPPED peace numbers (the suite's own
// config clears the window so its other legs do not wait two minutes). Every reading is taken from
// the SEAT'S OWN FRAME, which is what the page gets - not from a server-side object a test can see
// and a player cannot.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resetRules } from "../../server/rules.mjs";

export const name = "pb521_coldwar_bot";

const here = path.dirname(fileURLToPath(import.meta.url));
const shippedPath = path.resolve(here, "..", "..", "..", "config", "game.json");

const ELAPSED_LINE = "the mandatory peace has run out; either side may begin hostilities";
const BROKEN_LINE = "you began hostilities; the war is on again";
const BEAT_MS = 1900; // < PEACE_BEAT_MAX_MS (2000): a longer beat is a reload, and spends nothing

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function ok(value, label) {
  if (!value) fail(label);
}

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

async function withShippedPeace(fn) {
  const base = process.env.OPENCHQ_CONFIG || shippedPath;
  const cfg = JSON.parse(readFileSync(base, "utf8"));
  cfg.peace = {
    ...(cfg.peace || {}),
    mandatoryUnits: { "1986": 7646, "2023": 19115 },
    unitsPerSecond: 59.17,
    displayUnitsPerSecond: 63.717,
  };
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb521-cfg-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(cfg, null, 2));
  const before = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = before;
    resetRules();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
  }
}

// One 1986/2023 bot room, driven through the real lobby ticks.
async function drive(era, tag, arm) {
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb521-" + tag + "-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();
    const user = "pb521_" + tag;
    const peer = fakePeer();
    gate.join(user, peer);
    const opened = gate.handle(user, { op: "bot", era, side: "blue" });
    if (!opened || opened.error) fail(arm + ": could not open a " + era + " bot room: " + JSON.stringify(opened));
    gate.handle(user, { op: "fullframes", on: true });

    const lines = () => {
      const out = [];
      for (const message of peer.box) {
        if (!message || message.op !== "log" || !Array.isArray(message.lines)) continue;
        for (const line of message.lines) out.push(String(line && line.text ? line.text : line));
      }
      return out;
    };
    const elapsedCount = () => lines().filter((text) => text === ELAPSED_LINE).length;
    const latestRoom = () => {
      const frames = peer.box.filter((message) => message && message.op === "room" && message.room);
      if (!frames.length) fail(arm + ": the seat received no room frame at all");
      return frames[frames.length - 1].room;
    };
    const positions = () => {
      const map = new Map();
      for (const piece of latestRoom().pieces || []) map.set(piece.id, piece.x + "," + piece.y);
      return map;
    };

    const first = latestRoom();
    ok(first.blue && first.blue.kind === "human", arm + ": blue is not the human seat " + JSON.stringify(first.blue));
    ok(first.red && first.red.kind === "bot", arm + ": red is not the bot seat " + JSON.stringify(first.red));
    ok(first.peace && first.peace.active === true, arm + ": the " + era + " room did not open at peace");
    const windowUnits = Math.round(Number(first.peace.units));
    ok(windowUnits > 0, arm + ": the " + era + " room opened with an empty window");

    // Speed 6 from the start: the bot loop sits BELOW the round-clock due check, so a speed-0 room
    // never reaches it, and the arm has to run where the old declare could actually have fired.
    const speedReply = gate.handle(user, { op: "speed", speed: 6 });
    if (!speedReply || speedReply.error) fail(arm + ": could not set speed 6: " + JSON.stringify(speedReply));
    const roundMs = Math.max(140, Math.round(Number(speedReply.roundSeconds || 0.5) * 1000));
    const started = gate.handle(user, { op: "run" });
    if (!started || started.error) fail(arm + ": could not start the clock: " + JSON.stringify(started));

    const before = positions();

    // ---- the window runs out, one beat at a time, and the line appears exactly once ----------
    let stamp = Date.now() + 1000;
    let beats = 0;
    let firstLineAt = -1;
    while (beats < 400 && latestRoom().peace && latestRoom().peace.active === true) {
      const units = Number(latestRoom().peace.units);
      if (!(units > 0)) break;
      stamp += BEAT_MS;
      gate.tickRooms(stamp);
      beats += 1;
      const count = elapsedCount();
      if (count > 0 && firstLineAt < 0) firstLineAt = beats;
      if (count > 1) {
        // (c) the line is not repeated every beat after the expiry.
        eq(count, 1, "c: the expiry line printed " + count + " times by beat " + beats);
      }
    }
    ok(beats < 400, arm + ": the " + era + " window never reached zero in " + beats + " beats");
    const expired = latestRoom();
    ok(expired.peace && expired.peace.active === true, arm + ": the peace ended with nobody pressing anything");
    eq(Number(expired.peace.units), 0, arm + ": the counter did not stop at zero");
    ok(expired.peace.canResume === true, arm + ": the page was not told Begin Hostilities is legal at zero");
    ok(expired.peace.brokenBy == null, arm + ": the state names a breaker although nobody pressed anything");
    eq(elapsedCount(), 1, "c: the expiry line is not exactly one line on the record");
    eq(firstLineAt, beats, "c: the line landed before the counter reached zero");

    // ---- 50 round intervals of ticks, still at peace -------------------------------------
    const roundAtExpiry = Number(expired.round);
    for (let round = 0; round < 50; round++) {
      stamp += roundMs;
      gate.tickRooms(stamp);
    }
    const held = latestRoom();
    eq(Number(held.round), roundAtExpiry,
      arm + ": a round ran inside the cold war (T-035: the cold war runs no round)");
    ok(held.peace && held.peace.active === true,
      arm + ": the bot started the war inside 50 round intervals with no human press");
    eq(held.peace && held.peace.brokenBy, null, arm + ": a side is named as the breaker after 50 idle rounds");
    ok(!lines().some((text) => /began hostilities|peace is broken/.test(text)),
      arm + ": a hostilities line reached the log with no human press");

    // ---- (f) report arm: no piece of OURS MOVES, and the bot issues no ORDER ----------------
    // PB-611: the cold war is the setup window, so the computer buys there (2023 places no opening
    // pieces and has no other army). A purchase is not a move and not an order: a piece that first
    // appears tonight is placed, not walked. PB-517 measured 0 RED ORDER and 0 MOVE.
    const after = positions();
    const moved = [...after]
      .filter(([id, cell]) => before.has(id) && before.get(id) !== cell)
      .map(([id, cell]) => id + ":" + before.get(id) + "->" + cell);
    eq(moved, [], "f: pieces moved during the cold war");
    const botOrders = (gate.debugRoom(latestRoom().id).botActions || []).filter((row) => row.type === "order");
    eq(botOrders, [], "f: the bot issued an order during the cold war");

    // ---- the one human press starts the war ----------------------------------------------
    const press = gate.handle(user, { op: "resume_war" });
    ok(press && !press.error, arm + ": the human press was refused at zero: " + JSON.stringify(press));
    ok(press.ok === true, arm + ": the press did not report ok: " + JSON.stringify(press));
    const pressedRoom = latestRoom();
    ok(pressedRoom.peace && pressedRoom.peace.active === false, arm + ": the press did not leave the peace");
    eq(pressedRoom.peace.brokenBy, "blue", arm + ": the state does not name the human as the breaker");
    ok(lines().some((text) => text === BROKEN_LINE), arm + ": the acting seat did not read its own act");

    // ---- the round runs once the war is on ------------------------------------------------
    const roundsBefore = Number(pressedRoom.round);
    for (let round = 0; round < 3; round++) {
      stamp += roundMs;
      gate.tickRooms(stamp);
    }
    ok(Number(latestRoom().round) > roundsBefore, arm + ": no round ran after the war began");

    console.log(
      arm + ": " + era + " window " + windowUnits + " units -> 0 in " + beats + " beats (" +
      (beats * BEAT_MS / 1000).toFixed(1) + " s); 50 round intervals at peace; press -> war at round " +
      Number(latestRoom().round) + "; moved=" + moved.length
    );
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
  }
}

export async function run() {
  await withShippedPeace(async () => {
    await drive("1986", "cw1986", "a");
    await drive("2023", "cw2023", "d");
  });
}
