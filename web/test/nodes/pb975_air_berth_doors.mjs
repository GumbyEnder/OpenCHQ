// PB-975: the AIR BERTH rule - the doors and the acceptances that stand between an air order and a
// cell the manual does not let the aircraft berth at. Manual printed p.22 ("Moving Air Power": "The
// air unit is moved immediately to the new location and becomes not ready. Air units may be
// transferred only to cities, bases, and aircraft carriers."), p.25 (the mission's berth: "choose a
// friendly city, base, or aircraft carrier within the maximum air radius"; a loaded transfer lands
// "at a friendly city or base, not on a carrier"), p.24 (a carrier is a base: "each air unit is
// visible at its base, its city, or its aircraft carrier"). The three refusals graded here had
// ZERO test references under web/test at cut time (grep-measured, all three sentences):
//   "Can't transfer there: air units go only to a friendly city, base or carrier."
//                                       air.mjs:466 - the generic berth door (open water, no site,
//                                       no carrier on the cell)
//   "Can't transfer there: <where> is not yours."
//                                       air.mjs:465 - the enemy/neutral berth door, the template-
//                                       interpolated sibling of the line above (the shape pb959's
//                                       "Paris is not red's." set for command-level refusals)
//   "No friendly city, base or carrier within reach."
//                                       air.mjs:910 - sendMission's no-base door: baseFor() found
//                                       no strip and no carrier inside the maximum radius, so the
//                                       mission has nowhere to launch from. It sits BEFORE the
//                                       bomb validation, the restricted circle and the oil spend,
//                                       so a refused mission costs the plane nothing.
//
// Cited, not re-graded (the verify-first census, card scope Manual p.10/p.20/p.22-25):
//   * the transfer NOTE text is pb244's (transferNote as a pure function, the carrier variant
//     included); the transfer charge and its stacking is pb526's; the note naming the berth
//     through a SITE berth is pb528's. This node grades the CARRIER berth's order-side event -
//     the berth name, the wait and the landing cell the order itself returns - which no pin
//     asserts (pb528 grades the site case, pb244 the function).
//   * baseFor's own rule - own strip, nearest, tie to the lower id, an enemy strip never, a
//     friendly carrier as the last resort - is pb325's on the BRIEFING side (arms a-e, no
//     battery); the carrierBased briefing flag and the drop-menu exclusion are pb954's (an
//     unmerged sibling lane). This node grades the ORDER side: the door that reads baseFor's
//     answer and the acceptance that the answer can be a carrier.
//   * the loaded-transfer doors, the carrier-based loaded/paradrop refusals: pb296a, pb296b,
//     pb540, pb542, pb554, pb876. The mission costs, the inactive gate and the CAP add: pb293
//     and air_missions. The war gate: pb491. The peacetime transfer: pb245. The garrison pin:
//     pb687. The transfer state clear: pb971 (unmerged sibling lane).
//   * the bombing family: pb157, pb178, pb478, pb951 (unmerged sibling lane) and PB-168's
//     DOSBox experiment lineage (docs/re/DOSBOX_RUNBOOK.md:301 - the bombed-site cash
//     signature). The interception family: pb468, pb576, pb598.
//   * the capture air-loss rung (p.10: "the enemy air unit was destroyed when you took the
//     city"): t021/pb290/pb402 pin the CITY kind and pb911 the CAPITAL kind. AIRSTRIP_KINDS
//     also carries "base" and "facility" (an oil field, PB-153); those two entries have no
//     pin and no manual berth sentence of their own, so they are RECORDED here as measured
//     census ground for a future card, not graded on this one.
//   * MOVING CARRIERS WITH EMBARKED AIRCRAFT: the port carries no embark code - basing is
//     positional (basedOnCarrier air.mjs:391 and baseFor's carrier fallback read the live
//     cell; economy.mjs:75 keeps a carrier a piece, not a site) - so the dark rung is the
//     positional-basing CONSEQUENCE: a plane berths ONTO a carrier cell (arm D) and a carrier
//     is the mission's base while it is the only strip in reach (arm E). Recorded as
//     measured, not missed: there is no "planes ride the carrier" code to grade, and a pin
//     inventing one would grade nothing.
//
// The sentences are graded as the shipped code produces them - the shape pb902/pb959/pb973/pb974
// set for command-level refusal doors, and pb954/pb325/air_missions set for the in-process air
// fixture (a fixed airRng stream, config-read costs, no lobby, no tick, no server). No new
// ledger marks of either kind: every arm asserts a string the shipped code already produces,
// and nothing here is an open value or a deviation.
//
// Arms (in-process match fixtures on the air_missions/pb954 shape; the costs are config's, never
// literals in this file):
//   (p975-water-door)            a transfer to a cell with no site and no carrier -> the
//                                generic berth sentence, the plane unmoved, no event
//   (p975-enemy-berth-door)      a transfer to an enemy-owned site -> the interpolated
//                                "not yours" sentence naming the site, the plane unmoved
//   (p975-mission-no-base-door)  a strike with no friendly strip or carrier inside the
//                                maximum radius -> the no-base sentence, no inactiveUntil
//                                stamp, the plane unmoved (air_missions grades this door's
//                                error PRESENCE only; the sentence and the untouched state
//                                are this arm's)
//   (p975-carrier-berth-transfer) an unloaded transfer ONTO a friendly carrier's cell is
//                                ACCEPTED: the plane lands on the carrier's cell, exactly
//                                one transfer event whose berth is "a carrier", the note
//                                naming that berth and the wait, the plane unready for
//                                config's transfer rounds - the carrier itself unmoved
//   (p975-carrier-base-mission)  a strike launched from a plane standing on its carrier,
//                                with the only friendly strip outside the maximum radius,
//                                is ACCEPTED: the carrier is the base, the plane unready
//                                for config's strike rounds, one launch event carrying the
//                                config's rounds and the until it wrote
//
// What breaks if this node is removed: an aircraft could transfer onto open water or an
// enemy site (the PB-945/pb959/pb974 door-guard lineage), or fly a mission with no base in
// reach, or - on the acceptance side - the carrier could silently stop being a berth or a
// base without any pin noticing (the order-side consumers pb325's briefing-side arm does
// not read).

