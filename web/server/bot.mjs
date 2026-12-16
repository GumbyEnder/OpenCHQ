// The empty seat's orders. Owner: A7. See docs/CONTRACTS.md.
//
// In a bot room the empty seat marches its army toward the player's capital and sails its ship
// once when its path is empty. Who is a bot is the caller's decision: the seat table on the
// match records `kind`, and this module only reads it. It never guesses a bot from an empty
// seat, a username, or a room mode, because a human seat's orders are the human's to send.
//
// The module asks the movement module for every path. It never invents a route: land orders go
// through move.issueOrder, whose destinations are the cells beside the opposing capital (the
// capital itself is held by its garrison, and a walker never enters a held cell). A ship's
// target comes from lanes.seaRoute. Both of those are other agents' files and may still be
// stubs, so every call is wrapped: a refusal becomes a note, never a crash.

import { CELL_H, CELL_W, boardPayload, resolveDataRoot } from "./board.mjs";
import { seaRoute } from "./lanes.mjs";
import { bresenham, issueOrder, isWater, pieceAt, terrainIdAt, wrapDelta, wrapX, HOLD_STALL_ROUNDS } from "./move.mjs";
import {
  botAttackRangeCells,
  botThreatRadii,
  combatRules,
  defaultOpponentLevel,
  dispatchRepeatPool,
  forceAdvantageUnits,
  insideSight,
  isRefused,
  kindCodeOf,
  pathCostFor,
  millionsPerBillion,
  opponentLevelOf,
  priceOf,
  spareActionPassCap,
} from "./rules.mjs";
import { buy, seedOwners } from "./economy.mjs";
// PB-788: the air dispatch reads the air module's own predicates and its two verbs - verb 6 is
// transferPlane (FUN_1ac5_09c4) and verb 7 is sendMission("strike"). No second copy of either.
import {
  inactiveRounds,
  isAircraft,
  isAirStrip,
  nearestInterceptor,
  restrictedReach,
  sendMission,
  transferPlane,
  typeNibbleOf,
} from "./air.mjs";
import { draw, matchSeedOf, seedOf } from "./rng.mjs";
// PB-792 put layerOf on this import, the air track keeps placementMask on it: one module, one line.
import { placementMask, layerOf } from "./placement.mjs";
import { meterOf, oilFlow } from "./resources.mjs";
import { siteTypeOf } from "./sitetype.mjs";
// PB-481: the concealed-era floor is gated on the same predicate the page uses to hide a capital,
// exported here so the bot and the view cannot disagree about what a seat has found.
import { capitalVisible } from "./view.mjs";

const SIDES = new Set(["blue", "red"]);

function opposite(side) {
  return side === "blue" ? "red" : "blue";
}

function hasPath(piece) {
  return Array.isArray(piece.path) && piece.path.length > 0;
}

// Bot-ness is only ever read from an explicit record on the match. Anything else is "unknown",
// and an unknown seat is ordered because the caller already decided to ask for bot orders.
function seatKind(match, side) {
  const seats = match && match.seats;
  const seat = seats && typeof seats === "object" ? seats[side] : null;
  if (seat && typeof seat.kind === "string") return seat.kind;

  if (match && match.botSide) return match.botSide === side ? "bot" : "human";
  if (match && match.bot === side) return "bot";
  if (match && Array.isArray(match.bots)) return match.bots.includes(side) ? "bot" : null;

  return null;
}

let cellsCache;
function cells() {
  if (cellsCache !== undefined) return cellsCache;
  try {
    const payload = boardPayload();
    cellsCache = Array.isArray(payload.cells) ? payload.cells : null;
  } catch {
    cellsCache = null;
  }
  return cellsCache;
}

function terrainAt(x, y) {
  const grid = cells();
  if (!grid) return null;
  return grid[Number(y) * CELL_W + wrapX(x)] ?? null;
}

function occupantAt(match, piece, x, y) {
  const wx = wrapX(x);
  return (match.pieces || []).find(
    (unit) => unit && unit.id !== piece.id && wrapX(unit.x) === wx && Number(unit.y) === Number(y)
  ) || null;
}

// The cells a walker can finish on beside the capital, nearest the army first. The capital
// itself is skipped: its garrison holds it, and a piece stops one short of a shared cell.
function approachCells(match, piece, capital) {
  const dx = Math.sign(wrapDelta(capital.x, piece.x));
  const dy = Math.sign(Number(piece.y) - Number(capital.y));
  const candidates = [];
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const x = wrapX(capital.x + ox);
      const y = Number(capital.y) + oy;
      if (y < 0 || y >= CELL_H) continue;
      // A piece never shares a cell with a friend. An enemy-held cell is reachable only as an
      // attack, so it enters the list only when calculate_combat's force edge clears (T-032 B4).
      const occupant = occupantAt(match, piece, x, y);
      if (occupant) {
        if (occupant.side === piece.side) continue;
        if (!landAttackAllowed(match, piece.side, { x, y })) continue;
      }
      const id = terrainAt(x, y);
      if (id !== null && isRefused(id)) continue;
      const gap = Math.max(Math.abs(wrapDelta(piece.x, x)), Math.abs(Number(piece.y) - y));
      const approach = (ox === -dx && oy === -dy) ? -1 : 0;
      candidates.push({ x, y, gap, approach });
    }
  }
  candidates.sort((a, b) => a.approach - b.approach || a.gap - b.gap);
  return candidates;
}

// When the ring around the capital is full, waiting is not a plan.
//
// Units do not stack, so a capital whose eight neighbours are all occupied leaves the march with
// nothing to stand on. A 400-round bot run logged 26,834 "no approach cell beside the capital"
// skips, which is a bot that has stopped thinking rather than a siege. That number came from a
// harness that is not in local/, so this change carries no re-measured before/after: the run needs
// reproducing before anyone claims the skips are gone. An occupied cell is not off limits
// to an order - the engine treats a move onto an enemy cell as an attack - so the army attacks the
// weakest point of the ring instead of queueing behind it. The rule is the engine's own overrun
// arithmetic: the cell with the fewest enemy pieces beside it is the one a group can break.
export function assaultCells(match, piece, capital) {
  const out = [];
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const x = wrapX(capital.x + ox);
      const y = Number(capital.y) + oy;
      if (y < 0 || y >= CELL_H) continue;
      const holder = (match.pieces || []).find(
        (unit) => unit && unit.x === x && unit.y === y && unit.id !== piece.id && unit.side !== piece.side,
      );
      if (!holder) continue;
      const friends = (match.pieces || []).filter(
        (other) => other && other.side === holder.side && other.id !== holder.id &&
          Math.max(Math.abs(wrapDelta(other.x, x)), Math.abs(Number(other.y) - y)) <= 1,
      ).length;
      const gap = Math.max(Math.abs(wrapDelta(piece.x, x)), Math.abs(Number(piece.y) - y));
      out.push({ x, y, gap, defenders: friends, holder: holder.id,
        attackAllowed: landAttackAllowed(match, piece.side, { x, y }) });
    }
  }
  out.sort((a, b) => a.defenders - b.defenders || a.gap - b.gap);
  return out;
}

function note(side, pieceId, reason) {
  return { type: "bot_skip", side, pieceId, reason: String(reason || "refused") };
}

function routeTarget(route) {
  if (!Array.isArray(route) || route.length === 0) return null;
  for (let i = route.length - 1; i >= 0; i--) {
    const step = route[i];
    if (step && Number.isInteger(step.x) && Number.isInteger(step.y)) return { x: step.x, y: step.y };
  }
  return null;
}

// PB-787b: the ENGAGEMENT CELL. The exe's tail points a hull at the target and the fight is joined
// on proximity (`combat.resolve` picks targets inside the rules' reach), never by entering the
// target's cell. The port's sea branch of `planOrder` refuses any occupied cell unconditionally
// (move.mjs:485-490 - "Another piece holds that cell"), with no attack exemption: the land branch
// at 544-554 has one, water does not. So a hull aimed at the enemy's own cell was a dispatch that
// could never be accepted, and the 0bd6 tail's allowance gated a loop that never spent.
//
// The fix is the last cell on the lane plan a hull may END on: water, and empty. That is the
// adjacent (or nearest open) approach cell, which is where a human closes to before the exchange
// starts. The origin's fallback is unchanged: when no step qualifies the caller still orders at the
// old target and takes the refusal note, so nothing silently stops being attempted.
export function engagementCell(match, piece, route, fallback) {
  if (!piece) return null;
  const steps = Array.isArray(route) ? route : [];
  const own = { x: wrapX(piece.x), y: Number(piece.y) };
  // The hull's own cell is a refusal, not an engagement ("That piece is already on that cell",
  // move.mjs:476-478), so it is never the answer here even though `pieceAt` skips the mover.
  const usable = (cell) => cell && isWater(cell.x, cell.y) &&
    !(wrapX(cell.x) === own.x && Number(cell.y) === own.y) &&
    !pieceAt(match, cell.x, cell.y, piece.id);
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!step || !Number.isInteger(step.x) || !Number.isInteger(step.y)) continue;
    if (usable(step)) return { x: step.x, y: step.y };
  }
  if (usable(fallback)) return { x: fallback.x, y: fallback.y };
  return null;
}

function dataRootFor(match) {
  if (match && typeof match.dataRoot === "string" && match.dataRoot) return match.dataRoot;
  // lanes.mjs takes the data root explicitly; the board module knows where the extract is.
  try {
    return resolveDataRoot() || "";
  } catch {
    return "";
  }
}

// Concentration. A line that marches evenly at a capital grinds and never breaks - measured:
// 1200 rounds, 27 kills, no winner, because overrun needs surplus and an even front has none.
// So the bot picks ONE point of the enemy line - the enemy piece with the fewest enemy friends
// beside it - and the whole army converges there. That is behaviour, not a rule, so it costs
// no fidelity: the same pieces, the same orders, aimed better.
export function focusTarget(match, side, foe, capital) {
  const enemies = (match.pieces || []).filter((unit) => unit && unit.side === foe);
  if (enemies.length === 0) return capital;
  const mine = (match.pieces || []).filter((unit) => unit && unit.side === side);
  const friends = (cell) => enemies.filter((other) => other.id !== cell.id && Math.max(Math.abs(wrapDelta(other.x, cell.x)), Math.abs(Number(other.y) - Number(cell.y))) <= 1).length;

  let best = null;
  let bestCost = Infinity;
  for (const enemy of enemies) {
    // Distance from the army's centre of mass, so the choice is one the army can reach.
    let sum = 0;
    for (const piece of mine) sum += Math.max(Math.abs(wrapDelta(piece.x, enemy.x)), Math.abs(Number(piece.y) - Number(enemy.y)));
    const cost = friends(enemy) * 1000 + (mine.length ? sum / mine.length : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = enemy;
    }
  }
  return best ? { x: best.x, y: best.y } : capital;
}

function cellKey(cell) {
  return wrapX(cell.x) + "," + Number(cell.y);
}

// `0xe94c` as the port spends it: 3410-3416 for an army dispatch, 1649-1651 for the buy.
//   pool > 0  -> decrement, and the destination is NOT recorded, so the next iteration is free to
//                choose the same cell again (this is the repeat);
//   pool == 0 -> record the destination (3410-3412), and 3392-3400 then strike that cell out of the
//                next iteration's candidates (the 0xf at 3398) - this is the record.
// The buy passes no cell: it spends a repeat where there is one and records nothing otherwise.
// Nothing here refuses on the counter; the binary only ever tests it against zero.
export function spendRepeat(state, cell = null) {
  const key = cell ? cellKey(cell) : null;
  if (state.pool > 0) {
    state.pool -= 1;
    return { repeat: true, cell: key, recorded: false };
  }
  if (key) state.recorded.add(key);
  return { repeat: false, cell: key, recorded: Boolean(key) };
}

// Exported so the ring case can be driven directly: the endgame state is hard to reach through
// ordersFor, which picks a focus of its own first.
export function marchOne(match, side, piece, capital, events, options = {}) {
  // 3392-3400: a destination cell recorded this turn is struck out of the candidate table, so the
  // loop cannot pick it again. `skip` is that table's exclusion.
  const skip = options && options.skip instanceof Set ? options.skip : null;
  const all = approachCells(match, piece, capital);
  const cells = skip ? all.filter((cell) => !skip.has(cellKey(cell))) : all;
  if (cells.length === 0 && all.length > 0) {
    events.push(note(side, piece.id, "every approach cell beside the focus is already recorded this turn"));
    return null;
  }
  if (cells.length === 0) {
    // The ring is full: attack its weakest point rather than stand still. Units do not stack, so
    // there is no cell to queue on and no order to give except the one the engine calls an attack.
    // T-032 B4: an attack still needs calculate_combat's force edge, so a ringed capital with no
    // edge is a stall and says so instead of feeding pieces into a losing exchange.
    const ring = assaultCells(match, piece, capital);
    const targets = ring.filter((cell) => cell.attackAllowed);
    for (const cell of targets.slice(0, 3)) {
      let result;
      try {
        result = issueOrder(match, side, piece.id, cell.x, cell.y);
      } catch (err) {
        continue;
      }
      if (result && result.ok) {
        events.push({ type: "bot_order", side, pieceId: piece.id, to: { x: cell.x, y: cell.y },
          path: result.path || [], assault: true, defenders: cell.defenders });
        return { x: cell.x, y: cell.y };
      }
    }
    events.push(note(side, piece.id, targets.length
      ? "ringed, and no attack could be issued"
      : (ring.length ? "ringed, and no attack has the force edge" : "no approach cell beside the capital")));
    return null;
  }
  let last = "no path";
  // At most a handful of tries: the nearest face first, then the rest of the ring.
  for (const cell of cells.slice(0, 4)) {
    let result;
    try {
      result = issueOrder(match, side, piece.id, cell.x, cell.y);
    } catch (err) {
      last = err && err.message ? err.message : err;
      continue;
    }
    if (result && result.ok && Array.isArray(result.path) && result.path.length > 0) {
      // An approach cell that is enemy-held IS an attack: the engine treats the move as one, and
      // the event must say so (T-032 B4). Flagging only the full-ring branch left an attack that
      // reached a ring cell through the march path indistinguishable from a walk.
      const holder = occupantAt(match, piece, cell.x, cell.y);
      const assault = Boolean(holder && holder.side !== piece.side);
      events.push({ type: "bot_order", side, pieceId: piece.id, to: { x: cell.x, y: cell.y },
        path: result.path, ...(assault ? { assault: true, defenders: assaultCells(match, piece, capital)
          .find((row) => row.x === cell.x && row.y === cell.y)?.defenders ?? 0 } : {}) });
      return { x: cell.x, y: cell.y };
    }
    last = (result && result.error) || "no path";
  }
  // A very long straight march can exceed the walker's 100-cost limit (RULES.md section 2), and
  // the original refuses such an order with a warning rather than bending the line. A bot still has
  // to close the distance, so it marches in stages: half the gap, then a quarter, then an eighth.
  // This is a bot decision, not a movement rule: the engine still walks straight.
  for (const fraction of [0.5, 0.25, 0.125]) {
    const mid = {
      x: wrapX(piece.x + Math.round(wrapDelta(piece.x, capital.x) * fraction)),
      y: Math.max(0, Math.min(CELL_H - 1, Number(piece.y) + Math.round((Number(capital.y) - Number(piece.y)) * fraction))),
    };
    if (mid.x === wrapX(piece.x) && mid.y === Number(piece.y)) continue;
    if (skip && skip.has(cellKey(mid))) continue;
    // A staged mid-point is still a cell an order lands on; the force gate applies to it too.
    const occupant = occupantAt(match, piece, mid.x, mid.y);
    if (occupant && (occupant.side === piece.side || !landAttackAllowed(match, side, mid))) continue;
    let result;
    try {
      result = issueOrder(match, side, piece.id, mid.x, mid.y);
    } catch (err) {
      last = err && err.message ? err.message : err;
      continue;
    }
    if (result && result.ok && Array.isArray(result.path) && result.path.length > 0) {
      events.push({ type: "bot_order", side, pieceId: piece.id, to: mid, path: result.path, staged: true });
      return { x: mid.x, y: mid.y };
    }
    last = (result && result.error) || "no path";
  }
  events.push(note(side, piece.id, last));
}

// ---- capital defence (T-015 Part B) ---------------------------------------
//
// Ported from the two routines T-013 cited as missing. Both act on a SITE, not a piece:
// `FUN_107e_0bd6 @ 107e:0bd6` (decompiled.c 1126-1268) walks the 84 sites in ascending order of
// the site's score byte `0xea6e`, up to three actions a pass, and calls
//   FUN_107e_1612 @ 107e:1612 (decompiled.c 1607-1657) — buy a defender AT the site, and
//   FUN_107e_1750 @ 107e:1750 (decompiled.c 1661-1778) — send an existing land unit TO it.
// `0xea6e` is rewritten every AI turn from `FUN_107e_0fa4(site,0,0)` (decompiled.c 112-114,
// 1304-1602), the site's own threat score: every piece inside the site's radius adds strength/25,
// positive when it belongs to the site's owner and negative when it does not (decompiled.c
// 1487-1507, 1442-1465). A site of ours therefore scores negative when enemies near it outweigh its
// friends, and the defence routines only fire on a negative score (decompiled.c 1190).
const DEFEND_RADIUS_SITE = botThreatRadii().otherSite; // local_28 = 0xf, decompiled.c 1355-1356
const DEFEND_RADIUS_OWN_CITY = botThreatRadii().ownSite; // local_28 = 0x14 when our site kind < 3, 1352-1353
const DEFEND_RADIUS_CAPITAL = botThreatRadii().capital; // local_28 = 0x19 for the flagged site at 0xe47e, 1358-1359
const DEFEND_REACH = 0x9c4; // local_18 starts at 2500 = 50 cells squared, decompiled.c 1687-1688
const DEFEND_MIN = 8; // "8 < local_8": closer than 3 cells is already a fight, 1720
const DEFEND_MIN_INFANTRY = 0x18; // and 0x18 for kind 3 (infantry), same line

// Squared distance with X wrapping at the half-width, which is what the original's
// calculate_distance @ 188b:0216 does (COMBAT.md section 1: dx*dx+dy*dy, X wraps at 0xa0).
function squaredDistance(a, b) {
  let dx = Math.abs(Number(a.x) - Number(b.x));
  if (dx > CELL_W / 2) dx = CELL_W - dx;
  const dy = Number(a.y) - Number(b.y);
  return dx * dx + dy * dy;
}

// ---- opponent level and the force threshold (T-032 Part B) ----------------
//
// The level is a property of the seat, not of the caller: `match.opponentLevel` is stamped by the
// lobby (lobby.startBot) and survives a reload with the rest of the match. A missing field reads as
// the lobby's default, so a room opened before T-032 keeps playing the way it did.
export function botLevel(match) {
  const raw = match && (match.opponentLevel ?? (match.bot && match.bot.level));
  const level = opponentLevelOf(raw);
  return level === null ? defaultOpponentLevel() : level;
}

// A level-1 opponent never enters the AI pass at all: the original gates the turn hook on
// `1 < 0x1a0` (T-032 Part A, docs/re/AI.md section 1). Level 1 is the practice opponent, not a
// quiet version of level 2.
export function entersAiPass(level) {
  return Number(level) > 1;
}

function insideRange(a, b, cells) {
  return squaredDistance(a, b) <= cells * cells;
}

// calculate_combat's force sum: friendly strength minus hostile strength inside the attack
// radius, counted in strength units. Strength is 0..maxStrength in the remake, so the original's
// "more than 11 strength units" compares directly.
export function forceAdvantage(match, side, target) {
  if (!match || !Array.isArray(match.pieces) || !target) return 0;
  const range = botAttackRangeCells();
  let mine = 0;
  let theirs = 0;
  for (const piece of match.pieces) {
    if (!piece) continue;
    const strength = Number(piece.strength);
    if (!Number.isFinite(strength) || strength <= 0) continue;
    if (!insideRange(target, piece, range)) continue;
    if (piece.side === side) mine += strength;
    else theirs += strength;
  }
  return mine - theirs;
}

// A land attack is ordered only with a force advantage strictly greater than 11 strength units
// inside 30 cells (calculate_combat, T-032 A4). Moving onto an enemy-held cell IS an attack in
// this engine, so the gate sits on the order, not on a separate attack verb.
export function landAttackAllowed(match, side, target) {
  if (!target) return false;
  if (!Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.y))) return false;
  return forceAdvantage(match, side, target) > forceAdvantageUnits();
}

