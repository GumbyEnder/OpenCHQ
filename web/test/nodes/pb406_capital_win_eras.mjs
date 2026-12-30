// PB-406: PB-403's capital-list win, extended to the 1986 and 2023 lists.
//
// PB-403 pinned 1942's six-city list. The other two played eras carry their own sets, and neither
// had a pin: 1986 reads FOUR subtype-1/2 rows from the baked table (London, Tokyo, Washington blue;
// Moscow red), and 2023 has no rows at all - its two capitals are ROLLED from the sites each side
// already owns (capitals.mjs rollCapitals), so the 2023 set only exists after economy.seedOwners.
// A win check that quietly dropped one city from either set would still read "blue holds every
// capital" while a capital was still red or neutral - which is the defect this pin exists for.
//
// Per era, the two arms the card names, read off the LIVE list the era builds (never a copy of the
// table in the test):
//   (a) all but one held: blue holds list.length - 1 at the opening and there is no win - not at
//       open, not after the last blue-held capital is touched;
//   (b) all held: taking the remaining red capital ends the match, names blue, and the end screen
//       and the winning seat's log name the capital whose fall decided it, counting N of N.
//
// The mutants that must red this file are one dropped city per era (web/test/mutants/
// pb406_capital_eras_mutants.py): 1986 drops row 63 (Moscow), 2023 drops the second rolled capital.
// Either one makes arm (a) win at the opening, which is exactly the "dropped city" defect.
//
// The win-condition manual page is still UNVERIFIED (PB-395's DOSBox list); this pin grades the
// shipped port rule - capitals.mjs's per-era set and tick.checkWin - not the manual.
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { checkWin, tickMatch } from "../../server/tick.mjs";
import { resultNote, resultOf } from "../../server/view.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb406_capital_win_eras";

// The shipped opening: openMatch then seedOwners, the two calls lobby's `opened()` makes. The
// second one matters for 2023 - its capital set is drawn from owned sites, so before seeding it is
// two neutral capitals that block both sides.
//
// PB-1067: the 2023 draw is pinned. openMatch mints a random per-match seed when none is given
// (PB-486), so the rolled pair - and with it which site the pb406 battery's M-2 mutant drops -
// was a coin flip per run: measured over 40 random runs, site 14 was drawn (always as the red
// capital, it is red-owned in 2023) 5 times; on the other 35 the M-2 mutant was a no-op and the
// row graded FAIL(green). options.seed is the documented pin for a test (match.mjs names the
// lobby and every test as its callers); seed 101 draws 24:blue 14:red, so M-2's site-14 anchor
// is the rolled red capital on every run and the battery grades deterministically. The 1986 list
// is file-sourced and does not read the draw.
const ROLL_SEED = 101;

function fresh(era) {
  const match = openMatch(era, matchSites(era), { seed: ROLL_SEED });
  seedOwners(match);
  match.clock = "running";
  match.pieces = [];
  return match;
}

function holderOf(match, capital) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(capital.siteId));
  if (!site) throw new Error(name + ": the match has no site " + capital.siteId);
  return site.owner === "blue" || site.owner === "red" ? site.owner : null;
}

// One land piece takes one city by standing on it - the occupy path a real capture uses, with no
// route to walk.
function take(match, side, capital) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(capital.siteId));
  if (!site) throw new Error(name + ": the match has no site " + capital.siteId);
  const piece = { id: side + ":probe:" + capital.siteId, side, domain: "land", kind: null, x: site.x, y: site.y, path: [] };
  const kept = match.pieces;
  match.pieces = [piece];
  const { events } = tickMatch(match);
  match.pieces = kept;
  const capture = (events || []).find((event) => event.type === "capture" && Number(event.site) === Number(capital.siteId));
  if (!capture) {
    throw new Error(name + ": standing a " + side + " piece on " + capital.name + " produced no capture: " +
      JSON.stringify((events || []).map((event) => event && event.type)));
  }
  return capture;
}

// What the era's shipped opening must show, per era. `red` is the count of capitals the enemy holds
// at open (the ones arm (b) has to take), `size` the list length. Read from the board in the arm
// itself as well; these are the baselines that make a silent data change visible.
const ERAS = [
  { era: "1986", size: 4, red: 1, source: "file" },
  { era: "2023", size: 2, red: 1, source: "rolled" },
];

