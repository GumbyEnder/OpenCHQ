// PB-994: a nuclear winter must END the war as the record says it did - no winner, the clock
// held, the winReason carrying the block's own draw, and TWO loss rows on the board. This pin
// grades the driven settlement write in late.mjs (:908-920); the rungs of the endgame census
// the dense pins left dark are named in the census below. Manual p.30 (70-page edition,
// verified with pdftotext -f 30 -l 30):
// "Nuclear Winter: When the ash and haze from too many nuclear explosions threatens to bring about
// a new ice age, a warning sign appears with the dropping of each nuke. With each new nuke, there
// is a chance that true nuclear winter will occur, and the game will be a loss for both sides."
// The warning per nuke, the chance from the threshold and the loss for BOTH sides are the manual's
// rule; the winReason shape and the two rows are the port's decode of it (PB-156 thresholds,
// PB-594's arithmetic, T-034 step 2's recorded reason) - lineage, not defect.
//
// Verify-first census (this card, house rule #19219 item 3; full notes in
// /mnt/nas/host-ops/openchq/pb994/census-notes.md): the endgame domain is densely pinned -
// pb594_endgame grades the three ways a war ends but its WINTER arm asserts only `m.over` on five
// seeds (the capital arm asserts winReason, the winter arm never does); pb233_winter_source grades
// the config wiring and event presence, and at the shipped threshold the winter roll is random, so
// the settlement write is never deterministically graded there; t031_seams drives the block through
// the lobby (18->19 detonations, chance clamped to 100) but readArm grades the FILM (ended_at,
// digest, frames, event types) and the queue drain, never over/winner/clock/winReason;
// t031_lifecycle arm 3, t034_finish arm (e), t031_leaderboard arm (a) and the UNMERGED sibling
// nas/pb949-films-leaderboard-fidelity-guard @ bb766ff (stored end_reason column) all HAND-BUILD
// the winter match - they grade what a winter match owes downstream, never what the block writes.
// The sibling overlap scan (pb947 over-frame, pb967 decisiveCapture, pb980 forfeit sentences,
// pb984 film restore, pb950 takeover, pb928/pb941 post-game doors) found no branch touching the
// late.mjs winter block. Corrected census (frodo #19581 + bounce #19596; every cite below re-measured at base
// 25b6e1f9, and every corroboration claim MEASURED by the probe whose log is
// /mnt/nas/host-ops/openchq/pb994/corroboration-probe.txt): the winReason-WRITE rung is NOT dark
// and this card does not claim it - pb618_endgame's armWinter (:258-270; winterMatch detonated:18,
// the driven 19th nuke at chance 100, deterministic) asserts over + winner null + winReason.kind +
// result.reason/winner, and pb156_nuke's n=10 seeded loop (:178-194; 2000 trials, detonated:9 ->
// the 10th nuke) asserts winner null + kind + event presence inside its fired-winter branch, with
// its own 10% +/-3 band (:191-193) reding if the gate or the over write dies. Correction to
// #19581's cite: pb156 has NO n=19 path - its only winter drives are the detonated:9 loop and the
// detonated:8 below-threshold loop (:207-211); the deterministic n=19 drive is pb618's
// armWinter/armWinterEdge (:277-283); @frodo's whole-suite M-1 run (#19596,
// darkness-m1-suite.log) measured the same: 555 passed / 3 failed, reds pb156_nuke +
// pb618_endgame f + pb994. Measured at base: M-1 reds pb156+pb618, M-2 reds
// pb156+pb618+pb594, M-4 reds pb156+pb618+pb594, M-6 reds pb156+pb233 - those mutants are
// CORROBORATED, not unique to this pin. The seam, restated per #19596's five measured-dark rungs:
// (1) the draw the record carries - detonated/round/chance/roll against the same rngState's
// pre-draw (pb156/pb618 read kind only, so M-3 is dark without this pin; M-3 GREEN on all four
// base winter pins); (2) winReason.side null on a winter (no base pin asserts the side on a
// winter record - the only .side reads at base are the capitals' siteId/name and pb199:125's
// hand-built resignation input); (3) clock "held" at a winter end (M-5 dark - no base pin reads
// the clock on a winter settlement; t031_seams' held-room line is a fixture comment and
// human_orders' held assertion is a hold op); (4) the winter event's exact note ("Neither side
// goes on.", late.mjs:918 - zero web/test hits at base); (5) the DRIVEN match's settlement chain
// - two loss rows + endReasonOf derived from the WRITTEN record (t031_leaderboard :185-191,
// t034_finish :295-307 and the pb949 sibling all HAND-BUILD, so the chain from the block's write
// to the board is dark
// without this pin). Drop the winReason line and the war still ends, but outcomeFor's winter
// branch (results.mjs:133) misses, recordResults writes ZERO rows instead of two losses and
// endReasonOf returns null - the hand-built row/rating pins never see that chain. The settlement
// write is the bridge between the nuke tool and the scoring record. The header stays off the
// ledger's tracked tokens on purpose.
//
// Arms (the pb594 fixture - a 1986 board with both capitals parked at corners, so a launch at
// (100,100) is foreign ground and the ABM guard does not decide the test - driven through the real
// useTool door; the roll is never frozen: arm B compares the record against the PRE-DRAW of the
// same rngState, measured at cut time to equal the winter roll because the strike path consumes no
// nuke-stream draw before it, and a twin drive proves the determinism):
//   (pb994-winter-settlement-no-winner)     A. the driven winter (19 detonations, chance 100)
//                                           ends the war with no winner: over, winner null, clock
//                                           held, winReason.kind + side null, and the winter event
//                                           with its note
//   (pb994-winter-settlement-carries-the-draw)
//                                           B. the record carries the block's own numbers:
//                                           detonated 19, round 6, chance 100 ==
//                                           winterChancePercent(19), roll == the pre-draw from the
//                                           same rngState, in [0,99], and a twin drive repeats it
//   (pb994-winter-settlement-feeds-two-losses)
//                                           C. the driven match feeds the scoring record:
//                                           resultRowsFor writes exactly two rows, both "loss",
//                                           both end_reason "nuclear_winter" (outcomeFor's winter
//                                           branch reads the written winReason)
//   (pb994-winter-warning-below-threshold)  D. below winterFrom the warning fires but the war
//                                           CANNOT end on a nuke: no winter event, war live
import { useTool } from "../../server/late.mjs";
import { nukeRoll, winterChancePercent, detonatedCount } from "../../server/nukes.mjs";
import { resultRowsFor, endReasonOf, outcomeFor } from "../../server/results.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb994_winter_end_settlement";

