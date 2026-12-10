// PB-439: repairs, graded through the production round.
//
// Manual l.190: a unit in a friendly city, base or oil field regains part of its lost strength each
// round, and l.700-703 adds the message ("Repairs") while the bar rises; sea units repair only in a
// city's dock spaces, never above the starting maximum (p.23).
//
// The rule already lives in move.repairStep, and pb290 (real board, wrong kind list fixed) and
// pb373 (cue, dock vs city cell, cap) pin it by CALLING repairStep directly. What neither grades is
// the wiring: that a RUNNING match pays a repair every round, in the order tick.mjs runs it, until
// the bar is full and then stops. This leg drives tickMatch - the one function a room calls once per
// round - and records the strength after every round, so "rises each round until full" is a row
// list, not a single before/after.
//
// Arms:
//   A. 1986 board, own city: 60 -> 100 at exactly combat.repairPerRound a round, capped, then silent.
//   B. 1986 board, own type-5 oil field (kind `facility`, the field the board serves; PB-153/PB-290).
//   C. fixture, `base`: no era's data carries a base site (0 on the 1986 board; pb290 measured 0 on
//      1918/1942/1986/2023), so the base third of l.190 is graded on a fixture and the row says so.
//   D. fixture, sea: a hull in a friendly dock repairs; the same hull on a friendly CITY cell that is
//      not a dock does not (p.23), and a land unit in the open does not.
//   E. 1986 board, negative: world.json's draw-only `oilfield` well repairs nothing (PB-153).
//
// AMOUNT AND SOURCE, as the card asks. config combat.repairPerRound = 5 is a STAND-IN per-round rate;
// the measurement is +10 per eligible call of FUN_1c0d_0656, skipped on every other call by the 0xcae
// bit-3 toggle (5 per pass), on terrain docks/capital/base/city/oilfield, clamped at 100. At speed 1
// (11.75 passes/round, T-008) that is ~59/round, which is why the runtime keeps a per-round stand-in
// instead of claiming 59. Source rows: config/game.json combat.repairPerRound and
// combat.measured.repairPerPass; docs/re/COMBAT.md. Nothing here pins 5 as the manual's number - the
// arms read the configured rate and require the walk to move by it.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { combatRules } from "../../server/rules.mjs";
import { isOilField } from "../../server/sitetype.mjs";

export const name = "pb439_repairs";

function unit(id, side, domain, kind, x, y, strength, max) {
  return {
    id, side, domain, kind, x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength, maxStrength: max, transport: false,
    entrenched: false, pinned: false,
  };
}

