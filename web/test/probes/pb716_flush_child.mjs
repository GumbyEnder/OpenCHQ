#!/usr/bin/env node
// PB-716 AC(2) child: write real rooms through the server's own flush, and record every round the
// flush has RETURNED for. It never exits on its own - the node kills it with SIGKILL.
//
//   node web/test/probes/pb716_flush_child.mjs <data-dir> <progress-file> [rooms]
//
// A progress line is appended only AFTER flushRooms() has returned, so each line names a round
// whose commit is on disk. A fresh process must see at least as far as the last line.
import { appendFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";

const [mode, dataDir, progress, roomsArg] = process.argv[2] === "--verify"
  ? ["verify", process.argv[3], null, null]
  : ["write", process.argv[2], process.argv[3], process.argv[4]];
if (!dataDir || (mode === "write" && !progress)) {
  console.error("usage: pb716_flush_child.mjs [--verify] <data-dir> [progress-file] [rooms]");
  process.exit(64);
}
process.env.OPENCHQ_WEB_DATA = path.resolve(dataDir);
mkdirSync(process.env.OPENCHQ_WEB_DATA, { recursive: true });

if (mode === "verify") {
  const { loadRooms } = await import("../../server/rooms.mjs");
  const rows = loadRooms();
  const rounds = {};
  for (const row of rows) rounds[row.id] = row.match && Number(row.match.round);
  console.log("PB716_LOAD " + JSON.stringify({ count: rows.length, rounds }));
  process.exit(0);
}

const ROOMS = Math.max(30, Number(roomsArg || 120));
const ROUND_SECONDS = 0.14;

const { boardPayload } = await import("../../server/board.mjs");
const { openMatch } = await import("../../server/match.mjs");
const { resourceSpec } = await import("../../server/resources.mjs");
const { tickMatch } = await import("../../server/tick.mjs");
const { flushRooms, flushWindow } = await import("../../server/rooms.mjs");

let sites = [];
try {
  const payload = boardPayload();
  if (Array.isArray(payload.sites) && payload.sites.length) sites = payload.sites;
} catch { /* capitals only */ }
if (!sites.length) sites = [
  { id: "cap-blue", name: "Washington", x: 79, y: 44, kind: "capital" },
  { id: "cap-red", name: "Moscow", x: 183, y: 25, kind: "capital" },
];

const lane = (x, y) => Array.from({ length: 60 }, (_, s) => ({ x: (x + s + 1) % 320, y, pace: 1 }));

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
  for (let k = 0; k < 8; k++) {
    const side = k % 2 ? "red" : "blue";
    match.pieces.push({
      id: `${side}:crash:${k}`, side, domain: "land", kind: "infantry",
      x: (i * 13 + k * 17) % 320, y: 60 + k * 5, path: [], pace: 1,
      facing: null, fighting: null, shots: 0,
    });
  }
  match.pieces[0].path = lane(match.pieces[0].x, match.pieces[0].y);
  return { id: `crash-${i}`, mode: "bot", era: "1986", clock: "running", note: "", seats: {}, match };
}

const rooms = Array.from({ length: ROOMS }, (_, i) => makeRoom(i));
const WINDOW = flushWindow(ROUND_SECONDS);
let cursor = 0;
let round = 0;
for (;;) {
  round += 1;
  for (const room of rooms) {
    const marcher = room.match.pieces[0];
    if (marcher && marcher.path.length === 0) marcher.path = lane(marcher.x, marcher.y);
    tickMatch(room.match);
    room.dirty = true;
  }
  const res = flushRooms(rooms, cursor, WINDOW);
  cursor = res.cursor;
  // A completed round, and the rows it committed. Recorded only after the commit returned.
  const clean = rooms.filter((room) => !room.dirty).map((room) => room.id);
  appendFileSync(progress, JSON.stringify({ round, written: res.written, clean }) + "\n");
}
