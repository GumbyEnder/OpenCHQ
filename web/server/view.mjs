// Per-seat view. Owner: A5 (sight node).
//
// Everything that leaves the server for a seat passes through `forSeat`. The filter is
// subtractive: a piece the seat may not see is *absent* from the payload, never sent with a
// hidden flag, and no count of hidden pieces travels with it. The same rule holds for the
// enemy's route: only its first `rules.enemyRouteSteps()` steps exist in the view.
//
// Radii are read from rules.mjs on every call. Nothing here hard-codes 8 or 3.
//
// Sight originates at the seat's own pieces, Chebyshev distance, X wrapping and Y not.
// A submarine is only visible when it moved this round, is in a fight (a boat that fired is not
// "still"), or is standing in one of the reader's own dock areas (PB-593, manual p.12-13). In era
// "9999" the other side is withheld entirely until its capital has
// been seen from one of that seat's pieces; that sighting is remembered on the match, so
// pulling the scout back does not un-discover the enemy. That gate withholds ORDINARY SIGHT only:
// the intel bar's reveal ("beneath which all units are revealed - including your opponents'",
// p.31) and a satellite pass still arrive while the capital is unknown (PB-223).

import { CELL_W, SEATS } from "./board.mjs";
import { combatRules, enemyRouteSteps, insideSight, payEvery, peaceRules, roundSeconds as roundLength, sightCells, sightRadius2 } from "./rules.mjs";
import { meterOf, metersFor, oilReadout, resourceKinds } from "./resources.mjs";
import { airBriefing, inactiveRounds, isAircraft } from "./air.mjs";
import { unscreenedTransports } from "./escort.mjs";
import { kitBriefing, ceasefireOf } from "./late.mjs";
import { peaceActive, peaceOf } from "./peace.mjs";
// PB-484b: the site byte's per-seat known bit has ONE reader (discoveries.siteKnownTo), so the map
// and the discovery sweep cannot disagree about whether a seat has found a site.
import { siteKnownTo } from "./discoveries.mjs";
import { ensureStrength } from "./combat.mjs";
// PB-777: the exe's activity counter (`0xC46 & 7`), which the report gates and the settle stamp read.
import { activityOf } from "./activity.mjs";
// PB-774: the round-end dispatch pick's marker, for the side that is not the human's.
import { dispatchForSeat } from "./dispatch.mjs";
import { holderOf as capitalHolder } from "./capitals.mjs";
import { ownershipOf } from "./territory.mjs";
// PB-375 (manual L485): the nation a `country_id` names, so a held pointer can put the name in
// front of the player instead of a number. The table is baked from the archive's own
// game_meta.json country list (tools/bake_countries.mjs); nothing here is inferred.
import { countries } from "./countries.mjs";
// The payday itself, so the economy dialog shows the figure the tick will pay rather than a page-side
// copy of the rule.
import { payoutFor } from "./economy.mjs";
import { scanGate } from "./scan.mjs";
// PB-224: an orbiting satellite is public information - manual p.12 shows the blue one over the
// Atlantic AND the red one over Europe - so both sides' satellites ride every seat's payload.
import { satelliteView } from "./satellite.mjs";

const SIDES = ["blue", "red"];
const CONCEALED_ERA = "9999";

// PB-376: the ground a nuke has burned is PUBLIC - both seats watched the same launch, and the
// manual's wasteland is terrain, not a unit (p.30). It rides every seat's payload (and the
// spectator's) so the page can paint it; the terrain grid itself is static per board, so this is the
// only per-room ground state there is. A room no nuke has touched sends an empty list, which is the
// pre-PB-376 payload shape the painter already handles.
function wastelandList(match) {
  return Array.isArray(match && match.wasteland) ? match.wasteland.slice() : [];
}

function otherOf(side) {
  return side === "blue" ? "red" : "blue";
}

function isSeat(side) {
  return side === "blue" || side === "red";
}

// Chebyshev distance with the board's X wrap. Y does not wrap. Kept for callers that need a cell
// count (enemy route steps, bot floors); SIGHT is not this any more - see `withinSight`.
export function distance(a, b) {
  const rawX = Math.abs(Number(a.x) - Number(b.x));
  const dx = Math.min(rawX, CELL_W - rawX);
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return Math.max(dx, dy);
}

// PB-762: the sight radius is the viewer's own class from the exe's 0x195b column, compared as a
// squared distance (FUN_188b_0216), not one Chebyshev number for every piece. The aircraft arm keeps
// the `sightCells` stand-in because the original's plane array never reaches that table (PB-752).
export function withinSight(from, to) {
  return insideSight(from, to);
}

// Deliberately not `path.length > 0` alone: a piece that spent its last step this round has
// an empty path but did move. Movement modules may stamp a round on the piece.
function movedThisRound(unit, match) {
  if (Array.isArray(unit.path) && unit.path.length > 0) return true;
  for (const key of ["movedRound", "lastStepRound", "steppedRound"]) {
    if (unit[key] !== undefined && unit[key] !== null && Number(unit[key]) === Number(match.round)) {
      return true;
    }
  }
  return false;
}

function cloneSteps(steps) {
  return (Array.isArray(steps) ? steps : []).map((step) => ({ ...step }));
}

function ownRoutes(piece) {
  return cloneSteps(piece.path);
}

function enemyRoutes(piece) {
  return cloneSteps(piece.path).slice(0, enemyRouteSteps());
}

// The match carries one remembered fact beyond the contract's shape: which seats have
// located the other capital in the concealed era. It is a pair of booleans, never a piece.
function seenMemory(match) {
  if (!match.seen || typeof match.seen !== "object") match.seen = {};
  return match.seen;
}

// PB-481: exported for the bot's pass-entry guard. It is the same fact the page hides a capital on,
// kept in one place so a bot's floor and the player's map cannot disagree about what was found.
export function capitalVisible(match, viewer, enemy, ownPieces) {
  if (match.era !== CONCEALED_ERA) return true;
  const memory = seenMemory(match);
  if (memory[viewer]) return true;
  const capital = match.capitals && match.capitals[enemy];
  if (!capital) return false;
  const found = ownPieces.some((unit) => withinSight(unit, capital));
  if (found) {
    memory[viewer] = true;
    return true;
  }
  return false;
}

function seatPieces(match, side) {
  const own = [];
  const enemy = [];
  for (const unit of match.pieces || []) {
    if (unit.side === side) own.push(unit);
    else enemy.push(unit);
  }
  return { own, enemy };
}

