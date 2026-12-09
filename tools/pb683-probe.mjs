// PB-683: PB-636's premise re-measured on the shipped 2023 board (In 1200 / Out 450).
// Not committed; a probe. Run from the worktree root:
//   OPENCHQ_DATA=/mnt/nas/Projects/Command HQ/modern/extracted node tools/pb683-probe.mjs
//
// Shape copied from tools/t032-bot-vs-bot.mjs: both seats plan off one pre-round snapshot, then the
// rows are filed in base order, then tickMatch. Refusals are counted, never swallowed.

import { boardPayload, matchSites } from "../web/server/board.mjs";
import { openMatch } from "../web/server/match.mjs";
import { tickMatch } from "../web/server/tick.mjs";
import { ordersFor } from "../web/server/bot.mjs";
import { buy, seedOwners, payoutFor, payingCities } from "../web/server/economy.mjs";
import { issueOrder } from "../web/server/move.mjs";
import { spareActionPassCap } from "../web/server/rules.mjs";
import { oilFlow, oilReadout } from "../web/server/resources.mjs";

const ERA = "2023";
const LEVEL = 3;
const ROUNDS = 60;
const SEEDS = (process.argv.find((a) => a.startsWith("--seeds=")) || "--seeds=1942,7,2023")
  .split("=")[1].split(",").map(Number);
const BOARD = boardPayload();
const SITES = matchSites(ERA, BOARD);
const clone = (v) => structuredClone(v);

function plan(match, side) {
  const c = clone(match);
  c.opponentLevel = LEVEL;
  return { side, rows: ordersFor(c, side) || [], pool: c.botRepeatPool && c.botRepeatPool[side] };
}

function file(match, pl, tally) {
  const remap = new Map();
  for (const row of pl.rows) {
    if (row.type === "bot_buy") {
      const at = row.at || {};
      let r;
      try {
        r = buy(match, pl.side, row.kind || "infantry", at.x, at.y, BOARD, LEVEL,
          { allowUnreadySite: row.allowUnreadySite === true });
      } catch (e) { r = { error: String((e && e.message) || e) }; }
      if (r && r.ok) { remap.set(row.pieceId, r.piece.id); tally.buy += 1; }
      else tally.refused.push("buy:" + String((r && r.error) || "refused"));
      continue;
    }
    if (row.type === "bot_order" || row.type === "bot_defend") {
      const id = remap.has(row.pieceId) ? remap.get(row.pieceId) : row.pieceId;
      const to = row.to || row.site || {};
      let r;
      try { r = issueOrder(match, pl.side, id, to.x, to.y); }
      catch (e) { r = { error: String((e && e.message) || e) }; }
      if (r && r.ok) { if (row.type === "bot_order") tally.order += 1; else tally.defend += 1; }
      else tally.refused.push(row.type + ":" + String((r && r.error) || "refused"));
    }
  }
  if (pl.pool !== undefined) {
    if (!match.botRepeatPool) match.botRepeatPool = {};
    match.botRepeatPool[pl.side] = pl.pool;
  }
}

function play(seed) {
  const match = openMatch(ERA, SITES, { seed, opponentLevel: LEVEL });
  match.seats = { blue: { username: "Bot A", kind: "bot" }, red: { username: "Bot B", kind: "bot" } };
  match.clock = "running";
  seedOwners(match);
  const cap = spareActionPassCap();
  const tally = { blue: { buy: 0, order: 0, defend: 0, refused: [] }, red: { buy: 0, order: 0, defend: 0, refused: [] } };
  const pieceRow = (side) => {
    const own = match.pieces.filter((p) => p.side === side && Number(p.strength) > 0);
    const by = (d) => own.filter((p) => p.domain === d).length;
    return { n: own.length, land: by("land"), sea: by("sea"), air: by("air") };
  };
  const cashOf = (side) => (match.sides && match.sides[side] ? match.sides[side].cash : null);
  const oilOf = (side) => {
    const flow = oilFlow(match, side);
    const read = oilReadout(match, side);
    return { in: flow && flow.in, out: flow && flow.out, cityOut: flow && flow.cityOut, pieceOut: flow && flow.pieceOut,
      flagOut: flow && flow.flagOut, fields: flow && flow.fields, cities: flow && flow.cities,
      held: read && read.held, short: read && read.short, unmet: read && read.unmet };
  };
  const opening = {
    blue: { cash: cashOf("blue"), pay: payoutFor(match, "blue"), sites: payingCities(match, "blue").length, pieces: pieceRow("blue"), oil: oilOf("blue") },
    red: { cash: cashOf("red"), pay: payoutFor(match, "red"), sites: payingCities(match, "red").length, pieces: pieceRow("red"), oil: oilOf("red") },
  };
  const trail = [];
  let round0 = null;
  while (!match.over && match.round < ROUNDS) {
    const plans = { blue: plan(match, "blue"), red: plan(match, "red") };
    const per = { blue: { buy: 0, order: 0, defend: 0 }, red: { buy: 0, order: 0, defend: 0 } };
    for (const side of ["blue", "red"]) {
      for (const row of plans[side].rows) {
        if (row.type === "bot_buy") per[side].buy += 1;
        if (row.type === "bot_order") per[side].order += 1;
        if (row.type === "bot_defend") per[side].defend += 1;
      }
      const t = { buy: 0, order: 0, defend: 0, refused: [] };
      file(match, plans[side], t);
      tally[side].buy += t.buy; tally[side].order += t.order; tally[side].defend += t.defend;
      tally[side].refused.push(...t.refused.map((x) => "r" + match.round + " " + x));
    }
    if (round0 === null) round0 = { plans: per, cap, armyBudget: { blue: Math.max(0, cap - per.blue.buy - per.blue.defend), red: Math.max(0, cap - per.red.buy - per.red.defend) } };
    tickMatch(match);
    if (match.round % 10 === 0 || match.over) {
      trail.push({
        round: match.round,
        blue: { cash: cashOf("blue"), pieces: pieceRow("blue"), pay: payoutFor(match, "blue").amount, oil: oilOf("blue") },
        red: { cash: cashOf("red"), pieces: pieceRow("red"), pay: payoutFor(match, "red").amount, oil: oilOf("red") },
      });
    }
  }
  return {
    seed,
    cap,
    opening,
    round0,
    rounds: match.round,
    over: !!match.over,
    winner: match.winner || null,
    endKind: match.endKind || match.end || null,
    tally,
    end: {
      blue: { cash: cashOf("blue"), pay: payoutFor(match, "blue"), pieces: pieceRow("blue"), cities: payingCities(match, "blue"), oil: oilOf("blue") },
      red: { cash: cashOf("red"), pay: payoutFor(match, "red"), pieces: pieceRow("red"), cities: payingCities(match, "red"), oil: oilOf("red") },
    },
    trail,
  };
}

const out = SEEDS.map(play);
console.log(JSON.stringify(out, null, 2));