// The same fixture pb594_endgame uses. round 6 and cash 50000 on both sides; the strike at
// (100,100) is foreign ground far from both corner capitals, so the aim and the charge never
// decide the test. `extra` carries clock and the nuke state the arm needs.
function nukeMatch(extra = {}) {
  const sites = [
    { id: 1, kind: "capital", name: "Corner Blue", x: 0, y: 0, owner: "blue", country_id: 900 },
    { id: 2, kind: "capital", name: "Corner Red", x: 300, y: 135, owner: "red", country_id: 901 },
  ];
  return {
    era: "1986",
    round: 6,
    capitalSeed: 3,
    sides: { blue: { cash: 50000 }, red: { cash: 50000 } },
    pieces: [],
    sites,
    capitalSet: {
      era: "1986",
      source: "fixture",
      list: [
        { siteId: 1, name: "Corner Blue", x: 0, y: 0, owner: "blue" },
        { siteId: 2, name: "Corner Red", x: 300, y: 135, owner: "red" },
      ],
      missing: [],
    },
    capitals: { blue: { x: 0, y: 0 }, red: { x: 300, y: 135 } },
    ...extra,
  };
}

// One launch through the real tool door: from `detonated` prior detonations this strike is
// detonation detonated+1. From 18 the 19th has chance 100 and always winters; from 4 the 5th is
// the warning rung, below the threshold, and can never winter.
function drive(rngState, detonated) {
  const m = nukeMatch({ clock: "running", nukes: { detonated, rngState } });
  const result = useTool(m, "blue", "nuke", { x: 100, y: 100 });
  return { m, result };
}

