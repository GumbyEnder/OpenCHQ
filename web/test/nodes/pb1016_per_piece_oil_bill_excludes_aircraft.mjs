// pb1016_per_piece_oil_bill_excludes_aircraft — PB-1016: the per-round oil Out bill's per-piece
// term counts the ARMY and skips aircraft, characterized as the code does it TODAY (card queued
// 2026-12-27 05:20 ET, assigned #19871; source vault Open RE Questions Q87.1 / PB-792).
//
// REMAKE CHARACTERIZATION, NOT APPROVAL. Every arm below carries the label
//   "remake characterization; Q87.1 open item (the fit is not a function read)"
// The card dictated the label as naming the ledger-scanner token; it is rendered token-free per
// the standing rule (the pb719 hit-map ledger check reddens on any NEW token hit under web/test/**,
// and regenerating the ledger would add a docs byte to a zero-docs-bytes card). The claim is
// unchanged: the exe's walk (army table 0x906 vs air table 0x1364, FUN_15f4_0664 / FUN_15f4_0d7e)
// is unread, so the fit rests on two measured frames, not on a function read. Q87.1 stays open;
// this pin does not settle it.
//
// Code read at base 2641689 (AC1 citations):
//   term:      web/server/resources.mjs:456 oilFlow; :489 `const charged = Math.max(0, pieces - air);`
//              (the PB-792 comment at :481-488 names the 0x906/0x1364 split); :490
//              `const pieceOut = roundFrame ? perPiece * charged : 0;` — the term exists only on a
//              round frame and walks `charged`, the army count.
//   counting:  web/server/resources.mjs:328 countSites — :340 every side piece counts into `pieces`
//              (aircraft included), :341 `air` counts the isAirPiece ones; the term then bills the
//              difference. The flow carries both counts (:459-461, :494-497).
//   rates:     config/game.json:399 outPerCity 50, :400 outBase 200, :404 perPiece 2; read at
//              resources.mjs:466-473. The flag term (:492) and the ordered-piece term (:495-497,
//              PB-661) are separate charges and are not this pin's subject.
//   frames:    the MEASURED fits (PB-792's card, quoted by Q87.1): 1986 Blue Out 1812 =
//              31 x 50 + 200 + 2 x 31 on a board the layout files place 31 army AND 6 aircraft on;
//              1942 Blue Out 1808 = 1750 + 2 x 29 with 29 army + 7 aircraft. An all-pieces bill
//              would give 1824 and 1822. Re-measured on the seeded boards at base before this pin
//              was written (probe: both frames, both delta directions, exact).
//
// CENSUS (AC1) — what already grades this domain, and what is dark:
//   pb659_frames: arm (b) pins the MEASURED round-frame TOTALS (1986 1812/1010, 1942 1808/1482)
//     as formula totals on the seeded boards, and arm (e) grades "a plane moves neither frame"
//     with a [pieces-delta, charged-delta] = [1, 0] counter — but on 1986 only, ADD direction only,
//     and with no army-side delta anywhere. arm (a) grades the opening frame's missing term.
//   pb792_starting_air: the starting-aircraft SPAWN (the 6/7 planes the frames bill against),
//     not the bill. t033_oil: the budget's recovered rates (In = wells x 200; Out = cities x 50
//     + 200) — frame totals — plus a [pieces, air, charged] counter arm on its own fixture (the
//     reaction below). pb535/pb366/pb368/pb438/pb899/pb939: the
//     shortage/flash/crunch legs — they read Out as a demand side, never the per-piece term.
//     pb661_order_bill: the ordered-piece charge (orderOut), a different term. pb658: the 200 base.
//   Unmerged siblings checked against base: pb1002 (f78cc0c, both remotes) grades the shortage
//     RE-BASELINE leg (payday under Out > held), not the per-piece term — cited, its lane owns it.
//     pb301-census (fb298c7) is a harness/evidence-path lane, no overlap. No other pb* branch on
//     either remote carries an oil-bill pin (ls-remote filtered scan at base).
//   DARK RUNGS this pin adds: (1) the ADD AND REMOVE directions at the ROUND frame on BOTH
//     measured frames — no existing pin removes a plane at r1 and reads the bill back; (2) the
//     ARMY-side OUT delta — no existing pin asserts that adding or removing one army piece moves
//     Out by the coded rate; (3) the rate READ FROM CONFIG on the delta, not inferred from a
//     total (t033's counter arm grades the charged count on its own fixture, not the Out delta).
//     Everything else here is pb659's/t033's; this pin is the delta characterization of the same
//     fact, labelled for Q87.1.
//   Darkness MEASURED with the mutant probe before this pin was written: the full oil-flow
//     consumer list (40 pins, the grep above), clean leg first. Billing aircraft too (charged =
//     pieces) reddens exactly TWO pins that were green on the clean leg: pb659_frames ("(b) 1942
//     blue MEASURED round-frame pin: 1822 !== 1808", first thrown arm; its (e) arm grades the
//     same fact) and t033_oil ("only blue's aircraft are counted, and only its army is charged:
//     expected [2,1,1], got [2,1,2]" — quoted from the IN-SUITE leg; standalone t033 is a ctx pin
//     whose mismatch reporter crashes under the bare census ctx, so the crash is not counted as
//     the reaction). Two pins were already red on the CLEAN standalone leg and are excluded,
//     named: pb153_facility.mjs (wire pin, fetches the suite's server URL) and the resources.mjs
//     node pin (ctx pin, path.join on an undefined argument). The other 36 stayed green: their
//     fixtures carry no aircraft or never read the per-piece term. The aircraft-exclusion fact is
//     therefore LIT on the frame/counter side — disclosed here rather than claimed as unique.
//
// Arms fail collected, not thrown: the battery grades the EXACT arm set each mutant reds through
// BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx), pb416's pattern.
// All arm verdicts were MEASURED on the clean tree at base before the pin was written.
//
// Mutants: web/test/mutants/pb1016_per_piece_oil_bill_excludes_aircraft_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1016_per_piece_oil_bill_excludes_aircraft.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1016_per_piece_oil_bill_excludes_aircraft.mjs node web/test/run.mjs

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openMatch } from "../../server/match.mjs";
import { oilFlow } from "../../server/resources.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb1016_per_piece_oil_bill_excludes_aircraft";

