// PB-645 - the 0x19 (25-cell) threat radius belongs to the ACTING SEAT's home city only.
//
// The original's turn hook keeps the acting seat in 0xdb02 and that seat's own home site in 0xe47e
// (blue reads 0x146a, red 0x146c); FUN_107e_0fa4 prices local_28 = 0x19 for the site flagged at
// 0xe47e and nothing else (decompiled.c 1358-1359). The port keyed the 25 on kind === "capital",
// so both seats saw a home radius around every capital on the board. This node grades the seat
// threading directly on the scorer, on the measured 1918 pair, and on 1942 (where the non-home
// capital is a real kind === "capital" row).
//
// Arms:
//   (home)   1918, measured pair [Paris 17 blue, Berlin 11 red]: the seat's own home gets 25,
//            the other seat's home is a city of its class (20). A hostile 24 cells out is the
//            probe: inside 25, outside 20 and outside 15.
//   (seat)   the same two cells answer differently for the two seats, and a side-less call takes
//            no 25 at all: there is no permissive default.
//   (class)  1942: Moscow is kind === "capital" but NOT blue's home (Washington is), so blue's
//            pass gives it 20, not 25 - and red's pass gives it 25. The 19-cell probe separates
//            20 from the other-site 15: kind is not the key, the seat's home is.
//   (list)   threatenedSites threads the seat too: the same board lists Paris for blue and Berlin
//            for red, and neither list carries the other seat's home.
//
// Cells are the measured pair from room 14024/14036 (Paris 150,34 - Berlin 161,30), not a
// derived "first owned row": PB-646 is what moves openMatch's 1918 seat and it is a separate card.

export const name = "pb645_threat_seat";

import { siteThreat, threatenedSites } from "../../server/bot.mjs";
import { botThreatRadii } from "../../server/rules.mjs";

const HOME = 25;
const CLASS = 20;
const OTHER = 15;
// PB-808: the probe sits 24 cells out, so under the shortlist weight ((radius - route) * value / 100,
// 107e:1321-1338) it lands on the 1 floor rather than a fixed 4. What these arms grade is therefore
// COLLECTION - whether a 24-cell piece is inside the site's radius at all - not the magnitude:
// negative means the 25-cell home radius collected it, 0 means the seat or the radius did not.

function fail(message) {
  throw new Error(message);
}

