// PB-982 node: the satellite module's OWN over-match order-refusal doors - the strategic-weapon
// half of the endgame order contract that pb928 and pb941 graded for every other door.
//
// THE RULE: a resigned or finished match takes no further orders (docs/re/SYSTEMS.md §15, the
// satellite system - spy and killer satellites and their order strings "Setting Satellite
// Destination" / "Targeting satellite killer"; Manual p.34 via pb941; docs/re/ENDGAME.md: the end
// shuts the command surface). pb928 pinned economy.buy's over-gate
// (economy.mjs:328) and useTool's over-gate (late.mjs:647, "the door every tool: aid, intel,
// ceasefire, nuke, oil passes through"); pb941 pinned transferPiece's and entrench's over-doors
// (move.mjs) and answerCeasefire's (late.mjs); pb945 pinned repair's. The SATELLITE module's own
// doors were in neither survey: lobby.buyOp (lobby.mjs:3061), order() (:2449) and routeFor (:1968)
// route a satellite kind STRAIGHT to buyKiller/buySatellite/orderSatellite/planSatellite - a
// satellite is not a ground piece and never passes economy.buy or issueOrder - and none of those
// three wire doors carries an over check of its own. Measured at the cut (base 25b6e1f9): the only
// nodes citing "The match is over." are pb928, pb941 and pb945, none of them touching satellite.mjs,
// and no battery under web/test/mutants anchors any of the four lines below. On a tree where one of
// these doors is short-circuited, a POST into a resigned match seats a funded satellite or re-aims
// one on a dead board - the pb928 hazard ("a fresh army on a dead board"), orbital edition.
//
// The four doors, each with its own line in web/server/satellite.mjs:
//   buySatellite    :218   if (match.over) return { error: "The match is over." };
//   buyKiller       :311   same sentence
//   planSatellite   :396   same sentence
//   orderSatellite  :416   same sentence
// Surveyed but NOT armed, with the reason: tickSatellites' own over-freeze (satellite.mjs:515) is
// REDUNDANT behind tick.mjs:160's `if (match.over) return { match, events: [] };` - tickSatellites'
// only caller - so disabling :515 alone changes nothing the pin could see (the pb941
// setStartingDestination redundancy shape). The whole-match tick freeze is pb303_endgame's arm.
//
// Cited not re-armed: the satellite era doors on the same two buy functions (sibling branch
// pb973-scenario-era-starting-state, web/test/nodes/pb973_sat_era_buy_doors.mjs); the killer's
// flight, burst and retarget (pb377_killer_sat p1-p7); the cash and unit-cap doors on both buys
// (pb499_unit_cap); the 1986 buy acceptance (pb224_ac1_buy); the wire-level buy lock (pb147_buy_over,
// client-side). Every string this node asserts is read off the shipped code as-is - no ledger mark
// of either kind is added, so pb743 needs no split.
//
// Arms (all through the real functions on openMatch fixtures - no lobby, no tick, no server):
//   (s982-recon-buy-over-door)   over match, buySatellite -> the over sentence, the pool untouched,
//                                no record seated
//   (s982-killer-buy-over-door)  over match, buyKiller -> the over sentence, the pool untouched,
//                                no killer seated
//   (s982-order-over-door)       over match, orderSatellite on a seated recon -> the over sentence,
//                                its path and fuel untouched
//   (s982-plan-over-door)        over match, planSatellite on the same recon -> the over sentence
//   (s982-over-door-control)     live 1986 match: the same recon buy is accepted (one new record,
//                                the pool debited by exactly the price) and the same order is
//                                accepted (a path, fuel spent) - so the doors are over-scoped, not
//                                globally shut
//
// What breaks if this node is removed: a resigned match could keep buying satellites and killers
// (the module's buy doors are the only refusal between the wire and a seated piece - buyOp routes
// satellite kinds straight here, bypassing economy.buy's pinned over-gate), and a dead board could
// keep re-aiming satellites in flight (orderSatellite's door is the only refusal on that path -
// order() routes satellite ids straight here, bypassing issueOrder's pinned over-gate).

import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { priceOf } from "../../server/rules.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { buyKiller, buySatellite, orderSatellite, planSatellite, satelliteRules } from "../../server/satellite.mjs";

export const name = "pb982_satellite_over_order_doors";

const OVER_DOOR = "The match is over.";

// A cell far from every capital (the pb973 fixture's cell): the over doors answer before any cell
// is read, and the control arm's buys must not land on a launch cell the killer door would refuse.
const CELL = { x: 160, y: 66 };
// A destination away from CELL and from every capital, on the map (CELL_W 320, CELL_H 136).
const DEST = { x: 200, y: 100 };

// The pb377 realMatch shape: a real 1986 board, the era's own capital set, funded seats. The
// killer arm needs the capital set to resolve even with the over door short-circuited, so the
// fixture carries the real one rather than a stub.
function live1986() {
  const match = openMatch("1986", matchSites("1986"));
  seedOwners(match);
  match.clock = "running";
  match.sides.blue.cash = 500000;
  match.sides.red.cash = 500000;
  match.round = 5;
  return match;
}