// PB-404: WHY an enemy piece is on the wire, not only that it is. Until this card the page could
// not tell a unit found by its own pieces from one an intel bar or a satellite pass handed it, so a
// paid reveal read exactly like ordinary sight. The reason travels with the piece as `source`; the
// two reveal producers stamp `revealedBy` on the unit, because both write the same `revealedRound`
// and only the producer knows which door it came through.
//
// PB-404b, precedence: sight > intel > satellite. The first cut asked the intel bar before it asked
// the seat's own eyes, so a live 1986 seat read a red infantry one cell from a blue unit as
// source="intel" the moment the bar's column crossed it. A paid reveal may add a piece to the wire;
// it may never relabel a piece the seat can already see. Ordinary sight answers first, and only a
// piece this seat cannot see falls through to the two paid doors.
//
// A reveal is the tool's own contract and crosses the concealed era's gate. Manual p.31: the bar
// reveals every unit beneath it "including your opponents'", and p.31 does not make that wait for
// a capital to be found. PB-223: with the gate in front of the whole enemy loop, era 9999 charged
// a scan, stamped three enemy pieces and sent none of them, so a paid tool did nothing visible.
// PB-593, manual printed p.12-13 (one sentence, split by the page break): "The only way to find an
// enemy sub is if it moves within radar range of one of your units, enters one of your cities' dock
// areas, or if one of your units runs into it." The other two doors are already above - moving is
// `movedThisRound`, running into it is the contact that sets `fighting`. This is the third.
//
// A dock is a water cell that carries its port's owner (board.mjs:236-252, PB-355), so "one of YOUR
// cities' dock areas" is a dock site owned by the reader's side and the boat standing on that cell.
// The cell, not a radius: manual p.28 and placement.mjs:29-33 make a dock one water cell of its own.
//
// It is answered with ORDINARY SIGHT's weight, not the paid doors'. A harbor watch is an eye, so the
// concealed era's `hidden` gate stands in front of it exactly as it stands in front of a cruiser;
// the intel bar and a satellite reach a submarine on their own terms and need nothing from here.
function inOwnDock(match, side, unit) {
  const sites = (match && match.sites) || [];
  for (const site of sites) {
    if (!site || site.owner !== side) continue;
    if (site.kind !== "dock" && site.kind !== "docks") continue;
    if (Number(site.x) === Number(unit.x) && Number(site.y) === Number(unit.y)) return true;
  }
  return false;
}

// ---- PB-734: the sighting memory, the exe's `0xc46 & 7` counter -------------------------------
//
// RULING (PM 15272, PB-734 Step 1 accepted): mirror the original. A sighting is a 3-bit counter in
// the unit's flag byte, seeded 1 (6 for a submarine) at the writer, `+1 & 7` on every tick, and the
// piece is on the map while the value is non-zero. Because the writer and the war-room tick run in
// the SAME pass (`FUN_194c_1636 :8054`), a value written in pass P is 2 by the time P is painted:
//
//   non-sub  1 -> 2 3 4 5 6 7 -> 0    six drawn values (2..7), hidden on the 7th tick
//   sub      6 -> 7             -> 0    one drawn value (7), hidden on the next tick
//
// A re-sighting WRITES the seed again (`(old & 0xf8) | 1|6`, :7520) - it never increments - so
// continuous contact never ages out. Clears are the wrap to 0, the `0x1478` gate (:7323-7325, the
// film/setup word, where the low bits are zeroed instead of aged) and death (:7268, the whole byte).
// The tick is reached from TWO call sites - once per pass (:8054) and once per round
// (`FUN_15f4_0664 :4697`) - and both are mirrored here (tick.mjs calls this twice a round).
//
// The port keeps the fact per SEAT, not per piece: the original is one human against the machine,
// so its single flag byte is the player's memory; two live seats need two memories or one seat's
// eyes would paint the other seat's map. `match.sight` is { blue: {pieceId: {n,x,y,strength}},
// red: ... }. It is a SNAPSHOT, not a reference: a remembered piece is drawn where it was last
// seen and with the strength it was last seen with, never with its live values (shipping either is
// the cheat the whole counter exists to prevent).
//
// Persistence, measured rather than assumed (PB-734 fix, PM 15299 item 4): the ROOM and SLOT row
// use rooms.packMatch, which spreads every non-site field, so `sight` already rides them; the FILM
// start/final row uses history.packMatch, which is an explicit whitelist and used to drop it - a
// save/reload through that packer zeroed every remembered contact. It is carried there now. A row
// written by an older build has no `sight` and reads back as "nothing remembered", which is the
// honest reading of that row.
export function sightMemoryOn(match) {
  // DS:0x1478: 0 in a running wartime game, non-zero is film/setup mode, where :7323-7325 clears
  // the low bits instead of aging them. The port's live path is always the 0 side; `sightMemory:
  // false` is the knob the node test drives, so the "no memory" branch is graded rather than dead.
  return !match || match.sightMemory !== false;
}

function sightTable(match) {
  if (!match.sight || typeof match.sight !== "object" || Array.isArray(match.sight)) match.sight = {};
  for (const side of SIDES) {
    const row = match.sight[side];
    if (!row || typeof row !== "object" || Array.isArray(row)) match.sight[side] = {};
  }
  return match.sight;
}

function sightKey(unit) {
  return String(unit && unit.id !== undefined ? unit.id : "");
}

export function sightCounter(match, side, unit) {
  if (!match || !match.sight || !match.sight[side]) return 0;
  const entry = match.sight[side][sightKey(unit)];
  return entry ? Number(entry.n) || 0 : 0;
}

// PB-774 re-cut (PM 15781 item 4) / PB-777: the exe's activity counter, `(byte[0xc46+i] & 7)`, is
// ONE byte per piece written by EVERY enemy observer, so the faithful port read is the UNION over
// the piece's enemy seats - "some enemy eye has this piece" - not the reporting seat's own memory and
// not a count of observers. The value is the newest (largest) live `n` a non-own seat holds, or 0
// when no enemy seat holds the piece at all. Only `!== 0` is meaningful to its callers; the number is
// returned so a probe can print what it saw rather than a boolean it cannot audit.
export function sightCounterUnion(match, unit) {
  if (!match || !unit || (unit.side !== "blue" && unit.side !== "red")) return 0;
  let newest = 0;
  for (const side of SIDES) {
    if (side === unit.side) continue;
    const n = sightCounter(match, side, unit);
    if (n !== 0 && n > newest) newest = n;
  }
  return newest;
}