const failures = [];

function armFail(arm, message) {
  failures.push(arm + ": " + message);
}

function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}

function eq(arm, what, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) armFail(arm, what + ": " + a + " !== " + b);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function board(era) {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  return match;
}

const plane = (id, side) => ({ id, side, domain: "air", kind: "aircraft", x: 1, y: 1, path: [] });
const inf = (id, side) => ({ id, side, domain: "land", kind: "infantry", x: 2, y: 2, path: [] });

// The card's two measured frames (PB-792's fit, Q87.1): the board census and the bill both eras
// read on the seeded boards at base 2641689 (probe-measured before this pin was written).
const FRAME = {
  "1986": { out: 1812, cities: 31, pieces: 37, air: 6, charged: 31, pieceOut: 62 },
  "1942": { out: 1808, cities: 31, pieces: 36, air: 7, charged: 29, pieceOut: 58 },
};

export async function run() {
  const config = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const fuel = config.resources.fuel;
  const perCity = Number(fuel.outPerCity);
  const base = Number(fuel.outBase);
  const rate = Number(fuel.perPiece);
  must("C", Number.isFinite(rate) && rate > 0,
    "C the coded per-piece rate must be a positive number: " + JSON.stringify(fuel.perPiece));

  // ---- A: the two measured frames reproduce exactly, with the per-piece term on the army only.
  // Label: remake characterization; Q87.1 open item (the fit is not a function read). The exe's
  // walk is unread (FUN_15f4_0664 / FUN_15f4_0d7e); the fit rests on these two frames, and an
  // all-pieces bill would give 1824 / 1822 instead.
  for (const [era, want] of Object.entries(FRAME)) {
    const m = board(era);
    m.round = 1;
    const f = oilFlow(m, "blue");
    must("A", f, era + " blue: no flow");
    eq("A", era + " blue is the round frame", f.roundFrame, true);
    eq("A", era + " blue round-frame Out is the measured frame", f.out, want.out);
    eq("A", era + " blue board census: paying cities", f.cities, want.cities);
    eq("A", era + " blue board census: all pieces", f.pieces, want.pieces);
    eq("A", era + " blue board census: aircraft on the board", f.air, want.air);
    must("A", want.air > 0,
      era + " the frame's board must carry aircraft, or the term cannot discriminate");
    eq("A", era + " blue the per-piece term walks the ARMY only", f.charged, want.charged);
    eq("A", era + " blue pieceOut is the rate on the army count", f.pieceOut, rate * want.charged);
    eq("A", era + " blue decomposition (cities x outPerCity + outBase + perPiece x charged + flags)",
      f.out, f.cities * perCity + base + rate * f.charged + f.flagOut);
  }

  // ---- B: adding or removing one aircraft leaves Out unchanged. Label: remake characterization;
  // Q87.1 open item (the fit is not a function read). Both directions, both measured eras, and
  // the other seat's bill: a plane is counted (pieces, air) but never charged (charged).
  for (const era of ["1986", "1942"]) {
    const m = board(era);
    m.round = 1;
    const beforeBlue = oilFlow(m, "blue");
    const beforeRed = oilFlow(m, "red");
    m.pieces.push(plane("probe:plane:" + era, "blue"));
    const afterBlue = oilFlow(m, "blue");
    const afterRed = oilFlow(m, "red");
    eq("B", era + " adding one aircraft leaves Blue Out unchanged", afterBlue.out, beforeBlue.out);
    eq("B", era + " the added aircraft is counted but not charged",
      [afterBlue.pieces - beforeBlue.pieces, afterBlue.air - beforeBlue.air,
        afterBlue.charged - beforeBlue.charged], [1, 1, 0]);
    eq("B", era + " adding one aircraft leaves Red Out unchanged", afterRed.out, beforeRed.out);
    m.pieces.pop();
    eq("B", era + " removing the aircraft restores Blue Out exactly",
      oilFlow(m, "blue").out, beforeBlue.out);
  }

  // ---- C: adding or removing one army piece moves Out by the coded per-piece rate. Label: remake
  // characterization; Q87.1 open item (the fit is not a function read). The rate is READ from
  // config, not inferred from a total: this is the delta pb659's frame totals never assert.
  for (const era of ["1986", "1942"]) {
    const m = board(era);
    m.round = 1;
    const before = oilFlow(m, "blue");
    m.pieces.push(inf("probe:inf:" + era, "blue"));
    const after = oilFlow(m, "blue");
    eq("C", era + " adding one army piece moves Out by the coded per-piece rate",
      after.out, before.out + rate);
    eq("C", era + " the added piece is the one charged", after.charged - before.charged, 1);
    m.pieces.pop();
    eq("C", era + " removing one army piece moves Out back by the rate",
      oilFlow(m, "blue").out, before.out);
  }

  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
}