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
// PB-632 adds the concealed start (era 9999, shown as ????): PB-490 hides red's capital and every
// non-own site from Blue's seat at round 0, so the seat frame names NO enemy capital and the old
// policy refused to move at all ("the room names no enemy-held capital"). The fog is the scenario,
// not a broken deal, so the policy gains an EXPLORE goal and the harness gains two guards:
//   sightMap / markSighted  the seat's own per-CELL sight map: one byte per cell, set when an own
//                    piece has been within sightCells (8, config/game.json) of it. Coverage is per
//                    cell, not per waypoint - a piece 8 cells from a waypoint has looked at the
//                    waypoint and NOT at the ground 8 cells beyond it
//   exploreTargets   lattice waypoints one sight radius apart whose own cell is unseen, on ground a
//                    piece can stand on (the harness's terrain mask), nearest first
//   seatFrameLeaksCapital  the r0 leak guard for PB-490: a 9999 seat frame that NAMES red's
//                    capital before Blue has seen it is a violation, not a bonus target
//   capitalDistanceSquared  the exe's own capital separation metric (PB-511: 0x5db = 1499 is a
//                    SQUARED tile distance, wrap included), so the deal check reads what the
//                    server's generator compares and not a converted number
//
// The numbers are config/game.json's own (resources.fuel, sightCells); nothing here hard-codes a
// cost.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

const CONFIG = (() => {
  try {
    return JSON.parse(readFileSync(path.resolve(here, "..", "..", "config", "game.json"), "utf8"));
  } catch {
    return {};
  }
})();

export const FUEL = CONFIG.resources?.fuel || null;
export const SIGHT = Number(CONFIG.sightCells ?? 8) || 8;
export const CONCEALED_ERA = "9999";
export const CAPITAL_MIN_DIST2 = 0x5db; // 054c:16912 (1499, squared tiles)

export const STALL_ROUNDS = 5;
// PB-632 fuel-first (PM 13932/13940, frodo 13941 §3): while exploring, a reserve below K rounds of
// Out goes to the nearest seen unheld well before any waypoint. K is in ROUNDS of the side's own
// demand, never a raw barrel count: on the pinned 9999 board demand is 202/round, so K=30 means
// "reserve < 6060" and the arm fires from r1 whenever a well is in view. The gate is
// held < K*demand and never fuelShort(): short is about what production can move, fuel-first is
// about how long the reserve lasts.
export const FUEL_FIRST_K = 30;
const CELL_W = 320;
const CELL_H = 136;
const MAP_WRAP_THRESHOLD = CELL_W / 2;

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

// PB-639 (PM 14166 §3): the aircraft the seat already has READY. One source of truth for readiness:
// the same airPlanes() the strike arm flies, so a plane still on a mission does not count.
export function airReady(f) {
  return airPlanes(f).length;
}

// The air buy, and it is the FOURTH-SLOT rule no longer: buy a plane whenever one is affordable and
// the seat has none ready. The old gate (purchase index % 4 === 3) waited for three land buys first,
// so a seat whose land buys were refused never bought the plane at all, and the plane it did own sat
// unflown. `priorBuys` is that purchase index, still passed by the driver; the rule no longer reads
// it, and mutant M-3 (web/test/mutants/pb639_air_mutants.py) puts the cadence back on it.
export function airBuyWanted(f, priorBuys = 0) {
  if (airRefused(f)) return false;
  const row = (Array.isArray(f.shop) ? f.shop : []).find((r) => String(r[0]) === "aircraft" && !r[3]);
  if (!row || !Number.isFinite(Number(row[1]))) return false;
  if (f.cashIsNumber !== true) return false;
  if (!(Number(f.cash) >= Number(row[1]))) return false;
  return airReady(f) === 0;
}

