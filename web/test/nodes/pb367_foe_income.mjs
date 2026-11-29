// Node test: PB-367 - the purse's Alternate Function shows the opponent's INCOME, never their cash.
//
// Manual p.27: Monitor Four's alternate function shows the opponent's income ("the opponent's
// available funds are secret"). The 1990 monitor swaps the INCOME leg; the balance it prints is
// always the player's own, and the opponent's purse never leaves the server.
//
// PB-152 built the payload shape. This ticket grades it as a boundary rather than as a promise:
//
//   AC1  forSeat(match, "blue").opponent is EXACTLY { income: { cities, amount } } - not "has no
//        field called cash", but no other key of any name at all - and the red purse value appears
//        nowhere in the blue payload. Mirrored for red. A leak renamed to a neutral key is still a
//        leak, so the arm that can catch it is the exact-shape arm, not a grep for "cash".
//   AC2  the mutant leg (run-mutant-pb367.sh) copies the foe's pool into the payload, which must
//        red THIS pin. The copy is renamed `funds`, so the pin proves it grades the boundary, not a
//        word list.
//   AC3  the readout the chip paints is the opponent's REAL per-round income, for 1942 and 1986.
//        "Real" is counted here from the site table and the config's own per-city rate - the
//        FUN_2dfc_1246 expression (type-4 cities plus every capital after the first), not a second
//        call to the function under test. The two eras pay different red totals (18 vs 10 cities),
//        so one table cannot pass both arms by accident.
//
// What breaks if this is removed: the Alternate Function becomes a second place a player can read a
// number that is supposed to be secret, and a renamed field ships it without any test noticing.

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { payoutFor, seedOwners } from "../../server/economy.mjs";
import { cityIncome } from "../../server/rules.mjs";
import { forSeat } from "../../server/view.mjs";
import { formatBillions, formatWholeBillions, purseSummaryParts } from "../../public/command.mjs";

export const name = "pb367_foe_income";

function fail(message) {
  throw new Error("node test pb367_foe_income: " + message);
}

function eq(label, got, want) {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) fail(label + ": got " + a + ", want " + b);
}

function must(cond, label) {
  if (!cond) fail(label);
}

// A value no other field in the payload could carry by accident. If this number survives to the
// other seat's JSON, the purse was shipped.
const RED_CASH = 987654321;
const BLUE_CASH = 123456789;

// The manual's own arithmetic, counted off the site table: every type-4 city pays, and a side's
// extra capitals (all but the first) pay as cities - FUN_2dfc_1246, the expression sitetype.mjs
// names. `cityIncome()` is the config's per-city rate, so a retune moves both sides of this read.
function realPayday(match, side) {
  let cities = 0;
  let capitals = 0;
  for (const site of match.sites) {
    if (!site || site.owner !== side) continue;
    const type = Number(site.type);
    if (type === 4) cities += 1;
    else if (type === 1 || type === 2) capitals += 1;
  }
  const paying = cities + Math.max(0, capitals - 1);
  return { cities: paying, amount: paying * cityIncome() };
}

// The opponent block is a boundary, so grade its SHAPE: exactly one key, exactly one child shape.
// A field added under any name - `cash`, `pool`, `funds`, `balance` - is the same leak.
function assertOpponentShape(label, opponent, real) {
  must(opponent && typeof opponent === "object", label + ": the seat carries no opponent block");
  eq(label + ": the opponent block has exactly one key", Object.keys(opponent), ["income"]);
  eq(label + ": the income block has exactly cities and amount", Object.keys(opponent.income), ["cities", "amount"]);
  eq(label + ": the opponent's income is the site table's own count",
    opponent.income, { cities: real.cities, amount: real.amount });
}

