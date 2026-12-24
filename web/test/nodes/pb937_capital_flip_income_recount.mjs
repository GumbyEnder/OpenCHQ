// PB-937: a capital that changes hands must move its income with it, on BOTH sides, through the
// payday - not just sit in a static formula.
//
// Source: PB-937 card seam (b), Manual p.27 ("each of your cities produces 50 million dollars in
// income ... you must conquer cities to gain an economic edge") read against p.23's capture rule
// (the site changes hands when a unit reaches its centre). The paying rule itself is PB-150's
// (FUN_2dfc_1246 @ 2dfc:1246, via sitetype.payingFromCounts): a side pays for count(type 4) cities
// plus every capital after its FIRST - `cities + max(0, capitals - 1)`. PB-150 pins that expression
// STATICALLY (payoutFor over a hand-built room) and pb360 pins a type-4 city capture on the real
// board. Neither pins the DYNAMIC flow this guard grades: a land unit takes an ENEMY CAPITAL, and
// the recount that follows moves the capital between the two sides' tallies, leaves the loser's
// purse unchanged (its capital was the free one), raises the winner's by exactly one paying site
// (the captured capital is its second), and lands in the next payday through the fresh tally.
//
// AC1 survey on base 7cd74290 (economy.mjs / sitetype.mjs line numbers unless named otherwise):
//   The capital bucketing is written THREE times, and the paths are independent:
//     - occupy()'s capture walk (economy.mjs:686) builds `match.incomeSummary`, the tally pay()
//       consumes;
//     - incomeCounts()/addToRow (economy.mjs:748) feeds payoutFor(), the chip/dialog readout, by
//       re-walking match.sites - it does NOT read the occupy tally;
//     - pay()'s fallback walk (economy.mjs:882) re-counts only when no tally is present.
//   The -1 free-capital deduction lives in ONE shared expression, sitetype.payingFromCounts
//   (:88-90), which BOTH incomeCounts (:780) and pay() (:921) call. So the tally walk and the
//   chip walk are two copies of the bucketing that must agree, and the deduction is one expression
//   feeding both. That three-point shape is exactly what this guard pins and what the mutation
//   instrument (web/test/mutants/pb937_capital_flip_income_recount_mutants.py) breaks one point at
//   a time.
//
// WHAT THIS NODE GRADES (each failure names its arm):
//   pb937 arm 1  the flip moves the capital between the two sides' occupy tallies: the loser's
//                capital count drops to 0, the winner's rises to 2, the city counts hold.
//   pb937 arm 2  the chip formula (payoutFor) recounts both sides off the SAME sites: the loser's
//                paying count is unchanged (it lost its free capital), the winner's rises by one
//                (the captured capital is its second, so it pays as a city).
//   pb937 arm 3  the payday consumes the fresh tally and credits the recounted amounts: both sides
//                are paid the recounted millions, the cash lands, and the tally is consumed.
//
// The fixture is a synthetic five-site room (PB-150's `room()` shape), so every count below comes
// from sites this test wrote - no era table, no seedOwners, no board. Blue opens with a capital and
// two cities; Red opens with a capital and one city; a Red infantry standing on Blue's capital takes
// it. Measured on the clean tree at 7cd74290: before the flip Blue pays 2 cities (100) and Red 1
// (50); after it the tally reads blue {cities:2, capitals:0}, red {cities:1, capitals:2}, and the
// next payday pays 100/100.
import { openMatch } from "../../server/match.mjs";
import { atWar } from "../wartime.mjs";
import { occupy, pay, payoutFor } from "../../server/economy.mjs";
import { cityIncome } from "../../server/rules.mjs";

export const name = "pb937_capital_flip_income_recount";

// A synthetic room: no roster, so every count below comes from the sites the test wrote. The round
// is 1 so pay() runs (payEvery is 1, Manual p.27) and the match is at war so the cold-war no-round
// rule does not suppress the payday.
function room(sites) {
  const match = atWar(openMatch("1986", []));
  match.sites = sites;
  match.pieces = [];
  match.round = 1;
  match.over = false;
  match.sides.blue.cash = 0;
  match.sides.red.cash = 0;
  return match;
}

function site(id, type, owner, x, y) {
  const kind = type === 1 || type === 2 ? "capital" : "city";
  return { id, name: `${kind} ${id}`, kind, type, owner, x, y };
}

