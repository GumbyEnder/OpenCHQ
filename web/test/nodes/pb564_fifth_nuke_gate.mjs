// Node test for PB-564: the income gate's 25 per cent level is the FIFTH detonation, not the fourth.
//
// SCOPE (PM 13313): coverage only. The port already carries the decoded gate; this arm does not
// change a player-visible byte and adds no arithmetic. The exe's line is decompiled.c:4772
//   if ((uint)(*(int *)0x148c * 5) <= *(uint *)0x1488) { FUN_23aa_0cba(local_1c, local_e << 1); }
// 0x148c is the GLOBAL detonation count and 0x1488 is the side's own rnd(100) roll, so a side is
// paid only when roll >= 5n. The manual's "reduced by 25 per cent or more" (p.30) is the 5n level
// at n = 5; the export has no *0.75 anywhere. Whether the manual describes a guaranteed multiply
// that this build does not contain stays UNVERIFIED - this arm grades only what ships.
//
// What this arm proves that pb233_production.mjs does not: pb233 finds a skipped payday somewhere
// in 800 seeds. This one holds the ROLL FIXED across n and moves only the detonation count, so the
// 4 -> 5 transition is the one variable: the same roll that pays at four detonations is skipped at
// five, and the same roll that pays at five is skipped at six. A gate that started one nuke early
// (M-4) or one nuke late (M-6) would move that transition; web/test/mutants/pb564_fifth_nuke_mutants.py
// makes both go red.

import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules, payEvery } from "../../server/rules.mjs";
import { incomeGateDetail, pay, payoutFor, seedOwners } from "../../server/economy.mjs";
import { incomeSkipPercent } from "../../server/nukes.mjs";
import { logLines } from "../../server/log.mjs";
import { atWar } from "../wartime.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb564_fifth_nuke_gate";

