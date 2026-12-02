// PB-194: a seeded board that puts a red type-5 oil field inside the 6-cell circle of a LEGAL
// berth, and grades the oil branch through `sendMission`, the server entry the page posts to.
//
// The card was filed because pb157-158's oil row is NAMED UNPROBED on the shipped 1986 board: the
// nearest legal berth to a red field is 8 cells out (PM measured it per era, room 11261 section 3),
// so a player cannot order that bombing run at all and the leg can only record the measurement.
// PB-194's answer (PM 11260) is a seeded fixture: build the board the run needs, then grade the
// rule itself.
//
// What this fixture pins, in the order the server answers:
//   1. the berth is REAL - the plane stands on a ring cell of its own city, the cell holds no site,
//      and the field is 5 cells away (inside the 6-cell restricted circle, so the run is legal);
//   2. the first strike takes NO cash and queues exactly 1000 raw oil against the owner, and the
//      next settlement consumes exactly 1000 (measured against a twin with no strike);
//   3. a second strike on the same field in the same round queues NOTHING (0), so two strikes cost
//      the owner one round of output (1000), not two - the queue accumulates, and a field is cut
//      once for the settlement a strike lands in;
//   4. the next round's strike charges a fresh 1000 (the marker is the round, not a permanent kill).
//
// The mutant that must red this file is "the oil loss is skipped" (queueOilLoss not called while the
// facility branch stays): 1000 queued -> 0, the twin difference -> 0, and every arm below that names
// a number reds on its own sentence. Battery: web/test/mutants/pb157_bomb_mutants.py (M-3).
//
// Rule source: FUN_1ac5_0dbe @ 1ac5:0dbe, decompiled.c 8768-8782; MANUAL p.25. The 1000 is config
// `air.bombOilLoss`, not a literal here. The one-cut-per-round reading is PM 11260's acceptance line
// ("first strike costs red exactly 1000 oil, a second strike on the same field costs 0").

import { openMatch } from "../../server/match.mjs";
import { resumeWar } from "../../server/peace.mjs";
import { sendMission, airBriefing } from "../../server/air.mjs";
import { meterOf, upkeepResources } from "../../server/resources.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb194_oil";

