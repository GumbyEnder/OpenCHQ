#!/usr/bin/env node
// PB-712 profile probe: where a 1000-room x 8-piece round spends its time.
//
// Not a bench and not a grading node. It builds the same fixture tools/bench-rooms.mjs builds
// (openMatch, the pinned one-marcher lane, the funded reserve, saveRoom's flush window), then:
//
//   1. times each step of tickMatch in the tick's own order, and
//   2. times the whole tick and the store slice with no timers in the way.
//
// The per-phase numbers come from a COPY of web/server/tick.mjs with a hrtime pair injected
// around each step call. The copy is generated here, imported, and removed; web/server/tick.mjs
// is never edited. The copy is mechanical, and the probe checks it: the phase sum is compared
// with the untimed whole-tick figure, and any gap is printed as "unaccounted" (the alarm walks,
// the win check, stampFirstFights, the round increment and the event plumbing).
//
//   node tools/pb712-profile.mjs [rooms] [pieces] [rounds]
//
// Prints PHASE_JSON with ms/round per phase and its share of the whole tick.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOMS = Number(process.argv[2] || 1000);
const PIECES = Number(process.argv[3] || 8);
const ROUNDS = Number(process.argv[4] || 40);
const ROUND_SECONDS = 0.14;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(path.join(tmpdir(), "openchq-profile-"));
process.env.OPENCHQ_WEB_DATA = dir;

// ---- the instrumented copy of tick.mjs ------------------------------------------------
const TICK = path.join(root, "web", "server", "tick.mjs");
const COPY = path.join(root, "web", "server", ".tick-profile.mjs");

function instrument(source) {
  let out = source;
  out = out.replace(
    "  const escortEvents = followEscorts(match);",
    "  const __tEsc = process.hrtime.bigint();\n" +
    "  const escortEvents = followEscorts(match);\n" +
    "  globalThis.__pb712acc('followEscorts', Number(process.hrtime.bigint() - __tEsc));"
  );
  const body =
    "    const __t0 = process.hrtime.bigint();\n" +
    "    const produced = step(match);\n" +
    "    globalThis.__pb712acc(step.name, Number(process.hrtime.bigint() - __t0));";
  const before = out;
  out = out.split("    const produced = step(match);").join(body);
  if (out === before) throw new Error("tick.mjs step loop not found: the injection did not apply");
  if (out.split("__pb712acc").length - 1 !== 3) {
    throw new Error("expected three injection points (escort + both step loops), got " +
      (out.split("__pb712acc").length - 1));
  }
  return out;
}

const phases = new Map();
globalThis.__pb712acc = (name, ns) => {
  phases.set(name, (phases.get(name) || 0) + ns);
};

writeFileSync(COPY, instrument(readFileSync(TICK, "utf8")));

const { boardPayload } = await import("../web/server/board.mjs");
const { openMatch } = await import("../web/server/match.mjs");
const { resourceSpec } = await import("../web/server/resources.mjs");
const { flushRooms, flushWindow } = await import("../web/server/rooms.mjs");
const { db } = await import("../web/server/db.mjs");
const { tickMatch } = await import("../web/server/.tick-profile.mjs");

const WINDOW = flushWindow(ROUND_SECONDS);
const ROUTE_STEPS = 60;
const MARCH_PIECES = 1;

let sites = [];
try {
  const payload = boardPayload();
  if (Array.isArray(payload.sites) && payload.sites.length) sites = payload.sites;
} catch {
  sites = [];
}
if (!sites.length) {
  sites = [
    { id: "cap-blue", name: "Washington", x: 79, y: 44, kind: "capital" },
    { id: "cap-red", name: "Moscow", x: 183, y: 25, kind: "capital" },
  ];
}

