// PB-403: the capital-list win, read off 1942's own victory list.
//
// The rule already ships (tick.mjs checkWin: every capital in the era's set held by one side), and
// capital_win / pb294_victory / pb303_endgame already pin it from several angles. PB-403 is the
// card that never had a MUTANT: a check that quietly drops one victory city from the loop would
// still read "blue holds every capital" five of six times. This node owns the two arms the card
// names, against the live list the era builds, so the mutant battery next to it has a target:
//
//   (a) blue takes all but one red capitalList city: no win, no end - five of six is not a victory;
//   (b) blue takes every red capitalList city, one capture at a time: the match ends, the winner
//       is blue, and the end screen's own sentence names the capital whose fall decided it.
//
// Neither arm changes a rule. The win-condition manual page is UNVERIFIED (PB-395 DOSBox list);
// the source for the shipped rule is the archive's own capital list per era (capitals.mjs) plus
// tick.mjs checkWin, and this pin grades the port, not the manual.
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { checkWin, tickMatch } from "../../server/tick.mjs";
import { resultNote, resultOf } from "../../server/view.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb403_capital_win";

function fresh(era) {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  match.pieces = [];
  return match;
}

function ownerOf(match, id) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(id));
  return site ? site.owner : undefined;
}

function siteOf(match, id) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(id));
  if (!site) throw new Error("PB-403: the match has no site " + id);
  return site;
}

// One land piece takes one city by standing on it: the same occupy path a real capture uses, with
// no route to walk. Returns the capture event the tick produced.
function take(match, side, id) {
  const site = siteOf(match, id);
  const piece = { id: side + ":probe:" + id, side, domain: "land", kind: null, x: site.x, y: site.y, path: [] };
  const kept = match.pieces;
  match.pieces = [piece];
  const { events } = tickMatch(match);
  match.pieces = kept;
  const capture = (events || []).find((event) => event.type === "capture" && Number(event.site) === Number(id));
  if (!capture) {
    throw new Error("PB-403: standing a " + side + " land piece on " + site.name + " produced no capture: " +
      JSON.stringify((events || []).map((event) => event && event.type)));
  }
  return capture;
}

export async function run(ctx) {
  const { fail } = ctx;
  const era = "1942";

  const match = fresh(era);
  const list = (match.capitalSet && Array.isArray(match.capitalSet.list)) ? match.capitalSet.list : [];
  // The PM's 2026-11-27 baseline: 1942's capital list carries six victory cities. Asserted against
  // the live set the era builds, not a fixture copy of the table.
  if (list.length !== 6) {
    fail("PB-403: 1942's victory list carries " + list.length + " cities, the baseline says 6: " +
      JSON.stringify(list.map((capital) => capital && capital.siteId)));
  }
  const enemy = list.filter((capital) => ownerOf(match, capital.siteId) === "red");
  if (enemy.length !== 3) {
    fail("PB-403: 1942 opens with " + enemy.length + " red-held victory cities, the baseline says 3");
  }
  const last = enemy[enemy.length - 1];

  // ---- (a) all but one: five of six is not a victory ---------------------------------------------
  // The capital held back is the one (b) names decisive, so the two arms cannot pass by taking the
  // same board twice. Blue's own three cities stay blue; only red's are taken.
  const shy = fresh(era);
  for (const capital of enemy) {
    if (Number(capital.siteId) === Number(last.siteId)) continue;
    take(shy, "blue", capital.siteId);
  }
  const redStill = ownerOf(shy, last.siteId);
  if (redStill !== "red") {
    fail("PB-403: the held-back city " + last.name + " reads " + JSON.stringify(redStill) + ", the arm needs it red");
  }
  if (shy.over) fail("PB-403: taking 5 of 1942's 6 victory cities ended the match (" + last.name + " still red)");
  if (shy.winner) fail("PB-403: taking 5 of 6 named a winner: " + JSON.stringify(shy.winner));
  if (checkWin(shy) !== null) fail("PB-403: taking 5 of 6 read " + checkWin(shy) + " (" + last.name + " still red)");
  if (resultOf(shy) !== null) fail("PB-403: an unfinished match carries a result: " + JSON.stringify(resultOf(shy)));

  // ---- (b) every red victory city, one at a time -------------------------------------------------
  const won = fresh(era);
  for (let i = 0; i < enemy.length; i++) {
    const capital = enemy[i];
    take(won, "blue", capital.siteId);
    const isLast = i === enemy.length - 1;
    if (!isLast) {
      if (won.over) {
        fail("PB-403: the match ended before " + last.name + " fell - " + (i + 1) + " of " +
          enemy.length + " red victory cities taken is not a victory");
      }
      if (checkWin(won) !== null) {
        fail("PB-403: " + (i + 1) + " of " + enemy.length + " red victory cities read " + checkWin(won) +
          " - all but one is not a victory");
      }
    }
  }
  if (!won.over) fail("PB-403: blue holds every victory city and the match is not over");
  if (won.winner !== "blue") fail("PB-403: blue holds every victory city, winner reads " + JSON.stringify(won.winner));
  if (!won.winReason || won.winReason.kind !== "capitals") {
    fail("PB-403: no capital reason on the match: " + JSON.stringify(won.winReason));
  }
  if (Number(won.winReason.siteId) !== Number(last.siteId) || won.winReason.name !== last.name) {
    fail("PB-403: the reason names " + JSON.stringify(won.winReason) + ", the last capture took " +
      last.name + " (" + last.siteId + ")");
  }
  const result = resultOf(won);
  if (!result || result.reason !== "capitals") fail("PB-403: the seat result has no capital reason: " + JSON.stringify(result));
  if (!result.lastCapital || result.lastCapital.name !== last.name) {
    fail("PB-403: the result's last capital is " + JSON.stringify(result.lastCapital) + ", not " + last.name);
  }
  const note = resultNote(won);
  if (!/^Blue wins: /.test(note) || note.indexOf(last.name) === -1) {
    fail("PB-403: the end screen reads " + JSON.stringify(note) + ", it must name " + last.name + " and blue");
  }
  if (!/fell at round \d+/.test(note)) fail("PB-403: the end screen does not date the fall: " + JSON.stringify(note));
  const lines = logLines(won, "blue",
    [{ type: "win", side: "blue", site: won.winReason.siteId, name: won.winReason.name, round: won.round }], won.round);
  const winLine = lines.length === 1 ? lines[0].text : "";
  if (lines.length !== 1) fail("PB-403: a capital win produced " + lines.length + " log lines");
  if (winLine.indexOf("you hold every capital (6 of 6)") === -1 || winLine.indexOf(last.name) === -1) {
    fail("PB-403: the winning seat's log reads " + JSON.stringify(winLine) +
      ", it must count 6 of 6 and name " + last.name);
  }
}