// select_combat_targets: ships and air target only ships and air, never land (T-032 A4). A ship's
// target set is the enemy's ships; an aircraft may also strike enemy ships. Land pieces are never
// in the set, so a bot cruiser cannot be ordered to sail at a city.
export function selectCombatTargets(match, side) {
  if (!match || !Array.isArray(match.pieces)) return [];
  const enemy = match.pieces.filter((piece) => piece &&
    piece.side !== side && (piece.domain === "sea" || piece.domain === "air"));
  const out = [];
  for (const attacker of match.pieces) {
    if (!attacker || attacker.side !== side) continue;
    if (attacker.domain !== "sea" && attacker.domain !== "air") continue;
    const allowed = enemy
      .filter((target) => (attacker.domain === "sea" ? target.domain === "sea" : true))
      .map((target) => ({ attacker, target, distance: Math.round(Math.sqrt(squaredDistance(attacker, target))) }))
      .sort((a, b) => a.distance - b.distance);
    if (allowed.length) out.push(allowed[0]);
  }
  return out;
}

// PB-645: 0xe47e is the ACTING SEAT's home city, not "the site whose kind is capital". The turn
// hook holds the seat in 0xdb02 and the seat's own home site in 0xe47e (blue reads 0x146a, red
// 0x146c), and FUN_107e_0fa4 prices the 25-cell radius for that ONE site per seat - decompiled.c
// 1358-1359, "local_28 = 0x19 for the flagged site at 0xe47e". The port keyed the 25 on
// kind==="capital", so every capital site got the home radius for both seats, which the original
// never does. Every other capital is scored as a city of its class (the port's own-site 20), and
// that is read, not inferred: 0xe47e is written once per AI turn from the seat table, and the 0x19
// arm is priced for that one site only (AI.md §2, ledger R-07 / PB-731), so this card keeps the
// existing city radius rather than inventing Paris' 0xf/0x14.
//
// The seat is part of the question, not a parameter with a friendly default: a side-less call has
// no home city and therefore cannot take the 25. A signature that answers 25 without a seat is the
// mutant this card reds, not a compatible fallback.
function homeSeat(match, side) {
  const seat = match && side && match.capitals ? match.capitals[side] : null;
  if (!seat) return null;
  const x = Number(seat.x);
  const y = Number(seat.y);
  return Number.isInteger(x) && Number.isInteger(y) ? { x, y } : null;
}

function threatRadius(match, site, side) {
  // PB-546: a levelled site keeps its row and its asset-list kind, so the ruin test comes first.
  // The kind checks below are the pre-card read on purpose: switching them to the subtype would
  // reclassify every kind/type mismatch on the board, which this card did not measure.
  if (site.type === 0) return DEFEND_RADIUS_SITE;
  const home = homeSeat(match, side);
  if (home && Number(site.x) === home.x && Number(site.y) === home.y) return DEFEND_RADIUS_CAPITAL;
  if (site.kind === "capital" || site.kind === "city" || site.kind === "base") return DEFEND_RADIUS_OWN_CITY;
  return DEFEND_RADIUS_SITE;
}

// PB-815: the -1 latch arm at 1385-1394, read line by line. Its FIRST limb is dead code in the
// original, and this port does not invent it.
//
// The decompiled condition (decompiled.c 1384-1387) is
//   (0x1102 & 0xc0) == 0xe942 && 0xe488 != 0
//   && ( ((0x1102) < 3 && 0xe78c == 0) || (0xcb46 < 0x55 && local_6 != 0 && 0xe8de == 0) )
// and its body (1388-1394) sets local_1c = -1 and doubles every negative shortlist entry.
// The assembly, dumped for this card with Ghidra DumpAsm (addresses are 107e:0fa4):
//   1391 MOV AL,[BX+0x1102] / 1395 SUB AH,AH / 1397 MOV word[BP-0x10],AX   ; the WHOLE site byte
//   139a AND AX,0xc0 / 139d CMP AX,[0xe942] / 13a1 JNZ 1bd1                ; not ours -> skip
//   13a3 CMP byte[0xe488],0x0 / 13a8 JZ 1bd1                               ; latch down -> skip
//   13aa CMP word[BP-0x10],0x3 / 13ae JNC 1b97                             ; WHOLE byte < 3 ?
//   13b0 CMP byte[BX+0xe78c],0x0 / 13b5 JZ 1bab                            ; first limb body
//   13b7 CMP byte[BX+0xcb46],0x54 / 13bc JA 1bd1                           ; second limb
//   13be CMP word[BP-0x4],0x0 / 13c2 JZ 1bd1                               ; local_6 != 0
//   13c4 CMP byte[BX+0xe8de],0x0 / 13c9 JNZ 1bd1                           ; no own strength
//   13cb MOV word[BP-0x1a],0xffff                                          ; local_1c = -1
//   13db CMP byte[BX+0xc42a],0x0 / 13e2 SHL byte[BX+0xc42a],0x1             ; negative entries double
// 13aa compares the ZERO-EXTENDED WHOLE BYTE with 3, not `& 7`, and 13a1 has already required
// (byte & 0xc0) == 0xe942. 0xe942 = 0xc350 ^ 0xc0 and 0xc350 = side*0x40 + 0x40 (decompiled.c
// 10428, 10873), so 0xe942 is 0x40 or 0x80 and the byte is >= 0x40 at that point; even a NEUTRAL
// site carries 0x18 from the loader (`or byte [bx+0x1102],0x18`, 20b1:0c13). `byte < 3` is never
// true in any reachable state, so the first limb cannot set the -1 and cannot fire at all. That also
// settles the card's premise: the original does not reach 1185 (the site loop's buy, gated on a
// negative stored score at 1178/1183) on a calm board either - a calm own site scores 0, not -1.
//
// The SECOND limb is the only reachable path to the -1 body, and it is not ported here: its read of
// local_6 != 0 && 0xe8de == 0 stays UNVERIFIED, because local_28's radius has already been spent by
// the time it runs: 0xcb46 < 0x55 is the site's REGION byte (0..0x53, so the test is nearly always
// true), local_6 counts the enemy records inside TWICE that radius (1481-1482), and 0xe8de is the
// own strength within ten cells (1488-1495). Read plainly: an own site with enemy records near it
// and no friendly strength within ten cells. What the -1 buys over the negative sum the body already
// has is the open question - the body also doubles the negative shortlist, and that shortlist is the
// sum path AI.md S2.1 describes, not a second score (ledger R-07).
//
// The 1186/1191 write is a decompiler artifact, not a rule: both arms write
// `*(undefined1 *)(local_e + 0xeb78) = 2` with local_e left at 0x54 (84) by the
// `for (local_e = 0; local_e < 0x54; ...)` scan at 1176, i.e. one record past the site table where
// the acting site is local_6. Whether the asm really writes index 0x54 (a padded array) or the
// decompiler shadowed the wrong variable is the site defence's own open byte at 1186/1191, UNVERIFIED
// against the original and owing one DOSBox read of 0bd6's site loop (ledger R-06). Not a port rule.
//
// PB-808: `FUN_107e_0fa4(site, 0, 0)` in full — the shortlist the site loop sorts on, not the
// signed strength/25 sum this file carried while the score was read at the sign only.
//
// THE SHORTLIST. The routine does not sum strengths directly. It builds up to 0x32 entries
// (107e:1364 `CMP word[BP-0x2],0x32`), each one piece, and each entry carries a WEIGHT that is
// scaled by how much of the site's attention radius the piece has left after its approach:
//
//   route    = (cheap >> 1) + rough          ; 107e:12a2-12b0 (`0xe7fa >> 1 + 0xe7fb`)
//   value    = strength - penalty            ; 107e:12ed (`MOV AX,[0xe2ae] / SUB [-0x12],AX`)
//   weight   = (radius - route) * value / 100, floored at 1   ; 107e:1321-1342
//   score    = weight * (+1 own | -1 hostile)                 ; 107e:1351-1360
//
// `cheap`/`rough` are the cell counts FUN_16ee_0728 (mode 5) leaves in 0xe7fa/0xe7fb: class <= 2
// is cheap (water classes), class > 2 rough (MOVEMENT.md Q33, :5474 `(2 < class) + 0xe7fa`). The
// walk is the piece-to-site straight line in Bresenham cells, the same line move.walkLine draws.
// `penalty` is 0xe2ae: the sum of the walker's DS:0x011C byte along that line, capped at 100
// (16ee:5514-5520 `if (100 < [0xe2ae]) [0xe2ae] = 100`), doubled for infantry-class pieces
// (107e:12bd `CMP byte[BX+0x1a01],1 / SHL word[0xe2ae],1`), and for a hostile piece raised by the
// decaying ladder in local_16 (107e:12c4-12d1: add, then halve).
//
// The thresholds are the reason a calm board stays quiet: a FRIEND enters only above 20
// (`iVar12*10+10 < value`, 107e:12f3-1306) and a HOSTILE only above 0, an entry whose route came
// out under 3 cells charges 0 (107e:1316-131c), and 0xe2ae is charged per piece, so a unit that
// has to cross desert or jungle to arrive can fail the threshold outright.
//
// THE PAIRING PASS. After the shortlist the routine does not add it up: it repeatedly takes the
// MOST NEGATIVE entry (FUN_107e_15ba mode 0xffff, 107e:151b-152c) and looks for the largest entry
// above its magnitude (mode 1, 107e:1426-1434):
//   * a taker exists -> both are zeroed, and if the threat was the widest seen the running floor
//     local_e resets (107e:1446-1459). One meeting cancels one pair.
//   * nobody is above it -> it looks for a FRIENDLY entry that can reach the hostile's cell inside
//     one and a half times the hostile's own route (107e:1462-14e3: entry route + movementBand of
//     the piece-to-piece squared distance <= route*3/2). That is the interception arm; a friend
//     that arrives in time cancels the pair instead of the threat being counted.
//   * nothing intercepts -> the threat is added to the running sum and local_e holds its magnitude
//     (107e:150d-1518).
// Then every FRIENDLY entry smaller than local_e is dropped (107e:153e-1555) and the survivors are
// summed. So the score is "hostile weight that nothing answered", not a total: two equal forces
// facing each other score 0, and an enemy tank beside an undefended city scores by itself.
//
// The final flip is the exe's own-site orientation (107e:156b-157d negates when the site's band is
// the acting seat's). The port keeps the SHORTLIST's orientation here — friends positive, hostiles
// negative — because that is the sign every caller in this file already gates on (`< 0` = a site of
// ours losing locally, AI.md §2). `siteScoreExe` is the literal return value for a reader who wants
// the exe's own sign.
//
// NOT PORTED, and named rather than waved: the -1 latch (107e:1384-1394) stays unported per PB-815
// (its first limb is dead on the bytes) and PB-819 (the ds:c350 read); the `local_6` count of enemy
// records inside twice the radius (107e:1481-1482) exists only to feed that latch.
const KIND_CLASS = [0, 1, 2, 1, 2, 1, 2, 3, 4, 5, 0, 0, 0, 0]; // 0x1a01 (COMBAT.md §6, file 0x342b1)
const SHORTLIST_SLOTS = 0x32;   // 107e:1364
const SCORE_CLAMP = 0x7f;       // 107e:1580-1591
const APPROACH_COST_CAP = 100;  // 16ee:5514 `if (100 < [0xe2ae]) [0xe2ae] = 100`

// 107e:12b3 `MOV BX,[BP-0x10]; CMP byte[BX+0x1a01],1` — the kind -> class table, indexed by the
// piece's kind nibble. Class 1 is the infantry class (kinds 1, 3 and 5), and it is the class that
// pays double for rough ground and counts its rough cells twice.
function infantryClass(piece) {
  const kind = Number(kindCodeOf(piece)) & 0xf;
  return KIND_CLASS[kind] === 1;
}

// FUN_16ee_0728 in mode 5 (107e:1286 pushes 5), reduced to what the score reads: the cell counts
// and the cost sum along the straight line from the piece's cell to the site's cell. Mode 5 is the
// no-ceiling mode (16ee:5490 `param_5 >= 3` takes the accumulate branch, and only class 0xe is
// refused, which this port does not ask about), so the line is the plain walker line and not
// move.walkLine's class-0 naval plot. The counts exclude the destination cell exactly as the loop
// does (16ee:5474 counts the start cell, 5484 runs n-1 times).
function approachLine(from, to) {
  const cells = bresenham(from, to);
  let cheap = 0;
  let rough = 0;
  let cost = 0;
  for (let i = 0; i < cells.length - 1; i += 1) {
    const cell = cells[i];
    const id = terrainIdAt(cell.x, cell.y);
    // A board with no terrain grid (a hand-built fixture) reads as open land, which the walker
    // itself substitutes (`terrain === null -> 8`, move.walkLine): one fallback, not a second rule.
    const terrain = id === null || id === undefined ? 8 : Number(id);
    if (terrain <= 2) cheap += 1;
    else rough += 1;
    cost += pathCostFor(terrain);
    if (cost >= APPROACH_COST_CAP) cost = APPROACH_COST_CAP;
  }
  return { cheap, rough, cost, cells };
}

// The shortlist, before the pairing pass. Each row: the piece, its signed weight, and the route cost
// the pairing's interception arm reads (0xeed0).
export function siteShortlist(match, site, side) {
  const radius = threatRadius(match, site, side);       // local_28, 107e:0ffa-1025
  const limit = radius * radius + 1;                    // uVar5, 107e:1036-103c
  const rows = [];
  // 107e:103f-1060: local_16 starts at 2 while the site's kind nibble is under 5, and the 0x32 arm
  // cannot be taken (1052 tests the band AFTER 1030 ORs the acting seat's in, so the byte is never
  // 0 there). Same dead-arm reading as PB-815's first limb, same reason it is not carried.
  let ladder = siteTypeOf(site) < 5 ? 2 : 0;
  for (const piece of match.pieces || []) {
    if (!piece) continue;
    // PB-792: FUN_107e_0fa4 walks the 100-record ARMY record set (0x906); a plane lives in the
    // separate 30-slot air table (0x1364, PB-788's 107e:1bec read), so it does not make a site
    // threatened and is not a defender. Without this every site within a plane's radius scored
    // negative and the bot spent its pass defending, starving PB-671's facility entry.
    if (layerOf(piece) === "air") continue;
    const strength = Number(piece.strength);
    if (!Number.isFinite(strength) || strength <= 0) continue;             // 107e:113b-1144
    if (squaredDistance(site, piece) >= limit) continue;                    // 107e:11bb-11c1
    // 1361-1363 ORs 0xc350 into a NEUTRAL site's byte before anything reads it, so a neutral site's
    // band is the acting seat's: its own units are friends there, not hostiles.
    const friend = piece.side === siteSideBand(site, side);                 // 107e:11c6-11db
    const sign = friend ? 1 : -1;
    const line = approachLine(piece, site);
    let route = (line.cheap >> 1) + line.rough;                             // 107e:12a2-12b0
    let penalty = line.cost;                                                // 107e:12bd 0xe2ae
    if (infantryClass(piece)) {
      penalty = Math.min(APPROACH_COST_CAP * 2, penalty * 2);               // 107e:12bd-12c1
      route += line.rough;
    }
    if (sign < 0) {                                                         // 107e:12c4-12d1
      penalty += ladder;
      ladder = ladder >> 1;
    }
    let value = strength - penalty;                                         // 107e:12ed-12f0
    if (value <= sign * 10 + 10) continue;                                  // 107e:12f3-1306
    if (value < 10) value = 10;                                             // 107e:130b-1311
    if (route < 3) route = 0;                                               // 107e:1316-131c
    let weight = Math.trunc(((radius - route) * value) / 100);              // 107e:1321-1338
    if (weight < 1) weight = 1;                                             // 107e:133d-1342
    rows.push({ piece, route, score: weight * sign });
    if (rows.length >= SHORTLIST_SLOTS) break;                              // 107e:1364-136d
  }
  return rows;
}

// The pairing pass: the shortlist is not summed, it is matched off. Shared by both readers so the
// exe's value and the port's orientation cannot drift apart.
function pairSum(rows) {
  let sum = 0;
  let floor = 0;                                                            // local_e, 107e:1459
  for (;;) {
    let worst = -1;
    let worstScore = 0;
    for (let i = 0; i < rows.length; i += 1) {
      if (rows[i].score < worstScore) { worst = i; worstScore = rows[i].score; }
    }
    if (worst < 0) break;                                                   // 107e:152c-1532
    let taker = -1;
    for (let i = 0; i < rows.length; i += 1) {
      if (rows[i].score > -worstScore) taker = i;                           // 107e:1426-1437
    }
    if (taker >= 0) {                                                       // 107e:143f-1459
      rows[taker].score = 0;
      rows[worst].score = 0;
      if (floor < -worstScore) floor = 0;
      continue;
    }
    const threat = -worstScore;
    let intercepted = false;
    for (let i = 0; i < rows.length; i += 1) {                              // 107e:1462-14e3
      if (rows[i].score <= 0) continue;
      const reach = rows[i].route + movementBand(squaredDistance(rows[i].piece, rows[worst].piece));
      if (reach <= rows[worst].route + Math.trunc(rows[worst].route / 2)) {
        rows[i].score = 0;
        rows[worst].score = 0;
        intercepted = true;
        break;
      }
    }
    if (intercepted) continue;
    sum += rows[worst].score;                                               // 107e:14fd-1508
    rows[worst].score = 0;
    if (floor < threat) floor = threat;                                     // 107e:150d-1518
  }
  for (const row of rows) {                                                 // 107e:153e-155d
    if (row.score > 0 && row.score < floor) row.score = 0;
    sum += row.score;
  }
  return sum;
}

// The literal return value of FUN_107e_0fa4(site, 0, 0), own-site flip included (107e:156b-157d).
export function siteScoreExe(match, site, side) {
  const rows = siteShortlist(match, site, side);
  let sum = pairSum(rows);
  if (siteSideBand(site, side) === side) sum = -sum;
  if (sum > SCORE_CLAMP) sum = SCORE_CLAMP;                                 // 107e:1580-1591
  if (sum < -SCORE_CLAMP) sum = -SCORE_CLAMP;
  if (sum === 0) sum = 1;                                                   // 107e:1596-159c
  return sum;
}

// The band byte's owner for a site: the seat that holds it, else the acting side (107e:1030 ORs the
// acting seat's band into a neutral site's byte before anything reads it).
function siteSideBand(site, side) {
  if (site && site.owner) return site.owner;
  return side;
}

// The score in the port's orientation: friends positive, hostiles negative, so a site of ours reads
// negative exactly when hostile weight survived the pairing. That is `siteScoreExe` without the
// own-site flip, and it is the number every caller in this file already branches on.
export function siteThreat(match, site, side) {
  const rows = siteShortlist(match, site, side);
  if (rows.length === 0) return 0;                                          // 107e:13f1-13fe
  const sum = pairSum(rows);
  if (sum > SCORE_CLAMP) return SCORE_CLAMP;
  if (sum < -SCORE_CLAMP) return -SCORE_CLAMP;
  return sum;
}

// A dug-in land piece standing on one of its own side's capitals is that capital's garrison. The
// march below is the remake's own behaviour, not a ported routine, so this is a behaviour rule and
// not a fidelity claim: measured on 37b7537 and on this branch before this line existed, red's
// Paris garrison marched east from round 1 and the capital sat empty from r1 on, which makes
// "garrisoned capitals hold" unobservable in a live match. The original's dug-in infantry stays on
// the city and fights there (duel-original.txt). Keep it home.
//
// The cell set is built once per call because the march asks this per piece per pass and the 1000-room
// bench pays for anything that walks `match.sites` each time (sites ~600, capitals ~30).
export function capitalCells(match, side) {
  const cells = new Set();
  const list = match && match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list : [];
  if (!list.length || !Array.isArray(match.sites)) return cells;
  const byId = new Map();
  for (const place of match.sites) {
    if (place) byId.set(Number(place.id), place);
  }
  for (const capital of list) {
    const site = byId.get(Number(capital && capital.siteId));
    if (!site || site.owner !== side) continue;
    cells.add(Number(site.x) + "," + Number(site.y));
  }
  return cells;
}

export function holdsOwnCapital(match, side, piece, cells = null) {
  // PB-792: a plane is domain "land" (that is the shape a purchase gives it) but it is not army:
  // it sits on the AIR layer, and a plane overhead does not garrison the capital.
  if (!piece || piece.domain !== "land" || layerOf(piece) === "air" || piece.entrenched !== true) return false;
  const held = cells || capitalCells(match, side);
  return held.has(Number(piece.x) + "," + Number(piece.y));
}

// The sites of ours the AI would act on this pass, most threatened first. Only a negative score
// counts: the original gates both defence routines on `0xea6e < 0` (decompiled.c 1190).
export function threatenedSites(match, side) {
  const out = [];
  for (const site of match.sites || []) {
    if (!site || site.owner !== side) continue;
    // PB-320: a dock is not a site in the original's table, so its AI never defended one. Its
    // owner follows the city, and defending the city is what defends the port. Without this the
    // bot spends its one defend action a round on the 150 painted berths - measured on the 3v3
    // and 3v2 rungs, every match became a draw once docks had owners.
    if (String(site.kind) === "dock" || String(site.kind) === "docks") continue;
    const threat = siteThreat(match, site, side);
    if (threat < 0) out.push({ site, threat });
  }
  out.sort((a, b) => a.threat - b.threat);
  return out;
}

