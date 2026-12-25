// PB-963: the repair door's remaining dark rungs and the step gate's fighting term - the census
// follow-ups PB-959 flagged and the gate ruling left open (#19026, #19033, #19042). Manual p.23
// ("Unit Strength and Repair"): a unit repairs at a friendly city, base or oil field; sea units
// recover only in a city's dock spaces. lobby.mjs:2394 is the single order call site; repairStep
// (move.mjs:982) is the pass engine that walks the bar.
//
// Verify-first census (this card, AC1), against pb959 (order door: city/dock accepts, enemy and
// moving refusals), pb677/pb373/pb439/pb447 (step engine: base/capital/oil rows, cue, cap), pb290
// (real-board oil-field ok; base sites UNPROBEABLE on the 1986 board) and combat_depth (city-yard
// repair): dark until this pin -
//   (a) the BASE and OIL FIELD accepts at ORDER level for a land unit (pb677/pb447 grade base only
//       at step level; pb290's oil-field ok is real-board only and carries no fixture contract),
//   (b) the owner door's unowned branch - pb959's arm B is an ENEMY owner, never owner === null -
//       and the "That site" fallback for a site with no name,
//   (c) repairStep's fighting term (move.mjs:1005/:1013; T-015: the original repairs only a piece
//       not in contact) - no node co-asserts fighting + repair, and combat.mjs never reads
//       repairing: combat sets the contact flag, the step gate withholds the bar.
//
// Arms (all through repair()/repairStep() on a fixture match - no tick, no board extract, no server):
//   (pb963-base-accept)           A. land infantry on an own BASE -> accepted (manual p.23's third
//                                 repair ground, at the order-door rung)
//   (pb963-oilfield-accept)       B. land infantry on an own OIL FIELD (facility type 5) -> accepted
//                                 (the fixture-level contract under pb290's real-board ok)
//   (pb963-neutral-site-door)     C. land infantry on a NEUTRAL named city (owner null) -> refused
//                                 "Geneva is not red's." - neutral is not friendly
//   (pb963-unnamed-site-door)     D. land infantry on a NEUTRAL site with no name -> refused "That
//                                 site is not red's." (pins the name fallback's wording)
//   (pb963-fighting-step-gate)    E. a piece in contact on an own city, damaged, order held ->
//                                 repairStep raises nothing and emits no repair_tick (T-015's duel)
//   (pb963-fighting-step-control) F. the same piece with contact cleared -> the bar rises, one
//                                 repair_tick (non-vacuity for E: site/kind/owner terms are open)
//   (pb963-fighting-order-door)   G. a piece in contact on an own city -> repair() ACCEPTS the
//                                 order: the door carries no fighting check and the withholding is
//                                 E's step gate. PORT DECISION: T-015 measured the step engine's
//                                 contact withholding; the door's silence about combat is the
//                                 port's two-layer structure, not a recovered rule.
//
// The rate is NOT graded here: pb439's mark on the configured repairPerRound stands (as cited in
// pb959); E/F grade the step's hold/rise, not the configured number. The state word a fighting
// piece keeps mid-contact (move.mjs:1014 clears repairing only when !friendly) is a port detail
// and is not graded either.

import { repair, repairStep, REPAIR_NOTE } from "../../server/move.mjs";

export const name = "pb963_repair_accept_unowned_fighting_gate";

const SITE_BASE = { id: 21, name: "Fulda", kind: "base", x: 30, y: 30, owner: "red" };
const SITE_OIL = { id: 22, name: "Ranger", kind: "facility", type: 5, x: 40, y: 40, owner: "red" };
const SITE_NEUTRAL = { id: 23, name: "Geneva", kind: "city", x: 50, y: 50, owner: null };
const SITE_NAMELESS = { id: 24, kind: "city", x: 60, y: 60, owner: null };
const SITE_CITY = { id: 25, name: "Paris", kind: "city", x: 10, y: 10, owner: "red" };

function piece(id, x, y, extra) {
  return Object.assign({ id, side: "red", domain: "land", kind: "infantry", x, y,
    path: [], strength: 60, fighting: null }, extra || {});
}

