// Land movement. Owner: A2, node `orders`.
//
// A seat orders its own land piece to a cell. The piece walks one step per round, and a step
// whose ground is slower or is transport costs more beats. Both of those numbers come from
// rules.landPace; nothing here names the ratio or hard-codes a step cost. X wraps, Y does not,
// wasteland is refused, and a cell another piece holds is never entered: the walker stops one
// short and the fight belongs to combat.
//
// Sea lanes are lanes.mjs. A land order never becomes a sea route.

import { CELL_W, CELL_H, TERRAIN, boardPayload, resolveDataRoot } from "./board.mjs";
import { landPace, isRefused, combatRules, cellsPerRound, pathCostFor, walkCostLimit, digInIds, terrainRowId, kindAllowance, kindCodeOf, stepCostFor } from "./rules.mjs";
import { seaRoute, waterStepRoute } from "./lanes.mjs";
import { inactiveRounds, isAircraft, isAirStrip } from "./air.mjs";
// NIT-2: the crossing predicate is the same layer test combat/economy use, so a piece shaped
// `{kind: "aircraft"}` with no `domain` is still a plane and is never told it becomes cargo.
import { layerOf } from "./placement.mjs";
// PB-670: the piece's own meter (0x6FE). It replaced the side-level dry stop; the walk gates a
// step on DS:0x1976[terrain of the cell stood on], and a piece keeps its order when it cannot pay.
import { pieceMeterOf, pieceMeterCap } from "./resources.mjs";
// PB-245 AC5: a peacetime transfer is instant and may not land in neutral or enemy territory
// (manual printed p.31). The state is peace.mjs, the territory question is territory.mjs.
import { peaceActive } from "./peace.mjs";
import { isFriendly } from "./territory.mjs";
import { applyDamage, billExchangeMove, damageFor, engageRange2, ensureStrength, kindOf, pairDue, rangeOf, squaredDistance, stampPair, moveDebtCredits, takeMoveDebtPoints } from "./combat.mjs";
// PB-230: a nuke's wasteland lives on the match, so the plan-time refusal has to ask the match as
// well as the board grid. Import direction is one-way (nukestrike imports board/rules/blast only).
import { wastelandAt } from "./nukestrike.mjs";
import { isOilField } from "./sitetype.mjs";
// PB-300: a refusal names the piece the way a player reads it ("Tank 2"), never by its wire key.
import { pieceEcho, pieceRef } from "./labels.mjs";

// Cell ids for the board, or null when the extract is missing. Cached because boardPayload
// builds them once per process.
let cellsCache;
function cells() {
  if (cellsCache !== undefined) return cellsCache;
  try {
    cellsCache = boardPayload().cells || null;
  } catch {
    cellsCache = null;
  }
  return cellsCache;
}

export function wrapX(x) {
  return ((Number(x) % CELL_W) + CELL_W) % CELL_W;
}

// Signed shortest delta on the cylinder, -160..160.
export function wrapDelta(from, to) {
  let d = wrapX(to) - wrapX(from);
  if (d > CELL_W / 2) d -= CELL_W;
  else if (d < -CELL_W / 2) d += CELL_W;
  return d;
}

// PB-097b: a land ATTACK order completes as ENGAGE once the walker is inside its own engage range.
// The measured threshold is a SQUARED distance - config/game.json pins landEngageCells = 2 with the
// trace note "dist^2 <= 5" - so the test is dx^2 + dy^2 <= 5, NOT combat.mjs's Chebyshev
// `distance()` (max(|dx|,|dy|) <= 2, which admits a (2,2) offset at dist^2 = 8). frodo room 8626
// §4a: do not express the completion rule through distance() unless that function is itself pinned
// to the spec; it is not.
//
// PB-204: and 5 is not a constant either. It is row 0, column 0 of the 0x1956 range matrix (land
// attacker, land target), so the completion rule now reads the row for the pair instead of holding
// the one cell it was measured for. Two rows that the constant silently widened, both live in
// d91917d (frodo room 8666 §6):
//   - LAND (class 0) vs a hull (col 2) is 2, not 5: a land unit engages a ship at adjacency, one
//     diagonal or one orthogonal step, and does not reach a (2,1) offset at d^2 = 5.
//   - a TRANSPORT is domain "land" with range class 1 (transportDamageKind), so it reads row 1:
//     against a hull that is also 2. With the constant it completed an order as ENGAGE at d^2 = 5
//     while candidatesFor/computeTargets refused the same pair at row 1 col 2 = 2 - the exact
//     two-producer disagreement PB-097b removed, reintroduced for one class.
// Land vs land still reads 5 out of the same row, so every PB-097b leg is unchanged.
//
// `reach` is the caller's read of rangeOf(piece) and is now ONLY the no-reach guard (an aircraft,
// or any piece the table gives no row): it is never the threshold.
export { squaredDistance };

// One producer for the completion threshold and for combat's acquisition: the matrix row for the
// ordered pair, squared, read through engageRange2. Both domains go through it (PB-204: sea rows
// are 5/10/17 for class 2/3/4, not the Chebyshev cell counts 2/3/4 that admitted a (2,2) hull).
export function inEngageRange(piece, foe, reach) {
  if (!piece || !foe) return false;
  const r = reach === undefined ? rangeOf(piece) : reach;
  if (!(r > 0)) return false;
  const reach2 = engageRange2(piece, foe);
  return reach2 > 0 && squaredDistance(piece, foe) <= reach2;
}

function terrainAt(x, y) {
  const grid = cells();
  if (!grid) return null;
  const index = Number(y) * CELL_W + wrapX(x);
  return grid[index] ?? null;
}

// The terrain name a strength-draining cell carries, or null where the map has no answer.
export function terrainNameAt(x, y) {
  const id = terrainAt(x, y);
  return id === null ? null : TERRAIN[Number(id)] || null;
}

// Sea terrain ids: ocean, docks, shallows (board.TERRAIN / rules.seaAccepts class 0).
const WATER_MAX_ID = 2;

export function isWater(x, y) {
  const id = terrainAt(x, y);
  return id !== null && Number(id) <= WATER_MAX_ID;
}

// A LAND piece in the water is a transport, and a transport is cargo: it cannot fight back.
// The state follows the cell, so there is nothing to keep in sync by hand.
//
// The domain guard is not cosmetic. A cruiser or submarine is on water by definition, so an
// unguarded `transport = inWater` stamped cargo onto every hull: rules.cellsPerRound reads
// transport before domain and sailed a cruiser at the transport rate (2 instead of 3), and
// combat/air/escort read the same flag, so a cruiser was a target that could not shoot back
// (frodo's gate on 2d7326e). Only a sea piece can be cargo-free on water.
function syncTransport(piece, x, y) {
  const inWater = isWater(x, y);
  const cargo = inWater && piece.domain !== "sea";
  const had = piece.transport === true;
  piece.transport = cargo;
  return had !== cargo;
}

// Terrain cost of entering a cell. With no extract the ground is treated as open, so a test
// that runs without board data still walks rather than crashing.
function paceAt(x, y) {
  const id = terrainAt(x, y);
  if (id === null) return 1;
  return landPace(id);
}

// A piece standing on a cell, on the GROUND layer only. An aircraft based in a city does not hold
// its ground (manual p.22/p.24: the air layer is separate, T-021), so a walker may enter a city a
// friendly plane is based in and a hull may sail under one.
export function pieceAt(match, x, y, skipId = null) {
  const wx = wrapX(x);
  for (const unit of match.pieces || []) {
    if (skipId !== null && unit.id === skipId) continue;
    if (isAircraft(unit)) continue;
    if (wrapX(unit.x) === wx && Number(unit.y) === Number(y)) return unit;
  }
  return null;
}

// Every cell a piece currently holds. An order and a walk both treat these as solid.
// Cells a walker will go round. Only its OWN side counts: a march into an enemy-held cell is
// contact, and combat decides it. Treating the enemy as an obstacle is what let two armies walk
// past each other for 244 rounds without a shot.
export function blockedCells(match, side = null) {
  const out = new Set();
  for (const unit of (match && match.pieces) || []) {
    if (side && unit.side !== side) continue;
    if (isAircraft(unit)) continue; // a based plane holds air, not the cell under it (T-021)
    out.add(wrapX(unit.x) + "," + Number(unit.y));
  }
  return out;
}

// --- the straight-line walker (RULES.md section 2, FUN_16ee_0728) ----------------------------
//
// The original does not pathfind. A move is a Bresenham line, and the walk is accepted or refused
// by a class test over the cells the line crosses. X wraps the short way round the cylinder
// (FUN_188b_01da), so a 305-cell westward order is walked as a 15-cell eastward one. There is no
// search here and there must not be: a route that bends around terrain is a different game.
//
// The path-cost bytes are the archive's own DS:0x011C table (RULES.md section 1). They are recovered
// facts, not tunables: desert 3, jungle 9, polar 13, wasteland 77, every other id 0. A class-3/4
// walk fails once the sum reaches 100.
// The bytes and the limit are config.terrain.pathCost (T-016); this module holds no copy of them.

// The class table, as the binary applies it:
//   0    ocean, docks and the second ocean only (ids 0-2)
//   1    ocean and docks only (ids 0-1)
//   2    the opposite: water ids 0-2 fail, every land id passes
//   3,4  wasteland (14) fails, the cost bytes add up, and a sum of 100 fails the route
//   5+   the same cost sum, but wasteland does not hard-fail
export function walkClassAllows(classByte, terrainId) {
  const cls = Number(classByte);
  const id = terrainId === null || terrainId === undefined ? 8 : Number(terrainId);
  if (!Number.isFinite(cls)) return true;
  if (cls === 0) return id <= 2;
  if (cls === 1) return id <= 1;
  if (cls === 2) return id >= 3;
  if (cls === 3 || cls === 4) return id !== 14;
  return true;
}

// The cell sequence of a straight line, start included, on the cylinder. Integer Bresenham: one
// cell per step and the short way in X. The loop is bounded by the longer axis, so a bad
// coordinate cannot spin here.
export function bresenham(from, to) {
  const sx0 = wrapX(from.x);
  const sy0 = Math.trunc(Number(from.y));
  const gx = wrapX(to.x);
  const gy = Math.trunc(Number(to.y));
  const dx = wrapDelta(sx0, gx);
  const adx = Math.abs(dx);
  const stepX = adx === 0 ? 0 : dx > 0 ? 1 : -1;
  const dy = gy - sy0;
  const ady = Math.abs(dy);
  const stepY = ady === 0 ? 0 : dy > 0 ? 1 : -1;
  const cells = [{ x: sx0, y: sy0 }];
  let x = sx0;
  let y = sy0;
  let err = adx - ady;
  const limit = Math.max(adx, ady) + 2;
  for (let i = 0; i < limit && (x !== gx || y !== gy); i++) {
    const e2 = 2 * err;
    if (e2 > -ady) {
      err -= ady;
      x = wrapX(x + stepX);
    }
    if (e2 < adx) {
      err += adx;
      y += stepY;
    }
    cells.push({ x, y });
  }
  return cells;
}