export async function run() {
  for (const spec of ERAS) {
    const era = spec.era;
    const match = fresh(era);
    const set = match.capitalSet || {};
    const list = Array.isArray(set.list) ? set.list : [];
    if (list.length !== spec.size) {
      throw new Error(name + ": " + era + "'s capital list carries " + list.length + " cities, the baseline says " +
        spec.size + ": " + JSON.stringify(list.map((capital) => capital.siteId)));
    }
    if (set.source !== spec.source) {
      throw new Error(name + ": " + era + "'s capital list reads source " + JSON.stringify(set.source) +
        ", the baseline says " + spec.source);
    }
    const held = list.map((capital) => ({ capital, side: holderOf(match, capital) }));
    if (held.some((row) => row.side === null)) {
      throw new Error(name + ": " + era + " opens with a neutral capital: " +
        JSON.stringify(held.filter((row) => row.side === null).map((row) => row.capital.name)));
    }
    const red = held.filter((row) => row.side === "red");
    if (red.length !== spec.red) {
      throw new Error(name + ": " + era + " opens with " + red.length + " red-held capitals, the baseline says " + spec.red);
    }
    const blue = held.filter((row) => row.side === "blue");
    if (blue.length !== list.length - spec.red) {
      throw new Error(name + ": " + era + "'s opening holders do not add up: " +
        JSON.stringify(held.map((row) => row.capital.name + "=" + row.side)));
    }

    // ---- (a) all but one held: no win at the opening ------------------------------------------
    if (match.over) throw new Error(name + ": " + era + " opens with the match over");
    if (match.winner) throw new Error(name + ": " + era + " opens with a winner: " + JSON.stringify(match.winner));
    if (checkWin(match) !== null) {
      throw new Error(name + ": " + era + " opens holding " + blue.length + " of " + list.length +
        " and reads " + checkWin(match) + " - all but one is not a victory");
    }
    if (resultOf(match) !== null) throw new Error(name + ": " + era + " opens with a result: " + JSON.stringify(resultOf(match)));

    // ---- (b) every capital held: one capture at a time ----------------------------------------
    // The red capitals are taken in the list's own order; every capture before the last must leave
    // the match running, and the last must name itself as the deciding fall.
    const last = red[red.length - 1];
    for (let i = 0; i < red.length; i++) {
      const capital = red[i].capital;
      take(match, "blue", capital);
      const isLast = i === red.length - 1;
      if (!isLast) {
        if (match.over) throw new Error(name + ": " + era + " ended before " + last.name + " fell");
        if (checkWin(match) !== null) {
          throw new Error(name + ": " + era + " read " + checkWin(match) + " with " + (i + 1) + " of " +
            red.length + " red capitals taken");
        }
      }
    }
    if (!match.over) throw new Error(name + ": " + era + " - blue holds every capital and the match is not over");
    if (match.winner !== "blue") {
      throw new Error(name + ": " + era + " - blue holds every capital, winner reads " + JSON.stringify(match.winner));
    }
    if (!match.winReason || match.winReason.kind !== "capitals") {
      throw new Error(name + ": " + era + " has no capital reason: " + JSON.stringify(match.winReason));
    }
    if (Number(match.winReason.siteId) !== Number(last.capital.siteId) || match.winReason.name !== last.capital.name) {
      throw new Error(name + ": " + era + "'s reason names " + JSON.stringify(match.winReason) +
        ", the last capture took " + last.capital.name + " (" + last.capital.siteId + ")");
    }
    const result = resultOf(match);
    if (!result || result.reason !== "capitals") {
      throw new Error(name + ": " + era + "'s seat result has no capital reason: " + JSON.stringify(result));
    }
    if (!result.lastCapital || result.lastCapital.name !== last.capital.name) {
      throw new Error(name + ": " + era + "'s result names " + JSON.stringify(result.lastCapital) + " as the last capital");
    }
    const note = resultNote(match);
    if (!/^Blue wins: /.test(note) || note.indexOf(last.capital.name) === -1) {
      throw new Error(name + ": " + era + "'s end screen reads " + JSON.stringify(note) + ", it must name " + last.capital.name);
    }
    const lines = logLines(match, "blue",
      [{ type: "win", side: "blue", site: match.winReason.siteId, name: match.winReason.name, round: match.round }], match.round);
    if (lines.length !== 1) throw new Error(name + ": " + era + "'s capital win produced " + lines.length + " log lines");
    const counted = "you hold every capital (" + list.length + " of " + list.length + ")";
    if (lines[0].text.indexOf(counted) === -1 || lines[0].text.indexOf(last.capital.name) === -1) {
      throw new Error(name + ": " + era + "'s winning seat reads " + JSON.stringify(lines[0].text) +
        ", it must count " + list.length + " of " + list.length + " and name " + last.capital.name);
    }
  }
}
