// PB-374 - the six foreign-aid rules of manual p.30-31, one arm per rule.
//
// The manual (chq-manual-layout.txt, the archive's own layout dump):
//   (a) L1206-1209  "It may take more than one use of foreign aid to gain a nation's services - the
//                    more cities it has, the more it will take to sway it."
//   (b) L1211-1212  "Cities within an opponent's home country can never be the target of foreign aid."
//   (c) L1213-1215  "Your opponent can give foreign aid to the same targets you do, thus negating
//                    your efforts..."
//   (d) L1215-1218  "...but only large countries make it known that they have received foreign aid.
//                    You may be able to gain a smaller ally without interference."
//   (e) L1201-1204  "...causing hostile ones to become neutral, or neutral ones to become allied."
//   (f) L1227-1230  "Violating Neutrality: ... If the enemy captures a city within a neutral country,
//                    the remainder of that nation can be swayed to your side with only minimal
//                    foreign aid efforts."
//
// What fails if this node is removed:
//   (a) a three-city nation costs one gift, or the count stops following the config multiplier;
//   (b) a city in the opponent's home country accepts a gift and charges for it;
//   (c) a rival's banked gift survives the other side's gift to the same nation;
//   (d) a two-city nation announces its gift to the other seat (or a four-city one stays silent);
//   (e) the first threshold jumps a hostile nation straight to allied;
//   (f) a nation whose neutrality the other side broke still costs its full city count, or the
//       capturer also gets the discount, or the discount outlives the allied step.
//   (r1-flip) a city the enemy took BY FORCE is unseated by a hostile aid step; (r1-sway-back) the
//       cities aid unseated are not marked, so the other side cannot sway them back; (r1-zero-move)
//       a step that moves nothing is charged and announces a nation that did not move;
//       (r1-recapture) a force re-capture keeps a stale "aid" mark; (r1-save) the class ledger is lost
//       by the room save; (r1-aftermath) the switch leaves a city it unseated marked, so aid can
//       never reach it. One arm per assertion (frodo 10888 §3, PM 10902).
//
// Thresholds the manual does not print are config and labelled: `loyalty.giftsPerCity` and the
// one-for-one cancel (PB-228), the 4-city announce cut (PB-236), and `loyalty.swayGifts` (PB-374,
// "(f)"). Every one of them is UNVERIFIED / a PORT DECISION in `loyalty.note` + `sources.loyalty`,
// and the arms below read the shipped numbers instead of restating them as decoded values.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { openMatch } from "../../server/match.mjs";
import { configPath, resetRules, rules } from "../../server/rules.mjs";
import {
  AID_HOME_COUNTRY, AID_OWN_CITY, AID_ALREADY_ALLIED, AID_FORCE_HELD, aidGiftsNeeded, aidNote, counterAid, giftsNeeded, giftsPerCity, kitBriefing, nationOf, nationStanding, nationSway,
  siteProvenance, siteSwayable, stepNation, swayGifts, targetableCities, useTool,
} from "../../server/late.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { switchCities } from "../../server/aftermath.mjs";
import { logLines } from "../../server/log.mjs";
import { occupy } from "../../server/economy.mjs";

export const name = "pb374_aid_rules";

const ANNOUNCE = /reports receiving foreign aid/;

function fail(message) {
  throw new Error(message);
}
function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": expected " + b + ", got " + a);
}
function must(ok, message) {
  if (!ok) fail(message);
}

// One board that exercises every arm at once:
//   USA (0)      Washington, blue's capital.
//   Iraq (37)    Moscow (red's capital) and Leningrad - the opponent's HOME country, two cities.
//   USSR (1)     three red cities: the ordinary staged campaign.
//   China (12)   two NEUTRAL cities: the nation whose neutrality gets broken in (f).
//   Japan (14)   four neutral cities: at the announce cut, so (d) has a large nation.
//   Cuba (31)    one red city, in a nation of its own (a one-city nation's arithmetic).
// PB-486: a fresh match now draws its OWN seed (the era string was the old stream), so a fixture
// that grades a roll has to pin one or (r1-aftermath) reads a different rotation on every run. The
// seed is this node's, not a decode: it is the value whose first ->enemy row is a neutral-nation
// city, the case (r1-aftermath) names. (The arm reads `given[0]`, so a seed whose first row is an
// already-red nation grades a different path - the fixture's ordering, not the rule.)
function fresh() {
  const match = openMatch("1986", [], { seed: "pb374-aid-rules-1" });
  match.clock = "running";
  match.sides.blue.cash = 500000;
  match.sides.red.cash = 500000;
  match.pieces = [];
  const city = (id, name2, x, y, owner, country) => ({
    id, name: name2, x, y, kind: "city", owner, country_id: country,
  });
  match.sites = [
    city(10, "Washington", 80, 40, "blue", 0),
    city(90, "Moscow", 183, 25, "red", 37),
    city(92, "Leningrad", 176, 44, "red", 37),
    city(12, "Kiev", 180, 22, "red", 1),
    city(14, "Minsk", 190, 30, "red", 1),
    city(16, "Kharkov", 186, 36, "red", 1),
    city(30, "Beijing", 220, 50, null, 12),
    city(32, "Shanghai", 224, 58, null, 12),
    city(40, "Tokyo", 250, 10, null, 14),
    city(42, "Osaka", 254, 16, null, 14),
    city(44, "Kyoto", 258, 22, null, 14),
    city(46, "Nagoya", 250, 28, null, 14),
    city(20, "Havana", 60, 80, "red", 31),
    { id: 95, name: "Open Sea", x: 40, y: 100, kind: "water", owner: null },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 183, y: 25 } };
  match.capitalSet = {
    era: "1986",
    source: "file",
    list: [
      { siteId: 10, name: "Washington", x: 80, y: 40, owner: "blue" },
      { siteId: 90, name: "Moscow", x: 183, y: 25, owner: "red" },
    ],
    missing: [],
  };
  match.round = 4;
  return match;
}