export async function run(ctx) {
  const { fail } = ctx;
  const perCity = Number(cityIncome());
  let arm = "1";
  const expect = (condition, message) => {
    if (!condition) fail("pb937 arm " + arm + ": " + message);
  };

  // Blue: a capital (free) + two cities. Red: a capital (free) + one city. A Red infantry stands on
  // Blue's capital, so the capture walk flips it and the tally recounts it under Red.
  const blueCap = site(1, 1, "blue", 10, 10);
  const match = room([
    blueCap,
    site(2, 4, "blue", 11, 10),
    site(3, 4, "blue", 12, 10),
    site(4, 2, "red", 20, 20),
    site(5, 4, "red", 21, 20),
  ]);
  match.pieces = [{ id: "r1", side: "red", kind: "infantry", domain: "land", x: 10, y: 10, path: [] }];

  // ---- arm 1: the flip moves the capital between the two sides' occupy tallies -----------------
  occupy(match);
  expect(blueCap.owner === "red",
    "the Red infantry must take Blue's capital: owner is " + JSON.stringify(blueCap.owner));
  const tally = match.incomeSummary || {};
  const blueRow = tally.blue || {};
  const redRow = tally.red || {};
  expect(blueRow.capitals === 0,
    "Blue lost its only capital, so its tally capitals must read 0: got " + JSON.stringify(blueRow.capitals));
  expect(redRow.capitals === 2,
    "Red now holds two capitals (its own + the captured one), so its tally capitals must read 2: got "
      + JSON.stringify(redRow.capitals));
  expect(blueRow.cities === 2,
    "Blue still holds two cities: got " + JSON.stringify(blueRow.cities));
  expect(redRow.cities === 1,
    "Red still holds one city: got " + JSON.stringify(redRow.cities));

  // ---- arm 2: the chip formula recounts both sides off the same sites, with the -1 deduction ---
  arm = "2";
  // Blue lost its FREE capital, so its paying count is unchanged; Red gained a SECOND capital, so
  // its paying count rises by one (the captured capital pays as a city).
  const bluePay = payoutFor(match, "blue");
  const redPay = payoutFor(match, "red");
  expect(bluePay.cities === 2,
    "Blue's paying count must be its two cities (the lost capital was free): got " + JSON.stringify(bluePay.cities));
  expect(bluePay.amount === 2 * perCity,
    "Blue must pay two cities' income: got " + JSON.stringify(bluePay.amount));
  expect(redPay.cities === 2,
    "Red's paying count must be one city + one extra capital: got " + JSON.stringify(redPay.cities));
  expect(redPay.amount === 2 * perCity,
    "Red must pay two paying sites' income: got " + JSON.stringify(redPay.amount));

  // ---- arm 3: the payday consumes the fresh tally and credits the recounted amounts ------------
  arm = "3";
  const events = pay(match);
  const blueEvent = events.find((event) => event && event.type === "income" && event.side === "blue");
  const redEvent = events.find((event) => event && event.type === "income" && event.side === "red");
  expect(Boolean(blueEvent), "Blue must be paid through the tally: " + JSON.stringify(events));
  expect(Boolean(redEvent), "Red must be paid through the tally: " + JSON.stringify(events));
  expect(blueEvent && blueEvent.cities === 2 && blueEvent.amount === 2 * perCity,
    "Blue's payday must credit two cities' income: " + JSON.stringify(blueEvent));
  expect(redEvent && redEvent.cities === 2 && redEvent.amount === 2 * perCity,
    "Red's payday must credit the recounted two paying sites: " + JSON.stringify(redEvent));
  expect(match.sides.blue.cash === 2 * perCity,
    "Blue's cash must land the recounted income: got " + JSON.stringify(match.sides.blue.cash));
  expect(match.sides.red.cash === 2 * perCity,
    "Red's cash must land the recounted income: got " + JSON.stringify(match.sides.red.cash));
  expect(match.incomeSummary === undefined,
    "pay() must consume the tally it credited: incomeSummary is " + JSON.stringify(match.incomeSummary));

  console.log(
    "pb937_capital_flip_income_recount: a captured capital moves its income on both sides - the " +
      "loser's free capital leaves its tally, the winner's second capital pays, and the next payday " +
      "credits the recounted millions through the fresh tally"
  );
}