function eq(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(what + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
}

// PB-808: a collected entry only has to be NEGATIVE against a site of ours - the magnitude is the
// shortlist weight and belongs to pb808_site_score, not to a radius arm.
function lt(what, actual, bound) {
  if (!(Number(actual) < Number(bound))) fail(what + ": scored " + actual + ", expected under " + bound);
}

function piece(id, side, x, y, strength = 100) {
  return { id, side, domain: "land", kind: "infantry", x, y, strength };
}

function site(id, name, kind, owner, x, y) {
  return { id, name, kind, owner, x, y };
}

// 1918: all three seats are asset-list kind "city" (the era table's type 1/2), so nothing here
// can pass by accident on kind === "capital".
const PARIS = site(17, "Paris", "city", "blue", 150, 34);
const BERLIN = site(11, "Berlin", "city", "red", 161, 30);
const SEATS_1918 = { blue: { x: PARIS.x, y: PARIS.y }, red: { x: BERLIN.x, y: BERLIN.y } };

function match1918(pieces) {
  return {
    era: "1918",
    round: 1,
    pieces,
    sites: [PARIS, BERLIN],
    capitals: SEATS_1918,
    capitalSet: { era: "1918", source: "measured-pair", list: [
      { siteId: PARIS.id, name: PARIS.name, x: PARIS.x, y: PARIS.y, owner: "blue" },
      { siteId: BERLIN.id, name: BERLIN.name, x: BERLIN.x, y: BERLIN.y, owner: "red" },
    ], missing: [] },
    sides: { blue: { cash: 99999 }, red: { cash: 99999 } },
  };
}

// 1942: blue's seat is Washington, red's is Moscow, and Moscow carries kind === "capital" - the
// row that used to hand blue a 25 it never had in the original.
const WASHINGTON = site(62, "Washington", "capital", "blue", 79, 44);
const MOSCOW = site(63, "Moscow", "capital", "red", 183, 25);
const SEATS_1942 = { blue: { x: WASHINGTON.x, y: WASHINGTON.y }, red: { x: MOSCOW.x, y: MOSCOW.y } };

function match1942(pieces) {
  return {
    era: "1942",
    round: 1,
    pieces,
    sites: [WASHINGTON, MOSCOW],
    capitals: SEATS_1942,
    capitalSet: { era: "1942", source: "measured-pair", list: [
      { siteId: WASHINGTON.id, name: WASHINGTON.name, x: WASHINGTON.x, y: WASHINGTON.y, owner: "blue" },
      { siteId: MOSCOW.id, name: MOSCOW.name, x: MOSCOW.x, y: MOSCOW.y, owner: "red" },
    ], missing: [] },
    sides: { blue: { cash: 99999 }, red: { cash: 99999 } },
  };
}


export async function run(ctx) {

  // ---- (home) 1918, the measured pair -------------------------------------------------------
  // A hostile 24 cells east of Paris: inside the home radius 25, outside the class radius 20 and
  // outside the other-site 15. Blue owns Paris; red owns Berlin.
  const parisProbe = match1918([piece("red:probe", "red", PARIS.x + 24, PARIS.y)]);
  lt("blue's pass at its own home is inside the 25 radius", siteThreat(parisProbe, PARIS, "blue"), 0);
  eq("red's pass at blue's home does not read 25", siteThreat(parisProbe, PARIS, "red"), 0);

  const berlinProbe = match1918([piece("blue:probe", "blue", BERLIN.x + 24, BERLIN.y)]);
  lt("red's pass at its own home is inside the 25 radius", siteThreat(berlinProbe, BERLIN, "red"), 0);
  eq("blue's pass at red's home does not read 25", siteThreat(berlinProbe, BERLIN, "blue"), 0);

  // ---- (seat) no permissive default ---------------------------------------------------------
  eq("a side-less call takes no 25 at a seat's home", siteThreat(parisProbe, PARIS), 0);
  eq("a side-less call takes no 25 at the other seat's home", siteThreat(berlinProbe, BERLIN), 0);
  eq("an unknown side takes no 25", siteThreat(parisProbe, PARIS, "green"), 0);

  // ---- (class) 1942: kind === "capital" is not the key ---------------------------------------
  // A hostile BLUE hull 24 east of Moscow (red's home): inside 25 for red, outside 20 for blue.
  const moscow24 = match1942([piece("blue:m24", "blue", MOSCOW.x + 24, MOSCOW.y)]);
  eq("blue's pass at Moscow (kind capital, not blue's home) reads 20", siteThreat(moscow24, MOSCOW, "blue"), 0);
  lt("red's pass at Moscow is inside its home 25", siteThreat(moscow24, MOSCOW, "red"), 0);

  // 19 cells out: inside 20, outside 15. Blue's non-home capital is a city of its class, not the
  // other-site radius and not an invented 0xf/0x14 (AI.md §2; the 25 is the seat's own home site
  // only - ledger R-07 / PB-731, FUN_107e_0fa4 :1353/:1356/:1359).
  const moscow19 = match1942([piece("blue:m19", "blue", MOSCOW.x + 19, MOSCOW.y)]);
  lt("a non-home capital still scores at the class radius 20", siteThreat(moscow19, MOSCOW, "blue"), 0);

  // Washington is blue's home in 1942; red's pass must not borrow the 25 for it.
  const washington24 = match1942([piece("red:w24", "red", WASHINGTON.x + 24, WASHINGTON.y)]);
  lt("blue's pass at Washington is inside the home 25", siteThreat(washington24, WASHINGTON, "blue"), 0);
  eq("red's pass at Washington does not read 25", siteThreat(washington24, WASHINGTON, "red"), 0);

  // ---- (list) threatenedSites carries the same seat -----------------------------------------
  // Both probes on one board: red 24 WEST of Paris, blue 24 EAST of Berlin - each 35 cells from
  // the other seat's home, so neither probe crosses into the other site's 20/25 disc. At 24 both
  // sites sit outside the 20 class radius, so only a scorer that knows WHICH home belongs to the
  // passing seat lists exactly one of them. Both lists empty means the 25 was lost; both seats
  // listing the same site means the seat never reached the radius.
  const both = match1918([
    piece("red:at-paris", "red", PARIS.x - 24, PARIS.y),
    piece("blue:at-berlin", "blue", BERLIN.x + 24, BERLIN.y),
  ]);
  eq("blue's threatened list is Paris only", threatenedSites(both, "blue").map((row) => row.site.id), [PARIS.id]);
  eq("red's threatened list is Berlin only", threatenedSites(both, "red").map((row) => row.site.id), [BERLIN.id]);
  lt("blue's Paris row carries a threat", threatenedSites(both, "blue")[0].threat, 0);
  lt("red's Berlin row carries a threat", threatenedSites(both, "red")[0].threat, 0);

  // Radii these assertions are keyed to, read from config rather than assumed. A config that moves
  // 25/20/15 makes this node red instead of silently re-grading.
  const radii = botThreatRadii();
  eq("config still prices 25/20/15", [radii.capital, radii.ownSite, radii.otherSite], [HOME, CLASS, OTHER]);
}
