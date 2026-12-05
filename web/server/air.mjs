// Aircraft are a resource, not a piece. Owner: integrator (node `air`, order 275).
//
// A mission costs the aircraft its flying time - it is INACTIVE for a number of rounds and
// cannot be ordered anywhere until that expires. The counts are the booklet's, from
// docs/POLISH_LOOP.md: an air mission is inactive 8 rounds, a scramble 4. Nothing here carries
// a damage number: a strike either catches cargo (which cannot defend itself) or does nothing
// that can be measured, and says so.

import { CELL_W, boardPayload } from "./board.mjs";
import { layerOf } from "./placement.mjs";
import { rules, combatRules } from "./rules.mjs";
import { applyDamage, ensureStrength, squaredDistance } from "./combat.mjs";
// PB-468 step 2: the original draws two uniform 0..99 rolls at mission launch (FUN_15f4_0598), so the
// mission outcome reads the same seeded stream every other rolled rule on a match reads.
import { draw, matchSeedOf, seedOf } from "./rng.mjs";
import { readyRoundOf } from "./readiness.mjs";
// PB-491: the cold war refuses an air mission ("Only during war"), so this module reads the same
// peace fact the lobby and the view read - one predicate, not a second reading of `match.peace`.
import { peaceActive } from "./peace.mjs";
import { queueOilLoss } from "./resources.mjs";
import { resourceSpec, spendOil, oilUsesReserve } from "./resources.mjs";
// PB-300: the refusals below name a piece the way a player reads it ("Tank 2"), never by its wire key.
import { pieceEcho, pieceRef } from "./labels.mjs";

// The mission costs in rounds. They are tunables, so they live in config/game.json's air block and
// nowhere else: this module used to keep its own copy (8 and 4), which is a second source of truth
// for the same number. The booklet's 8 and 4 are what the config file records; the file wins.
function missionCosts() {
  const air = (rules() && rules().air) || {};
  const strike = Number(air.strikeRounds);
  const patrol = Number(air.patrolRounds);
  // A transfer's round cost is MEASURED (PB-526): FUN_1ac5_09c4 @ 1ac5:09c4 pushes 8 into
  // FUN_1c0d_0cb4 at :8567, the same nibble add the strike uses. The manual prints no number, so
  // this key is the recovered one; 0 is still read as "no charge" so the value stays tunable in
  // one place instead of being written into this module.
  const transfer = Number(air.transferRounds);
  // Manual p.25 (l.777): a CAP flown while the aircraft is still inactive is LESS EFFECTIVE, but the
  // amount was never recovered (decompiled.c has no air path at all) and a scramble resolves no
  // damage here, so there is nothing to scale yet. The file's factor is the lever and its source line
  // says UNVERIFIED; no reduction is invented in code.
  const inactivePatrolFactor = Number(air.inactivePatrolFactor);
  return {
    strike: Number.isFinite(strike) && strike > 0 ? Math.floor(strike) : 0,
    patrol: Number.isFinite(patrol) && patrol > 0 ? Math.floor(patrol) : 0,
    transfer: Number.isFinite(transfer) && transfer >= 0 ? Math.floor(transfer) : 0,
    inactivePatrolFactor: Number.isFinite(inactivePatrolFactor) && inactivePatrolFactor >= 0 && inactivePatrolFactor <= 1
      ? inactivePatrolFactor : 1,
  };
}

function modeFor(name) {
  const costs = missionCosts();
  if (name === "strike") return costs.strike > 0 ? { rounds: costs.strike, type: "strike" } : null;
  // PB-157: the bombing run is the strike's twin in cost and resolution; the original's own
  // strike handler is the one measured (FUN_1ac5_0dbe), so it does not get a second roll or a
  // second round price here.
  if (name === "bomb") return costs.strike > 0 ? { rounds: costs.strike, type: "bomb" } : null;
  if (name === "patrol") return costs.patrol > 0 ? { rounds: costs.patrol, type: "scramble" } : null;
  return null;
}

// PB-157: the bombing run's numbers, read from config like every other tunable.
// FUN_1ac5_0dbe @ 1ac5:0dbe, decompiled.c 8768-8782; MANUAL p.25.
function bombRules() {
  const air = (rules() && rules().air) || {};
  const number = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    cashM: number(air.bombCityCashM, 125),
    unreadyRounds: Math.floor(number(air.bombCityUnreadyRounds, 5)),
    oilLoss: number(air.bombOilLoss, 1000),
  };
}

// A bombing run names a city, base, oil field or capital. PB-171: "capital" is in the list because
// the refusal that kept it out was ours, not the archive's - the manual's bombing text names "an
// unoccupied enemy city, base, or oil field" with no capital exception, and FUN_1ac5_0dbe carries no
// subtype 1/2 test (the 125 M / +5 branch is reached by capitals). The kind test itself stays: it is
// what refuses water, a dock and a bare cell. PROVISIONAL, UNVERIFIED pending the DOSBox experiment.
const BOMB_SITE_KINDS = new Set(["city", "base", "facility", "capital"]);

export const STRIKE_NOTE = "Air strike.";
// PB-478: there is no one-sentence "bombing run" note any more. The exe prints a bombing run's
// sentence only when the run LANDS, and it prints one of two ids chosen by the target's kind:
// FUN_1ac5_0dbe @ 1ac5:0dbe (:8780-8795) reads the site type, sends 0x10 for anything but a type-5
// site and 0x12 for a type-5 one (an oil field), each through FUN_1ac5_0968 (:8496-8520) which flips
// the id for the other admiral (`param_1 ^= 1`) - so the catalogue at DS:0x5052 resolves the four
// ids to exe_strings.txt:249 "Enemy city bombed", :451 "Our city bombed", :252 "Enemy oil site
// bombed", :454 "Our oil site bombed". log.mjs holds those four literals; this module only tags the
// result event with which pair it is (`bombTarget`), so the wording has one home.
export const REACH_NOTE = "Reach is limited by the aircraft's range.";
export const INACTIVE_CAP_NOTE = "Scramble. The aircraft was still away, so this CAP adds its rounds to the time it owes. It is less effective than a fresh one.";
// Manual printed p.22 and p.25 rule 3 name a minor loss and print no number; config carries it.
export const PARADROP_NOTE = "Paradrop. The infantry pays its strength cost.";

// The site kinds an air unit may be based at. ONE list, exported, because three rules read the same
// fact and a duplicate is how they drifted apart: capture destroys the enemy aircraft based on the
// captured strip (below, and `economy.occupy`), a transfer rebases the plane only onto one of these
// (manual printed p.22: "Air units may only be transferred to cities, bases, and aircraft
// carriers"), and a mission has to be flown from one of these or from a carrier. A dock is NOT in
// this list even though the manual names ports for ships: p.22 names cities, bases and carriers.
export const AIRSTRIP_KINDS = new Set(["city", "capital", "base", "facility"]);

export function isAirStrip(kind) {
  return AIRSTRIP_KINDS.has(String(kind));
}

// Is this piece an aircraft? It is the same question placement asks to pick an occupancy layer, so
// this delegates instead of restating it (T-029). The body used to test `kind === "aircraft"` alone
// and silently dropped placement.layerOf's second arm (`domain === "air"`): a piece shaped
// {kind:"tank", domain:"air"} was air to the placement mask, economy's capture pass and combat, and
// ground to this walker. Latent today - no kind in config/game.json carries domain "air" - which is
// exactly why it needed the unit test in web/test/nodes/t029_air_predicate.mjs rather than a board pin.
export function isAircraft(piece) {
  return layerOf(piece) === "air";
}

// PB-540 commit 2: the manual's TWO circles (p.25) are MEASURED and PER ERA. `reach` is the larger
// "maximum air radius"; a mission target and a drop destination lie inside the smaller "restricted
// air radius", and only an UNLOADED transfer may use the maximum one.
//
// FUN_20b1_16c8 @ 20b1:16c8 (decompiled.c:13801-13813) writes both words from ONE index, in one
// if-block: :13806-13807 write 15 to DS:0xe3e4 and 100 to DS:0xe2a8 when DS:0x19e is 2 or 3;
// :13810-13811 write 10 and 0x46 (70) otherwise, i.e. for indexes 0, 1 and 4. :13807 and :13811 are
// the ONLY writes to DS:0xe2a8 in the image, so the maximum takes its era from that same 0x19e and
// from no second index - no era can pair a 15 circle with a 70 maximum or a 10 circle with a 100 one.
// :13813 then writes DS:0xc704 := DS:0xe3e4 squared. DS:0x19e is the era index in ERAS order -
// 0=1918, 1=1942, 2=1986, 3=2023, 4=9999 (docs/re/ERA_SETUP.md:149-152; B3_CAPITALS.md:56;
// economy.mjs:843; discoveries.mjs:23-24; match.mjs:25) - so 15/100 belongs to 1986 and 2023.
// PB-493 measured this pair on 2026-12-02, a day before this card opened ("0xc704 = 0xe3e4^2 written
// at :13813 = 225 in 1986/2023 (0x19e 2/3), 100 in 1918/1942/9999"); the 6 this key carried was
// already refuted in that same note. The stand-in outlived its own refutation by one day - the fresh
// half of the change is the per-era wiring, not the numbers.
//
// The two caps are WARTIME caps and that is a second clause, not a property of the radius:
// :8278-8283 sets both 0xe2a8^2 and 0xc704 to 0xfde9 (65001) when DS:0x1478 != 0, and :8305-8308
// then bars the order with catalogue 0xba; the inclusive compare is :8312. PB-500's scope note binds
// this lane: the 0x00b gate lives in the air/paradrop/transport designation lane only. The port
// discharges the lift earlier - sendMission's PB-491 war gate refuses a drop while the cold war
// stands, before this circle is read - so the drop's destination check is war-only by that named
// clause; if that gate ever moves, the 65001 lift moves with it.
//
// config/game.json carries both keys as per-era maps. The era ALWAYS comes from match.era: a static
// number would hand 9999 a 1986 circle, which is how the old stand-in 6 got in. An absent or unknown
// era THROWS: eraOf() (match.mjs:33-36) is the one place an absent value becomes a year, so a match
// reaching this table with no era, or with one outside the five, is malformed - and the old silent
// 1986 fallback is how a stand-in outlives its own refutation.
const ERA_KEYS = ["1918", "1942", "1986", "2023", "9999"];

