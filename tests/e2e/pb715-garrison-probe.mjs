// PB-715 probe: why the T-010 1986 full-match leg cannot end by capitals.
//
//   node tests/e2e/pb715-garrison-probe.mjs
//
// No browser and no server: the shipped engine is driven the way a room drives it (bot orders, then
// one tick), so every line below is a property of the commit under the worktree.
//
// The two arms differ in ONE thing - whether the bot seat spends the cold war buying, which is what
// a served 1986 room does at the deal (`bot <room> r1 buy infantry at 183,25` is Moscow's own cell;
// see tests/e2e/README.md, "T-010's 1986 arm"). Everything else is the leg's own arm: every blue land
// piece is ordered at the enemy capital, and every idle one is re-tasked at it every third round.
//
//   A (control, PROBE_SETUP_PASSES=0): the capital is undefended, a piece arrives, blue wins at r44.
//   B (as served, PROBE_SETUP_PASSES>0): the cold-war buys do NOT garrison Moscow - they land beside
//     BLUE's capitals (77,60 / 266,38 / 76,61 at every level 2-5, printed on the ARM line) and
//     Moscow's cell holds no red piece at the deal, after the passes, or through r160 of the arm
//     (measured; the arm then runs to 400 with the capital still red).
//     What ends the leg is red's existing field strength: the column is destroyed before it
//     arrives (nearest blue land piece 12 cells out across the 400-round arm), so there is no
//     capture and no end at any round count.
//
// Why B cannot end, cited rather than asserted: the leg's arm marches the opening pieces one at a
// time, and one piece at a time cannot take a defended capital whatever the round cap -
// web/test/nodes/t015_capital.mjs arm 1 (a lone tank vs a dug-in 100-strength garrison on a capital:
// tank dead, capital red) beside arm 2 (an UNDEFENDED capital still falls on arrival), and
// docs/re/AI.md 8 (a capital's own garrison stays and fights; measured, `duel-original.txt`). Those
// pins also explain why the served room's own log line `bot <room> r1 buy infantry at 183,25`
// (Moscow's cell, measured on live 07b0b6f) matters: this probe's arm buys before blue's opening
// orders are placed, so its three buys go beside blue's capitals instead - the arm graded here is
// the column's death, not a garrison on Moscow.
import { matchSites } from "../../web/server/board.mjs";
import { openMatch } from "../../web/server/match.mjs";
import { tickMatch } from "../../web/server/tick.mjs";
import { seedOwners } from "../../web/server/economy.mjs";
import { holderOf } from "../../web/server/capitals.mjs";
import { ordersFor } from "../../web/server/bot.mjs";
import { peaceActive, resumeWar } from "../../web/server/peace.mjs";
import { issueOrder, planOrder } from "../../web/server/move.mjs";

const ERA = "1986";
const HOME = "Moscow";
const ROUNDS = Number(process.env.PROBE_ROUNDS || 400);
const LEVEL = Number(process.env.PROBE_LEVEL || "") || null;
const PASSES = Number(process.env.PROBE_SETUP_PASSES ?? 9);

const caps = (m) => (m.capitalSet && Array.isArray(m.capitalSet.list) ? m.capitalSet.list : []);
const capByName = (m, name) =>
  caps(m).find((c) => String(c.name).toLowerCase() === name.toLowerCase()) || null;
const siteOf = (m, cap) => (m.sites || []).find((s) => Number(s.id) === Number(cap.siteId)) || null;
const onCell = (m, cell) =>
  (m.pieces || []).filter((p) => Number(p.x) === Number(cell.x) && Number(p.y) === Number(cell.y));
const land = (m, side) => (m.pieces || []).filter((p) => p.side === side && p.domain === "land");

function dealt() {
  const options = { handicapSide: "red", seed: 57 };
  if (LEVEL) options.opponentLevel = LEVEL;
  const m = openMatch(ERA, matchSites(ERA), options);
  m.clock = "running";
  m.seats = { blue: { kind: "human" }, red: { kind: "bot" } };
  seedOwners(m);
  return m;
}