// Send units to the most threatened sites, most threatened first: nearest idle land unit between 3
// and 50 cells away (decompiled.c 1727-1728 picks the smallest adjusted distance and rejects
// anything beyond 2500 or closer than 9 squared). ONE site costs ONE of the pass's three actions
// and sends exactly ONE unit: `FUN_107e_1750` orders a single unit onto the site's own cell
// (1770-1773) and returns 1, and 0bd6 adds 1 to its counter for the call (1192). The e94c repeat
// allowance is NOT spent here — it belongs to the army pass (ai_turn_process, 3230-3422) and to the
// buy (1649-1651). A site cell its own garrison already stands on refuses the order, so the
// fallback is the nearest free neighbour — a bot decision, not a combat rule.
export function defendSites(match, side, events, threatened = null, limit = 1, claimedIn = null, visitedIn = null, onVisit = null) {
  // PB-805: the caller may pass the pass's own claimed AND visited sets in, so 0bd6's loop can call
  // this once per site visit: a site 0xeb78-bit-1 marked is never revisited (1184), and a piece the
  // first call sent or the garrison hold pinned takes no second action.
  const claimed = claimedIn instanceof Set ? claimedIn : new Set();
  const visited = visitedIn instanceof Set ? visitedIn : null;
  const rows = threatened || threatenedSites(match, side);
  const budget = Math.max(0, Math.floor(Number(limit) || 0));
  const perSite = 1;
  if (rows.length === 0 || budget === 0) return { claimed, actions: 0, site: null };
  // Built once per pass: the candidate filter asks per piece.
  const held = capitalCells(match, side);
  let actions = 0;
  let visitedSite = null;

  // 0bd6 walks the sites in score order and acts on each threatened one until its three successful
  // actions run out (decompiled.c 1174-1203). One dispatch to a site is one action and one unit
  // (1192, 1770-1773); the level does not enter this loop.
  for (const row of rows) {
    const site = row.site;
    // 1184: `*(byte *)(local_6 + 0xeb78) |= 1` - the visit mark is set BEFORE the site acts, so a
    // site is visited once per pass whether or not it had a unit to send.
    const key = Number.isInteger(Number(site.id)) ? "id:" + Number(site.id) : Number(site.x) + "," + Number(site.y);
    if (visited) {
      if (visited.has(key)) continue;
      visited.add(key);
    }
    visitedSite = site;
    // 1185-1189: the caller's buy hook runs HERE - after the 1184 mark and before 1190's dispatch -
    // because that is where the exe's purchase sits. The hook returns nothing; whatever it spends it
    // accounts for itself, and this function's own `actions` stays the dispatch count.
    if (typeof onVisit === "function") {
      try { onVisit(site); } catch { /* a hook that throws must not swallow the visit */ }
    }
    // 1750's own candidate set is the nearest IDLE land unit (decompiled.c 1727-1728). PB-701 adds
    // the army dispatch's admission pair as a FALLBACK, not as a widening of that set: when no idle
    // unit is in range, a mover is admitted under 1474 (no march order, or it stands at this site)
    // and 1701 (above 49 once under way). Idle-first is why this cannot starve the tail: with an
    // idle unit in range the set is exactly PB-695's, and admitting movers unconditionally was
    // measured to spend the third verb every round and kill PB-679's facility entry (400 rounds, 0
    // rows) — PB-671's funded stream moved with it.
    const inRange = (match.pieces || [])
      .filter((piece) => piece && piece.side === side && piece.domain === "land" &&
        layerOf(piece) !== "air" && Number(piece.strength) > 0 && !claimed.has(piece.id))
      // A dug-in garrison standing on its own capital is not a spare defender: sending it at a
      // threatened neighbour empties the capital, and a lone tank then walks in. Measured live on
      // ad71410: Paris' garrison left at r6 and the tank took Paris at r20
      // (local/t015-shots/t015-garrison-handcheck.json); pinned in nodes/t015_capital.mjs 3b.
      .filter((piece) => !holdsOwnCapital(match, side, piece, held))
      .map((piece) => ({ piece, d2: squaredDistance(piece, site) }))
      // `8 < local_8`, and `0x18 < local_8` for kind 3 (infantry) — decompiled.c 1720.
      .filter((candidate) => candidate.d2 > (candidate.piece.kind === "infantry" ? DEFEND_MIN_INFANTRY : DEFEND_MIN) &&
        candidate.d2 <= DEFEND_REACH);
    const idle = inRange.filter((candidate) => !hasPath(candidate.piece));
    const candidates = (idle.length > 0 ? idle
      : inRange.filter((candidate) => defendAdmission(match, candidate.piece, site).ok))
      .sort((a, b) => a.d2 - b.d2);
    if (candidates.length === 0) {
      // 1184 was still set: the site WAS visited, so the loop's next iteration must move on. A
      // one-shot caller keeps walking the rows.
      if (visited) break;
      continue;
    }

    const targets = [{ x: site.x, y: site.y }];
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (ox === 0 && oy === 0) continue;
        const y = Number(site.y) + oy;
        if (y < 0 || y >= CELL_H) continue;
        targets.push({ x: wrapX(Number(site.x) + ox), y });
      }
    }

    let sent = 0;
    for (const { piece, d2 } of candidates) {
      if (sent >= perSite) break;
      for (const target of targets) {
        let result;
        try {
          result = issueOrder(match, side, piece.id, target.x, target.y);
        } catch (err) {
          continue;
        }
        if (result && result.ok && Array.isArray(result.path) && result.path.length > 0) {
          // PB-695 (1773): the dispatch stamps the order word `param_1 | 0x100` - "answers this
          // site" - so the next turn's executor re-targets and maintains it (3780-3797) instead of
          // treating the unit as a free marcher.
          // 2623 stamps 0x400 when the move this dispatch started gets under way, so the word is
          // `site | 0x100 | 0x400`: the 0x400 arm's arrival collapse (3742) is what ends it, and the
          // 0x2ff duplicate scan still ignores it (bit 8 and bit 10 are outside the mask).
          if (Number.isInteger(Number(site.id))) {
            stampOrder(piece, ORDER_REINFORCE | ORDER_MOVING, site.id);
          }
          events.push({
            type: "bot_defend", side, pieceId: piece.id, site: site.id ?? site.name ?? null,
            threat: row.threat, distance: Math.round(Math.sqrt(d2)),
            to: target, path: result.path,
          });
          claimed.add(piece.id);
          sent += 1;
          break;
        }
      }
      // The original rescores the sites it touched after acting (decompiled.c 1235-1237) and only
      // acts on a site whose score is still negative (1190). Break as soon as the site is no longer
      // under threat, so one answered site cannot take a second action.
      if (sent > 0 && siteThreat(match, site, side) >= 0) break;
    }
    if (sent > 0) actions += 1;
    // 1184 in the exe's loop: when the caller passes its own visit set, this IS one call per site
    // visit - the mark is set, the site is answered or it is not, and the loop's next iteration
    // picks the next unvisited site. Without the set the caller is a one-shot pass (pb701's direct
    // arms) and keeps batching, which is why the break is keyed on the set and not on an option.
    if (visited) break;
    if (actions >= budget) break;
  }
  return { claimed, actions, site: visitedSite };
}

// A bot that only ever moves its opening two pieces is a bot a reviewer cannot see acting, and
// it can never press an advantage. It buys when it can afford to, and every purchase is reported
// as a bot_buy event so the server log and the owner's debug view both show it.
//
// NO PRODUCTION CAP. The original has none - 0bd6 and the buy routine FUN_107e_1612 read no piece
// count, only money, a free slot and the site - and T-032 AC5 allows only the e94c lever (the
// level-5 garrison gate was refused by 0x10ae and removed). The earlier `unitCap 6` was a browser
// pacing choice and is withdrawn, not raised.

// A free unit slot: `FUN_1ac5_0008 @ 1ac5:0008` (decompiled.c 8105-8136). For a combat kind it
// scans the 100 unit records at 0x906 for the first zero byte (8115) and returns 0xff when every
// record is taken (8118, 8132-8133). `FUN_107e_1612` refuses the buy on that 0xff (1629) before it
// even chooses the site. The remake keeps one record per piece, so the gate is the table's bound -
// not a production cap: nothing tells the bot to stay under a count, the board simply fills.
export const UNIT_RECORDS = 100;

export function hasFreeUnitSlot(match) {
  const pieces = match && Array.isArray(match.pieces) ? match.pieces : [];
  return pieces.length < UNIT_RECORDS;
}

// T-032 A7 / PM ruling (room 9370): the level-5 "garrison-buy exclusion" is REFUSED, not ported.
// 0x10ae is a once-per-round countdown over 64 slots (4856-4862), written to 15 by the capture
// handler (9178), read by the buy at 1632 as "still counting down, draw from another site" and by
// readiness elsewhere - the readiness timer the port already models, not a latch on a piece. So
// there is no gate here and none in config; the only difficulty lever left is 0xe94c.

// Exported for the node arms only (PB-262): the level wiring lives here, and before this the only
// instrument that read it was the census. `ordersFor` still calls it; nothing else should.
export function botBuy(match, side, events, urgentSite = null, level = null) {
  const seat = match.sides && match.sides[side];
  if (!seat) return false;
  const price = priceOf("infantry");
  if (!Number.isFinite(price) || !Number.isFinite(seat.cash) || seat.cash < price) return false;

  // 1629, in the original's order: paused/film (1620), money on the 40-divisor scale (1621-1627),
  // the price byte (1628), then the free slot. A full board refuses the buy outright.
  if (!hasFreeUnitSlot(match)) {
    events.push({
      type: "bot_skip", side,
      reason: "no free unit slot: FUN_1ac5_0008(0) == 0xff (decompiled.c 1629; table 8115-8133)",
    });
    return false;
  }

  let board;
  try {
    board = boardPayload();
  } catch {
    return false;
  }
  // Ownership is what placement reads, and the economy seeds it lazily.
  try {
    seedOwners(match);
  } catch {
    return false;
  }
  let mask;
  try {
    mask = placementMask(match, side, "infantry", board);
  } catch {
    return false;
  }
  if (mask.error || !mask.mask) return false;

  // Prefer a cell near a site this side holds, so the new unit joins the war rather than
  // appearing in a corner. Mask byte 1 is a ready city or base; 2 is a friendly site that is
  // still unready, and a bot obeys the same readiness rule as the player (T-011 AC6).
  // When a site of ours is under threat, the original buys AT that site instead
  // (FUN_107e_1612, decompiled.c 1644-1657), so the threatened site is the anchor.
  //
  // PB-262: the anchor is where the level shows. decompiled.c 1632 re-draws from another of our
  // sites while `*(int *)0x1a0 < 5` and the picked site's 0x10ae timer is nonzero; at level 5 that
  // guard is false and the AI buys at the picked site with its timer still running. So level 5 may
  // take an UNREADY own cell, but only at the anchor site - the exception is about the site the
  // AI chose, never a licence to buy at any unready city.
  const drawLevel = Number.isInteger(Number(level)) ? Number(level) : null;
  const anchored = drawLevel !== null && drawLevel >= 5 && urgentSite
    && Number.isFinite(Number(urgentSite.x)) && Number.isFinite(Number(urgentSite.y));
  const sites = urgentSite ? [urgentSite]
    // PB-320: only the places that can produce anchor a buy. A dock is a berth, not a city; once
    // docks carry their port's owner, leaving them here pulled every purchase to the nearest
    // coast and flipped the 3v3 rung (blue 6/0 -> red 6/0 at 1942, 8 rounds).
    : (match.sites || []).filter((site) => site && site.owner === side
      && String(site.kind) !== "dock" && String(site.kind) !== "docks");
  let target = null;
  let best = Infinity;
  // Did the buy land ON the anchor cell? That, and only that, is the intent the buy() escape
  // keys on: a level-5 bot taking the site it picked while that site's timer is still running.
  let atAnchor = false;
  for (let id = 0; id < mask.mask.length; id++) {
    const x = id % CELL_W;
    const y = (id - x) / CELL_W;
    const state = mask.mask[id];
    const onAnchor = anchored && x === Number(urgentSite.x) && y === Number(urgentSite.y);
    if (state !== 1 && !(onAnchor && state >= 2)) continue;
    let gap = 0;
    for (const site of sites) {
      const dx = Math.abs(Number(site.x) - x);
      gap = Math.max(Math.min(dx, CELL_W - dx), Math.abs(Number(site.y) - y));
      if (gap < best) {
        best = gap;
        target = { x, y };
        atAnchor = onAnchor;
      }
    }
    if (!sites.length && !target) target = { x, y };
  }
  if (!target) return false;

  let bought;
  try {
    bought = buy(match, side, "infantry", target.x, target.y, board, drawLevel, { allowUnreadySite: atAnchor });
  } catch {
    return false;
  }
  if (bought && bought.ok) {
    events.push({
      type: "bot_buy", side, kind: "infantry",
      at: { x: bought.piece.x, y: bought.piece.y },
      pieceId: bought.piece.id,
      // The replay record for tools/pb262-buy-draw-census.mjs: it files the same buy through the
      // same options, so the census cannot drift from what the bot decided.
      allowUnreadySite: atAnchor,
    });
    return true;
  }
  return false;
}

// ---- PB-791: the army pass's own purchase, and the one arm of it this port ships ---------------
//
// The card asked whether the original's AI buys aircraft, and how. The answer is not in the
// defender buy: `FUN_107e_1612 @ 107e:1612` (decompiled.c 1607-1657) never picks a kind - it calls
// `FUN_1ac5_0008(0)` at 1629, `FUN_107e_307a(param_1, 0)` at 1635 and `FUN_107e_40a8(..., 0)` at
// 1644, all with the literal 0, so that routine can only ever buy purchase slot 0.
//
// The routine that picks what the AI buys is `ai_turn_process @ 107e:3bd0` (3230-3424), which 0bd6
// hands `3 - local_c` to at 1216-1218 and whose RETURN is the number of units it bought (`local_4`,
// incremented at 3414, returned at 3418; the caller adds it back into the shared three-action
// budget at 1218). It is a purchase loop: each iteration resolves ONE of the seat's own mustering
// sites out of the mission queue at 0x6df4/0x6df6 (the queue is filled from own units' 0xcb46 at
// 3336-3352 and picked by select_next_mission), finds a free cell in that site's ring
// (`calculate_movement_cost(&x, &y, kind, 2, foe)`, 3402; `FUN_188b_0b62` accepts a site cell at
// 6999-7005 for kind 5, or land), and queues the same create verb the player's confirm posts
// (`render_sprite(5, kind, ...)`, 3408 -> `FUN_1ac5_008e`, 8105+/8160-8222).
//
// The kinds it can buy, by era (`0x19e` 0..4 = 1918/1942/1986/2023/9999; STRUCTS.md line 28):
//   2..4        the "force" arm, 3264-3285: one random ladder over the hull slots (rand < 0x20 -> 2,
//               < 0x80 -> 3, else 4), era 0 clamped down to 3 (3281-3283), gated by the seat's own
//               land share against `0xe934` or by own hulls against the enemy's (3275).
//   6, 7        era 2/3 only, 3286-3328: the ten-slot 0xf54 satellite/killer table; the buy RETURNS
//               1 at 3322, so it ends the pass's buying rather than falling through.
//   1           3374-3378: a tank, only when the force arm picked nothing, round > 0x1e or a film
//               (0x1478), cash above 0x13, and a random odds test against the enemy's exposure.
//   5           THE AIRCRAFT ARM, 3379-3384: taken when `0x19e != 0` (never 1918), the force arm
//               picked nothing, the contact latch `0xe488` is set, and the seat's own air force is
//               under a fifth of its own surface force - `(0xc3b6 + 0xc3b7) / 5 <= 0xc3b8` is the
//               OTHER branch (the land/tank one), so the aircraft arm is that test FALSIFIED.
//               Then `uVar2 < 0x14 -> return`, i.e. the price byte 0x2e16[5] = 20 must be affordable.
//
// The counters 3370 reads are rebuilt every pass by `FUN_107e_04ae` (796-876): the 100-record army
// table splits into land (`0xc3b6`, kind nibble <= 6) and hulls (`0xc3b7`, nibble > 6) per seat, and
// the 30-slot air table into own (`0xc3b8`) and enemy (`0xc3bb`) planes. `0xe488` is a latch: set at
// setup to `0x19e != 4` (516), to 1 by an enemy piece whose 0xc46 spot bits are up (821), and to 1
// when the seat holds more than 0x14 own records (1008); nothing in a game clears it.
//
// three named port decisions, and why each one is a number the port does not invent:
//   * ONE purchase per pass. The exe loops `param_1` times, but the loop's other kinds and its
//     0xe934 gate are not ported, so a loop here would multiply an arm the port cannot yet reproduce
//     at the exe's rate.
//   * The force arm's gate is NOT evaluated: it needs `0xe934`, a home-garrison percentage computed
//     by `FUN_107e_065c` (1010-1026) from a test (`FUN_16ee_0728`, 0xe2ae) the port does not carry.
//     So the port can reach the aircraft arm on a pass where the exe's force arm would have bought a
//     hull first; the measured consequence is printed under PB791-FORCEARM and the rate is an upper
//     bound until the DOSBox leg in Q88 counts real aircraft buys.
//   * The mustering site is anchored on the army's focus - the own city/base cell nearest it - not on
//     the mission queue's weighted pick, which the port does not model.
const AIR_BUY_RATIO = 5;        // 3370: `(uint)*(byte *)0xc3b6 + (uint)*(byte *)0xc3b7) / 5`
const AIR_CONTACT_MASS = 0x14;  // 1008: `if (0x14 < local_4) *(undefined1 *)0xe488 = 1;`

// PB-788 test fixture, the room-wide half of it. lobby.fixtureNoAir deals an era without its
// aircraft; PB-791 then gave the bot a SECOND way to put a plane in that room (the army-pass buy), so
// a leg that grades a ground exchange had its pinned pair moved by a purchase instead of by the deal.
// The mark lives here, in a WeakSet, on purpose: packMatch spreads every non-site field of a match,
// so a `match.noAir` field would ride the saved row, and this fixture is test-only and never saved.
// Nothing but the gated door (OPENCHQ_DEBUG=1 AND a marked test account) calls markNoAirMatch.
const NO_AIR_MATCHES = new WeakSet();

export function markNoAirMatch(match) {
  if (match && typeof match === "object") NO_AIR_MATCHES.add(match);
  return match;
}

export function isNoAirMatch(match) {
  return Boolean(match && typeof match === "object" && NO_AIR_MATCHES.has(match));
}

// Does this seat hold the 0xe488 latch? Eras 0-3 hold it from setup (516 `0x19e != 4`); era 4
// starts clear and earns it by seeing an enemy piece (821, the 0xc46 spot bits) or by holding more
// than 0x14 own records (1008).
function seatHoldsContact(match, side, mine) {
  const era = String((match && match.era) ?? "");
  if (era !== "9999") return true;
  if (mine.length > AIR_CONTACT_MASS) return true;
  const foe = opposite(side);
  const theirs = (match.pieces || []).filter((piece) => piece && piece.side === foe);
  for (const own of mine) {
    for (const enemy of theirs) {
      if (insideSight(own, enemy)) return true;
    }
  }
  return false;
}