// PB-777: the exe's SETTLE byte `0xD16` has a second writer the port never had. `194c:1685` tests
// the piece's ACTIVITY counter and `194c:168c` then writes `0xD16 = 10` - the settle is stamped by
// being acted upon (fired at, acquired, claimed, overflowed by aircraft), not only by the piece's own
// report. `log.mjs`'s `stampReport` keeps the report writer exactly as PB-761 graded it, because the
// round-end pick (PB-774) reads that same field; this is the second writer, kept apart so PB-774's
// arms are not re-priced by a card that is not theirs.
//
// WHY A SEPARATE FIELD: the exe has ONE byte, and two port fields is a deviation - recorded here and
// in docs/re/COMBAT.md's PB-777 row rather than left to be discovered. The alternative (fold the
// spotted stamp into `reportQuiet`) silences the piece's own reports for ten rounds as a side effect
// and moves the dispatch pick's eligibility, i.e. it changes PB-774's graded behaviour inside
// PB-777's cut.
//
// Lifetime: 10 at the stamp, one visit off per round (`15f4:04ea dec 0xD16`, once per visit), 0 is
// free. `settleRound` is the round it was last stamped, so the visit that runs in the same tick does
// not take a step off a stamp made in that tick.
export const SETTLE_VISITS = 10;
export function settleOf(piece) {
  return Number(piece && piece.settleQuiet) || 0;
}
function stampSettle(piece, round) {
  piece.settleQuiet = SETTLE_VISITS;
  piece.settleRound = Number(round) || 0;
}
// The same write, for the places that plant the activity class (the report emitter and the
// acquisition): the exe stamps `0xD16 = 10` at those moments too, not only at the next pass-end.
export function stampSpotted(piece, round) {
  if (!piece) return;
  stampSettle(piece, round);
}

// The snapshot of a piece this seat can no longer SEE but still remembers, or null.
export function rememberedAt(match, side, unit) {
  if (!sightMemoryOn(match) || !match || !match.sight || !match.sight[side]) return null;
  const entry = match.sight[side][sightKey(unit)];
  return entry && Number(entry.n) !== 0 ? entry : null;
}

// Ordinary sight, the one predicate both the writer and the reader use. PB-593's submarine doors
// and PB-295's aircraft limits live here unchanged; the concealed era's `hidden` and peacetime are
// the caller's gates, so a memory can never outlive the gate that allowed the eye.
function liveSight(match, side, unit, ownPieces, hidden, peace) {
  if (peace || hidden) return false;
  // A submarine that has not moved this round and is not fighting is not on the surface to be
  // seen - unless it is in one of this seat's own dock areas (PB-593).
  if (unit.kind === "submarine" && !movedThisRound(unit, match) && !unit.fighting
    && !inOwnDock(match, side, unit)) return false;
  // PB-295 (PM 9855 section 3; manual printed p.24 and p.18): reconnaissance belongs to the
  // WITNESS, not the target. An aircraft reveals only while it is ready - "inactive aircraft do not
  // perform reconnaissance flights" - and it never reveals a submarine, which p.18 keeps "always
  // hidden from air and satellite scanning". Surface sight keeps the sub rule above unchanged: the
  // exception is the aircraft's, not a blanket one, so a cruiser still sees a moving submarine
  // (pb295 arm (d3), the control that keeps this from passing by hiding every sub from everyone).
  return ownPieces.some((own) => {
    if (!withinSight(own, unit)) return false;
    if (isAircraft(own)) {
      if (inactiveRounds(own, match.round) > 0) return false;
      if (unit.kind === "submarine") return false;
    }
    return true;
  });
}

// One tick of the counter, from either call site: seed what this seat can see NOW, then age what it
// remembers. Seeding before aging is the exe's order (the writer runs in the pass, :8054 ages after
// it), and it is what makes a re-sighting re-seed instead of increment.
export function tickSightMemory(match) {
  if (!match || !Array.isArray(match.pieces) || !match.pieces.length) return 0;
  const table = sightTable(match);
  const on = sightMemoryOn(match);
  const board = new Set(match.pieces.map(sightKey));
  const peace = peaceActive(match);
  let touched = 0;
  for (const side of SIDES) {
    const own = match.pieces.filter((unit) => unit.side === side);
    const hidden = !capitalVisible(match, side, otherOf(side), own);
    const memory = table[side];
    for (const unit of match.pieces) {
      if (unit.side === side) continue;
      const key = sightKey(unit);
      if (!on) {
        // 0x1478 set: no memory mode. Anything remembered is cleared, not carried.
        if (memory[key] !== undefined) { delete memory[key]; touched += 1; }
        continue;
      }
      if (liveSight(match, side, unit, own, hidden, peace)) {
        memory[key] = {
          n: unit.kind === "submarine" ? 6 : 1,
          x: Number(unit.x),
          y: Number(unit.y),
          strength: ensureStrength(unit, combatRules().maxStrength),
        };
        touched += 1;
      }
      const entry = memory[key];
      if (!entry) continue;
      entry.n = (Number(entry.n) + 1) & 7;
      if (entry.n === 0) { delete memory[key]; touched += 1; }
    }
    // Death clears (:7268): an id that is no longer on the board cannot be remembered. Done on the
    // tick, not on the removal path, so a reload or a kill from combat.mjs needs no second writer.
    for (const key of Object.keys(memory)) {
      if (!board.has(key)) { delete memory[key]; touched += 1; }
    }
  }
  // PB-777: the settle stamp and its once-per-round visit, in the same pass as the counter
  // (`194c:1685` test -> `194c:168c` stamp, then the aging/visit that follows the sweep). A piece
  // whose activity counter is non-zero is spotted/actived this round, so its settle byte is stamped
  // back to 10; every other piece spends one visit. A stamp made in this round is never spent in the
  // same round, which is what `settleRound` records.
  //
  // ONCE PER CALL, NOT ONCE PER ROUND: `tickMatch` calls this twice (the pass call at `:8054` and
  // the round call at `:4697`), and `0xD16` is a per-VISIT clock in the exe (`15f4:04ea dec 0xD16`).
  // The port's honest visit is therefore the call, exactly as PB-734 ages the drawn counter: that
  // deviation is already documented, and it is what puts the ten visits on five port rounds. Ten
  // visits + the six-round activity window = the eleven rounds PB-761's re-report arm measured.
  for (const unit of match.pieces) {
    if (!unit) continue;
    if (activityOf(unit, match.round) !== 0) {
      stampSettle(unit, match.round);
      touched += 1;
      continue;
    }
    const quiet = settleOf(unit);
    if (quiet > 0) unit.settleQuiet = quiet - 1;
  }
  return touched;
}