// One order's line, tested against a walker class. Returns the cells (start..end), the accumulated
// path cost, and the reason a refusal happened. Start equals end is the walker's immediate return
// of 1: one cell, no test, no cost.
//
// `lookup` lets a test walk a synthetic grid; the server passes the board's own terrain.
export function walkLine(from, to, classByte, lookup = null) {
  const cells = bresenham(from, to);
  const cls = Number(classByte);
  // The binary's return is a step count, and a walk that starts where it ends returns 1 (RULES §2).
  const moves = (count) => (count <= 1 ? 1 : count - 1);
  if (cells.length <= 1) return { ok: true, cells, steps: 1, cost: 0, fail: null };
  let cost = 0;
  for (let i = 1; i < cells.length; i++) {
    const cell = cells[i];
    const raw = lookup ? lookup(cell.x, cell.y) : terrainAt(cell.x, cell.y);
    const terrain = raw === null || raw === undefined ? 8 : Number(raw);
    if (!walkClassAllows(cls, terrain)) {
      return { ok: false, cells: cells.slice(0, i + 1), steps: moves(i), cost, fail: "terrain" };
    }
    if (cls >= 3) {
      cost += pathCostFor(terrain);
      if (cost >= walkCostLimit()) {
        return { ok: false, cells: cells.slice(0, i + 1), steps: moves(i), cost, fail: "cost" };
      }
    }
  }
  return { ok: true, cells, steps: moves(cells.length), cost, fail: null };
}

// A sea leg between two water cells on an order's line. A short hop is the straight water line -
// stepping one cell offshore is beaching, not a voyage, and sending a unit to a lane waypoint
// thirty cells away would be a teleport. A real crossing follows the lane graph (Manual p.21-22).
const SHORT_HOP_CELLS = 3;

function seaLeg(from, to, waterCells) {
  if (waterCells.length <= SHORT_HOP_CELLS) {
    // The hop's cells as the straight line gave them, but walked through water: the line between
    // two docks can pass over the port city, and a hull does not stand on land on its way in.
    let hop = null;
    try {
      hop = waterStepRoute(resolveDataRoot() || "", from, to);
    } catch {
      hop = null;
    }
    if (!hop || hop.length < 1) return null;
    return hop.map((cell) => ({ x: cell.x, y: cell.y, pace: 1 }));
  }
  let route = null;
  try {
    route = seaRoute(resolveDataRoot() || "", from, to);
  } catch {
    route = null;
  }
  if (!route || route.length < 2) return null;
  return route.map((cell) => ({ x: cell.x, y: cell.y, pace: 1 }));
}

function landStep(cell) {
  return { x: cell.x, y: cell.y, pace: Math.max(1, paceAt(cell.x, cell.y)) };
}

// A land order's path: the straight line, and where the line crosses water, a land leg, a sea leg
// on the lanes, then the land leg on the far shore (Manual p.21).
function planLandPath(piece, toX, toY) {
  const from = { x: piece.x, y: piece.y };
  if (wrapX(from.x) === wrapX(toX) && Number(from.y) === Number(toY)) return { path: [] };
  const walk = walkLine(from, { x: toX, y: toY }, 3);
  if (!walk.ok) {
    return {
      error: walk.fail === "cost"
        ? "No route: the ground on that line costs more than a march (Manual p.21, path cost 100)."
        : "No route: wasteland is refused (Manual p.21).",
    };
  }
  const cells = walk.cells;
  let first = -1;
  let last = -1;
  for (let i = 1; i < cells.length; i++) {
    if (!isWater(cells[i].x, cells[i].y)) continue;
    if (first < 0) first = i;
    last = i;
  }
  if (first < 0) return { path: cells.slice(1).map(landStep) };

  const sea = seaLeg(cells[first], cells[last], cells.slice(first, last + 1));
  if (!sea) return { error: "No sea lane reaches that crossing." };
  return {
    path: [
      ...cells.slice(1, first).map(landStep),
      ...sea,
      ...cells.slice(last + 1).map(landStep),
    ],
  };
}

// How many cells a piece will ACTUALLY step this pass, from the same arithmetic advance() spends:
// the 0x6FE meter minus any live exchange bill, priced by the ground under each step. PM 14598 (2):
// the escort's station is the cell its cargo lands on, so the count has to be the cargo's own walk.
// A hull's 40-point fill buys 2 open-water steps; a cargo's 36 buys 1 and carries 16, which is why
// `cellsPerRound(transport)` = 2 aimed the station past the hull's real landing cell.
export function stepsThisPass(piece, round = null, plan = null) {
  if (!piece) return 0;
  const code = kindCodeOf(piece);
  if (!(code > 0)) return cellsPerRound(piece);
  const path = Array.isArray(plan) ? plan : (Array.isArray(piece.path) ? piece.path : []);
  // PB-380 pass order: the walk spends the meter it HOLDS and the exchange bill lands after the
  // move (FUN_15f4_0002 moves at :4527, FUN_194c_000e bills at :7096-7102 afterwards), so the
  // quote is the raw store, not the store minus last round's bill.
  let credit = pieceMeterOf(piece);
  const maxSteps = code < 5 ? 1 : Number.POSITIVE_INFINITY;
  // No route in hand (the planner's own call, before it has written one): the budget is what the
  // ground under the piece sells this pass. 0 means the store cannot pay even one step.
  if (!path.length) {
    const cost = Math.max(1, stepCostFor(terrainAt(piece.x, piece.y)));
    return Math.min(maxSteps, Math.max(0, Math.floor(credit / cost)));
  }
  let steps = 0;
  while (steps < path.length && steps < maxSteps) {
    const here = steps === 0 ? terrainAt(piece.x, piece.y) : terrainAt(path[steps - 1].x, path[steps - 1].y);
    const cost = Math.max(1, stepCostFor(here));
    if (credit < cost) break;
    credit -= cost;
    steps += 1;
  }
  return steps;
}

// The round an order lands on, computed the way the walk spends its credit (PB-096).
//
// `rounds` used to be a sum of the path's paces, with no cell rate in it at all, and the sea arm
// was `path.length`. Both were wrong in opposite directions: a tank walks 2 cells a round, so its
// quote was double the walk, and a hull walks 3, so every ship quote was three times too long. An
// infantry crossing water is worse than either — it walks 1 on land and 2 as cargo, so no single
// divisor exists for the path.
//
// So run the same loop advance() runs, per step, at the rate in force on that step: rate cells of
// walking are granted a round, a step costs its terrain pace, and unspent credit carries. That is
// the only arithmetic that answers "when does it get there" — 26 quoted for a 22-round walk was
// this bug, not a rounding difference.
export function walkRounds(piece, path) {
  if (!Array.isArray(path) || path.length === 0) return 0;
  const kind = piece && piece.kind;
  const domain = piece && piece.domain;
  // A sea piece is never cargo (rules.cellsPerRound reads transport first, so a hull stamped as
  // cargo would sail at the transport rate — the bug the syncTransport guard exists to prevent).
  let transport = domain === "sea" ? false : Boolean(piece && piece.transport === true);
  // PB-670: a metered piece quotes off its own 0x6FE, not the cell rate. The bill lands at the END
  // of the round (after the walk), so round 1 walks with the meter the order left it (empty for a
  // land kind), and the fill it earns only buys steps from the next round. `onOrder: true` is the
  // exe's kind-3 -> 1 revert: this quote runs before issueOrder clears the dig-in flag.
  const code = kindCodeOf(piece, true);
  const metered = code > 0;
  const land = metered && code < 5;
  const allowance = kindAllowance(code);
  const cap = pieceMeterCap();
  // The order-issue write (FUN_194c_0d90 7644-7652) leaves a land piece at 0 and gives a kind >= 5
  // its allowance, so a fresh hull quotes its first pass and a fresh land piece does not. The store
  // is read as-is, negative included (PM 14598): a piece still carrying an unfloored attacker bill
  // spends the first fills paying it back, and the quote has to wait those rounds too.
  let credit = metered
    ? (Number.isFinite(Number(piece.meter)) ? Number(piece.meter) : (land ? 0 : allowance))
    : 0;
  let rounds = 0;
  let i = 0;
  while (i < path.length) {
    rounds += 1;
    // The kind follows the cell: after boarding, a land piece is kind 5/6 and its 36-point
    // allowance is what fills it, so the quote recomputes both per pass.
    const codeNow = metered ? kindCodeOf({ kind, transport, domain }, true) : 0;
    const landNow = metered && codeNow > 0 && codeNow < 5;
    const rate = landNow ? 1 : cellsPerRound({ kind, domain, transport });
    // A metered sea kind is bound by its meter, not by the table rate (advance takes steps while the
    // meter covers the ground), so the quote counts exactly the steps the walk can pay for.
    const maxSteps = landNow ? 1 : (metered ? Number.POSITIVE_INFINITY : rate);
    let spent = 0;
    while (i < path.length && spent < maxSteps) {
      const here = i === 0
        ? terrainAt(piece.x, piece.y)
        : terrainAt(path[i - 1].x, path[i - 1].y);
      const pace = metered
        ? Math.max(1, stepCostFor(here))
        : Math.max(1, Number(path[i].pace) || 1);
      if (credit < pace) break;
      credit -= pace;
      spent += 1;
      // The state follows the cell: entering water turns a land piece into cargo, and the NEXT
      // round's rate is the transport's.
      transport = domain !== "sea" && isWater(path[i].x, path[i].y);
      i += 1;
    }
    if (i < path.length) {
      // PB-675: the fill lands at the BOTTOM of the pass (exe: move 15f4:4527, fire 194c:7096-7102,
      // fill 4781-4818), so the 0x19A6 byte it reads is the kind the piece CARRIES when the pass
      // ends - not the one it opened with. A land piece that boards this pass therefore fills at the
      // cargo rate (36), not at its foot rate (24); reading the opening kind here charged the
      // boarding pass 12 points light, and the tank order 176,53 -> 173,42 was quoted 17 rounds for
      // a walk that lands on r16 (PB-675, PM 14643).
      const codeEnd = metered ? kindCodeOf({ kind, transport, domain }, true) : 0;
      const fill = metered ? kindAllowance(codeEnd) : rate;
      // A kind whose 0x19A6 byte is 0 has no pass budget at all: it can never take one more step,
      // so the walk is unreachable rather than long. This also keeps the loop terminating if a
      // future kind arrives with a zero byte.
      if (!(fill > 0)) return Infinity;
      credit = Math.min(cap, credit + fill);
    }
  }
  return rounds;
}

// PB-113: an order stops where it arrives. A sea route walks legs between lane waypoints and the
// destination is appended as the LAST anchor, so a leg toward an intermediate waypoint can cross
// the destination cell first and then sail on for tens of cells before coming back to it (the
// destroyer 58,66 -> 61,66 case planned 82 cells and quoted 28 rounds for a 3-cell order). A land
// order whose line crosses water has the same shape through its sea hop. Cutting at the first cell
// that is the destination keeps the arrival honest for every path shape, and because the quote is
// computed from the path it is cut to, the printed rounds still equal the round the unit arrives.
function stopAtDestination(path, to) {
  if (!Array.isArray(path) || path.length < 3) return path;
  const at = path.findIndex((step) => wrapX(step.x) === wrapX(to.x) && step.y === Number(to.y));
  if (at < 0 || at === path.length - 1) return path;
  return path.slice(0, at + 1);
}