// The gate alone, exported so the node arms can grade each era without a board in the way.
export function seatAirBuyGate(match, side) {
  if (!match || !SIDES.has(side)) return { buy: false, why: "no seat" };
  // PB-788 test fixture (lobby's fixtureNoAir), PB-791 interaction: a room DEALT with no aircraft
  // must stay air-free for the whole window a ground leg grades, and the bot's army-pass buy is the
  // second way a plane enters a room. The carrier is a WeakSet, not a match field, so packMatch's
  // spread of every non-site field can never put the fixture on a saved row; only the gated door
  // (host debug flag AND a marked test account) can mark a match, so no public seat loses its air
  // arm to this branch.
  if (isNoAirMatch(match)) {
    return { buy: false, air: 0, land: 0, sea: 0, surface: 0, share: 0,
      why: "PB-788 no-air fixture: the room is dealt and kept without aircraft" };
  }
  const era = String(match.era ?? "");
  // 3379: the whole arm sits inside `if ((*(int *)0x19e != 0) && (local_6 == 0))`, so era 0 (1918)
  // cannot buy one however much cash and air ratio it has.
  if (era === "1918") return { buy: false, why: "era 0 (1918): the arm is inside `0x19e != 0` (:3379)" };
  const mine = (match.pieces || []).filter((piece) => piece && piece.side === side);
  const air = mine.filter((piece) => layerOf(piece) === "air").length;
  const land = mine.filter((piece) => String(piece.domain) === "land" && layerOf(piece) !== "air").length;
  const sea = mine.filter((piece) => String(piece.domain) === "sea").length;
  const surface = land + sea;
  const share = Math.floor(surface / AIR_BUY_RATIO);
  // 3370-3371 falsified: the aircraft arm is the `else`, so the seat buys a plane only while its own
  // planes number FEWER than a fifth of its own land + hull records.
  if (share <= air) {
    return { buy: false, air, land, sea, surface, share,
      why: `air ${air} is not under a fifth of the surface force ${surface} (:3370)` };
  }
  if (!seatHoldsContact(match, side, mine)) {
    return { buy: false, air, land, sea, surface, share,
      why: "era 4 with 0xe488 clear: no sighting, and no more than 0x14 own records (516, 821, 1008)" };
  }
  const price = priceOf("aircraft");
  const seat = match.sides && match.sides[side];
  const cash = seat ? Number(seat.cash) : NaN;
  if (!Number.isFinite(price) || !Number.isFinite(cash) || cash < price) {
    return { buy: false, air, land, sea, surface, share,
      why: `cash ${cash} under the aircraft price (0x2e16 row 0x5, 3381)` };
  }
  return { buy: true, air, land, sea, surface, share, price };
}

// The purchase. The cell is the placement module's: a friendly city, base or carrier cell, which is
// the only cell the port's own rule lets a plane stand on - and the exe's ring search around the
// mustering site accepts exactly a site cell for kind 5 (FUN_188b_0b62, 6999-7005). The nearest such
// cell to the army's focus wins, so the plane joins the war instead of appearing in a corner.
export function armyAirBuy(match, side, events, level = null, focus = null) {
  const gate = seatAirBuyGate(match, side);
  if (!gate.buy) return false;
  const sink = Array.isArray(events) ? events : [];
  let board;
  try {
    board = boardPayload();
  } catch {
    return false;
  }
  try {
    seedOwners(match);
  } catch {
    return false;
  }
  let mask;
  try {
    mask = placementMask(match, side, "aircraft", board);
  } catch {
    return false;
  }
  if (mask.error || !mask.mask) return false;
  const anchor = focus && Number.isFinite(Number(focus.x)) && Number.isFinite(Number(focus.y)) ? focus : null;
  let target = null;
  let best = Infinity;
  for (let id = 0; id < mask.mask.length; id++) {
    if (mask.mask[id] !== 1) continue;
    const x = id % CELL_W;
    const y = (id - x) / CELL_W;
    if (!anchor) {
      target = { x, y };
      break;
    }
    const dx = Math.abs(Number(anchor.x) - x);
    const gap = Math.max(Math.min(dx, CELL_W - dx), Math.abs(Number(anchor.y) - y));
    if (gap < best) {
      best = gap;
      target = { x, y };
    }
  }
  if (!target) {
    sink.push({ type: "bot_skip", side, kind: "aircraft",
      reason: "the aircraft arm wanted a plane but no friendly city, base or carrier cell is free" });
    return false;
  }
  let bought;
  try {
    bought = buy(match, side, "aircraft", target.x, target.y, board, level);
  } catch {
    return false;
  }
  if (!bought || !bought.ok) {
    sink.push({ type: "bot_skip", side, kind: "aircraft",
      reason: "the aircraft arm wanted a plane but the buy refused: " + (bought && bought.error ? bought.error : "unknown") });
    return false;
  }
  sink.push({
    type: "bot_buy", side, kind: "aircraft",
    at: { x: bought.piece.x, y: bought.piece.y },
    pieceId: bought.piece.id,
    // Which arm bought it: the defender buy (1612) never buys a kind, so this is 3bd0's.
    arm: "army-pass",
    // The gate's own numbers, so a leg can read the ratio it fired at without re-deriving it.
    air: gate.air, land: gate.land, sea: gate.sea, surface: gate.surface,
    share: gate.share,
  });
  return true;
}

// ---- PB-817: the army pass's KIND-0 fallback - the buy that fires on an EMPTY board ------------
//
// The card: the concealed 9999 room freezes (60 ticks at speed 6, 0/0 pieces, no buy row) while the
// live build fields armies there. Where does the original's army come from, on a board where BOTH
// seats start with nothing? Not from the defender buy, and not from any arm the port has.
//
// `ai_turn_process @ 107e:3bd0` (3230-3424) is the purchase loop 0bd6 hands `3 - local_c` at
// 1216-1218. Its arms, in the byte's order:
//
//   3260-3285  the FORCE arm (kinds 2..4). Line 3260 is
//                `if ((0x1e < *(uint *)0x1476) || (*(int *)0x19e != 4))`
//              so it is SKIPPED ENTIRELY while era index 4 (the concealed year) and round <= 0x1e.
//   3286-3328  satellites/killers (kinds 6/7), era 2/3 only; `return 1` at 3322.
//   3374-3384  tank (kind 1) at 3386: `(0x1e < *(uint *)0x1476) || (*(int *)0x1478 != 0)` - a film
//              is the only way in before round 31 - and the AIRCRAFT arm (kind 5), whose gate at
//              3383 is the contact latch `0xe488`. Setup leaves that latch CLEAR in the concealed
//              era (`0x19e != 4` at 516), and on an empty board nothing else can set it: 821 needs
//              an enemy piece with its 0xc46 spot bits up, 1008 needs more than 0x14 own records.
//   3389       `iVar3 = FUN_1ac5_0008(local_6);`
//
// 3389 is NOT a kind test. FUN_1ac5_0008 (8105-8133) only reads its argument to choose WHICH table:
// `param < 5` walks the 100 army records at 0x906 and returns the first empty index (or 0xff when
// full). So when every arm above declined, `local_6` is still 0 - and 0 IS the infantry. The create
// then runs at the mustering site: `calculate_movement_cost(&x,&y,local_6,2,0xc350)` (3402, the site
// ring) and `FUN_107e_40a8(auStack_1a[5],x,y,local_6)` (3408), which charges
// `byte[0x2e16 + 0] * -0x28` at 3441 - the infantry price - and re-scores the site at 0fa4(param,0,1)
// (3443). The mission queue that supplies the site is filled from SITES, not units (3355-3375: own
// owner byte `0x1102`, and because `local_6 == 0` the has-a-piece filter `0xe814 & 1` is skipped), so
// an empty board still queues its one own site and the purchase fires on the first AI turn.
//
// That is the whole of the card's (a): the 3385 army pass, not a setup buy and not the score sign.
// 0fa4 returns 0 for an own site with no records in radius (1462's `return local_1c`, local_1c = 0),
// and 0bd6's pick at 1178/1181 wants `score < 0`, so the site loop leaves at 1183 and the defender
// buy is dead on an empty board - which is exactly what the port showed (a lone `no-site` exit).
//
// THE PORTED WINDOW, and why it is this narrow. The port can prove every arm declined only where the
// bytes themselves switch the arms off: era index 4 AND `round <= 0x1e`. Above round 30 the force and
// tank arms are live and their gates (`0xe934`'s land-share test at 3275, the exposure draw at 3387)
// are unported, so the fallback is NOT claimed there - named in docs/re/AI.md 11b as a gap, not
// carried silently. 2023 keeps its own setup purchase (setupBuyAtDeal), which is not this routine.
//
// ---- PB-819: the post-30 window is a WITNESSED refusal, not a silent hole ----------------------
//
// 3269 is a ROUND gate, not an era gate: `(0x1e < round) || (era != 4)`. 3372 is a round gate plus
// the replay word `0x1478`, which is 0 in live play (the standing treatment the air tail states), so
// past round 0x1e the concealed year may buy hulls (kinds 2..4) at 3276-3283 or a tank (kind 1) at
// 3374, and 3389's kind-0 create is no longer the pass's answer. This port still does not claim
// either arm - four inputs are unread (AI.md 11b, ledger R-97) and one of them, whose records
// `0xc3b6..0xc3bb` count, decides the arm outright - but the refusal now LEAVES A ROW: one
// `bot_skip` per pass that names both live arms, both owed inputs, and the counter census under
// BOTH readings of FUN_107e_04ae's stride (:823, :830-832). A `return false` with nothing to read
// was the thing that let PB-817's window look like a decision instead of a debt.
const RECORD_TABLE = 100;      // 04ae :816 `for (local_1a = 0; local_1a < 100; ...)` - the 0x906 army table
const AIR_TABLE = 0x1e;        // 04ae :828 `for (local_1a = 0; local_1a < 0x1e; ...)` - the 0x1364 air table

// The census 04ae builds, per seat, against the three byte names the post-30 arms read. `reading`
// repeats it both ways on purpose: the stride at :823 puts the ACTING seat at 0xc3b9/0xba/0xbb and
// the other at 0xc3b6/b7/b8, while every reader inside 3bd0 names 0xc3b6..b8 as its own. Until a
// DOSBox `d ds:c350` at the AI turn entry settles it (AI.md 11c), a port may not pick a side.
export function armyCounterCensus(match, side) {
  const own = { land: 0, hull: 0, air: 0 };
  const other = { land: 0, hull: 0, air: 0 };
  for (const piece of (match && Array.isArray(match.pieces) ? match.pieces : [])) {
    if (!piece || Number(piece.strength) <= 0) continue;
    const bucket = piece.side === side ? own : other;
    if (layerOf(piece) === "air") bucket.air += 1;
    else if (String(piece.domain) === "sea") bucket.hull += 1;
    else if (String(piece.domain) === "land") bucket.land += 1;
  }
  for (const bucket of [own, other]) {
    bucket.land = Math.min(bucket.land, RECORD_TABLE - bucket.hull);
    bucket.hull = Math.min(bucket.hull, RECORD_TABLE);
    bucket.air = Math.min(bucket.air, AIR_TABLE);
  }
  return {
    own, other,
    // 0xc3b6..0xc3bb under the two readings. `reader` = "3bd0 treats these as the acting seat's";
    // `stride` = "04ae's own +3 puts the acting seat at 0xc3b9 and this is the other seat's".
    reader: { c3b6: own.land, c3b7: own.hull, c3b8: own.air, c3b9: other.land, c3ba: other.hull, c3bb: other.air },
    stride: { c3b6: other.land, c3b7: other.hull, c3b8: other.air, c3b9: own.land, c3ba: own.hull, c3bb: own.air },
  };
}

// The row the refusal files. Exported so a node can grade its wording: the sentence has to name the
// two arms, the two unread inputs and the census, or it is not a witness.
export function armyLateArmRow(match, side, round) {
  const census = armyCounterCensus(match, side);
  const share = (land, hull) => (land + hull === 0 ? 0 : Math.floor((land * 100) / (land + hull)));
  return {
    type: "bot_skip", side, arm: "army-pass-late", round,
    reason: "PB819-late-arm: the post-30 arms are live (3269 -> force kinds 2..4; 3372 -> tank kind 1,"
      + " 0x1478 is 0 in live play) and this port claims neither: 0xe934 (065c :1013-1025) and the"
      + " 0xc394 0x80 bit (:3363) are unread, and whose records 0xc3b6..0xc3bb count is unsettled"
      + " (04ae :823, :830-832). No kind-0 buy is claimed above round 0x1e.",
    counters: {
      // 3270-3275 read `0xc3b6` and `0xc3b7` as a land/hull pair and take their land share; the
      // census gives that pair both ways, so the runbook's read has an expected shape to match.
      landShareReader: share(census.reader.c3b6, census.reader.c3b7),
      landShareStride: share(census.stride.c3b6, census.stride.c3b7),
      ...census,
    },
  };
}

export function armyInfantryBuy(match, side, events, level = null, focus = null) {
  if (eraIndexOf(match) !== 4) return false;                 // concealed year only (0x19e == 4)
  const sink = Array.isArray(events) ? events : [];
  const round = Number(match && match.round) || 0;
  if (round > 0x1e) {                                        // 3269 / 3372: the other arms are live
    sink.push(armyLateArmRow(match, side, round));
    return false;
  }
  const price = priceOf("infantry");
  if (!Number.isFinite(price)) return false;
  const seat = match.sides && match.sides[side];
  if (!seat || !Number.isFinite(seat.cash) || seat.cash < price) return false;
  if (!hasFreeUnitSlot(match)) return false;                  // 3389 -> FUN_1ac5_0008 == 0xff
  let board;
  try {
    board = boardPayload();
  } catch {
    return false;
  }
  try {
    seedOwners(match);
  } catch {
    return false;
  }
  let mask;
  try {
    mask = placementMask(match, side, "infantry", board);
  } catch {
    return false;
  }
  if (mask.error || !mask.mask) return false;
  // The mustering site is `select_next_mission`'s pick over the queue of OWN SITES. This port does
  // not model that queue (the same stand-in armyAirBuy names), so the anchor is the friendly
  // city/base cell nearest the army's focus - and the unit lands inside that site's own ring,
  // which is 3402's `calculate_movement_cost(..., kind, 2, ...)`.
  const anchor = focus && Number.isFinite(Number(focus.x)) && Number.isFinite(Number(focus.y)) ? focus : null;
  let target = null;
  let best = Infinity;
  for (let id = 0; id < mask.mask.length; id++) {
    if (mask.mask[id] !== 1) continue;
    const x = id % CELL_W;
    const y = (id - x) / CELL_W;
    if (!anchor) {
      target = { x, y };
      break;
    }
    const dx = Math.abs(Number(anchor.x) - x);
    const gap = Math.max(Math.min(dx, CELL_W - dx), Math.abs(Number(anchor.y) - y));
    if (gap < best) {
      best = gap;
      target = { x, y };
    }
  }
  if (!target) {
    sink.push({ type: "bot_skip", side, kind: "infantry", arm: "army-pass-kind0",
      reason: "3402 found no free cell in the mustering site's ring for the kind-0 buy" });
    return false;
  }
  let bought;
  try {
    bought = buy(match, side, "infantry", target.x, target.y, board, level);
  } catch {
    return false;
  }
  if (!bought || !bought.ok) {
    sink.push({ type: "bot_skip", side, kind: "infantry", arm: "army-pass-kind0",
      reason: "the kind-0 buy refused: " + (bought && bought.error ? bought.error : "unknown") });
    return false;
  }
  sink.push({
    type: "bot_buy", side, kind: "infantry",
    at: { x: bought.piece.x, y: bought.piece.y },
    pieceId: bought.piece.id,
    // 3389 fell through with local_6 == 0: every arm declined, and the create verb bought kind 0.
    arm: "army-pass-kind0",
    round: Number(match.round) || 0,
  });
  return true;
}

// PB-250: how many CITIES a seat holds. The manual's cease-fire question is about ground held, so
// a city or a capital counts and a base/dock/oilfield does not; `sites` carries one row per named
// place with the owner that last took it, which is the same table the board draws.
const CITY_KINDS = new Set(["city", "capital"]);

export function citiesHeld(match, side) {
  if (!match || !SIDES.has(side) || !Array.isArray(match.sites)) return 0;
  let held = 0;
  for (const site of match.sites) {
    if (!site || site.owner !== side) continue;
    if (CITY_KINDS.has(String(site.kind))) held += 1;
  }
  return held;
}

// PB-250: does the bot ACCEPT a cease fire that was proposed to it?
//
// PORT DECISION, not a recovered rule. The original's AI both offers and answers a cease fire -
// docs/re/AI.md:369-375 carries "Do you want a cease fire? (y/n)" and the answer "No cease fire" -
// but the trigger that makes it say yes is unresolved (AI.md:441; it needs disassembly and is
// recorded UNVERIFIED on PB-250). So the shipped rule is stated here instead of guessed at:
//
//   THE BOT ACCEPTS ONLY WHEN IT HOLDS FEWER CITIES THAN THE PROPOSER.
//
// A side behind on ground wants the shooting to stop; a side level or ahead declines and fights
// on. It is deterministic - no RNG, no clock, no seat name - so a leg can pin both answers by
// moving one city, and a replay of the same board always answers the same way.
export function botCeasefireAnswer(match, side) {
  if (!match || !SIDES.has(side)) return false;
  const truce = match.ceasefire && typeof match.ceasefire === "object" ? match.ceasefire : null;
  const by = truce && (truce.by === "blue" || truce.by === "red") ? truce.by : null;
  if (!by || by === side) return false;
  return citiesHeld(match, side) < citiesHeld(match, by);
}

// PB-481's floor row, re-read by PB-797: the era cash floor of `ai_turn_process` @ 107e:3bd0
// (decompiled.c 3230-3424), which ends BUYING and nothing else.
//
//     local_a = 0x1e;                                            // 30 billions, the default row
//     if (((*(int *)0x19e == 4) && (*(char *)0xe488 == '\0')) || (*(int *)0x19e == 0)) {
//       if ((*(uint *)0x1476 < 0x1e) || (*(int *)0x19e == 0)) local_a = 10;
//       else local_a = 0x14;                                     // 20
//     }
//     uVar2 = *(uint *)((uint)(*(int *)0xdb02 == 0) * 2 + 0x148e) / 0x28;   // cash / 40
//     if (uVar2 < local_a) return local_4;                        // :3257, :3266
//
// PB-797 (PM 16134 item 1) settles the return: it is `return local_4` - the count of units the
// purchase loop bought (:22, incremented :186) - which 0bd6:1218 adds back into `local_c`. So the
// floor cuts the buying; it does not return the pass. PB-481's reading (one guard above every
// action, the seat taking no action at all) is SUPERSEDED and its node is re-cut to this one.
//
// 0x19e is the era index (the port's ERAS order, so 0 = 1918 and 4 = 9999), 0x1476 the round, and
// 0x148e the seat's cash word - `*(int *)0xdb02 == 0` picks the admiral, so the floor is PER SEAT.
// PORT DECISION (PM 12122 §2): the exe's 0xe488 is MATCH-wide - one admiral finding the other's
// capital clears the flag for both - so the port gates the concealed row per seat on the exported
// `capitalVisible` predicate instead.
const BOT_CASH_FLOOR = 30;          // 0x1e, every era that is not 1918 or a concealed-not-found
const BOT_CASH_FLOOR_1918 = 10;     // era 0, "10 all game"
const BOT_CASH_FLOOR_HIDDEN = 10;   // era 4 while the other capital is unfound, before round 30
const BOT_CASH_FLOOR_HIDDEN_LATE = 20; // 0x14, the same row from round 30 (`0x1e < 0x1476`)
const CONCEALED_FLOOR_ROUND = 30;

// A seat's cash in the config's integer millions, or null when the row carries no figure at all.
// A bare fixture (a match object built by hand with `sides: {}`) has nothing to compare, so the
// guard abstains rather than reading every such seat as broke.
function seatCash(match, side) {
  const seat = match && match.sides && match.sides[side];
  const cash = Number(seat && seat.cash);
  return Number.isFinite(cash) ? cash : null;
}

export function botCashBillions(match, side) {
  const cash = seatCash(match, side);
  const per = Number(millionsPerBillion());
  if (cash === null || !Number.isFinite(per) || per <= 0) return null;
  return Math.floor(cash / per);
}

// The floor for one seat, in billions. Row order is the exe's: 1918 first (era 0 takes the 10
// whatever the round), then the concealed year while that seat has not found the other capital.
export function botCashFloor(match, side) {
  const era = String((match && match.era) ?? "");
  if (era === "1918") return BOT_CASH_FLOOR_1918;
  if (era === "9999") {
    const own = Array.isArray(match.pieces) ? match.pieces.filter((piece) => piece && piece.side === side) : [];
    if (!capitalVisible(match, side, opposite(side), own)) {
      const round = Number(match && match.round) || 0;
      return round < CONCEALED_FLOOR_ROUND ? BOT_CASH_FLOOR_HIDDEN : BOT_CASH_FLOOR_HIDDEN_LATE;
    }
  }
  return BOT_CASH_FLOOR;
}