const ownerOf = (match, id) => (match.sites.find((site) => site.id === id) || {}).owner;
const owners = (match, ids) => ids.map((id) => id + ":" + String(ownerOf(match, id))).join(",");
const aidOf = (answer) => (answer.events || []).find((row) => row.type === "aid") || null;
const nationOfId = (match, id) => nationOf(match, match.sites.find((site) => site.id === id));

// A ground piece of `side` standing on a cell; occupy() is the production capture path.
function groundPiece(id, side, x, y) {
  return { id, side, kind: "infantry", x, y, domain: "land", path: [], pace: 1, strength: 100 };
}

export async function run() {

  // ---- 0. the shipped thresholds, and the label every one of them carries -------------------
  {
    const loyalty = rules().loyalty || {};
    must(Number.isInteger(giftsPerCity()) && giftsPerCity() >= 1,
      "(0) config loyalty.giftsPerCity is not an integer >= 1: " + giftsPerCity());
    must(Number.isInteger(swayGifts()) && swayGifts() >= 1,
      "(0) config loyalty.swayGifts is not an integer >= 1: " + swayGifts());
    must(Number(loyalty.announceFromCities) >= 1, "(0) config loyalty.announceFromCities is missing");
    const note = String(loyalty.note || "");
    must(/STAND-?IN/i.test(note), "(0) loyalty.note does not label its stand-ins");
    must(/swayGifts/.test(note), "(0) loyalty.note does not name the PB-374 key swayGifts");
    must(/p\.31/.test(note), "(0) loyalty.note does not cite manual p.31 for the neutrality rule");
    must(/minimal foreign aid efforts/i.test(note),
      "(0) loyalty.note does not quote the manual's 'minimal foreign aid efforts' sentence");
    const sources = (rules().sources || {}).loyalty || "";
    must(/swayGifts/.test(sources) && /UNVERIFIED/i.test(sources),
      "(0) config sources.loyalty does not carry the swayGifts UNVERIFIED label");
    // The manual prints no count for "minimal", so the shipped value must stay a small reading of
    // it; a silent drift to 3+ would be a new rule nobody measured.
    eq("(0) the shipped minimal-effort price per step", swayGifts(), 1);
  }

  // ---- (a) more cities, more gifts, and the multiplier is config ----------------------------
  {
    const match = fresh();
    const ussr = nationOfId(match, 14);
    eq("(a) USSR's city count", ussr.cities.length, 3);
    eq("(a) gifts needed for a three-city nation", giftsNeeded(match, ussr, "blue"), 3 * giftsPerCity());
    const one = nationOfId(match, 20);
    eq("(a) gifts needed for a one-city nation", giftsNeeded(match, one, "blue"), 1 * giftsPerCity());
    const first = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    must(Boolean(first), "(a) the first gift to a three-city nation produced no aid event");
    eq("(a) the first gift's threshold", first.needed, 3 * giftsPerCity());
    eq("(a) the first gift banks, it does not turn", first.turned, null);
    eq("(a) the nation still belongs to the other side after one gift",
      owners(match, [12, 14, 16]), "12:red,14:red,16:red");
  }

  // ---- (b) the opponent's home country is closed whatever the city's owner -------------------
  {
    const match = fresh();
    const cash0 = match.sides.blue.cash;
    for (const cell of [{ x: 183, y: 25 }, { x: 176, y: 44 }]) {
      const answer = useTool(match, "blue", "aid", cell);
      eq("(b) aid into the opponent's home country is refused", answer.error, AID_HOME_COUNTRY);
    }
    eq("(b) two refused gifts charged nothing", match.sides.blue.cash, cash0);
    eq("(b) a refused gift banked nothing", match.aid, undefined);
    // The control: the same payer, a nation that is NOT red's home country, is accepted.
    const control = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    must(Boolean(control), "(b) the control gift outside the home country was refused");
  }

  // ---- (c) the other side's gift cancels one of yours, and yours cancels theirs --------------
  {
    const match = fresh();
    // Both gifts go into the same NEUTRAL nation (China, two cities): a city you already own is
    // refused, so a red-held city cannot bank a red gift.
    const redFirst = aidOf(useTool(match, "red", "aid", { x: 220, y: 50 }));
    must(Boolean(redFirst), "(c) red's first gift produced no aid event");
    eq("(c) red's first gift banks", redFirst.turned, null);
    eq("(c) red's bank in China", match.aid.red["12"], 1);
    const blueReply = aidOf(useTool(match, "blue", "aid", { x: 224, y: 58 }));
    must(Boolean(blueReply), "(c) blue's counter gift produced no aid event");
    eq("(c) blue's gift cancels one banked gift", blueReply.cancelled, 1);
    eq("(c) the side whose gift was cancelled", blueReply.cancelledSide, "red");
    eq("(c) red's bank after the cancel", match.aid.red["12"], 0);
    eq("(c) blue's own gift still banks", blueReply.gifts, 1);
    eq("(c) the cancel moves no city", owners(match, [30, 32]), "30:null,32:null");
    must(/cancels one the other side had banked/.test(String(blueReply.note)),
      "(c) the sentence does not carry the cancel: " + blueReply.note);
    // The other direction: red answers blue, and it is blue's bank that drops.
    const redAgain = aidOf(useTool(match, "red", "aid", { x: 220, y: 50 }));
    eq("(c) red's answer cancels blue's banked gift", redAgain.cancelledSide, "blue");
    eq("(c) blue's bank after red's answer", match.aid.blue["12"], 0);
    eq("(c) the shipped counter-aid switch", counterAid(), true);
  }

  // ---- (d) only a large nation makes its gift known to the other seat ------------------------
  {
    const match = fresh();
    // Fog is not the rule under test, so the reading seat has a piece beside both cities.
    const big = useTool(match, "blue", "aid", { x: 250, y: 10 }); // Japan, 4 cities (the cut)
    must(big.ok === true, "(d) the gift to the large nation was refused: " + JSON.stringify(big));
    match.pieces.push(groundPiece("watch-red-1", "red", 251, 10));
    let redLines = logLines(match, "red", big.events, match.round).map((row) => String(row.text));
    eq("(d) a four-city nation announces its gift to the other seat",
      redLines.filter((line) => ANNOUNCE.test(line)).length, 1);
    must(redLines.some((line) => /Japan/.test(line) && ANNOUNCE.test(line)),
      "(d) the announcement does not name Japan: " + JSON.stringify(redLines));

    const small = useTool(match, "blue", "aid", { x: 220, y: 50 }); // China, 2 cities
    must(small.ok === true, "(d) the gift to the small nation was refused: " + JSON.stringify(small));
    match.pieces.push(groundPiece("watch-red-2", "red", 221, 50));
    redLines = logLines(match, "red", small.events, match.round).map((row) => String(row.text));
    eq("(d) a two-city nation stays silent to the other seat",
      redLines.filter((line) => ANNOUNCE.test(line) || /aid reached/.test(line)).length, 0);
    // And the payer still reads their own gift in both cases.
    must(logLines(match, "blue", small.events, match.round).some((row) => /^aid reached /.test(String(row.text))),
      "(d) the payer lost their own aid line");
  }

  // ---- (e) hostile -> neutral -> allied, one step per threshold ------------------------------
  {
    const match = fresh();
    const step1 = aidOf(useTool(match, "blue", "aid", { x: 180, y: 22 }));
    const step2 = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    eq("(e) a gift under the threshold does not turn the nation", [step1.turned, step2.turned], [null, null]);
    eq("(e) the nation is untouched before its threshold", owners(match, [12, 14, 16]), "12:red,14:red,16:red");
    const step3 = aidOf(useTool(match, "blue", "aid", { x: 186, y: 36 }));
    eq("(e) the first threshold is the NEUTRAL step", step3.turned, "neutral");
    eq("(e) the neutral step leaves every city unowned", owners(match, [12, 14, 16]), "12:null,14:null,16:null");
    // PM 10873 §6: `cities=` is the number that MOVED - here all three did - never the raw nation.
    eq("(e) the neutral event's cities= is the moved count", [step3.cities, step3.nationCities], [3, 3]);
    eq("(e) the neutral sentence is the whole-nation one when every city moved", step3.note,
      "Foreign aid to Kharkov: USSR has gone neutral.");
    for (let gift = 0; gift < 2; gift += 1) {
      const banked = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
      eq("(e) a gift under the second threshold does not ally", banked.turned, null);
    }
    const step4 = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    eq("(e) the second threshold is the ALLIED step", step4.turned, "allied");
    eq("(e) the allied step brings the whole nation at once", owners(match, [12, 14, 16]), "12:blue,14:blue,16:blue");
    // The sentence for a step that moved EVERY city still names the whole nation; the remainder
    // wording is for the shape that moved a part (PM 10873 §5/§6).
    eq("(e) the whole-nation sentence is unchanged when every city moved", step4.note,
      "Foreign aid to Minsk: USSR has come over to your side.");
  }

  // ---- PB-383: the banked line says what is BANKED and what REMAINS (PM 11057) ----------------
  // "1 of 3 gifts from turning" read as ONE GIFT LEFT when one had been BANKED. Same ladder the (e)
  // arm walks, one arm per question so a defect names the number it broke:
  //   (b1-banked)    the note stops saying how many gifts are banked;
  //   (b2-remaining) the "more to turn" number stops being needed - banked;
  //   (b3-final)     the step that brings the nation over prints a banked count instead of "come
  //                  over", so the ladder never states its outcome.
  {
    const match = fresh();
    const ladder = [
      useTool(match, "blue", "aid", { x: 180, y: 22 }), // gift 1, hostile step
      useTool(match, "blue", "aid", { x: 190, y: 30 }), // gift 2, hostile step
      useTool(match, "blue", "aid", { x: 186, y: 36 }), // gift 3, turns the nation neutral
      useTool(match, "blue", "aid", { x: 190, y: 30 }), // gift 4, allied step
      useTool(match, "blue", "aid", { x: 190, y: 30 }), // gift 5, allied step
      useTool(match, "blue", "aid", { x: 190, y: 30 }), // gift 6, turns the nation allied
    ].map(aidOf);
    eq("(b1-banked) the ladder is the same two three-gift steps as (e)", ladder.map((row) => row && row.turned),
      [null, null, "neutral", null, null, "allied"]);
    // Two banked gifts per step: 1 of 3 then 2 of 3, and the other number is 2 then 1.
    const rungs = [
      ["gift 1 (hostile)", ladder[0], 1, 2],
      ["gift 2 (hostile)", ladder[1], 2, 1],
      ["gift 4 (neutral)", ladder[3], 1, 2],
      ["gift 5 (neutral)", ladder[4], 2, 1],
    ];
    for (const [where, row, banked, left] of rungs) {
      const note = String(row && row.note);
      must(new RegExp("has " + banked + " of 3 gifts banked").test(note),
        "(b1-banked) " + where + " does not say how many gifts are banked: " + note);
      must(!/from turning|this gift is banked/.test(note),
        "(b1-banked) " + where + " still carries the old one-number wording: " + note);
      must(new RegExp("; " + left + " more to turn\\.").test(note),
        "(b2-remaining) " + where + " does not say how many gifts remain: " + note);
    }
    eq("(b3-final) the step that brings the nation over says so", ladder[5] && ladder[5].note,
      "Foreign aid to Minsk: USSR has come over to your side.");
    must(!/gifts banked/.test(String(ladder[5] && ladder[5].note)),
      "(b3-final) the final step printed a banked count: " + (ladder[5] && ladder[5].note));
  }

  // ---- PM 10873 §6: the words and `cities=` agree with what MOVED -----------------------------
  // Reachable shape first: the hostile -> neutral step on the three-red-city USSR moves all three,
  // and the copy arm below pins the guarded wording §6 asked for ("remaining cities ...") on the
  // producer itself. The neutral-with-a-payer-foothold state cannot be reached under §3's standing
  // rule (a targetable set with the payer's city in it reads neutral, not hostile), so that branch is
  // graded as copy, not as a board state - the defect M-m puts back is a wrong sentence, and a
  // sentence is what the arm reads.
  {
    const nation = { country: 1, cities: [{ id: 12 }, { id: 14 }, { id: 16 }] };
    const neutralPart = aidNote("Minsk", nation, "neutral", 0, 3, false, false, 1, 2);
    must(/remaining cities are neutral now/.test(neutralPart),
      "(g) §6 the guarded neutral sentence does not name only the remainder: " + neutralPart);
    must(!/has gone neutral/.test(neutralPart),
      "(g) §6 the guarded neutral sentence claims the whole nation while the payer holds a city: " + neutralPart);
    const alliedPart = aidNote("Minsk", nation, "allied", 0, 2, false, false, 1, 2);
    must(/remaining cities have come over/.test(alliedPart) && !/has come over to your side/.test(alliedPart),
      "(g) §6 the guarded allied sentence does not name the remainder: " + alliedPart);
    eq("(g) §6 a whole-nation allied step keeps its sentence",
      aidNote("Minsk", nation, "allied", 0, 3, false, false, 0, 3),
      "Foreign aid to Minsk: USSR has come over to your side.");
  }

  // ---- (g) PB-374 H1/H2/H3: ONE list, THREE consumers ---------------------------------------
  // The gate's shape: targetableCities feeds the price, the standing and the step. The three holes
  // frodo measured on f418b69 are arms here, not prose:
  //   H1 the home set is the DECLARATION (capitalSet rows), so taking the enemy's capital does not
  //      open its home country to aid;
  //   H2 a nation the payer half-holds reads neutral (no enemy in it), so the allied step is
  //      reachable - the old "every city unheld" test made it hostile forever;
  //   H3 the ordinary price counts the reachable list, not the raw nation.
  {
    // H1: blue takes red's declared capital. The country is still red's home.
    const taken = fresh();
    taken.pieces = [groundPiece("blue:inf:moscow", "blue", 183, 25)];
    const captures = occupy(taken);
    must(captures.some((row) => row.type === "capture" && row.site === 90),
      "(g) H1: the blue piece did not capture Moscow");
    eq("(g) H1: the board now holds red's capital", ownerOf(taken, 90), "blue");
    const cash0 = taken.sides.blue.cash;
    const refused = useTool(taken, "blue", "aid", { x: 176, y: 44 }); // Leningrad, same country
    eq("(g) H1: the home country is still closed after its capital changed hands",
      refused.error, AID_HOME_COUNTRY);
    eq("(g) H1: the refused gift charged nothing", taken.sides.blue.cash, cash0);
    const redHome = nationOfId(taken, 90);
    eq("(g) H1: the declared home country has no targetable city for the enemy",
      targetableCities(taken, redHome, "blue").length, 0);

    // H2: the standing is computed over the remainder - targetable cities NOT held by the enemy -
    // so (f) can reach allied, and a payer's own foothold no longer freezes the nation at hostile.
    const payerFoot = fresh();
    // A city the payer already holds, set directly: this arm is about the STANDING over a
    // half-held nation, not about the capture path (a capture would add a sway record and mix
    // the (f) price into the arm).
    payerFoot.sites.find((site) => site.id === 30).owner = "blue";
    eq("(g) H2: blue holds Beijing", ownerOf(payerFoot, 30), "blue");
    const china = nationOfId(payerFoot, 32);
    eq("(g) H2: a nation the payer half-holds, with no enemy in it, reads neutral",
      nationStanding(payerFoot, china, "blue"), "neutral");
    const g1 = aidOf(useTool(payerFoot, "blue", "aid", { x: 224, y: 58 }));
    must(Boolean(g1), "(g) H2: the first gift was refused: " + JSON.stringify(g1));
    eq("(g) H2: the event's threshold is giftsNeeded on the same list", g1.needed, giftsNeeded(payerFoot, china, "blue"));
    eq("(g) H2: the first gift banks", g1.turned, null);
    eq("(g) H2: the event's cities count is what moved", g1.cities, 0);
    const g2 = aidOf(useTool(payerFoot, "blue", "aid", { x: 224, y: 58 }));
    eq("(g) H2: the second gift allies the remainder", g2.turned, "allied");
    eq("(g) H2: the remainder comes over", owners(payerFoot, [30, 32]), "30:blue,32:blue");
    eq("(g) H2: the allied step ends the standing at allied", nationStanding(payerFoot, china, "blue"), "allied");

    // H2/(f): the enemy holds the foothold and the payer holds none. Standing already reads neutral
    // (the enemy's city is outside the remainder), so the sway price buys the allied step directly.
    const foeFoot = fresh();
    foeFoot.pieces = [groundPiece("red:inf:beijing", "red", 220, 50)];
    occupy(foeFoot);
    const chinaFoe = nationOfId(foeFoot, 32);
    eq("(g) H2: the enemy's captured foothold is outside the remainder, so the payer is not hostile",
      nationStanding(foeFoot, chinaFoe, "blue"), "neutral");
    eq("(g) H2: the targetable price still counts the whole reachable nation",
      giftsNeeded(foeFoot, chinaFoe, "blue"), 2 * giftsPerCity());

    // H3: the count scales on the targetable list.
    const allHomeEarly = fresh();
    allHomeEarly.capitalSet.list.push({ siteId: 30, name: "Beijing", x: 220, y: 50, owner: "blue" });
    allHomeEarly.capitalSet.list.push({ siteId: 32, name: "Shanghai", x: 224, y: 58, owner: "blue" });
    const chinaHome = nationOfId(allHomeEarly, 32);
    eq("(g) H3: every reachable city is home ground", targetableCities(allHomeEarly, chinaHome, "red").length, 0);
    eq("(g) H3: an all-home nation's count is the smallest one-gift price, never zero",
      giftsNeeded(allHomeEarly, chinaHome, "red"), 1 * giftsPerCity());
    eq("(g) (i) an empty targetable set does not read allied by vacuity",
      nationStanding(allHomeEarly, chinaHome, "red"), "hostile");
    eq("(g) H3: aid refuses the city in the enemy's declared home",
      useTool(allHomeEarly, "red", "aid", { x: 220, y: 50 }).error, AID_HOME_COUNTRY);
    const nothingMoved = stepNation(allHomeEarly, chinaHome, "red", "neutral");
    eq("(g) (i) a step cannot move home ground", owners(allHomeEarly, [30, 32]), "30:null,32:null");
    eq("(g) (i) the step reports no movement", nothingMoved, 0);
  }

  // ---- PM 10873 §5: the enemy foothold is not aid's, so an allied nation takes no gift ----------
  // Standing is read over the cities the enemy does NOT hold (§3), so a nation whose every reachable
  // city is the payer's reads allied while the enemy still holds a foothold. The only pick left is
  // that foothold; aid must refuse it above the charge, because the step would move nothing.
  {
    const match = fresh();
    match.sites.find((site) => site.id === 14).owner = "blue";
    match.sites.find((site) => site.id === 16).owner = "blue";
    const cash0 = match.sides.blue.cash;
    const answer = useTool(match, "blue", "aid", { x: 180, y: 22 }); // Kiev, still red
    eq("(g) §5 an allied nation's enemy foothold is refused", answer.error, AID_ALREADY_ALLIED);
    eq("(g) §5 the refusal charged nothing", match.sides.blue.cash, cash0);
    eq("(g) §5 the foothold stayed the enemy's", owners(match, [12, 14, 16]), "12:red,14:blue,16:blue");
    eq("(g) §5 the refusal banked nothing", match.aid, undefined);
  }

  // ---- (f) a broken neutrality makes the remainder cheap (manual p.31) -----------------------
  {
    // Red takes Beijing, the first foothold in a country that was entirely neutral.
    const match = fresh();
    match.pieces = [groundPiece("red:inf:1", "red", 220, 50)];
    const events = occupy(match);
    must(events.some((row) => row.type === "capture" && row.site === 30),
      "(f) the capture of Beijing produced no capture event");
    eq("(f) Beijing now belongs to red", ownerOf(match, 30), "red");
    const record = match.nationSway && match.nationSway["12"];
    must(Boolean(record), "(f) the capture of a city in a neutral country wrote no sway record");
    eq("(f) the sway record names the side that broke the neutrality", record.by, "red");

    const china = nationOfId(match, 32);
    eq("(f) the ordinary price of a two-city nation", giftsNeeded(match, china, "blue"), 2 * giftsPerCity());
    eq("(f) blue's price for the broken nation", aidGiftsNeeded(match, china, "blue"), swayGifts());
    eq("(f) the capturer pays the ordinary price", aidGiftsNeeded(match, china, "red"), giftsNeeded(match, china, "red"));
    eq("(f) nationSway reads the record for the enemy of the capturer", nationSway(match, china, "blue").by, "red");
    eq("(f) nationSway is null for the capturer", nationSway(match, china, "red"), null);

    const gift1 = aidOf(useTool(match, "blue", "aid", { x: 224, y: 58 }));
    must(Boolean(gift1), "(f) blue's first gift into the broken nation was refused");
    eq("(f) the discounted threshold is in the event", gift1.needed, swayGifts());
    eq("(f) the event says the price came from the broken neutrality", gift1.sway, true);
    eq("(f) the event names who broke it", gift1.swayBy, "red");
    // PM 10873 §5: the switch moves only the remainder (p.31 L1228) - the city the enemy captured
    // stays theirs - and §6: `cities` reports what actually moved, not the nation's size.
    eq("(f) one discounted gift brings the REMAINDER over", gift1.turned, "allied");
    eq("(f) the neutral step is not needed for a remainder that has no enemy in it", gift1.stance, "neutral");
    eq("(f) the event's cities count is the one city that moved", gift1.cities, 1);
    eq("(f) the enemy's captured foothold stays theirs, the remainder comes over",
      owners(match, [30, 32]), "30:red,32:blue");
    must(/neutrality was broken/.test(String(gift1.note)),
      "(f) the sentence does not say why the count is small: " + gift1.note);
    must(!/has gone neutral/.test(String(gift1.note)),
      "(f) the sentence claims a whole-nation neutral step the remainder never took: " + gift1.note);
    // PM 10873 §5/§6: Beijing stays red, so the allied sentence names the remainder that actually
    // moved - never "the nation has come over" while the captured foothold is still the enemy's.
    must(/remaining cities have come over/.test(String(gift1.note)),
      "(f) the allied sentence does not name the remainder: " + gift1.note);
    must(!/has come over to your side/.test(String(gift1.note)),
      "(f) the allied sentence claims the whole nation while the enemy holds its foothold: " + gift1.note);
    must(!(match.nationSway && match.nationSway["12"]),
      "(f) the discount outlived the allied step: " + JSON.stringify(match.nationSway));
    // The foothold is not aid's to take: picking it now is refused as an own-city pick for red and
    // as nothing-to-sway for blue (the remainder is already ours).
    eq("(f) the remainder is ours, so there is no second pick at Shanghai",
      useTool(match, "blue", "aid", { x: 224, y: 58 }).error, AID_OWN_CITY);

    // The control: a capture of a city whose country ALREADY had a side in it writes no record.
    const held = fresh();
    held.pieces = [groundPiece("blue:inf:1", "blue", 180, 22)]; // Kiev, in red-held USSR
    occupy(held);
    eq("(f) a capture inside a country that was not neutral writes no record",
      held.nationSway, undefined);
    // And a one-city country's pseudo-nation (no country_id) cannot sway either.
    const lonely = fresh();
    lonely.sites = [{ id: 70, name: "Nowhere", kind: "city", x: 100, y: 60, owner: null }];
    lonely.capitals = {};
    lonely.capitalSet = { era: "1986", source: "file", list: [], missing: [] };
    lonely.pieces = [groundPiece("red:inf:9", "red", 100, 60)];
    occupy(lonely);
    const nowhere = nationOf(lonely, lonely.sites[0]);
    eq("(f) a country-less city has no sway price", aidGiftsNeeded(lonely, nowhere, "red"), giftsNeeded(lonely, nowhere, "red"));
  }

  // ---- the multiplier swap: (a) and (f) both follow the config ------------------------------
  {
    const shipped = JSON.parse(readFileSync(configPath(), "utf8"));
    const custom = JSON.parse(JSON.stringify(shipped));
    custom.loyalty.giftsPerCity = 2;
    custom.loyalty.swayGifts = 2;
    const dir = mkdtempSync(path.join(tmpdir(), "pb374-swap-"));
    const file = path.join(dir, "game.json");
    writeFileSync(file, JSON.stringify(custom, null, 2));
    const previous = process.env.OPENCHQ_CONFIG;
    process.env.OPENCHQ_CONFIG = file;
    resetRules();
    try {
      const swapped = fresh();
      eq("(a) the configured multiplier is read, not a constant", giftsNeeded(swapped, nationOfId(swapped, 14), "blue"), 6);
      eq("(f) the configured minimal price is read, not a constant", swayGifts(), 2);
      const match = fresh();
      match.pieces = [groundPiece("red:inf:2", "red", 220, 50)];
      occupy(match);
      eq("(f) the discount follows the config too", aidGiftsNeeded(match, nationOfId(match, 32), "blue"), 2);
    } finally {
      if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
      else process.env.OPENCHQ_CONFIG = previous;
      resetRules();
    }
  }

  // ---- R1 (PM 10877 rider + the 10881 ruling): force is never swayable, aid or opening is ------
  // "Hostile unseats the enemy from reachable cities" applies only to cities that came over through
  // aid or alliance. A city the enemy took BY FORCE stays theirs at every step (PORT DECISION from
  // p.31 L1228 "the remainder of that nation" and the (f) foothold, UNVERIFIED; p.30 "Garrison its
  // cities quickly to avoid this" is the garrison reading this build does NOT decide - PB-379). The
  // three provenance classes PM 10881 adopted are: opening-held (era table) swayable, aid-acquired
  // swayable, force-captured never swayable. The class is a MATCH-level ledger keyed by site id,
  // because packMatch folds `sites` into owner lists and a per-site marker does not survive a save.
  //
  // Arm labels are frodo 10888 §3, adopted by PM 10902: every R1 assertion carries its own (r1-*)
  // arm - (r1-flip), (r1-sway-back), (r1-zero-move), (r1-recapture), (r1-save), (r1-aftermath) - so
  // an R1 mutant reds on the arm it targets instead of on one blanket (R1) label. The LEDGER VALUES
  // are unchanged ("aid" | "force", as gated on b7f92ae): this ticket relabels assertions only.
  {
    // (r1-flip) the mixed flip: a force-retaken city is skipped, the opening-held ones are unseated.
    const match = fresh();
    // Blue takes Kiev by force, then red retakes it: one change of hands each way, both by occupy().
    match.pieces = [groundPiece("blue:inf:kiev", "blue", 180, 22)];
    occupy(match);
    eq("(r1-flip) the first force capture moves Kiev", ownerOf(match, 12), "blue");
    eq("(r1-flip) occupy() marks a city taken in play by force",
      siteProvenance(match, match.sites.find((site) => site.id === 12)), "force");
    match.pieces = [groundPiece("red:inf:kiev", "red", 180, 22)];
    occupy(match);
    eq("(r1-flip) the force re-capture restores Kiev to red", ownerOf(match, 12), "red");
    eq("(r1-flip) the force re-capture re-sets the class",
      siteProvenance(match, match.sites.find((site) => site.id === 12)), "force");
    // Two banked gifts, then the hostile step: USSR is all red, and Kiev is force-held.
    aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    const flip = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    must(Boolean(flip), "(r1-flip) the third gift produced no aid event");
    eq("(r1-flip) the hostile step still takes the nation to neutral", flip.turned, "neutral");
    eq("(r1-flip) the hostile step counts only the cities it moved", flip.cities, 2);
    eq("(r1-flip) the force-held city stays red while the swayed ones go neutral",
      owners(match, [12, 14, 16]), "12:red,14:null,16:null");
    must(/remaining cities are neutral now/.test(String(flip.note)),
      "(r1-flip) the sentence claims the whole nation went neutral while a force-held city stays red: " + flip.note);

    // (r1-sway-back) class 2 on BOTH step directions (frodo 10886 §2, 10888 §1b): the cities the
    // hostile step left unowned came over through aid, so p.30 L990 hands the other side the
    // sway-back. Red's allied step takes them; the force-held city is never in reach.
    eq("(r1-sway-back) the cities the aid step moved are marked aid-acquired",
      [siteProvenance(match, match.sites.find((site) => site.id === 14)),
        siteProvenance(match, match.sites.find((site) => site.id === 16))],
      ["aid", "aid"]);
    const back = stepNation(match, nationOfId(match, 14), "red", "neutral");
    eq("(r1-sway-back) the sway-back moves the two cities aid unseated", back, 2);
    eq("(r1-sway-back) the sway-back leaves the force-held city alone again", owners(match, [12, 14, 16]),
      "12:red,14:red,16:red");

    // (r1-zero-move) frodo's probe on 16f03f1: red force-takes BOTH Chinese cities and one blue gift
    // unseated them. The step now moves nothing, so it is refused ABOVE charge() - it costs 0,
    // banks nothing and announces nothing (PM 10881 §b).
    const blocked = fresh();
    blocked.pieces = [groundPiece("red:inf:beijing", "red", 220, 50),
      groundPiece("red:inf:shanghai", "red", 224, 58)];
    occupy(blocked);
    eq("(r1-zero-move) both Chinese cities were force-taken", owners(blocked, [30, 32]), "30:red,32:red");
    const cash0 = blocked.sides.blue.cash;
    const refused = useTool(blocked, "blue", "aid", { x: 224, y: 58 });
    eq("(r1-zero-move) a zero-move step is refused", refused.error, AID_FORCE_HELD);
    must(/held by force/.test(String(refused.error)),
      "(r1-zero-move) the refusal does not say why: " + refused.error);
    eq("(r1-zero-move) the refusal charged nothing", blocked.sides.blue.cash, cash0);
    eq("(r1-zero-move) the refusal banked nothing", blocked.aid, undefined);
    eq("(r1-zero-move) the refusal announced nothing", refused.events, undefined);
    eq("(r1-zero-move) the refusal moved no city", owners(blocked, [30, 32]), "30:red,32:red");

    // (r1-recapture) the stale mark: a city swayed over by aid and then retaken by force must not
    // keep its "aid" class, or the other side buys a force-held city back for one gift.
    const stale = fresh();
    stale.pieces = [groundPiece("red:inf:beijing", "red", 220, 50)];
    occupy(stale);
    const allied = aidOf(useTool(stale, "blue", "aid", { x: 224, y: 58 }));
    eq("(r1-recapture) the discounted gift takes Shanghai by aid", [allied.turned, owners(stale, [30, 32])],
      ["allied", "30:red,32:blue"]);
    eq("(r1-recapture) Shanghai is marked aid-acquired",
      siteProvenance(stale, stale.sites.find((site) => site.id === 32)), "aid");
    stale.pieces = [groundPiece("red:inf:shanghai", "red", 224, 58)];
    occupy(stale);
    eq("(r1-recapture) the force re-capture takes Shanghai back", ownerOf(stale, 32), "red");
    eq("(r1-recapture) the re-capture re-marks the class force",
      siteProvenance(stale, stale.sites.find((site) => site.id === 32)), "force");
    const cash1 = stale.sides.blue.cash;
    const again = useTool(stale, "blue", "aid", { x: 224, y: 58 });
    eq("(r1-recapture) aid can no longer reach either city", again.error, AID_FORCE_HELD);
    eq("(r1-recapture) the second refusal charged nothing", stale.sides.blue.cash, cash1);
    eq("(r1-recapture) both cities stay red", owners(stale, [30, 32]), "30:red,32:red");
  }

  // ---- R1-d: the ledger survives the room save ------------------------------------------------
  // packMatch folds `sites` into owner id lists and unpackMatch rebuilds the table from the era
  // roster, so a per-site marker is lost by construction; the match-level ledger is what rides the
  // save (frodo 10886 §5: the pin has to call packMatch -> unpackMatch or it grades nothing).
  {
    // Both classes survive, and an absent entry still reads opening-held.
    const saved = fresh();
    saved.pieces = [groundPiece("red:inf:beijing", "red", 220, 50)];
    occupy(saved);                                              // 30: force, red
    aidOf(useTool(saved, "blue", "aid", { x: 224, y: 58 }));     // 32: aid, blue
    eq("(r1-save) the saved board carries a force city and an aid city",
      [siteProvenance(saved, saved.sites.find((site) => site.id === 30)),
        siteProvenance(saved, saved.sites.find((site) => site.id === 32))],
      ["force", "aid"]);
    const kept = unpackMatch(JSON.parse(JSON.stringify(packMatch(saved))));
    eq("(r1-save) class 3 survives save and reload",
      siteProvenance(kept, kept.sites.find((site) => site.id === 30)), "force");
    eq("(r1-save) class 2 survives save and reload",
      siteProvenance(kept, kept.sites.find((site) => site.id === 32)), "aid");
    eq("(r1-save) an absent entry reads opening-held after the reload",
      siteProvenance(kept, kept.sites.find((site) => site.id === 14)), "opening");

    // And the rule still bites on a reloaded board, not merely the numbers surviving.
    const ruled = fresh();
    ruled.pieces = [groundPiece("blue:inf:kiev", "blue", 180, 22)];
    occupy(ruled);
    ruled.pieces = [groundPiece("red:inf:kiev", "red", 180, 22)];
    occupy(ruled);
    eq("(r1-save) Kiev is force-held before the save",
      siteProvenance(ruled, ruled.sites.find((site) => site.id === 12)), "force");
    const reloaded = unpackMatch(JSON.parse(JSON.stringify(packMatch(ruled))));
    // unpack rebuilds site statics from the era roster (the room format, not a defect): the fake
    // board's countries are re-applied here so this arm measures the LEDGER, not the rebuild.
    for (const site of reloaded.sites) {
      const origin = ruled.sites.find((row) => row.id === site.id);
      if (origin) site.country_id = origin.country_id;
    }
    reloaded.capitalSet = ruled.capitalSet;
    reloaded.clock = "running";
    reloaded.pieces = [];
    reloaded.sides.blue.cash = 500000;
    eq("(r1-save) the force mark survives save and reload",
      siteProvenance(reloaded, reloaded.sites.find((site) => site.id === 12)), "force");
    eq("(r1-save) the owner survives the round trip", ownerOf(reloaded, 12), "red");
    // unpack rebuilds x/y from the era roster too, so the target is the reloaded row, not the fake
    // board's coordinates.
    const target = reloaded.sites.find((site) => site.id === 14);
    aidOf(useTool(reloaded, "blue", "aid", { x: target.x, y: target.y }));
    aidOf(useTool(reloaded, "blue", "aid", { x: target.x, y: target.y }));
    const after = aidOf(useTool(reloaded, "blue", "aid", { x: target.x, y: target.y }));
    must(Boolean(after), "(r1-save) the third gift on the reloaded board produced no aid event");
    eq("(r1-save) the rule still bites after the reload",
      owners(reloaded, [12, 14, 16]), "12:red,14:null,16:null");
  }

  // ---- R1-e: the aftermath switch marks what it gives the enemy -------------------------------
  // PORT DECISION owned by PM 10887 (frodo 10886 §1), re-ruled by PM 10898: a city a nuke's
  // aftermath hands to the ENEMY changed hands in play, so it is class 3 and aid cannot buy it back
  // (UNVERIFIED). A city the switch pushes to nobody stays unowned and UNMARKED - that is aid's own
  // neutral step, and the pin below proves aid can still reach such a city.
  {
    // Arm 1: the TO-ENEMY direction. PB-384 made the rotation worldwide, so the pin reads the city
    // the switch ACTUALLY gave away (its row carries x/y) instead of assuming a blast-country city;
    // most of this board is neutral, so at least one row goes to the enemy.
    const blast = fresh();
    const answer = switchCities(blast, "blue", [12], { struckCities: 3, friendlyLosses: 2 });
    const given = answer.switched.filter((row) => row.to === "red");
    must(given.length > 0, "(r1-aftermath) the aftermath switch flipped no city to the enemy: " + JSON.stringify(answer));
    const givenSite = blast.sites.find((site) => site.id === given[0].id);
    must(Boolean(givenSite), "(r1-aftermath) the switch named a city that is not on the board: " + JSON.stringify(given[0]));
    eq("(r1-aftermath) the aftermath switch marks every city it gave the enemy force",
      given.map((row) => siteProvenance(blast, blast.sites.find((site) => site.id === row.id))),
      given.map(() => "force"));
    const cash0 = blast.sides.blue.cash;
    const refused = useTool(blast, "blue", "aid", { x: givenSite.x, y: givenSite.y });
    eq("(r1-aftermath) aid cannot buy back a city the aftermath gave the enemy", refused.error, AID_FORCE_HELD);
    eq("(r1-aftermath) that refusal charged nothing", blast.sides.blue.cash, cash0);

    // Arm 2: the ->null direction, kept UNMARKED by PM 10898. 30 starts blue-held, so the switch
    // unseats it; the pin is two-sided - class 1 after the blast AND a step that actually moves it.
    // A mark on this arm would read class 3 and refuse the enemy's gift (this second half reds).
    const unseat = fresh();
    unseat.sites.find((site) => site.id === 30).owner = "blue";
    const blast2 = switchCities(unseat, "blue", [12], { struckCities: 3, friendlyLosses: 2 });
    const lost = blast2.switched.filter((row) => row.to === null);
    must(lost.length > 0, "(r1-aftermath) the switch unseated no city of the firer: " + JSON.stringify(blast2));
    const unseated = unseat.sites.find((site) => site.id === lost[0].id);
    eq("(r1-aftermath) the city the switch unseated keeps NO ledger entry",
      [siteProvenance(unseat, unseated), ownerOf(unseat, unseated.id)], ["opening", null]);
    must(siteSwayable(unseat, unseated),
      "(r1-aftermath) the city the switch unseated reads not-swayable, so aid can never reach it");
    const cashRed = unseat.sides.red.cash;
    let regained = null;
    for (let gift = 0; gift < 12 && !regained; gift += 1) {
      const answerRed = useTool(unseat, "red", "aid", { x: unseated.x, y: unseated.y });
      if (answerRed.error) {
        must(false, "(r1-aftermath) aid was refused the city the switch unseated: " + answerRed.error);
        break;
      }
      // A banked gift is also an aid event (turned null, cities 0): only a step counts.
      const event = aidOf(answerRed);
      regained = event && event.turned ? event : null;
    }
    must(Boolean(regained), "(r1-aftermath) the enemy's aid step never moved the city the switch unseated");
    eq("(r1-aftermath) aid reaches the unseated city and takes it",
      [ownerOf(unseat, unseated.id), siteProvenance(unseat, unseated)], ["red", "aid"]);
    must(unseat.sides.red.cash < cashRed, "(r1-aftermath) the step that reached it charged nothing");
  }
}