function mkMatch(sites, pieces) {
  return { round: 7, over: false, sites, pieces };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. a land unit on an own BASE is accepted (manual p.23's third repair ground) -----------
  const aPiece = piece("red:inf:1", 30, 30);
  const aMatch = mkMatch([SITE_BASE], [aPiece]);
  const a = repair(aMatch, "red", "red:inf:1");
  want(a && a.ok === true, "pb963-base-accept",
    "an own-base repair order must be accepted: " + JSON.stringify(a && a.error));
  want(a && a.state === "repairing" && aPiece.repairing === true, "pb963-base-accept",
    "the accepted base order must set the repairing state");
  want(a && Array.isArray(a.events) && a.events.length === 1 && a.events[0].type === "repair"
    && a.events[0].note === REPAIR_NOTE && a.events[0].site === SITE_BASE.id && a.events[0].name === "Fulda",
    "pb963-base-accept",
    "the accepted base order must emit exactly one repair event carrying the note and the site");

  // ---- B. a land unit on an own OIL FIELD is accepted (the fixture contract under pb290) ------
  const bPiece = piece("red:inf:2", 40, 40);
  const bMatch = mkMatch([SITE_OIL], [bPiece]);
  const b = repair(bMatch, "red", "red:inf:2");
  want(b && b.ok === true, "pb963-oilfield-accept",
    "an own-oil-field repair order must be accepted: " + JSON.stringify(b && b.error));
  want(b && b.state === "repairing" && bPiece.repairing === true, "pb963-oilfield-accept",
    "the accepted oil-field order must set the repairing state");
  want(b && Array.isArray(b.events) && b.events.length === 1 && b.events[0].type === "repair"
    && b.events[0].note === REPAIR_NOTE && b.events[0].site === SITE_OIL.id,
    "pb963-oilfield-accept",
    "the accepted oil-field order must emit exactly one repair event carrying the note and the site");

  // ---- C. a NEUTRAL named site is refused - neutral is not friendly ----------------------------
  const cPiece = piece("red:inf:3", 50, 50);
  const cMatch = mkMatch([SITE_NEUTRAL], [cPiece]);
  const c = repair(cMatch, "red", "red:inf:3");
  want(c && c.error === "Geneva is not red's.", "pb963-neutral-site-door",
    "an unowned (neutral) city must refuse with the site's own name, got: " + JSON.stringify(c && c.error));
  want(cPiece.repairing !== true, "pb963-neutral-site-door",
    "the refused neutral-site order still set the repairing state");

  // ---- D. a NEUTRAL site with no name refuses with the fallback wording -------------------------
  const dPiece = piece("red:inf:4", 60, 60);
  const dMatch = mkMatch([SITE_NAMELESS], [dPiece]);
  const d = repair(dMatch, "red", "red:inf:4");
  want(d && d.error === "That site is not red's.", "pb963-unnamed-site-door",
    "an unowned site with no name must refuse with the fallback wording, got: " + JSON.stringify(d && d.error));
  want(dPiece.repairing !== true, "pb963-unnamed-site-door",
    "the refused nameless neutral order still set the repairing state");

  // ---- E. the step gate: a piece in contact repairs nothing (T-015) ------------------------------
  const ePiece = piece("red:inf:5", 10, 10, { fighting: "blue:tank:98", repairing: true });
  const eMatch = mkMatch([SITE_CITY], [ePiece]);
  const eEvents = repairStep(eMatch);
  want(ePiece.strength === 60, "pb963-fighting-step-gate",
    "a piece in contact on an own city must not regain strength, got: " + ePiece.strength);
  want(Array.isArray(eEvents) && eEvents.length === 0, "pb963-fighting-step-gate",
    "a piece in contact must emit no repair_tick, got: " + JSON.stringify(eEvents));

  // ---- F. control: contact cleared, the same piece rises -----------------------------------------
  const fPiece = piece("red:inf:6", 10, 10);
  const fMatch = mkMatch([SITE_CITY], [fPiece]);
  const fEvents = repairStep(fMatch);
  want(fPiece.strength > 60, "pb963-fighting-step-control",
    "the same piece out of contact must regain strength, got: " + fPiece.strength);
  want(Array.isArray(fEvents) && fEvents.length === 1 && fEvents[0].type === "repair_tick",
    "pb963-fighting-step-control",
    "the out-of-contact piece must emit exactly one repair_tick, got: " + JSON.stringify(fEvents));

  // ---- G. the order door carries no fighting check (the marked arm - see header) -----------------
  const gPiece = piece("red:inf:7", 10, 10, { fighting: "blue:tank:98" });
  const gMatch = mkMatch([SITE_CITY], [gPiece]);
  const g = repair(gMatch, "red", "red:inf:7");
  want(g && g.ok === true, "pb963-fighting-order-door",
    "the order door must accept a fighting piece's order on an own city: " + JSON.stringify(g && g.error));
  want(g && g.state === "repairing" && gPiece.repairing === true, "pb963-fighting-order-door",
    "the accepted fighting order must set the repairing state");
  want(g && Array.isArray(g.events) && g.events.length === 1 && g.events[0].type === "repair",
    "pb963-fighting-order-door", "the accepted fighting order must emit exactly one repair event");

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb963 ok: the repair order door accepts an own base and an own oil field, refuses a "
    + "neutral site (named and nameless), and accepts a fighting piece's order; repairStep withholds "
    + "the bar while the piece is in contact (T-015) and raises it once contact clears");
}