function eraKeyOf(match) {
  const value = match ? match.era : undefined;
  if (value === undefined || value === null) {
    throw new Error("air.mjs eraKeyOf: this match carries no era (known: " + ERA_KEYS.join(", ") + ")");
  }
  const raw = String(value);
  if (!ERA_KEYS.includes(raw)) {
    // PB-540 rider (PM 12753 §5): every creation path clamps through eraOf() - match.mjs:85/135/220,
    // lobby.mjs:1082/1191/1504, and invite rows are eraOf(era) at :1504 - so an unknown era can only
    // arrive from a post-creation write. The old fallback handed such a room 1986's circles without a
    // word, which is how a stand-in survives. Name the raw value and let the caller's arm assert it.
    throw new Error("air.mjs eraKeyOf: unknown era " + JSON.stringify(raw)
      + " (known: " + ERA_KEYS.join(", ") + ")");
  }
  return raw;
}

// A circle is a CELL COUNT in config and a SQUARE in every comparison below (`paces` returns dist^2,
// and the exe's 0xc704 holds 0xe3e4 squared). 0 means "no circle configured" and keeps the old
// no-gate behaviour, so a malformed config cannot silently start refusing orders.
function airCircle(key, match) {
  const table = (rules().air || {})[key];
  const value = Number(table && typeof table === "object" ? table[eraKeyOf(match)] : table);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function airReach(match) {
  return airCircle("reach", match);
}

export function restrictedReach(match) {
  return airCircle("restrictedReach", match);
}

// The counts the badge shows: rounds left before this aircraft can fly again.
export function inactiveRounds(piece, round) {
  if (!piece) return 0;
  const until = Number(piece.inactiveUntil);
  if (!Number.isFinite(until)) return 0;
  return Math.max(0, Math.floor(until - (Number(round) || 0)));
}

function chebyshev(a, b) {
  const dx = Math.abs(Number(a.x) - Number(b.x));
  const wrap = Math.min(dx, CELL_W - dx);
  return Math.max(wrap, Math.abs(Number(a.y) - Number(b.y)));
}

// PB-540 commit 2: every air distance the exe compares with a circle is SQUARED EUCLIDEAN with the
// map's x-wrap - not Chebyshev and not Manhattan. calculate_distance @ 107e:0044 (:472-488) and its
// twin FUN_188b_0216 @ 188b:0216 (:6499-6515) are byte-for-byte the same test: |dx| > 0xa0 (160) is
// un-wrapped by adding 0x140 (320 cells = CELL_W) to the nearer point, then the caller gets
// dx*dx + dy*dy. Every gate compares that SQUARE against a SQUARE, so both levers below are squares:
// the loader pick is the literal 9 (dist^2 < 9, i.e. strictly under three spaces) and the target
// circle is 0xc704, the square of the word at DS:0xe3e4 (FUN_20b1_16c8 @ 20b1:16c8, :13806-13813).
// The berth search (baseFor) is the one place chebyshev survives: FUN_107e_4140 is the exe's
// five-ring scan of the map, and a ring is a chebyshev band, not a 0216 circle compare. Every gate
// this card owns - strike/bomb target, transfer destination and loader, drop destination and loader -
// now measures in `paces`.
export const DROP_CELLS = 3;
function paces(a, b) {
  const dx = Math.abs(Number(a.x) - Number(b.x));
  const wrap = Math.min(dx, CELL_W - dx);
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return wrap * wrap + dy * dy;
}

// A distance^2 printed for a player: whole cells when the square is exact, one decimal otherwise.
function cellDistance(square) {
  const cells = Math.sqrt(Number(square) || 0);
  return Number.isInteger(cells) ? String(cells) : cells.toFixed(1);
}

// A mission has to be flown from somewhere: a friendly city, base or capital (the same berth list a
// transfer accepts), or the cell a friendly carrier stands on. Manual printed p.22 names exactly
// those: cities, bases and aircraft carriers. This used to accept a `dock`/`docks` site and ANY
// non-transport sea piece, which is the T-021 divergence frodo flagged (room 4890): a plane could
// fly from a base that capture does not treat as an air strip, and from a hull the manual never
// names. Both are gone; the shared list is the point.
function baseFor(match, side, from) {
  const reach = airReach(match);
  if (reach <= 0) return null;
  // The berth bound stays chebyshev ON PURPOSE: FUN_107e_4140 is the exe's five-ring scan, and a
  // ring is a chebyshev band. The circle gates below are the 0216 compares, and they use `paces`.
  const candidate = (cell) => cell && chebyshev(from, cell) <= reach;
  // PB-325: the berth is a RULE, not the first site the array happens to list. An aircraft's base
  // is the strip it is standing on; failing that, the nearest friendly strip that can hold it, with
  // ties going to the lower site id (manual p.24-25: the unit "remains at its original base"). The
  // array-order `find` this replaces picked whichever site the match happened to store first, so a
  // plane bought at London could be briefed from Paris and the Air dialog named the wrong strip.
  const strips = (match.sites || []).filter((site) => site && site.owner === side && isAirStrip(site.kind));
  const own = strips.find((site) => Number(site.x) === Number(from.x) && Number(site.y) === Number(from.y));
  if (own) return own;
  let home = null;
  let best = Infinity;
  for (const site of strips) {
    const d = chebyshev(from, site);
    if (d > reach) continue;
    if (d < best || (d === best && home && lowerSiteId(site, home))) {
      home = site;
      best = d;
    }
  }
  if (home) return home;
  return (match.pieces || []).find(
    (unit) => unit && unit.side === side && unit.kind === "carrier" && candidate(unit),
  ) || null;
}

// "Ties to the lower site id": numerically when both ids are numbers, as strings otherwise, so a
// match that names its sites "b7"/"b12" is still ordered by its own ids rather than by insertion.
function lowerSiteId(a, b) {
  const na = Number(a.id);
  const nb = Number(b.id);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na < nb;
  return String(a.id) < String(b.id);
}

// What this seat's aircraft can do right now, as choices rather than as prose: each plane, the
// rounds it still owes, and the two missions with what each one costs. The costs come from config,
// so the page cannot disagree with what the server charges.
export function airBriefing(match, side) {
  const costs = missionCosts();
  const reach = airReach(match);
  const restricted = restrictedReach(match);
  const planes = (match && Array.isArray(match.pieces) ? match.pieces : [])
    .filter((piece) => piece && piece.side === side && isAircraft(piece));
  return planes.map((plane) => {
    const left = inactiveRounds(plane, match.round);
    const base = baseFor(match, side, plane);
    return {
      id: plane.id,
      kind: plane.kind || null,
      x: Number(plane.x),
      y: Number(plane.y),
      roundsLeft: left,
      ready: left === 0,
      // A mission needs somewhere to fly from. Without a city, base or carrier in reach the choice
      // exists on the page but is refused by the server, and this says which.
      reach: reach > 0 ? reach : null,
      // PB-178: the smaller circle a mission's target must lie inside (manual p.25). Shipped with
      // the briefing so the PAGE can refuse a far click before it becomes an order; the server
      // refuses it again on its own, which is what makes the rule true for any client.
      restrictedReach: restricted > 0 ? restricted : null,
      // PB-296a, manual p.25: the loader must be within 3 spaces of the plane's START. The number
      // ships with the briefing for the same reason the circles do - the page picks a loader and
      // must test the printed rule, not keep a second copy of it.
      loadCells: LOAD_CELLS,
      // PB-540: the same number for a DROP's infantry pick. Manual p.25 puts the loader "within
      // three spaces of the air unit's start point"; the exe's pick path is one function for both
      // orders (:9819-9840), so the page tests the one figure here in the exe's own metric.
      dropCells: DROP_CELLS,
      // True when a friendly carrier holds the plane's own cell: a carrier-based plane can fly no
      // loaded transfer (the same sentence). The page needs it to say why before the click.
      carrierBased: basedOnCarrier(match, side, plane),
      base: base ? (base.name || base.id) : null,
      canFly: Boolean(base),
      // PB-293 / manual l.777: a plane that still owes rounds may fly CAP and nothing else, and the
      // CAP ADDS its own rounds to what it owes. `allowed` is the server's answer, not the page's
      // guess, and an inactive plane lists the scramble alone - not three choices the server refuses.
      missions: [
        { mode: "patrol", label: "Scramble (CAP)", rounds: costs.patrol, allowed: true,
          note: left === 0 ? null
            : "Flown while inactive: it adds " + costs.patrol + " rounds to the " + left + " this aircraft already owes." },
        { mode: "strike", label: "Strike", rounds: costs.strike, allowed: left === 0 },
        // A bombing run hits an empty enemy city, base or oil field (PB-157).
        { mode: "bomb", label: "Bomb", rounds: costs.strike, allowed: left === 0 },
        // PB-296b: the paradrop is a mission too (p.25 rules 1-3), flown by this plane, so it is
        // priced like one and is absent - not greyed - while the plane is inactive or carrier-based,
        // the same shape PB-293 ruled for an inactive plane's menu.
        { mode: "drop", label: "Paradrop", rounds: costs.strike,
          allowed: left === 0 && !basedOnCarrier(match, side, plane),
          // PB-338: the sentence names the duration it asks about. It used to end at "goes
          // unready", so the one mission whose price a player cannot infer (the plane stays home,
          // so nothing on the board moves) was the one whose title carried no figure at all
          // (PM 10488 §2). N is the same field the order charges, interpolated here so the seat
          // payload and the page's visible label cannot disagree.
          note: "Pick an infantry to drop, then a land cell that is not an enemy city or unit. The aircraft stays home and goes unready for " + costs.strike + " rounds." },
        // A transfer rebases the plane instead of flying a mission (manual p.22: "Air units may
        // only be transferred to cities, bases, and aircraft carriers"). Its round cost comes from
        // config (air.transferRounds = 8, MEASURED at FUN_1ac5_09c4 :8567). PB-526: the exe has no
        // readiness gate, so an unready plane is still offered the transfer and the charge stacks.
        { mode: "transfer", label: "Transfer", rounds: costs.transfer, allowed: true },
      ].filter((mission) => mission.allowed && (mission.mode === "transfer" || mission.rounds > 0)),
    };
  });
}

// A transfer rebases the aircraft (manual printed p.22: "Air units may only be transferred to
// cities, bases, and aircraft carriers"). The target is a friendly city, base, capital or
// facility cell, or the cell a friendly carrier stands on. A ground or sea piece already on that
// cell does not block the transfer: the air layer is separate from the ground one (T-021).
//
// The range is the measured `air.reach` the missions use (PB-540 commit 2: 100 cells in 1986/2023,
// 70 in 1918/1942/9999, the word at DS:0xe2a8 in FUN_20b1_16c8), resolved from match.era. The round
// cost is air.transferRounds = 8, MEASURED at FUN_1ac5_09c4 :8567 (PB-526), and it ADDS to any
// unready the plane already carries, capped at 15. How many aircraft may base on one site is Q50's
// first sub-item and is deliberately NOT capped here.
export const TRANSFER_NOTE = "Transfer.";
export const TRANSFER_LOADED_NOTE = "Transfer. The infantry rides with the aircraft.";
// PB-528 (PM 12606): the accepted transfer used to answer with a sentence that named neither the
// destination nor the wait it had just caused ("...rebases to the base you pick"), and the page never
// said it at all - the message bar kept the previous line, so a successful transfer read like a
// refusal. The wording is a PORT CHOICE, UNVERIFIED against the archive (it prints no transfer line);
// what is not a choice is that the player is told where the plane went and how long it is unready,
// because both are facts the order just produced. One line per order, composed from the order's own
// result: the berth's own name (or "a carrier"), and `inactiveRounds` after the charge was added.
export function transferNote(berth, unready, loaded = false) {
  const wait = Number(unready) || 0;
  const ready = wait <= 0
    ? "ready now."
    : "unready " + wait + (wait === 1 ? " more round." : " more rounds.");
  return (loaded ? TRANSFER_LOADED_NOTE : TRANSFER_NOTE) + " Rebases to " + berth + "; " + ready;
}

// PB-296a, manual printed p.25: "A loaded transfer needs infantry within 3 spaces of the plane's
// START and entrenched, with the destination a friendly city or base inside the restricted radius.
// A carrier-based plane can do neither a loaded transfer nor a paradrop." The 3 is the printed
// page's, not a recovered number: config/game.json has no key for it (nothing in the archive reads
// one), so it is carried here WITH its citation instead of inventing a lever no producer reads.
export const LOAD_CELLS = 3;

// PB-526: the exe's unready nibble is capped at 0xF. FUN_1c0d_0cb4 adds n to the low nibble of
// piece[0x13a0] and clamps it (decompiled.c:4822-4833: the pass decrements once per round and sets
// the ready bit at 0; the add side caps at 15). A transfer's charge therefore never pushes the wait
// past 15 rounds, and never shortens it.
export const UNREADY_CAP = 15;

// PB-576: the scramble's write-back constant. FUN_1ac5_0dbe @ 1ac5:0dbe calls FUN_1c0d_0cb4 with
// (nearest enemy aircraft, 4) at decompiled.c:8735-8739 - the same nibble add a transfer charges 8,
// and NOT the transfer's number (config's transferRoundsSource already records that the old 4 was
// this rule). It is the exe's literal, so it is carried here with the citation, not re-read from
// `air.patrolRounds`: a CAP's cost and a scrambler's punishment are two rules that happen to share
// the digit.
export const SCRAMBLE_ROUNDS = 4;

// A plane is carrier-based when a friendly carrier holds the cell it starts on. The berth search
// already treats that cell as a legal home (baseFor), so this asks the same question the page's
// "carrier" berth does, for the one rule the printed page ties to it.
function basedOnCarrier(match, side, plane) {
  const at = { x: Number(plane.x), y: Number(plane.y) };
  return (match.pieces || []).some(
    (unit) => unit && unit !== plane && unit.side === side && unit.kind === "carrier" &&
      Number(unit.x) === at.x && Number(unit.y) === at.y,
  );
}

// An aircraft based at a city, base or capital is DESTROYED when that site is captured, not stranded
// or displaced. This is a RECOVERED RULE, not the remake's choice: Manual printed p.10 ("City
// Conquest") - "note that the enemy air unit was destroyed when you took the city. Capturing the air
// strip is the most certain way of destroying enemy air units." economy.occupy enforces it inside the
// capture pass that flips the owner byte, and emits a `destroyed` event that names the site.
//
// Two cases stay UNVERIFIED and are recorded as Q50 sub-items: an aircraft already airborne on a
// mission when its base falls, and an aircraft based on a carrier (a piece, not a site - out of scope
// for a capture, since carriers change hands only by combat).

export function transferPlane(match, side, pieceId, target) {
  if (!match || !Array.isArray(match.pieces)) return { error: "There is no match to rebase in." };
  if (match.over) return { error: "The match is over." };
  const plane = match.pieces.find((piece) => piece && piece.id === String(pieceId));
  if (!plane) return { error: "No such aircraft" + pieceEcho(pieceId) + "." };
  if (plane.side !== side) return { error: "That aircraft belongs to " + plane.side + "." };
  if (!isAircraft(plane)) return { error: "Only an aircraft is transferred." };
  // PB-526 (PM 12583 s3): the exe has NO readiness gate on a transfer. FUN_1ac5_09c4 @ 1ac5:09c4
  // validates owner, target site side and range, then charges the plane (decompiled.c:8567); the
  // old refusal here was the port's own invention and is removed. An unready plane may transfer and
  // the charge STACKS onto the unready it already carries.

  const x = Number(target && target.x);
  const y = Number(target && target.y);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: "A transfer needs a whole cell." };
  const wx = ((x % CELL_W) + CELL_W) % CELL_W;
  if (y < 0 || y > 135) return { error: "That site is off the map." };

  // PB-296a: `load` names the infantry that rides. The loader is tested from the plane's START, so
  // the origin is read before anything moves; an unknown key is a refusal, never a silent no-op -
  // that silence was the whole measured gap.
  const loadKey = target && (target.load ?? target.loadId);
  const loaded = loadKey !== undefined && loadKey !== null && String(loadKey) !== "";
  let rider = null;
  if (loaded) {
    rider = match.pieces.find((unit) => unit && String(unit.id) === String(loadKey));
    if (!rider) return { error: "No such unit to load: " + loadKey + "." };
    if (rider === plane) return { error: "An aircraft cannot carry itself." };
    if (rider.side !== side) return { error: "That unit belongs to " + rider.side + "." };
    if (rider.kind !== "infantry" || rider.domain === "sea" || rider.transport === true) {
      return { error: "Only infantry can be carried by an aircraft." };
    }
    if (basedOnCarrier(match, side, plane)) {
      return { error: "A carrier-based aircraft cannot make a loaded transfer." };
    }
    const away = paces(plane, rider);
    if (away >= LOAD_CELLS * LOAD_CELLS) {
      return { error: "The infantry must be within " + LOAD_CELLS + " cells of the aircraft's start"
        + " (it is " + cellDistance(away) + ")." };
    }
    if (rider.entrenched !== true) {
      return { error: "The infantry must be entrenched before it can be loaded." };
    }
  }

  // The site on that cell, if any: a friendly city/base/capital/facility is a berth.
  const site = (match.sites || []).find(
    (entry) => entry && Number(entry.x) === wx && Number(entry.y) === y,
  );
  const siteOk = Boolean(site) && site.owner === side && isAirStrip(site.kind);
  const carrier = (match.pieces || []).find(
    (unit) => unit && unit !== plane && unit.side === side && unit.kind === "carrier" &&
      Number(unit.x) === wx && Number(unit.y) === y,
  );
  const where = site && site.name ? String(site.name) : (site ? String(site.kind) : "");
  if (!siteOk && !carrier) {
    if (site && site.owner !== side) return { error: "Can't transfer there: " + where + " is not yours." };
    return { error: "Can't transfer there: air units go only to a friendly city, base or carrier." };
  }
  // Manual printed p.25: a LOADED transfer lands at "a friendly city or base", not on a carrier -
  // the same sentence that forbids a carrier-based plane from flying one.
  if (loaded && !siteOk) {
    return { error: "A loaded transfer lands at a friendly city or base, not on a carrier." };
  }

  // PB-178 + p.25: only an UNLOADED transfer may use the maximum radius. A loaded one is held to the
  // restricted circle; a 0 means the config carries no circle at all, and the gate then falls back to
  // `reach` rather than silently refusing every loaded order. PB-540 commit 2: the exe compares
  // FUN_188b_0216's SQUARE with 0xc704, so this gate measures in `paces`, not chebyshev.
  const reach = airReach(match);
  const circle = loaded ? (restrictedReach(match) || reach) : reach;
  const away = paces(plane, { x: wx, y });
  if (circle > 0 && away > circle * circle) {
    if (loaded) {
      return { error: "That site is outside the loaded transfer's restricted radius (" + circle + " cells)." };
    }
    return { error: "That site is out of the aircraft's transfer range (" + reach + " cells)." };
  }

  const from = { x: Number(plane.x), y: Number(plane.y) };
  plane.x = wx;
  plane.y = y;
  plane.path = [];
  plane.pace = 1;
  plane.readyAnnounced = false;
  plane.loaded = null;
  if (rider) {
    // The infantry rides and lands on the same cell; a move costs it its entrenchment, which is
    // move.mjs's own rule for any move order (config combat.entrench: "reverts: a move order").
    rider.x = wx;
    rider.y = y;
    rider.path = [];
    rider.pace = 1;
    rider.entrenched = false;
    rider.movedRound = Number(match.round) || 0;
  }
  // PB-526: ADD the cost to the unready the plane already carries, capped at 15, exactly as
  // FUN_1c0d_0cb4 does with the 0x13a0 nibble (`FUN_1ac5_09c4 :8567` pushes 8; the nibble add is
  // decompiled.c:4822-4833, cap 0xF). Overwriting `round + cost` would have let a transfer SHORTEN
  // an unready plane's wait. The figure is config's air.transferRounds (8, MEASURED - see the
  // source note); this module hard-codes neither a free transfer nor a price.
  const cost = missionCosts().transfer;
  const now = Number(match.round) || 0;
  if (cost > 0) {
    const remaining = inactiveRounds(plane, now);
    plane.inactiveUntil = now + Math.min(UNREADY_CAP, remaining + cost);
  }
  // PB-528: the line the player reads names the berth this order actually used (a site's own name,
  // or "a carrier") and the wait the charge actually left on the plane - both read AFTER the add, so
  // the sentence cannot disagree with the piece the room frame hands back.
  const berth = siteOk && where ? where : "a carrier";
  return {
    ok: true,
    piece: plane,
    events: [{
      type: "transfer",
      side,
      pieceId: plane.id,
      x: wx,
      y: y,
      from,
      load: rider ? rider.id : null,
      round: now,
      unready: inactiveRounds(plane, now),
      to: berth,
      note: transferNote(berth, inactiveRounds(plane, now), Boolean(rider)),
    }],
  };
}

