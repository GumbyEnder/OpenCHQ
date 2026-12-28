// PB-1035 AC2: equal-length contested-cell tie measurement, bot-vs-bot, over the T-032 harness
// loop. Owner: game.
//
// The T-032 harness (tools/t032-bot-vs-bot.mjs) is a run-on-load script with no exports, so this
// tool REPLICATES its per-round loop verbatim - PB-257(a) planning off one clone of the pre-round
// snapshot, filing in FILE_SEQUENCE (base: blue first), tickMatch - and adds the one observation
// the harness does not carry: every equal-length opposing-side destination tie, per round, with
// the post-tick outcome. No engine change: every rule read below is the shipped web/server
// module, imported as-is (openMatch, ordersFor, buy, issueOrder, tickMatch, pieceAt, wrapX,
// isAircraft). The harness's own planOrders/fileOrders bodies are copied from
// tools/t032-bot-vs-bot.mjs at base 3368367; if the harness loop moves, this tool moves with it.
//
// A tie, as measured: after both seats' orders are filed and BEFORE the tick, two or more pieces
// of OPPOSING sides whose paths end on the same cell, at the same (minimum) path length. That is
// the PB-1031 arm C shape at run level: the walk queue (move.mjs advance) sorts by path length
// and its sort is stable, so among equal lengths the match.pieces ARRAY ORDER walks first, the
// first walker occupies the cell and the other completes as an engage from its own cell.
//
// Raw counts per block, per seat: contender groups, wins (the seat's contender occupies the cell
// after the tick), losses (the other seat's contender occupies), neither (no contender occupies -
// both held, both engaged from range, or the pre-tick holder stayed). The heldBefore split marks
// the arm-C-empty-cell shape against a contested enemy-held cell.
//
// Usage: node tools/pb1035_tie_seat_probe.mjs [--era 1942] [--seeds 1942,1943,1944]
//        [--rounds 30] [--levels 3:3] [--file-order base|swap] [--out <path>] [--dump-order <n>]
//   --levels   one pairing "a:b"; the mirror plan plays each seed with {blue:a,red:b} AND
//              {blue:b,red:a} (both seat assignments), the harness's own seedPlan shape.
//   --dump-order n   after each match, print the array side-shape and the tail ids so the
//              post-buy insertion order (deal block first, buys appended in filing order) is on
//              the record (AC1's "order after buys" row).

import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardPayload, matchSites } from "../web/server/board.mjs";
import { openMatch } from "../web/server/match.mjs";
import { tickMatch } from "../web/server/tick.mjs";
import { ordersFor } from "../web/server/bot.mjs";
import { buy, seedOwners } from "../web/server/economy.mjs";
import { issueOrder, pieceAt, wrapX } from "../web/server/move.mjs";
import { isAircraft } from "../web/server/air.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(name, fallback) {
  const hit = process.argv.find((row) => row.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return fallback;
}

const ERA = String(arg("era", "1942"));
const SEEDS = String(arg("seeds", "1942,1943,1944")).split(",").map((s) => Number(s.trim()));
const ROUNDS = Math.max(1, Number(arg("rounds", 30)));
const PAIR = String(arg("levels", "3:3")).split(":").map((s) => s.trim());
const FILE_ORDER = String(arg("file-order", "base"));
if (FILE_ORDER !== "base" && FILE_ORDER !== "swap") throw new Error("--file-order must be base or swap");
const OUT = String(arg("out", ""));
const DUMP_ORDER = Number(arg("dump-order", 0)) || 0;
const FILE_SEQUENCE = FILE_ORDER === "swap" ? ["red", "blue"] : ["blue", "red"];

const board = boardPayload();
const sites = matchSites(ERA, board);

// --- the harness loop, copied from tools/t032-bot-vs-bot.mjs at base 3368367 -------------------
const cloneMatch = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

function planOrders(match, side, level) {
  const plan = cloneMatch(match);
  plan.opponentLevel = level;
  const rows = ordersFor(plan, side) || [];
  return {
    side,
    level,
    rows,
    pool: plan.botRepeatPool && typeof plan.botRepeatPool === "object" ? plan.botRepeatPool[side] : undefined,
  };
}