// ---- PB-671: the dry side's facility pass (107e:1259) --------------------------------------
//
// THE RULE (PM 14615; game 14619; all cites are decompiled.c):
//   0bd6's combat tail is
//     local_e = 4 - local_c;
//     if (1 < local_e && *(int *)((0xdb02==0)*2 + 0x1446) == 0 && FUN_107e_3b5e() != 0) {
//       resolve_combat(1, 5);          // ONE mission queue slot, subtypes >= 5
//       local_e = 3 - local_c;
//     }
//     resolve_combat(local_e, 1);      // the normal pass, subtypes >= 1
//   (1256-1265). So the acting side, when its own reserve is 0 and its own In < Out, spends one
//   slot of the pass on a NEUTRAL facility site before the normal pass.
//   resolve_combat's site filter (2919-2924) keeps a site only when the 0x1102 byte is non-zero,
//   `(byte & 0xc0) == 0` (NEUTRAL - the exe does not take the side's own sites), the subtype
//   `(byte & 7)` is >= param_2, `(e814 & 2) == 0` and e2bc is 0, plus
//   `(0x1478 == 0 || 0x3f < local_16)`. In the single-player shape 0x1478 is 0, so the row-index
//   clause is BYPASSED: the filter is restricted by SUBTYPE only, never by row index. param_2 is a
//   lower bound, not a class test: 5 admits subtypes 5..7, and on the shipped tables only ids 64..83
//   CARRY subtype 5 (the 20 facilities, PB-153/T-033), so on real data the first pass is
//   facility-only and exists only at 1986 and 2023.
//   The bank words 0x1446/0x144a/0x1452 are per side (index 0 = owner 0x40 BLUE, index 1 = 0x80
//   RED; 5068-5075, setup loop 13138-13147); the `(0xdb02==0)*2` selector lands on the ACTING
//   side's record (14619 (a): 0xe942 is the attacking side at 2888-2896, 0xc350 = e942^0xc0, and
//   0xc350 is written from 0xdb02 at 10425-10428).
//   The `1 < local_e` head is a TWO-SLOT precondition (14621 addition 3): one slot for the facility
//   pass and one for the normal pass it hands `3 - local_c`. At local_c == 3 - one slot of the
//   four-slot tail left - the facility pass does not run at all.
//   In/Out are re-derived, never the seat's economy numbers (FUN_107e_3b5e, 3208-3225):
//     era index > 1 only; In = base + 200 per bit-1 row >= 0x40; Out = base + 50 per bit-1 row < 0x40;
//     returns 1 iff In < Out.
//   0xe814 bit 1 is an ORDER CLAIM on a site the side does not own, not an ownership census: it is
//   written at the site an own piece stands on when that site is the enemy's (717), at a neutral
//   site with no order aimed at it (2330), and at the destination of a started move (2512); it is
//   cleared by cancel_movement (2652) and by the site scan when nothing is left (1381-1382). In the
//   port the claim is therefore "a site one of this side's land pieces is already marching on".
const ERA_INDEX = { 1918: 0, 1942: 1, 1986: 2, 2023: 3, 9999: 4 };
const FACILITY_ROW_FIRST = 0x40; // ids 64..83: the 20 facility rows (sitetype.mjs header)
const IN_PER_FACILITY = 200; // 0xc8, 3b5e 3217
const OUT_PER_SITE = 50; // 0x32, 3b5e 3214
const FACILITY_SUBTYPE = 5; // 1259: resolve_combat(1, 5)

function eraIndexOf(match) {
  const era = String((match && match.era) ?? "1986");
  return Object.prototype.hasOwnProperty.call(ERA_INDEX, era) ? ERA_INDEX[era] : ERA_INDEX[1986];
}

function siteOnCell(match, x, y) {
  for (const site of match.sites || []) {
    if (!site) continue;
    if (Number(site.x) === Number(x) && Number(site.y) === Number(y)) return site;
  }
  return null;
}

// PB-701 (2514): the exe's army dispatch names a SITE - `order word = param_2 | 0x200` - and that
// word is what 1474's admission clause reads on a marcher. The port's march picks a CELL
// (focusTarget returns one and the walker needs one), so the site is read back off the cells the
// march already chose: the site at the ordered cell, else the site at the focus (a capital always
// is one). A march at a bare field cell carries NO site word - deliberately, not by omission: the
// nearest-site fallback was tried and removed, because it stamped a facility the army was not going
// to and the 3842 scan then refused every real facility mission at that site (measured: pb679 red).
// A piece with no 0x200 word is exactly what 1474's `(order & 0x200) == 0` admits.
export function marchSiteFor(match, focus, destination) {
  if (!match || !focus || !destination) return null;
  return siteOnCell(match, destination.x, destination.y) ||
    siteOnCell(match, focus.x, focus.y);
}

function isNeutralSite(site) {
  const owner = site && site.owner;
  return owner !== "blue" && owner !== "red";
}

// 0xe814 bit 1: the sites this side has claimed THIS TURN. Three writers, and the claim is the
// pair of shapes frodo ruled at 14631:
//   2512 / 717 - a destination issued: the destination of a started move (2512, param_4 == 0x200),
//                and the site an own piece standing on enemy/neutral ground is ordered at
//                (717 -> the order word CONCAT11(2,site) at 711). Both read as "a piece is marching
//                on it", which the port models as the destination cell of one of its land orders.
//   2330      - a neutral mission that yielded NO action: the executor counts pieces ordered at the
//                site whose FUN_107e_543a returns 0xff, and when none acted (and e2bc == 0) it sets
//                0x82 and returns 1. The site is claimed precisely because nothing got to act on it.
//                The port records that when its own order attempt for a neutral facility fails.
// The record is per turn: the exe clears the bit per round (`& 0xd` at 698, `& 1` at 13859).
function claimRecord(match, side) {
  if (!match.botTurnClaims || typeof match.botTurnClaims !== "object") match.botTurnClaims = {};
  const round = Number(match.round) || 0;
  const row = match.botTurnClaims[side];
  if (!row || row.round !== round || !Array.isArray(row.siteIds)) {
    match.botTurnClaims[side] = { round, siteIds: [] };
  }
  return match.botTurnClaims[side];
}

export function recordTurnClaim(match, side, site) {
  const id = Number(site && site.id);
  if (!Number.isFinite(id)) return;
  const row = claimRecord(match, side);
  if (!row.siteIds.includes(id)) row.siteIds.push(id);
}

function siteById(match, id) {
  const wanted = Number(id);
  for (const site of match.sites || []) {
    if (site && Number(site.id) === wanted) return site;
  }
  return null;
}

function claimedSites(match, side) {
  const out = [];
  const seen = new Set();
  for (const piece of match.pieces || []) {
    if (!piece || piece.side !== side || piece.domain !== "land" || layerOf(piece) === "air") continue;
    if (!hasPath(piece)) continue;
    const dest = piece.path[piece.path.length - 1];
    if (!dest) continue;
    const site = siteOnCell(match, dest.x, dest.y);
    if (!site || site.owner === side) continue;
    const key = cellKey(site);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(site);
  }
  for (const id of claimRecord(match, side).siteIds) {
    const site = siteById(match, id);
    if (!site || site.owner === side) continue;
    const key = cellKey(site);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(site);
  }
  return out;
}

function claimedSiteCells(match, side, extra = []) {
  const out = new Set();
  for (const piece of match.pieces || []) {
    if (!piece || piece.side !== side || piece.domain !== "land" || layerOf(piece) === "air") continue;
    if (!hasPath(piece)) continue;
    const dest = piece.path[piece.path.length - 1];
    if (dest) out.add(cellKey(dest));
  }
  for (const site of extra) out.add(cellKey(site));
  return out;
}

// FUN_107e_3b5e reduced to its three words: the acting side's own reserve and In/Out.
//   In  = 200 * max(owned subtype-5 sites, 1)   - the floor is 200 even at zero fields
//                                                 (4704-4710, 5068-5072; oilFlow's inMinWells).
//   Out = 50 * FUN_2dfc_1246 + 200              - 4721-4723, 5073-5075. The -1 lives INSIDE 1246,
//                                                 which is what payingFromCounts already applies, so
//                                                 the base is oilFlow's cityOut and NOT its `out`
//                                                 (which also carries the PB-661 bill and flags).
//   then 3b5e's claim terms: +200 per claimed row >= 0x40, +50 per claimed row < 0x40 (3212-3221).
export function aiEconomyWords(match, side) {
  const flow = oilFlow(match, side) || { in: 0, cityOut: 0 };
  let inflow = Number(flow.in) || 0;
  let outgo = Number(flow.cityOut);
  if (!Number.isFinite(outgo)) outgo = 0;
  for (const site of claimedSites(match, side)) {
    if (Number(site.id) >= FACILITY_ROW_FIRST) inflow += IN_PER_FACILITY;
    else outgo += OUT_PER_SITE;
  }
  const meter = meterOf(match, side, "fuel");
  const held = meter ? Number(meter.held) : null;
  return { inflow, outgo, reserve: held, dry: Number.isFinite(held) && held <= 0 };
}

// The first pass: one neutral facility target, issued before the normal pass takes its own orders.
// Returns the actions spent (0 or 1) so the caller can hand the march `budget - spent`, which is
// what `local_e = 3 - local_c` does at 1263. A closed gate adds NO event, so a funded room's event
// stream is the one it had before this card.
export function facilityPass(match, side, events, localE, claimed = null) {
  // 1257: `1 < local_e`, and local_e is 4 - local_c. TWO slots of headroom are required - one for
  // this pass and one for the normal pass it hands `3 - local_c`. At local_c == 3 (one slot of the
  // four-slot tail left) the facility pass does not run at all.
  if (!(Number(localE) > 1)) return 0;
  if (!(eraIndexOf(match) > 1)) return 0; // 3208: only when 0x19e > 1
  const words = aiEconomyWords(match, side);
  if (!words.dry) return 0; // 1259: the reserve is 0
  if (!(words.inflow < words.outgo)) return 0; // 3221: In < Out
  // 2919-2924's `(e814 & 2) == 0` is inside the filter: a site the orders already claim is not a
  // target for the first pass, so the pass cannot re-target it (the 2923 consumer says the same).
  // Both claim shapes count: a destination already issued (2512/717) and a neutral mission that
  // yielded no action earlier this turn (2330).
  const turnClaims = claimRecord(match, side).siteIds
    .map((id) => siteById(match, id))
    .filter((site) => site && site.owner !== side);
  const claimedCells = claimedSiteCells(match, side, turnClaims);
  const targets = (match.sites || []).filter((site) =>
    site && isNeutralSite(site) && siteTypeOf(site) >= FACILITY_SUBTYPE &&
    !claimedCells.has(cellKey(site)));
  if (targets.length === 0) return 0;
  const available = (match.pieces || []).filter((piece) => piece && piece.side === side &&
    piece.domain === "land" && layerOf(piece) !== "air" &&
    !hasPath(piece) && !(claimed && claimed.has(piece.id)));
  if (available.length === 0) return 0;
  // Cheapest pair: the exe scores every attacker against every neutral site (2925-2949) and takes
  // the lowest cost. The port's cost is the march's own grid distance.
  let best = null;
  for (const site of targets) {
    for (const piece of available) {
      const gap = Math.max(Math.abs(wrapDelta(piece.x, site.x)),
        Math.abs(Number(piece.y) - Number(site.y)));
      if (!best || gap < best.gap) best = { site, piece, gap };
    }
  }
  if (!best) return 0;
  // PB-695: a neutral mission is the executor's own 0x200 dispatch (`execute_movement(piece, site,
  // 2, 0x200)`, 3862), so it passes the same gate: the 61 floor at a neutral non-facility site
  // (3831) and the 0x2ff duplicate scan over the 100 slots (3842-3846). A refusal claims nothing and
  // spends no verb - the exe returns before execute_movement.
  const gate = dispatchGates(match, side, best.piece, best.site);
  if (!gate.ok) {
    events.push(note(side, best.piece.id, gate.reason));
    return 0;
  }
  let result = null;
  try {
    result = issueOrder(match, side, best.piece.id, best.site.x, best.site.y);
  } catch (err) {
    result = null;
  }
  if (!result || !result.ok || !Array.isArray(result.path) || result.path.length === 0) {
    // 2330: the mission was aimed at a neutral site and no piece acted on it, so the site is
    // claimed for the rest of the turn - the next pass does not re-select it, and 3b5e counts it.
    recordTurnClaim(match, side, best.site);
    events.push(note(side, best.piece.id, (result && result.error) || "no route to a facility"));
    return 0;
  }
  events.push({
    type: "bot_facility", side, pieceId: best.piece.id, siteId: best.site.id,
    to: { x: best.site.x, y: best.site.y }, path: result.path,
    inflow: words.inflow, outgo: words.outgo, reserve: words.reserve,
  });
  // PB-695 (2514): the mission stamps `param_2 | param_4` with param_4 = 0x200, the march mode the
  // executor's duplicate scan looks for (3842) and the arm that re-targets on 3765-3770.
  // 2514 stamps `site | 0x200`; 2623 stamps 0x400 when the movement starts. Without the moving bit
  // an arrived mission keeps its 0x200 word forever and the 0x2ff scan then refuses every later
  // dispatch to that site - measured on the 400-round pb679 room, which filed no bot_facility row.
  if (Number.isInteger(Number(best.site.id))) {
    stampOrder(best.piece, ORDER_MARCH | ORDER_MOVING, best.site.id);
  }
  return 1;
}

// PB-687: FUN_107e_1ace's garrison hold (decompiled.c 1785-1818), wired where 0bd6 calls it:
// `if ((local_c < 3) && (iVar4 = FUN_107e_1ace(), iVar4 != 0)) local_c = local_c + 1;` (1194), i.e.
// after the buy (1185) and the site-defence dispatch (1190) and before `ai_turn_process(3 -
// local_c)` (1216-1218). The call site SPENDS one of the three actions - the pin is a verb, not a
// free marker - and 1253 repeats the call in the tail while `local_c < 3`, so one pass can pin more
// than one piece until the counter is full.
//
// The exe's predicate, clause by clause (1785-1818):
//   * own piece: `(0x906 & 0xc0) == 0xe942` (1800), the same owner pair the move pass reads;
//   * the piece has an order on file: `(0xc46 & 0x40) != 0` (1800). 4519-4522 clears that bit and
//     re-sets it only while the piece is away from its destination, so it is the pending-order bit;
//   * not moving: `(*(uint *)(i*2 - 0x3650) & 0x400) == 0` (1801);
//   * its destination is the cell it is standing on: `0x96e == 0x55e && 0xa3e == 0x62e` (1802-1803);
//   * the record looked up at that cell is ours and idle: `lookup_terrain_type(...) != 0xff`,
//     `(record[0x906] & 0xc0) == 0xe942`, `(record[0xc46] & 0x58) == 0` (1804-1807);
//   * `0x4f < record[0x89e]` or `record[0xc46] & 0x80` (1808) - 0x89e is the strength byte (the move
//     pass reads the same offset at 4514), so the holder is over 79 of 100;
//   * kind != 2 unless riding: `(0x906 & 0xf) != 2 || (3 < 0x836 < 7)` (1809-1810), kind 2 being
//     "tank" in measured.combat.damageMatrix.kinds and 0x836 the terrain class of the cell;
//   * `render_sprite(2, slot, ...) == 0` (1811-1813): the command the piece accepts;
//   * the FIRST match only, then `0xcae |= 4` and return 1 (1816-1817). 3bd0 reads that bit as
//     `local_4 = ((0xc46 & 0x40) == 0) && ((0xcae & 4) == 0)` (3710-3714) and skips the new-destination,
//     re-path, combat-path and site-search arms (3739-3755, 3757, 3765, 3785-3812) while still
//     falling through to the merge/reinforce arm at 3760+.
//
// PREMISE NOT RE-VERIFIED FROM THE BYTES: 0x906/0x1b6/0x286/0x89e are unit-record fields (STRUCTS.md
// unit table), so the record 1ace looks up at the destination cell is the piece's own slot in that
// table, while PM 14707 rules the port reads the same clause as "stands on an own site". The port
// keeps the ruled reading: own site under the piece. The site-side bit 0x80 disjunct and the site's
// 0x58 flags have no field in the port's site record and are therefore not modelled; the
// player-visible residue of the marker stays UNVERIFIED (DOSBox), as 14707 records.
const GARRISON_STRENGTH = 0x4f; // 1808: `0x4f < *(byte *)(record + 0x89e)`
const GARRISON_TANK_KIND = 2;   // 1809: `(bVar1 & 0xf) != 2`, kind 2 in the damage matrix
// PB-787: 0bd6's combat tail reads the SAME per-pass counter one step above the three-action cap:
// `local_c < 4` at 1220 (`execute_combat(4 - local_c)` at 1221), 1224 (`select_combat_targets()`,
// its return added back at 1226) and 1228 (`FUN_107e_1f38`, which returns nothing). What a call
// SPENDS is its return value (`local_c = local_c + iVar4`), so a call that returns 0 costs no slot:
// a ship with no enemy hull, no route, or a refused order leaves the allowance where it was.
export const ATTACK_TAIL_CAP = 4;
// PB-787: `0x157e < 2000` gates the last two arms (1224, 1228) and is the one clause of the tail the
// port has no model for. `0x157e` is the round clock in 1/64 s (STRUCTS.md:79): `0x1dde` = 2:00.0 is
// 7646, `-1` is stopped, and the load is compared SIGNED (decompiled.c 10027/30742), so `-1 < 2000`
// is true and a stopped clock leaves the tail open. The port's rounds are turn-based and keep no
// clock, so the live shape is an ABSENT field: the pass runs at the round end, when the clock has
// run out. Present, it is honoured - 2000 units is 31.25 s left, and a tail reached with more than
// that on the clock refuses and names the byte. That makes the clause a TRIPWIRE rather than a
// comment: a future early-end door that hands this pass a running clock is refused here instead of
// dispatching under a round that has not run out.
export const ROUND_CLOCK_GATE = 2000;
export function roundClockOpen(match) {
  const clock = match ? match.roundClock : null;
  if (clock === null || clock === undefined) return true; // no model: the round-end shape
  const value = Number(clock);
  if (!Number.isFinite(value)) return true;
  return value < ROUND_CLOCK_GATE;
}

export function garrisonPin(match, side, events, allow = 0, claimed = null, reset = true) {
  const pinned = new Set();
  const actions = { pinned, actions: 0 };
  if (!(Number(allow) > 0)) return actions;
  const sites = match.sites || [];
  const mine = match.pieces || [];
  // 0xcae is rebuilt every pass, so last turn's mark is gone before the scan. PB-805: the pass now
  // calls this twice (one action before the air check at 1197, the rest after), and the exe rebuilds
  // the byte per PASS, not per call - so only the first call clears it.
  if (reset) {
    for (const piece of mine) {
      if (piece) piece.garrisonPin = false;
    }
  }
  let left = Math.floor(Number(allow)) || 0;
  // 1795-1815: slots in order, and the first match is the one that is marked.
  for (const piece of mine) {
    if (left <= 0) break;
    if (!piece || piece.side !== side || piece.domain !== "land" || layerOf(piece) === "air") continue;
    if (hasPath(piece)) continue;                                  // 1801: not moving
    if (claimed && claimed.has(piece.id)) continue;                // already acted this pass
    if (!(Number(piece.strength) > GARRISON_STRENGTH)) continue;   // 1808
    const order = piece.orderCell;
    if (!order || Number(order.x) !== Number(piece.x) || Number(order.y) !== Number(piece.y)) {
      continue;                                                    // 1800 + 1802-1803: arrived where it was sent
    }
    const site = sites.find((row) => row && Number(row.x) === Number(piece.x) &&
      Number(row.y) === Number(piece.y));
    if (!site || site.owner !== side) continue;                    // 1804-1806: an own site under it
    if (kindByteOf(piece) === GARRISON_TANK_KIND && piece.transport !== true) continue; // 1809-1810
    piece.garrisonPin = true;                                      // 1816: 0xcae |= 4
    pinned.add(piece.id);
    left -= 1;
    actions.actions += 1;                                          // 1194: local_c = local_c + 1
    events.push({
      type: "bot_garrison", side, pieceId: piece.id, siteId: site.id,
      to: { x: Number(piece.x), y: Number(piece.y) }, strength: Number(piece.strength) || 0,
      round: Number(match.round) || 0,
      note: "the garrison holds: no new destination, no re-path, no site search this pass",
    });
  }
  return actions;
}