// ============================================================================================
// PB-468 step 2 - AN AIR MISSION CAN FAIL. The resolver, ported from the exe's own bytes.
//
// The decisions below are not guesses; each cites the routine and the export line:
//   * FUN_1ac5_0dbe @ 1ac5:0dbe (decompiled.c 8679-8823) is the mission resolver. It launches the
//     aircraft, draws two rolls, works out a failure percentage, and then either resolves a dogfight
//     (local_e < 9) or a plain percentage check. A mission that fails resolves NO ground damage.
//   * FUN_15f4_0598 @ 15f4:0598 (decompiled.c 4610-4637) puts two uniform 0..99 rolls in 0x1488 and
//     0x148a. Both are drawn at launch whether or not the second is read, so this module draws two.
//   * FUN_1ac5_1206 @ 1ac5:1206 (decompiled.c 8863-8905) picks the interceptor: the MINIMUM dist^2
//     over all 30 unit slots, starting at 0x65 = 101. There is no distance filter - 0x19 at :8874 is
//     a write-back gate on that starting value, not a radius - so anything with dist^2 < 101 (ten
//     spaces, manual p.25's number) lowers local_e. A NON-READY interceptor's dist^2 is doubled
//     (:8882-8885, status bit 8 clear).
//   * local_a = 0x3c + (7 < nibble) * 10 - (local_e >> 1), and the test is `100 - local_a < roll`
//     (:8727-8729). Roll is 0..99 and the compare is strict, so the chance is local_a - 1 percent:
//     9% with no interceptor, doubling nothing. Porting local_a AS the percentage would be one high.
//   * FUN_1ac5_1156 @ 1ac5:1156 (decompiled.c 8830-8855) is the dogfight. Its thresholds give, with
//     a READY interceptor, 50/25/25 across both-fly / interceptor-lost / attacker-lost and with an
//     UNREADY one 50/40/10 - and the READY case's 50 is not the UNREADY case's 50: the exe's
//     `return 0` covers both "the scrambler never arrives" (:8845-8847, no kill at all) and "the
//     interceptor is destroyed" (:8849-8851), so an UNREADY interceptor's 50 splits 25 no-engagement
//     + 25 interceptor-lost. The manual's "even battle" is not in the code, and neither is the
//     35/50/15 this card first carried. The bands are read out of the branch itself
//     (`dogfightOutcome`, four outcomes), not restated as a table.
//   * :8732-8745 splits a PLAIN failure (no dogfight) into two decoded outcomes: the top local_a/3 of
//     the failing rolls is a shoot-down, and there the roll's parity picks the victim (even, or no
//     interceptor at all -> the attacker; odd -> the interceptor). Every other failing roll is an
//     ABORT: both aircraft fly home and the mission is wasted.
//   * The message ids: FUN_1ac5_0968 @ 1ac5:0968 (decompiled.c 8501-8521) takes an id in 0xe..0x15,
//     does `param_1 ^= 1` for one of the two seats and prints that entry, so each id is a PAIR of
//     seat-flipped sentences. The abort branch prints 0x14 (:8762-8766); the shoot-down branch returns
//     after the kill with no sentence at all. PM 11935 orders the port's attacker line on every
//     failed or aborted mission, so "Our air mission failed" (exe_strings.txt:449, 3f2b:4215 - the
//     entry immediately before "We repelled an air mission" at 3f2b:422c) covers both, and that is a
//     PORT DECISION recorded here: the exe prints it on the abort only.
//   * The defender's sentence is ":630 \"We repelled an air mission\"" on a failed or aborted mission
//     it can SEE - the PB-463 derivation (bar:true, untagged, no cell), re-hooked to this event and
//     never to a zero-hit strike, which is what 11913 parked.
// A TRANSFER (and a paradrop, which the original resolves in FUN_1ac5_09c4 and this card did not
// decode) never fails: sendMission returns before this code for both.
// ============================================================================================
export const AIR_FAILED_NOTE = "Air mission failed.";
export const AIR_REPELLED_NOTE = "Air mission repelled.";