// The route an order WOULD take, without touching the match. The page hovers with this, so
// the preview a player sees is the walk the server will actually give them, not a straight
// line drawn by the client. `rounds` is the round the order lands on, from walkRounds().
export function planOrder(match, side, pieceId, toX, toY) {
  if (!match || !Array.isArray(match.pieces)) return { error: "No match is running." };
  if (match.over) return { error: "This match is over." };
  const piece = match.pieces.find((unit) => unit.id === pieceId);
  if (!piece) return { error: "No such piece" + pieceEcho(pieceId) + "." };
  if (piece.side !== side) return { error: "That piece belongs to " + piece.side + "." };
  if (isAircraft(piece)) {
    const remaining = inactiveRounds(piece, match.round);
    if (remaining > 0) return { error: `That aircraft is inactive for ${remaining} more rounds.` };
  }

  const x = Number(toX);
  const y = Number(toY);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: "An order needs whole cells." };
  if (y < 0 || y >= CELL_H) return { error: "The destination is off the map." };

  // PB-191: an order whose destination is the cell the piece already stands on is not an order.
  // walkLine returns path [] for from == to, so this used to come back ACKED as "Order sent. That
  // piece is already on that cell." AFTER issueOrder had already cleared entrench, repair, pin and
  // the still/fight counters - a click that spent no round still cost the player state, and at the
  // fit a two-pixel miss on a piece's own cell was enough to reach it. Refused here, before any
  // write, so the page's own guard has a server-side twin that cannot drift. The wrap is the seam's:
  // 319 and 0 are the same column.
  if (wrapX(piece.x) === wrapX(x) && Number(piece.y) === y) {
    return { error: "That piece is already on that cell." };
  }

  // A ship sails the recovered lane graph, never a straight line. The land walker below is
  // deliberately not consulted: it does not know where water is.
  // A preview writes nothing: entrench, repair and pin are cleared by a real order in issueOrder,
  // never by hovering.

  if (piece.domain === "sea") {
    // A ship ends on water. Without this a destroyer could be ordered onto Moscow's cell, and a
    // ship standing on a capital cell used to count as holding it.
    if (!isWater(x, y)) return { error: "A ship cannot end on land." };
    const holder = pieceAt(match, x, y, piece.id);
    if (holder) return { error: "Another piece holds that cell (" + pieceRef(holder) + ")." };

    // A short hop is the straight water line, exactly as a land order's sea leg treats one
    // (seaLeg's SHORT_HOP_CELLS above): stepping a few cells offshore is not a voyage, and the
    // lane graph answers it by walking the hull to the nearest waypoint and back out again. That
    // is PB-117's defect - a one-cell order quoted 28 rounds and sailed 84 cells - and it is not
    // PB-113: 59,66 is never on that path. Longer crossings still follow the lanes (Manual p.21-22).
    //
    // PB-133: the direct water walk is built for EVERY hop, not only a short one, and the bound is
    // the straight-line span plus PB-117's slack - a walk within SHORT_HOP_CELLS of the straight
    // line is a hop, anything longer is a voyage (PM 7001 item 3, "SPAN BOUND, not a bigger
    // constant"). The lane plan is built for every hop too, because a walk over the bound still
    // needs a voyage plan to fall back to, and because a lane plan that is genuinely shorter than
    // the walk must win (a lane route can pass through the destination early; stopAtDestination
    // cuts it there). Where the straight line is land the water walk detours, so a real headland
    // lands over the bound and the lane plan is the only plan - the AC2 control.
    const span = Math.max(Math.abs(wrapDelta(piece.x, x)), Math.abs(Number(y) - Number(piece.y)));
    const build = (fn) => {
      try {
        const cells = fn();
        return Array.isArray(cells) && cells.length ? cells : null;
      } catch {
        // a route builder that cannot walk this water contributes no plan
        return null;
      }
    };
    // Neither route builder hands back steps; both start with the cell the hull already stands on.
    // Keeping it costs the hull a credit on its own cell - a 3-step hop then costs 4 spent moves and
    // quotes 2 rounds instead of 1 - so the origin is dropped exactly as the land path drops it
    // (planLandPath returns cells.slice(1)). The remaining list is cells to walk INTO.
    const trimOrigin = (cells) => {
      if (!cells) return null;
      const out = wrapX(cells[0].x) === wrapX(piece.x) && Number(cells[0].y) === Number(piece.y)
        ? cells.slice(1) : cells;
      return out.length ? out : null;
    };
    const walk = trimOrigin(build(() => waterStepRoute(resolveDataRoot() || "", { x: piece.x, y: piece.y }, { x, y })));
    const lane = trimOrigin(build(() => seaRoute(resolveDataRoot() || "", { x: piece.x, y: piece.y }, { x, y })));
    if (!walk && !lane) return { error: "No sea lane reaches that cell." };
    const cost = (cells) => walkRounds(piece, cells);
    const withinBound = Boolean(walk) && walk.length <= span + SHORT_HOP_CELLS;
    let route;
    if (withinBound && (!lane || cost(walk) <= cost(lane))) route = walk;
    else route = lane || walk;
    const path = stopAtDestination(route.map((step) => ({ x: step.x, y: step.y, pace: 1 })), { x, y });
    return { ok: true, path, rounds: walkRounds(piece, path) };
  }

  if (isRefused(terrainAt(x, y) ?? -1)) return { error: "Wasteland is refused." };
  // PB-230: ground a nuke has already burned reads wasteland for THIS match. A piece may still be
  // caught in a blast and walk out (attrition is the consequence); what it may not do is be ORDERED
  // onto wasteland, which is the same refusal the board's own wasteland cells give.
  if (wastelandAt(match, x, y)) return { error: "Wasteland is refused." };

  // An order onto a cell held by the enemy is an attack, and it used to be refused as if it were
  // a collision. Two player-like sides then stood eight cells apart for a thousand rounds: neither
  // could give the order to close, so combat never began. A friend in the cell is still a refusal -
  // two pieces do not share a cell - but an enemy is who you were marching toward.
  //
  // PM 6416: this plan-time refusal stays AS IS until Q-new is answered. PB-097's fix is in
  // advance(), not here: an order already accepted keeps its stored path and retries; nothing
  // re-plans through planOrder on a retry.
  const holder = pieceAt(match, x, y, piece.id);
  const attacking = Boolean(holder) && holder.side !== side;
  if (holder && !attacking) return { error: "Another piece holds that cell (" + pieceRef(holder) + ")." };

  // A land order is a straight line (Manual p.21; RULES.md section 2). Where that line crosses
  // water, the walk becomes a crossing: land leg, sea leg on the lanes, land leg.
  const planned = planLandPath(piece, x, y);
  if (planned.error) return { error: planned.error };
  const path = stopAtDestination(planned.path, { x, y });
  const rounds = walkRounds(piece, path);
  // A kind with no 0x19A6 budget (byte 0) can never take a step, so the quote is unreachable
  // rather than long. After the kind-3 revert above nothing in a live room reaches this; the guard
  // is what keeps an unreachable budget from becoming an Infinity in the ack.
  if (!Number.isFinite(rounds)) return { error: "This piece cannot move." };
  // PB-346: a crossing is not a march. Count the cells of this plan that are water, so the ack can
  // say "by sea" and warn that the piece stops being a land unit on the way - the player ordered an
  // infantry and read "5 rounds to walk" (PB-342 Arm A: 7 of 8 steps at sea on the extract board,
  // and one cruiser hit kills cargo). The count comes from the same path the order stores, so the
  // ack cannot disagree with the plan.
  //
  // Only a GROUND piece becomes cargo (move.mjs syncTransport stamps `transport` on `domain !== "sea"`
  // in water). A hull ordered along a lane is sailing, and an aircraft is flying; neither may be
  // told it will be "cargo, one hit sinks it" because its line happens to cross a water cell.
  // NIT-2: the test is placement.layerOf, the same ground/air split combat, economy and air use -
  // not `domain === "land"`, which called a pipe spent at sea "land": a piece shaped
  // `{kind: "aircraft"}` with no `domain` read as a land unit and was marked a crossing.
  let seaSteps = 0;
  for (const step of path) {
    if (isWater(step.x, step.y)) seaSteps += 1;
  }
  const crossing = seaSteps > 0 && layerOf(piece) === "ground";
  return { ok: true, path, rounds, seaSteps, crossing };
}

export function issueOrder(match, side, pieceId, toX, toY) {
  const plan = planOrder(match, side, pieceId, toX, toY);
  if (!plan || plan.error) return plan || { error: "The order was refused." };
  const piece = match.pieces.find((unit) => unit.id === pieceId);
  // PB-492 (PM 12202 §3, card 0x00a): a second order REPLACES the piece's stored path, and the
  // original says so once per replacement - catalogue[0x00a] = "Previous command discarded" (decoded
  // from CHQ_unpacked.EXE in the node pin; it sits in the order-refusal block of ids 0x001-0x00b, the
  // same handler family as "Too far" 0x00b and "Only during war" 0x009). The line belongs to the
  // seat that gave the order, once, and only when there WAS a command to discard: a first order to a
  // standing piece has none, and the empty-path stop below replaces one too, so it counts.
  // `planOrder` refuses an order onto the piece's own cell outright (PB-191), so a stored path is only
  // ever replaced by a NEW one - the card's condition, no second door to think about.
  const discarded = Array.isArray(piece.path) && piece.path.length > 0
    && Array.isArray(plan.path) && plan.path.length > 0;
  // A new order ends digging, repairing and pinning (Manual p.22: a move order loses entrench;
  // a pinned unit stands until it is re-ordered). The preview never writes these.
  if (piece.entrenched === true) piece.entrenched = false;
  if (piece.repairing === true) piece.repairing = false;
  if (piece.pinned === true) piece.pinned = false;
  piece.stillRounds = 0;
  piece.fightRounds = 0;
  const announce = discarded
    ? [{ type: "previous_command_discarded", side, pieceId: piece.id, round: Number(match.round) || 0 }]
    : [];
  // PB-687: the cell the order named, kept after the path is walked down. The exe carries the same
  // memory as the `0x40` pending-order bit of `0xc46` (set by the order, cleared at 4519 and re-set
  // at 4522 only while the piece is away from its destination), which is the bit FUN_107e_1ace tests
  // together with `0x96e/0xa3e == 0x55e/0x62e`. The port clears `path` on arrival, so the
  // destination has to be remembered for the garrison pin to find an arrived, ordered piece.
  piece.orderCell = { x: Number(toX), y: Number(toY) };
  if (!plan.path.length) {
    piece.path = [];
    piece.pace = 1;
    return { ok: true, path: [], rounds: 0, discarded, events: announce };
  }
  piece.path = plan.path;
  piece.pace = Math.max(1, Number(plan.path[0].pace) || 1);
  piece.credit = 0;
  piece.detours = 0;
  piece.heldBy = null;
  piece.heldCell = null;
  piece.holdRounds = 0;
  return {
    ok: true,
    path: plan.path.map((step) => ({ ...step })),
    rounds: plan.rounds,
    discarded,
    events: announce,
    // PB-346: the ack fields ride through the real order exactly as the preview reported them.
    seaSteps: Number(plan.seaSteps) || 0,
    crossing: plan.crossing === true,
  };
}