function seenReason(unit, ownPieces, match, side, now, hidden) {
  // PB-245, manual printed p.31: "during peacetime, the opposing player's troops are 'invisible'."
  // A scan (or a satellite) still crosses this - the two reveal paths below answer after this
  // block - so the scan plus its disclosure to the opponent is the whole of what peace allows
  // (p.31 Intel Scan).
  const peace = peaceActive(match);
  // Ordinary sight is what the concealed era withholds: the enemy is the secret until its capital
  // has been seen from one of this seat's own pieces. The sub and aircraft rules are in liveSight.
  if (liveSight(match, side, unit, ownPieces, hidden, peace)) return "sight";
  // PB-734: the memory answers with ORDINARY SIGHT's weight and behind the same two gates as the
  // eye that wrote it - a remembered piece is not a fourth door, it is the first one's afterglow.
  if (!peace && !hidden && rememberedAt(match, side, unit)) return "sight";
  // PB-223 (1986 arm, measured live 2026-11-24): the pass's lifetime is the BAR's, not the round's.
  // The reveal used to be gated on `revealedRound >= match.round`, which is true only while the
  // match is still on the round the scan was bought in - 0.6 s at speed 6, 5 s at speed 1 - while
  // the bar takes 15.85 s to cross (Q51). On a live 1986 board the bar was still off the left edge
  // at the end of that round, so a stamp of "round 4" expired before it reached any enemy near
  // column 79 (~4.9 s in), and a paid scan that counted 6 pieces sent none of them by scan. So the
  // running pass is consulted before the round rule; the round rule below is only what is left for
  // a stamp with no pass behind it (a satellite, or an old stamp).
  const gated = scanGate(match, side, unit, now);
  if (gated === true) return "intel";
  if (gated === null && Number(unit.revealedRound) >= Number(match.round) && Number(unit.revealedRound) >= 0) {
    // No pass is armed for this unit's stamp: a satellite reveal (no bar) or an intel pass that is
    // not this unit's. That reveal keeps its own round's lifetime. The producer's stamp decides
    // which one it was; a stamp with no `revealedBy` is an intel stamp from before the stamp
    // existed, and reads as intel rather than inventing a fourth word.
    return unit.revealedBy === "satellite" ? "satellite" : "intel";
  }
  return null;
}

function visibleEnemy(unit, ownPieces, match, side, now, hidden) {
  return seenReason(unit, ownPieces, match, side, now, hidden) !== null;
}

function viewPiece(unit, steps, round, side = null, source = null) {
  const max = combatRules().maxStrength;
  const strength = ensureStrength(unit, max);
  const out = {
    id: unit.id,
    side: unit.side,
    domain: unit.domain,
    kind: unit.kind ?? null,
    x: unit.x,
    y: unit.y,
    path: steps,
    pace: unit.pace,
    facing: unit.facing ?? null,
    fighting: unit.fighting ?? null,
    shots: unit.shots ?? 0,
    // The strength bar (T-003): current and maximum, so the page draws the same fraction the
    // server fights with. Nothing is derived twice.
    strength,
    maxStrength: Number(unit.maxStrength) || max,
    // The five words the unit list uses, plus the pinned state (p.22). Derived, never stored twice.
    transport: unit.transport === true,
    entrenched: unit.entrenched === true,
    pinned: unit.pinned === true,
    // How many rounds until an aircraft can fly again. `state` says "inactive"; the page needs the
    // number, or a mission is an unexplained absence rather than a cost.
    inactive: inactiveRounds(unit, round),
    // PB-214: the arrival round in one boolean. `state` says "moving" for a unit that spent its last
    // step this round, but its path is already empty, so the page's own badge reader had nothing to
    // read and showed "idle" one round behind the unit list. Ship the server's word instead of
    // letting the page re-derive it from the path.
    moving: movedThisRound(unit, { round }),
    state: stateOf(unit, round),
    // PB-245b (p.31): a unit's peacetime destination, to its OWNER only. The enemy is invisible at
    // peace anyway; this gate is explicit so a later view change cannot turn the stored intent into
    // a leak the day a sight rule widens.
    destination: unit.side === side && unit.startingDestination
      ? { x: Number(unit.startingDestination.x), y: Number(unit.startingDestination.y) }
      : null,
    // PB-652: the escort pair, OWNER ONLY (the same rule as `destination` above). escort.mjs stores
    // it, but without it on the wire the player who pressed Escort gets no confirmation at all and
    // the page has nothing to draw. An enemy's link stays off the wire: sight has never granted it,
    // and an id-versus-null difference would leak that an escort exists.
    escorting: unit.side === side && unit.escorting ? String(unit.escorting) : null,
    escortedBy: unit.side === side && unit.escortedBy ? String(unit.escortedBy) : null,
    // PB-762: the viewer's own sight radius in dist2, on the OWNER's wire only. The page draws fog
    // and the sight ring from this, so the client cannot apply a different radius than the server
    // did. Null for an aircraft (the table has no air lane) and for every enemy piece.
    sightR2: unit.side === side ? sightRadius2(unit) : null,
  };
  // PB-404: how an ENEMY piece got onto the wire - "sight" from one of this seat's own pieces,
  // "intel" from the running bar's column, "satellite" from a pass. The key is absent on a seat's
  // own pieces and on a spectator payload, which is deliberate twice over: nothing needs to be told
  // how it sees its own troops, and the sight pin forbids the vocabulary of visibility flags
  // (`hidden`/`visible`/`concealed`/`seen`) on a piece, because a piece is present or absent and a
  // flag is how a hidden one starts riding along. `source` names the door a PRESENT piece came
  // through; it can say nothing about a piece that is not in the payload.
  if (source) out.source = source;
  return out;
}