function interceptRules() {
  const air = (rules() && rules().air) || {};
  const spec = air.intercept && typeof air.intercept === "object" ? air.intercept : {};
  const number = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    basePercent: number(spec.basePercent, 60),      // 0x3c in `local_a = ...`
    typeBonus: number(spec.typeNibbleBonus, 10),    // (7 < nibble) * 10
    rangeStart: number(spec.rangeStart, 101),       // local_e = 0x65
    dogfightBelow: number(spec.dogfightBelow, 9),   // if (local_e < 9)
    nibble: spec.typeNibble && typeof spec.typeNibble === "object" ? spec.typeNibble : null,
  };
}

// The 0x906 kind nibble, behind ONE port kind -> nibble map (config `air.intercept.typeNibble`).
// MEASURED (PB-470): DS:0x2e22 holds 01 02 07 08 09 for purchase kinds 0..4, and FUN_1ac5_008e
// writes that byte into the new piece's 0x906 at :8183; FUN_1ac5_0dbe reads the same byte back at
// :8724 (`& 0xf`) for the +10. 1/2/7/8/9 = infantry/tank/submarine/cruiser/carrier is the numbering
// COMBAT.md s2 measured against live legs, so the +10 lands on a cruiser and a carrier - the
// manual's "rises near cruisers and carriers". 0x1a01 is NOT the source: its first ten bytes are
// 00 01 02 01 02 01 02 03 04 05, which is not a kind -> nibble map. A kind the map does not name
// answers 0, i.e. no bonus - never an invented class.
export function typeNibbleOf(kind) {
  const ruleset = interceptRules();
  const name = String(kind === undefined || kind === null ? "" : kind);
  if (ruleset.nibble && Object.prototype.hasOwnProperty.call(ruleset.nibble, name)) {
    const mapped = Number(ruleset.nibble[name]);
    return Number.isFinite(mapped) ? mapped : 0;
  }
  const measured = (combatRules() && combatRules().damageKind) || {};
  const fallback = Number(measured[name]);
  return Number.isFinite(fallback) ? fallback : 0;
}

// `match.airRng` is the air stream's state, kept on the match object so a reload replays the same
// rolls (the nukes module keeps its own the same way). Seeded apart from the nuke stream so the two
// rules do not draw the same numbers from one seed.
function airRng(match) {
  if (!match.airRng || typeof match.airRng !== "object") match.airRng = {};
  const box = match.airRng;
  if (!Number.isInteger(box.state)) {
    // A host that runs the SUITE spawns a LOOPBACK server with OPENCHQ_AIR_SEED, so a socket pin
    // that grades a mission's damage is not a coin toss. The seed is honoured only when the server
    // is bound to 127.0.0.1 AND holds the fixture token. The token on its own is NOT a test-mode
    // marker: the deployed host holds it too (live leg accounts register with it, PB-422), so a
    // token-only gate left production one variable - OPENCHQ_AIR_SEED - away from fixed rolls
    // (measured 2026-12-01: the live service has OPENCHQ_TEST_TOKEN, OPENCHQ_WEB_HOST=0.0.0.0 and
    // no seed). A loopback bind is the one property a host cannot have and still serve traffic, so
    // nothing settable on the live service can fix the odds. The odds themselves are graded
    // unforced in pb468_air_fail, and arm (j) pins both directions of this gate.
    const forced = Number(process.env.OPENCHQ_AIR_SEED);
    if (Number.isInteger(forced) && process.env.OPENCHQ_TEST_TOKEN
      && process.env.OPENCHQ_WEB_HOST === "127.0.0.1") {
      box.state = forced >>> 0;
      return box;
    }
    // PB-486: the stream is per MATCH, not per era. `matchSeedOf` reads the seed `openMatch` stored
    // on the match (a room's own 32-bit number), so two fresh 1986 rooms no longer draw the same
    // first roll. There is no era fallback here: `matchSeedOf` returns only a STORED seed. A room
    // always reaches this line with one - `openMatch` mints a seed for every fresh room, and
    // `rooms.withCapitalSet` mints and stores one for any loaded row that lacks it, whether or not
    // that row still needs a capital set rebuilt (a row that kept its capitals and lost its seed was
    // the whole PB-486 bounce). A match that has none never came through either door: it is a bare
    // test FIXTURE, and it streams on `seedOf("air:")`, the fixture constant arm (g) pins.
    box.state = seedOf("air:" + String(matchSeedOf(match) ?? "")) >>> 0;
  }
  return box;
}