import { sendMission, transferPlane } from "../../server/air.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "pb975_air_berth_doors";

const WATER_DOOR = "Can't transfer there: air units go only to a friendly city, base or carrier.";
const ENEMY_BERTH_DOOR = "Can't transfer there: Paris is not yours.";
const NO_BASE_DOOR = "No friendly city, base or carrier within reach.";

function plane(id, side, x, y) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1 };
}

function carrier(id, side, x, y) {
  return { id, side, domain: "sea", kind: "carrier", x, y, path: [], pace: 1 };
}

// The air_missions fixture shape: era 1986, round 1, the air stream fixed to two zero rolls
// (PB-468's discipline), so an accepted mission resolves without a dogfight in every arm.
function match(pieces, sites) {
  return {
    era: "1986", round: 1, pieces, sites,
    capitals: {}, sides: {}, airRng: { state: 10359 },
  };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };
  const air = rules().air || {};
  const strikeRounds = Number(air.strikeRounds);
  const transferRounds = Number(air.transferRounds);
  if (!(strikeRounds > 0) || !(transferRounds > 0)) throw new Error("config has no air mission costs");

  // ---- A. the generic berth door: open water takes no aircraft --------------------------------
  const waterPlane = plane("p1", "blue", 78, 44);
  const aMatch = match([waterPlane], []);
  const a = transferPlane(aMatch, "blue", "p1", { x: 80, y: 44 });
  want(a && a.error === WATER_DOOR, "p975-water-door",
    "a transfer to a cell with no site and no carrier must be refused with the berth sentence, got: " + JSON.stringify(a && a.error));
  want(waterPlane.x === 78 && waterPlane.y === 44, "p975-water-door",
    "the refused transfer moved the plane: " + JSON.stringify([waterPlane.x, waterPlane.y]));
  want(a && a.events === undefined, "p975-water-door",
    "the refused transfer produced an event: " + JSON.stringify(a && a.events));

  // ---- B. the enemy-berth door: a foreign site names itself in the refusal ---------------------
  const enemyPlane = plane("p1", "blue", 78, 44);
  const paris = { id: "paris", name: "Paris", kind: "city", owner: "red", x: 80, y: 44 };
  const bMatch = match([enemyPlane], [paris]);
  const b = transferPlane(bMatch, "blue", "p1", { x: 80, y: 44 });
  want(b && b.error === ENEMY_BERTH_DOOR, "p975-enemy-berth-door",
    "a transfer to an enemy site must be refused with the interpolated sentence, got: " + JSON.stringify(b && b.error));
  want(enemyPlane.x === 78 && enemyPlane.y === 44, "p975-enemy-berth-door",
    "the refused transfer moved the plane: " + JSON.stringify([enemyPlane.x, enemyPlane.y]));

  // ---- C. the mission's no-base door: no strip and no carrier in reach --------------------------
  // The plane stands 170 cells from the only friendly strip (chebyshev, the maximum radius is
  // config's air.reach for the era - 100 in 1986), so baseFor finds nothing and the door above
  // the oil spend answers. air_missions grades the error's presence here; the sentence and the
  // untouched state are this arm's.
  const stranded = plane("p1", "blue", 250, 135);
  const farCity = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };
  const cMatch = match([stranded], [farCity]);
  const c = sendMission(cMatch, "blue", "p1", "strike", { x: 250, y: 133 });
  want(c && c.error === NO_BASE_DOOR, "p975-mission-no-base-door",
    "a mission with no base in reach must be refused with the no-base sentence, got: " + JSON.stringify(c && c.error));
  want(stranded.inactiveUntil === undefined, "p975-mission-no-base-door",
    "the refused mission stamped an inactivity wait: " + JSON.stringify(stranded.inactiveUntil));
  want(stranded.x === 250 && stranded.y === 135, "p975-mission-no-base-door",
    "the refused mission moved the plane: " + JSON.stringify([stranded.x, stranded.y]));

  // ---- D. the carrier as a BERTH: an unloaded transfer lands ON the carrier ---------------------
  // Manual p.22's berth list and p.25's destination choice both name the carrier. The order's
  // own event must say so: the berth is "a carrier", the wait is config's transfer cost, the
  // plane lands on the carrier's cell, and the carrier itself does not move.
  const berther = plane("p1", "blue", 78, 44);
  const berthShip = carrier("c1", "blue", 80, 44);
  const dMatch = match([berther, berthShip], []);
  const d = transferPlane(dMatch, "blue", "p1", { x: 80, y: 44 });
  const carrierNote = "Transfer. Rebases to a carrier; unready " + transferRounds + " more rounds.";
  want(d && !d.error && d.ok === true, "p975-carrier-berth-transfer",
    "an unloaded transfer onto a friendly carrier must be accepted, got: " + JSON.stringify(d && d.error));
  want(berther.x === 80 && berther.y === 44, "p975-carrier-berth-transfer",
    "the accepted transfer did not land the plane on the carrier's cell: " + JSON.stringify([berther.x, berther.y]));
  want(berther.inactiveUntil === 1 + transferRounds, "p975-carrier-berth-transfer",
    "the accepted transfer did not charge config's transfer rounds: " + JSON.stringify(berther.inactiveUntil));
  want(berthShip.x === 80 && berthShip.y === 44, "p975-carrier-berth-transfer",
    "the transfer moved the carrier itself: " + JSON.stringify([berthShip.x, berthShip.y]));
  const dEvents = (d && d.events) || [];
  want(dEvents.length === 1 && dEvents[0].type === "transfer", "p975-carrier-berth-transfer",
    "the accepted transfer must carry exactly one transfer event, got: " + JSON.stringify(dEvents));
  want(dEvents[0] && dEvents[0].to === "a carrier" && dEvents[0].note === carrierNote
    && dEvents[0].unready === transferRounds, "p975-carrier-berth-transfer",
    "the carrier-berth event must name the berth, the wait and the note, got: " + JSON.stringify(dEvents[0]));

  // ---- E. the carrier as a BASE: a mission launches from the carrier ----------------------------
  // The plane stands on its carrier; the only friendly city is 120 cells away, outside the
  // maximum radius, so the carrier IS the base (manual p.24-25). pb325 grades this on the
  // briefing side; this arm grades the order side - the mission is accepted, the wait is
  // config's strike cost, and the launch event carries it.
  const flyer = plane("p1", "blue", 80, 44);
  const homeShip = carrier("c1", "blue", 80, 44);
  const remoteCity = { id: "home", name: "Home", kind: "city", owner: "blue", x: 200, y: 44 };
  const eMatch = match([flyer, homeShip], [remoteCity]);
  const e = sendMission(eMatch, "blue", "p1", "strike", { x: 82, y: 44 });
  want(e && !e.error && e.ok === true, "p975-carrier-base-mission",
    "a strike from a plane on its carrier, the carrier being the only base in reach, must be accepted, got: " + JSON.stringify(e && e.error));
  want(flyer.inactiveUntil === 1 + strikeRounds, "p975-carrier-base-mission",
    "the accepted mission did not charge config's strike rounds: " + JSON.stringify(flyer.inactiveUntil));
  want(flyer.x === 80 && flyer.y === 44, "p975-carrier-base-mission",
    "the accepted mission moved the plane off its carrier: " + JSON.stringify([flyer.x, flyer.y]));
  want(homeShip.x === 80 && homeShip.y === 44, "p975-carrier-base-mission",
    "the mission moved the carrier itself: " + JSON.stringify([homeShip.x, homeShip.y]));
  const eEvents = (e && e.events) || [];
  want(eEvents.length === 1 && eEvents[0].type === "strike" && eEvents[0].rounds === strikeRounds
    && eEvents[0].until === flyer.inactiveUntil, "p975-carrier-base-mission",
    "the carrier-base mission must carry one launch event with the config's rounds and until, got: " + JSON.stringify(eEvents));

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb975 ok: the air berth rule refuses the transfer to open water (" + JSON.stringify(WATER_DOOR)
    + "), the transfer to an enemy site (" + JSON.stringify(ENEMY_BERTH_DOOR) + ") and the mission with no base in reach ("
    + JSON.stringify(NO_BASE_DOOR) + "), and accepts the carrier as a berth and as a mission base");
}