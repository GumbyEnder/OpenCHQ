#!/usr/bin/env node
// PB-716 AC(1): PROFILE THE PER-ROUND SQLITE FLUSH, separately from the tick.
//
// The capacity bench (tools/bench-rooms.mjs) reports one round number and the tick's share; this
// probe splits the round into its two halves on every round of every pass and reports each:
//
//   node tools/pb716-flush-profile.mjs [rooms] [pieces] [rounds] [passes]
//
// Fixture: the bench's own (openMatch 1986, the board's real sites, a fixed PIECES per room, one
// funded marcher per room on a 60-step lane, the marcher re-laned when its lane runs out), so the
// stored payload is the size of a real order. Store: a throwaway SQLite file, never the repo tree.
// The flush call is the server's own: rooms.flushRooms(list, cursor, flushWindow(0.14)).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOMS = Number(process.argv[2] || 1000);
const PIECES = Number(process.argv[3] || 8);
const ROUNDS = Number(process.argv[4] || 30);
const PASSES = Number(process.argv[5] || 5);
const ROUND_SECONDS = 0.14;

process.env.OPENCHQ_WEB_DATA = mkdtempSync(path.join(tmpdir(), "openchq-flush-"));

const { boardPayload } = await import("../web/server/board.mjs");
const { openMatch } = await import("../web/server/match.mjs");
const { resourceSpec } = await import("../web/server/resources.mjs");
const { tickMatch } = await import("../web/server/tick.mjs");
const { flushRooms, flushWindow, saveRoom } = await import("../web/server/rooms.mjs");
const { db } = await import("../web/server/db.mjs");

const WINDOW = flushWindow(ROUND_SECONDS);
let sites = [];
try {
  const payload = boardPayload();
  if (Array.isArray(payload.sites) && payload.sites.length) sites = payload.sites;
} catch { /* capitals only */ }
if (!sites.length) sites = [{ id: "cap-blue", name: "Washington", x: 79, y: 44, kind: "capital" },
  { id: "cap-red", name: "Moscow", x: 183, y: 25, kind: "capital" }];

const STEP = 60;
const marchers = new WeakSet();
const lane = (x, y, steps = STEP) => Array.from({ length: steps }, (_, s) => ({ x: (x + s + 1) % 320, y, pace: 1 }));

function addPiece(match, room, k) {
  const side = k % 2 ? "red" : "blue";
  match.pieces.push({
    id: `${side}:bench:${k}`, side, domain: "land", kind: "infantry",
    x: (room * 13 + k * 17) % 320, y: 60 + k * 5, path: [], pace: 1, facing: null, fighting: null, shots: 0,
  });
}

function makeRoom(i) {
  const match = openMatch("1986", sites);
  match.clock = "running";
  for (const side of ["blue", "red"]) {
    const seat = match.sides && match.sides[side];
    if (!seat) continue;
    const cap = Number(resourceSpec("fuel").reserveCap);
    seat.resources = { ...(seat.resources || {}), fuel: { held: cap, dry: false } };
    seat.fuel = cap; seat.dry = false;
  }
  match.pieces = [];
  for (let k = 0; match.pieces.length < PIECES; k++) addPiece(match, i, k);
  const p = match.pieces.find((x) => x.domain === "land");
  p.path = lane(p.x, p.y);
  marchers.add(p);
  return { id: `bench-${i}`, mode: "bot", era: "1986", clock: "running", note: "", seats: {}, match };
}

const rooms = Array.from({ length: ROOMS }, (_, i) => makeRoom(i));

function stepRoom(room) {
  for (const piece of room.match.pieces) {
    if (marchers.has(piece) && piece.path.length === 0) piece.path = lane(piece.x, piece.y);
  }
  return tickMatch(room.match);
}

const now = () => Number(process.hrtime.bigint()) / 1e6;
const tick = [], flush = [], round = [], ckpt = [];
let cursor = 0, written = 0;

for (let p = 0; p < PASSES; p++) {
  for (let r = 0; r < ROUNDS; r++) {
    const t0 = now();
    for (const room of rooms) { stepRoom(room); room.dirty = true; }
    const t1 = now();
    const res = flushRooms(rooms, cursor, WINDOW);
    cursor = res.cursor; written += res.written;
    const t2 = now();
    tick.push(t1 - t0); flush.push(t2 - t1); round.push(t2 - t0);
  }
  // One checkpoint per PASS, never inside a round: a TRUNCATE checkpoint is a global IO stall and
  // timing it as part of a round would report the probe's own housekeeping as the store's cost.
  const c0 = now();
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  ckpt.push(now() - c0);
}

const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * f))]; };
const med = (a) => q(a, 0.5), worst = (a) => q(a, 1);
const fmt = (n) => n.toFixed(2);
const flushShare = (100 * flush.reduce((x, y) => x + y, 0)) / round.reduce((x, y) => x + y, 0);
const dirty = rooms.filter((r) => r.dirty).length;
const rows = db.prepare("SELECT COUNT(*) AS n FROM rooms").get().n;

console.log(JSON.stringify({
  rooms: ROOMS, pieces: PIECES, rounds: ROUNDS, passes: PASSES, window: WINDOW,
  roundsMeasured: round.length, writes: written,
  tickMs: { median: +fmt(med(tick)), worst: +fmt(worst(tick)) },
  flushMs: { median: +fmt(med(flush)), worst: +fmt(worst(flush)) },
  roundMs: { median: +fmt(med(round)), worst: +fmt(worst(round)) },
  flushSharePct: +fmt(flushShare),
  checkpointMs: { median: +fmt(med(ckpt)), worst: +fmt(worst(ckpt)), perPass: ckpt.length },
  durableRooms: rows, dirtyAtEnd: dirty,
}, null, 2));