export async function run() {
  // The shipped config is ARMED; every arm below is only live with it (PB-233 f shared helper).
  assertShippedNukesArmed();

  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };
  const eqJson = (actual, expected, arm, msg) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      fails.push("(" + arm + ") " + msg + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
    }
  };

  const RNG = 7; // the arms' fixed nuke-stream seed; arm B measures the draw it opens on

  // ---- A. the driven winter ends the war with no winner -----------------------------------------
  {
    const arm = "pb994-winter-settlement-no-winner";
    const { m, result } = drive(RNG, 18);
    want(result.ok === true && !result.error, arm,
      "the 19th detonation was refused: " + JSON.stringify(result.error || null));
    want(detonatedCount(m) === 19, arm, "the strike must reach detonation 19, got " + detonatedCount(m));
    want(m.over === true, arm, "the driven winter must end the war, over=" + JSON.stringify(m.over));
    want(m.winner === null, arm, "no winner is recorded: neither side survives the sky, winner=" + JSON.stringify(m.winner));
    want(m.clock === "held", arm, "the clock must be held on a finished war, clock=" + JSON.stringify(m.clock));
    want(Boolean(m.winReason) && m.winReason.kind === "nuclear_winter", arm,
      "the record must name the end: winReason=" + JSON.stringify(m.winReason || null));
    want(Boolean(m.winReason) && m.winReason.side === null, arm,
      "a winter has no winning side: side=" + JSON.stringify(m.winReason && m.winReason.side));
    const winter = (result.events || []).find((e) => e.type === "nuclear_winter");
    want(Boolean(winter), arm, "the winter event must ride the tool's own return");
    want(Boolean(winter) && winter.note === "Nuclear winter. Neither side goes on.", arm,
      "the winter event must carry its note, note=" + JSON.stringify(winter && winter.note));
  }

  // ---- B. the record carries the block's own numbers --------------------------------------------
  {
    const arm = "pb994-winter-settlement-carries-the-draw";
    // The pre-draw: the same rngState opened on a match the strike never touches. The strike path
    // consumes no nuke-stream draw before the winter draw (nukeRoll is called exactly once in
    // late.mjs, and this fixture holds no city for the switch to draw on), so the winter roll IS
    // this draw. Measured, not frozen: a stream change reddens the arm instead of rotting it.
    const pre = nukeMatch({ nukes: { detonated: 0, rngState: RNG } });
    const preDraw = nukeRoll(pre);
    const { m } = drive(RNG, 18);
    const rec = m.winReason || {};
    want(rec.detonated === 19, arm, "the record must carry the detonation count, got " + JSON.stringify(rec.detonated));
    want(rec.round === 6, arm, "the record must carry the round the war ended on, got " + JSON.stringify(rec.round));
    want(rec.chance === 100, arm, "the chance at 19 detonations is 100, got " + JSON.stringify(rec.chance));
    want(rec.chance === winterChancePercent(19), arm,
      "the record's chance must be the archive's quotient, winterChancePercent(19)=" + winterChancePercent(19));
    want(Number.isInteger(rec.roll) && rec.roll >= 0 && rec.roll <= 99, arm,
      "the roll is rnd(100), an integer in [0,99], got " + JSON.stringify(rec.roll));
    want(rec.roll === preDraw, arm,
      "the record must carry the draw the block actually made: pre-draw from rngState " + RNG +
      " is " + preDraw + ", the record says " + JSON.stringify(rec.roll));
    const twin = drive(RNG, 18).m.winReason || {};
    want(twin.roll === rec.roll, arm,
      "the same rngState must draw the same roll: " + JSON.stringify(rec.roll) + " vs " + JSON.stringify(twin.roll));
  }

  // ---- C. the driven match feeds the scoring record ----------------------------------------------
  {
    const arm = "pb994-winter-settlement-feeds-two-losses";
    const { m } = drive(RNG, 18);
    const room = {
      id: "pb994-winter",
      era: "1986",
      seats: { blue: { username: "ada", kind: "human" }, red: { username: "grace", kind: "human" } },
      match: m,
    };
    const resolve = (username) => ({ key: "u:" + username, username });
    const rows = resultRowsFor(room, resolve, new Date("2026-12-26T00:00:00.000Z"));
    want(rows.length === 2, arm,
      "a winter is a loss for BOTH seats: expected two rows, got " + JSON.stringify(rows));
    const bySide = {};
    for (const row of rows) bySide[row.side] = row;
    for (const side of ["blue", "red"]) {
      const row = bySide[side] || {};
      want(row.outcome === "loss", arm,
        side + "'s row must be a loss, got " + JSON.stringify(row.outcome));
      want(row.endReason === "nuclear_winter", arm,
        side + "'s row must record the end as nuclear_winter, got " + JSON.stringify(row.endReason));
      want(row.opponent === "human", arm,
        side + "'s opponent must read human, got " + JSON.stringify(row.opponent));
      want(row.rounds === 6, arm, side + "'s row must carry the ending round, got " + JSON.stringify(row.rounds));
      want(row.era === "1986", arm, side + "'s row must carry the era, got " + JSON.stringify(row.era));
    }
    want(bySide.blue && bySide.blue.userKey === "u:ada" && bySide.red && bySide.red.userKey === "u:grace",
      arm, "each seat's row keys its own account: " + JSON.stringify(rows.map((r) => r.userKey)));
    want(outcomeFor(m, "blue") === "loss" && outcomeFor(m, "red") === "loss", arm,
      "outcomeFor must read a loss for both seats, got " + JSON.stringify([outcomeFor(m, "blue"), outcomeFor(m, "red")]));
    want(endReasonOf(m) === "nuclear_winter", arm,
      "endReasonOf must derive the recorded word, got " + JSON.stringify(endReasonOf(m)));
  }

  // ---- D. below the threshold the warning fires but the war cannot end ---------------------------
  {
    const arm = "pb994-winter-warning-below-threshold";
    const { m, result } = drive(RNG, 4);
    want(result.ok === true && !result.error, arm,
      "the 5th detonation was refused: " + JSON.stringify(result.error || null));
    want(detonatedCount(m) === 5, arm, "the strike must reach detonation 5, got " + detonatedCount(m));
    const types = (result.events || []).map((e) => e.type);
    want(types.includes("nuke_warning"), arm,
      "the warning sign appears with each nuke past the warning rung: " + JSON.stringify(types));
    want(!types.includes("nuclear_winter"), arm,
      "below winterFrom the war cannot end on a nuke: " + JSON.stringify(types));
    want(!m.over, arm, "the war must stay live below the threshold, over=" + JSON.stringify(m.over));
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb994 ok: a driven nuclear winter ends the war with no winner, the clock held and the "
    + "winReason carrying the block's own draw - detonated, round, chance and the seeded roll - "
    + "feeds the board as two loss rows recorded as nuclear_winter, and below the threshold the "
    + "warning fires but the war stays live");
}