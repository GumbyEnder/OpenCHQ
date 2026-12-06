// PB-631: the soak's policy decisions, pure and testable without a browser.
//
// The 2023 seed-1 soak went dry at r6 with 347,850 cash in hand: the policy bought 26 tanks
// against 3 oil fields (In 600) and 12 cities + base (Out 800 before a single piece), and a tank
// is charged 29 fuel for a cell of walking. The reserve could not last six rounds, and the army
// never reached the coast. The harness bug is supply, not the hop distance: the march was fine,
// the fuel bill was never read.
//
// So the decisions live here, where a node test can feed them frames instead of a 600-round war:
//   fuelBudget   production minus the standing bill, from the seat's own OIL readout
//   fuelShort    can this side move every piece one cell a round?
//   mayBuy       buy only what production can still move (one opening unit is allowed from the
//                reserve, or a side with no ground unit could never take the field that pays)
//   oilTargets   fields this side does not hold (subtype 5)
//   pickOrders   idle pieces AND stalled ones — a piece that has carried a path for STALL_ROUNDS
//                without a cell of movement is re-ordered, not left waiting forever
//
// The numbers are config/game.json's own (resources.fuel); nothing here hard-codes a cost.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const FUEL = (() => {
  try {
    return JSON.parse(readFileSync(path.resolve(here, "..", "..", "config", "game.json"), "utf8")).resources?.fuel || null;
  } catch {
    return null;
  }
})();

export const STALL_ROUNDS = 5;
const CELL_W = 320;

export const PER_PIECE = Number(FUEL?.perPiece ?? 0);
export const PER_AIR = Number(FUEL?.outPerAirUnit ?? 0);
export const MOVE_COST = (kind) => Number(FUEL?.moveCostByKind?.[String(kind)] ?? 0);

const wrapDelta = (from, to) => {
  const raw = Number(to) - Number(from);
  const w = ((raw % CELL_W) + CELL_W) % CELL_W;
  return w > CELL_W / 2 ? w - CELL_W : w;
};
export const cheb = (a, b) => Math.max(Math.abs(wrapDelta(a.x, b.x)), Math.abs(Number(b.y) - Number(a.y)));

// The hop ladder an order is attempted at (Manual p.21, path cost 100): a single order from
// Washington to Berlin is refused, a 24-cell hop is not. `ks` is the order the caller tries them in;
// the soak shuffles that list with its policy seed, the node test uses the plain ladder. The FIRST
// cell here is the outcome a re-order owes: it has to differ from the piece's own cell, or the
// "re-order" changed nothing (PM 13908 §2).
export function hopCell(from, target, dist, k) {
  // PB-644: the x component is the one that wraps, and the direction is target - from. This line
  // called wrapDelta(target, from) against a helper whose parameters are (from, to), so the hop
  // walked AWAY from the objective across the seam: the re-order ladder never landed a step and
  // the soak's march stalled (bisect: first bad 7f77130, the inverted dx dates from 48caf31).
  // soak.mjs:379 has always called its own (to, from) helper correctly.
  const dx = wrapDelta(from.x, target.x);
  const dy = Number(target.y) - Number(from.y);
  const t = Math.min(1, k / Math.max(1, dist));
  return { x: from.x + Math.round(dx * t), y: Number(from.y) + Math.round(dy * t) };
}

export function hopCells(from, target, ks = [24, 16, 10, 6, 3]) {
  const cell = { x: Number(from.x ?? from[4]), y: Number(from.y ?? from[5]) };
  const dist = cheb(cell, target);
  const out = [];
  if (dist <= 8) out.push({ x: target.x, y: target.y });
  for (const k of ks) if (dist > k) out.push(hopCell(cell, target, dist, k));
  if (dist > 8) out.push({ x: target.x, y: target.y });
  return out.filter((hop) => cheb(cell, hop) > 0);
}

export function siteById(f) {
  const out = new Map();
  for (const s of f.sites) out.set(String(s[0]), { id: s[0], kind: s[1], type: s[2], owner: s[3], name: s[4], x: s[5], y: s[6] });
  return out;
}