// One rnd(100), 0..99, off the match's own air stream.
export function airRoll(match) {
  const box = airRng(match);
  const step = draw(box.state);
  box.state = step.state;
  return Math.floor(step.value * 100);
}

// FUN_1ac5_1206: the enemy aircraft whose (doubled, if not ready) dist^2 from the TARGET is the
// smallest, starting at 101 so a 100 qualifies and a 101 does not. Returns null when nothing is
// closer than ten spaces - the plain-roll case.
export function nearestInterceptor(match, side, at, round) {
  const start = interceptRules().rangeStart;
  let best = start;
  let found = null;
  for (const piece of Array.isArray(match && match.pieces) ? match.pieces : []) {
    if (!piece || piece.side === side) continue;
    if (!isAircraft(piece)) continue;
    let d2 = squaredDistance(piece, at);
    if (!Number.isFinite(d2)) continue;
    // :8882-8885 - bit 8 clear means the aircraft is not ready, and its distance is doubled.
    if (inactiveRounds(piece, round) > 0) d2 = d2 * 2;
    if (d2 < best) {
      best = d2;
      found = piece;
    }
  }
  return found ? { piece: found, d2: best } : null;
}

// PB-576: the scramble write-back, FUN_1c0d_0cb4 @ 1c0d:0cb4 called from FUN_1ac5_0dbe at
// decompiled.c:8735-8739. The exe adds 4 to the aircraft's low timing nibble (0x13a0, clamped at
// 0xF by the same routine) and clears its ready bit (0x1364 & 0xf7) - so a plane that was ready
// owes 4 rounds from now, and a plane already away owes its remaining time plus 4. This port keeps
// both facts in `inactiveUntil` (the ready bit is derived: inactiveRounds == 0), so the write is
// now + min(15, owed + 4). Returns the rounds the aircraft owes after the write.
//
// No sentence is printed here: the port has no Log line for "an enemy plane was scrambled by your
// mission" (log.mjs's `scramble` case is the acting seat's own CAP), and PB-576 AC4 says to report
// that gap rather than invent wording.
export function scrambleAircraft(piece, round, rounds = SCRAMBLE_ROUNDS) {
  if (!piece) return 0;
  const now = Number(round) || 0;
  const owed = inactiveRounds(piece, now);
  piece.inactiveUntil = now + Math.min(UNREADY_CAP, owed + rounds);
  return inactiveRounds(piece, now);
}

// FUN_1ac5_1156, branch for branch, as FOUR outcomes - the exe's `return 0` covers two different
// branches, and conflating them killed an aircraft that survived:
//   roll2 < edge            -> 0 NO ENGAGEMENT: both aircraft live, both set unready, mission lands
//                              (:8845-8847 returns before any FUN_1ac5_08d4 call)
//   0x31 < roll2 < 0x4b     -> 3 INTERCEPTOR LOST: interceptor destroyed, message 0xe, mission lands
//   0x4b <= roll2 < 0x55    -> 2 ATTACKER LOST: attacker destroyed, message 0xf, mission fails
//   (and that 0x4b band only at a READY interceptor, where edge is 0)
//   everything else         -> 1 BOTH FLY: the mission is aborted
// `edge` is 0x19 for an UNREADY interceptor (status bit 8 clear) and 0 for a ready one, so the
// no-engagement band exists only when the scrambler is not ready: 25 of the 100 rolls.
export function dogfightOutcome(roll2, interceptorReady) {
  const edge = interceptorReady ? 0 : 0x19;
  if (roll2 < edge) return 0;
  if (0x31 < roll2) {
    if (roll2 < 0x4b) return 3;
    if (edge === 0 || roll2 < 0x55) return 2;
  }
  return 1;
}

// The whole resolution, pure: two rolls off the match stream, the interceptor search, and the branch
// the exe takes. `flown` false means NO damage is resolved; `killed` names the aircraft the branch
// destroyed, if any.
export function resolveAirMission(match, side, at, targetKind) {
  const cfg = interceptRules();
  const round = Number(match && match.round) || 0;
  const intercept = nearestInterceptor(match, side, at, round);
  // PB-576: :8735-8739, BEFORE the dogfight branch at :8741. The nearest enemy plane is scrambled
  // on every mission that found one, whether the mission goes on to dogfight, fails or lands - and
  // because FUN_1c0d_0cb4 clears the ready bit first, FUN_1ac5_1156 (:8833) reads that plane as
  // UNREADY in the dogfight the same mission may then fight. The pre-write readiness is still what
  // the search used (nearestInterceptor's doubling), so a plane already away was found on its
  // doubled distance, exactly as the exe searches at :8736 before the write at :8739.
  if (intercept) scrambleAircraft(intercept.piece, round);
  const localE = intercept ? intercept.d2 : cfg.rangeStart;
  const nibble = typeNibbleOf(targetKind);
  const localA = cfg.basePercent + (7 < nibble ? cfg.typeBonus : 0) - (localE >> 1);
  // Both rolls are drawn at launch, in the exe's order (0x1488 first, 0x148a second).
  const roll = airRoll(match);
  const roll2 = airRoll(match);
  const result = {
    localE,
    localA,
    nibble,
    roll,
    roll2,
    interceptor: intercept ? intercept.piece : null,
    flown: true,
    aborted: false,
    killed: null,
    branch: "flown",
  };
  if (localE < cfg.dogfightBelow) {
    // PB-598: FUN_1ac5_1156's own first act (:8844) is FUN_1c0d_0cb4(param_2,4) - a SECOND +4 on the
    // same plane, before it reads the second roll at :8845. FUN_1c0d_0cb4 ADDS and clamps the low
    // nibble at 0xF (:9555-9559), so a scrambler that reaches the mission owes the :8739 four AND
    // this four: 8 after starting ready, owed+8 (capped 15) after starting away. The distant CAP is
    // still 4 (:8739 only) - the manual's "inactive for only four rounds" (p.24) describes that case,
    // and this close case is the code's MANUAL-CONTRADICTED 8.
    if (intercept) scrambleAircraft(intercept.piece, round, SCRAMBLE_ROUNDS);
    const outcome = dogfightOutcome(roll2, intercept ? inactiveRounds(intercept.piece, round) === 0 : false);
    if (outcome === 0) {
      // :8845-8847 - the scrambler never gets there. Both aircraft are set unready (:8842-8843) and
      // the mission carries on: this is NOT a kill, and treating it as one destroyed a live aircraft.
      result.branch = "dogfight-no-engagement";
    } else if (outcome === 3) {
      result.branch = "dogfight-interceptor-lost";
      result.killed = "interceptor";
    } else if (outcome === 1) {
      result.branch = "dogfight-aborted";
      result.flown = false;
      result.aborted = true;
    } else {
      result.branch = "dogfight-attacker-lost";
      result.flown = false;
      result.killed = "attacker";
    }
    return result;
  }
  if (100 - localA < roll) {
    // :8732-8745. `shot` is local_a / 3 in the exe's unsigned integer division; the top `shot` rolls
    // of the failing band are a shoot-down, the rest abort with both aircraft intact.
    const shot = Math.floor(localA / 3);
    if (100 - shot <= roll) {
      result.flown = false;
      result.branch = "shot-down";
      result.killed = (roll & 1) === 0 || !intercept ? "attacker" : "interceptor";
    } else {
      result.flown = false;
      result.aborted = true;
      result.branch = "aborted";
    }
  }
  return result;
}

// The nibble source for a mission: a strike's target is the enemy piece standing on the cell; a
// bombing run's target is a SITE (the original reads the same 0x906 nibble off the site record, and
// that table is what PB-470 dumps). A cell with no object answers null -> nibble 0 -> no bonus.
function missionTargetKind(match, side, at) {
  const x = ((Number(at.x) % CELL_W) + CELL_W) % CELL_W;
  const piece = (match.pieces || []).find(
    (unit) => unit && unit.side !== side && Number(unit.x) === x && Number(unit.y) === Number(at.y),
  );
  if (piece) return String(piece.kind ?? "");
  const site = (match.sites || []).find(
    (entry) => entry && Number(entry.x) === x && Number(entry.y) === Number(at.y),
  );
  return site ? String(site.kind ?? "") : null;
}

// The odds a mission's own draws produced, as the client payload carries them. frodo 12138 item 2:
// only the FAILED branch published roll/localE/localA, so a mission that flew and HIT could not be
// read off the wire - exactly the case that proves the stream is per match. The launch event and
// every hit event carry the same five fields now, so one flown mission is one readable record.
function airOdds(resolution) {
  if (!resolution) return {};
  return {
    roll: resolution.roll,
    roll2: resolution.roll2,
    localE: resolution.localE,
    localA: resolution.localA,
    nibble: resolution.nibble,
  };
}

// PB-488 (frodo 12162): the two RAW DRAWS are the acting seat's record, never the defender's. The
// air stream is an LCG over a 32-bit state and a published 0..99 draw is ~6.6 bits, so a seat that
// reads both rolls off a few of its opponent's missions can narrow the state and predict that
// opponent's future rolls. `launch`, `strike_hit` and `air_mission_failed` all carry the same five
// fields, so this is the ONE seam that redacts them.
//
// The event list itself is shared - `pendingEvents` is one queue drained into the round's tick, and
// the film's frame stores those events verbatim for both seats - so the copy has to be made PER
// READER. Nothing is redacted in place: the actor's own ack, the queue and the stored film frame
// keep the draws, and a seat building its view drops them on its own copy.
//
// What survives for the other seat is the DERIVED odds (localE/localA/nibble), the branch, the kill
// and the sentence - everything the log and the replay print - so redaction removes the draws and
// nothing a seat is meant to read.
const MISSION_DRAWS = ["roll", "roll2"];