export async function run() {
  const seen = [];
  for (const era of ["1942", "1986"]) {
    const match = openMatch(era, matchSites(era));
    seedOwners(match);
    // War, not the cold war: the Alternative Function's war readout is a per-round payday, and
    // 1986 opens at peace (PB-245b) where the strip prints the flat tick instead. The readout arm
    // below grades the form the AC names, so the peace branch is stepped over here explicitly
    // rather than by waiting on a clock.
    match.peace = null;
    match.round = 4;

    const redReal = realPayday(match, "red");
    const blueReal = realPayday(match, "blue");
    must(redReal.amount > 0 && blueReal.amount > 0, era + ": a side earns nothing, so the arm proves nothing");

    // The payload is the boundary. Plant a sentinel purse on each side first: the foe's number must
    // not survive the filter under ANY name.
    match.sides.blue.cash = BLUE_CASH;
    match.sides.red.cash = RED_CASH;

    const blue = forSeat(match, "blue");
    const red = forSeat(match, "red");

    assertOpponentShape(era + " blue reads red", blue.opponent, redReal);
    assertOpponentShape(era + " red reads blue", red.opponent, blueReal);

    // The same read as the economy module's payout, so the pin and the server cannot drift: the
    // independent count above is the expectation, this equality is the cross-check.
    eq(era + ": the blue seat's opponent payday is economy.payoutFor(red)",
      blue.opponent.income, (() => { const p = payoutFor(match, "red"); return { cities: p.cities, amount: p.amount }; })());

    // No red purse value anywhere in what blue received - and the mirror.
    const blueWire = JSON.stringify(blue);
    const redWire = JSON.stringify(red);
    must(!blueWire.includes(String(RED_CASH)), era + ": the blue payload carries the red cash figure (" + RED_CASH + ")");
    must(!redWire.includes(String(BLUE_CASH)), era + ": the red payload carries the blue cash figure (" + BLUE_CASH + ")");
    // The foe's cash is the one secret; its OIL is public in the original and rides the seat as
    // `foeOil`, so the block that must stay empty of money is the opponent block, and that is
    // graded by shape above. Here only the two cash field names are excluded from the wire.
    must(!/"cash"\s*:/.test(JSON.stringify(blue.opponent)), era + ": the opponent block names a cash field");
    must(!/"pool"\s*:/.test(JSON.stringify(blue.opponent)), era + ": the opponent block names a pool field");

    // AC3: the readout on the chip. Own leg names the player's payday; the Alternate Function names
    // the opponent's, with the page's own "+foe" marker, in the page's own formatter.
    const own = purseSummaryParts(blue.seat);
    eq(era + ": the own income leg is the player's real payday",
      own.income, " +" + formatBillions(blueReal.amount) + "b/rd");
    eq(era + ": the own cash leg is the player's cash",
      own.cash, formatWholeBillions(BLUE_CASH) + "b");

    const foe = purseSummaryParts(blue.seat, blue.opponent.income);
    eq(era + ": the foe income leg is the opponent's real per-round income",
      foe.income, " +foe " + formatBillions(redReal.amount) + "b/rd");
    eq(era + ": the Alternate Function leaves the balance on the player's own cash",
      foe.cash, own.cash);
    must(!foe.cash.includes(formatWholeBillions(RED_CASH)),
      era + ": the Alternate Function printed a cash leg from the foe's pool");
    must(!foe.income.includes(formatBillions(RED_CASH)),
      era + ": the income leg printed the foe's pool");

    seen.push({ era, redCities: redReal.cities, redAmount: redReal.amount, blueAmount: blueReal.amount });
  }

  // The two eras are different economies, so a single hardcoded expectation cannot green both.
  must(seen[0].redAmount !== seen[1].redAmount,
    "1942 and 1986 pay the opponent the same total, so the two-era arm grades one table twice: " + JSON.stringify(seen));
  eq("1942's opponent payday is the site table's count", seen[0], { era: "1942", redCities: 18, redAmount: 900, blueAmount: 1550 });
  eq("1986's opponent payday is the site table's count", seen[1], { era: "1986", redCities: 10, redAmount: 500, blueAmount: 1550 });
}