// ---- PB-695: the army pass's reinforce/march arm (3bd0 3760+) -------------------------------
//
// The card was filed from the PB-687 comment's phrase "falls through to the merge/reinforce arm at
// 3760+". THE BYTES DO NOT MERGE: every write to the strength byte 0x89e in the export is a
// placement, a creation, a landing loss, a drain, a recovery or a kill, and not one of them reads a
// second unit's record (GROUNDWORK.md §1; frodo's own 13-write grep in room 14784). What the arm
// actually is:
//
//   * an ORDER WORD carried from turn to turn on `0x3650 + 2i` - high byte the mode, low byte the
//     target id - with three arms that act on it (moving / marched / answering a site), and
//   * two admission tests on who may be sent at all: 49 (0x31, the divert cap, 1701) and 61 (0x3d,
//     the neutral-site floor, 3831), plus a duplicate-suppression scan over all 100 slots (3842).
//
// PORT DECISION: the port's site ids are not a byte (the era tables carry 84 rows, the board's asset
// list is larger), so the word is a record `{mode, site, unit}` and every mask below is applied to
// `mode` - no id is ever packed into the low byte. The masks are the exe's own numbers.
const ORDER_REINFORCE = 0x100; // 1773: `= param_1 | 0x100`, "answers this site"
const ORDER_MARCH = 0x200;     // 2514: `= param_2 | param_4`, param_4 = 0x200
const ORDER_MOVING = 0x400;    // 2623: `= uVar2 & 0xff | 0x400`
const ORDER_UNIT = 0x80;       // 3766/3772: the low byte names a UNIT slot, not a site
const ORDER_SITE_MASK = 0x2ff; // 3842: `(*(uint *)(local_14*2 - 0x3650) & 0x2ff) == local_e`
export const DIVERT_STRENGTH = 0x31;     // 1701: a MOVING unit is re-tasked only above 49
export const NEUTRAL_STRENGTH_FLOOR = 0x3d; // 3831: under 61 refused at a neutral, non-5 site
export const CHASE_REPATH_BELOW = 0x50;  // 3775: re-path only below 80 when the partner died
const ARRIVAL_STRENGTH = 0x64;           // 3734 / 3742: `*(char *)(piece + 0x89e) == 'd'`
const DEDUPE_PAD_CELLS = 10;             // 3834: `iVar6 = (local_c >> 8) + 10`

// DS:0x2078 - 127 u16, entry[n] = n(n+1), read out of the exe's file bytes (frodo re-read it in
// room 14820: file 0x34928 = 00 00 02 00 06 00 0c 00 ...). The two entries that are not n(n+1) are
// carried so the table is the FILE's, not a formula's.
const MOVEMENT_LADDER = (() => {
  const rows = [];
  for (let n = 0; n < 127; n += 1) rows.push(n * (n + 1));
  rows[40] = 1641;   // measured deviation from n(n+1)
  rows[106] = 11242; // measured deviation from n(n+1)
  return rows;
})();
export const MOVEMENT_BAND_CAP = 0x7f;   // 17114: `if (0x3e81 < param_1) { return 0x7f; }`
const MOVEMENT_BAND_ABOVE = 0x3e81;      // 16001 = entry[126] - 1, the same line

// modify_movement_cost @ 23aa:0ba2: a squared distance -> attrition band. The first index whose
// entry is >= the distance, and 0x7f above 0x3e81. The two deviant entries cannot be observed by a
// squared distance (no integer square falls inside (1640,1641] or (11242,11342]), so for every cell
// distance d the band is exactly d. The saturation is where a 127-entry clamp and the exe disagree
// (126 -> 18496 vs the exe's 127 -> 18769) and that is why PB-703 has a saturate-low mutant arm.
export function movementBand(squared) {
  const d = Math.max(0, Math.floor(Number(squared) || 0));
  if (d > MOVEMENT_BAND_ABOVE) return MOVEMENT_BAND_CAP;
  let n = 0;
  while (n < MOVEMENT_LADDER.length - 1 && MOVEMENT_LADDER[n] < d) n += 1;
  return n;
}

// FUN_188b_0bd4 @ 188b:0bd4: the piece's position word = CONCAT11(band, nearest site id).
// FUN_188b_06f6 leaves 0xc3b4 = the smallest squared distance from the piece to ANY of the 54
// sites (0x0216, 0x140 x-wrap), and 0x0ba2 turns that distance into the band. So the high byte the
// duplicate scan reads at 3834 is the ACTING piece's proximity band to its nearest site - 0 for a
// piece standing on one, giving (0+10)^2 = 100 - not the site's defence radius. That substitute was
// PB-695's PORT LIMIT (frodo measured it 2.5-3.5x wider in room 14814); PB-703 retires it here.
export function dedupeRadius(match, piece) {
  if (!match || !piece) return null;
  let nearest = null;
  for (const row of match.sites || []) {
    if (!row) continue;
    const d2 = squaredDistance(piece, row);
    if (nearest === null || d2 < nearest) nearest = d2;
  }
  if (nearest === null) return null;
  const pad = movementBand(nearest) + DEDUPE_PAD_CELLS;
  return pad * pad;
}

// The order word, read off the piece. Only the two fields the executor branches on travel with it.
export function orderOf(piece) {
  const order = piece && piece.order;
  if (!order || typeof order !== "object") return null;
  if (!Number.isInteger(order.mode)) return null;
  return order;
}

// Stamp an order. `mode` is the high byte (0x100 / 0x200 / 0x400 / 0x80 combined); `site` is the
// target site id, or the site the unit is standing on when the mode bits are dropped (3744-3745,
// 3781-3788). `unit` names the chase partner when ORDER_UNIT is set (3766, 3772).
export function stampOrder(piece, mode, site, unit = null) {
  if (!piece) return null;
  const record = { mode: Number(mode) & 0x7ff, site: Number(site) };
  if (unit !== null && unit !== undefined) record.unit = unit;
  piece.order = record;
  return record;
}

function pieceOnSite(piece, site) {
  return Boolean(piece && site) &&
    wrapX(Number(piece.x)) === wrapX(Number(site.x)) && Number(piece.y) === Number(site.y);
}

// 3834-3846: the duplicate-suppression scan. Before a piece is sent to a neutral site the exe walks
// ALL 100 slots for a friendly whose order word matches this site - `(order & 0x2ff) == (site|0x200)`
// (3842) - inside `(band + 10)²` of the site. 3846 returns: no second unit goes.
//
// Two things the mask does, both graded:
//   * bits 0x400 and 0x100 are OUTSIDE 0x2ff, so a unit under way and a unit ANSWERING the site do
//     not match - only a march order does. (A 0x300 unit matches: 0x300 & 0x2ff == 0x200.)
//   * the pad is the ACTING piece's own proximity band (dedupeRadius, above), because 3834 reads
//     `local_c >> 8` out of the piece's position word (3715) and nothing in the scan reads a site
//     record. The mask compare and the pad compare are the SAME predicate at exe 3842: the order
//     word match and the distance test are one `if`, so the port keeps them in one holder test
//     rather than writing them as two independent rules.
export function siteOrderHolder(match, side, site, exceptId = null, actor = null) {
  // PB-705: the pad this scan compares against is the ACTING piece's own movement band
  // (dedupeRadius, above), so a call with no actor has no distance test at all: every friendly
  // march order to the site matches regardless of where it stands, and the "no second unit" return
  // at 3846 never fires. That is a silent dedupe bypass - a caller bug, not a match state - so it
  // fails loudly instead of answering "no holder". The one call site (dispatchGates, below) passes
  // the acting piece; the medal is a node arm, not a comment.
  if (!actor) {
    throw new Error("PB705-actor: siteOrderHolder needs the acting piece; without its band the " +
      "duplicate scan has no distance test and a second unit would be dispatched silently");
  }
  if (!match || !site) return null;
  const limit = dedupeRadius(match, actor);
  if (limit === null) return null;
  for (const row of match.pieces || []) {
    if (!row || row.side !== side || row.domain !== "land" || layerOf(row) === "air") continue;
    if (exceptId !== null && row.id === exceptId) continue;
    const order = orderOf(row);
    if (!order) continue;
    if ((order.mode & ORDER_SITE_MASK) !== ORDER_MARCH) continue;
    if (Number(order.site) !== Number(site.id)) continue;
    if (squaredDistance(row, site) > limit) continue;
    return row;
  }
  return null;
}

// 1701: `(local_e & 0x400) == 0 || 0x31 < piece[0x89e]`. A MOVING unit is re-taskable only above
// 49; an idle unit is judged with no strength test at all - the cap is on diverting, not on sending.
// PORT DECISION: the port's own "moving" is the `path` the movement module writes (issueOrder), and
// the exe's 0x400 is that same fact in a bit, so either one makes the unit a mover here.
export function diversionAllowed(piece) {
  const order = orderOf(piece);
  const moving = hasPath(piece) || Boolean(order && (order.mode & ORDER_MOVING) !== 0);
  if (!moving) return true;
  return Number(piece.strength) > DIVERT_STRENGTH;
}

// The gate in front of a dispatch, in the exe's order (3829-3846):
//   3829  an own site never takes the test (`(byte & 0xc0) != 0xe942`), and a piece already ordered
//         to that exact site is skipped before the scan runs (`local_6 != (local_c & 0xff | 0x200)`);
//   3831  a NEUTRAL site whose subtype is not 5 refuses a mover under 61 (a facility is exempt);
//   3842  the duplicate scan; return means no dispatch, and no verb is spent (the exe returns from
//         the executor before `execute_movement`, 3862).
// The enemy branch's `0xe78c <= 0xe2bc` pair (3851-3853) is a per-site byte pair with no decoded
// meaning and no port field: it stays UNVERIFIED (GROUNDWORK.md §8) and is not modelled here. The
// 0x2ff scan below is the mirror the port can grade.
export function dispatchGates(match, side, piece, site, options = {}) {
  if (!site || !piece) return { ok: false, reason: "no site or no piece" };
  if (!diversionAllowed(piece)) {
    return { ok: false, reason: "PB695-divert: strength " + Number(piece.strength) +
      " is not above " + DIVERT_STRENGTH + " and the unit is under way (1701)" };
  }
  if (site.owner !== side) {
    if (isNeutralSite(site) && siteTypeOf(site) !== FACILITY_SUBTYPE &&
        Number(piece.strength) < NEUTRAL_STRENGTH_FLOOR) {
      return { ok: false, reason: "PB695-floor: strength " + Number(piece.strength) +
        " is under " + NEUTRAL_STRENGTH_FLOOR + " at a neutral non-facility site (3831)" };
    }
    const holder = siteOrderHolder(match, side, site, options.exceptId ?? piece.id, piece);
    if (holder) {
      return { ok: false, reason: "PB695-dedupe: a friendly already carries a march order to this " +
        "site inside (band + 10)² (3842-3846)", holder: holder.id };
    }
  }
  return { ok: true };
}

// 3829 compares the POSITION word's low byte with the target - and that word is
// FUN_188b_0bd4's CONCAT11(band, nearestSiteId) (see dedupeRadius above), so the exe's
// "current_site" is the site the unit is STANDING AT (its nearest site), not the site named in its
// order. The port therefore reads the same field: nearestSite(piece).
function nearestSiteOf(match, cell) {
  let best = null;
  let bestD = Infinity;
  for (const row of match.sites || []) {
    if (!row) continue;
    const d2 = squaredDistance(cell, row);
    if (d2 < bestD) { bestD = d2; best = row; }
  }
  return best;
}

// PB-701: the defence candidate set's admission test, in the exe's order:
//   1474  `(order & 0x200) == 0 || current_site == target` - a unit with no march order is free to
//         be given one; a unit already marching at a site is re-taskable only when the site it
//         STANDS AT is the target (3829's position-word compare, FUN_188b_0bd4).
//   1701  and once a unit IS moving, `0x31 < strength` - the divert cap, one copy of it, shared
//         with dispatchGates through diversionAllowed.
// An idle unit is admitted with no strength test, which is PB-695's set preserved exactly.
export function defendAdmission(match, piece, site) {
  if (!piece || !site) return { ok: false, reason: "PB701-admit: no piece or no site" };
  const order = orderOf(piece);
  const moving = hasPath(piece) || Boolean(order && (order.mode & ORDER_MOVING) !== 0);
  if (!moving) return { ok: true };
  // 3829 skips a piece whose order word already names this site before its scan runs. The defence
  // dispatch reads the same precondition: a unit answering this site (0x100) or already marching at
  // it (0x200) is on its way, so dispatching it again is a duplicate that would cost a verb a round
  // (measured: the two 0x500 defenders re-sent every round starved PB-679's facility tail).
  if (order && Number(order.site) === Number(site.id) &&
      (order.mode & (ORDER_MARCH | ORDER_REINFORCE)) !== 0) {
    return { ok: false, reason: "PB701-dup: the unit's order already names this site (3829)" };
  }
  const standing = nearestSiteOf(match, piece);
  if (order && (order.mode & ORDER_MARCH) !== 0 &&
      (!standing || Number(standing.id) !== Number(site.id))) {
    return { ok: false, reason: "PB701-admit1474: the unit carries a march order and stands at " +
      (standing ? Number(standing.id) : "no site") + ", not this one (1474)" };
  }
  if (!diversionAllowed(piece)) {
    return { ok: false, reason: "PB695-divert: strength " + Number(piece.strength) +
      " is not above " + DIVERT_STRENGTH + " and the unit is under way (1701)" };
  }
  return { ok: true };
}

// ai_command_process @ 107e:4616 (3683-3868) reduced to the arms the port can act on. It runs per
// own land piece in slot order, on the order word as it stands when the turn begins.
//
//   3741-3745  0x400: on the ordered target (`(char)local_c == (char)local_6`, `local_c>>8 < 6`)
//              and at strength exactly 100, the word collapses to the bare site id and the arm
//              returns. A strength-60 unit that arrives does NOT clear its mode word.
//   3765-3778  0x200: bit 0x80 clear - a site target; ours, or a fresh destination, re-targets.
//              bit 0x80 set - the target is a UNIT slot; if that slot is now empty the order is
//              zeroed (3773) and the piece re-paths only at strength under 0x50 (3775).
//   3780-3797  0x100: the piece re-targets to the site when it is enemy-owned (3790), when the
//              site's score is positive (3791), or - carrying another order - when the score gap
//              between where it stands and the target is under 6 (3792-3793). The mode bits drop
//              when it has no order on file (3781-3784) or when it stands on the target (3785-3788).
//
// `local_c>>8 < 6` / `< 3` are row bounds on a cell word the port does not carry; the port reads the
// same arrival as "standing on the ordered site", which is what the equality half of the test
// already says. Disclosed, not silently dropped.
export function aiCommandProcess(match, side, piece, events = []) {
  if (!match || !piece || piece.side !== side || piece.domain !== "land" || layerOf(piece) === "air") return null;
  const order = orderOf(piece);
  if (!order) return null;
  const site = Number.isFinite(Number(order.site)) ? siteById(match, order.site) : null;
  // 3710-3714's `local_4`: no order on file and not marked by the garrison hold this pass.
  const idle = !hasPath(piece) && piece.garrisonPin !== true;

  if ((order.mode & ORDER_MOVING) !== 0) {
    if (site && pieceOnSite(piece, site) && Number(piece.strength) === ARRIVAL_STRENGTH) {
      stampOrder(piece, 0, site.id); // 3744-3745: the word collapses to the bare site id
      events.push({ type: "bot_order_collapsed", side, pieceId: piece.id, siteId: site.id,
        arm: "moving", strength: Number(piece.strength) });
      return { arm: "moving-arrived", site: site.id };
    }
    return { arm: "moving" };
  }

  if ((order.mode & ORDER_MARCH) !== 0) {
    if ((order.mode & ORDER_UNIT) !== 0) {
      const partner = (match.pieces || []).find((row) => row && row.id === order.unit);
      if (!partner) {
        stampOrder(piece, 0, order.site); // 3773: the order word is zeroed
        const repath = Number(piece.strength) < CHASE_REPATH_BELOW; // 3775
        events.push({ type: "bot_order_cleared", side, pieceId: piece.id, arm: "chase-gone",
          strength: Number(piece.strength), repath });
        return { arm: "chase-gone", repath };
      }
      return { arm: "chase" };
    }
    return { arm: "marched" };
  }

  if ((order.mode & ORDER_REINFORCE) !== 0) {
    const target = site || null;
    if (idle || (target && pieceOnSite(piece, target))) {
      stampOrder(piece, 0, order.site); // 3781-3788: the mode bits drop
    }
    if (target) {
      const stand = siteOnCell(match, piece.x, piece.y);
      const standScore = stand ? siteThreat(match, stand) : 0;
      const targetScore = siteThreat(match, target);
      const enemy = target.owner === opposite(side);
      const gapUnderSix = Boolean(stand) && (standScore - targetScore) < 6; // 3792
      const aimed = piece.orderCell &&
        wrapX(Number(piece.orderCell.x)) === wrapX(Number(target.x)) &&
        Number(piece.orderCell.y) === Number(target.y);
      if ((enemy || targetScore > 0 || gapUnderSix) && !aimed && !pieceOnSite(piece, target)) {
        let result = null;
        try {
          result = issueOrder(match, side, piece.id, target.x, target.y);
        } catch (err) {
          result = null;
        }
        if (result && result.ok && Array.isArray(result.path) && result.path.length > 0) {
          stampOrder(piece, ORDER_REINFORCE, target.id);
          events.push({ type: "bot_retarget", side, pieceId: piece.id, siteId: target.id,
            to: { x: Number(target.x), y: Number(target.y) }, path: result.path,
            enemy, score: targetScore });
          return { arm: "reinforce-retarget", site: target.id };
        }
        events.push(note(side, piece.id, (result && result.error) || "no route to the answered site"));
      }
    }
    return { arm: "reinforce" };
  }

  return null;
}

// ---- PB-788: 0bd6's air dispatch (FUN_107e_1bec + FUN_107e_22ee) ------------------------------
//
// The literal (decompiled.c md5 547f99f9…, FUN_107e_1bec @ 107e:1bec, 1843-1947):
//   1843-1849  collect our READY air slots: `(byte[0x1364+i] & 0xc8) == (0xe942 | 8)`, bound 0x1e;
//   1851-1869  score our sites 0..0x3f into 0xc706: `-char[0xea6e]` when that site's own score is
//              negative, then +5 per ENEMY plane and -5 per own plane at a NON-ZERO distance;
//   1871-1905  pick the best own site at movement cost 0 with an air berth free (`0xe78c >> 2`),
//              highest score wins and a negative score is clamped to 0;
//   1906-1945  per collected plane: no home site (`0x1382 < 0x80`) or no candidate -> 22ee(slot, 2);
//              else strike through 22ee when the best score is under 0x14, or less than 0x14 better
//              than the plane's own site, or the two sites are within 0x41 (a SQUARED distance);
//              the leftover arm LAUNCHES: verb 6, `render_sprite(6, slot|0x80, 0xff, x, y)`, which
//              is `1ac5:09c4` - it writes x/y and the site, then adds 8 to the unready nibble
//              (8551-8567).
//   1bec returns 1 the moment ONE order is queued and 0 when none was, so its caller (0bd6, 1197)
//   spends at most one `local_c` slot per pass and can never cross the three-action cap.
//
// PORT MAPPING, named because the exe's tables are not the port's:
//   * the 30-slot air table is the port's aircraft PIECES (`air.isAircraft`): ready ones are swept in
//     `match.pieces` order and the sweep STOPS at 0x1e, which is the same bound, so a 31st ready
//     plane is not in the table and is never looked at;
//   * `0xea6e` is `siteThreat` (FUN_107e_0fa4, AI.md §1); `0xc706` is computed here, not stored;
//   * the `0x40` score bound is applied to the port's NAMED site order - `match.sites` minus docks,
//     because a dock is not a record in the original's table (PB-320);
//   * verb 6 is `air.transferPlane` (FUN_1ac5_09c4 itself; PB-526 measured the 8-round charge and
//     the x/y + berth writes), and verb 7 is `air.sendMission("strike")`, which carries the
//     interceptor scan (FUN_1ac5_1206) and the dogfight;
//   * 22ee's target pick is ported REDUCED and said so on the card: the enemy side test, the
//     pending-order test, the restricted circle (0xc704), the strength base (kind nibble < 5) versus
//     0x42, the interceptor term (`local_12 >> 1`) and the two admission draws. NOT ported: the
//     0x836/0x1996 sight byte, `modify_movement_cost`, the site-contempt branch and the
//     kind-8+/7 threshold limbs - the port carries no field for either, so this port takes the
//     strength base and the draws.
export const AIR_TABLE_SLOTS = 0x1e;      // 1843-1849: the air table's 30 slots
export const AIR_SITE_RECORDS = 0x40;     // 1851: sites 0..0x3f score, 0x40.. never do
export const AIR_PLANE_BONUS = 5;         // 1862 / 1866: +5 an enemy plane, -5 an own one
export const AIR_STRIKE_GAP = 0x14;       // 1921: strike unless the best site is 20 better
export const AIR_STRIKE_NEAR = 0x41;      // 1927: ... or the two sites are within 8 cells

function isDockSite(site) {
  const kind = String(site && site.kind);
  return kind === "dock" || kind === "docks";
}

// 1851-1869: the per-site score row, for the sites the exe scores at all (own, index under 0x40,
// and a NEGATIVE 0xea6e - a site the defence pass already calls threatened).
export function airSiteScores(match, side) {
  const rows = [];
  const planes = (match.pieces || []).filter((piece) => piece && isAircraft(piece));
  let index = -1;
  for (const site of match.sites || []) {
    if (!site) continue;
    if (isDockSite(site)) continue;
    index += 1;
    if (index >= AIR_SITE_RECORDS) break;
    if (site.owner !== side) continue;
    const threat = siteThreat(match, site, side);
    if (!(threat < 0)) continue;
    let score = -threat;
    for (const plane of planes) {
      // 1863: `calculate_distance(...) != 0` - a plane standing ON the site does not count.
      if (squaredDistance(site, plane) === 0) continue;
      score += plane.side === side ? -AIR_PLANE_BONUS : AIR_PLANE_BONUS;
    }
    rows.push({ site, index, threat, score });
  }
  return rows;
}