export function enemyCapitals(f) {
  const byId = siteById(f);
  const list = [];
  for (const [siteId, name, owner] of f.capitals) {
    if (owner === f.you) continue;
    const site = byId.get(String(siteId));
    if (!site) continue;
    list.push({ id: siteId, name: site.name || name, x: site.x, y: site.y, owner });
  }
  return list;
}

export function nearestOf(cell, list) {
  let best = null;
  for (const target of list) {
    const d = cheb(cell, target);
    if (!best || d < best.d) best = { target, d };
  }
  return best;
}

// A ground piece the policy could still order: not an aircraft, not a hull, not fighting.
export function marchable(f) {
  return f.pieces.filter((p) => p[1] === f.you && p[2] === "land" && String(p[3]) !== "aircraft" && !p[8]);
}

// Oil fields this side does not hold. sitetype.mjs: subtype 5 is an oil field.
export function oilTargets(f) {
  const out = [];
  for (const s of f.sites) {
    if (Number(s[2]) !== 5) continue;
    if (s[3] === f.you) continue;
    out.push({ id: s[0], name: s[4], x: s[5], y: s[6], owner: s[3] ?? null });
  }
  return out;
}

// The seat's OIL readout in the policy's terms: production, the bill the side pays whatever it
// does (`fixed`: cities + base + air), the reserve, and the pieces. demand is the round's bill
// (cities*outPerCity + outBase + perPiece*pieces + perAir*air), so the fixed part is recovered by
// subtracting the piece terms.
export function fuelBudget(f) {
  if (!FUEL || !f.oil) return null;
  // A free era (1918/1942) lists an In/Out budget but never pays it: the seat's own readout says
  // `uses: false` and `demand: null`. There is no ledger to plan around, and parking there would
  // stop a war the original lets run - so the policy reads it as "no budget", exactly like an era
  // with no fuel spec at all.
  if (f.oil.uses === false) return null;
  if (f.oil.demand === null || f.oil.demand === undefined) return null;
  const mine = f.pieces.filter((p) => p[1] === f.you);
  const air = mine.filter((p) => String(p[3]) === "aircraft").length;
  const pieces = mine.length - air;
  const demand = Number(f.oil.demand);
  const supply = Number(f.oil.in);
  if (!Number.isFinite(demand) || !Number.isFinite(supply)) return null;
  const fixed = demand - PER_PIECE * pieces - PER_AIR * air;
  return { supply, fixed, held: Number(f.oil.held), pieces, air };
}

export function fuelShort(f) {
  const budget = fuelBudget(f);
  if (!budget) return false;
  const moving = budget.fixed + budget.pieces * (PER_PIECE + MOVE_COST("tank")) + budget.air * PER_AIR;
  return moving > budget.supply;
}

// The BILL, and only the bill, names a side that is losing oil (PM 13970 §1/§2). supply <= fixed
// means production cannot pay the cities, base and air it stands on; `<=` is the 9a5e4f1 equality
// edge, where production pays the bill and leaves NOTHING to walk. fuelShort() is a MARCH test (can
// every piece move one cell) and is report-only from here: on 1986 it is true while the bill is
// paid, and gating a park on it withheld 12 of 31 pieces from a war the parent wins.
export function billShort(f) {
  const budget = fuelBudget(f);
  return Boolean(budget) && budget.supply <= budget.fixed;
}

// A plane's own standing cost is the test (PM 13975 §4): refuse the air buy when supply <= fixed +
// PER_AIR, i.e. when the plane would leave the bill unpaid. 1986 (2200 vs 1750+20) may buy air;
// 2023 (600 vs 800) may not.
export function airRefused(f) {
  const budget = fuelBudget(f);
  return Boolean(budget) && budget.supply <= budget.fixed + PER_AIR;
}