function stateOf(unit, round) {
  const until = Number(unit.inactiveUntil);
  if (Number.isFinite(until) && until > (Number(round) || 0)) return "inactive";
  if (Array.isArray(unit.path) && unit.path.length > 0) return "moving";
  // PB-206: a unit that spent its LAST step this round has an empty path but did move, and it was
  // published as "idle" for the one round in which its move is the fact a hand-check wants. The
  // predicate is `movedThisRound()` — the same one `visibleEnemy()` uses, so "moved" keeps one
  // definition. `movedRound` is stamped by the walker at move.mjs:1578, by air.mjs:384 for a
  // flown rider and air.mjs:1080 for a piece (1053 before this commit's launch/odds lines landed
  // above it), and by satellite.mjs:522 for a satellite that stepped in its orbit.
  if (movedThisRound(unit, { round })) return "moving";
  if (unit.pinned === true) return "pinned";
  if (unit.repairing === true) return "repairing";
  if (unit.entrenched === true) return "digging";
  return "idle";
}

// Hold on - `seat` is a local name above; the exported view calls it `seat` on purpose.
function seatStatus(match, side) {
  const sides = match && match.sides;
  const entry = sides && typeof sides === "object" ? sides[side] : null;
  // PB-637: BUILDING this payload must not be the thing that settles it. `oilReadout` below calls
  // meterOf, which creates the fuel meter on FIRST TOUCH and writes `seat.fuel`; reading `entry`
  // again one line later answered 3000, but the frame built before it answered null - and
  // `reserves` read `held: null` while the SAME seat row's `oil.held` said 3000. The first frame a
  // seat is handed is therefore not the view a sync returns for the same room state. Touch every
  // meter this era carries BEFORE reading the seat, so one payload cannot disagree with itself and
  // a read is never the write.
  if (match && entry && typeof entry === "object") {
    for (const kind of resourceKinds(match.era)) meterOf(match, side, kind);
  }
  // null means the economy has not touched this side yet; Number(null) would report 0 and the
  // page would print a false "fuel 0".
  const cash = entry && entry.cash !== null && entry.cash !== undefined ? Number(entry.cash) : NaN;
  const fuel = entry && entry.fuel !== null && entry.fuel !== undefined ? Number(entry.fuel) : NaN;
  const every = Number(payEvery());
  const round = Number(match && match.round) || 0;
  const payIn = Number.isFinite(every) && every > 0 ? every - (round % every) : null;
  // PB-268: at peace no round advances, so nothing the war payday says about a round is true there —
  // the cold war pays a flat TICK instead (economy.mjs peacePay). The seat carries the tick's own
  // numbers from peaceRules(), ONLY while the peace is on: the page prints the rate the server pays,
  // a retune in config/game.json moves both, and the war payload keeps exactly its old shape.
  // PB-268: a tick that pays NOTHING is still a peace readout, not a vanished one - a missing field
  // would make "the peace pays 0" indistinguishable from "the peace is off" (frodo 9569 section 3f).
  const peaceTick = peaceActive(match) ? peaceRules() : null;
  const peaceIncome = peaceTick
    ? {
      perTick: peaceTick.cashPerTick,
      ticksPerSecond: peaceTick.ticksPerSecond,
      perSecond: peaceTick.cashPerTick * peaceTick.ticksPerSecond,
      cap: peaceTick.cashPerTickCap,
    }
    : null;
  return {
    cash: Number.isFinite(cash) ? cash : null,
    fuel: Number.isFinite(fuel) ? fuel : null,
    // Every resource kind this scenario carries, held and dry, plus the rate when the owner
    // set one. A null rate means nobody recovered it, and the page says so instead of
    // drawing a number. Fuel's own field above stays for older readers.
    reserves: metersFor(match, side),
    // T-033: the oil budget in the original's own terms - production In, consumption Out, the
    // reserve, and the red warning when Out outruns the reserve plus In. The opponent's row is
    // here too: Manual p.27's Alternate Function shows the other side's oil, and it is public
    // information in the original (numbers only, no sight of anything else).
    oil: oilReadout(match, side),
    foeOil: oilReadout(match, side === "blue" ? "red" : "blue"),
    payIn,
    payEvery: Number.isFinite(every) && every > 0 ? every : null,
    // What the next payday is worth, counted by the economy module's own rule: one per owned city
    // plus one per owned well. The page prints this instead of counting the board itself.
    income: payoutFor(match, side),
    // PB-268: the flat peacetime tick, or null at war. `perSecond` is what the strip prints.
    peaceIncome,
    // The aircraft this seat can fly, with each mission's cost in rounds. It rides the seat so the
    // page shows the same choices the server will accept.
    air: airBriefing(match, side),
    // The late kit with its consequences in words: the nuke's guard radius, the launch limit left,
    // and every stand-in named as one. A tool a player cannot understand is a rule they cannot use.
    kit: kitBriefing(match, side),
    // PB-200: the cease fire on the table as this seat reads it - pending/declined/accepted, who
    // offered it, and whether this seat may answer. The page draws its buttons from this.
    ceasefire: ceasefireOf(match, side),
  };
}

// PB-273: `chat` is the last message between the two humans, passed in by the lobby (it lives on the
// room, not on the match) and carried by the SEAT branch only. The non-seat branch below builds its
// own object and never reads the argument, so a spectator or the harness cannot receive a word of it
// — the filter is the branch, not a caller's care.
// PB-411: what a SITE looks like on the wire to a seat.
//
// The seat's site table used to ship as `{ ...site }`, which means every field the server ever
// writes on a site record rode along: PB-194's `oilCutRound` (the round a bomb last cut a field's
// oil, server bookkeeping the page never reads) reached both seats' payloads the moment it was set.
// A spread is not a contract - it is "whatever the server happens to hold this round" - so the seat
// view now names the fields instead.
//
// The list is the union of what the page and the seat legs read off a site (id, name, x, y,
// country_id, country, kind, type, siteKind, region, port, owner, readyRound) and nothing else.
// A new server-side marker is therefore invisible to seats until someone adds it here on purpose.
// The spectator/harness branch above keeps the full record on purpose: a harness reads bookkeeping
// (`oilCutRound` probes) off a non-seat view, and no seat ever takes that path.
const SITE_WIRE_FIELDS = [
  "id", "name", "x", "y", "country_id", "country", "kind", "type", "siteKind", "region", "port",
  "owner", "readyRound",
];

function siteOnTheWire(site) {
  const out = {};
  for (const field of SITE_WIRE_FIELDS) {
    if (site[field] !== undefined) out[field] = site[field];
  }
  return out;
}