// `0xe78c >> 2` is the site's air berth count in the exe; the port carries no such byte, so the read
// is an optional field and ABSENT means "no gate" - never a number this file invented.
function siteAirBerths(site) {
  const raw = Number(site && site.berths);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : Infinity;
}

// `0x1382`: the site a plane is based at, with the 0x80 flag stripped. In the port a plane is based
// where it stands, and only a friendly city/base/capital/carrier is a berth; a carrier is a piece,
// not a site record, so a carrier-based plane answers null - which is the exe's `local_8 < 0x80` arm.
export function airHomeSite(match, side, plane) {
  if (!plane) return null;
  const x = Number(plane.x);
  const y = Number(plane.y);
  const site = (match.sites || []).find((entry) => entry && Number(entry.x) === x && Number(entry.y) === y);
  if (!site || site.owner !== side || !isAirStrip(site.kind)) return null;
  return site;
}

// 1871-1905: the best own site - cost 0, berth free, highest clamped score. `local_a` starts at 0 and
// only a score ABOVE it becomes the candidate, so a site that scored nothing can never be picked.
function airBestSite(match, side, rows) {
  let best = null;
  let bestScore = 0;
  for (const row of rows) {
    // 1877-1880 `calculate_movement_cost(&x,&y,5,0,0) == 0`: the port has no terrain cost for a site
    // it already owns, and an own site's cell is own ground, so the cost is zero by construction.
    if (row.threat < -10) {
      // 1881-1892: a hard-threatened site must still have an air berth free.
      const based = (match.pieces || []).filter((piece) => piece && isAircraft(piece)
        && piece.side === side && airHomeSite(match, side, piece) === row.site).length;
      if (siteAirBerths(row.site) < based + 1) continue;
    }
    const score = row.score < 0 ? 0 : row.score; // 1887-1888: `if (char[0xc706] < 0) -> 0`
    if (bestScore < score) {
      best = { site: row.site, index: row.index, threat: row.threat, score };
      bestScore = score;
    }
  }
  return best ? { ...best, bestScore } : null;
}

// FUN_2724_006f is the exe's general RNG; the port keeps no general stream, so 22ee's admission draws
// come off their own per-match stream - the same shape air.mjs and nukes.mjs use for theirs. The
// exe's extra draws inside branches are not reproduced: this port takes the two admission draws.
function airDrawFor(match, base) {
  if (!match.botAirRng || typeof match.botAirRng !== "object") match.botAirRng = {};
  const box = match.botAirRng;
  if (!Number.isInteger(box.state)) {
    box.state = seedOf("botair:" + String(matchSeedOf(match) ?? "")) >>> 0;
  }
  const step = draw(box.state);
  box.state = step.state;
  return Math.floor(step.value * base);
}

// `0xc46 & 7`: the exe's pending-order bits. The port's word carries its mode in 0x80/0x100/0x200/
// 0x400 and never packs an id into the low byte (see the ORDER_* block above), so "this unit has a
// pending order" is the word's presence plus a live path - the same set the exe means, in this
// port's encoding.
function pendingOrder(unit) {
  if (!unit) return false;
  const order = unit.order;
  if (order && Number.isFinite(Number(order.mode)) && Number(order.mode) !== 0) return true;
  return hasPath(unit);
}

// FUN_107e_22ee, reduced: pick the enemy unit the strike goes to and admit it, then queue verb 7.
// Order of the exe's own tests is kept: the enemy side, the pending order, the restricted circle,
// the score, then the two rolls. A candidate that fails any of them falls through to the NEXT one.
function airStrike(match, side, plane, kindArg, events) {
  // `0xc704` is config, and this port's config is era-keyed - so the read throws on a match carrying
  // no era. A bot pass must not be the place that throws: a synthetic match (t032's ring fixture is
  // one) carries no era and no circle either, and `airCircle`'s own no-gate meaning is 0. An UNKNOWN
  // era still throws, because that is a malformed room and not a fixture.
  const circle = match.era === undefined || match.era === null ? 0 : restrictedReach(match);
  const limit = circle > 0 ? circle * circle : 0;
  const round = Number(match.round) || 0;
  const localC = Math.max(1, Math.floor(Number(kindArg) || 1));
  for (const unit of match.pieces || []) {
    if (!unit || unit.side === side) continue;
    // The exe's scan is the 100-record UNIT table (0x906); aircraft live in the 30-slot air table.
    if (isAircraft(unit)) continue;
    if (!pendingOrder(unit)) continue;
    const d2 = squaredDistance(plane, unit);
    if (circle > 0 && d2 > limit) continue;
    const nibble = typeNibbleOf(unit.kind);
    // FUN_1ac5_1206 seeded 0x65: their nearest plane to the TARGET, or 101 when nothing is closer.
    const interceptor = nearestInterceptor(match, side, { x: Number(unit.x), y: Number(unit.y) }, round);
    const localE = interceptor ? interceptor.d2 : 101;
    // `modify_movement_cost` is not ported (no terrain cost field in this port): the term is 0.
    const strength = Math.max(0, Math.floor(Number(unit.strength) || 0));
    const base = nibble < 5 ? strength : 0x42;
    const score = base - 3 * 0 + (localE >> 1);
    if (!(score > 0)) continue;
    if (!(airDrawFor(match, 256) < score)) continue;
    if (!(airDrawFor(match, 8) < localC)) continue;
    // PB-796 (frodo 16126 item 3): `from` is read BEFORE the mission call. A strike does not move the
    // plane today, but reading it here keeps the line honest if that ever changes.
    const origin = { x: Number(plane.x), y: Number(plane.y) };
    const result = sendMission(match, side, plane.id, "strike", { x: Number(unit.x), y: Number(unit.y) });
    if (result && result.ok) {
      for (const event of result.events || []) events.push(event);
      // PB-796: the strike ACCEPT site's witness. The lobby prints it in the buy/order loop; it is a
      // local witness event and never enters a seat's frame.
      events.push({ type: "bot_air", side, pieceId: plane.id, verb: "strike", from: origin, to: { x: Number(unit.x), y: Number(unit.y) } });
      return true;
    }
    // A refused mission (no oil, out of the restricted circle this port recomputes, an inactive
    // plane) is not an admission: the exe's queue would have taken it, so the refusal costs nothing
    // and the sweep moves to the next candidate.
    events.push(note(side, plane.id, (result && result.error) || "the strike was refused"));
  }
  return false;
}

// FUN_107e_1bec. Returns the number of actions it spent: 1 when one order was queued, else 0 - the
// exe's `return 1` on the first accepted queue and `return 0` at the end.
export function airDispatch(match, side, events = []) {
  if (!match || !Array.isArray(match.pieces)) return 0;
  const round = Number(match.round) || 0;
  const ready = [];
  for (const piece of match.pieces) {
    if (!piece || piece.side !== side || !isAircraft(piece)) continue;
    if (inactiveRounds(piece, round) > 0) continue;
    ready.push(piece);
    if (ready.length >= AIR_TABLE_SLOTS) break; // 1843-1849: the 30-slot bound
  }
  if (!ready.length) return 0;
  const rows = airSiteScores(match, side);
  const best = airBestSite(match, side, rows);
  const homeScoreOf = (home) => {
    const row = rows.find((entry) => entry.site === home);
    return row ? row.score : 0;
  };
  for (const plane of ready) {
    const home = airHomeSite(match, side, plane);
    if (!home || !best) {
      // 1909-1915: no home site or no candidate site -> 22ee(slot, 2).
      if (airStrike(match, side, plane, 2, events)) return 1;
      continue;
    }
    const homeScore = homeScoreOf(home);
    // 1921-1932. `0x41` is a SQUARED distance (calculate_distance's return), i.e. under 8 cells.
    const near = squaredDistance(best.site, home) < AIR_STRIKE_NEAR;
    if (best.bestScore < AIR_STRIKE_GAP || best.bestScore - homeScore < AIR_STRIKE_GAP || near) {
      const kindArg = home.threat < 0 ? Math.floor(-home.threat / 10) + 1 : 2;
      if (airStrike(match, side, plane, kindArg, events)) return 1;
      continue;
    }
    // 1936-1941: verb 6 - the launch/retarget to the best site's own cell, which is
    // `transferPlane`: x/y written, the berth written, and the unready nibble +8 (air.transferRounds).
    // PB-796 (frodo 16126 item 3): verb 6 WRITES the plane's x/y and berth, so `from` is captured
    // before the call - reading it after would print the destination as the origin too.
    const from = { x: Number(plane.x), y: Number(plane.y) };
    const launched = transferPlane(match, side, plane.id, { x: best.site.x, y: best.site.y });
    if (launched && launched.ok) {
      for (const event of launched.events || []) events.push(event);
      // PB-796: the launch ACCEPT site's witness, printed by the lobby next to the buy/order lines.
      events.push({ type: "bot_air", side, pieceId: plane.id, verb: "transfer", from, to: { x: Number(best.site.x), y: Number(best.site.y) } });
      return 1;
    }
  }
  return 0;
}

// ---- PB-806: 0bd6's TAIL air order (FUN_107e_1ede) --------------------------------------------
//
// The site loop is not the last place 0bd6 flies from. When the loop leaves with the pass's air latch
// (bVar2) still clear and the counter under three, the TAIL asks 1ede for one strike
// (decompiled.c md5 547f99f9, 1241-1245; the next row is 1246-1248):
//
//   1241-1242  if (film_mode == 0 && local_c < 3) && (!bVar2 && (iVar4 = FUN_107e_1ede(), iVar4 != 0))
//   1243         *(int *)0x3e87 += (uint)*(byte *)0xf0ca * 0x3c;   /* the AI's think-time budget */
//   1244         local_c = local_c + 1;
//
// and FUN_107e_1ede itself (1954-1971; the scan is 1961-1970) is a SCAN, not a site pass:
//
//   local_6 = 0;
//   while (true) {
//     if (0x1d < local_6) return 0;                                  /* 1963: 30 slots        */
//     if (((byte[0x1364 + local_6] & 200) == (*(uint *)0xe942 | 8))  /* 1966-67: OUR side, RDY */
//         && (iVar1 = FUN_107e_22ee(local_6, 2), iVar1 == 0xff)) break;
//     local_6 = local_6 + 1;
//   }
//   return 1;
//
// 200/0xc8 keeps the owner bits (0x40/0x80) and the ready bit (0x08); `0xe942 | 8` is this turn's
// side with the ready bit set - the same selector 1bec uses at 1843-1849. The mode argument is 2, not
// 1: 22ee's `param_2` is the limb handed to the SECOND admission draw (`(bVar5 & 7) < local_c`), so
// mode 1 admits a 0 roll only and mode 2 admits 0 or 1. 22ee returns 0xff exactly when the order was
// queued (`render_sprite(7, ...) == 0`), so the scan CONTINUES past every slot that declined and
// returns 1 on the first that flew: one air action, and no second tail ask exists.
//
// The 0xff contract, stated because it is the one thing 1ede's return means: 0xff = the strike is
// queued = 1ede returns 1 = the caller spends 1244's action. Any other return = 1ede keeps scanning
// and, at 1964, returns 0 with nothing filed - a decline is SILENT, and it leaves the facility tail's
// own row as the only thing the pass can still add.
//
// PORT DECISION (PB-806, PM 16328 item 4): both lines below are ACCEPTED as not-ported, with a ledger
// row (docs/re/UNVERIFIED_LEDGER.md, regenerated with tools/pb719-ledger.py), not a silent delta:
//   * 1243's think-time spend (`0x3e87 += 0xf0ca * 0x3c`, 0xf0ca being the level table's own byte at
//     0xfe) - this port has no think-time model; the same accumulator is spent at 105-123 per pass
//     and 12374 per film frame, so it is a tempo device, not an order;
//   * 1240's film_mode (0x1478) is the replay flag and is 0 in a live room - the standing treatment
//     this file already states in garrisonPin();
// DISCLOSED MAPPING (not a port decision): the exe's slot index spans BOTH sides' records, and the
// port sweeps only its own ready planes (the same disclosed mapping 1bec carries: `match.pieces`
// order, bound 0x1e).
export const AIR_TAIL_MODE = 2;           // 1967: FUN_107e_22ee(local_6, 2)

// FUN_107e_1ede. Returns the actions it spent: 1 when one strike was queued (0xff), else 0.
export function airTailDispatch(match, side, events = []) {
  if (!match || !Array.isArray(match.pieces)) return 0;
  const round = Number(match.round) || 0;
  let slots = 0;
  for (const piece of match.pieces) {
    if (!piece || piece.side !== side || !isAircraft(piece)) continue;
    // 1966: `0x1364 & 0xc8` needs bit 3 set - an aircraft still charging its last flight is not in
    // the scan at all.
    if (inactiveRounds(piece, round) > 0) continue;
    slots += 1;
    if (slots > AIR_TABLE_SLOTS) break; // 1963: `0x1d < local_6` -> return 0
    const before = events.length;
    if (airStrike(match, side, piece, AIR_TAIL_MODE, events)) {
      // PB-801's loop/tail split reads this mark. The printed service line is untouched: the arm is
      // a witness field on the event, never part of airLine().
      for (let index = before; index < events.length; index += 1) {
        if (events[index] && events[index].type === "bot_air") events[index].arm = "tail";
      }
      return 1;
    }
    // A refusal is a witness row too, so the arm's own attempts are marked: the strip below keeps the
    // loop-only notes apart from the tail's when the two are compared.
    for (let index = before; index < events.length; index += 1) {
      if (events[index] && events[index].type === "bot_skip") events[index].arm = "tail";
    }
  }
  return 0;
}

// PB-796: the exact service-log line for ONE accepted bot air order (frodo 16126 item 5). Exported so
// the node leg grades the string, and the lobby prints it verbatim next to the buy/order lines. The
// event is the witness `bot_air` the two accept sites below emit; only strike and transfer exist in
// this port, so those are the only two verbs the line can carry.
//   bot <room> rN air <strike|transfer> <planeId> from x,y to x,y
export function airLine(roomId, round, event) {
  const verb = String((event && event.verb) || "strike");
  const cell = (point) => (point && Number.isInteger(Number(point.x)) && Number.isInteger(Number(point.y))
    ? Number(point.x) + "," + Number(point.y)
    : "?,?");
  const from = event && event.from ? event.from : null;
  const to = event && event.to ? event.to : null;
  return `bot ${roomId} r${Number(round) || 0} air ${verb} ${event ? event.pieceId : ""} from ${cell(from)} to ${cell(to)}`;
}

function kindByteOf(piece) {
  const name = piece && piece.transport === true ? "transport" : piece && piece.kind;
  const code = Number(combatRules().damageKind[String(name)]);
  return Number.isInteger(code) ? code : 0;
}