// --- PB-245 AC5: the peacetime transfer ------------------------------------------------------
//
// Manual printed p.31: "During peacetime, units may be transferred from one location in the world
// to another, instantly. Simply select the unit once, then select its new location. This does not
// cause air units to become unready." One sentence later: "units may not be produced in or
// transferred to neutral or enemy territory."
//
// A transfer is therefore NOT a walk with a short path. It is one state change inside one round:
// nothing is queued, nothing is spent, no round passes, and an aircraft lands READY. planOrder is
// not consulted and must not be: a walk of 200 cells would quote rounds, and "instantly" has no
// rounds to quote.
//
// The two refusals are the whole rule, and both are read from live state rather than a list:
//   - the war is on. This op exists only at peace; a wartime move is planOrder/issueOrder.
//   - the destination is a NATION's neutral or enemy ground. territory.isFriendly answers neutral
//     and enemy at once for a land unit. Open water is not a nation's territory - it is unassigned
//     (regionAt returns NO_REGION), so a hull is not refused by that sentence; it is refused by
//     the water rule instead, which is why a ship transfers to water rather than to "friendly
//     water". Aircraft keep their own p.22 berth rule: a plane bases in a friendly city, base,
//     capital or carrier, and it does not stand on open ground.
export const TRANSFER_AT_WAR = "A transfer is a peacetime order; the war is on.";
export const TRANSFER_NEUTRAL = "Units may not be transferred into neutral or enemy territory.";

export function transferPiece(match, side, pieceId, toX, toY) {
  if (!match || !Array.isArray(match.pieces)) return { error: "No match is running." };
  if (match.over) return { error: "This match is over." };
  if (!peaceActive(match)) return { error: TRANSFER_AT_WAR };
  const piece = match.pieces.find((unit) => unit && unit.id === pieceId);
  if (!piece) return { error: "No such piece" + pieceEcho(pieceId) + "." };
  if (piece.side !== side) return { error: "That piece belongs to " + piece.side + "." };

  const x = Number(toX);
  const y = Number(toY);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: "A transfer needs whole cells." };
  if (y < 0 || y >= CELL_H) return { error: "The destination is off the map." };
  const wx = wrapX(x);
  if (wrapX(piece.x) === wx && Number(piece.y) === y) {
    return { error: "That piece is already on that cell." };
  }

  // p.31: neutral and enemy ground are both out. This is the LAND rule; a hull's destination is
  // settled by the water test below, and a plane's by its berth.
  const air = isAircraft(piece);
  if (air) {
    const site = (match.sites || []).find(
      (entry) => entry && wrapX(entry.x) === wx && Number(entry.y) === y,
    );
    const strip = Boolean(site) && site.owner === side && isAirStrip(site.kind);
    const carrier = (match.pieces || []).find(
      (unit) => unit && unit !== piece && unit.side === side && unit.kind === "carrier" &&
        wrapX(unit.x) === wx && Number(unit.y) === y,
    );
    if (!strip && !carrier) {
      if (site && site.owner !== side) return { error: TRANSFER_NEUTRAL };
      return { error: "Air units transfer only to a friendly city, base or carrier." };
    }
  } else if (piece.domain === "sea") {
    if (!isWater(wx, y)) return { error: "A ship cannot transfer onto land." };
    const holder = pieceAt(match, wx, y, piece.id);
    if (holder) return { error: "Another piece holds that cell (" + pieceRef(holder) + ")." };
  } else {
    if (!isFriendly(match, side, wx, y)) return { error: TRANSFER_NEUTRAL };
    if (isWater(wx, y)) return { error: "A land unit cannot transfer into the water." };
    if (isRefused(terrainAt(wx, y) ?? -1)) return { error: "Wasteland is refused." };
    if (wastelandAt(match, wx, y)) return { error: "Wasteland is refused." };
    const holder = pieceAt(match, wx, y, piece.id);
    if (holder) return { error: "Another piece holds that cell (" + pieceRef(holder) + ")." };
  }

  const from = { x: Number(piece.x), y: Number(piece.y) };
  piece.x = wx;
  piece.y = y;
  // A transfer ends whatever the piece was doing, exactly as a new order does: digging, repairing,
  // a pin and the still/fight counters all belong to the old location.
  piece.path = [];
  piece.pace = 1;
  piece.credit = 0;
  piece.detours = 0;
  piece.entrenched = false;
  piece.repairing = false;
  piece.pinned = false;
  delete piece.orderCell; // PB-687: a transfer ends the order, so the pin no longer sees an arrival
  piece.stillRounds = 0;
  piece.fightRounds = 0;
  piece.heldBy = null;
  piece.heldCell = null;
  piece.holdRounds = 0;
  // p.31: "This does not cause air units to become unready." A plane arrives with no rounds owed,
  // which is a state write and not the absence of one - the plane may have been inactive on the
  // round it was transferred.
  if (air) {
    piece.inactiveUntil = 0;
    piece.readyAnnounced = false;
  }
  if (piece.domain !== "sea") syncTransport(piece, wx, y);
  return {
    ok: true,
    instant: true,
    piece,
    from,
    to: { x: wx, y: y },
    rounds: 0,
    ready: air ? inactiveRounds(piece, match.round) === 0 : true,
    events: [{
      type: "transfer",
      side,
      pieceId: piece.id,
      kind: piece.kind || null,
      domain: piece.domain || null,
      x: wx,
      y: y,
      from,
      round: Number(match.round) || 0,
      note: TRANSFER_NOTE,
    }],
  };
}

// The sentence the player reads when a peacetime transfer lands. The page prints its own line, so
// this is the log's wording: no round count, because a transfer has none.
export const TRANSFER_NOTE = "Transfer. The unit is in its new location this round, and nothing became unready.";

// --- PB-245b: starting destinations ------------------------------------------------------------
//
// Manual printed p.31: "A unit can be given a destination to which it will start to move the moment
// war begins. To give a unit a destination, select it twice, then select its destination.
// Destinations do not have to be within friendly territory. Air missions cannot be predetermined."
//
// Three things follow, and each is a line of code:
//   - it is NOT an order. Nothing is queued, nothing walks, and no round passes while the peace
//     stands: planOrder is used as a PREVIEW only (it writes nothing), so the rounds the page quotes
//     are the walk's own numbers and not a second rule.
//   - the destination MAY sit outside friendly territory (that is half the sentence), so unlike a
//     transfer there is no isFriendly gate here. Wasteland and a cell a friend already holds are
//     still refused, by planOrder's own answers.
//   - aircraft are refused outright: "Air missions cannot be predetermined".
export const DESTINATION_AT_WAR = "A starting destination is a peacetime order; the war is on.";
export const DESTINATION_AIR = "Air missions cannot be predetermined.";
export const DESTINATION_NOTE = "Destination set. The unit starts to move the moment war begins.";

export function setStartingDestination(match, side, pieceId, toX, toY) {
  if (!match || !Array.isArray(match.pieces)) return { error: "No match is running." };
  if (match.over) return { error: "This match is over." };
  if (!peaceActive(match)) return { error: DESTINATION_AT_WAR };
  const piece = match.pieces.find((unit) => unit && unit.id === pieceId);
  if (!piece) return { error: "No such piece" + pieceEcho(pieceId) + "." };
  if (piece.side !== side) return { error: "That piece belongs to " + piece.side + "." };
  if (isAircraft(piece)) return { error: DESTINATION_AIR };
  const x = Number(toX);
  const y = Number(toY);
  // The walk's own refusals, read as a preview: an own cell, an off-map cell, wasteland and a cell
  // a friend holds are refused here exactly as they would be at war, so a destination can never be
  // stored that the war's first round would then drop in silence.
  const plan = planOrder(match, side, pieceId, x, y);
  if (!plan || plan.error) return { error: (plan && plan.error) || "That destination was refused." };
  piece.startingDestination = { x: wrapX(x), y };
  return {
    ok: true,
    piece,
    to: { x: piece.startingDestination.x, y: piece.startingDestination.y },
    rounds: plan.rounds || 0,
    events: [{
      type: "destination_set",
      side,
      pieceId: piece.id,
      kind: piece.kind || null,
      x: piece.startingDestination.x,
      y: piece.startingDestination.y,
      round: Number(match.round) || 0,
      note: DESTINATION_NOTE,
    }],
  };
}

// The war has begun: every stored destination becomes a real order, for BOTH seats (the sentence is
// about the unit, not about who pressed Begin Hostilities). The cell is cleared first, so a launch
// is one-shot even if an issueOrder below refuses, and a later peace starts from a blank slate.
export function launchStartingDestinations(match) {
  const events = [];
  let launched = 0;
  if (!match || !Array.isArray(match.pieces)) return { launched, events };
  for (const piece of match.pieces) {
    if (!piece || !piece.startingDestination) continue;
    const to = { x: Number(piece.startingDestination.x), y: Number(piece.startingDestination.y) };
    piece.startingDestination = null;
    if (isAircraft(piece)) continue;
    const from = { x: wrapX(piece.x), y: Number(piece.y) };
    let result;
    try {
      result = issueOrder(match, piece.side, piece.id, to.x, to.y);
    } catch (err) {
      result = { error: err && err.message ? err.message : String(err) };
    }
    if (!result || result.error) {
      events.push({
        type: "destination_dropped", side: piece.side, pieceId: piece.id, kind: piece.kind || null,
        x: from.x, y: from.y, to, round: Number(match.round) || 0, reason: (result && result.error) || null,
      });
      continue;
    }
    launched += 1;
    events.push({
      type: "destination_launched", side: piece.side, pieceId: piece.id, kind: piece.kind || null,
      x: from.x, y: from.y, to, rounds: result.rounds || 0, round: Number(match.round) || 0,
      note: "Set off for its peacetime destination.",
    });
  }
  return { launched, events };
}

function facingFor(fromX, fromY, toX, toY) {
  const dx = wrapDelta(fromX, toX);
  const dy = Number(toY) - Number(fromY);
  if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) return dx > 0 ? "e" : "w";
  if (dy !== 0) return dy > 0 ? "s" : "n";
  return null;
}

// One running round. A step whose ground costs two beats is taken on the second round the
// piece spends on it, and the pace counter only decrements where the ground allows.
// --- what a piece is doing -----------------------------------------------------------------
//
// The unit list names five states and the archive only ever printed the words: moving, digging,
// repairing, inactive, idle. Entrenching is infantry only and its bonus was never recovered, so
// it is recorded and shown and applies no number. A move order clears it (docs/POLISH_LOOP.md).

export function pieceState(piece, match) {
  if (!piece) return null;
  if (inactiveRounds(piece, match && match.round) > 0) return "inactive";
  // PB-349: a pin OUTRANKS a held order. A militia-pinned squatter keeps the path it was walking
  // and does not step it until it is re-ordered, so reading "moving" off the path alone would show
  // a unit as moving while advance() skips it.
  if (piece.pinned === true) return "pinned";
  if (Array.isArray(piece.path) && piece.path.length > 0) return "moving";
  if (piece.repairing === true) return "repairing";
  if (piece.entrenched === true) return "digging";
  return "idle";
}

export const ENTRENCH_NOTE = "Dug in. Incoming hits land at the entrenched factor.";
export const REPAIR_NOTE = "Repairing. The rate is combat.repairPerRound.";