export function forSeat(match, side, now = Date.now(), chat = null, showCommon = false) {
  if (!match || !Array.isArray(match.pieces)) {
    return { pieces: [], routes: {}, sites: [], capitals: {}, notes: [], countries: countries() };
  }

  // A non-seat caller is a spectator or the harness: no filter to apply, so send the match
  // as it stands. Seats never arrive here without a side.
  if (!isSeat(side)) {
    const routes = {};
    const pieces = match.pieces.map((unit) => {
      const steps = cloneSteps(unit.path);
      if (steps.length) routes[unit.id] = cloneSteps(steps);
      return viewPiece(unit, steps, match.round, null);
    });
    return {
      pieces,
      routes,
      sites: (match.sites || []).map((site) => ({ ...site })),
      capitals: {
        blue: match.capitals && match.capitals.blue ? { ...match.capitals.blue } : null,
        red: match.capitals && match.capitals.red ? { ...match.capitals.red } : null,
      },
      seat: null,
      notes: [],
      unscreened: [],
      // PB-376: the burned ground, public like the site table beside it.
      wasteland: wastelandList(match),
      // Territory is public: both sides see the same ground and the same owners. It is a view of
      // the site table, so nothing here is a second source of truth (T-018).
      ownership: ownershipOf(match),
      // PB-375: the nation-name table rides the room snapshot once, indexed by country_id.
      countries: countries(),
      satellites: satelliteView(match),
      roundSeconds: roundLength(),
    };
  }

  const enemySide = otherOf(side);
  const { own, enemy } = seatPieces(match, side);
  const hidden = !capitalVisible(match, side, enemySide, own);

  // PB-310 (manual p.35 l.1115-1120): "By pressing Toggle Show-Who, you can switch to 'Show Common'
  // mode, which displays only those enemy units in scanning range - and only those of your units that
  // are in the scanning range of an enemy!" The second half is the MIRROR of visibleEnemy: the
  // witness is the enemy, the target is my piece. It reuses the same predicate rather than
  // re-deriving sight, so "can this be seen" keeps one answer; the enemy's own concealed-era memory
  // is the gate, because it is the enemy's eyes that matter here. Computed only when the mode is on:
  // a seat in Normal mode has no spotted set on the wire at all, which is the cheap half of the
  // fog-leak guard (a field that ships the answer while the mode is off is the same leak one toggle
  // earlier).
  const spotted = showCommon
    ? own.filter((unit) => visibleEnemy(unit, enemy, match, enemySide, now,
        !capitalVisible(match, enemySide, side, enemy))).map((unit) => unit.id)
    : null;
  const spottedIds = spotted ? new Set(spotted) : null;

  const pieces = [];
  const routes = {};

  for (const unit of own) {
    if (spottedIds && !spottedIds.has(unit.id)) continue;
    const steps = ownRoutes(unit);
    pieces.push(viewPiece(unit, steps, match.round, side));
    if (steps.length) routes[unit.id] = cloneSteps(steps);
  }

  // The loop always runs: `visibleEnemy` applies the concealed era's gate to ordinary sight, while a
  // reveal (the intel bar, a satellite pass) still crosses it.
  for (const unit of enemy) {
    // PB-404: one call gives both the yes/no and the reason, so the wire cannot say a piece is
    // visible for a reason the filter did not actually use.
    const live = liveSight(match, side, unit, own, hidden, peaceActive(match));
    const source = live ? "sight" : seenReason(unit, own, match, side, now, hidden);
    if (!source) continue;
    // PB-734 fix (PM 15299 items 1-2, frodo 15298): a remembered piece is painted from the
    // SNAPSHOT, not from a live unit with two fields overridden. The strength it was remembered
    // with is part of the memory (the writer records it beside x/y), so it is painted; every live
    // field that can change while the piece is out of sight - shots, pin, entrenchment, transport,
    // aircraft cooldown, the live max - is DROPPED rather than inherited. The original's painter
    // (FUN_188b_027a -> FUN_2c85_0144) paints a remembered contact from the remembered row; it has
    // no second, live copy to read, so there is no cite that would let one of these ride along.
    // `pace`/`facing` are left out too: neither is in the snapshot, and a live `facing` would say
    // which way the piece is heading right now. Everything else `viewPiece` shows is derived from
    // this snapshot (state, moving, inactive) or is identity/geometry that does not change.
    const memory = !live && source === "sight" ? rememberedAt(match, side, unit) : null;
    const shown = memory
      ? {
        id: unit.id,
        side: unit.side,
        domain: unit.domain,
        kind: unit.kind ?? null,
        x: memory.x,
        y: memory.y,
        strength: memory.strength,
        maxStrength: null,
        path: [],
        pace: null,
        facing: null,
        fighting: null,
        shots: 0,
        transport: false,
        entrenched: false,
        pinned: false,
        inactiveUntil: null,
      }
      : unit;
    const steps = memory ? [] : enemyRoutes(unit);
    pieces.push(viewPiece(shown, steps, match.round, side, source));
    if (steps.length) routes[unit.id] = cloneSteps(steps);
  }

  // PB-484b (PM 12214 §3, frodo 12212): the exe gates each site row on THAT SEAT'S OWN bit -
  // `site[0x1102] & (side*8 + 8)` - in the painter (decompiled.c:31820-31828) and in the site list
  // (:8409). It is not a set-wide gate: a site is on a seat's map and in its site list from the round
  // the sweep marks it (PB-472), and the enemy capital being unfound is only WHY a row has no mark
  // yet - never a reason to drop rows that have one. The old filter dropped every enemy row while
  // `hidden`, so a discovered city fired "We discovered a city" and never appeared.
  //
  // Two rows never need the predicate:
  //  - a site the seat OWNS is its own ground (the original marks it at activation/ownership, and the
  //    port's sweep only marks what one of its pieces is standing near, so hiding a city the seat can
  //    build in would be a rule neither the painter nor the list has);
  //  - outside the concealed start the era loader ORs 0x18 into every live site (PB-472's header), so
  //    both bits are present on every row and "known" is true for both seats.
  //
  // PB-502 (frodo 12314 §3): the gate is not "enemy rows only". In the concealed era a NEUTRAL row is
  // also off this seat's list until its own sweep has marked it - the exe's list consumer (:8409) is
  // `owner bits plus this side's known bit`, and 054c:16895 leaves every neutral at 0x00 with no
  // 0x18. The old predicate only excluded the enemy owner, so a round-0 Blue payload shipped all 82
  // neutral rows (83 sites) while the exe gives that seat exactly its capital (1 row). Own ground and
  // a row this seat already knows are the two ways in. Outside the concealed era the board is public
  // - every row ships, enemy-owned included - exactly as the old predicate did.
  const concealed = match.era === CONCEALED_ERA;
  const sites = (match.sites || [])
    .filter((site) => {
      if (!concealed) return true;
      if (site.owner === side) return true;
      return siteKnownTo(site, side);
    })
    .map((site) => siteOnTheWire(site));

  const capitals = {};
  for (const name of SIDES) {
    if (name === enemySide && hidden) continue;
    const point = match.capitals && match.capitals[name];
    if (point) capitals[name] = { x: point.x, y: point.y };
  }

  // What the seat can spend and when it next gets paid. Without this the page cannot draw a
  // countdown and the clock is dead time: the player has no way to know a payment is coming.
  const seat = seatStatus(match, side);

  // A transport crossing with no warship able to see it is a loss waiting to happen. The seat is
  // told which of its own transports are in that state, by id, so the page can point at them.
  const unscreened = unscreenedTransports(match, side);

  const notes = [];
  if (hidden) {
    const seatName = (SEATS[enemySide] && SEATS[enemySide].name) || "The other side";
    notes.push(seatName + " has not been found.");
  }

  // The alarm travels with the seat's own view: the page can shout about a capital under threat
  // without the server having to keep a second channel for it.
  const alarm = (match.alarm && match.alarm[side]) || null;

  // PB-774: the round-end dispatch pick, for the COMPUTER's side only. The exe stamps every side's
  // pick and draws the marker whenever the pick is not the human's (decompiled.c 9534-9541); a seat
  // here is one human, so the pick that may be drawn is the far side's, and only when the far side
  // is the computer's (`botSide`). A human opponent's pick is never named - two humans in one room
  // are both "the human". The page gates the DRAW on its own message level (>= 3), which lives in
  // the browser, so this ships the cell and the level test stays client-side.
  const dispatch = dispatchForSeat(match, side);

  // The result is part of the view. Without it a served page saw the clock stop and never learned
  // that the match was over, or who won — a harness played on for ten minutes past the end.
  const over = Boolean(match.over);
  const winner = match.winner || null;
  // Who won, why, and the era's capital list with the holder the site records actually carry. The
  // page draws this and never rebuilds the list from what it can see: a seat-side copy would be a
  // second answer to "who holds Berlin", and that is exactly the kind of second answer that ends a
  // match the board does not agree with.
  const result = over ? resultOf(match, side) : null;
  // The era's capital list, seat-gated (PB-490 below). The map labels a seat's OWN capitals and a
  // seat only reads the enemy's once it has found it - which is why this rides `forSeat`'s `hidden`
  // fact instead of the raw set.
  const capitalList = capitalListOf(match, side, hidden);

  // PB-152: the opponent's INCOME is public - the original's Alternate Function shows it (MANUAL
  // p.27) - but their CASH is not: it prints ??? there. So the payload carries the payday's two
  // public numbers and nothing else: no cash, no reserves, no fuel. `payoutFor` also returns the
  // informational `wells`/`cashWells` counts, which are not part of this view - shape it here so
  // the payload grep for a purse stays clean.
  const payday = payoutFor(match, enemySide);
  const opponent = { income: { cities: payday.cities, amount: payday.amount } };

  // The round the server is actually running, so the page can draw the same clock. A page that
  // keeps its own copy of the round length is a second source of truth for a tunable.
  return {
    pieces, routes, sites, capitals, capitalList, seat, opponent, notes, alarm, over, winner, result, unscreened,
    // PB-774: the computer side's round-end dispatch pick (a cell and a side), or null. The page
    // draws it at message level 3 and above, and never for its own side.
    dispatch,
    // PB-465: the seat's own end sentences (exe literals), first the resignation if this war ended by
    // one, then the outcome. Empty while the war runs.
    end: endLinesFor(match, side),
    // PB-376: the ground a nuke turned to wasteland, so the page paints what the attrition rule
    // reads. Empty for a room no strike has touched.
    wasteland: wastelandList(match),
    // PB-273: the two-human chat line, seat branch only (see the signature note above).
    chat: chat || null,
    // PB-245: the peace state, identical for both seats - `over` and `winner` above are untouched
    // by an accepted cease fire, which is what makes peace a state rather than an ending.
    peace: peaceOf(match),
    // One entry per region (184 of them), in region id order: "blue", "red" or null. The page
    // fills the ground from this and the geometry that came with the board.
    ownership: ownershipOf(match),
    // PB-375 (manual L485): the nation-name table, sent ONCE per room snapshot and indexed by
    // `country_id`. The page looks names up here and never invents one; a site whose id is past
    // the end of the table says "that nation" instead of a guess.
    countries: countries(),
    // PB-224: both sides' satellites, always. AC5's Show Satellites view reads this list; what a
    // satellite SEES is still gated above by revealedRound, so this leaks no ground unit.
    satellites: satelliteView(match),
    // PB-310: the toggle's own answer, seat branch only and ABSENT in Normal mode. `spotted` is my
    // piece ids that an enemy can see - ids, never enemy positions or ranges - so the page has the
    // set without being handed anything the enemy's sight would not already give it.
    ...(showCommon ? { showCommon: { on: true, spotted } } : {}),
    roundSeconds: roundLength(),
  };
}

