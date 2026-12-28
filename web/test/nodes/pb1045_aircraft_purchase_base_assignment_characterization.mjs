// pb1045_aircraft_purchase_base_assignment_characterization — PB-1045: which base the remake
// gives a NEWLY BOUGHT aircraft, as coded at base 3368367, measured through the real purchase
// door (economy.buy -> placement -> piece -> airBriefing), pinned so the DOSBox answer PB-325
// owes shows up here as a deliberate red, not a silent drift. The original's behaviour for a
// bought aircraft's base is open (PB-325, DOSBox owed); this pin characterizes the remake, it
// does not endorse it. No product changes.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-325 open, not confirmed from the exe"
// rendered token-free per the standing rule (PM ruling #19893): the ledger scan
// (tools/pb719-ledger.py, the two scanner tokens over web/test/**) stays at its counted hits,
// so neither token appears in this file or its battery.
//
// AC1 CENSUS — the purchase path and the base derivation at base 3368367:
//   BUY     economy.mjs buy() :322 — the piece literal :397-412 carries NO base field (measured:
//     its keys are id/side/domain/kind/x/y/path/pace/facing/fighting/shots/strength/maxStrength/
//     pinned); the result :419-428 carries ok/piece/readiness/level/site/label, no base. The
//     bought ack (lobby.mjs buyOp :3086-3103) carries op/id/kind/piece/at/site/to/cash — no base.
//   PLACE   placement.mjs canPlace :658 — an aircraft bases only in a friendly city, base or
//     carrier (the refusal :735; AIRSTRIP_KINDS air.mjs:103 = city/capital/base/facility; a
//     carrier is a PIECE and placement.mjs :610-626 marks its cell). DOMAIN_BY_KIND economy.mjs:96
//     maps aircraft to domain "land"; the air LAYER comes from the kind (layerOf placement.mjs:120).
//   BASE    air.mjs baseFor :231-259 — the base is DERIVED, never stored: the strip on the plane's
//     own cell (:243-244), else the nearest friendly strip within reach (chebyshev, ties to the
//     lower site id, :245-255), else a friendly carrier in reach (:256-258). airBriefing :273
//     ships it as `base` (:307) and `canFly` (:308). Config key: air.reach per era (airReach).
//   PINS    pb325_air_base.mjs grades the DERIVATION over hand-built planes (own cell / nearest /
//     wrap / tie / carrier / none; the ledger's R-53 row indexes it at pb325_air_base.mjs:3);
//     air_missions.mjs :84-91 grades base null/named over hand-built planes; t021_layers.mjs
//     :110-113 BUYS an aircraft but grades the layer facts (the plane stands on the city cell,
//     the tank stays) and the mission menu, never the base identity; the economy node buys
//     infantry/tank only and asserts no base field; pb1023 grades the purse on abandon, pb1012
//     and pb791 the AI buy gate, pb1018 the AI dispatch ports, pb1021 the starting strength/
//     readiness. Unmerged siblings, cite-not-re-pin: pb995_transfer_piece_air_berth_sentence.mjs
//     and pb975_air_berth_doors.mjs grade the TRANSFER/berth refusal sentences, not the purchase;
//     neither branch is an ancestor of base. PB-470 (STRUCTS.md :262/:544) closed the kind->name
//     mapping, not a base. No accepted pin grades the purchase-door base identity — the dark
//     arms below.
//   DARKNESS probe: /mnt/nas/host-ops/openchq/pb1045/probe.stdout — the four card arms driven
//     through the real buy() door answer: bought at London -> "London"; bought on a carrier cell
//     with Odessa nearest -> "Odessa" (result.site null, the carrier cell carries no site);
//     bought on a carrier cell tied between ids 77 and 12 -> "Tunis" (the lower id); infantry
//     bought -> no base field on the piece, no briefing entry. Root-invariant: the same answers
//     with and without OPENCHQ_WEB_DATA/OPENCHQ_DATA (measured both ways), so the legs grade
//     without the real account store.
//
// Arms (the pin collects failures, so the red set is exact):
//   A: an aircraft bought at a valid base city takes the bought city as its base, even when a
//      decoy strip is listed FIRST and inside reach — the own-cell rule through the purchase
//      door (card arm (a)).
//   B: an aircraft bought on a carrier cell whose nearest valid base is not the placement cell
//      takes the NEAREST strip — not the carrier it was bought on, not the first listed
//      (card arm (b)).
//   C: an aircraft bought on a carrier cell equidistant from two strips takes the LOWER site id
//      (card arm (c)).
//   D: control — a non-aircraft purchase gets no base field, and a bought aircraft piece carries
//      no stored base either: the base is derived, never stored (card arm (d)).
//
// Mutants: web/test/mutants/pb1045_aircraft_purchase_base_assignment_characterization_mutants.py
//   M-1 array-order-berth -> {A, B, C}; M-2 tie-disjunct-drop -> {C}; M-3 first-in-reach ->
//   {B, C}; M-4 stored-base-stamp -> {D}. A strict one-mutant-per-arm bijection is not
//   reachable: arms A/B/C share baseFor's one berth-search door. Measured: the nearest scan
//   backs the own-cell clause at d=0, so no single-clause lever moves A without B and C — M-1,
//   the documented pre-PB-325 shape, is the minimal defect that moves A; and every lever that
//   moves B's pick also moves C's tie winner. Same shape as PM ruling #20081; the ship record
//   carries it in the honest list.
//   standalone: node web/test/nodes/_only.mjs pb1045_aircraft_purchase_base_assignment_characterization.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1045_aircraft_purchase_base_assignment_characterization.mjs node web/test/run.mjs
import { warMatch } from "../wartime.mjs";
import { buy } from "../../server/economy.mjs";
import { airBriefing } from "../../server/air.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "pb1045_aircraft_purchase_base_assignment_characterization";