// Dig in. Infantry only, and only while standing still.
export function entrench(match, side, pieceId) {
  if (!match || !Array.isArray(match.pieces)) return { error: "There is no match." };
  if (match.over) return { error: "The match is over." };
  const piece = match.pieces.find((unit) => unit && unit.id === String(pieceId));
  if (!piece) return { error: "No such piece" + pieceEcho(pieceId) + "." };
  if (piece.side !== side) return { error: "That piece belongs to " + piece.side + "." };
  if (piece.kind !== "infantry") return { error: "Only infantry can entrench." };
  if (piece.transport === true) return { error: "A transport cannot dig in." };
  if (Array.isArray(piece.path) && piece.path.length > 0) return { error: "That piece is still moving." };
  if (inactiveRounds(piece, match.round) > 0) return { error: "That unit is inactive." };
  // T-016: the original's bit 0x20 terrains only (config terrain.digIn). A unit cannot dig in on a
  // city, base, capital, lake, polar or wasteland cell; tickEntrench applies the same list.
  // PB-694: the test is on the DS:0x1996 ROW, so a painted facility cell (port id 15, exe code 7)
  // digs in exactly where the exe's 0xE0 carries bit 0x20.
  const ground = terrainAt(piece.x, piece.y);
  if (ground !== null && ground !== undefined && !digInIds().has(Number(terrainRowId(ground)))) {
    return { error: "That ground cannot be dug in." };
  }
  piece.entrenched = true;
  piece.repairing = false;
  piece.dugRound = Number(match.round) || 0;
  return {
    ok: true,
    piece,
    state: "digging",
    events: [{ type: "entrench", side, pieceId: piece.id, x: piece.x, y: piece.y, round: Number(match.round) || 0, note: ENTRENCH_NOTE }],
  };
}

// Repair in place, at a friendly city, base or oil field; ships only in a dock (Manual p.23).
// No duration was recovered, so the state holds until the piece is ordered somewhere, while
// `repairStep` puts `combat.repairPerRound` back each round.
export function repair(match, side, pieceId) {
  if (!match || !Array.isArray(match.pieces)) return { error: "There is no match." };
  if (match.over) return { error: "The match is over." };
  const piece = match.pieces.find((unit) => unit && unit.id === String(pieceId));
  if (!piece) return { error: "No such piece" + pieceEcho(pieceId) + "." };
  if (piece.side !== side) return { error: "That piece belongs to " + piece.side + "." };
  if (Array.isArray(piece.path) && piece.path.length > 0) return { error: "That piece is still moving." };
  const site = (match.sites || []).find((entry) => entry && entry.x === piece.x && entry.y === piece.y);
  if (!repairSite(site, piece)) {
    return { error: "Repair happens at a friendly city or dock (ships only on a dock)." };
  }
  if (site.owner !== side) return { error: `${site.name || "That site"} is not ${side}'s.` };
  piece.repairing = true;
  return {
    ok: true,
    piece,
    state: "repairing",
    events: [{ type: "repair", side, pieceId: piece.id, site: site.id, name: site.name, round: Number(match.round) || 0, note: REPAIR_NOTE }],
  };
}

// PB-290: the sites a piece may repair at, in ONE place. Manual l.190 hands repair to a friendly
// city, base or OIL FIELD; "oil field" is the type-5 site the board actually serves (kind
// `facility`, sitetype.mjs:31), not world.json's draw-only `oilfield` sketch, which PB-153 settled
// as a kind no rule may see (economy.mjs DISPLAY_WELL_KINDS). Before this, both lists below named
// `oilfield`, so a real field never repaired a unit standing on it.
const LAND_REPAIR_KINDS = new Set(["city", "capital", "base"]);
function repairSite(site, piece) {
  if (!site) return false;
  if (piece.domain === "sea") return site.kind === "dock" || site.kind === "docks";
  return LAND_REPAIR_KINDS.has(site.kind) || isOilField(site);
}

function siteAtPiece(match, piece) {
  return (match.sites || []).find(
    (site) => site && Number(site.x) === Number(piece.x) && Number(site.y) === Number(piece.y),
  ) || null;
}

// One pass over the site list per round, keyed by cell. repairStep and attritionStep both need
// "what site is this piece standing on", and a per-piece scan of 84 sites is the difference
// between the tick inside its budget and outside it.
// Keyed once per site list, not once per step: attrition and repair both ask for it every round,
// and rebuilding 84 map entries per room per round was 5% of a 1000-room round in the bench.
// Ownership is read off the site object, so a capture needs no invalidation - only a new list does.
const siteCellCache = new WeakMap();

function sitesByCell(match) {
  const list = match.sites;
  if (!list) return new Map();
  const cached = siteCellCache.get(list);
  if (cached) return cached;
  const map = new Map();
  for (const site of list) {
    if (!site) continue;
    map.set(Number(site.y) * CELL_W + Number(site.x), site);
  }
  siteCellCache.set(list, map);
  return map;
}

function siteAtCell(map, piece) {
  return map.get(Number(piece.y) * CELL_W + Number(piece.x)) || null;
}

// One round of repair for every stopped, damaged piece on a friendly repair site. Ships only in a
// dock (p.23); land and air in a city, base or oil field. Never above starting maximum.
export function repairStep(match) {
  const events = [];
  if (!match || !Array.isArray(match.pieces)) return events;
  const combat = combatRules();
  const max = combat.maxStrength;
  const rate = combat.repairPerRound;
  if (rate <= 0) return events;
  let byCell = null;
  for (const piece of match.pieces) {
    if (!piece) continue;
    if (isAircraft(piece)) continue; // a plane away on a mission is not on the ground
    // Nothing to do for a piece already at full strength: this is the common case in a bench
    // room and in a quiet match, so the site table is not even built for it.
    if (ensureStrength(piece, max) >= max) {
      if (piece.repairing === true) piece.repairing = false;
      continue;
    }
    const moving = Array.isArray(piece.path) && piece.path.length > 0;
    // The original repairs only a piece that is not in contact: in the measured duel the dug-in
    // garrison on Paris went 100 -> 87 -> 74 -> 61 -> 48 -> 35 with no repair between passes, and
    // only began to repair (+10 a pass) once the attacking tank was dead (T-015,
    // local/t015/duel-original.txt). Repairing under fire made the defender's bar rise between
    // the beats of the same fight.
    const fighting = piece.fighting !== null && piece.fighting !== undefined;
    if (!byCell) byCell = sitesByCell(match);
    const site = siteAtCell(byCell, piece);
    const friendly = Boolean(site) && site.owner === piece.side && repairSite(site, piece);
    // PB-670 (AC5): bit 0 (0xCae, `meterDry`) suppresses the every-other-pass own-site STRENGTH
    // repair (FUN_1c0d_0656 at 9284 is gated on `(0xCae & 1) == 0`). A dry side loses the repair
    // too - there is no city fuel refill in this build, so this is the whole own-site effect.
    const dryNoRepair = piece.meterDry === true && kindCodeOf(piece) > 0 && kindCodeOf(piece) < 5;
    if (!friendly || moving || fighting || dryNoRepair) {
      if (piece.repairing === true && !friendly) piece.repairing = false;
      continue;
    }
    const before = Number(piece.strength);
    piece.strength = Math.min(max, before + rate);
    // PB-373: the cue is "while the bar is rising" (manual L700-703). A piece that reaches the
    // starting maximum on THIS round gained its last points but is no longer repairing, so it must
    // not keep saying Repairs on a full bar.
    piece.repairing = piece.strength < max;
    events.push({
      type: "repair_tick",
      side: piece.side,
      pieceId: piece.id,
      site: site.id ?? null,
      name: site.name || null,
      amount: Number((piece.strength - before).toFixed(2)),
      strength: piece.strength,
      round: Number(match.round) || 0,
    });
  }
  return events;
}

// Attrition per round (Manual p.21). A natural attrition terrain drains every unit on it; a site
// drains only the units that do not own it. The floor is the rule's own 20% of maximum, except
// wasteland, which can take a unit to zero. `lookup` is a seam for a test with no board extract.
export function attritionStep(match, lookup = null) {
  const events = [];
  if (!match || !Array.isArray(match.pieces)) return events;
  const combat = combatRules();
  const max = combat.maxStrength;
  const doomed = new Set();
  let byCell = null;
  const grid = lookup ? null : cells();

  for (const piece of match.pieces) {
    if (!piece || isAircraft(piece)) continue;
    let name;
    if (lookup) {
      name = lookup(piece, match);
    } else if (grid) {
      const id = grid[Number(piece.y) * CELL_W + Number(piece.x)];
      name = id === undefined || id === null ? null : TERRAIN[Number(id)] || null;
    } else {
      name = null;
    }
    if (!name) continue;
    const rate = Number(combat.attritionPerRound[name] || 0);
    if (rate <= 0) continue;
    const isSite = ["city", "base", "dock", "docks", "oilfield", "capital"].includes(name);
    if (isSite) {
      if (!byCell) byCell = sitesByCell(match);
      const site = siteAtCell(byCell, piece);
      // PB-349 (D10): the original damages the TERRAIN - the 0x1996 byte for docks/base/city/
      // capital is 0xf4, 20 per pass through the combat path - and never consults a site row.
      // So a site KIND drains unless the piece owns the site it stands on: a cell with no row at
      // all, a row with no owner, and an enemy row all pay. The old `!site` test skipped the
      // no-row case, which is the one the doc's §5 table names explicitly.
      if (site && site.owner === piece.side) continue;
    }
    // PB-676 (PM 14682 B): the 20% floor is FUN_1c0d_00b4's `min(amount, strength - 20)` term at
    // 9089-9093, and that term sits on the 0x80-CLEAR branch only (PB-356). The byte for a site row
    // is 0xF4 - bit 0x80 set - so a site drains through the combat path and never reaches the floor:
    // an enemy or ownerless city/base/dock/capital can kill a weakened unit (DOSBox 25 -> 5 -> 0).
    // Wasteland has its own destroy branch at 9044-9051, so it has no floor either; every other
    // draining row (lake 3, polar 5, desert/jungle 0x23) floors at 20% of max. The bit is read off
    // the same 15 measured bytes the rates come from, not a second hard-coded terrain list.
    // PB-694: the row is indexed through the exe code, so the port's facility id 15 reads row 7
    // (0xE0: bit 0x80 set) instead of dropping out of the table.
    const terrainId = terrainRowId(TERRAIN.indexOf(name));
    const tableByte = terrainId >= 0 && combat.attritionTableBytes.length > terrainId
      ? Number(combat.attritionTableBytes[terrainId] || 0)
      : (isSite ? 0xf4 : 0); // no measured table: a site row is still the 0xf4 branch
    const floored = name !== "wasteland" && (tableByte & 0x80) === 0;
    const floor = floored ? combat.attritionFloor * max : 0;
    const before = ensureStrength(piece, max);
    const after = Math.max(floor, before - rate);
    if (after >= before) continue;
    piece.strength = after;
    events.push({
      type: "attrition",
      side: piece.side,
      pieceId: piece.id,
      terrain: name,
      amount: Number((before - after).toFixed(2)),
      strength: after,
      round: Number(match.round) || 0,
    });
    if (after <= 0) doomed.add(piece.id);
  }

  if (doomed.size > 0) {
    for (const piece of match.pieces) {
      if (!doomed.has(piece.id)) continue;
      events.push({ type: "destroyed", side: piece.side, pieceId: piece.id, by: "attrition", x: piece.x, y: piece.y, strength: 0, note: "Attrition." });
    }
    match.pieces = match.pieces.filter((piece) => !doomed.has(piece.id));
  }
  return events;
}