const marchers = new WeakSet();
function lane(x, y, steps = ROUTE_STEPS) {
  return Array.from({ length: steps }, (_, step) => ({ x: (x + step + 1) % 320, y, pace: 1 }));
}
function addPiece(match, room, k) {
  const side = k % 2 ? "red" : "blue";
  const y = 60 + k * 5;
  const x = (room * 13 + k * 17) % 320;
  match.pieces.push({
    id: `${side}:bench:${k}`, side, domain: "land", kind: "infantry",
    x, y, path: [], pace: 1, facing: null, fighting: null, shots: 0,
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
    seat.fuel = cap;
    seat.dry = false;
  }
  match.pieces = [];
  for (let k = 0; match.pieces.length < PIECES; k++) addPiece(match, i, k);
  let marched = 0;
  for (const piece of match.pieces) {
    if (marched >= MARCH_PIECES) break;
    if (piece.domain !== "land") continue;
    piece.path = lane(piece.x, piece.y, ROUTE_STEPS);
    marchers.add(piece);
    marched += 1;
  }
  return { id: `bench-${i}`, mode: "bot", era: "1986", clock: "running", note: "", seats: {}, match };
}

const rooms = Array.from({ length: ROOMS }, (_, i) => makeRoom(i));

function stepRoom(room) {
  for (const piece of room.match.pieces) {
    if (marchers.has(piece) && piece.path.length === 0) piece.path = lane(piece.x, piece.y, ROUTE_STEPS);
  }
  return tickMatch(room.match);
}

const hrtime = process.hrtime.bigint;
const ms = (a, b) => Number(b - a) / 1e6;

// Warm every phase at least once, then zero the counters, so a lazy module init is not billed
// to round 1 of the measurement.
for (const room of rooms.slice(0, 50)) stepRoom(room);
for (const key of phases.keys()) phases.set(key, 0);

// Phase-instrumented passes, and in the same loop the room is marked dirty; the store slice is
// timed after, on its own, so the phases describe the tick.
let cursor = 0;
for (let r = 0; r < ROUNDS; r++) {
  for (const room of rooms) {
    stepRoom(room);
    room.dirty = true;
  }
  cursor = flushRooms(rooms, cursor, WINDOW).cursor;
}

const store = [];
for (let r = 0; r < ROUNDS; r++) {
  const t0 = hrtime();
  for (const room of rooms) room.dirty = true;
  cursor = flushRooms(rooms, cursor, WINDOW).cursor;
  store.push(ms(t0, hrtime()));
}
const storeMs = store.slice().sort((a, b) => a - b)[Math.floor(ROUNDS / 2)];

// The untimed whole tick: the same fixture, a fresh copy of the rooms is not needed (the lane is
// re-injected and the state stays runnable), but the tick is the uninstrumented module.
const untimed = await import("../web/server/tick.mjs");
function stepUntimed(room) {
  for (const piece of room.match.pieces) {
    if (marchers.has(piece) && piece.path.length === 0) piece.path = lane(piece.x, piece.y, ROUTE_STEPS);
  }
  return untimed.tickMatch(room.match);
}
for (const room of rooms.slice(0, 50)) stepUntimed(room);
const whole = [];
for (let r = 0; r < ROUNDS; r++) {
  const t0 = hrtime();
  for (const room of rooms) stepUntimed(room);
  whole.push(ms(t0, hrtime()));
}
const wholeMs = whole.slice().sort((a, b) => a - b)[Math.floor(ROUNDS / 2)];

const rows = [...phases.entries()].map(([name, ns]) => ({
  name,
  msPerRound: Number((ns / 1e6 / ROUNDS).toFixed(3)),
}));
rows.sort((a, b) => b.msPerRound - a.msPerRound);
const accounted = rows.reduce((sum, p) => sum + p.msPerRound, 0);

const report = {
  rooms: ROOMS, pieces: PIECES, rounds: ROUNDS, sites: sites.length,
  wholeTickMs: Number(wholeMs.toFixed(3)),
  storeSliceMs: Number(storeMs.toFixed(3)),
  roundMs: Number((wholeMs + storeMs).toFixed(3)),
  accountedMs: Number(accounted.toFixed(3)),
  unaccountedMs: Number((wholeMs - accounted).toFixed(3)),
  phases: rows.map((p) => ({ ...p, shareOfTick: Number((p.msPerRound / wholeMs).toFixed(3)) })),
};

for (const p of report.phases) {
  console.log(`  ${p.name.padEnd(18)} ${String(p.msPerRound).padStart(8)} ms/round  ${(p.shareOfTick * 100).toFixed(1)}%`);
}
console.log(`  ${"unaccounted".padEnd(18)} ${String(report.unaccountedMs).padStart(8)} ms/round  ${((report.unaccountedMs / report.wholeTickMs) * 100).toFixed(1)}%`);
console.log(`whole tick ${report.wholeTickMs} ms + store ${report.storeSliceMs} ms = round ${report.roundMs} ms`);
console.log(`PHASE_JSON ${JSON.stringify(report)}`);

db.close();
rmSync(dir, { recursive: true, force: true });
rmSync(COPY, { force: true });