function fileOrders(match, plan, filed) {
  const side = plan.side;
  const remap = new Map();
  for (const row of plan.rows) {
    if (row.type === "bot_buy") {
      const at = row.at || {};
      let result;
      try {
        result = buy(match, side, row.kind || "infantry", at.x, at.y, board, plan.level,
          { allowUnreadySite: row.allowUnreadySite === true });
      } catch (err) {
        result = { error: String((err && err.message) || err) };
      }
      if (result && result.ok) {
        remap.set(row.pieceId, result.piece.id);
        filed.buy += 1;
      } else {
        filed.refused.push({ type: row.type, pieceId: row.pieceId, error: (result && result.error) || "refused" });
      }
      continue;
    }
    if (row.type === "bot_order" || row.type === "bot_defend") {
      const pieceId = remap.has(row.pieceId) ? remap.get(row.pieceId) : row.pieceId;
      const to = row.to || {};
      let result;
      try {
        result = issueOrder(match, side, pieceId, to.x, to.y);
      } catch (err) {
        result = { error: String((err && err.message) || err) };
      }
      if (result && result.ok) {
        if (row.type === "bot_order") filed.order += 1;
        else filed.defend += 1;
      } else {
        filed.refused.push({ type: row.type, pieceId: row.pieceId, error: (result && result.error) || "refused" });
      }
      continue;
    }
    if (row.type === "bot_replan") {
      const piece = match.pieces.find((unit) => unit.id === row.pieceId);
      if (piece) {
        piece.path = [];
        piece.holdRounds = 0;
      }
    }
  }
  if (plan.pool !== undefined) {
    if (!match.botRepeatPool || typeof match.botRepeatPool !== "object") match.botRepeatPool = {};
    match.botRepeatPool[side] = plan.pool;
  }
  return filed;
}

// --- the PB-1035 observation ------------------------------------------------------------------
// Equal-length opposing-side destination ties, filed-orders state, pre-tick.
function scanTies(match) {
  const byDest = new Map();
  for (const [index, piece] of match.pieces.entries()) {
    if (isAircraft(piece)) continue; // a based plane holds air, not the cell under it (T-021)
    if (!Array.isArray(piece.path) || piece.path.length === 0) continue;
    const dest = piece.path[piece.path.length - 1];
    if (!dest) continue;
    const key = wrapX(dest.x) + "," + Number(dest.y);
    if (!byDest.has(key)) byDest.set(key, []);
    byDest.get(key).push({ index, id: piece.id, side: piece.side, pathLen: piece.path.length,
      x: wrapX(piece.x), y: Number(piece.y) });
  }
  const ties = [];
  for (const [key, group] of byDest) {
    if (group.length < 2) continue;
    const minLen = Math.min(...group.map((g) => g.pathLen));
    const contenders = group.filter((g) => g.pathLen === minLen);
    const sides = new Set(contenders.map((g) => g.side));
    if (sides.size < 2) continue; // same-side stacks are not contested-cell ties (PB-097a)
    const [x, y] = key.split(",").map(Number);
    const holder = pieceAt(match, x, y, null);
    ties.push({
      cell: key, minLen,
      heldBefore: Boolean(holder),
      holderSide: holder ? holder.side : null,
      contenders: contenders.map((g) => ({ id: g.id, side: g.side, index: g.index,
        fromX: g.x, fromY: g.y })),
    });
  }
  return ties;
}

// Post-tick outcome for one scanned tie: who (if any) of the contenders ends on the cell.
function resolveTie(match, tie) {
  const [cx, cy] = tie.cell.split(",").map(Number);
  const occupant = pieceAt(match, cx, cy, null);
  const occupantId = occupant ? occupant.id : null;
  tie.winnerSide = null;
  tie.winnerId = null;
  for (const c of tie.contenders) {
    if (c.id === occupantId) {
      tie.winnerSide = c.side;
      tie.winnerId = c.id;
    }
  }
  tie.post = tie.contenders.map((c) => {
    const piece = match.pieces.find((p) => p.id === c.id);
    return {
      id: c.id, side: c.side, index: c.index,
      moved: piece ? (wrapX(piece.x) !== c.fromX || Number(piece.y) !== c.fromY) : null,
      alive: piece ? Number(piece.strength) > 0 : false,
      fighting: piece ? piece.fighting || null : "gone",
    };
  });
  return tie;
}

function sideShape(match) {
  const runs = [];
  for (const p of match.pieces) {
    if (runs.length && runs[runs.length - 1].side === p.side) runs[runs.length - 1].n += 1;
    else runs.push({ side: p.side, n: 1 });
  }
  return runs.map((r) => r.side[0].toUpperCase() + r.n).join("");
}