// PB-097b: the completion itself, shared by the two places an attack order can finish as ENGAGE -
// a hostile blocker on the next cell, and an in-range enemy holding the ordered destination. The
// order is done: the path is cleared so nothing re-attempts a step, the target is recorded the way
// p.22 records one ("keeps that target until it dies, moves off, or a closer enemy arrives"), the
// hold credit is zeroed and one event speaks. Before this the path was KEPT and the step was
// re-attempted every round: the unit parked one cell short for the rest of the match, died at
// range, and the order never completed (PB-195's trace, the park-and-retry loop).
function completeAsEngage(piece, foe, x, y, events, match, reach) {
  piece.overrunBy = null;
  piece.overrunCell = null;
  piece.path = [];
  piece.fighting = foe.id;
  piece.holdRounds = 0;
  piece.credit = 0;
  events.push({
    type: "engage",
    side: piece.side,
    pieceId: piece.id,
    // PB-318: the Log line has to say WHOSE unit closed and on WHAT KIND, so the event carries both
    // kinds at the moment of the act (the same shape `shot` already uses with attackerKind/
    // targetKind). Reading them back off `match.pieces` later would miss a target that died in this
    // round - the PB-208 shape - and the sentence would fall back to "unit".
    kind: piece.kind,
    targetKind: foe.kind,
    by: foe.id,
    target: foe.id,
    x: piece.x,
    y: piece.y,
    targetX: Number(wrapX(x)),
    targetY: Number(y),
    reach,
    round: Number(match.round) || 0,
    note: "Engaged.",
  });
}

// A hold is one fact, not one per round. The piece remembers who is holding it out and where; the
// same blocker at the same cell on the next round is the same hold and stays silent (PB-121). A new
// order or a real step clears the memory, so a second hold speaks again.
function noteHold(piece, occupant, x, y, events) {
  const cell = wrapX(x) + "," + Number(y);
  if (piece.heldBy === occupant.id && piece.heldCell === cell) return;
  piece.heldBy = occupant.id;
  piece.heldCell = cell;
  events.push({ type: "blocked", side: piece.side, pieceId: piece.id, by: occupant.id, x, y, retry: true });
}

// PB-122: a friendly cell may be CROSSED but never finished on (Manual p.9-10, R-UNT-06). A step
// into a friend is legal only when the same round carries the walker off that cell again; otherwise
// the walker would end the round co-located with the friend for good (the held destination freezes
// it there). Predict the rest of this round from the credit left after the step, and refuse the
// entry when the walk cannot leave.
function canStepInto(piece, match, path, credit, seen = new Set([piece.id])) {
  if (!Array.isArray(path) || path.length === 0) return false;
  const next = path[0];
  const pace = Math.max(1, Number(next.pace) || 1);
  if (credit < pace) return false;
  const occupant = pieceAt(match, wrapX(next.x), Number(next.y), piece.id);
  if (!occupant) return true;
  if (occupant.side !== piece.side) return false; // an enemy stops the walk; a tank may overrun, but that outcome is not a pass-through
  if (occupant.side === piece.side) {
    // Another friend on the next cell: only a walk that can leave BOTH this round is a crossing.
    if (path.length === 1) return false;
    return canStepInto(piece, match, path.slice(1), credit - pace, seen);
  }
  return false;
}

// PB-197 (PB-197 deadlock at 78,45 / 77,45): a friend that will LEAVE its cell during this same
// round is not a wall. Two adjacent walkers whose paths cross (A west through B's cell, B east
// through A's) both failed PB-122's per-round test, because neither could get off the friend's
// cell inside the round, so neither took the first step and both reported "moving" forever. The
// step is safe when the friend vacates: the round ends with each on the other's start cell.
// The prediction follows only the friend's immediate step, bounded, and treats the mutual swap
// (each walking into the other's cell) as vacating. A friend already walked this round, or one
// held by a third piece or by an enemy, is not predicted to move: its credit has been settled and
// its chance to step has passed (`walked` carries the ids advance() has already processed).
function willVacate(match, unit, seen, walked) {
  if (!unit) return false;
  if (walked && walked.has(unit.id)) return false;
  if (!Array.isArray(unit.path) || unit.path.length === 0) return false;
  if (inactiveRounds(unit, match.round) > 0) return false;
  const next = unit.path[0];
  const pace = Math.max(1, Number(next.pace) || 1);
  // PB-670: a metered piece has no cell credit to top up; what it can step with is its own meter.
  const reach = kindCodeOf(unit) > 0 ? pieceMeterOf(unit) : (Number(unit.credit) || 0) + cellsPerRound(unit);
  if (reach < pace) return false;
  const nx = wrapX(next.x);
  const ny = Number(next.y);
  if (nx === wrapX(unit.x) && ny === Number(unit.y)) return false; // an order never ends where it starts
  const occupant = pieceAt(match, nx, ny, unit.id);
  if (!occupant) return true;
  if (occupant.side !== unit.side) return false; // contact, not a crossing
  if (seen.has(occupant.id)) return true; // the swap: each is leaving for the other's cell
  if (seen.size >= 4) return false; // a long chain is not worth predicting; the round will show it
  const nextSeen = new Set(seen);
  nextSeen.add(unit.id);
  return willVacate(match, occupant, nextSeen, walked);
}

// PB-197: a walker held out of a cell round after round is not making progress. This is the number
// of consecutive blocked rounds after which the BOT re-plans that unit onto a fresh goal (bot.mjs).
// The movement layer itself keeps the order (PB-097b / move_massed): a human order is the human's
// to change, and the walker already stops one cell short, which is all Manual p.10 permits.
export const HOLD_STALL_ROUNDS = 3;

// PB-122 AC6 (PM 6699, 6740): a walker whose next step is held by a STATIONARY friend re-plans
// around that cell when a free land route exists, keeps its order and arrives; it holds only when
// no way round exists. The straight line is still the plan (T-004) — this is not a general A*: the
// search runs only at the moment a stopped friend holds the next step, it walks cell-to-cell (no
// diagonal shortcuts, so going round always costs at least the line it replaces), it never crosses
// water, it cannot enter any cell a piece stands on, and it must end on the SAME destination. Where
// the straight line is walkable nothing here runs at all.
const DETOUR_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Seats that have already been told they are out of oil. A WeakSet keyed on the SEAT (PB-661: the
// stop is side-level, because the port holds one meter per side) keeps the once-per-episode rule
// without adding a key to a serialized object (see saveRoom's JSON cost).
const oilHoldAnnounced = new WeakSet();
const DETOUR_MAX_EXPANSIONS = 6000;
const DETOUR_MAX_STEPS = 96;

function isStationary(unit) {
  if (!unit) return false;
  if (!Array.isArray(unit.path) || unit.path.length === 0) return true;
  // PB-380: the pin flag no longer freezes a walk, so "stationary" has to come from the meter: a
  // piece whose 0x6FE cannot pay the ground under it this pass stands, pinned or not.
  return kindCodeOf(unit) > 0 && pieceMeterOf(unit) < Math.max(1, stepCostFor(terrainAt(unit.x, unit.y)));
}

function heapPush(heap, item) {
  heap.push(item);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (heap[parent][0] <= heap[i][0]) break;
    [heap[parent], heap[i]] = [heap[i], heap[parent]];
    i = parent;
  }
}

function heapPop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const left = i * 2 + 1;
      const right = left + 1;
      let min = i;
      if (left < heap.length && heap[left][0] < heap[min][0]) min = left;
      if (right < heap.length && heap[right][0] < heap[min][0]) min = right;
      if (min === i) break;
      [heap[min], heap[i]] = [heap[i], heap[min]];
      i = min;
    }
  }
  return top;
}

// A bounded land route from where the piece stands to the order's destination, stepping around
// every occupied cell (the stopped friend included). Returns null when there is no way round.
function planDetour(piece, match, destX, destY) {
  if (!Array.isArray(piece.path) || piece.path.length === 0) return null;
  if (!cells()) return null;
  // A path with a sea leg is a crossing; its route belongs to the lane graph, not to this search.
  for (const step of piece.path) if (isWater(step.x, step.y)) return null;

  const goalX = wrapX(destX);
  const goalY = Number(destY);
  const goalKey = goalX + "," + goalY;
  const startKey = wrapX(piece.x) + "," + Number(piece.y);
  if (startKey === goalKey) return null;

  const solid = blockedCells(match);
  solid.delete(startKey); // the walker is not an obstacle to itself
  if (solid.has(goalKey)) return null; // the destination itself is held: there is nowhere to go

  const best = new Map([[startKey, 0]]);
  const prev = new Map();
  const heap = [[0, 0, startKey]];
  let opened = 0;
  while (heap.length > 0 && opened < DETOUR_MAX_EXPANSIONS) {
    const [cost, len, key] = heapPop(heap);
    if (cost > (best.get(key) ?? Infinity)) continue;
    opened += 1;
    if (key === goalKey) {
      const out = [];
      let cursor = goalKey;
      while (cursor !== startKey) {
        const [x, y] = cursor.split(",").map(Number);
        out.push(landStep({ x, y }));
        cursor = prev.get(cursor);
        if (cursor === undefined) return null;
      }
      out.reverse();
      return out.length > 0 ? out : null;
    }
    const [cx, cy] = key.split(",").map(Number);
    for (const [dx, dy] of DETOUR_DIRS) {
      const nx = wrapX(cx + dx);
      const ny = cy + dy;
      if (ny < 0 || ny >= CELL_H) continue;
      const nextKey = nx + "," + ny;
      if (solid.has(nextKey)) continue;
      const id = terrainAt(nx, ny);
      if (id === null) continue; // no board data: the search has nothing to route on
      if (isWater(nx, ny) || isRefused(id)) continue;
      if (!walkClassAllows(3, id)) continue;
      const nextLen = len + 1;
      if (nextLen > DETOUR_MAX_STEPS) continue;
      const nextCost = cost + Math.max(1, Number(paceAt(nx, ny)) || 1);
      if (nextCost >= (best.get(nextKey) ?? Infinity)) continue;
      best.set(nextKey, nextCost);
      prev.set(nextKey, key);
      heapPush(heap, [nextCost, nextLen, nextKey]);
    }
  }
  return null;
}