export function missionEventsForSeat(events, seat) {
  if (!Array.isArray(events)) return [];
  const reader = String(seat) === "red" ? "red" : "blue";
  return events.map((event) => {
    if (!event || typeof event !== "object") return event;
    const actor = event.side === "blue" || event.side === "red" ? event.side : null;
    if (actor === reader) return event;
    if (!MISSION_DRAWS.some((field) => event[field] !== undefined)) return event;
    const copy = { ...event };
    for (const field of MISSION_DRAWS) delete copy[field];
    return copy;
  });
}

// Send one mission. Returns { ok, piece, events } or { error }.
export function sendMission(match, side, pieceId, mode, target) {
  if (String(mode) === "transfer") return transferPlane(match, side, pieceId, target);
  // PB-491 (PM 12202 §3, card 0x009 "Only during war"; caller scope quoted in the node test):
  // THE ORIGINAL REFUSES AN AIR MISSION WHILE THE COLD WAR STANDS. FUN_1ac5_0390 @ 1ac5:0390 - the
  // target-click handler, entered from the click dispatcher at :9848 with the armed mission piece in
  // param_1 - refuses before it touches oil or the aircraft's readiness:
  //   * :8305-8308  `if (*(int *)0x1478 != 0) { uVar1 = 0xba; goto LAB_1ac5_04f7; }` -> the bar,
  //                 catalogue[0xba] = "air missions during war only";
  //   * :8399       `uVar1 = 9` into FUN_1eb5_000c with the armed mission piece -> catalogue[0x09]
  //                 = "Only during war".
  // 0x1478 is the mode word (`0xc8cc & 0x7f`): 0 only in a running wartime game, 2 in the cold war
  // (RE_E4 §2), so `!= 0` is "the war is not on". The card names 0x009, so that is the line the port
  // prints; the 0xba half is the same refusal on the bar in the exe and is named here so no reader
  // thinks it was missed. A TRANSFER is not a mission (it is the aircraft's own rebase, and the
  // original's peacetime transfer is a legal order - PB-245 AC5), so it keeps its own door above.
  // The refusal is the exe's: before the plane, the oil and the target, so it costs NOTHING.
  if (match && !match.over && peaceActive(match)) return { error: "Only during war" };
  // PB-296b: the drop is a mission - mode "drop" names the aircraft in pieceId and the infantry in
  // target.load - so the page's one mission door carries it and the lobby needs no second op.
  if (String(mode) === "drop") {
    const rider = target && (target.load ?? target.loadId);
    if (rider === undefined || rider === null || String(rider) === "") {
      return { error: "A paradrop needs an infantry to drop (target.load)." };
    }
    return paradrop(match, side, rider, target, pieceId);
  }
  if (!match || !Array.isArray(match.pieces)) return { error: "There is no match to fly in." };
  if (match.over) return { error: "The match is over." };
  const plane = match.pieces.find((piece) => piece && piece.id === String(pieceId));
  if (!plane) return { error: "No such aircraft" + pieceEcho(pieceId) + "." };
  if (plane.side !== side) return { error: "That aircraft belongs to " + plane.side + "." };
  if (!isAircraft(plane)) return { error: "Only an aircraft flies a mission." };

  const remaining = inactiveRounds(plane, match.round);
  const mission = modeFor(String(mode));
  if (!mission) return { error: "Missions are strike or patrol." };
  // PB-293, manual l.777: an inactive unit may fly NO mission except CAP, and a CAP flown while
  // inactive ADDS its cost to what the unit already owes. So the inactivity gate is per mode, not a
  // blanket refusal: a CAP passes it and pays round + cost on top of the timer it already carries.
  // The manual also calls that CAP "less effective"; the port's patrol resolves no damage, so there
  // is no effect to scale and no factor is invented here (UNVERIFIED - see the card).
  const isCap = String(mode) === "patrol";
  if (remaining > 0 && !isCap) return { error: `That aircraft is inactive for ${remaining} more rounds.` };

  const at = target && Number.isInteger(Number(target.x)) && Number.isInteger(Number(target.y))
    ? { x: Number(target.x), y: Number(target.y) }
    : { x: plane.x, y: plane.y };
  if (at.y < 0 || at.y > 135) return { error: "The target is off the map." };

  const base = baseFor(match, side, plane);
  if (!base) return { error: "No friendly city, base or carrier within reach." };

  // PB-157: validate the bombing target BEFORE the plane or the oil is spent. Every refusal
  // below leaves the aircraft ready, the target untouched and the budget whole.
  let bombTarget = null;
  if (mission.type === "bomb") {
    const wx = ((at.x % CELL_W) + CELL_W) % CELL_W;
    const site = (match.sites || []).find(
      (entry) => entry && Number(entry.x) === wx && Number(entry.y) === at.y,
    );
    if (!site) return { error: "A bombing run needs an enemy city, base or oil field." };
    if (site.owner !== "blue" && site.owner !== "red") {
      return { error: "A bombing run needs an enemy site, not a neutral one." };
    }
    if (site.owner === side) return { error: "That site is yours." };
    // PB-171: a capital IS a bombing target, like any empty enemy city - the kind test below is
    // kept only to refuse kinds a bombing run cannot reach (a dock, water, a bare cell). The
    // mutant that must red `pb157_bomb`'s capital arm is "capital" removed from BOMB_SITE_KINDS.
    // RULING (PM 8131): provisional, UNVERIFIED pending DOSBox; the archive's own target test at
    // 8768-8782 was never recovered (Open RE Questions).
    if (!BOMB_SITE_KINDS.has(String(site.kind))) {
      return { error: "A bombing run hits a city, a base, an oil field or a capital, not a " + String(site.kind || "site") + "." };
    }
    // "Empty" means no ground or sea defender. An aircraft based there is on the air layer and
    // does not shield the site from a bombing run (T-021's layer rule).
    const defender = (match.pieces || []).find(
      (unit) => unit && layerOf(unit) !== "air" &&
        Number(unit.x) === at.x && Number(unit.y) === at.y,
    );
    if (defender) {
      const where = site.name ? String(site.name) : "That site";
      return { error: where + " is defended (" + pieceRef(defender) + "); a bombing run needs an empty target." };
    }
    bombTarget = site;
  }

  // PB-178 + PB-188 (manual p.25): a mission's target must lie inside the RESTRICTED air radius,
  // the smaller circle. Only an unloaded transfer may use the maximum radius. PB-188 (ruling,
  // room 8383 §4): the circle belongs to the AIR LAYER, not to the Bomb button alone, so a strike
  // is gated here too - the manual's sentence is "the restricted air radius in which most missions
  // must be performed" and a strike is a mission. The gate sits AFTER the bombing run's
  // kind/owner/emptiness tests and BEFORE the oil or the plane is touched, so a far click costs the
  // player nothing. Patrol keeps the open range on purpose: it is the defensive scramble and
  // already defaults to the aircraft's own cell. PB-540 commit 2: the exe compares the SQUARE from
  // FUN_188b_0216 with 0xc704, so the gate measures in `paces`; the old chebyshev reading let a
  // diagonal click round a corner into the circle.
  if (mission.type === "bomb" || mission.type === "strike") {
    const restricted = restrictedReach(match);
    if (restricted > 0) {
      const wx = ((at.x % CELL_W) + CELL_W) % CELL_W;
      const away = paces(plane, { x: wx, y: at.y });
      if (away > restricted * restricted) {
        const max = airReach(match);
        const what = mission.type === "strike" ? "an air strike" : "a bombing run";
        return {
          error: "That target is " + cellDistance(away) + " cells from the aircraft; " + what
            + " must be inside the restricted air radius (" + restricted
            + " cells). Only a transfer may use the maximum radius (" + max
            + " cells).",
        };
      }
    }
  }

  // Oil (T-033): a mission costs the side's budget 20 before the plane leaves (FUN_15f4_0664
  // 4839 calls FUN_15f4_0d7e(0x14); a side that cannot pay is `dry` and the plane stays on the
  // ground - Manual p.27 "planes can't fly").
  const fuel = resourceSpec("fuel");
  const missionOil = fuel && Number.isFinite(Number(fuel.airMission)) ? Number(fuel.airMission) : 0;
  if (missionOil > 0 && oilUsesReserve(match && match.era)) {
    const bill = spendOil(match, side, missionOil);
    if (!bill.ok) {
      return { error: `Not enough oil to fly a mission: ${missionOil} needed, ${bill.held} in reserve.` };
    }
  }

  const events = [];
  // ADD, not reset: a CAP flown while inactive extends the timer the plane already carries.
  const owedFrom = remaining > 0 && isCap
    ? Math.max(Number(match.round) || 0, Number(plane.inactiveUntil) || 0)
    : (Number(match.round) || 0);
  plane.inactiveUntil = owedFrom + mission.rounds;
  // The manual's "less effective" has no arithmetic here yet (see missionCosts); the factor and its
  // UNVERIFIED source travel with the order so a later RE pass has one lever, not a new literal.
  const capWhileInactive = remaining > 0 && isCap;
  const effectiveness = capWhileInactive ? missionCosts().inactivePatrolFactor : 1;
  if (capWhileInactive) events.push({
    type: "cap_while_inactive",
    side,
    pieceId: plane.id,
    round: Number(match.round) || 0,
    owedBefore: remaining,
    owedAfter: inactiveRounds(plane, match.round),
    effectiveness,
    note: INACTIVE_CAP_NOTE,
  });
  plane.facing = plane.facing ?? null;
  // The launch event is pushed BEFORE the mission resolves (its odds do not exist yet, and the exe
  // writes the launch first), so the object is kept and the odds are stamped onto it below.
  const launch = {
    type: mission.type,
    side,
    pieceId: plane.id,
    mode: String(mode),
    x: at.x,
    y: at.y,
    rounds: mission.rounds,
    until: plane.inactiveUntil,
    inactiveBefore: remaining,
    effectiveness,
    // PB-478: a launch has no result sentence to print. The exe writes one only where the run
    // lands (:8784/:8791), so the order carries none and `bomb_hit` carries the pair.
    note: mission.type === "strike" ? STRIKE_NOTE : mission.type === "bomb" ? null
      : (remaining > 0 ? INACTIVE_CAP_NOTE : REACH_NOTE),
  };
  events.push(launch);

  // PB-468 step 2: the mission's own odds come BEFORE any damage lands. The aircraft has already
  // been launched (its inactivity is written above, and the oil is spent - the exe sets the status
  // before it resolves), so a failed mission costs the flight and resolves nothing on the ground.
  let resolution = null;
  if (mission.type === "strike" || mission.type === "bomb") {
    resolution = resolveAirMission(match, side, at, missionTargetKind(match, side, at));
    // frodo 12138 item 2: a flown mission's launch carries its own roll and odds, not just the
    // failed one's `air_mission_failed` row.
    Object.assign(launch, airOdds(resolution));
    const shot = resolution.killed === "attacker" ? plane
      : resolution.killed === "interceptor" ? resolution.interceptor : null;
    if (!resolution.flown) {
      events.push({
        type: "air_mission_failed",
        side,
        pieceId: plane.id,
        mode: mission.type,
        x: at.x,
        y: at.y,
        branch: resolution.branch,
        aborted: resolution.aborted,
        killed: resolution.killed,
        interceptorId: resolution.interceptor ? resolution.interceptor.id : null,
        localE: resolution.localE,
        localA: resolution.localA,
        nibble: resolution.nibble,
        roll: resolution.roll,
        roll2: resolution.roll2,
        round: Number(match.round) || 0,
        note: resolution.aborted ? AIR_FAILED_NOTE : AIR_REPELLED_NOTE,
      });
    }
    if (shot) {
      events.push({
        type: "destroyed",
        side: shot.side,
        pieceId: shot.id,
        by: shot === plane ? (resolution.interceptor ? resolution.interceptor.id : null) : plane.id,
        x: shot.x,
        y: shot.y,
        strength: 0,
        round: Number(match.round) || 0,
        // PB-474: a shoot-down is one of the exe's own two sentences, not the port's generic loss
        // line. FUN_1ac5_08d4 @ 1ac5:08d4 (:8467-8492) is the killer: it names the dead aircraft's
        // seat (FUN_194c_0470) and posts id 0xe or 0xf through FUN_1ac5_0968, which flips the id for
        // the other admiral (:8503-8517). In the resolver, 0xe is passed when the INTERCEPTOR dies
        // (:8850) and 0xf when the ATTACKER dies (:8748-8759), so the two ids are the pair
        // "Enemy plane shot down" (exe_strings.txt:253) / "Our plane shot down" (:455) read from the
        // mission's own seat. `airShootDown` + `attackerSide` hand the log both facts it needs.
        airShootDown: true,
        attackerSide: side,
        note: "Air mission. The aircraft is gone.",
      });
      match.pieces = (match.pieces || []).filter((piece) => piece && piece.id !== shot.id);
    }
    if (!resolution.flown) return { ok: true, piece: plane, events };
  }

  // PB-157: a bombing run on an empty enemy site takes money and production, or oil. The
  // numbers are config `air.bomb*` (FUN_1ac5_0dbe 8768-8782; MANUAL p.25).
  if (mission.type === "bomb" && bombTarget) {
    const bomb = bombRules();
    const owner = bombTarget.owner;
    const seat = match.sides && match.sides[owner];
    let cash = 0;
    let oil = 0;
    const facility = String(bombTarget.kind) === "facility";
    if (facility) {
      // A type-5 site is an oil field (PB-153): the loss is oil, NOT cash - FUN_1ac5_0dbe
      // 8768-8782 branches on the site type - and it lands on the owner's next settlement.
      //
      // PB-194 (PM 11260): a field is cut ONCE for the settlement a strike lands in. The queue
      // accumulates (resources.queueOilLoss adds to the meter), so without this a second plane
      // bombing the same field in the same round charged the owner a second 1000 for the one
      // round of output that was already cut. The marker is the round it was cut in, so the next
      // round - after the settlement consumed the queue - strikes for a fresh 1000.
      const round = Number(match.round) || 0;
      const alreadyCut = Number(bombTarget.oilCutRound) === round;
      if (!alreadyCut) {
        const queued = queueOilLoss(match, owner, bomb.oilLoss);
        oil = queued && queued.ok ? bomb.oilLoss : 0;
        if (oil > 0) bombTarget.oilCutRound = round;
      }
    } else {
      if (seat) {
        const held = Math.max(0, Number(seat.cash) || 0);
        cash = Math.min(held, bomb.cashM);
        seat.cash = held - cash;
      }
    }
    if (!facility && bomb.unreadyRounds > 0) {
      const round = Number(match.round) || 0;
      const base = Math.max(round, readyRoundOf(bombTarget));
      bombTarget.readyRound = base + bomb.unreadyRounds;
    }
    events.push({
      type: "bomb_hit",
      side,
      pieceId: plane.id,
      site: bombTarget.id,
      name: bombTarget.name ?? null,
      kind: bombTarget.kind,
      owner,
      x: bombTarget.x,
      y: bombTarget.y,
      cash,
      oil,
      unready: facility ? 0 : bomb.unreadyRounds,
      // frodo 12138 item 2: the hit carries the odds of the mission that landed it.
      ...airOdds(resolution),
      round: Number(match.round) || 0,
      // PB-478: which of the exe's two sentences this hit reads. FUN_1ac5_0dbe tests the site type
      // (`local_4 = local_4 & 7; if (local_4 != 5)`, :8779-8795) and posts 0x10 for every kind but
      // a type-5 site and 0x12 for a type-5 one - the same `facility` split PB-153 already uses for
      // the oil-vs-cash loss. The other seat reads 0x11/0x13 (FUN_1ac5_0968's `param_1 ^= 1`).
      // `bombTarget` names the PAIR; the four literals live in log.mjs.
      bombTarget: facility ? "oil" : "city",
    });
  }

  // What a strike actually does. Manual p.25 says "halves" and "three strikes sink a ship"; the
  // code governs the port (room 3544 ruling 1), and FUN_1ac5_0dbe @ 1ac5:0dbe, decompiled.c
  // 8795-8814 is what it does (docs/re/COMBAT.md s6, s9 item 1):
  //   * land: damage is `(strength >> 1) + 1`, the integer shift plus one - so a full bar leaves 49,
  //     one point UNDER half, and the bar reaches 0 on the sixth strike.
  //   * sea: the constant is chosen by the target's KIND - 34 for kinds 5-7 and 25 for kinds 8/9 -
  //     so a cruiser or carrier needs FOUR strikes, not the page's three.
  // MEASURED-OVER-MANUAL: 34/34/34/25/25 and (s>>1)+1 are the EXE's own bytes, read at
  // decompiled.c 8795-8814 and tabulated in docs/re/COMBAT.md s6 :233-245 / s9 item 1; Manual
  // p.25's "three strikes sink a ship" holds for kinds 5-7 only, and the measured code governs
  // the port (room 3544 ruling 1). Cargo still cannot defend itself and is lost.
  if (mission.type === "strike") {
    const combat = combatRules();
    const max = combat.maxStrength;
    const shipDamage = combat.airStrikeShipDamage;
    const doomed = new Set();
    const caught = (match.pieces || []).filter(
      (piece) => piece && piece.side !== side && Number(piece.x) === at.x && Number(piece.y) === at.y,
    );
    for (const target of caught) {
      if (target.transport === true) {
        doomed.add(target.id);
        events.push({ type: "destroyed", side: target.side, pieceId: target.id, by: plane.id, x: target.x, y: target.y, strength: 0, round: Number(match.round) || 0, note: "Strike. The transport is gone." });
        continue;
      }
      const before = ensureStrength(target, max);
      if (target.domain === "sea") {
        // The port's own kind names are read through `damageKind` - the same map the damage matrix
        // is indexed by - so the amounts come from config's measured.combat.airStrike.shipDamage
        // and this module keeps no second table. A hull the table has no name for reads as the
        // cargo class (`transportDamageKind` 5), the same default a transport's damage row uses.
        // PB-351: `strike_hit.kind` reports the class that actually CHOSE the amount, not the
        // target's unmapped kind. A destroyer/transport-class hull (`kind: "destroyer"`, or a
        // numeric kind with no shipDamage row) pays from transportDamageKind 5; reporting its raw
        // kind wrote 0 next to an amount of 34, i.e. named a row that paid nothing. Nothing
        // consumes the field yet - this is record hygiene - so only the reported value moves.
        const named = String(combat.damageKind[String(target.kind)] ?? (Number(target.kind) || 0));
        const paidKind = Object.prototype.hasOwnProperty.call(shipDamage, named)
          ? named
          : String(combat.transportDamageKind);
        const amount = Number(shipDamage[paidKind] ?? 0);
        const hit = applyDamage(target, amount, max);
        events.push({ type: "strike_hit", side, pieceId: plane.id, target: target.id, domain: "sea", kind: Number(paidKind) || 0, amount, before, strength: hit.after, ...airOdds(resolution), round: Number(match.round) || 0, note: STRIKE_NOTE });
        if (hit.dead) doomed.add(target.id);
      } else {
        // decompiled.c 8795-8814: `(strength >> 1) + 1`, one point under half. The original's bar is
        // an integer; a fractional stand-in (attrition is a per-round rate) is floored to the byte
        // the original shifts rather than rounded up to a nicer half.
        const dealt = (Math.floor(before) >> 1) + 1;
        const hit = applyDamage(target, dealt, max);
        events.push({ type: "strike_hit", side, pieceId: plane.id, target: target.id, domain: target.domain, amount: dealt, before, strength: hit.after, ...airOdds(resolution), round: Number(match.round) || 0, note: STRIKE_NOTE });
        if (hit.dead) doomed.add(target.id);
      }
    }
    if (doomed.size > 0) {
      for (const target of match.pieces || []) {
        if (!doomed.has(target.id)) continue;
        if (target.transport === true) continue; // already reported
        events.push({ type: "destroyed", side: target.side, pieceId: target.id, by: plane.id, x: target.x, y: target.y, strength: 0, round: Number(match.round) || 0, note: "Strike. The unit is gone." });
      }
      match.pieces = match.pieces.filter((piece) => !doomed.has(piece.id));
    }
  }

  return { ok: true, piece: plane, events };
}