function playMatch({ seed, index, levels }) {
  const match = openMatch(ERA, sites, { seed, opponentLevel: 3 });
  match.seats = { blue: { username: "Bot A", kind: "bot" }, red: { username: "Bot B", kind: "bot" } };
  match.clock = "running";
  seedOwners(match);
  const tieRows = [];
  let bought = { blue: 0, red: 0 };
  while (!match.over && match.round < ROUNDS) {
    const plans = { blue: planOrders(match, "blue", levels.blue), red: planOrders(match, "red", levels.red) };
    for (const side of FILE_SEQUENCE) {
      const filed = fileOrders(match, plans[side], { buy: 0, order: 0, defend: 0, refused: [] });
      bought[side] += filed.buy;
    }
    // observation window: filed orders, pre-tick
    const ties = scanTies(match);
    tickMatch(match);
    for (const tie of ties) tieRows.push({ round: Number(match.round), ...resolveTie(match, tie) });
  }
  const row = {
    match: index, seed, levels: { blue: levels.blue, red: levels.red },
    rounds: match.round, over: Boolean(match.over),
    bought,
    finalShape: sideShape(match),
    tailIds: match.pieces.slice(-8).map((p) => p.id),
    ties: tieRows,
  };
  if (DUMP_ORDER) {
    console.log(`m${index} seed ${seed} ${levels.blue}v${levels.red} file-order ${FILE_ORDER}: ` +
      `final shape ${row.finalShape}, buys ${bought.blue}/${bought.red}`);
    console.log(`  tail ids: ${row.tailIds.join(", ")}`);
  }
  return row;
}

// --- the run ----------------------------------------------------------------------------------
const rows = [];
let index = 0;
for (const seed of SEEDS) {
  // the harness mirror shape: each seed played with both seat assignments
  for (const levels of [{ blue: PAIR[0], red: PAIR[1] }, { blue: PAIR[1], red: PAIR[0] }]) {
    index += 1;
    rows.push(playMatch({ seed, index, levels }));
  }
}

// --- the tally --------------------------------------------------------------------------------
const tally = { blue: { contender: 0, win: 0, loss: 0, neither: 0 }, red: { contender: 0, win: 0, loss: 0, neither: 0 } };
const byShape = { emptyCell: { ...JSON.parse(JSON.stringify(tally)) }, heldCell: { ...JSON.parse(JSON.stringify(tally)) } };
let tieGroups = 0;
for (const row of rows) {
  for (const tie of row.ties) {
    tieGroups += 1;
    const bucket = tie.heldBefore ? byShape.heldCell : byShape.emptyCell;
    for (const side of ["blue", "red"]) {
      const mine = tie.contenders.filter((c) => c.side === side);
      if (!mine.length) continue;
      for (const target of [tally, bucket]) {
        target[side].contender += 1;
        if (tie.winnerSide === side) target[side].win += 1;
        else if (tie.winnerSide && tie.winnerSide !== side) target[side].loss += 1;
        else target[side].neither += 1;
      }
    }
  }
}

const report = {
  task: "PB-1035 AC2 contested-cell tie seat probe",
  era: ERA,
  seeds: SEEDS,
  rounds: ROUNDS,
  levels: { blue: PAIR[0], red: PAIR[1] },
  fileOrder: FILE_ORDER,
  seatAssignments: "mirror - each seed played with both seat assignments (harness seedPlan shape)",
  tieDefinition: "post-filing, pre-tick: opposing-side pieces whose paths end on one cell at the same minimum path length (PB-1031 arm C shape at run level)",
  winnerDefinition: "the contender occupying the cell after tickMatch; 'neither' = no contender occupies (both held, both engaged from range, or the pre-tick holder stayed)",
  matches: rows.length,
  tieGroups,
  tally,
  byShape,
  rows: rows.map((row) => ({ ...row, ties: row.ties.length })),
  tieDetail: rows.flatMap((row) => row.ties.map((tie) => ({ match: row.match, seed: row.seed, ...tie }))),
};

console.log("PB1035_TIE_PROBE era=" + ERA + " seeds=" + SEEDS.join(",") + " rounds=" + ROUNDS +
  " levels=" + PAIR.join(":") + " file-order=" + FILE_ORDER);
console.log("matches=" + rows.length + " tieGroups=" + tieGroups);
for (const side of ["blue", "red"]) {
  console.log(`seat ${side}: contender=${tally[side].contender} win=${tally[side].win} loss=${tally[side].loss} neither=${tally[side].neither}`);
}
console.log("empty-cell shape: blue " + JSON.stringify(byShape.emptyCell.blue) + " red " + JSON.stringify(byShape.emptyCell.red));
console.log("held-cell shape:  blue " + JSON.stringify(byShape.heldCell.blue) + " red " + JSON.stringify(byShape.heldCell.red));

if (OUT) {
  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log("wrote " + OUT);
}