export function advance(match) {
  const events = [];
  if (!match || !Array.isArray(match.pieces) || match.over) return events;
  const doomed = new Set(); // pieces a round of overrun removed; filtered once, after the walk
  let siteIndex = null; // built only when a metered piece lands and the unowned-site gate is asked
  // PB-670 (PM 14579, AC6): the side-level `movementBlocked` stop is RETIRED. The original has no
  // side flag that bans movement - each piece walks while its own 0x6FE meter covers the terrain
  // step cost, halts with its order kept when it cannot, and Out keeps billing it. The gate lives
  // in the walk below.
  // PB-197: pieces already processed this round. The crossing prediction may only trust a friend
  // that has not had its turn yet; once its credit is settled, "it will vacate" is no longer true.
  const walked = new Set();
  // PB-122 (PM 14589 cadence): with one land step a pass, a column can only move as a train. Walking
  // the piece CLOSEST to its destination first means a follower sees its leader already stepped
  // (walked), so it holds instead of predicting a vacate that never comes - no two friends stack.
  const walkQueue = match.pieces
    .filter((p) => Array.isArray(p.path) && p.path.length > 0)
    .sort((a, b) => a.path.length - b.path.length);
  for (const piece of walkQueue) {
    // An aircraft on a mission is not on the ground to be moved.
    if (inactiveRounds(piece, match.round) > 0) continue;
    // Manual p.22 pinning is a METER fact, not a veto: "When a unit attacks or is attacked, some of
    // its movement ability is lost. Units that are heavily engaged can become 'pinned' and lose the
    // ability to move until enough time has passed, or until you re-order them." The exe implements
    // it as the 0x6FE word only: the step gate is `terrain price <= meter` (FUN_15f4_0002 4517-4519,
    // debit 4526-4529), and the militia's 0xfff6 store (1c0d:9063) is a value in that same word.
    // There is no pin test anywhere in the move loop - 4509's `0x906 == 0` skip is an EMPTY SLOT
    // (0x906 bits 3:0 are the kind, STRUCTS.md:194), and 4584 is the one-step arm for land kinds.
    // PB-380: the port's extra `piece.pinned` veto froze a tank at meter 80 that was ordered onto
    // the infantry beside it, so the seeded 1942 run stopped overrunning at all - Manual p.9 says
    // the opposite ("As the tank closes with the enemy infantry, they begin to fight - but the tank
    // keeps moving!"). The flag stays as the p.23 PINNED status word; the meter is the rule.
    walked.add(piece.id);

    // PB-097b: the ordered destination is HELD by an enemy and the walker is already inside its
    // own engage range - the order completes NOW, without having to bump into the cell. frodo
    // room 8626 §4b: the path.length gate is gone entirely, so a walker that is in range engages
    // whether the enemy sits on the ordered cell or mid-path. A tank ordered into INFANTRY is
    // still the overrun arm (p.9) and walks on to fight through it.
    const destination = piece.path[piece.path.length - 1];
    if (destination) {
      const holder = pieceAt(match, wrapX(destination.x), Number(destination.y), piece.id);
      const intoInfantry = Boolean(holder) && piece.kind === "tank" && piece.domain === "land" &&
        holder.domain === "land" && holder.kind === "infantry" && holder.transport !== true;
      if (holder && holder.side !== piece.side && !intoInfantry) {
        const destReach = rangeOf(piece, combatRules());
        if (inEngageRange(piece, holder, destReach)) {
          completeAsEngage(piece, holder, destination.x, destination.y, events, match, destReach);
          continue;
        }
      }
    }

    // PB-670 (AC4/AC10). The meter is the walk's budget now. The exe reads
    // DS:0x1976[terrain of the cell the piece STANDS ON] (FUN_15f4_0002 4517-4519), takes the step
    // only when that cost <= its own 0x6FE meter, and debits the same amount (4526-4529), so the
    // meter never goes negative. A LAND kind takes at most one step per pass (the kind < 5 arm at
    // 4581 leaves the loop after a step); a sea kind walks while the meter lasts. The old per-kind
    // cell rate (cellsPerRound: infantry 1, tank 2, hull 3) is a STAND-IN and paces only the kinds
    // the meter does not cover (aircraft never reach here).
    const kindCode = kindCodeOf(piece);
    const metered = kindCode > 0;
    const landKind = metered && kindCode < 5;
    const rate = cellsPerRound(piece);
    // PB-613: the previous round's exchange bill comes off the same budget, in exe points, once.
    // PB-380 PASS ORDER (PM 14603 (3)): the bill is charged AFTER the walk, not before it. In the
    // exe one pass is move (FUN_15f4_0002 :4527) THEN fire (FUN_194c_000e :7096-7102), and the
    // refill (4781-4818) is the last thing in the pass; deducting last round's bill at the top of
    // this one put the bill between the fill and the step, so a tank whose fill covered a step
    // still could not take it and never reached the infantry it was ordered onto. That inversion is
    // what killed the seeded overrun; the bill lands at the bottom of this walk instead.
    const debt = metered ? 0 : Math.min(moveDebtCredits(piece, Number(match.round) || 0), Math.max(0, rate - 1));
    let credit = metered
      ? pieceMeterOf(piece)
      : (Number(piece.credit) || 0) + rate - debt;
    let spent = 0;
    let stopped = false;
    // Land is one step a pass (the kind < 5 arm at 15f4:4581). A sea kind keeps walking while its
    // meter lasts (the kind >= 5 loop, 4579-4585 / FUN_15f4_0dda), so `rate` is not its cap.
    const maxSteps = landKind ? 1 : (metered ? Number.POSITIVE_INFINITY : rate);
    while (piece.path.length > 0 && spent < maxSteps) {
      const next = piece.path[0];
      const nx = wrapX(next.x);
      const ny = Number(next.y);
      // The cost of THIS step is the ground under the piece, read once per attempt.
      const stepCost = metered
        ? Math.max(1, stepCostFor(terrainAt(piece.x, piece.y)))
        : Math.max(1, Number(next.pace) || 1);
      const pace = stepCost;
      if (credit < pace) break;
      const occupant = pieceAt(match, nx, ny, piece.id);
      // Manual p.10: "units may move through each other, though they may not stop to occupy the
      // same space at the same time". So a FRIENDLY piece never blocks a route and never clears
      // the order (PB-097a): the walker passes through every friendly cell except the one it is
      // ordered TO. That destination is the only stopping place, and there the rule is (b): do not
      // enter, keep the order and retry every round. The attempt is a `blocked` event ONCE per hold
      // (PB-121): the retry is the same fact every round, and a Log that repeats it for 14 rounds
      // buries everything else. A different blocker or a different cell is a new hold and speaks.
      // Before PB-097 any occupant cleared the path, so a stack ordered at one cell scattered and
      // stood wherever the first of them arrived.
      const friendly = Boolean(occupant) && occupant.side === piece.side;
      const atDestination = piece.path.length === 1;
      // A friend on the destination holds the walker short. A friend mid-path may be crossed when
      // either this round carries the walker off that cell again (PB-122), or the friend is itself
      // walking out of it this round (PB-197: crossing paths, A west through B while B east through
      // A, must not deadlock). Otherwise the step would end the round co-located with the friend.
      // PB-670: a land kind has ONE step a pass, so "it leaves the cell again this round" can only be
      // true if it has not spent that step yet. Without this the walker stepped onto the friend's
      // cell banking on a second step the land cap would never grant, and two friends stacked.
      const leaves = !atDestination && !(landKind && spent + 1 >= maxSteps) &&
        canStepInto(piece, match, piece.path.slice(1), credit - pace, new Set([piece.id]));
      const friendLeaves = occupant && friendly && !atDestination && !leaves &&
        willVacate(match, occupant, new Set([piece.id]), walked);
      if (occupant && friendly && (atDestination || (!leaves && !friendLeaves))) {
        // AC6: a stopped friend holding the next cell is a cell to walk AROUND when the ground
        // allows it. The detour re-plans from where the piece stands onto the same destination and
        // is capped, so a piece that keeps meeting friends cannot search every round forever.
        if (!atDestination && isStationary(occupant) && Number(piece.detours || 0) < 8) {
          const last = piece.path[piece.path.length - 1];
          const detour = planDetour(piece, match, last.x, last.y);
          if (detour) {
            piece.path = detour;
            piece.pace = Math.max(1, Number(detour[0].pace) || 1);
            piece.detours = Number(piece.detours || 0) + 1;
            events.push({
              type: "detour",
              side: piece.side,
              pieceId: piece.id,
              by: occupant.id,
              x: nx,
              y: ny,
              steps: detour.length,
            });
            continue; // walk the new path with the credit still in hand
          }
        }
        // PB-097b / move_massed: a FRIENDLY-held destination keeps the order and the walker is
        // held one cell short of it (it may not stop on the friend's cell, Manual p.10). The unit
        // is not stuck mid-map: it is as far as the rule allows. The bot is the side that re-plans
        // after HOLD_STALL_ROUNDS of this (bot.mjs); a human order is the human's to change.
        piece.holdRounds = Number(piece.holdRounds || 0) + 1;
        noteHold(piece, occupant, nx, ny, events);
        stopped = true;
        break;
      }
      if (occupant && !friendly) {
        // Overrun is the tank's (Manual p.9): a tank ordered into infantry fights through it,
        // taking losses, and carries on into the cell if the infantry is destroyed. The path is
        // never dropped here; a tank that is held keeps its order and tries again next round.
        const overrun =
          piece.kind === "tank" &&
          piece.domain === "land" &&
          occupant.domain === "land" &&
          occupant.kind === "infantry" &&
          occupant.transport !== true;
        if (!overrun) {
          // PB-097b: an ATTACK order completes as ENGAGE. A walker may never share a cell (p.10),
          // so the walk stops here; if the blocked cell IS the ordered cell and the enemy is inside
          // the walker's own engage range, the order is DONE - path cleared, target recorded, one
          // event - instead of parking one cell short and re-attempting the step every round.
          //
          // The in-range-but-not-adjacent case (frodo 8626 §4b: offset (2,2), one step to dist^2=5)
          // is completed by the destination check at the top of this piece's turn, not here; a
          // MID-PATH enemy keeps the hold below, because PB-197 AC4 and the detour leg both require
          // that a unit blocked in the way still counts a hold and keeps its order.
          // A tank ordered into INFANTRY is the overrun arm above and never reaches here.
          const engageCombat = combatRules();
          const reach = rangeOf(piece, engageCombat);
          if (atDestination && inEngageRange(piece, occupant, reach)) {
            completeAsEngage(piece, occupant, nx, ny, events, match, reach);
            stopped = true;
            break;
          }
          // Stop one short: the walker never shares a cell, and the clash is combat's job. The
          // order is KEPT so the unit presses again next round instead of standing where it
          // happened to meet the enemy.
          piece.overrunBy = null;
          piece.overrunCell = null;
          piece.overrunKind = null;
          piece.overrunSide = null;
          // PB-197: the bot reads this counter to re-plan; a unit held by an enemy is still held,
          // exactly as before (AC4), it just no longer counts as a unit that is making progress.
          piece.holdRounds = Number(piece.holdRounds || 0) + 1;
          noteHold(piece, occupant, nx, ny, events);
          stopped = true;
          break;
        }
        const onRound = Number(match.round) || 0;
        // Overrun is a MOVEMENT result (Manual p.9) but its damage is an exchange like any other:
        // one matrix cell, the defender's entrenchment and the defender's terrain cover, all from
        // damageFor (FUN_194c_000e). It is applied ONCE and the pair's own beat is consumed
        // (PB-211/D-030: both pieces stamp `lastShotRound`), so combat.resolve does not fire the
        // same pair again in this round - that double exchange is what let a lone tank kill a
        // dug-in garrison on Paris (T-015, local/t015/duel-remake.txt).
        //
        // The beat is per pair, not per front: an exchange is due when `shotEveryRounds` rounds
        // have passed for BOTH this tank and this occupant. The earlier front-wide
        // `match.foughtRound` gate let an exchange on any other front silence this one for a
        // round (and the `!== onRound` test before it fired on two consecutive rounds - T-015
        // cadence trace). `match.foughtRound` is still written below as the record
        // docs/CONTRACTS.md:45 defines; it is no longer read as a gate.
        const combat = combatRules();
        const max = combat.maxStrength;
        const beatDue = pairDue(piece, occupant, onRound, combat.shotEveryRounds);
        if (beatDue) {
          const foot = damageFor(piece, occupant, combat);
          const hull = damageFor(occupant, piece, combat);
          piece.fighting = occupant.id;
          occupant.fighting = piece.id;
          piece.fightRounds = Number(piece.fightRounds || 0) + 1;
          occupant.fightRounds = Number(occupant.fightRounds || 0) + 1;
          // PB-211 (PM 8762 §1(a)): the overrun IS a shot on the piece's own clock, so it counts on
          // the piece that fired it. The room leg read a tank's counter frozen at 4 through two
          // overrun rounds (r9, r11) while its strength fell 35 -> 18 -> 1 - the exchange was real
          // and the count was not. combat.resolve has always counted; this path never did.
          piece.shots = Number(piece.shots || 0) + 1;
          occupant.shots = Number(occupant.shots || 0) + 1;
          stampPair(piece, occupant, onRound);
          match.foughtRound = onRound;
          const footHit = applyDamage(occupant, foot.amount, max);
          const hullHit = applyDamage(piece, hull.amount, max);
          // PB-725 (PB-718 ruling): the exchange bills both 0x6FE stores whatever the outcome, and
          // the overrun arm was the one exchange in the game that charged nothing. Same call as
          // combat.resolve, same arguments: the RAW matrix byte of the tank's own shot (`foot.base`,
          // the :7044 cell before cover/entrench), the tank's half at :7098-7100, the target's byte
          // floored at -25 through FUN_194c_03ba (:7197-7202). The target pays only if it survived
          // (:7186 returns before the store) and is a land kind (:7201).
          billExchangeMove(piece, occupant, foot.base, onRound, combat, !footHit.dead && occupant.transport !== true);
          events.push({
            type: "shot", side: piece.side, pieceId: piece.id, target: occupant.id,
            // PB-211 gate (f): the overrun is a producer too. The log reads these off the event
            // because the piece it names as the target can be gone before the line is built.
            targetSide: occupant.side, attackerKind: kindOf(piece), targetKind: kindOf(occupant),
            base: foot.base, amount: foot.amount, covered: foot.covered, entrenched: foot.entrenched,
            flank: foot.flank, rear: foot.rear, strength: footHit.after,
            round: onRound, overrun: true,
          });
          events.push({
            type: "shot", side: occupant.side, pieceId: occupant.id, target: piece.id,
            targetSide: piece.side, attackerKind: kindOf(occupant), targetKind: kindOf(piece),
            base: hull.base, amount: hull.amount, covered: hull.covered, entrenched: hull.entrenched,
            flank: hull.flank, rear: hull.rear, strength: hullHit.after,
            round: onRound, overrun: true,
          });
          if (footHit.dead) {
            doomed.add(occupant.id);
            events.push({
              type: "destroyed", side: occupant.side, pieceId: occupant.id, by: piece.id,
              kind: kindOf(occupant),
              x: nx, y: ny, strength: 0, round: onRound, note: "Overrun.",
            });
            // The cell is free; the tank walks into it and keeps its order.
            events.push({
              type: "overrun", side: piece.side, pieceId: piece.id, by: occupant.id,
              target: occupant.id,
              // PB-216: `side` is the seat that WON the overrun, as it always was - the log used to
              // read it as the loser and told the winner "a unit was lost". The loser and the noun
              // ride the event so the line can speak to the right seat and name the piece.
              targetSide: occupant.side, kind: kindOf(occupant),
              x: nx, y: ny, round: onRound,
              tankLoss: hull.amount, infantryStrength: footHit.after, tankStrength: hullHit.after,
              note: "Overrun.",
            });
            // PB-216: this step goes on to walk into the cell below, and the held-cell branch
            // would fire a SECOND overrun event for the same kill (the PB-211 room leg read
            // "overrun: 2 units were lost" for one tank and one defender). The hold is cleared so
            // the round carries one event and the walk still happens.
            piece.overrunBy = null;
            piece.overrunCell = null;
          } else if (hullHit.dead) {
            doomed.add(piece.id);
            events.push({
              type: "destroyed", side: piece.side, pieceId: piece.id, by: occupant.id,
              kind: kindOf(piece),
              x: piece.x, y: piece.y, strength: 0, round: onRound,
              note: "Overrun. The tank was lost.",
            });
            piece.path = [];
            stopped = true;
            break;
          } else {
            piece.overrunBy = occupant.id;
            piece.overrunCell = { x: nx, y: ny };
            // PB-216: the defender named here is usually dead by the round the tank walks in, so
            // the noun and the seat for that later overrun line are carried on the piece now.
            piece.overrunKind = kindOf(occupant);
            piece.overrunSide = occupant.side;
            events.push({ type: "overrun_hold", pieceId: piece.id, by: occupant.id, x: nx, y: ny, round: onRound });
            stopped = true;
            break;
          }
        } else {
          piece.overrunBy = occupant.id;
          piece.overrunCell = { x: nx, y: ny };
          piece.overrunKind = kindOf(occupant);
          piece.overrunSide = occupant.side;
          events.push({ type: "overrun_hold", pieceId: piece.id, by: occupant.id, x: nx, y: ny, round: onRound });
          stopped = true;
          break;
        }
      }

      const fromX = piece.x;
      const fromY = piece.y;
      // The tank that was held out of this cell walks into it now that combat has cleared it:
      // that arrival is the overrun the log and the player see.
      // PB-701: only when the cell is clear because the DEFENDER IS GONE. A defender that stepped
      // aside (the blue infantry in the 1942 soak walked from 179,28 to 179,29 while the tank was
      // held) leaves the hold naming a piece that is still on the board, and the arrival was
      // reporting an overrun of a unit standing one cell away - the loser's seat read two lines for
      // a death that had not happened yet, and the winner read an overrun it never made.
      const held = piece.overrunBy;
      const defenderGone = !held || !(match.pieces || []).some((other) => other && other.id === held);
      if (piece.overrunCell && defenderGone &&
          wrapX(piece.overrunCell.x) === nx && Number(piece.overrunCell.y) === ny) {
        events.push({
          type: "overrun",
          side: piece.side,
          pieceId: piece.id,
          by: piece.overrunBy,
          target: piece.overrunBy,
          // PB-216: the defender that held this piece out of the cell died before the walk, so the
          // noun and the loser's seat come off the hold, not off a board lookup that would miss.
          targetSide: piece.overrunSide || null,
          kind: piece.overrunKind || null,
          x: nx,
          y: ny,
          round: Number(match.round) || 0,
          note: "Overrun.",
        });
        piece.overrunBy = null;
        piece.overrunCell = null;
        piece.overrunKind = null;
        piece.overrunSide = null;
      } else if (piece.overrunCell && !defenderGone &&
        wrapX(piece.overrunCell.x) === nx && Number(piece.overrunCell.y) === ny) {
        // The defender is elsewhere: the step is an ordinary step into an empty cell, and the stale
        // hold (which named a piece that is still alive) is dropped rather than kept for a later
        // arrival that would mis-report it.
        piece.overrunBy = null;
        piece.overrunCell = null;
        piece.overrunKind = null;
        piece.overrunSide = null;
      }
      // PB-661: the reserve is not read here (the per-piece bill is the round's Out frame). PB-670:
      // the piece's own meter IS debited, by the terrain cost of the cell just left.
      piece.facing = facingFor(fromX, fromY, nx, ny);
      piece.x = nx;
      piece.y = ny;
      // The step debit (DS:0x1976, 15f4:4526-4529) lands before any arrival effect, so a site
      // top-up overwrites it rather than being overwritten by it.
      credit -= pace;
      spent += 1;
      if (metered) piece.meter = credit;
      // PB-670 (AC5): standing on or capturing an UNOWNED site top-ups a piece's 0x6FE to
      // byte[0x197a] = 20, after clamping it to byte[0x197c] = 20, and ONLY when bit 0 is clear
      // (FUN_1c0d_00b4 at 9072-9078, frodo 14573). Kinds >= 7 (hulls) are outside the block. This
      // is not a city fuel refill - the port had read 9075 as one; there is no own-city meter write.
      if (metered) {
        if (!siteIndex) siteIndex = sitesByCell(match);
        const landed = siteAtCell(siteIndex, piece);
        if (landed && !landed.owner && kindCode < 7) {
          piece.meter = Math.min(Number(piece.meter) || 0, 20);
          if (piece.meterDry !== true) piece.meter = 20;
          credit = piece.meter;
        }
      }
      piece.path.shift();
      // A real step ends any hold: the piece has left the cell it was held at, so a later hold on
      // that cell is a new fact and speaks again (PB-121). Clearing only here is what keeps a
      // pace-2 round honest: those rounds attempt no step at all (credit < pace), so they are the
      // SAME hold and must stay silent. The old `if (!stopped)` clear at the end of the pass ran on
      // exactly those rounds and re-emitted the line on pace-2 ground (live e6f12ab r23, r25, r27).
      piece.heldBy = null;
      piece.heldCell = null;
      piece.holdRounds = 0;
      piece.pace = piece.path.length > 0 ? Math.max(1, Number(piece.path[0].pace) || 1) : 1;
      // Combat needs to know who advanced into contact: the mover attacks, the piece that has
      // been sitting still defends. Nothing else reads this.
      piece.movedRound = Number(match.round) || 0;
      const changed = syncTransport(piece, nx, ny);
      events.push({ type: "move", pieceId: piece.id, x: nx, y: ny, transport: piece.transport });
      if (changed) {
        events.push({
          type: piece.transport ? "embarked" : "landed",
          pieceId: piece.id,
          side: piece.side,
          // PB-346: name the KIND that went aboard. "a unit boarded a transport" was the only
          // notice a player got, and it did not say which of their units was now cargo.
          kind: piece.kind,
          x: nx,
          y: ny,
        });
      }
    }
    // A piece the terrain could not carry keeps its meter: the exe simply attempts no step
    // (credit < 0x1976[terrain]) and charges nothing. Only an actual step debits.
    piece.credit = Math.max(0, credit);
    if (metered) {
      // PB-380 pass order: the exchange bill lands at the BOTTOM of the pass, after the walk and
      // before the refill (exe: move :4527, fire :7096-7102, fill 4781-4818). It is taken once and
      // unfloored: an oversized bill drives the store negative (PM 14598 (1)) and the additive
      // fill has to bring it back over the terrain price.
      credit -= takeMoveDebtPoints(piece, Number(match.round) || 0);
      piece.meter = credit;
    }
    // Nothing to clear here: the hold memory lives until a step is actually taken (above) or a new
    // order replaces it (issueOrder). A round with no step attempted is not an end of the hold.
  }
  if (doomed.size > 0) {
    match.pieces = match.pieces.filter((piece) => !doomed.has(piece.id));
    for (const piece of match.pieces) {
      if (piece.fighting && doomed.has(piece.fighting)) {
        piece.fighting = null;
        piece.fightRounds = 0;
      }
    }
  }
  return events;
}

// PB-808: the raw terrain id under a cell. The score's approach sweep (bot.mjs siteThreat) charges
// the walker's own 0x011C byte per cell, so it needs the id the walker reads, not the name. One
// reader of the private grid rather than a second copy of it. This sits BELOW the five stepCostFor
// call sites on purpose: pb696_step_cost_row's reader census keys them by character offset, and
// code added above them re-anchors a test that grades a different rule.
export function terrainIdAt(x, y) {
  return terrainAt(x, y);
}