// A paradrop costs the infantry 20% of the strength it had before the drop (config combat.paradropLoss).
// PB-542 (PM ruling (a)): the EXE owns this number, not the page. decompiled.c:8655 in FUN_1ac5_0afc is
// strength = S - trunc(S/5) - a fifth of the CURRENT strength, rounded down, with no era branch. The
// manual prints 25% for WWII+ (p.50 l.1453); the exe beats the page and the port follows the exe, and
// that gap is recorded in combat.paradropLoss.source rather than smoothed over.
// PB-296b: the drop is a MISSION
// - a plane flies it - so the order names the aircraft, and p.25's rules apply to it:
//   (1) on land, not on an enemy city or an enemy unit;
//   (2) the plane stays home and goes unready;
//   (3) the infantry pays the loss.
// "A carrier-based plane can do neither a loaded transfer nor a paradrop" (the same sentence), and an
// inactive plane flies CAP alone (p.24, PB-293), so both are refused here.
let gridCache;
function gridCells() {
  if (gridCache !== undefined) return gridCache;
  try {
    gridCache = boardPayload().cells || null;
  } catch {
    gridCache = null;
  }
  return gridCache;
}

// Sea class, the same ids the walker treats as water (move.mjs WATER_MAX_ID = 2: ocean, docks,
// shallows). A board that is not mounted answers "not water", so a host with no extract cannot start
// refusing drops for a reason it cannot see.
function overWater(x, y) {
  const grid = gridCells();
  if (!grid) return false;
  const id = grid[Number(y) * CELL_W + (((Number(x) % CELL_W) + CELL_W) % CELL_W)];
  return id !== null && id !== undefined && Number(id) <= 2;
}