function sideWord(side) {
  return side === "blue" ? "Blue" : side === "red" ? "Red" : "Nobody";
}

// The era's capitals with the holder the server's own site records carry. Read through the capital
// set's ids, not through the map's kind: two of 1986's four capitals sit on sites the asset list
// calls a city, and a lookup keyed on kind would report them unheld.
//
// PB-490 (PM 12214 §3): `side` + `concealEnemy` gate the ENEMY's rows. The card's live finding was a
// 9999 Blue room's round-0 payload carrying red's capital name (Gorkiy / Novosibirsk / Smolensk) while
// that capital is meant to be concealed. The list is the war's win condition, so naming red's capital
// before Blue has found it is a rule leak, not a label: the seat's own entries always ship, and the
// enemy's appear on the read after the seat's own sight has found that capital (`capitalVisible`,
// the same remembered fact PB-481's floor reads). A caller with no side (the debug dump, a spectator)
// gets the raw list on purpose - that is the harness's own door, not a seat's.
export function capitalListOf(match, side = null, concealEnemy = false) {
  const list = match && match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list : [];
  const enemy = isSeat(side) && concealEnemy ? otherOf(side) : null;
  return list
    .map((capital) => ({
      siteId: Number(capital.siteId),
      name: String(capital.name || ""),
      owner: capitalHolder(match, capital),
    }))
    .filter((entry) => !(enemy && entry.owner === enemy));
}

