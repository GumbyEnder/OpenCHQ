// PB-973: the satellite era doors on the BUY path - the half of the satellite era rule that
// pb224_satellite_start does not grade. lobby.buyOp (lobby.mjs:3078-3082) routes a satellite
// kind by kind alone: killerSat -> buyKiller, any other satellite kind -> buySatellite, and the
// shelf never sees the POST. The shelf is pinned (era_roster: the 1918/1942 rosters carry
// neither kind, Manual p.16); the seeding is pinned (pb224_satellite_start: 1986/2023 open with
// one per side on the served frame, every other era none - PM 8913 section 2, Manual p.12
// L326-328); the 1986 buys are pinned (pb224_ac1_buy, pb377_killer_sat: the killer launches from
// the home capital, Manual p.29 L1138-1142). What was dark until this pin: the two era refusals
// that stand between a 1918/1942 POST and a satellite that era's roster does not field -
// "There are no satellites in this era." (satellite.mjs:220) and "There are no satellite
// killers in this era." (satellite.mjs:314). The hazard is pb523's, satellite edition: on a tree
// where the era gate is short-circuited the same POST walks straight into the buy and seats the
// piece - the 1918 pool is exactly the recon price (10000/10000), so the door is the only thing
// between the POST and a funded satellite in an era that fields none.
//
// The rule is the Manual's, not the port's: p.16's rosters and p.29 L1139 ("The roster is the
// era's own: 1986 and 2023 sell it, 1918/1942 do not" - satellite.mjs's own cite on the killer
// door). The two sentences are the port's own wording - the archive's string list (SYSTEMS.md's
// combat-strings row) carries no satellite era refusal - so the arms grade the shipped sentence
// as-is, the shape pb902_buy_panel_guards set for the buyOp front door. No new ledger marks of
// either kind: every arm asserts a string the shipped code already produces, and nothing here is
// an open question or a deviation from the original.
//
// Verify-first census (the #19285 thread): the nuke door's era gate is pinned (pb523_era_gate +
// battery), the satellite seeding is pinned (pb224), the shop shelf is pinned (era_roster +
// battery), the buyOp front door is pinned (pb902), the 1986 satellite and killer buys are
// pinned (pb224_ac1/ac3/ac5, pb377, pb869). The era refusals on the satellite buy path had zero
// test references anywhere under web/test - measured by grep at cut time, both sentences.
//
// Arms (all through the real buy functions on openMatch fixtures - no lobby, no tick, no server):
//   (p973-recon-era-door)   1918, buySatellite -> the era sentence, the pool untouched (exactly
//                           the recon price), no satellite record
//   (p973-killer-era-door)  1942, buyKiller -> its era sentence, the pool untouched, no killer
//                           record
//   (p973-era-door-control) 1986, the same recon call is accepted: no error, one new record, the
//                           pool debited by exactly the price - so the doors are era-scoped, not
//                           globally shut (the 1986 killer half is pb377's, cited not re-graded)
//
// What breaks if this node is removed: a 1918/1942 POST could seat a satellite the era's roster
// does not field, and the sentence the player reads could drift from door to door (the killer
// door speaking the recon's sentence) without any pin noticing - refusal feedback is exactly
// what Manual p.28 names at the Buy panel.

import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { priceOf, startPool } from "../../server/rules.mjs";
import { buyKiller, buySatellite } from "../../server/satellite.mjs";

export const name = "pb973_sat_era_buy_doors";

const RECON_DOOR = "There are no satellites in this era.";
const KILLER_DOOR = "There are no satellite killers in this era.";

// A cell far from every capital: the doors answer before any cell is read, and the control arm's
// buy must not land on a launch cell the killer door would refuse anyway.
const CELL = { x: 160, y: 66 };

function fixture(era) {
  const match = openMatch(era, matchSites(era));
  match.over = false;
  return match;
}

function satIds(match) {
  return (match.satellites || []).map((sat) => sat.id);
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. 1918: the recon door refuses, and refuses cleanly -----------------------------------
  const aMatch = fixture("1918");
  const aPool = startPool("1918");
  want(Number(aMatch.sides.blue.cash) === aPool, "p973-recon-era-door",
    "the 1918 fixture must open at the era pool, got " + aMatch.sides.blue.cash);
  const a = buySatellite(aMatch, "blue", CELL.x, CELL.y);
  want(a && a.error === RECON_DOOR, "p973-recon-era-door",
    "a 1918 recon buy must be refused with the era sentence, got: " + JSON.stringify(a && a.error));
  want(Number(aMatch.sides.blue.cash) === aPool, "p973-recon-era-door",
    "the refused 1918 recon buy debited the pool: " + aMatch.sides.blue.cash);
  want(satIds(aMatch).length === 0, "p973-recon-era-door",
    "the refused 1918 recon buy seated a satellite: " + JSON.stringify(satIds(aMatch)));

  // ---- B. 1942: the killer door refuses, and refuses cleanly ----------------------------------
  const bMatch = fixture("1942");
  const bPool = startPool("1942");
  want(Number(bMatch.sides.blue.cash) === bPool, "p973-killer-era-door",
    "the 1942 fixture must open at the era pool, got " + bMatch.sides.blue.cash);
  const b = buyKiller(bMatch, "blue", CELL.x, CELL.y);
  want(b && b.error === KILLER_DOOR, "p973-killer-era-door",
    "a 1942 killer buy must be refused with its era sentence, got: " + JSON.stringify(b && b.error));
  want(Number(bMatch.sides.blue.cash) === bPool, "p973-killer-era-door",
    "the refused 1942 killer buy debited the pool: " + bMatch.sides.blue.cash);
  want(!satIds(bMatch).some((id) => String(id).includes("killerSat")), "p973-killer-era-door",
    "the refused 1942 killer buy seated a killer: " + JSON.stringify(satIds(bMatch)));

  // ---- C. control: 1986, the same recon call is accepted ---------------------------------------
  const cMatch = fixture("1986");
  const cPool = startPool("1986");
  const price = priceOf("reconSat");
  const before = satIds(cMatch).length;
  const c = buySatellite(cMatch, "blue", CELL.x, CELL.y);
  want(c && !c.error && c.ok === true, "p973-era-door-control",
    "a 1986 recon buy must be accepted (the doors are era-scoped, not globally shut): " + JSON.stringify(c && c.error));
  want(satIds(cMatch).length === before + 1, "p973-era-door-control",
    "the accepted 1986 recon buy must seat exactly one new record");
  want(Number(cMatch.sides.blue.cash) === cPool - price, "p973-era-door-control",
    "the accepted 1986 recon buy must debit exactly the price");

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb973 ok: the satellite buy doors refuse a 1918 recon buy (" + JSON.stringify(RECON_DOOR)
    + ") and a 1942 killer buy (" + JSON.stringify(KILLER_DOOR) + ") with the pools untouched, and accept the 1986 control");
}