// The round's goal, one exported key with TWO callers (PM 13975 §3, frodo 13978 §8.4): pickOrders'
// march and the harness driver's BUY anchor. A side that cannot pay its bill heads for the nearest
// unheld well; every other side heads for the enemy capital. The driver used to key its BUY anchor on
// fuelShort() while pickOrders keyed the march on the bill, so 1986 bought toward a well and marched
// on Moscow at the same time. PB-632 unions the RUNWAY arm (fuelFirst, 13957 §2) into the march on
// top of this key; the key itself stays the bill's, because the stock test is retired and 9999 must
// explore at open (runway Infinity) while 2023 (bill short, runway 15) takes its wells.
export function buyGoal(f) {
  const fields = oilTargets(f);
  const cap = enemyCapitals(f);
  const oil = billShort(f) && fields.length > 0;
  return { goal: oil ? fields : cap, why: oil ? "oil" : "capital" };
}

// PB-632: the concealed start is a scenario state, not a defect. Its seat frame carries its own
// capital and nothing else (PB-490, PB-502), so "no field is visible" cannot mean "there is no
// field to take" - the fields exist, they are simply unfound. The opening exception therefore
// reads the ERA, not the frame: on 9999 a side with no ground unit may always spend reserve on its
// first unit, because that unit is the only way to find the ground that pays.
export function concealedStart(f) {
  return String(f.era || "") === CONCEALED_ERA;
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
  return marchable(f).length === 0 && budget.held > 400 && (oilTargets(f).length > 0 || concealedStart(f));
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

// ---- PB-632: exploration under concealment ---------------------------------

// The waypoint lattice. A piece cannot aim at "the unknown"; it can aim at a cell it has not looked
// at yet, so the map is cut into cells one sight radius apart and a waypoint is a candidate while
// its own CELL is unseen. One radius of spacing matters: a piece that walks onto a waypoint sees
// (+/-)sightCells around it, which is exactly its neighbours on the lattice, so sweeping every
// waypoint looks at every cell.
export const WAYPOINT_STEP = SIGHT;

export function waypoints(opts = {}) {
  const step = Math.max(1, Number(opts.step ?? WAYPOINT_STEP) || WAYPOINT_STEP);
  const width = Math.max(1, Number(opts.width ?? CELL_W) || CELL_W);
  const height = Math.max(1, Number(opts.height ?? CELL_H) || CELL_H);
  const list = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) list.push({ id: x + "," + y, x, y });
  }
  return list;
}

// The seat's own sight map. One byte per cell, 1 = an own piece has been within sightCells of it.
// The first version of this module marked a waypoint "covered" when a piece was merely within sight
// of the waypoint, which is not the same thing: a piece 8 cells away has looked at the waypoint and
// NOT at the ground 8 cells beyond it, so 551 of 680 waypoints read covered while red's capital
// (Bonn 272,83, seed 2218362345) stayed unseen for 900 rounds. Coverage is per CELL or it is a
// fiction; this map is the real one, and it is what the explore goal filters on.
export function sightMap(width = CELL_W, height = CELL_H) {
  return new Uint8Array(Math.max(1, width) * Math.max(1, height));
}

export function markSighted(f, seen) {
  if (!seen || !seen.length) return 0;
  let added = 0;
  const own = (f.pieces || []).filter((p) => p[1] === f.you);
  for (const p of own) {
    const px = Number(p[4]);
    const py = Number(p[5]);
    for (let dy = -SIGHT; dy <= SIGHT; dy++) {
      const y = py + dy;
      if (y < 0 || y >= CELL_H) continue;
      for (let dx = -SIGHT; dx <= SIGHT; dx++) {
        const x = ((px + dx) % CELL_W + CELL_W) % CELL_W;
        const i = y * CELL_W + x;
        if (!seen[i]) {
          seen[i] = 1;
          added += 1;
        }
      }
    }
  }
  return added;
}