function satIds(match) {
  return (match.satellites || []).map((sat) => sat.id);
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. the recon BUY door on an over match -------------------------------------------------
  const aMatch = live1986();
  aMatch.over = true;
  const aBefore = aMatch.sides.blue.cash;
  const aCount = satIds(aMatch).length;
  const a = buySatellite(aMatch, "blue", CELL.x, CELL.y);
  want(a && a.error === OVER_DOOR, "s982-recon-buy-over-door",
    "an over-match recon buy must be refused with the over sentence, got: " + JSON.stringify(a && a.error));
  want(Number(aMatch.sides.blue.cash) === aBefore, "s982-recon-buy-over-door",
    "the refused over-match recon buy debited the pool: " + aMatch.sides.blue.cash);
  want(satIds(aMatch).length === aCount, "s982-recon-buy-over-door",
    "the refused over-match recon buy seated a satellite: " + JSON.stringify(satIds(aMatch)));

  // ---- B. the killer BUY door on an over match -------------------------------------------------
  const bMatch = live1986();
  bMatch.over = true;
  const bBefore = bMatch.sides.blue.cash;
  const b = buyKiller(bMatch, "blue", CELL.x, CELL.y);
  want(b && b.error === OVER_DOOR, "s982-killer-buy-over-door",
    "an over-match killer buy must be refused with the over sentence, got: " + JSON.stringify(b && b.error));
  want(Number(bMatch.sides.blue.cash) === bBefore, "s982-killer-buy-over-door",
    "the refused over-match killer buy debited the pool: " + bMatch.sides.blue.cash);
  want(!satIds(bMatch).some((id) => String(id).includes("killerSat")), "s982-killer-buy-over-door",
    "the refused over-match killer buy seated a killer: " + JSON.stringify(satIds(bMatch)));

  // ---- C/D. the ORDER and PLAN doors on an over match, against a seated recon ------------------
  // Seat the recon on the LIVE match first (so the door-gone mutants mutate a real piece, not a
  // missing-id error), then flip the match over and drive both doors at it.
  const cdMatch = live1986();
  const seated = buySatellite(cdMatch, "blue", CELL.x, CELL.y);
  want(seated && !seated.error, "s982-order-over-door",
    "the fixture's recon buy must be accepted on the live match: " + JSON.stringify(seated && seated.error));
  const satId = seated && seated.satellite ? seated.satellite.id : null;
  want(Boolean(satId), "s982-order-over-door", "the fixture seated no satellite to order");
  cdMatch.over = true;
  const satBefore = (cdMatch.satellites || []).find((s) => s.id === satId) || null;
  const pathBefore = satBefore ? JSON.stringify(satBefore.path) : null;
  const fuelBefore = satBefore ? Number(satBefore.fuel) : null;

  const c = orderSatellite(cdMatch, "blue", satId, DEST.x, DEST.y);
  want(c && c.error === OVER_DOOR, "s982-order-over-door",
    "an over-match satellite order must be refused with the over sentence, got: " + JSON.stringify(c && c.error));
  const satAfter = (cdMatch.satellites || []).find((s) => s.id === satId) || null;
  want(satAfter && JSON.stringify(satAfter.path) === pathBefore, "s982-order-over-door",
    "the refused over-match order re-aimed the satellite: " + JSON.stringify(satAfter && satAfter.path));
  want(satAfter && Number(satAfter.fuel) === fuelBefore, "s982-order-over-door",
    "the refused over-match order spent booster fuel: " + JSON.stringify(satAfter && satAfter.fuel));

  const d = planSatellite(cdMatch, "blue", satId, DEST.x, DEST.y);
  want(d && d.error === OVER_DOOR, "s982-plan-over-door",
    "an over-match satellite plan must be refused with the over sentence, got: " + JSON.stringify(d && d.error));

  // ---- E. control: the LIVE 1986 match accepts the same calls ----------------------------------
  const eMatch = live1986();
  const eBefore = eMatch.sides.blue.cash;
  const eCount = satIds(eMatch).length;
  const price = priceOf("reconSat");
  const e = buySatellite(eMatch, "blue", CELL.x, CELL.y);
  want(e && !e.error && e.ok === true, "s982-over-door-control",
    "a live 1986 recon buy must be accepted (the doors are over-scoped, not globally shut): " + JSON.stringify(e && e.error));
  want(satIds(eMatch).length === eCount + 1, "s982-over-door-control",
    "the accepted live recon buy must seat exactly one new record");
  want(Number(eMatch.sides.blue.cash) === eBefore - price, "s982-over-door-control",
    "the accepted live recon buy must debit exactly the price");
  const cfg = satelliteRules();
  const eSat = e && e.satellite ? e.satellite : null;
  const order = eSat ? orderSatellite(eMatch, "blue", eSat.id, DEST.x, DEST.y) : { error: "no satellite" };
  want(order && !order.error && order.ok === true, "s982-over-door-control",
    "a live satellite order must be accepted: " + JSON.stringify(order && order.error));
  want(Array.isArray(order && order.path) && order.path.length > 0, "s982-over-door-control",
    "the accepted live order must carry a flight line");
  want(eSat && Number(eSat.fuel) === Number(cfg.fuelCapacity) - Number(cfg.fuelPerMove), "s982-over-door-control",
    "the accepted live order must spend exactly one boost: " + JSON.stringify(eSat && eSat.fuel));

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb982 ok: the satellite module's four over-match doors refuse a resigned match - the recon buy, "
    + "the killer buy, the order and the plan all answer " + JSON.stringify(OVER_DOOR)
    + " with the pools, paths and fuel untouched - and the live 1986 control accepts the same calls");
}