function fail(message) {
  throw new Error(message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

// Chebyshev, x wraps (match.chebyshev is the same rule; restated so the fixture reads its own gap).
function gap(a, b) {
  const dx = Math.abs(((Number(a.x) - Number(b.x)) % 400 + 400 + 200) % 400 - 200);
  return Math.max(dx, Math.abs(Number(a.y) - Number(b.y)));
}

function plane(id, x, y) {
  return {
    id, side: "blue", domain: "air", kind: "aircraft", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, inactiveUntil: 0,
  };
}

// Blue sits on New York (80,40) with two aircraft on legal berths - the ring cells beside their own
// city, not the city's own cell. Red owns the field at 76,42 (5 cells from either berth: max(|81-76|,
// |40-42|) = 5 <= 6) plus a capital, a city and a base on the same board. Nothing is within sight of
// anything, so only the bombing rule moves a number.
const FIELD = { id: 64, name: "Baku Field", x: 76, y: 42, kind: "facility", type: 5, owner: "red" };
const CITY = { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" };
const BERTHS = [{ x: 81, y: 40 }, { x: 81, y: 41 }];

function board() {
  const match = openMatch("1986", []);
  // PB-491: 1986 opens in the cold war (T-035) and an air mission at peace is now refused
  // with "Only during war", so this leg leaves the peace the way a seat does before it flies.
  const war = resumeWar(match, "blue", match.round);
  if (!war.ok) throw new Error("pb491: this leg could not leave the peace: " + war.error);
  // PB-491: this arm grades a WARTIME order. The 1986 board OPENS in the cold war (openingPeace), and
  // the air door now refuses a mission while it stands, so the war is declared here instead of being
  // left for the gate to answer.
  match.peace = { ...(match.peace || {}), active: false, coldWar: false };
  match.airRng = { state: 10359 };  // PB-468: grades the flown path, not the odds
  match.clock = "running";
  match.round = 10;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sides.red.fuel = 5000;
  match.sites = [
    { ...CITY },
    { id: 63, name: "Moscow", x: 83, y: 38, kind: "capital", type: 2, owner: "red" },
    { id: 12, name: "Kiev", x: 84, y: 41, kind: "city", type: 4, owner: "red" },
    { id: 30, name: "Minsk Base", x: 80, y: 44, kind: "base", type: 3, owner: "red" },
    { ...FIELD },
  ];
  match.pieces = [plane("blue:plane", BERTHS[0].x, BERTHS[0].y)];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 83, y: 38 } };
  return match;
}

function withSecondPlane() {
  const match = board();
  match.pieces.push(plane("blue:plane2", BERTHS[1].x, BERTHS[1].y));
  return match;
}

// The state that owns the run: a board with the same opening and no strike on it.
function twinOf(match) {
  const twin = board();
  twin.pieces = match.pieces.map((unit) => ({ ...unit, inactiveUntil: 18 }));
  twin.round = match.round;
  return twin;
}

export async function run() {
  // --- 1. the fixture's own premise: a legal berth, a field inside the circle -----------------
  {
    const match = board();
    const berth = BERTHS[0];
    const siteCells = new Set(match.sites.map((site) => site.x + "," + site.y));
    if (siteCells.has(berth.x + "," + berth.y)) fail("the berth is a site cell, not a ring cell");
    eq("the berth stands beside its own city", gap(berth, CITY), 1);
    eq("the field is on a type-5 facility", FIELD.type, 5);
    eq("the field is 5 cells from the berth (inside the restricted 6)", gap(berth, FIELD), 5);
    const brief = airBriefing(match, "blue")[0];
    const bomb = brief && brief.missions && brief.missions.find((mission) => mission.mode === "bomb");
    if (!bomb) fail("the aircraft briefing offers no bombing run from a legal berth");
  }

  // --- 2. the first strike takes no cash and queues exactly 1000 ------------------------------
  const first = board();
  const raided = sendMission(first, "blue", "blue:plane", "bomb", { x: FIELD.x, y: FIELD.y });
  if (raided.error) fail("a legal berth refused the field: " + raided.error);
  eq("the field took no cash", first.sides.red.cash, 50000);
  eq("exactly 1000 raw oil is queued against the owner", meterOf(first, "red", "fuel").bombed, 1000);
  const hit = raided.events.find((event) => event.type === "bomb_hit");
  if (!hit) fail("the strike emitted no bomb event");
  eq("the event reports the 1000 as oil, not cash", { cash: hit.cash, oil: hit.oil, unready: hit.unready },
    { cash: 0, oil: 1000, unready: 0 });
  eq("the event names the field", hit.site, FIELD.id);
  const ownerLines = logLines(first, "red", raided.events, first.round).map((line) => line.text);
  if (!ownerLines.some((line) => /Our oil site bombed at Baku Field: oil cut next round/.test(line))) {
    fail("the owner's own log does not say the oil was cut: " + JSON.stringify(ownerLines));
  }
  const raiderLines = logLines(first, "blue", raided.events, first.round).map((line) => line.text);
  if (!raiderLines.some((line) => /Enemy oil site bombed at Baku Field: oil loss queued/.test(line))) {
    fail("the raider's own log does not say the oil loss was queued: " + JSON.stringify(raiderLines));
  }

  // --- 3. the next settlement consumes exactly 1000, once ------------------------------------
  const twin = twinOf(first);
  upkeepResources(first);
  upkeepResources(twin);
  const bombedHeld = Number(meterOf(first, "red", "fuel").held);
  const cleanHeld = Number(meterOf(twin, "red", "fuel").held);
  eq("the settlement consumed exactly 1000", cleanHeld - bombedHeld, 1000);
  eq("the queue is one-shot", Number(meterOf(first, "red", "fuel").bombed) || 0, 0);

  // --- 4. a second strike on the same field in the same round charges nothing -----------------
  const twice = withSecondPlane();
  const one = sendMission(twice, "blue", "blue:plane", "bomb", { x: FIELD.x, y: FIELD.y });
  if (one.error) fail("the first of two strikes was refused: " + one.error);
  const two = sendMission(twice, "blue", "blue:plane2", "bomb", { x: FIELD.x, y: FIELD.y });
  if (two.error) fail("a second strike on the same field was refused: " + two.error);
  const secondHit = two.events.find((event) => event.type === "bomb_hit");
  if (!secondHit) fail("the second strike emitted no bomb event");
  eq("the second strike queues no oil", secondHit.oil, 0);
  eq("two strikes still queue one field's round of output", meterOf(twice, "red", "fuel").bombed, 1000);
  eq("the second event carries no false readiness", secondHit.unready, 0);
  const againLines = logLines(twice, "red", two.events, twice.round).map((line) => line.text);
  if (!againLines.some((line) => /Our oil site bombed at Baku Field: already cut this round/.test(line))) {
    fail("the owner's log does not say the field was already cut: " + JSON.stringify(againLines));
  }
  const twiceTwin = twinOf(twice);
  upkeepResources(twice);
  upkeepResources(twiceTwin);
  eq("two strikes cost the owner exactly one 1000",
    Number(meterOf(twiceTwin, "red", "fuel").held) - Number(meterOf(twice, "red", "fuel").held), 1000);

  // --- 5. the next round's strike is a fresh cut ---------------------------------------------
  const next = board();
  const roundOne = sendMission(next, "blue", "blue:plane", "bomb", { x: FIELD.x, y: FIELD.y });
  if (roundOne.error) fail("the round-10 strike was refused: " + roundOne.error);
  upkeepResources(next);
  next.round = 11;
  next.pieces[0].inactiveUntil = 0;
  const roundTwo = sendMission(next, "blue", "blue:plane", "bomb", { x: FIELD.x, y: FIELD.y });
  if (roundTwo.error) fail("the round-11 strike was refused: " + roundTwo.error);
  eq("a later round cuts the field again", meterOf(next, "red", "fuel").bombed, 1000);
  eq("and it still takes no cash", next.sides.red.cash, 50000);
}
