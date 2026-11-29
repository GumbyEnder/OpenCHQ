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
  AID_HOME_COUNTRY, aidGiftsNeeded, counterAid, giftsNeeded, giftsPerCity, nationOf, nationSway,
  swayGifts, useTool,
} from "../../server/late.mjs";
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
function fresh() {
  const match = openMatch("1986", []);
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
    eq("(a) gifts needed for a three-city nation", giftsNeeded(ussr), 3 * giftsPerCity());
    const one = nationOfId(match, 20);
    eq("(a) gifts needed for a one-city nation", giftsNeeded(one), 1 * giftsPerCity());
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
    for (let gift = 0; gift < 2; gift += 1) {
      const banked = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
      eq("(e) a gift under the second threshold does not ally", banked.turned, null);
    }
    const step4 = aidOf(useTool(match, "blue", "aid", { x: 190, y: 30 }));
    eq("(e) the second threshold is the ALLIED step", step4.turned, "allied");
    eq("(e) the allied step brings the whole nation at once", owners(match, [12, 14, 16]), "12:blue,14:blue,16:blue");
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
    eq("(f) the ordinary price of a two-city nation", giftsNeeded(china), 2 * giftsPerCity());
    eq("(f) blue's price for the broken nation", aidGiftsNeeded(match, china, "blue"), swayGifts());
    eq("(f) the capturer pays the ordinary price", aidGiftsNeeded(match, china, "red"), giftsNeeded(china));
    eq("(f) nationSway reads the record for the enemy of the capturer", nationSway(match, china, "blue").by, "red");
    eq("(f) nationSway is null for the capturer", nationSway(match, china, "red"), null);

    const gift1 = aidOf(useTool(match, "blue", "aid", { x: 224, y: 58 }));
    must(Boolean(gift1), "(f) blue's first gift into the broken nation was refused");
    eq("(f) the discounted threshold is in the event", gift1.needed, swayGifts());
    eq("(f) the event says the price came from the broken neutrality", gift1.sway, true);
    eq("(f) the event names who broke it", gift1.swayBy, "red");
    eq("(f) one discounted gift takes the hostile step", gift1.turned, "neutral");
    eq("(f) the neutral step unseats the capturer and leaves the nation unowned",
      owners(match, [30, 32]), "30:null,32:null");
    must(/neutrality was broken/.test(String(gift1.note)),
      "(f) the sentence does not say why the count is small: " + gift1.note);

    const gift2 = aidOf(useTool(match, "blue", "aid", { x: 224, y: 58 }));
    eq("(f) the second discounted gift allies the whole nation", gift2.turned, "allied");
    eq("(f) the whole nation comes over on two minimal gifts", owners(match, [30, 32]), "30:blue,32:blue");
    must(!(match.nationSway && match.nationSway["12"]),
      "(f) the discount outlived the allied step: " + JSON.stringify(match.nationSway));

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
    eq("(f) a country-less city has no sway price", aidGiftsNeeded(lonely, nowhere, "red"), giftsNeeded(nowhere));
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
      eq("(a) the configured multiplier is read, not a constant", giftsNeeded(nationOfId(fresh(), 14)), 6);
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
}
