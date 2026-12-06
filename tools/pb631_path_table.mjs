#!/usr/bin/env node
// PB-631 AC (a): at the end of a 2023 soak, can each blue land piece reach Smolensk?
//
// The answer comes from the SERVER'S OWN planner: move.mjs planOrder(), the same function the
// page's hover preview and a real order call. A plan whose cells are all land is a land path; a
// plan with sea cells is a path BY TRANSPORT (the ground piece becomes cargo on the sea leg); a
// refusal is neither, and the refusal sentence is the reason.
//
// Usage:
//   node tools/pb631_path_table.mjs --store <dir with openchq.sqlite> [--target 180,28] [--json out]
//
// It reads the newest match's final_state (gzipped JSON) from the store. Nothing is written to the
// match: planOrder is a preview and never mutates the piece.

import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { planOrder } from "../web/server/move.mjs";

function args(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 2) out[String(argv[i]).replace(/^--/, "")] = argv[i + 1];
  return out;
}

const opts = args(process.argv);
const store = opts.store || ".";
const [tx, ty] = String(opts.target || "180,28").split(",").map(Number);

const db = new DatabaseSync(path.join(store, "openchq.sqlite"));
const row = db.prepare("select id, era, winner, rounds, final_state from matches order by started_at desc limit 1").get();
if (!row) throw new Error("no match in " + store);
const state = JSON.parse(gunzipSync(row.final_state).toString("utf8"));
db.close();

// A final_state is a snapshot, not a live match: it has no nukes list and the war is over, which
// planOrder refuses for a live order. Previewing a route on a finished board needs the move to be
// planned, not issued; `over` is the only field the refusal reads, so it is cleared for the read.
const match = { ...state, over: false, nukes: state.nukes || [] };
const target = { x: tx, y: ty };

const land = (match.pieces || [])
  .filter((p) => p.side === "blue" && p.domain === "land" && String(p.kind) !== "aircraft")
  .sort((a, b) => String(a.id).localeCompare(String(b.id)));

const rows = [];
for (const piece of land) {
  const plan = planOrder(match, "blue", piece.id, target.x, target.y);
  if (plan && plan.ok) {
    const seaCells = Number(plan.seaSteps) || 0;
    rows.push({
      piece: piece.id,
      kind: piece.kind,
      x: piece.x,
      y: piece.y,
      transport: piece.transport === true,
      reach: seaCells > 0 ? "by-transport" : "land",
      rounds: plan.rounds,
      cells: (plan.path || []).length,
      seaCells,
      reason: null,
    });
  } else {
    rows.push({
      piece: piece.id,
      kind: piece.kind,
      x: piece.x,
      y: piece.y,
      transport: piece.transport === true,
      reach: "neither",
      rounds: null,
      cells: 0,
      seaCells: 0,
      reason: (plan && plan.error) || "no plan",
    });
  }
}

const counts = rows.reduce((acc, r) => (acc[r.reach] = (acc[r.reach] || 0) + 1, acc), {});
const landRows = rows.filter((r) => r.reach === "land");
const seaRows = rows.filter((r) => r.reach === "by-transport");
const noneRows = rows.filter((r) => r.reach === "neither");

const w = (s, n) => String(s).padEnd(n);
console.log("PB-631 AC (a) — blue land pieces at the end of " + row.id + " (era " + row.era + ", round " + row.rounds + ", winner " + row.winner + ")");
console.log("target: Smolensk " + target.x + "," + target.y + " — planner: web/server/move.mjs planOrder()");
console.log("");
console.log(w("piece", 18) + w("kind", 10) + w("cell", 10) + w("reach", 15) + w("rounds", 8) + w("cells", 7) + "reason");
for (const r of rows) {
  console.log(w(r.piece, 18) + w(r.kind, 10) + w(r.x + "," + r.y, 10) + w(r.reach, 15) + w(r.rounds ?? "-", 8) + w(r.cells, 7) + (r.reason || ""));
}
console.log("");
console.log("TOTAL " + rows.length + " blue land pieces: land path " + landRows.length + ", by transport " + seaRows.length + ", neither " + noneRows.length);
if (landRows.length) {
  const best = landRows.slice().sort((a, b) => a.rounds - b.rounds)[0];
  console.log("shortest land route: " + best.piece + " " + best.rounds + " rounds (" + best.cells + " cells)");
}
if (noneRows.length) {
  const why = {};
  for (const r of noneRows) why[r.reason] = (why[r.reason] || 0) + 1;
  console.log("refusals: " + Object.entries(why).map(([k, v]) => v + "x " + k).join("; "));
}

const out = {
  store,
  match: row.id,
  era: row.era,
  rounds: row.rounds,
  winner: row.winner,
  target,
  counts: { land: landRows.length, byTransport: seaRows.length, neither: noneRows.length },
  rows,
};
if (opts.json) {
  writeFileSync(opts.json, JSON.stringify(out, null, 1));
  console.log("json: " + opts.json);
}