// Where to look next: lattice waypoints whose cell nobody has seen yet, on ground a piece can stand
// on. Filtering on `seen` is the whole rule - a policy that re-targets seen ground sweeps in place
// forever, which is the mutant this arm exists to red. `land` is the harness's terrain mask (0 is
// water and 14 is wasteland), so an order is not sent to a cell the planner will refuse.
export function exploreTargets(f, seen, points = waypoints(), opts = {}) {
  const land = opts.land || null;
  const out = [];
  for (const point of points) {
    const index = point.y * CELL_W + point.x;
    if (seen && seen[index]) continue;
    if (land && !land[index]) continue;
    out.push({ id: point.id, name: "unexplored " + point.x + "," + point.y, x: point.x, y: point.y, owner: null, explore: true });
  }
  return out;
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
//
// The goal, in the PB-631 order and with PB-632's third arm:
//   1. the reserve RUNWAY is under K rounds and a field is visible -> the nearest field (PB-632)
//   2. an enemy capital is visible        -> the nearest one (the war's own objective)
//   3. neither                            -> unexplored ground (PB-632, the concealed start)
// Each row says which arm chose it in `why`, so the report can tell an explore order from an
// attack order instead of reading every order as a march on a capital that was never named.
//
// How many rounds of its own DEFICIT the reserve can still pay (PM 13957 §2): runway =
// held / (demand - supply) when demand > supply, else Infinity. `demand` is not on fuelBudget()'s
// return (it is only the local the fixed term is recovered from), so it is rebuilt from the same
// terms: fixed + pieces*PER_PIECE + air*PER_AIR. A free era has no budget and no reserve rule.
// The stock test (held < K*demand) is NOT this: on the 1986 opening it reads 1.7 "rounds" and fires
// the oil arm on a side that is not losing oil at all.
export function reserveRounds(f) {
  const budget = fuelBudget(f);
  if (!budget) return null;
  const demand = budget.fixed + budget.pieces * PER_PIECE + budget.air * PER_AIR;
  if (!(demand > 0)) return null;
  const supply = budget.supply;
  const runway = demand > supply ? budget.held / (demand - supply) : Infinity;
  return { held: budget.held, supply, demand, runway };
}

// The fuel-first arm: fewer than K rounds of runway, so a well in view is worth more than an unseen
// cell. Returns the runway so the report can print it. Boundary: 9999 at held 60 is exactly 30
// rounds, which does NOT fire; the first firing held is 58 (29 rounds).
export function fuelFirst(f, k = FUEL_FIRST_K) {
  const r = reserveRounds(f);
  if (!r) return null;
  return { ...r, k, fires: r.runway < Number(k) };
}

export function pickOrders(f, seenAt, opts = {}) {
  const stallRounds = Number(opts.stallRounds ?? STALL_ROUNDS);
  const limit = Number(opts.limit ?? 2);
  const fields = oilTargets(f);
  const capitals = enemyCapitals(f);
  const bill = billShort(f);
  const seen = opts.seen || sightMap();
  const points = opts.waypoints || waypoints();
  // PB-632 fuel-first: the OIL arm is the reserve's RUNWAY (13957 §2, 13970 §3). A side that can
  // move its army but has four rounds of reserve left still needs the well first; a side with 60
  // rounds in hand does not stop exploring for one. This arm is deliberately NOT buyGoal(): the
  // PARK gate and the BUY anchor key on the bill, the MARCH oil arm keys on the runway, and the
  // fixtures pin the difference (14.9 fires, 49.5 does not, even while the bill is unpaid).
  const reserve = fuelFirst(f);
  const oilFirst = Boolean(reserve && reserve.fires && fields.length);
  const goal = oilFirst ? fields : capitals.length ? capitals : exploreTargets(f, seen, points, { land: opts.land || null });
  const why = oilFirst ? "oil" : capitals.length ? "capital" : "explore";
  if (!goal.length) return [];
  const rows = marchable(f)
    .map((p) => ({
      piece: p,
      near: nearestOf({ x: p[4], y: p[5] }, goal),
      stalled: Number(p[7]) > 0 ? stalledFor(p, f.round, seenAt) : 0,
    }))
    .filter((row) => row.near);
  const orderable = rows.filter((row) => (Number(row.piece[7]) === 0 || row.stalled >= stallRounds));
  // The park rule belongs to the WAR arm. A side that can already see the enemy capital and cannot
  // pay its bill must not deepen the deficit walking at it - that is the r397 red. A side that can
  // see NO capital (the concealed start) is buying INFORMATION, not weight: PB-632 measured that arm
  // with a walking scout, and a scout that parks can never see anything, so exploration is exempt.
  // Measured on the merged tree, 9999 parked its scout at r14 (In 200 == fixed 200) and never saw
  // Rome+Seoul again.
  //
  // The one-walker arm (PM 13923.1) lives inside this same war arm: production pays for no walker
  // while the bill is unpaid, but the RESERVE may pay for exactly one whole march toward the nearest
  // unheld well when it covers that path plus a round of the fixed bill. Every other marchable piece
  // still parks. PM 13970 §1: the gate is the BILL (supply <= fixed), not fuelShort().
  if (bill && fields.length && capitals.length) {
    let keep = orderable
      .slice()
      .sort((a, b) => a.near.d - b.near.d || (Number(b.piece[7]) > 0) - (Number(a.piece[7]) > 0))
      .slice(0, Math.max(0, Math.min(limit, affordableMovers(f))));
    if (!keep.length && why === "oil") {
      const paid = reserveWalker(f, orderable, { stallRounds });
      if (paid) keep = [paid];
    }
    const keepIds = new Set(keep.map((row) => row.piece[0]));
    return [
      ...keep.map((row) => ({ ...row, again: Number(row.piece[7]) > 0, park: false, why })),
      ...rows.filter((row) => !keepIds.has(row.piece[0])).map((row) => ({ ...row, again: false, park: true, why })),
    ].sort((a, b) => Number(a.park) - Number(b.park) || a.near.d - b.near.d);
  }
  // Two pieces must not walk to the same UNEXPLORED cell: the first row takes the waypoint out of
  // the pool, so "nearest unseen" stays true for the row after it. A capital or an oil field is not
  // a cell to share out - several pieces converging on one objective is the point, and PB-631's own
  // node pins that two idle pieces both get an order at the same capital.
  const taken = new Set();
  const chosen = [];
  for (const row of orderable.slice().sort((a, b) => (Number(b.piece[7]) > 0) - (Number(a.piece[7]) > 0) || a.near.d - b.near.d)) {
    const key = String(row.near.target.id);
    if (why === "explore") {
      if (taken.has(key)) continue;
      taken.add(key);
    }
    chosen.push({ ...row, again: Number(row.piece[7]) > 0, park: false, why });
    if (chosen.length >= limit) break;
  }
  return chosen;
}

// The pieces the round's stall clock is allowed to watch: every marchable piece EXCEPT the parked
// ones. A parked piece has no order to walk and no labour to lose, so counting it would red every
// fuel-short war for standing still exactly as told (PM 13908 §1, AC a).
//
// PB-632 dry terminal (PM 13986 §3): a side whose meter is DRY cannot walk at all -
// resources.movementBlocked is the engine's own answer, not a stuck path - so its pieces are exempt
// from the stall clock the same way a parked piece is, and a stopped scout under a dry meter is a
// bill, not a stall. `opts.dry` is the run's dry record ({ round, held, side, ... }); only the side it
// names is exempt, so a dry RED seat never excuses Blue standing still.
export function stallWatches(f, seenAt, opts = {}) {
  const drySide = opts.dry ? String(opts.dry.side || f.you) : null;
  const parked = new Set(pickOrders(f, seenAt, opts).filter((row) => row.park).map((row) => row.piece[0]));
  return marchable(f).filter((p) => !parked.has(p[0]) && !(drySide && p[1] === drySide));
}

// ---- PB-632: the guards the concealed start needs --------------------------

// PB-490's leak guard, as a predicate the node test can feed frames: in the concealed era, before
// the first round, the seat frame must not name the other side's capital. A frame that does is the
// concealment failing open, not a free target - the map would show a capital Blue has not found.
export function seatFrameLeaksCapital(f) {
  if (String(f.era || "") !== CONCEALED_ERA) return false;
  if (Number(f.round) !== 0) return false;
  return (f.capitals || []).some((row) => row[2] !== f.you);
}

// The enemy capital the seat can see this round, or null. `seen` is the run's own map: once a
// capital has entered the view it stays a target even if the piece that found it walks away (the
// sight rows do not, but the report's first-seen round must be a latch, not a mood).
export function visibleEnemyCapital(f) {
  const list = enemyCapitals(f);
  return list.length ? list[0] : null;
}

// 054c:16912's own metric: dx*dx + dy*dy in tiles after ONE horizontal wrap, compared raw to
// 0x5db. Copied from web/server/worldgen.mjs so the deal check reads the server's number; a
// linear distance here would pass a pair the exe refuses (PB-511).
export function capitalDistanceSquared(a, b) {
  let ax = Number(a.x);
  let bx = Number(b.x);
  if (Math.abs(bx - ax) > MAP_WRAP_THRESHOLD) {
    if (ax < bx) ax += CELL_W;
    else bx += CELL_W;
  }
  const dx = ax - bx;
  const dy = Number(a.y) - Number(b.y);
  return dx * dx + dy * dy;}

// ---- PB-639: the air arm ----------------------------------------------------
//
// Until this card the policy marched and bought and never flew: a 2023 war is a land war and the
// plane it buys at the fourth purchase sits at its base for 900 rounds. The card asks the policy to
// use it - strike the enemy site or defender inside the air circle the SERVER enforces.
//
// THE CIRCLE IS THE SERVER'S, NOT A SECOND COPY. Manual p.25 names two circles; PB-540 measured the
// pair and web/server/air.mjs refuses a strike/bomb whose target lies outside `restrictedReach` in
// SQUARED WRAP-AWARE EUCLIDEAN cells (`paces` there, FUN_188b_0216). 2023/1986 are 15, 1918/1942/
// 9999 are 10; the maximum radius (100/70) is for an unloaded transfer only. The policy reads the
// same table out of config and measures with the same metric, so it never orders a strike the
// server will refuse for range - a refusal is a wasted round and, worse, a wrong claim in a report.
export const AIR_STRIKE_ROUNDS = Number(CONFIG.air?.strikeRounds ?? 8) || 8;
export const AIR_TRANSFER_ROUNDS = Number(CONFIG.air?.transferRounds ?? 8) || 8;

// The exe's own distance: |dx| wrapped on the board width, then dx*dx + dy*dy, compared to a SQUARE.
// Not chebyshev (the diagonal-rounds-a-corner bug PB-540 fixed) and not the visitor's intuition.
export function paces(a, b) {
  const dx = Math.abs(wrapDelta(a.x, b.x));
  const dy = Math.abs(Number(b.y) - Number(a.y));
  return dx * dx + dy * dy;
}

function airCircle(key, f) {
  const table = CONFIG.air ? CONFIG.air[key] : null;
  const raw = table && typeof table === "object" ? table[String(f.era)] : table;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

// The smaller circle a mission's target must lie inside (manual p.25), and the larger one an
// unloaded transfer may use. Both per era, both the server's numbers.
export function airRadius(f) {
  return airCircle("restrictedReach", f);
}
export function airMaxReach(f) {
  return airCircle("reach", f);
}

// The aircraft the seat may fly this round. `ready` is the server's own answer (seat.air rows carry
// roundsLeft/ready/canFly from airBriefing), so an inactive plane is never ordered a strike.
export function airPlanes(f) {
  const rows = Array.isArray(f.air) ? f.air : [];
  return rows.filter((row) => row && row.ready === true && row.canFly !== false);
}

// What a strike may be aimed at: an enemy-held city, capital or base, and the enemy pieces the seat
// can see (the defenders). A neutral site is not a target - the battle is for the enemy's ground.
// Ranked by the exe's squared distance, then capitals/cities before bare defenders, then id.
export function strikeTargets(f, plane, radius = airRadius(f)) {
  if (!plane || !(radius > 0)) return [];
  const limit = radius * radius;
  const out = [];
  const rank = { capital: 0, city: 1, base: 2 };
  for (const s of f.sites || []) {
    const kind = String(s[1]);
    if (!(kind in rank)) continue;
    if (s[3] !== "blue" && s[3] !== "red") continue;
    if (s[3] === f.you) continue;
    const cell = { x: Number(s[5]), y: Number(s[6]) };
    const d = paces({ x: plane.x, y: plane.y }, cell);
    if (d > limit) continue;
    out.push({ id: s[0], name: s[4], kind, x: cell.x, y: cell.y, d, rank: rank[kind] });
  }
  for (const p of f.pieces || []) {
    if (!p || p[1] === f.you) continue;
    if (String(p[3]) === "aircraft") continue; // an enemy plane is the interceptor's business, not a ground target
    const cell = { x: Number(p[4]), y: Number(p[5]) };
    const d = paces({ x: plane.x, y: plane.y }, cell);
    if (d > limit) continue;
    out.push({ id: p[0], name: p[0], kind: String(p[3]), x: cell.x, y: cell.y, d, rank: 3 });
  }
  return out.sort((a, b) => a.d - b.d || a.rank - b.rank || String(a.id).localeCompare(String(b.id)));
}

// The round's strike orders: one per ready aircraft that has a legal target in its circle. A plane
// with no target is NOT ordered at one - the server would refuse it for range and the report would
// read a refusal as a rule result.
export function airOrders(f, opts = {}) {
  if (f.peace && f.peace.active === true) return []; // "Only during war" (PB-491)
  const radius = Number.isFinite(Number(opts.radius)) ? Number(opts.radius) : airRadius(f);
  if (!(radius > 0)) return [];
  const planes = airPlanes(f);
  const out = [];
  for (const plane of planes) {
    const targets = strikeTargets(f, plane, radius);
    if (!targets.length) continue;
    out.push({ plane, target: targets[0], why: "strike", radius });
    if (out.length >= Number(opts.limit ?? 2)) break;
  }
  return out;
}

// A ready plane with nothing in its circle rebases toward the war's goal: the friendly city, base or
// capital that is BOTH inside the transfer radius (the maximum circle) and measurably closer to the
// goal than the plane's own strip. A transfer is not a mission (manual p.22) and the server charges
// it rounds instead of refusing it, so this is how the air arm follows a front the ground took.
export function airTransfers(f, opts = {}) {
  if (f.peace && f.peace.active === true) return [];
  const max = airMaxReach(f);
  if (!(max > 0)) return [];
  const goal = Array.isArray(opts.goal) && opts.goal.length ? opts.goal : buyGoal(f).goal;
  if (!goal.length) return [];
  const strips = (f.sites || []).filter((s) => s && s[3] === f.you &&
    ["city", "capital", "base", "facility"].includes(String(s[1])));
  if (!strips.length) return [];
  const max2 = max * max;
  const out = [];
  for (const plane of airPlanes(f)) {
    if (strikeTargets(f, plane).length) continue; // it has work here
    const here = nearestOf({ x: plane.x, y: plane.y }, goal);
    if (!here) continue;
    let best = null;
    for (const s of strips) {
      const cell = { x: Number(s[5]), y: Number(s[6]) };
      if (cell.x === Number(plane.x) && cell.y === Number(plane.y)) continue;
      if (paces({ x: plane.x, y: plane.y }, cell) > max2) continue;
      const after = cheb(cell, here.target);
      if (after >= here.d) continue; // no closer than where it stands: the rebase would buy nothing
      if (!best || after < best.after || (after === best.after && String(s[0]) < String(best.site[0]))) {
        best = { site: s, to: cell, after };
      }
    }
    if (best) out.push({ plane, to: best.to, site: { id: best.site[0], name: best.site[4] }, why: "rebase" });
    if (out.length >= Number(opts.limit ?? 1)) break;
  }
  return out;
}