const LABEL = "remake characterization; PB-325 open, not confirmed from the exe";

const failures = [];
function armFail(arm, message) {
  failures.push(arm + ": " + message + " - " + LABEL);
}
function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}
function eq(arm, what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    armFail(arm, what + ", expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

const site = (id, name, kind, owner, x, y) => ({ id, name, kind, owner, x, y, country_id: 0 });
const carrier = (id, side, x, y) => ({
  id, side, domain: "sea", kind: "carrier", x, y,
  path: [], pace: 1, facing: null, fighting: null, shots: 0,
});

// Same shape as web/test/nodes/economy.mjs boardFixture, widened to cover every cell the arms
// use: (80,40), (50,50), (53,50), (56,50), (46,50), (54,50).
function boardFixture() {
  const width = 320;
  const height = 136;
  const terrain = ["ocean", "docks", "shallows", "lake", "capital", "base", "city", "oilfield",
    "plain", "forest", "mountain", "desert", "jungle", "polar", "wasteland", "facility"];
  const cells = new Array(width * height).fill(0); // ocean
  for (let y = 26; y <= 56; y++) {
    for (let x = 42; x <= 94; x++) cells[y * width + x] = 8; // plain around every arm's cells
  }
  return { width, height, cells, terrain };
}

function fixture(sites, pieces = []) {
  const match = warMatch("1986", []);
  match.sites = sites;
  match.pieces = pieces;
  match.sides.blue.cash = 10 ** 9;
  match.sides.red.cash = 10 ** 9;
  return match;
}

function brief(match, side) {
  const list = airBriefing(match, side);
  return list.length ? list[0] : null;
}

export async function run() {
  const air = rules().air || {};
  const reach = Number((air.reach || {})["1986"]);
  if (!(reach > 0)) throw new Error("pb1045: no aircraft reach is configured, so no base can be resolved");
  if (reach < 10) throw new Error("pb1045: this pin needs a reach of at least 10 to place its strips: " + reach);

  const BOARD = boardFixture();

  // ---- A: bought at a valid base city; a decoy strip is listed FIRST and in reach -----------
  // Paris (id 10) is 4 cells from the buy cell and listed first; London (id 11) is the buy cell.
  // Array order would brief Paris; the own-cell rule briefs London.
  {
    const decoy = site(10, "Paris", "city", "blue", 84, 40);
    const home = site(11, "London", "city", "blue", 80, 40);
    const m = fixture([decoy, home]);
    const res = buy(m, "blue", "aircraft", 80, 40, BOARD);
    must("A", res && res.ok, "the buy at London was refused: " + JSON.stringify(res && res.error));
    if (res && res.ok) {
      eq("A", "the piece stands on the bought cell", [res.piece.x, res.piece.y], [80, 40]);
      const b = brief(m, "blue");
      eq("A", "the bought plane's briefed base", b && b.base, "London");
      eq("A", "the bought plane can fly", b && b.canFly, true);
    }
  }

  // ---- B: bought on a carrier cell; the nearest valid base is not the placement cell ---------
  // The carrier c1 at (50,50) is a piece, not a strip: the cell carries no site (result.site is
  // null). Kiev (id 20) is listed first at d=6; Odessa (id 21) is nearest at d=3. The base as
  // coded is Odessa — the nearest strip, not the carrier the plane was bought on.
  {
    const first = site(20, "Kiev", "base", "blue", 56, 50);
    const nearest = site(21, "Odessa", "base", "blue", 53, 50);
    const m = fixture([first, nearest], [carrier("c1", "blue", 50, 50)]);
    const res = buy(m, "blue", "aircraft", 50, 50, BOARD);
    must("B", res && res.ok, "the buy on the carrier cell was refused: " + JSON.stringify(res && res.error));
    if (res && res.ok) {
      eq("B", "the piece stands on the carrier cell", [res.piece.x, res.piece.y], [50, 50]);
      eq("B", "the carrier cell carries no site record", res.site, null);
      const b = brief(m, "blue");
      eq("B", "the nearest strip is the base, not the carrier", b && b.base, "Odessa");
    }
  }

  // ---- C: bought on a carrier cell equidistant from two strips ------------------------------
  // Tripoli (id 77) is listed first at d=4; Tunis (id 12) is second at d=4. The tie goes to the
  // lower site id: Tunis.
  {
    const higher = site(77, "Tripoli", "city", "blue", 54, 50);
    const lower = site(12, "Tunis", "city", "blue", 46, 50);
    const m = fixture([higher, lower], [carrier("c1", "blue", 50, 50)]);
    const res = buy(m, "blue", "aircraft", 50, 50, BOARD);
    must("C", res && res.ok, "the tied buy on the carrier cell was refused: " + JSON.stringify(res && res.error));
    if (res && res.ok) {
      const b = brief(m, "blue");
      eq("C", "the tie goes to the lower site id", b && b.base, "Tunis");
    }
  }

  // ---- D: control - a non-aircraft purchase gets no base field ------------------------------
  // The piece literal carries no base for ANY kind: the infantry piece has no own "base"
  // property, the result carries no "base" key, and the briefing lists no entry. The aircraft
  // side of the same fact: a bought aircraft piece carries no stored base either — the base is
  // derived by airBriefing, never written at purchase.
  {
    const home = site(11, "London", "city", "blue", 80, 40);
    const m = fixture([home]);
    const res = buy(m, "blue", "infantry", 80, 40, BOARD);
    must("D", res && res.ok, "the infantry buy was refused: " + JSON.stringify(res && res.error));
    if (res && res.ok) {
      must("D", !Object.prototype.hasOwnProperty.call(res.piece, "base"),
        "the infantry piece carries a stored base field: " + JSON.stringify(res.piece.base));
      must("D", !Object.prototype.hasOwnProperty.call(res, "base"),
        "the buy result carries a base key: " + JSON.stringify(res.base));
      eq("D", "the briefing lists no entry for a non-aircraft purchase", brief(m, "blue"), null);
    }
    const m2 = fixture([site(11, "London", "city", "blue", 80, 40)]);
    const res2 = buy(m2, "blue", "aircraft", 80, 40, BOARD);
    must("D", res2 && res2.ok, "the aircraft buy was refused: " + JSON.stringify(res2 && res2.error));
    if (res2 && res2.ok) {
      must("D", !Object.prototype.hasOwnProperty.call(res2.piece, "base"),
        "the bought aircraft piece carries a stored base field: " + JSON.stringify(res2.piece.base));
    }
  }

  if (failures.length) throw new Error(failures.join(" | "));
}