// PB-611: `options.setup` is the COLD WAR's pass - a buying window, not a turn. 2023 places no
// opening pieces (match.mjs's openingPieces), so the computer's only setup army is what it buys
// here; the port skipped the whole pass at peace (T-035) and handed an empty seat to whoever took
// the far side over. The buy below is the only action a setup pass may take: there is no round to
// consume a destination, so no dispatch (T-035's own reason), and no defence march either.
export function ordersFor(match, side, options = {}) {
  const setupOnly = Boolean(options && options.setup === true);
  const events = [];
  if (!match || !SIDES.has(side)) return events;
  if (!Array.isArray(match.pieces)) return events;
  if (match.over) return events;

  if (seatKind(match, side) === "human") {
    events.push({ type: "bot_skip", side, reason: "seat is human; the caller sends its orders" });
    return events;
  }

  const foe = opposite(side);
  const capital = match.capitals && match.capitals[foe];
  if (!capital || !Number.isInteger(capital.x) || !Number.isInteger(capital.y)) return events;

  // T-032 B2: the turn hook is gated on 1 < 0x1a0. Level 1 is not a slow opponent, it is the
  // practice opponent that never acts: no orders, no buys, one note so the room can say why.
  const level = botLevel(match);
  // 0xe94c is seeded ONCE, in the new-game setup routine FUN_20b1_01b6, and never on a turn
  // boundary. Callers: that routine's only caller is main_game_loop (decompiled.c 23), inside the
  // setup branch; the play loop it hands off to is FUN_1000_01da(7) (26-28), which drives 0bd6 and
  // the army pass every turn and never touches 0xe94c. So the pool is match-long: it is seeded at
  // setup (0x1a0*2 - 4 for 1 < 0x1a0 -> 0/2/4/6 at levels 2-5, never at level 1) and only ever
  // spent, by a repeat dispatch (3415) or by the buy (1650). It lives on the match so it survives
  // the turn, unlike the pass budget above, which is local to one 0bd6 call.
  if (!match.botRepeatPool || typeof match.botRepeatPool !== "object") match.botRepeatPool = {};
  if (!Number.isInteger(match.botRepeatPool[side])) {
    match.botRepeatPool[side] = dispatchRepeatPool(level);
  }
  if (!entersAiPass(level)) {
    events.push({ type: "bot_skip", side, level, reason: "level 1 stands still: the AI pass is gated on 1 < 0x1a0" });
    return events;
  }

  // PB-797 (PM 16134 item 1): the floor ends BUYING, not the pass - 3bd0's return at :3266 is
  // `return local_4`, the buy count 0bd6:1218 charges back into `local_c`, never a return from
  // 0bd6 itself. So a seat under its era floor buys nothing this pass and still defends, flies
  // and marches: the defence below, facilityPass, garrisonPin, airDispatch, the army buy loop and
  // the dispatch loop all still run, and the only floor left in the pass is the per-buy read
  // (`buysFloored` at both purchase sites). A unit already under orders keeps moving either way:
  // this routine only ISSUES orders and the tick's advance step walks every path (PB-481 arm (iv),
  // unchanged).
  const floor = botCashFloor(match, side);
  const billions = botCashBillions(match, side);
  // `null` is a hand-built fixture with no cash row: not a broke admiral, so not floored.
  const buysFloored = () => {
    const now = botCashBillions(match, side);
    return now !== null && now < botCashFloor(match, side);
  };
  if (buysFloored()) {
    events.push({
      type: "bot_skip",
      side,
      floor,
      billions,
      round: Number(match.round) || 0,
      buysFloored: true,
      reason: "pb797: " + billions + "b is under this era's " + floor + "b floor, so this pass buys "
        + "nothing (:3266 returns local_4, the buy count - the pass itself runs)",
    });
  }

  const mine = match.pieces.filter((piece) => piece && piece.side === side);
  // A site of ours under attack is answered before the march, and answered by a unit the march
  // then leaves alone (that is what the original's per-site pass does: 0bd6, decompiled.c 1186-1213).
  const threatened = threatenedSites(match, side);
  // 0bd6 allows THREE successful actions a pass at every level: `local_c` is one shared counter,
  // read against 3 at nine places (1194, 1197, 1208, 1211, 1217, 1241, 1246, 1249, 1253) and
  // incremented at 1188, 1192, 1195, 1199, 1209, 1213, 1218, 1222, 1226, 1244, 1247, 1251 (+3),
  // 1254 and 1265; the combat tail is gated at 4 (1220, 1224, 1228, 1256, `4 - local_c` at
  // 1257/1262/1264). Nothing in 1126-1268 reads 0xe94c or 0x1a0.
  const budget = spareActionPassCap();
  // 0xe94c for this turn: set only when 1 < 0x1a0 (decompiled.c 13231-13232, 15157-15158), so a
  // level-1 seat never even sets it. It is how many army dispatches may repeat a destination cell
  // before that cell is recorded and struck out of the candidate table (3392-3400, 3410-3412), not
  // the pass allowance above. The two compose: 1216-1218 enters the army pass only while
  // `local_c < 3` and hands it `3 - local_c`, so a cell can take at most
  // min(1 + 0xe94c, 3 - spent) dispatches in one turn, not 1 + 0xe94c.
  // This turn reads the match's pool, not a fresh one: 0xe94c is written only at setup (13232 /
  // 15158) and spent at 3415 and 1650, so a turn that starts with two repeats left starts the next
  // turn with whatever it did not spend. The pass allowance is separate and is rebuilt every turn.
  const repeat = { pool: match.botRepeatPool[side], recorded: new Set() };
  const syncRepeatPool = () => { match.botRepeatPool[side] = repeat.pool; };
  let spent = 0;
  // 1185-1189: the buy, INSIDE the site loop. This is the purchase PB-671 hoisted to the pass head
  // so the port could keep its pre-loop anchor; PB-807 moves it back onto the byte's own beat.
  //   decompiled.c 1183 `if (local_6 == 0xff) goto LAB_107e_0d8e`       - no site left, leave the loop
  //   1184 `*(byte *)(local_6 + 0xeb78) |= 1`                           - mark this site visited
  //   1185-1189 the defender buy AT that site, once per pass (local_a)
  //   1190-1193 the land dispatch to it, score still < 0
  // So a pass in which no own site scores negative never reaches the buy at all: it leaves at 1183.
  // The purchase also spends one of the three actions and a repeat where one is left (1649-1651), and
  // PB-797's era floor is a buy gate, so a floored seat does not call it.
  //
  // ONE pass still buys at the head and it is not 0bd6's: the SETUP pass (options.setup). Nothing
  // below can act without a round - defendSites would dispatch a unit at a round that never comes -
  // and the core's own setup purchase is what puts a red piece on a 2023 board (p.31's cold war is
  // the window in which both sides buy). It is flagged in its own event below, so no live row can
  // mistake it for 1185.
  if (setupOnly && spent < budget && !buysFloored()
    && botBuy(match, side, events, threatened.length ? threatened[0].site : null, level)) {
    spent += 1;
    spendRepeat(repeat);
    syncRepeatPool();
  }
  // A setup pass ends at the buy. Nothing below can act without a round: defendSites dispatches a
  // unit (a destination that would pile up against a round that never comes) and the army pass
  // marches. The purchase itself is legal at peace - p.31's cold war is the window in which both
  // sides buy their army - and it is the only thing that puts a red piece on a 2023 board.
  if (setupOnly) return events;
  // ---- 0bd6's SITE LOOP (decompiled.c 1173-1204) ------------------------------------------------
  //
  //   do {                                                     // 1173
  //     pick the most-threatened own site not yet visited      // 1176-1182
  //     if none, goto tail                                     // 1183
  //     mark it visited;                                       // 1184
  //     buy a defender AT it, once per pass (local_a)          // 1185-1189
  //     send an existing land unit TO it, score still < 0      // 1190-1193
  //     garrison hold, while local_c < 3                       // 1194-1196
  //     air dispatch, while local_c < 3 and !bVar2             // 1197-1201
  //     if (2 < local_c || 9 < local_8) goto tail              // 1202
  //   } while (1);                                             // 1204
  //
  // The buy is inside the loop now (PB-807): 1185 sits between the 1184 visit mark and 1190's
  // dispatch, so this pass hands defendSites a hook that buys at the site the visit picked, ONCE per
  // pass (`local_a`). A pass whose own sites never score negative leaves at 1183 and buys nothing.
  // Everything else runs on the exe's beat, ONE ACTION PER VISIT: a defence that sent a unit
  // this visit counts once, the garrison hold pins once, and the air gate is asked again after every
  // action - which is the whole of PB-805. Each site is visited once (1184's mark), so no site can
  // take two bot_defend rows in a pass.
  const visited = new Set();
  const claimed = new Set();
  const pinned = new Set();             // every piece the 1194/1253 hold marked this pass
  const trace = options && options.trace && typeof options.trace === "object" ? options.trace : null;
  let visits = 0;
  let airAsked = 0;
  let airFired = 0;
  let airSpend = null;
  let garrisonReset = true;
  // 1144 sets local_8 = 0; 1202 is the exit test and 1203 is the increment, so the test reads the
  // number of COMPLETED increments: the do-while answers one more site before `9 < local_8` trips
  // (eleven answered sites for ten increments). Reachable only when eleven own sites score negative
  // in one pass; pb805_air_beat grades both limbs by name rather than assuming which one fires.
  let localEight = 0;
  let loopKind = "none";
  // 1185-1189, once per pass: `local_a` is the exe's own once-flag. The hook is called by
  // defendSites after the 1184 mark and before the 1190 dispatch, which is the byte's order.
  let boughtAtVisit = false;
  const buyAtVisit = (site) => {
    if (boughtAtVisit || spent >= budget || buysFloored()) return;
    if (botBuy(match, side, events, site, level)) {
      boughtAtVisit = true;
      spent += 1;                                                // 1188
      spendRepeat(repeat);                                       // 1649-1651
      syncRepeatPool();
    }
  };
  for (;;) {
    const before = visited.size;
    const defence = defendSites(match, side, events, threatened, 1, claimed, visited, buyAtVisit);
    if (visited.size === before) { loopKind = "no-site"; break; }   // 1183: no unvisited site left
    visits += 1;
    spent += defence.actions;
    // 1194: the garrison hold - one pin per visit, gated `local_c < 3`. 0xcae is rebuilt once per
    // PASS, so only the first call clears the mark.
    if (spent < budget) {
      const garrison = garrisonPin(match, side, events, 1, claimed, garrisonReset);
      garrisonReset = false;
      if (garrison.actions > 0) {
        spent += garrison.actions;
        for (const id of garrison.pinned) { claimed.add(id); pinned.add(id); }
      }
    }
    // 1197: the air gate, re-tested on every visit and latched by bVar2 once it fires.
    if (spent < budget && !airFired) {
      airAsked += 1;
      if (airSpend === null) airSpend = spent;
      const airActions = airDispatch(match, side, events);
      if (airActions > 0) {
        spent += airActions;
        airFired = 1;
      }
    }
    // 1202: two limbs, in the exe's order. The action limb first (it is the one every live round
    // takes), then the visit cap.
    if (spent > 2) { loopKind = "action"; break; }
    if (localEight > 9) { loopKind = "visit"; break; }
    localEight += 1;                                                // 1203
  }
  // 1183 is the only entrance to the tail: a pass in which no own site scores negative leaves the
  // loop before 1185 and before 1197, so the exe's buy at 1185 and its 1bec are never reached. PB-807
  // moved the port's buy onto that arm, so this board now buys nothing at all - the delta PB-805
  // disclosed is closed, and pb671-funded's baseline was re-derived for it (see that node's note).
  // The port also carried an off-loop air ask (PB-805-a) and it is retired: an air action outside
  // the loop is the same class of change as a march action outside the army pass, and the PB-801
  // table reads it as a port-only round. If the bot stops flying because 0xea6e's sign is a stand-in
  // for FUN_107e_0fa4's full score, that is a model gap for its own card - not a reason to move the
  // verb.

  // 1241-1245 (FUN_107e_1ede): the TAIL air order. The loop's gate is not the pass's only air beat:
  // after the loop leaves, while bVar2 is still clear and the counter is under three, the tail scans
  // the ready air slots and strikes with the first plane 22ee admits. It sits HERE, between the loop
  // and the 1253 garrison repeat, because that is where 1241 sits. PB-805 retired the port's own
  // off-loop ask; this is the exe's line, and the difference is that it is gated on the latch.
  //
  // THE BOUNDARY, because `4 - local_c` is the facility gate and NOT this one: 1241-1242 tests
  // `local_c < 3`, with 1244's increment INSIDE the accept arm, so the LAST count that flies is 2 and
  // 3 is the FIRST that does not - three skips (PM 16328 item 2: the byte wins over 16314's
  // "local_c <= 3"). `spent < budget` is that test exactly, budget being spareActionPassCap() = 3.
  // The latch is bVar2, and the exe assigns it at 1200 INSIDE the success arm (1197-1201), so a 1197
  // ask that DECLINED leaves bVar2 clear and the tail legal - `airFired`, never `airAsked`, is the
  // latch, and the PB-801 table has such passes in both eras.
  const loopLocalC = spent;
  let tailAirAsked = 0;
  let tailAirFired = 0;
  if (spent < budget && !airFired) {
    tailAirAsked = 1;
    const tailActions = airTailDispatch(match, side, events);
    if (tailActions > 0) {
      spent += tailActions;
      tailAirFired = 1;
    }
  }
  // 1253: the tail repeats the garrison hold while the counter has room: `while (local_c < 3 &&
  // 0x1478 == 0 && FUN_107e_1ace())`. The port does not model 0x1478; the hold is unconditional.
  while (spent < budget) {
    const garrison = garrisonPin(match, side, events, 1, claimed, garrisonReset);
    garrisonReset = false;
    if (!(garrison.actions > 0)) break;
    spent += garrison.actions;
    for (const id of garrison.pinned) { claimed.add(id); pinned.add(id); }
  }
  // PB-805: the loop's exit is part of the record, because AC3's discriminator is WHICH limb ran.
  //   no-site  - 1183, no unvisited negative-scoring own site: the dry-round exit, and the only one
  //              that can fire on a board with nothing to defend.
  //   action   - 1202's first limb, `2 < local_c`: the loop spent its three actions.
  //   visit    - 1202's second limb, `9 < local_8`: the site-visit cap, not the action cap.
  // PB-806: the record is the LOOP's exit, so it is captured before 1241's tail spends its slot.
  // The pass's closing counter is `trace.localC`, below.
  const loopExit = { localC: loopLocalC, visits, kind: loopKind, visitCounter: localEight };
  // PB-805 (1256-1265): the dry side's facility tail runs AFTER the site loop, so after air. The
  // slot arithmetic is unchanged from PB-671: `local_e = 4 - local_c`, this port's budget is the
  // three-action cap, so local_e is `budget - spent + 1` and the exe's own `1 < local_e` test is
  // applied inside facilityPass; the first pass takes one of those slots and hands the rest to the
  // normal pass as `3 - local_c` (1263), which is the march loop's `budget - spent` below. The gate
  // is therefore the exe's: a facility row can only appear on a round whose loop left local_c <= 2.
  const facilityActions = facilityPass(match, side, events, budget - spent + 1, claimed);
  if (facilityActions > 0) spent += facilityActions;
  if (trace) {
    trace.threatened = threatened.length;
    trace.loopExit = loopExit;
    trace.visits = visits;
    trace.airAsked = airAsked;
    trace.airFired = airFired;
    trace.airSpend = airSpend;
    trace.tailAirAsked = tailAirAsked;
    trace.tailAirFired = tailAirFired;
    trace.facilityRan = facilityActions > 0;
    trace.localC = spent;
  }
  // One focus for the whole army: a weak point of the enemy line once there is contact, the
  // capital until then.
  const focus = focusTarget(match, side, foe, capital);
  const garrisonCells = capitalCells(match, side);
  // 3385: the army pass asks the same table before a dispatch and returns on 0xff - a full board is
  // a pass with no dispatch, not a dispatch that fails. 0bd6's buy already refused at 1629, and the
  // sea targeting below is 0bd6's tail (1224), outside this routine, so it still runs.
  const armyTableFull = !hasFreeUnitSlot(match);
  if (armyTableFull) {
    events.push({
      type: "bot_skip", side,
      reason: "the army pass returns at 3385: no free unit record (FUN_1ac5_0008 == 0xff; table 8115-8133)",
    });
  }

  // PB-791: the army pass BUYS before it marches - `ai_turn_process @ 107e:3bd0` (3230-3424) is a
  // purchase loop, and 0bd6 hands it `3 - local_c` at 1216-1218, so each purchase it makes spends one
  // of the same three actions the buy and the defence above spend. One purchase per pass here (see
  // the three port decisions at armyAirBuy); the plane lands on the friendly city/base cell nearest
  // this army's focus, which is the port's stand-in for the mission queue's mustering-site pick.
  //
  // PB-794: it is a LOOP, not one purchase. `param_1` is `3 - local_c`; `local_4` (:22, incremented at
  // :186) counts the units bought and is what 0bd6:1218 adds back into the shared counter. The routine
  // returns only when it has bought `param_1` (:187), when no arm picks a kind (:117-119), or when its
  // own per-iteration cash floor refuses (:23-36). So a pass with three free slots may buy three
  // units and then have nothing left to march with, and a pass with none left marches with three -
  // the accounting the port previously got wrong in one direction only (one buy, then the march got
  // whatever was left).
  //
  // The floor is read per iteration, not once: `uVar2 = cash / 0x28` against `local_a`, where
  // `local_a` is 0x1e (30) every era but the two named rows, 10 in era 0/1918 whatever the round, and
  // 10 -> 0x14 (20) in a concealed era until that seat's own latch is set (:25-32). `botCashFloor` is
  // that same row and `botCashBillions` the same division. PB-797: this per-iteration read is the
  // ONLY floor in the pass - PB-481's pass-head guard is retired - and it is re-read after every
  // purchase (a buy that drops the bank under the floor ends the buying, not the pass: `return
  // local_4` at :3266, never `return` from 0bd6).
  if (!armyTableFull) {
    for (;;) {
      if (spent >= budget) break;
      const loopBillions = botCashBillions(match, side);
      if (loopBillions !== null && loopBillions < botCashFloor(match, side)) break;
      // 3385 is asked before every purchase in the loop, not once per pass.
      if (!hasFreeUnitSlot(match)) break;
      // The per-iteration kind pick, in the byte's order: the aircraft arm (3379-3384) is the only
      // arm this port models; when it declines, PB-817's kind-0 fallback (3389) is the concealed
      // era's own answer on a board where every arm is provably off. A plane the port wanted and
      // could not place ends the buying (3412 returns local_4), exactly as the exe's create fails.
      if (seatAirBuyGate(match, side).buy) {
        if (!armyAirBuy(match, side, events, level, focus)) break;
      } else if (!armyInfantryBuy(match, side, events, level, focus)) {
        break;
      }
      spent += 1;
      // :179-185: a purchase with no repeat left decrements 0xe94c; at zero it records the cell.
      // armyAirBuy has no cell to record (it picks its own mustering site), so the pool is spent bare.
      spendRepeat(repeat);
      syncRepeatPool();
    }
  }

  // The army marches on the player's capital. A piece already on a path keeps it; the army is
  // re-ordered only once it has arrived, so an order is not re-issued every round.
  //
  // PB-197: "already on a path" is not the same as "making progress". A unit held for more than
  // HOLD_STALL_ROUNDS rounds - the per-step counter advance() keeps - is re-planned onto a fresh
  // goal instead of reporting "moving" forever. marchOne picks the nearest free approach cell, so a
  // destination that is still held is skipped and another one is chosen.
  // 1216-1218: the army pass is entered only while `local_c < 3` and receives `3 - local_c`; the
  // routine returns on `param_1 <= local_4` at 3417-3420 and the caller adds the dispatches back
  // into the same counter (`local_c = local_c + iVar4`, 1218). So the march loop is budgeted by
  // what the buy and the defence pass left, and each dispatch it issues spends one of those.
  let armyBudget = Math.max(0, budget - spent);
  for (const piece of mine) {
    if (armyTableFull) break;
    if (armyBudget <= 0) break;
    if (piece.domain !== "land" || layerOf(piece) === "air") continue;
    if (claimed.has(piece.id)) continue;
    // PB-695: the order word is executed before any new dispatch (ai_command_process, 3683-3868) -
    // moving-arrival collapses it, a dead chase partner clears it, and an answered site is
    // re-targeted. None of those is a new dispatch, so none spends a verb (§6); a collapsed word
    // leaves the piece free for the march below, which is the exe's own fall-through.
    aiCommandProcess(match, side, piece, events);
    // 3bd0's has-acted gate: a pinned piece takes no new destination, no re-path, no combat paths
    // and no site search this pass (3710-3714, 3739-3755, 3757, 3765, 3785-3812).
    if (pinned.has(piece.id)) continue;
    if (hasPath(piece)) {
      if (Number(piece.holdRounds || 0) <= HOLD_STALL_ROUNDS) continue;
      piece.holdRounds = 0;
      piece.path = [];
      events.push({
        type: "bot_replan",
        side,
        pieceId: piece.id,
        round: Number(match.round) || 0,
        reason: "held for more than " + HOLD_STALL_ROUNDS + " rounds",
      });
    }
    // The capital's own dug-in garrison holds its cell; see holdsOwnCapital.
    if (holdsOwnCapital(match, side, piece, garrisonCells)) continue;
    const destination = marchOne(match, side, piece, focus, events, { skip: repeat.recorded });
    if (!destination) continue;
    // PB-701 (2514): the dispatch is a SITE order, not a bare cell - `order word = site | 0x200` -
    // and that word is what 1474's admission reads on the next pass. Stamped after the order is
    // accepted, so a refused cell leaves no word behind.
    // The word goes on the PIECE, not on the event: PB671-funded pins the funded room's event
    // stream byte for byte, and a new event field would move that hash without moving behaviour.
    const marchSite = marchSiteFor(match, focus, destination);
    if (marchSite && Number.isInteger(Number(marchSite.id))) {
      stampOrder(piece, ORDER_MARCH | ORDER_MOVING, marchSite.id);
    }
    const step = spendRepeat(repeat, destination);
    armyBudget -= 1;
    spent += 1;
    syncRepeatPool();
    // Say which branch ran, so a leg can count repeats and records apart from each other.
    const filed = events[events.length - 1];
    if (filed && filed.type === "bot_order" && filed.pieceId === piece.id) {
      filed.repeat = step.repeat;
      filed.recorded = step.recorded;
      filed.repeatPool = repeat.pool;
    }
  }

  // select_combat_targets: a ship is pointed only at the enemy's ships. Sailing at a capital is a
  // land attack, and the archive never gives a ship one (T-032 B4). With no enemy hull afloat the
  // ship holds, and says so.
  const seaTargets = selectCombatTargets(match, side).filter((row) => row.attacker.domain === "sea");
  const seaTargetFor = new Map(seaTargets.map((row) => [row.attacker.id, row.target]));
  // PB-787: the tail's allowance is `4 - local_c`, what the buy, the site defence, the facility pass,
  // the garrison hold and the march left of the ONE shared counter. The shipped three-action cap
  // cannot leave less than one, so this reads 1..4 - one more action than the rest of the pass allows,
  // which is the whole point of the ceiling being 4 and not 3.
  let attackBudget = Math.max(0, ATTACK_TAIL_CAP - spent);
  let attackStopped = false;
  // PB-787: `0x157e < 2000` gates the two arms below (1224, 1228). An absent clock is the port's
  // round-end shape and leaves the tail open; a present one over the gate refuses it and names the
  // byte, so an early-end door can never dispatch under a round that has not run out.
  const clockOpen = roundClockOpen(match);
  if (!clockOpen) {
    events.push({
      type: "bot_skip",
      side,
      reason: "0bd6's tail is gated on `0x157e < 2000` (1224, 1228) and the round clock is still above it",
      clockGate: ROUND_CLOCK_GATE,
      clock: Number(match.roundClock),
    });
  }
  for (const piece of mine) {
    if (piece.domain !== "sea") continue;
    if (hasPath(piece)) continue;
    if (!clockOpen) break;
    // A hull already sailing is not an attack this pass and does not touch the counter; a hull left
    // unordered because the tail is full is the ceiling biting, and the pass says so below.
    if (attackBudget <= 0) {
      attackStopped = true;
      break;
    }

    const enemyShip = seaTargetFor.get(piece.id) || null;
    if (!enemyShip) {
      events.push(note(side, piece.id, "no enemy ship to engage"));
      continue;
    }
    const seaTarget = { x: Number(enemyShip.x), y: Number(enemyShip.y) };

    let route = null;
    try {
      route = seaRoute(dataRootFor(match), { x: piece.x, y: piece.y }, seaTarget);
    } catch {
      route = null;
    }

    // The lane lookup may snap the target onto water. If it has nothing yet, ask the movement
    // module for the target directly and let it refuse rather than inventing a route. PB-787b: aim
    // at the last cell a hull may END on instead of the enemy's own cell, which the sea branch
    // refuses (move.mjs:485-490); the refusal path below is unchanged when nothing qualifies.
    const aim = routeTarget(route) || seaTarget;
    const target = engagementCell(match, piece, route, aim) || aim;
    let result;
    try {
      result = issueOrder(match, side, piece.id, target.x, target.y);
    } catch (err) {
      events.push(note(side, piece.id, err && err.message ? err.message : err));
      continue;
    }
    if (result && result.ok && Array.isArray(result.path) && result.path.length > 0) {
      events.push({ type: "bot_order", side, pieceId: piece.id, to: target, path: result.path });
      // PB-787: a dispatched order is the one action this call spent - the exe adds the routine's
      // return value back into `local_c`. A refusal spends nothing, which is why the branches above
      // and below do not touch the counter.
      attackBudget -= 1;
      spent += 1;
    } else {
      events.push(note(side, piece.id, (result && result.error) || "no route"));
    }
  }
  if (attackStopped) {
    events.push({
      type: "bot_skip",
      side,
      reason: "the combat tail is full: 0bd6 caps it at 4 on the shared counter (1220/1224/1228), and 4 - local_c is spent",
      attackCap: ATTACK_TAIL_CAP,
      attackLeft: Math.max(0, attackBudget),
    });
  }

  return events;
}
