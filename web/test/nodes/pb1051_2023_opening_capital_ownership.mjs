// pb1051_2023_opening_capital_ownership — PB-1051: the 2023 opening capital ownership and the
// readiness timer width, as coded at base 3368367, pinned so a later DOSBox answer shows up here
// as a deliberate red, not a silent drift. This is the card written from PB-1038's honest-1 note
// ("2023 opens with BOTH its capitals unheld ... caps=1 is a STARTING state there: the >255 window
// is reachable in a live 2023 match without ending it"). Measured at this base, that premise is
// STALE as coded: the ids do not reproduce (seed 1 draws 38 St Louis / 3 Leningrad, and the board
// is root-invariant — bundled and extract measured identical on every fact below), the live room
// seeds at open (lobby.mjs:3368 opened() = openMatch + seedOwners), so a live 2023 opens with both
// capitals HELD and divisor 2, and the 2023 set is two — one capture ends the match — so caps=1 is
// not reachable in a live 2023 match without ending it. The >255 timer exists only in the bare-open
// code path (no seedOwners), which live never renders. Whether the EXE's 2023 start does the same
// is not confirmed from the exe — DOSBox leg owed. This pin characterizes the coded behaviour; no product changes.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-1038 honest-1 open, not confirmed from the exe"
//
// AC1 CENSUS — where the 2023 opening sets capital ownership at base 3368367:
//   SET UP     match.mjs:373-389 openMatch builds the capital set: 2023 has no file rows, so
//     capitalSetFor(year, opening, seed) rolls the set from the subtype-4 pool on the UNSEEDED
//     board (capitals.mjs rollCapitals/capitalSet). economy.mjs:211-220 seedOwners re-draws the
//     rolled set on the SEEDED board (match.capitalSet = capitalSetFor(match.era, match.sites,
//     seed), :214) and then writes the subtypes (applyCapitalSubtypes, :219 — PB-607's door,
//     the exe's FUN_23aa_0b46 write). economy.mjs:228 + deal.mjs:147-169 applyOpeningDeal keeps
//     the drawn capitals with their drawn side (the capitals map -> setOwner, deal.mjs:156-158)
//     and deals everything else (52 sites neutral). lobby.mjs:3368 opened() runs openMatch +
//     seedOwners at open: the unseeded window is never shown to a live room.
//   IDS        seed 1: bare draw = served = 38 St Louis (blue), 3 Leningrad (red), subtypes 1/2.
//     seed 7702 (pb618's pin, cited not re-graded): bare [17 Paris, 35 Tokyo] -> served
//     [27 Chicago (blue), 8 Smolensk (red)]. Draw pool = the 52 subtype-4 records (ids 3..63);
//     60-seed sweep: served ids 3..49, 20 distinct, all city kind, ownerMismatch 0, divisorNot2 0,
//     subtypeNot12 0 (probe). The ids are census, NOT asserted — every fact below is root- and
//     id-invariant, which is why the card's "extract-board arms skip by name" has no arm to skip.
//   TIMER      readiness.mjs:149 the peacetime write-skip (peaceActive -> {rounds: 0, peace: true},
//     nothing written); :163-164 scaled = floor(billions * 80 / 3), base = floor(scaled / caps);
//     :100-107 capitalDivisor = 1 + the owned type-1/2 capitals among records 0-63; :178-184 the
//     store writes entry.readyRound = readyAt — an unbounded integer, no byte mask. MEASURED
//     (probe, both roots): peacetime r0 seeded -> rounds 0, wrote 0; wartime seeded (divisor 2)
//     -> tank at the blue capital rounds 53, wrote 4; wartime bare-open (divisor 1) -> rounds
//     533 > 255, wrote 1, stored unbounded.
//   >255       arises ONLY in the bare-open window (divisor 1). Live never renders it: the room
//     seeds at open (lobby.mjs:3368), and one capture ends the two-capital set (checkWin,
//     tick.mjs:116), so caps=1 is unreachable in a live 2023 match without ending it. PB-1038
//     honest-1's "reachable live" is stale at this base (measured); PB-684(3) (the exe's byte
//     store at 0x10ae truncating above 255) stays open, DOSBox leg owed.
//   PINS       pb619_capital_predicate grades the predicate (type === 1 || type === 2);
//     pb618_endgame grades the 2023 launch draw at seed 7702 (DRAW_PAIR [17,35] -> SERVED_PAIR
//     [27,8], the re-draw and the subtype-write doors); pb607_capital_subtype grades the write
//     mechanics; pb656_deal grades the 2023 deal composition over seeds 1-20 (owner === drawnBy,
//     subtype 1/2 — post-seed ownership only) and pins the round-0 owner hashes of the file years;
//     capital_open grades 1918/1942/1986 round-0 capital ownership (its 2023 arm grades label-vs-
//     site agreement only, NOT who holds them); pb155_capture grades the type-3/4 capture timer
//     and reward door and that a capital pays nothing; pb245_peace AC2 grades the peacetime
//     write-skip on a hand-built fixture; pb154_readiness/pb292_readiness/pb589_readiness_exe
//     grade the formula and divisor direction on hand-built fixtures with every timer under 256
//     (pb154 pins "never stored above 255"); pb403/pb406/capital_win grade the win chain;
//     pb710 grades eraOpening; pb753_fork_capitals grades the fork read-back. Siblings: pb1038
//     (honest-1 = this card's premise; its arm D stores 266 above 255 on a HAND-BUILT 1942 fixture
//     — unmerged, so not in the tree at base) and pb1030 (2023 r0 economy) are unmerged test-only
//     branches on both remotes; a scan of every pb10xx sibling finds NO web/server/ diff.
//   DARK SEAMS this pin adds: (i) the 2023 opening ownership FLIP — no pin grades the pre-seed
//     neutral state or the seeded flip (pb656 grades post-seed ownership only; pb618 grades the
//     pre-seed ids only); (ii) the divisor and timer width on the REAL 2023 board — peacetime r0
//     no-write on the real board, wartime seeded under 256, bare-open above 255 stored unbounded
//     (no pin at base stores above 255 on a real board); (iii) a 2023 capital capture through the
//     real doors — decisive on ONE capture (the set is two), no timer, no reward, with the 1942
//     contrast (pb618 arm c grades the capture-only trigger on 1942; pb155 the type door; the
//     2023 instance is unpinned).
//   DARKNESS probe: /mnt/nas/host-ops/openchq/pb1051/probe-bundled.stdout and probe-extract.stdout
//     (both roots, rc=0, root-invariant on every asserted fact; the two extract paths the host
//     names — /mnt/nas/projects and /mnt/nas/Projects — are byte-identical, md5 verified). The
//     four candidate levers below were applied at base and their arm sets measured through both
//     legs before the battery was written (M-A {A, D}, M-B {B}, M-C {C}, M-D {D}); evidence in the
//     battery's log and /mnt/nas/host-ops/openchq/pb1051/.
//
// Arms (the card's, as coded):
//   A: at 2023 round 0 the owner of each capital, as coded: bare openMatch — the rolled set, two
//      rows drawn blue/red, every capital unheld (owner null), untyped (subtype 4), ready
//      (readyRoundOf 0), no row owner; checkWin null; divisor 1/1. After seedOwners (the live
//      opening moment) — every capital held by its drawn side, subtype 1 (blue) / 2 (red), still
//      ready, divisor 2/2, checkWin null, and the deal's capital rows agree (card arm (a)).
//   B: the readiness timer on those capitals at round 0, as coded: 2023 opens in the cold-war
//      peace (PB-245b), so the peacetime poolReadiness writes NOTHING — rounds 0, peace true,
//      no site written, the capital's timer untouched (card arm (b), first half).
//   C: whether the timer can exceed 255, as coded: C1 wartime seeded (the post-Begin-Hostilities
//      state) — the real board's tank timer stays under 256 (the seeded divisor 2 is arm A's
//      assertion, so M-A's lever cannot widen into C1; measured 53, census); C2 the bare-open
//      window — divisor 1, the formula exceeds 255 (measured 533, census) and the store is
//      unbounded: readyRound equals round + rounds, not the exe's byte (card arm (b), second half).
//   D: whether a capital changing hands later in a 2023 match behaves like any other era's, as
//      coded: D1 2023 wartime — red standing on the blue capital captures it, the match ENDS on
//      that one capture (the set is two), and the capital takes no capture timer and pays no
//      reward; D2 contrast 1942 — the same single capture on Berlin is NOT decisive (the set is
//      six), same no-timer door (card arm (c); card arm (d)'s 1942 round-0 control is cited from
//      capital_open/pb656, not re-graded).
//
// Honest notes: PB-1038 honest-1 stays open as the card frames it — whether the ORIGINAL's 2023
// start holds its capitals is not confirmed from the exe (DOSBox leg owed); everything above is the
// port as coded. PB-589's deviations 4 (subtype<3 vs type 1/2) and 5 (era index 0x19e==4 -> era
// string) stay open and are NOT graded here. Arm C's exact timers (53, 533) are census, not
// assertion: asserting them would drag C into M-A's divisor door and widen M-A's set; C grades
// the WIDTH (<256 / >255), not the value — the same discipline PB-1038 used for its arm C. The
// M-A coupling, honestly: the PB-607 subtype write is the door BOTH arms A and D read — A reads
// its output (subtype 1/2, divisor 2) and D's capture arm needs the written type to grade the
// capital's no-timer door — so no single-lever mutant moves one without the other; M-A's measured
// set {A, D} is carried as measured and flagged per PB-1037 / PM ruling #20081. Every arm goes
// red under at least one mutant (A <- M-A, B <- M-B, C <- M-C, D <- M-A + M-D) and the three
// other levers have distinct exact sets. The facts are root-invariant: the bundled board and the
// extract give the same rows, the same flip, the same widths and the same capture behaviour
// (measured both ways, probe logs; the only diff between the roots is the random unpinned
// openMatch seeds, which this pin does not grade), so no arm is root-specific, there is no
// extract-armed skip to take, and the legs grade without OPENCHQ_DATA (battery) and under it
// (gate suite); the real account database is never opened. Arm B's peacetime fixture IS the live
// opening state; arms C and D call atWar through web/test/wartime.mjs's warMatch. Arm D's take()
// shape is pb403/pb1038's: one land piece stands on the site, one tick, the capture event out.
//
// What fails if this node is removed: the 2023 opening ownership flip is ungraded — a change to
// seedOwners' re-draw/write order, the deal's capital retention, or capitalDivisor's type read
// would pass silently on the rolled era; the real-board >255 window (PB-684(3)'s subject on the
// 2023 map) has no other pin in the tree at base; and 2023 capture decisiveness (the set of two)
// rides only on pb403/pb406's hand-built sets.
//
// Mutants: web/test/mutants/pb1051_2023_opening_capital_ownership_mutants.py
//   M-A subtype-write-off -> {A, D} (shared, flagged); M-B peace-skip-off -> {B};
//   M-C scale-weakened -> {C}; M-D capture-timer-wide -> {D}.
//   standalone: node web/test/nodes/_only.mjs pb1051_2023_opening_capital_ownership.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1051_2023_opening_capital_ownership.mjs node web/test/run.mjs
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { checkWin, tickMatch } from "../../server/tick.mjs";
import { capitalDivisor, poolReadiness, readyRoundOf } from "../../server/readiness.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { peaceActive } from "../../server/peace.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb1051_2023_opening_capital_ownership";