// The result as a seat reads it. `reason` is "capitals" only when the tick recorded the capture that
// completed the set; a resignation (and any older saved match that ended before this field existed)
// has a winner but no capital to name, and says so instead of inventing one.
export function resultOf(match, side = null) {
  if (!match || !match.over) return null;
  const kind = match.winReason && typeof match.winReason.kind === "string" ? match.winReason.kind : null;
  const reason = kind === "capitals" ? match.winReason : null;
  // PB-200 AC3: a cease fire ends the match with its own reason and no winner. A truce is not a
  // victory, so `winner` stays null and the end screen says so instead of printing a winner.
  const truce = kind === "ceasefire" ? match.winReason : null;
  // PB-199: the side that ENDED the war, so the end screen can name who resigned instead of asking
  // the note. A resignation and a cease fire both carry their author; a capital win has none.
  // T-034 step 3: a war ended by an absence. The leaving side is named, and the reason is its own
  // (`forfeit`) so the end screen prints the server's sentence - "Blue abandoned the war. Red
  // wins." - instead of the resignation line, which would accuse a player of resigning.
  const forfeit = kind === "abandon" || kind === "disconnect" ? match.winReason : null;
  const ender = kind === "resignation"
    ? (match.winReason.side ?? match.winReason.by ?? null)
    : truce
      ? (truce.by ?? null)
      : forfeit
        ? (forfeit.side ?? forfeit.by ?? null)
        : null;
  return {
    winner: match.winner || null,
    reason: forfeit ? "forfeit" : truce ? "ceasefire" : reason ? "capitals" : (match.winner ? "resignation" : "over"),
    by: ender === "blue" || ender === "red" ? ender : null,
    ceasefire: truce
      ? { by: truce.by ?? null, round: truce.round ?? null }
      : null,
    lastCapital: reason
      ? { siteId: reason.siteId ?? null, name: String(reason.name || ""), from: reason.from || null, round: reason.round ?? null }
      : null,
    capitals: capitalListOf(match, side, concealedForSeat(match, side)),
    round: Number.isInteger(match.round) ? match.round : null,
  };
}

// PB-490: the end screen's capital list is the same seat-gated list the live frame carries. The end
// of a war does not publish what the war concealed - a resignation ends a 9999 room with the enemy
// capital still unfound, and the list must read the way that seat's map read.
function concealedForSeat(match, side) {
  if (!isSeat(side)) return false;
  return !capitalVisible(match, side, otherOf(side), seatPieces(match, side).own);
}

// PB-465 (PM 11913): the original's own end sentences, one set per seat. The unpacked exe's string
// table carries all four as whole sentences with no argument, so the port prints them verbatim:
//   data/exe_strings.txt:631 "We resigned"            :445 "Opponent resigned"
//                      :632 "We triumphed over villainy!"   :453 "Our noble quest was lost!"
// Written once, here, so the end banner and the Log row cannot disagree - the same reason
// `resultNote` exists.
export const END_SENTENCES = Object.freeze({
  resigned: "We resigned",
  opponentResigned: "Opponent resigned",
  triumphed: "We triumphed over villainy!",
  lost: "Our noble quest was lost!",
});

// What THIS seat reads when the war ends, in the order it reads it. A resignation names the act
// first and the outcome second (PM 11913: "the resign line comes first, then the outcome line").
// A cease fire has no winner (PB-200), so it gets no outcome sentence at all: the shared fact
// sentence from `resultNote` is the whole of that ending, and inventing a winner there would be a
// second rule. A spectator gets nothing - `isSeat` is the gate, and the non-seat branch of `forSeat`
// carries no `end` key at all, so a watcher's payload is byte-identical to what it was.
export function endLinesFor(match, side) {
  if (!isSeat(side)) return [];
  const result = resultOf(match);
  if (!result) return [];
  const lines = [];
  if (result.reason === "resignation" && result.by) {
    lines.push(result.by === side ? END_SENTENCES.resigned : END_SENTENCES.opponentResigned);
  }
  if (result.winner === "blue" || result.winner === "red") {
    lines.push(result.winner === side ? END_SENTENCES.triumphed : END_SENTENCES.lost);
  }
  return lines;
}

// The one sentence that ended the match, written once on the server so the end screen and the log
// cannot disagree about why it ended. Resignation keeps its own note, which lobby writes.
export function resultNote(match) {
  const result = resultOf(match);
  if (!result) return "The match is over.";
  const who = sideWord(result.winner);
  if (result.reason === "ceasefire") {
    // Both sides agreed, so neither won: the sentence names the round and says so plainly.
    const at = result.ceasefire && Number.isInteger(result.ceasefire.round)
      ? " at round " + result.ceasefire.round
      : "";
    return "The war ended by cease fire" + at + ". Neither side won.";
  }
  // PB-199 (a): a resignation has no capital to name, so the sentence names the side that resigned
  // and the side that won. Written here, once, so the end screen, the log line and the film cannot
  // disagree about it; a saved match that ended before `side` existed keeps the bare "<Side> wins."
  if (result.reason === "resignation" && result.by && result.winner) {
    return sideWord(result.by) + " resigned. " + who + " wins.";
  }
  // T-034 step 3: an abandoned war and a dropped war are named as themselves. The card's ruling is
  // that both are a rated loss for the side that was not there, but "resigned" would be a different
  // fact about the player, so the sentence says which one happened.
  if (result.reason === "forfeit" && result.by && result.winner) {
    const why = String(match.endReason || result.reason) === "disconnect"
      ? " dropped out and did not return"
      : " abandoned the war";
    return sideWord(result.by) + why + ". " + who + " wins.";
  }
  if (result.reason === "capitals" && result.lastCapital && result.lastCapital.name) {
    const n = result.capitals.length;
    return who + " wins: " + result.lastCapital.name + " fell at round " + result.lastCapital.round +
      ", and " + who.toLowerCase() + " holds every capital (" + n + " of " + n + ").";
  }
  return result.winner ? who + " wins." : "The match is over.";
}