function fail(message) {
  throw new Error(message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// The 1986 wartime payday board pb233_production.mjs uses, unchanged: T-035 (RE-E4) opens 1986 in
// the cold war, where no round runs, so the fixture begins hostilities before pay() can pay.
function fixture({ detonated = 0, seed = 4242 } = {}) {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = Math.max(1, Number(payEvery()) || 1);
  atWar(match);
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  match.capitalSeed = seed;
  if (detonated > 0) match.nukes = { detonated };
  seedOwners(match);
  return match;
}

// One gate read, no cash movement: detail carries the per cent it needed and the roll it drew.
function gate(detonated, seed, side = "blue") {
  return incomeGateDetail(fixture({ detonated, seed }), side);
}

// The seed whose FIRST roll sits in [low, high) and is the SAME at every n in `states`. Same seed,
// same stream: if a change makes the roll depend on the detonation count, this scan finds nothing
// and the arm says so rather than grading a stream it no longer controls.
function seedAtRoll(states, low, high) {
  for (let seed = 1; seed <= 800; seed += 1) {
    const reads = states.map((n) => gate(n, seed));
    const roll = reads[0].roll;
    if (!reads.every((read) => read.roll === roll)) continue;
    if (roll >= low && roll < high) return { seed, roll, reads, states };
  }
  return null;
}

export async function run(ctx) {
  // The shipped config is ARMED; a forced-off config still refuses (PB-233 f, shared helper).
  assertShippedNukesArmed();

  try {
    boardPayload();
  } catch {
    ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
    return;
  }

  // --- 1. no nuke on the board, no gate: no per cent and no draw ------------------------------
  {
    const quiet = gate(0, 36);
    eq("with no detonation the gate is off", quiet.paid, true);
    eq("with no detonation the per cent is 0", quiet.percent, 0);
    eq("with no detonation no roll is drawn", quiet.roll, null);
  }

  // --- 2. THE ARM: one roll, four nukes pays, five nukes cuts --------------------------------
  // Roll 24 is the tightest witness: under the 25 per cent level it is a loss, over the 20 per
  // cent level it is a win. If the cut "landed at the 4th" this transition would sit one nuke early;
  // if it landed at the 6th, the same roll would still be paid at five.
  const atFourFive = seedAtRoll([4, 5, 6], 20, 25);
  must(Boolean(atFourFive), "no seed in 800 draws the same roll in [20,24) at 4, 5 and 6 detonations");
  {
    const { roll, reads } = atFourFive;
    const [four, five, six] = reads;
    eq("the 4th detonation needs 20 per cent", four.percent, 20);
    eq("the same roll at the 4th detonation is paid", four.paid, true);
    must(four.paid === (roll >= four.percent), "the 4-det point must be roll >= 20");
    eq("the 5th detonation needs 25 per cent", five.percent, 25);
    eq("the cut must have landed at 5 detonations", five.paid, false);
    eq("the 5th-nuke read still says which nuke", five.detonated, 5);
    eq("the 6th detonation needs 30 per cent", six.percent, 30);
    eq("the 6th detonation is still cut", six.paid, false);
    must(five.roll === roll && six.roll === roll,
      "the gate moved the draw between n: " + JSON.stringify([four.roll, five.roll, six.roll]));
  }

  // --- 3. the growth side, and the equality edge: roll exactly 25 pays at five, cuts at six ---
  // The exe compares `5n <= roll`, so a roll equal to the level still pays at the 5th nuke and is
  // cut one nuke later, when the level is 30.
  const atFiveSix = seedAtRoll([5, 6], 25, 26);
  must(Boolean(atFiveSix), "no seed in 800 draws the same roll of exactly 25 at 5 and 6 detonations");
  {
    const { roll, reads } = atFiveSix;
    const [five, six] = reads;
    eq("the witness roll is exactly the 25 level", roll, 25);
    eq("the 5th detonation pays the roll equal to its per cent", five.paid, true);
    eq("the 6th detonation cuts that same roll", six.paid, false);
    must(six.percent === 30 && five.percent === 25, "the per cents must be 25 then 30");
  }

  // --- 4. the ladder: 5n per cent, and the 25 level is exactly n = 5 --------------------------
  // 4 -> 20, 5 -> 25, 6 -> 30. The 25 is not a threshold constant anywhere in the port; it is 5 x 5.
  eq("one detonation is 5 per cent", incomeSkipPercent(1), 5);
  eq("four detonations are 20 per cent", incomeSkipPercent(4), 20);
  eq("five detonations are 25 per cent", incomeSkipPercent(5), 25);
  eq("six detonations are 30 per cent", incomeSkipPercent(6), 30);
  eq("the ladder clamps at 100", incomeSkipPercent(20), 100);
  eq("and stays clamped past it", incomeSkipPercent(25), 100);

  // --- 5. cash and the round log, on the same witness seed -----------------------------------
  // The rule is only real if the purse and the sentence move with it. At 4 the side is paid; at 5
  // the same seed skips the side, the event names the per cent and the roll, and the log line says
  // 25 - the level the manual calls out - not the 4th nuke's 20.
  {
    const { seed, roll } = atFourFive;
    const paid4 = fixture({ detonated: 4, seed });
    const before4 = Number(paid4.sides.blue.cash);
    const events4 = pay(paid4);
    const income4 = events4.filter((event) => event.type === "income");
    eq("at 4 detonations both paydays land", income4.length, 2);
    must(Number(paid4.sides.blue.cash) > before4, "at 4 detonations blue's purse did not fill");

    const paid5 = fixture({ detonated: 5, seed });
    const before5 = Number(paid5.sides.blue.cash);
    const events5 = pay(paid5);
    const skips = events5.filter((event) => event.type === "income_skipped" && event.reason === "gate");
    eq("at 5 detonations exactly one payday is cut", skips.length, 1);
    const skip = skips[0];
    eq("the cut side is the one whose roll lost", skip.side, "blue");
    eq("the skip names the 5th nuke", skip.detonated, 5);
    eq("the skip names 25 per cent, not 20", skip.percent, 25);
    eq("the skip carries the roll that lost", skip.roll, roll);
    eq("the skipped payday credited nothing", Number(paid5.sides.blue.cash), before5);
    eq("the other side still paid", events5.filter((event) => event.type === "income").length, 1);
    eq("the skip counts the cities it took", skip.cities, payoutFor(paid5, "blue").cities);

    must(/25 per cent/.test(skip.note), "the note must say 25 per cent: " + skip.note);
    must(/after 5 detonations/.test(skip.note), "the note must say after 5 detonations: " + skip.note);
    must(!/20 per cent/.test(skip.note), "the note must not carry the 4th-nuke level: " + skip.note);

    const lines = logLines(paid5, "blue", [skip], paid5.round) || [];
    const texts = lines.map((entry) => (entry && typeof entry === "object" ? String(entry.text || "") : String(entry)));
    const line = texts.find((entry) => /25 per cent/.test(entry));
    must(Boolean(line), "the round log did not carry the 25 per cent line: " + JSON.stringify(texts));
    must(/5 detonations/.test(line), "the round-log line must say 5 detonations: " + line);
  }

  // --- 6. the same seed at the 6th nuke, at cash level ---------------------------------------
  {
    const { seed } = atFiveSix;
    const paid6 = fixture({ detonated: 6, seed });
    const before = Number(paid6.sides.blue.cash);
    const events = pay(paid6);
    const skip = events.find((event) => event.type === "income_skipped" && event.reason === "gate" && event.side === "blue");
    must(Boolean(skip), "the 6th nuke did not cut the roll that the 5th paid: " + JSON.stringify(events));
    eq("the 6th nuke's cut names 30 per cent", skip.percent, 30);
    eq("the 6th nuke's cut names 6 detonations", skip.detonated, 6);
    eq("the 6th nuke's cut credited nothing", Number(paid6.sides.blue.cash), before);
  }

  // The shipped config must still be the one under test: rules() is cached, so a mutant battery or
  // a sibling node that swapped OPENCHQ_CONFIG would otherwise hand this arm a different 5.
  eq("the per detonation step under test is the shipped 5", Number(rules().nukes.incomeSkipPerDetonation), 5);
  resetRules();
}