// One arm of the leg: every blue land piece at the enemy capital, idle ones re-tasked every 3rd
// round (full-match.mjs's own cadence), the red seat taking its normal orders each round.
function arm(m, site, label) {
  const routed = [];
  for (const piece of land(m, "blue")) {
    const plan = planOrder(m, "blue", piece.id, site.x, site.y);
    if (plan && !plan.error) { issueOrder(m, "blue", piece.id, site.x, site.y); routed.push(plan.path.length); }
  }
  let lastRetask = 0, captured = null;
  let nearestBlueLand = null;
  const marks = [];
  for (let round = 1; round <= ROUNDS; round++) {
    ordersFor(m, "red", { setup: false });
    tickMatch(m);
    // PB-715 re-cut: "the column is destroyed before it arrives" is a distance claim, so measure it.
    for (const p of land(m, "blue")) {
      const d = Math.max(Math.abs(Number(p.x) - Number(site.x)), Math.abs(Number(p.y) - Number(site.y)));
      if (nearestBlueLand === null || d < nearestBlueLand) nearestBlueLand = d;
    }
    if (captured === null && holderOf(m, cap) === "blue") captured = m.round;
    if (round - lastRetask >= 3) {
      lastRetask = round;
      for (const p of land(m, "blue").filter((p) => !(p.path || []).length && !p.fighting).slice(0, 2)) {
        const plan = planOrder(m, "blue", p.id, site.x, site.y);
        if (plan && !plan.error) issueOrder(m, "blue", p.id, site.x, site.y);
      }
    }
    if (round % 50 === 0) {
      marks.push({ round: m.round, blueLand: land(m, "blue").length, red: (m.pieces || []).filter((p) => p.side === "red").length });
    }
    if (captured !== null || m.over) break;
  }
  console.log(label + " " + JSON.stringify({
    routedPaths: routed, capturedAtRound: captured, over: Boolean(m.over), winner: m.winner || null,
    holder: holderOf(m, cap), rounds: m.round, nearestBlueLandDist: nearestBlueLand, marks,
  }));
}

// ---- the board as dealt, and the two arms ------------------------------------------------
const m0 = dealt();
const cap = capByName(m0, HOME);
const site = siteOf(m0, cap);
console.log("BOARD " + JSON.stringify(caps(m0).map((c) => {
  const s = siteOf(m0, c);
  return { name: c.name, cell: [s.x, s.y], holder: holderOf(m0, c), standing: (s ? onCell(m0, s) : []).length };
})));
console.log("DEALT blueLand=" + land(m0, "blue").length + " redPieces=" + (m0.pieces || []).filter((p) => p.side === "red").length);

for (const passes of [0, PASSES]) {
  const m = dealt();
  const s = siteOf(m, capByName(m, HOME));
  const beforeIds = new Set((m.pieces || []).map((p) => p.id));
  if (peaceActive(m)) {
    for (let i = 0; i < passes; i++) {
      try { ordersFor(m, "red", { setup: true }); } catch { /* a refusal is a fact about the purse */ }
    }
    m.peace.units = 0;
    resumeWar(m, "blue", m.round);
  }
  // PB-715 re-cut: the cold-war passes are only evidence if the record can see WHERE they bought.
  // The 5c36468 text claimed they "stand a defender on the capital"; this line is what refuted it.
  const coldWarBuys = (m.pieces || []).filter((p) => !beforeIds.has(p.id)).map((p) => p.kind + "@" + p.x + "," + p.y);
  const garrison = onCell(m, s).filter((p) => p.side === "red");
  console.log("ARM setupPasses=" + passes + " redPieces=" + (m.pieces || []).filter((p) => p.side === "red").length
    + " coldWarBuys=" + JSON.stringify(coldWarBuys)
    + " garrisonOn" + HOME + "=" + JSON.stringify(garrison.map((p) => p.kind + ":" + Math.round(p.strength))));
  arm(m, s, passes === 0 ? "CONTROL" : "ASSERVED");
}
