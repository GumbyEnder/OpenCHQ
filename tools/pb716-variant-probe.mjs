#!/usr/bin/env node
// PB-716 variant probe (tools only): same fixture as pb716-flush-profile.mjs, knobs by env.
//
//   AC=0|1    wal_autocheckpoint off/on (default on)
//   CKR=<n>   when AC=0, explicit checkpoint every n rounds (0 = only at pass end)
//   CKM=passive|truncate
//   STRIDE=<n> flush every n-th round, writing the slice a whole window needs (default 1)
//   ROOMS PIECES ROUNDS PASSES
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOMS = Number(process.env.ROOMS || 1000);
const PIECES = Number(process.env.PIECES || 8);
const ROUNDS = Number(process.env.ROUNDS || 30);
const PASSES = Number(process.env.PASSES || 3);
const ROUND_SECONDS = 0.14;
const AC = Number(process.env.AC ?? 1000);
const CKR = Number(process.env.CKR || 0);
const CKM = process.env.CKM || "passive";
const STRIDE = Math.max(1, Number(process.env.STRIDE || 1));
const LABEL = process.env.LABEL || `ac${AC}-ckr${CKR}-${CKM}-s${STRIDE}`;

process.env.OPENCHQ_WEB_DATA = mkdtempSync(path.join(tmpdir(), "openchq-var-"));

const { boardPayload } = await import("../web/server/board.mjs");
const { openMatch } = await import("../web/server/match.mjs");
const { resourceSpec } = await import("../web/server/resources.mjs");
const { tickMatch } = await import("../web/server/tick.mjs");
const { flushRooms, flushWindow } = await import("../web/server/rooms.mjs");
const { db } = await import("../web/server/db.mjs");

db.exec(`PRAGMA wal_autocheckpoint = ${AC}`);
const WINDOW = flushWindow(ROUND_SECONDS);
// With a stride, a window contains ceil(WINDOW/STRIDE) flush rounds, so each must write that
// much more of the dirty set to keep the same FLUSH_SECONDS bound.
const FLUSH_WINDOW = Math.max(1, Math.ceil(WINDOW / STRIDE));

let sites = [];
try { const p = boardPayload(); if (Array.isArray(p.sites) && p.sites.length) sites = p.sites; } catch {}
if (!sites.length) sites = [{ id: "cap-blue", name: "Washington", x: 79, y: 44, kind: "capital" },
  { id: "cap-red", name: "Moscow", x: 183, y: 25, kind: "capital" }];

const STEP = 60;
const marchers = new WeakSet();
const lane = (x, y, steps = STEP) => Array.from({ length: steps }, (_, s) => ({ x: (x + s + 1) % 320, y, pace: 1 }));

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
  for (let k = 0; match.pieces.length < PIECES; k++) {
    const side = k % 2 ? "red" : "blue";
    match.pieces.push({ id: `${side}:bench:${k}`, side, domain: "land", kind: "infantry",
      x: (i * 13 + k * 17) % 320, y: 60 + k * 5, path: [], pace: 1, facing: null, fighting: null, shots: 0 });
  }
  const p = match.pieces.find((x) => x.domain === "land");
  p.path = lane(p.x, p.y); marchers.add(p);
  return { id: `bench-${i}`, mode: "bot", era: "1986", clock: "running", note: "", seats: {}, match };
}

const rooms = Array.from({ length: ROOMS }, (_, i) => makeRoom(i));
const stepRoom = (room) => {
  for (const piece of room.match.pieces) if (marchers.has(piece) && piece.path.length === 0) piece.path = lane(piece.x, piece.y);
  return tickMatch(room.match);
};

const now = () => Number(process.hrtime.bigint()) / 1e6;
const tick = [], flush = [], round = [];
let cursor = 0, written = 0, rounds = 0;
const everClean = new Set();

for (let p = 0; p < PASSES; p++) {
  for (let r = 0; r < ROUNDS; r++) {
    rounds += 1;
    const t0 = now();
    for (const room of rooms) { stepRoom(room); room.dirty = true; }
    const t1 = now();
    let t2 = t1;
    if (rounds % STRIDE === 0) {
      const res = flushRooms(rooms, cursor, FLUSH_WINDOW);
      cursor = res.cursor; written += res.written;
      for (const room of rooms) if (!room.dirty) everClean.add(room.id);
      if (!AC && CKR && rounds % CKR === 0) db.exec(`PRAGMA wal_checkpoint(${CKM.toUpperCase()})`);
      t2 = now();
    }
    tick.push(t1 - t0); flush.push(t2 - t1); round.push(t2 - t0);
  }
  if (!AC && CKR === 0) db.exec(`PRAGMA wal_checkpoint(${CKM.toUpperCase()})`);
}

const sorted = (a) => [...a].sort((x, y) => x - y);
const q = (a, f) => { const s = sorted(a); return s[Math.min(s.length - 1, Math.floor(s.length * f))]; };
const fmt = (n) => +Number(n).toFixed(2);
console.log(JSON.stringify({
  label: LABEL, rooms: ROOMS, pieces: PIECES, rounds, stride: STRIDE, flushWindow: FLUSH_WINDOW,
  tickMs: { median: fmt(q(tick, .5)), p90: fmt(q(tick, .9)), max: fmt(q(tick, 1)) },
  flushMs: { mean: fmt(flush.reduce((a,b)=>a+b,0)/flush.length), median: fmt(q(flush, .5)), p90: fmt(q(flush, .9)), p99: fmt(q(flush, .99)), max: fmt(q(flush, 1)) },
  roundMs: { mean: fmt(round.reduce((a,b)=>a+b,0)/round.length), median: fmt(q(round, .5)), p90: fmt(q(round, .9)), max: fmt(q(round, 1)) },
  durable: everClean.size, wals: written,
}, null, 0));
