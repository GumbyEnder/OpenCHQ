// PB-959: the repair ORDER door - the command-level refusals of repair() (move.mjs:915-937), the
// rung below the step engine the suite already grades. Manual p.23 ("Unit Strength and Repair"): a
// unit repairs at a friendly city, base or oil field; sea units recover only in a city's dock
// spaces. lobby.mjs:2394 is the single call site: a repair order that the door accepts sets
// piece.repairing and emits the repair event even where the manual refuses the order.
//
// Verify-first census (#19026): the STEP engine is fully pinned - pb439 (tickMatch wiring + battery
// M-1..M-4), pb447 (real-board base + battery M-1..M-3), pb677 (exe terrain table), pb373 (cue,
// dock-vs-city cell, cap), pb290 (kind list), pb670 (bit-0 suppression). At the ORDER door only two
// rungs were pinned: pb945's match.over (+battery) and pb373's off-dock hull refusal. Dark until
// this pin: the land-unit-on-dock refusal, the enemy-site owner refusal (with its
// "<name> is not <side>'s." interpolation), and the moving-piece refusal. A red door lets a unit
// silently enter repairing where the manual refuses the order - the PB-945 door-guard lineage.
//
// Arms (all through repair() on a fixture match - no tick, no board extract, no server):
//   (pb959-land-on-dock-door)  A. land infantry on an own DOCK cell -> refused with the p.23
//                              sentence; a dock is not land repair ground (the mirror of pb373's
//                              off-dock hull arm, at order level)
//   (pb959-enemy-site-door)    B. land infantry on an enemy-owned named city -> refused
//                              "Paris is not red's." (pins the template interpolation)
//   (pb959-moving-door)        C. moving infantry on an own city -> refused "That piece is still
//                              moving."
//   (pb959-own-city-control)   D. own city, own infantry, stopped, damaged -> ok, state repairing,
//                              one repair event carrying REPAIR_NOTE and the site id/name
//                              (non-vacuity for A-C)
//   (pb959-own-dock-hull)      E. sea hull on an own dock -> accepted (the domain split's positive
//                              rung; pairs pb373's off-dock refusal)
//
// The rate is NOT graded here: repair() sets the state; the walk belongs to repairStep (pb439's
// PORT DECISION on the configured repairPerRound stands). The match.over rung is pb945's; these
// fixtures carry over:false so that door stays out of the way.

import { repair, REPAIR_NOTE } from "../../server/move.mjs";

export const name = "pb959_repair_order_door";

const SITE_CITY = { id: 11, name: "Paris", kind: "city", x: 10, y: 10, owner: "red" };
const SITE_DOCK = { id: 12, name: "Brest", kind: "dock", x: 20, y: 20, owner: "red" };
const SITE_ENEMY_CITY = { id: 13, name: "Paris", kind: "city", x: 10, y: 10, owner: "blue" };

const KIND_DOOR_ERROR = "Repair happens at a friendly city or dock (ships only on a dock).";

function piece(id, domain, kind, x, y, path) {
  return { id, side: "red", domain, kind, x, y, path: path || [], strength: 60, fighting: null };
}

function mkMatch(sites, pieces) {
  return { round: 7, over: false, sites, pieces };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. a land unit on an own dock is refused (dock is not land repair ground) --------------
  const aPiece = piece("red:inf:1", "land", "infantry", 20, 20);
  const aMatch = mkMatch([SITE_DOCK], [aPiece]);
  const a = repair(aMatch, "red", "red:inf:1");
  want(a && a.error === KIND_DOOR_ERROR, "pb959-land-on-dock-door",
    "a land infantry on an own dock must be refused with the p.23 sentence, got: " + JSON.stringify(a && a.error));
  want(aPiece.repairing !== true, "pb959-land-on-dock-door",
    "the refused land-on-dock order still set the repairing state");

  // ---- B. an enemy-owned site is refused, naming the site ------------------------------------
  const bPiece = piece("red:inf:2", "land", "infantry", 10, 10);
  const bMatch = mkMatch([SITE_ENEMY_CITY], [bPiece]);
  const b = repair(bMatch, "red", "red:inf:2");
  want(b && b.error === "Paris is not red's.", "pb959-enemy-site-door",
    "an enemy-owned city must refuse with the site's own name, got: " + JSON.stringify(b && b.error));
  want(bPiece.repairing !== true, "pb959-enemy-site-door",
    "the refused enemy-site order still set the repairing state");

  // ---- C. a moving piece is refused -----------------------------------------------------------
  const cPiece = piece("red:inf:3", "land", "infantry", 10, 10, [{ x: 11, y: 10 }]);
  const cMatch = mkMatch([SITE_CITY], [cPiece]);
  const c = repair(cMatch, "red", "red:inf:3");
  want(c && c.error === "That piece is still moving.", "pb959-moving-door",
    "a moving piece must be refused, got: " + JSON.stringify(c && c.error));
  want(cPiece.repairing !== true, "pb959-moving-door",
    "the refused moving order still set the repairing state");

  // ---- D. control: own city, own infantry, stopped, damaged -> accepted ------------------------
  const dPiece = piece("red:inf:4", "land", "infantry", 10, 10);
  const dMatch = mkMatch([SITE_CITY], [dPiece]);
  const d = repair(dMatch, "red", "red:inf:4");
  want(d && d.ok === true, "pb959-own-city-control",
    "an own-city repair order must be accepted: " + JSON.stringify(d && d.error));
  want(d && d.state === "repairing" && dPiece.repairing === true, "pb959-own-city-control",
    "the accepted order must set the repairing state");
  want(d && Array.isArray(d.events) && d.events.length === 1 && d.events[0].type === "repair"
    && d.events[0].note === REPAIR_NOTE && d.events[0].site === SITE_CITY.id && d.events[0].name === "Paris",
    "pb959-own-city-control",
    "the accepted order must emit exactly one repair event carrying the note and the site");

  // ---- E. the domain split's positive rung: a hull on an own dock is accepted ------------------
  const ePiece = piece("red:cruiser:5", "sea", "cruiser", 20, 20);
  const eMatch = mkMatch([SITE_DOCK], [ePiece]);
  const e = repair(eMatch, "red", "red:cruiser:5");
  want(e && e.ok === true, "pb959-own-dock-hull",
    "a hull on an own dock must be accepted: " + JSON.stringify(e && e.error));
  want(e && e.state === "repairing" && ePiece.repairing === true, "pb959-own-dock-hull",
    "the accepted dock order must set the repairing state");
  want(e && Array.isArray(e.events) && e.events.length === 1 && e.events[0].type === "repair",
    "pb959-own-dock-hull", "the accepted dock order must emit exactly one repair event");

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb959 ok: the repair order door refuses land-on-dock (" + JSON.stringify(KIND_DOOR_ERROR)
    + "), an enemy site (\"Paris is not red's.\") and a moving piece; it accepts an own city and an own dock (hull)");
}