// The round's goal, one exported key with TWO callers (PM 13975 §3, frodo 13978 §8.4): pickOrders'
// march and the harness driver's BUY anchor. A side that cannot pay its bill heads for the nearest
// unheld well; every other side heads for the enemy capital. The driver used to key its BUY anchor on
// fuelShort() while pickOrders keyed the march on the bill, so 1986 bought toward a well and marched
// on Moscow at the same time. It is extracted rather than inlined because an arm cannot grade a const
// inside act(): the extraction is what makes item 3 gradeable.
export function buyGoal(f) {
  const fields = oilTargets(f);
  const cap = enemyCapitals(f);
  const oil = billShort(f) && fields.length > 0;
  return { goal: oil ? fields : cap, why: oil ? "oil" : "capital" };
}

// One more piece is affordable only if every piece can still move one cell a round after it.
export function mayBuy(f, kind) {
  const budget = fuelBudget(f);
  if (!budget) return true; // no fuel readout in this era: the old "buy what you can pay for" rule
  const per = PER_PIECE + (String(kind) === "aircraft" ? PER_AIR : MOVE_COST(kind));
  const after = budget.fixed + (budget.pieces + 1) * per + budget.air * PER_AIR;
  if (after <= budget.supply) return true;
  // The opening exception: a side with no ground unit may buy one from the reserve, because
  // otherwise it can never take the field that would pay for the army.
  return marchable(f).length === 0 && budget.held > 400 && oilTargets(f).length > 0;
}

export function oilLine(f) {
  const budget = fuelBudget(f);
  if (!budget) return { short: false, in: null, fixed: null, held: null, pieces: null, wells: null };
  return {
    short: fuelShort(f),
    in: budget.supply,
    fixed: budget.fixed,
    held: budget.held,
    pieces: budget.pieces + budget.air,
    wells: Number.isFinite(Number(f.oil?.wells)) ? Number(f.oil.wells) : null,
  };
}

// Rounds since this piece last changed cell. The map is the caller's (one per run).
export function stalledFor(piece, round, seenAt) {
  const id = piece[0];
  const key = Number(piece[4]) + "," + Number(piece[5]);
  const last = seenAt.get(id);
  if (!last || last.key !== key) {
    seenAt.set(id, { key, round: Number(round) });
    return 0;
  }
  return Number(round) - Number(last.round);
}

// The dearest single move this side could pay for: a land piece's standing term plus one cell of the
// costliest board kind. Parking is argued against THIS price, not against the cheapest piece, so
// "the side can pay to walk k pieces" is a floor that holds whatever mix it actually owns.
export function moverCost(f) {
  const kinds = marchable(f).map((p) => String(p[3]));
  const worst = kinds.length ? Math.max(...kinds.map((kind) => MOVE_COST(kind))) : MOVE_COST("tank");
  return PER_PIECE + worst;
}

// How many pieces production can still pay to WALK this round, after the fixed bill (cities + base)
// and the air term. Zero is a real answer: the side is short and every walker deepens the deficit.
export function affordableMovers(f) {
  const budget = fuelBudget(f);
  if (!budget) return Infinity; // no fuel readout in this era: there is nothing to budget
  const left = budget.supply - budget.fixed - budget.air * PER_AIR;
  const price = moverCost(f);
  if (!(price > 0)) return Infinity;
  return Math.max(0, Math.floor(left / price));
}

// PB-631 one-walker (PM 13923.1): production pays for no walker, but the RESERVE may still pay for
// ONE piece's whole march toward the nearest unheld well. It is allowed only when the reserve covers
// that piece's entire path cost (cells x the kind's move charge) plus one round of the fixed bill
// (cities + base + air) - so the walk cannot leave the side owing the bill it was already short of.
// Standing still for 600 rounds while holding a 3,000 reserve passes the letter of AC (c) and not
// its point: a player spends the reserve on the one piece that can take the field that ends the
// shortage. `candidates` are the round's orderable rows, already aimed at the goal, so the walker
// inherits the field target and the re-order/stall semantics instead of a second targeting rule.
export function reserveWalker(f, candidates, opts = {}) {
  const budget = fuelBudget(f);
  if (!budget) return null;
  if (!oilTargets(f).length) return null;
  const stallRounds = Number(opts.stallRounds ?? STALL_ROUNDS);
  const priced = candidates
    .filter((row) => row.near)
    .filter((row) => Number(row.piece[7]) === 0 || row.stalled >= stallRounds)
    .map((row) => ({ ...row, pathCost: row.near.d * MOVE_COST(row.piece[3]) }))
    .sort((a, b) => a.pathCost - b.pathCost);
  const pick = priced[0];
  if (!pick) return null;
  return budget.held >= pick.pathCost + budget.fixed ? pick : null;
}