export function paradrop(match, side, pieceId, cell, planeId) {
  if (!match || !Array.isArray(match.pieces)) return { error: "There is no match to drop into." };
  if (match.over) return { error: "The match is over." };
  const piece = match.pieces.find((unit) => unit && unit.id === String(pieceId));
  if (!piece) return { error: "No such piece" + pieceEcho(pieceId) + "." };
  if (piece.side !== side) return { error: "That piece belongs to " + piece.side + "." };
  if (piece.kind !== "infantry") return { error: "Only infantry can drop." };
  if (piece.domain === "sea" || piece.transport === true) return { error: "A transport cannot drop." };
  // PB-296b: the aircraft that flies the drop. Until this, the order named no plane at all, so no
  // readiness was ever written and no carrier could be refused.
  const plane = (match.pieces || []).find((unit) => unit && unit.id === String(planeId));
  if (!plane) return { error: "A paradrop needs the aircraft that flies it" + pieceEcho(planeId) + "." };
  if (plane.side !== side) return { error: "That aircraft belongs to " + plane.side + "." };
  if (!isAircraft(plane)) return { error: "Only an aircraft flies a paradrop." };
  if (basedOnCarrier(match, side, plane)) {
    return { error: "A carrier-based aircraft cannot fly a paradrop." };
  }
  const remaining = inactiveRounds(plane, match.round);
  if (remaining > 0) return { error: `That aircraft is inactive for ${remaining} more rounds.` };

  // PB-540 (PM 12720): manual p.22 says the infantry must be NON-MOVING, and p.25 puts the loader
  // "within three spaces of the air unit's start point". Both are the exe's own test as measured at
  // the shared aircraft pick path (:9819-9840): with an aircraft selected (0xe97c), a click on your
  // own unit attaches it to the plane's hold (0xc812) only when `FUN_188b_0216(click, plane) < 9`
  // AND the unit's type nibble settles to 1 - the nibble is forced to 2 when the unit carries a
  // destination (`0x426 != 0x1b6`) or has `0xcae & 4` set, i.e. when it is MOVING, and 2 fails the
  // `== 1` test with "Can't air transport" (0xd3). No entrenchment bit is read on that path, so a
  // drop does NOT require entrenched - that clause belongs to the loaded transfer's own sentence.
  // A far infantry is not attached at all, which is why the drop reached live 84 cells away.
  if (Array.isArray(piece.path) && piece.path.length > 0) {
    return { error: "A paradrop needs an infantry that is standing still; that one is moving." };
  }
  const away = paces(plane, piece);
  if (away >= DROP_CELLS * DROP_CELLS) {
    return {
      error: "A paradrop needs an infantry within " + DROP_CELLS + " spaces of the aircraft's start"
        + " (that one is " + Math.sqrt(away).toFixed(1) + " spaces away).",
    };
  }

  const x = Number(cell && cell.x);
  const y = Number(cell && cell.y);
  if (!Number.isInteger(x) || !Number.isInteger(y) || y < 0 || y > 135) return { error: "The drop cell is off the map." };
  const wx = ((x % CELL_W) + CELL_W) % CELL_W;
  if (overWater(wx, y)) {
    return { error: "A paradrop lands on land only; that cell is water." };
  }
  // PB-540 (PM 12720): the destination must lie inside the RESTRICTED air radius (manual p.25's
  // small circle). Measured in the exe at FUN_1ac5_0390 @ 1ac5:0390 (:8296-8345): the drop order is
  // posted only when `FUN_188b_0216(plane station, cell) <= local_16`, and local_16 is 0xc704 - the
  // square of the word at DS:0xe3e4, which FUN_20b1_16c8 :13806-13813 sets to 15 when the era index
  // DS:0x19e is 2 or 3 (1986, 2023 - docs/re/B3_CAPITALS.md:56) and 10 otherwise. Where an infantry
  // is attached that same function narrows the effective circle from the maximum (the word at
  // DS:0xe2a8 squared: 100^2 / 70^2) down to 0xc704 (:8278), which is the loaded/mission circle
  // PB-178 models as air.restrictedReach. The compare is inclusive in the original, so this one is too.
  // It is also a WARTIME cap and that is a second clause: :8278-8283 lifts local_16 to 0xfde9 (65001)
  // when DS:0x1478 != 0, and :8305-8308 bars the order with catalogue 0xba. The port never reaches
  // this line in the cold war - sendMission's PB-491 war gate refuses the drop first - so the drop's
  // destination check is war-only by that named clause (PB-500's scope note), not by the radius.
  const circle = restrictedReach(match);
  if (circle > 0 && paces(plane, { x: wx, y }) > circle * circle) {
    return {
      error: "That cell is outside the aircraft's restricted air radius (" + circle + " cells).",
    };
  }
  const site = (match.sites || []).find((entry) => entry && Number(entry.x) === wx && Number(entry.y) === y);
  if (site && site.owner && site.owner !== side) {
    const where = site.name ? String(site.name) : String(site.kind || "that site");
    return { error: "A paradrop may not land on an enemy city or base (" + where + ")." };
  }
  const held = match.pieces.find((unit) => unit !== piece && Number(unit.x) === wx && Number(unit.y) === y);
  if (held) return { error: "Another piece holds that cell (" + pieceRef(held) + ")." };

  const combat = combatRules();
  const max = combat.maxStrength;
  const before = ensureStrength(piece, max);
  // PB-542 (PM ruling (a)): the exe's arithmetic, not the page's. decompiled.c:8655 computes
  // strength = S - trunc(S/5) - 20 per cent of the CURRENT strength, rounded down, and the bar moves
  // in whole points (100 -> 80, 24 -> 20, 9 -> 8, 4 -> 4). toFixed(6) strips the float's last-bit
  // noise before the trunc, so 45 x 0.2 = 9.000000000000002 cannot cost 9.000000000000002 points.
  const loss = Math.trunc(Number((before * combat.paradropLoss).toFixed(6)));
  piece.strength = before - loss;
  piece.x = wx;
  piece.y = y;
  piece.path = [];
  piece.pace = 1;
  piece.movedRound = Number(match.round) || 0;
  piece.entrenched = false;
  // Rule 2: the plane stays home and goes unready. The cost is a mission's flight (config
  // air.strikeRounds): the printed page prices a drop as a mission and prints no separate figure,
  // so this reads the same lever a mission does instead of inventing a second one.
  const cost = missionCosts().strike;
  plane.path = [];
  plane.pace = 1;
  plane.readyAnnounced = false;
  if (cost > 0) plane.inactiveUntil = (Number(match.round) || 0) + cost;
  return {
    ok: true,
    piece,
    events: [{
      type: "paradrop",
      side,
      pieceId: piece.id,
      planeId: plane.id,
      x: piece.x,
      y: piece.y,
      loss,
      before,
      strength: piece.strength,
      round: Number(match.round) || 0,
      note: PARADROP_NOTE,
    }],
  };
}

// Called once a round: says when an aircraft is flyable again, so the badge has an event.
export function tickAir(match) {
  const events = [];
  if (!match || !Array.isArray(match.pieces)) return events;
  const round = Number(match.round) || 0;
  for (const piece of match.pieces) {
    if (!isAircraft(piece)) continue;
    if (!Number.isFinite(Number(piece.inactiveUntil))) continue;
    if (inactiveRounds(piece, round) > 0) continue;
    if (piece.readyAnnounced === true) continue;
    piece.readyAnnounced = true;
    events.push({ type: "ready", side: piece.side, pieceId: piece.id, x: piece.x, y: piece.y });
  }
  return events;
}