const repairEvents = (tick, pieceId) => (Array.isArray(tick.events) ? tick.events : [])
  .filter((event) => event && event.type === "repair_tick" && event.pieceId === pieceId);

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = combatRules();
  const max = Number(cfg.maxStrength);
  const rate = Number(cfg.repairPerRound);
  if (!(rate > 0)) fail("pb439: combat.repairPerRound is not positive, so no round can rise: " + rate);
  if (!(max > 0)) fail("pb439: combat.maxStrength is not positive: " + max);

  const WALK_ROUNDS = Math.ceil((max - 60) / rate) + 2;

  // ---- A and B: the 1986 board's own city and type-5 oil field -------------------------------
  const board = warMatch("1986", matchSites("1986"));
  seedOwners(board);
  board.clock = "running";
  board.pieces = [];
  const citySite = board.sites.find((site) => site && site.kind === "city" && site.owner === "blue");
  if (!citySite) fail("pb439 (a): the 1986 board must open with a blue city; none found");
  const fieldSite = board.sites.find((site) => site && isOilField(site) && site.owner === "blue");
  if (!fieldSite) fail("pb439 (b): the 1986 board must open with a blue type-5 oil field; none found");
  if (Number(fieldSite.type) !== 5) {
    fail("pb439 (b): the oil field " + fieldSite.id + " carries type " + fieldSite.type
      + ", not the original's subtype 5 (PB-153: the kind `oilfield` is the draw-only sketch)");
  }

  const onCity = unit("blue:inf:city", "blue", "land", "infantry", citySite.x, citySite.y, 60, max);
  const onField = unit("blue:inf:field", "blue", "land", "infantry", fieldSite.x, fieldSite.y, 60, max);
  board.pieces = [onCity, onField];
  const cityStart = Number(onCity.strength);
  const fieldStart = Number(onField.strength);

  const rows = [];
  for (let i = 0; i < WALK_ROUNDS; i += 1) {
    const tick = tickMatch(board);
    rows.push({
      round: Number(board.round),
      city: Number(onCity.strength),
      field: Number(onField.strength),
      cityTicks: repairEvents(tick, onCity.id),
      fieldTicks: repairEvents(tick, onField.id),
    });
  }

  const checkWalk = (id, first, key, siteWord, lRef) => {
    if (first !== 60) fail("pb439 " + lRef + ": " + id + " opens at " + first + ", expected the fixture's 60");
    let fullAt = null;
    let touchedFull = null;
    let previous = 60;
    rows.forEach((row, index) => {
      const want = Math.min(max, 60 + rate * (index + 1));
      if (row[key] !== want) {
        fail("pb439 " + lRef + " (" + siteWord + "): after round " + row.round + " " + id + " reads "
          + row[key] + ", expected " + want + " (60 + " + rate + " a round); rows "
          + JSON.stringify(rows.map((r) => r[key])));
      }
      if (Number(row[key]) === max && touchedFull === null) touchedFull = row.round;
      const ticks = row[key + "Ticks"];
      const gained = Number(row[key]) - previous;
      if (gained > 0) {
        if (ticks.length !== 1) {
          fail("pb439 " + lRef + " (" + siteWord + "): round " + row.round + " raised " + ticks.length
            + " repair events for " + id + ", expected one; events " + JSON.stringify(ticks));
        }
        if (Number(ticks[0].amount) !== gained) {
          fail("pb439 " + lRef + " (" + siteWord + "): round " + row.round + " gained " + gained
            + " but its event says amount " + ticks[0].amount);
        }
        if (Number(ticks[0].round) !== row.round) {
          fail("pb439 " + lRef + " (" + siteWord + "): round " + row.round + " carried a repair event stamped round "
            + ticks[0].round);
        }
      } else {
        if (fullAt === null) fullAt = row.round;
        if (ticks.length !== 0) {
          fail("pb439 " + lRef + " (" + siteWord + "): " + id + " was already full at round " + row.round
            + " but still raised " + ticks.length + " repair event(s)");
        }
      }
      previous = Number(row[key]);
    });
    if (fullAt === null) fail("pb439 " + lRef + " (" + siteWord + "): " + id + " never reached " + max
      + " over " + WALK_ROUNDS + " rounds; rows " + JSON.stringify(rows.map((r) => r[key])));
    const piece = board.pieces.find((candidate) => candidate.id === id);
    if (piece && piece.repairing === true) {
      fail("pb439 " + lRef + " (" + siteWord + "): a full-strength piece still carries repairing=true after round "
        + rows[rows.length - 1].round);
    }
    console.log("pb439 " + lRef + " (" + siteWord + "): 60 -> " + max + " at " + rate + "/round, full at round "
      + touchedFull + ", silent from round " + fullAt + "; rows " + JSON.stringify(rows.map((r) => r[key])));
  };

  checkWalk(onCity.id, cityStart, "city", "friendly city " + citySite.name, "(a) l.190");
  checkWalk(onField.id, fieldStart, "field", "own oil field " + fieldSite.id, "(b) l.190");

  // ---- C and D: base and sea on a fixture (no era carries a base site) ------------------------
  // PB-646 (14084 a): 1986's seat table ids ride the fixture on their real cells, because eraSeats
  // joins DS:0x1bbe to the site list and a partial board is refused. This arm grades repair on a
  // base and a dock at (90,40)/(5,5); the two capitals sit where the real 1986 board has them.
  // PB-710: a hand-built board, stated as built. openMatch now takes the era's opening for a roster
  // that carries no subtype, and ids 10/11/13/62/63 are all in the 1986 table: 11 would arrive as the
  // table's subtype instead of the `base` this arm needs (and CAPITAL_KINDS would rewrite 62).
  const fixture = openMatch("1986", [
    { id: 10, name: "Fixture City", x: 80, y: 40, kind: "city", owner: "blue" },
    { id: 11, name: "Fixture Base", x: 90, y: 40, kind: "base", owner: "blue" },
    { id: 13, name: "Fixture Docks", x: 5, y: 5, kind: "docks", owner: "blue" },
    { id: 62, name: "Washington", x: 79, y: 44, kind: "capital", owner: "blue" },
    { id: 63, name: "Moscow", x: 183, y: 25, kind: "capital", owner: "red" },
  ], { eraOpening: false });
  fixture.clock = "running";
  const onBase = unit("blue:tank:base", "blue", "land", "tank", 90, 40, 60, max);
  // Two short of full: the rate (5) would overshoot, so this arm is the only one where the cap binds.
  const almost = unit("blue:inf:cap", "blue", "land", "infantry", 90, 40, max - 2, max);
  const inDock = unit("blue:cruiser:dock", "blue", "sea", "cruiser", 5, 5, 60, max);
  const offDock = unit("blue:cruiser:ashore", "blue", "sea", "cruiser", 80, 40, 60, max);
  const inOpen = unit("blue:inf:open", "blue", "land", "infantry", 120, 60, 60, max);
  fixture.pieces = [onBase, almost, inDock, offDock, inOpen];

  let lastTick = null;
  for (let i = 0; i < 4; i += 1) {
    const tick = tickMatch(fixture);
    lastTick = tick;
    const round = Number(fixture.round);
    const want = Math.min(max, 60 + rate * (i + 1));
    // C. The base third of l.190. The fixture is the only place it can be graded: every era's data
    // opens with zero `base` sites (measured 0), so a real-board arm would be vacuous.
    if (Number(onBase.strength) !== want) {
      fail("pb439 (c) l.190 (base): round " + round + " left the tank on a friendly base at "
        + onBase.strength + ", expected " + want + " (" + rate + "/round)");
    }
    if (repairEvents(tick, onBase.id).length !== 1) {
      fail("pb439 (c) l.190 (base): round " + round + " raised no repair event for the tank on a friendly base");
    }
    // D. p.23: a hull repairs in a dock, and only there.
    if (Number(inDock.strength) !== want) {
      fail("pb439 (d) p.23 (dock): round " + round + " left the hull in a friendly dock at "
        + inDock.strength + ", expected " + want);
    }
    if (Number(offDock.strength) !== 60 || repairEvents(tick, offDock.id).length !== 0) {
      fail("pb439 (d) p.23 (off dock): a hull on a friendly city cell - not a dock - repaired to "
        + offDock.strength + " and raised " + repairEvents(tick, offDock.id).length + " event(s); p.23 hands sea repair to docks");
    }
    if (Number(inOpen.strength) > 60 && repairEvents(tick, inOpen.id).length !== 0) {
      fail("pb439 (d) l.190 (open ground): a unit in the open raised a repair event (strength "
        + inOpen.strength + ")");
    }
  }
  if (Number(almost.strength) !== max) {
    fail("pb439 (c) l.190 (cap): a piece two short of full on a friendly base read " + almost.strength
      + " after four rounds, expected the starting maximum " + max + " (the rate would pass it)");
  }
  if (repairEvents(lastTick, almost.id).length !== 0) {
    fail("pb439 (c) l.190 (cap): a piece at the maximum still raised a repair event on round " + fixture.round);
  }
  if (offDock.repairing === true) fail("pb439 (d) p.23: an off-dock hull carries the repairing state");
  if (inDock.repairing !== true) fail("pb439 (d) p.23: a hull that is still rising does not carry the repairing state");
  console.log("pb439 (c)/(d): base and dock rose " + rate + "/round for four rounds; the " + (max - 2)
    + "-strength piece capped at " + almost.strength + "; the off-dock hull and the open-ground unit did not (off dock "
    + offDock.strength + ", open " + inOpen.strength + ")");

  // ---- E: the draw-only well repairs nothing (PB-153) ---------------------------------------
  const sketch = board.sites.find((site) => site && site.kind === "oilfield");
  if (!sketch) fail("pb439 (e): the 1986 board must carry world.json's draw-only `oilfield` wells; none found");
  sketch.owner = "blue"; // isolate the KIND rule from the ownership rule
  const onSketch = unit("blue:inf:sketch", "blue", "land", "infantry", sketch.x, sketch.y, 60, max);
  board.pieces = [onSketch];
  for (let i = 0; i < 3; i += 1) {
    const tick = tickMatch(board);
    if (repairEvents(tick, onSketch.id).length !== 0) {
      fail("pb439 (e) PB-153: a unit on the draw-only well " + sketch.id + " raised a repair event on round "
        + board.round + "; kind `oilfield` is a drawing and no rule may see it");
    }
    if (Number(onSketch.strength) > 60) {
      fail("pb439 (e) PB-153: a unit on the draw-only well " + sketch.id + " gained strength ("
        + onSketch.strength + " from 60)");
    }
  }
  console.log("pb439 (e): the draw-only well " + sketch.id + " repaired nothing over three rounds (kind "
    + sketch.kind + ", strength " + onSketch.strength + ")");
}