const LABEL = "remake characterization; PB-1038 honest-1 open, not confirmed from the exe";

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

// Seed 1 is the census seed: bare draw = served = 38 St Louis (blue) / 3 Leningrad (red). The ids
// are NOT asserted anywhere below — every graded fact is id- and root-invariant (probe). Seed 7702
// belongs to pb618 (DRAW_PAIR [17,35] -> SERVED_PAIR [27,8]) and is cited, not re-graded.
const SEED = 1;

const siteOf = (match, id) => match.sites.find((s) => s && Number(s.id) === Number(id));

function capitalRow(match, side) {
  return (match.capitalSet && match.capitalSet.list || []).find((row) => row.drawnBy === side);
}
function capitalSite(match, side) {
  const row = capitalRow(match, side);
  return row ? siteOf(match, row.siteId) : null;
}

// pb403/pb1038's take(): one land piece stands on the site, one tick, the events out.
function take(match, side, site) {
  match.pieces = [{ id: side + ":probe:" + site.id, side, domain: "land", kind: null, x: site.x, y: site.y, path: [] }];
  match.clock = "running";
  const { events } = tickMatch(match);
  return events || [];
}

export async function run() {
  // ---- A: the 2023 opening ownership flip (card arm (a)) ----
  {
    const match = openMatch("2023", matchSites("2023"), { seed: SEED });
    eq("A", "round at the opening", match.round, 0);
    eq("A", "the 2023 set is rolled", match.capitalSet.source, "rolled");
    const rows = match.capitalSet.list;
    eq("A", "two capitals", rows.length, 2);
    eq("A", "drawn sides", rows.map((row) => row.drawnBy).sort(), ["blue", "red"]);
    for (const row of rows) {
      const site = siteOf(match, row.siteId);
      eq("A", "capital " + row.siteId + " unheld at bare open", site.owner, null);
      eq("A", "capital " + row.siteId + " untyped at bare open", siteTypeOf(site), 4);
      eq("A", "capital " + row.siteId + " ready at bare open", readyRoundOf(site), 0);
      eq("A", "capital " + row.siteId + " row carries no owner", row.owner, null);
    }
    eq("A", "checkWin blocks with no holder", checkWin(match), null);
    eq("A", "blue divisor at bare open", capitalDivisor(match, "blue"), 1);
    eq("A", "red divisor at bare open", capitalDivisor(match, "red"), 1);

    seedOwners(match); // the live opening moment (lobby.mjs:3368)
    eq("A", "checkWin still blocked at the bell", checkWin(match), null);
    for (const row of rows) {
      const site = siteOf(match, row.siteId);
      eq("A", "capital " + row.siteId + " held by its drawn side", site.owner, row.drawnBy);
      eq("A", "capital " + row.siteId + " subtype written", siteTypeOf(site), row.drawnBy === "blue" ? 1 : 2);
      eq("A", "capital " + row.siteId + " ready after seeding", readyRoundOf(site), 0);
    }
    eq("A", "blue divisor after seeding", capitalDivisor(match, "blue"), 2);
    eq("A", "red divisor after seeding", capitalDivisor(match, "red"), 2);
    const dealt = (match.openingDeal && match.openingDeal.capitals || [])
      .map((c) => c.siteId + ":" + c.side).sort();
    eq("A", "the deal kept the drawn capitals", dealt,
      rows.map((row) => row.siteId + ":" + row.drawnBy).sort());
  }

  // ---- B: the peacetime r0 writes nothing (card arm (b), first half) ----
  {
    const match = openMatch("2023", matchSites("2023"), { seed: SEED });
    seedOwners(match);
    must("B", peaceActive(match), "2023 does not open in the cold-war peace");
    eq("B", "round at the opening", match.round, 0);
    const capital = capitalSite(match, "blue");
    const before = capital.readyRound;
    const r = poolReadiness(match, "blue", capital, "tank");
    eq("B", "peacetime poolReadiness writes no rounds", r.rounds, 0);
    eq("B", "the result says peace", r.peace, true);
    eq("B", "nothing was written", (r.sites || []).length, 0);
    eq("B", "the capital's timer is untouched", capital.readyRound, before);
    eq("B", "the capital stays ready", readyRoundOf(capital), 0);
  }

  // ---- C: the timer width on the real board (card arm (b), second half) ----
  {
    // C1: wartime, seeded (the post-Begin-Hostilities state): divisor 2, under 256.
    const match = warMatch("2023", matchSites("2023"), { seed: SEED });
    seedOwners(match);
    const capital = capitalSite(match, "blue");
    const r = poolReadiness(match, "blue", capital, "tank");
    must("C", r.rounds < 256, "the seeded-board timer left a byte (rounds " + r.rounds + ")");
    eq("C", "the timer stores at round + rounds", readyRoundOf(capital), match.round + r.rounds);
  }
  {
    // C2: the bare-open window: divisor 1, above 255, stored unbounded. Live never renders this
    // state (the room seeds at open); it is graded as coded because the card asks whether the
    // timer CAN exceed 255, and as coded it can — in this window only.
    const match = warMatch("2023", matchSites("2023"), { seed: SEED });
    const capital = capitalSite(match, "blue");
    eq("C", "divisor 1 in the bare-open window", capitalDivisor(match, "blue"), 1);
    const r = poolReadiness(match, "blue", capital, "tank");
    must("C", r.rounds > 255, "the bare-open timer fits a byte (rounds " + r.rounds + ")");
    eq("C", "the store is unbounded: round + rounds", readyRoundOf(capital), match.round + r.rounds);
    must("C", readyRoundOf(capital) !== (r.rounds & 0xff),
      "the port masked the timer to the exe's byte (" + (r.rounds & 0xff) + ")");
  }

  // ---- D: a capital changing hands in 2023 (card arm (c)), with the 1942 contrast ----
  {
    // D1: 2023 — the set is two, so ONE capture ends the match; the capital takes no timer,
    // pays no reward (the type-1/2 door, pb155's, graded on the 2023 instance).
    const match = warMatch("2023", matchSites("2023"), { seed: SEED });
    seedOwners(match);
    const target = capitalSite(match, "blue");
    const before = target.readyRound;
    const events = take(match, "red", target);
    const capture = events.find((e) => e.type === "capture" && Number(e.site) === Number(target.id));
    must("D", !!capture, "no capture event at " + target.id);
    eq("D", "the capital changed hands", target.owner, "red");
    eq("D", "the capital took no capture timer", target.readyRound, before);
    const reward = events.find((e) => e.type === "capture_reward" && Number(e.site) === Number(target.id));
    must("D", !reward, "a capture_reward fired on the capital");
    eq("D", "one capture ends the 2023 match", checkWin(match), "red");
    eq("D", "the match is over", match.over, true);
    eq("D", "the winner", match.winner, "red");
  }
  {
    // D2: 1942 — the same single capture on Berlin is NOT decisive (the set is six); the
    // no-timer door is the same. Card arm (d)'s round-0 control (both capitals held by their
    // sides) is capital_open's and pb656 arm (e)'s, cited not re-graded.
    const match = warMatch("1942", matchSites("1942"));
    seedOwners(match);
    const berlin = siteOf(match, 11);
    const before = berlin.readyRound;
    const events = take(match, "blue", berlin);
    const capture = events.find((e) => e.type === "capture" && Number(e.site) === 11);
    must("D", !!capture, "no capture event at 11");
    eq("D", "Berlin changed hands", berlin.owner, "blue");
    eq("D", "Berlin took no capture timer", berlin.readyRound, before);
    eq("D", "one capture does not end 1942", checkWin(match), null);
    eq("D", "the match continues", match.over, false);
  }

  if (failures.length) throw new Error(failures.join(" | "));
}