// The pieces to order this round, most urgent first: a stalled piece (it still carries a path and
// has not moved) before an idle one, nearest target first within each. `again` marks the re-order,
// which is what AC (b) counts.
//
// PB-631 bill-park (PM 13970 §1): a side parks only when its PRODUCTION cannot pay the BILL
// (supply <= fixed) and the board gives it both a well and a capital to choose between. That side is
// losing oil every round, so it spends its one reserve march on the field that ends the shortage and
// parks the rest. A side that pays its bill but cannot move every piece (the 1986 opening: In 2200
// against fixed 1750 with 31 ground pieces) is NOT parked - the parent marched all 31 while short
// and won at r74/r90, and withholding 12 of them was the regression. fuelShort() no longer gates
// anything; it stays in the report.
export function pickOrders(f, seenAt, opts = {}) {
  const stallRounds = Number(opts.stallRounds ?? STALL_ROUNDS);
  const limit = Number(opts.limit ?? 2);
  const fields = oilTargets(f);
  const capitals = enemyCapitals(f);
  const bill = billShort(f);
  const { goal } = buyGoal(f);
  const rows = marchable(f)
    .map((p) => ({
      piece: p,
      near: nearestOf({ x: p[4], y: p[5] }, goal),
      stalled: Number(p[7]) > 0 ? stalledFor(p, f.round, seenAt) : 0,
    }))
    .filter((row) => row.near);
  const orderable = rows.filter((row) => (Number(row.piece[7]) === 0 || row.stalled >= stallRounds));
  if (bill && fields.length && capitals.length) {
    // Bill-short leaves zero affordable walkers by definition (supply - fixed <= 0), so `keep` is
    // empty unless the reserve pays for exactly one whole march toward the nearest well (PM 13923.1),
    // and never a second.
    let keep = orderable
      .slice()
      .sort((a, b) => a.near.d - b.near.d || (Number(b.piece[7]) > 0) - (Number(a.piece[7]) > 0))
      .slice(0, Math.max(0, Math.min(limit, affordableMovers(f))));
    if (!keep.length && fields.length) {
      const paid = reserveWalker(f, orderable, { stallRounds });
      if (paid) keep = [paid];
    }
    const keepIds = new Set(keep.map((row) => row.piece[0]));
    return [
      ...keep.map((row) => ({ ...row, again: Number(row.piece[7]) > 0, park: false })),
      ...rows.filter((row) => !keepIds.has(row.piece[0])).map((row) => ({ ...row, again: false, park: true })),
    ].sort((a, b) => Number(a.park) - Number(b.park) || a.near.d - b.near.d);
  }
  return orderable
    .sort((a, b) => (Number(b.piece[7]) > 0) - (Number(a.piece[7]) > 0) || a.near.d - b.near.d)
    .slice(0, limit)
    .map((row) => ({ ...row, again: Number(row.piece[7]) > 0, park: false }));
}

// The pieces the round's stall clock is allowed to watch: every marchable piece EXCEPT the parked
// ones. A parked piece has no order to walk and no labour to lose, so counting it would red every
// fuel-short war for standing still exactly as told (PM 13908 §1, AC a).
export function stallWatches(f, seenAt, opts = {}) {
  const parked = new Set(pickOrders(f, seenAt, opts).filter((row) => row.park).map((row) => row.piece[0]));
  return marchable(f).filter((p) => !parked.has(p[0]));
}
