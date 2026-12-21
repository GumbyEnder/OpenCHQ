// PB-874: the foreign aid guard - what the product refuses a gift for, what it charges, and the
// doors (era, cease-fire state, kit row) that were never graded. Tests-only; no product byte moves.
//
// WHAT THE MANUAL SAYS
//   p.14 (tutorial): "Foreign Aid is used mostly in the pre-game and cease-fire portions of Command
//   HQ. However, foreign aid can be used even during war"; "the target must be a city".
//   p.28: the tool's price sits in the buy-panel table (10 billion, the config's `prices.foreignAid`
//   cites Manual p.28 + DS:0x2E16).
//   p.30: home-country cities can never be targeted; the opponent's aid to the same nation negates
//   yours; only large countries announce it. p.31: the broken-neutrality remainder.
//   p.37: in the pregame setup "you cannot use intel scans or foreign aid".
//
// WHAT THE PRODUCT DOES, MEASURED ON THIS TREE (probes 2026-12-21, late.mjs + peace.mjs)
//   The gift costs `priceOf("foreignAid")` - 10 * money.perBillion, the p.28 price - and the charge
//   is the ordinary `charge()`: below it, "Not enough in <side>'s pool for aid (10 billion)." and
//   nothing banks; at exactly it, the pool reaches 0. The city test in `aidTarget` refuses anything
//   that is not `kind === "city"` with `site.type !== 0` ABOVE the charge: a levelled city (PB-546),
//   a capital row, a facility and an oil field all read "That cell holds no city." and cost 0. The
//   y bound is exact - row 135 is the board's last and takes a gift; row 136 reads off the map.
//   The era gate above every aim test refuses an aid POST in 1942 ("aid is not in this era.", PB-523
//   wire door) with nothing spent. A cease fire does not close the door: a gift runs through the
//   pending, accepted and declined states and the war baseline alike, charging the same price and
//   leaving the cease-fire object untouched - the manual's "cease-fire portions ... even during war"
//   is the product's behaviour, not a gap. And the kit row tells the truth: when every enemy city
//   is held by force the aid row closes ("There is no city to turn."), the PB-379 row-honesty rule
//   that pb374's R1 arms grade at the useTool door.
//
// VERIFY-FIRST (what is already pinned, cited not repeated)
//   pb226_aid_target: pick-wins targeting (Manual L382 + p.30), the five refusal sentences' shapes,
//     the kit briefing's "you pick" and the neutral-only offering. pb227's home-country rule is
//     pinned inside pb226 (no standalone node exists) and re-graded by pb228/pb374.
//   pb228_nation_loyalty: staged loyalty per nation (hostile -> neutral -> allied), the gift counts
//     and how the nation's city count scales them, the counter-aid cancel, the fail-closed partial
//     capital set, the exact sentences, and the home-country kit-row closure (PM 8872 section 2b).
//   pb235_pre_game_aid: the round-0 opening and the mid-war hold ("Foreign aid is used in the
//     pre-game; the clock is held mid-war."). pb236_aid_announce: the announce cut and fail-quiet.
//   pb374_aid_rules: the six p.30-31 rules (a)-(f), the R1 aftermath arms, the allied/zero-move/
//     force-held useTool refusals, and the 24-mutant battery. pb555_loyalty_sweep: the sweep.
//   late_kit_visible: the era's tool bar (1942 lists no aid) and the kit text's plainness.
//   NOT pinned anywhere in this tree, graded below: the price's value and provenance, the purse
//   refusal, the levelled-city and non-city-kind target refusals, the exact y bound, the real
//   board's capital rows, the 1942 aid POST door, the cease-fire states, and the force-held kit-row
//   closure.
//
// UNVERIFIED: whether the original let a capital city be swayed when it stood outside the payer's
//   opponent's home ground. The shipped board marks both capitals kind "capital", so the city test
//   refuses them before the own-city and home-country rules speak; p.14 says only "the target must
//   be a city". In a two-seat game each capital sits in its owner's home country, so the
//   home-country rule already closes that door - the open question is the captured-capital case,
//   and it needs a Ghidra read of the original's aid target test or a DOSBox leg.
//
// Arms: the price and its provenance / the purse refusal / the levelled city / the non-city kinds /
//   the real board's capitals / the exact y bound / the 1942 POST door / the cease-fire states /
//   the force-held kit row.
import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { peaceActive } from "../../server/peace.mjs";
import {
  AID_NO_CITY,
  AID_OFF_MAP,
  answerCeasefire,
  kitBriefing,
  recordSiteProvenance,
  SITE_TAKEN_BY_FORCE,
  useTool,
} from "../../server/late.mjs";
import { millionsPerBillion, priceOf, rules } from "../../server/rules.mjs";

export const name = "pb874_foreign_aid_guard";

const must = (ok, message) => {
  if (!ok) throw new Error("pb874: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb874: " + message + ": " + a + " !== " + b);
};

// The probe board: two capitals with a complete capital set (so home ground is knowable), three
// enemy cities in one nation, a neutral pair in another, and a water cell. Cells and ids are the
// probe's own, never the shipped board's - the real-board arm below is the only one that reads the
// extract, and it says so.
function board(seed) {
  const m = openMatch("1986", [], { seed: "pb874-" + seed });
  m.clock = "running";
  m.round = 4;
  m.pieces = [];
  m.sides.blue.cash = 500000;
  m.sides.red.cash = 500000;
  const city = (id, name2, x, y, owner, country) => ({ id, name: name2, x, y, kind: "city", owner, country_id: country });
  m.sites = [
    city(10, "Washington", 80, 40, "blue", 0),
    city(90, "Moscow", 183, 25, "red", 37),
    city(12, "Kiev", 180, 22, "red", 1),
    city(14, "Minsk", 190, 30, "red", 1),
    city(16, "Kharkov", 186, 36, "red", 1),
    city(30, "Beijing", 220, 50, null, 12),
    city(32, "Shanghai", 224, 58, null, 12),
    { id: 95, name: "Open Sea", x: 40, y: 100, kind: "water", owner: null },
  ];
  m.capitals = { blue: { x: 80, y: 40 }, red: { x: 183, y: 25 } };
  m.capitalSet = {
    era: "1986", source: "file",
    list: [
      { siteId: 10, name: "Washington", x: 80, y: 40, owner: "blue" },
      { siteId: 90, name: "Moscow", x: 183, y: 25, owner: "red" },
    ],
    missing: [],
  };
  return m;
}

const aidEvent = (result) => (result.events || []).find((r) => r.type === "aid") || null;

export async function run() {
  // ---- AC1 target and cost: the price, the purse, and what the city test refuses (p.14, p.28) ---
  // The price is the p.28 table's, read through the same door the buy panel reads: ten billions in
  // the pool's own units, with the provenance string still naming its sources.
  const price = priceOf("foreignAid");
  eq(price, 10 * millionsPerBillion(), "one gift costs the shipped price: 10 billions in pool units");
  eq((rules().sources || {}).prices?.foreignAid, "Manual p.28 + DS:0x2E16",
    "the price keeps its p.28 provenance in config sources");

  // The purse: below the price the gift is refused with the charge() sentence, the pool is untouched
  // and nothing banks; at exactly the price it is accepted and the pool reaches 0. The refusal sits
  // above every loyalty write, so a poor seat never banks a partial gift it cannot pay for.
  {
    const m = board("purse");
    m.sides.blue.cash = price - 1;
    const poor = useTool(m, "blue", "aid", { x: 190, y: 30 });
    eq(poor.error, "Not enough in blue's pool for aid (10 billion).", "an aid below the price is refused with the pool sentence");
    eq(m.sides.blue.cash, price - 1, "an aid below the price is refused and banks nothing: the pool is untouched");
    eq(m.aid, undefined, "an aid below the price is refused and banks nothing: no ledger row");
    m.sides.blue.cash = price;
    const exact = useTool(m, "blue", "aid", { x: 190, y: 30 });
    eq(exact.error, undefined, "an aid at exactly the price is accepted");
    eq(m.sides.blue.cash, 0, "an aid at exactly the price is accepted: the pool reaches 0");
    const ev = aidEvent(exact);
    eq(ev && ev.cost, price, "the accepted gift's event costs the shipped price");
  }

  // The city test: p.14 says "the target must be a city", and the product reads that as
  // kind === "city" AND not levelled. A ruin keeps its row and kind (PB-546), so the cleared-type
  // test is the only thing that keeps a levelled city out - and it sits above the charge, so the
  // refusal costs 0.
  {
    const m = board("ruin");
    m.sites.push({ id: 50, name: "Ruined", x: 170, y: 50, kind: "city", type: 0, owner: "red", country_id: 5 });
    const r = useTool(m, "blue", "aid", { x: 170, y: 50 });
    eq(r.error, AID_NO_CITY, "an aid at a levelled city is refused: the cleared type reads as no city");
    eq(m.sides.blue.cash, 500000, "an aid at a levelled city is refused and charges nothing");
    eq(m.aid, undefined, "an aid at a levelled city is refused and banks nothing");
  }

  // The same door, the same sentence, for the other site kinds: a capital row, a facility and an
  // oil field are not cities, and none of them is a target. (The real board's two capitals are
  // graded in their own arm below, against the shipped extract.)
  {
    const m = board("kinds");
    m.sites.push(
      { id: 51, name: "CapKind", x: 160, y: 50, kind: "capital", owner: "red", country_id: 5 },
      { id: 52, name: "FacKind", x: 165, y: 50, kind: "facility", owner: null, country_id: 5 },
      { id: 53, name: "OilKind", x: 168, y: 52, kind: "oilfield", owner: null, country_id: 5 },
    );
    for (const cell of [{ x: 160, y: 50 }, { x: 165, y: 50 }, { x: 168, y: 52 }]) {
      const r = useTool(m, "blue", "aid", cell);
      eq(r.error, AID_NO_CITY, "an aid at a non-city site is refused: kind " + JSON.stringify(cell) + " is not a city");
      eq(m.sides.blue.cash, 500000, "an aid at a non-city site is refused and charges nothing");
    }
    eq(m.aid, undefined, "an aid at a non-city site is refused and banks nothing");
  }

  // The real board: both capitals ship as kind "capital" (Washington id 62, Moscow id 63 in
  // world.json), so the city test refuses a gift aimed at either before the own-city and
  // home-country rules can speak. This is the product's answer to p.14's "the target must be a
  // city", pinned as measured; whether the original swayed a capital outside the home country is
  // the header's open question.
  {
    const payload = boardPayload();
    must(payload && Array.isArray(payload.sites) && payload.sites.length > 0,
      "the extract serves no sites: this pin needs the shipped board");
    const wsh = payload.sites.find((s) => s && s.name === "Washington");
    const msk = payload.sites.find((s) => s && s.name === "Moscow");
    must(wsh && msk, "the shipped board has no Washington and Moscow rows");
    eq(wsh.kind, "capital", "the real board's capitals refuse aid: Washington ships as kind capital");
    eq(msk.kind, "capital", "the real board's capitals refuse aid: Moscow ships as kind capital");
    const m = openMatch("1986", payload.sites, { eraOpening: false, seed: "pb874-real" });
    m.clock = "running";
    m.round = 4;
    m.pieces = [];
    m.sides.blue.cash = 500000;
    m.sides.red.cash = 500000;
    const atWsh = useTool(m, "blue", "aid", { x: wsh.x, y: wsh.y });
    eq(atWsh.error, AID_NO_CITY, "the real board's capitals refuse aid: Washington reads as no city");
    const atMsk = useTool(m, "red", "aid", { x: msk.x, y: msk.y });
    eq(atMsk.error, AID_NO_CITY, "the real board's capitals refuse aid: Moscow reads as no city");
    eq(m.sides.blue.cash, 500000, "the real board's capitals refuse aid and charge nothing");
    eq(m.sides.red.cash, 500000, "the real board's capitals refuse aid and charge nothing");
  }

  // The y bound is the board's own: rows 0..135 (CELL_H = 136), the same bound the nuke uses. Row
  // 135 takes a gift; row 136 reads off the map - not "no city", because the cell is not on the
  // board at all.
  {
    const m = board("bound");
    m.sites.push({ id: 60, name: "Southmost", x: 100, y: 135, kind: "city", owner: "red", country_id: 6 });
    const last = useTool(m, "blue", "aid", { x: 100, y: 135 });
    eq(last.error, undefined, "the y bound is exact: row 135 is on the board and takes a gift");
    const over = useTool(m, "blue", "aid", { x: 100, y: 136 });
    eq(over.error, AID_OFF_MAP, "the y bound is exact: row 136 is off the map");
    eq(m.sides.blue.cash, 500000 - price, "the y bound is exact: only the legal gift charged");
  }

  // ---- AC3 refusals: the era door (p.37's family, the PB-523 wire gate) ------------------------
  // The bar never shows aid in 1942 (late_kit pins the era's tool list), and a hand-made POST that
  // names it anyway is refused above every aim test and above the charge: nothing is spent, no
  // loyalty moves. pb235 pins the pre-game row and the mid-war hold; this is the era door itself.
  {
    const m = board("era");
    m.era = "1942";
    const r = useTool(m, "blue", "aid", { x: 190, y: 30 });
    eq(r.error, "aid is not in this era.", "1942 refuses an aid POST with the era sentence");
    eq(m.sides.blue.cash, 500000, "1942 refuses an aid POST and spends nothing");
    eq(m.aid, undefined, "1942 refuses an aid POST and banks nothing");
  }

  // ---- the cease-fire portions (p.14): a gift runs through every state of the truce ------------
  // The manual places aid in "the pre-game and cease-fire portions" and says it "can be used even
  // during war". The product's answer, measured through the product's own doors (offer, answer):
  // pending, accepted and declined all take a gift at the ordinary price, and the gift leaves BOTH
  // the truce object and the peace window (the cold-war deal arms one for 1986; PB-245/PB-507)
  // exactly as it found them. The war baseline is the fourth state: no truce on the table. pb200
  // grades the truce itself and pb235 the pre-game row; nothing in this tree walked aid through
  // the truce states.
  {
    const states = [];
    // pending: red proposes, the offer sits on the table.
    {
      const m = board("cf-pending");
      const offer = useTool(m, "red", "ceasefire");
      eq(offer.error, undefined, "aid runs through every cease-fire state: the pending offer is placed");
      const before = JSON.stringify(m.ceasefire);
      const peaceBefore = peaceActive(m);
      const r = useTool(m, "blue", "aid", { x: 190, y: 30 });
      eq(r.error, undefined, "aid runs through every cease-fire state: a gift lands while the offer is pending");
      eq(aidEvent(r) && aidEvent(r).cost, price, "aid runs through every cease-fire state: the pending gift costs the price");
      eq(m.sides.blue.cash, 500000 - price, "aid runs through every cease-fire state: the pending gift charged");
      eq(JSON.stringify(m.ceasefire), before, "aid runs through every cease-fire state: the pending truce is untouched");
      eq(peaceActive(m), peaceBefore, "aid runs through every cease-fire state: the pending gift leaves the peace window as it found it");
      states.push("pending");
    }
    // accepted: red proposes, blue answers yes - the truce is accepted, and aid still runs.
    {
      const m = board("cf-accepted");
      useTool(m, "red", "ceasefire");
      const answer = answerCeasefire(m, "blue", true);
      eq(answer.error, undefined, "aid runs through every cease-fire state: the truce is answered");
      eq(m.ceasefire.status, "accepted", "aid runs through every cease-fire state: the answer accepted");
      const before = JSON.stringify(m.ceasefire);
      const peaceBefore = peaceActive(m);
      const r = useTool(m, "blue", "aid", { x: 190, y: 30 });
      eq(r.error, undefined, "aid runs through every cease-fire state: a gift lands under an accepted truce");
      eq(aidEvent(r) && aidEvent(r).cost, price, "aid runs through every cease-fire state: the accepted gift costs the price");
      eq(m.sides.blue.cash, 500000 - price, "aid runs through every cease-fire state: the accepted gift charged");
      eq(JSON.stringify(m.ceasefire), before, "aid runs through every cease-fire state: the accepted truce is untouched");
      eq(peaceActive(m), peaceBefore, "aid runs through every cease-fire state: the accepted gift leaves the peace window as it found it");
      states.push("accepted");
    }
    // declined: red proposes, blue answers no - the war runs on, and so does the gift.
    {
      const m = board("cf-declined");
      useTool(m, "red", "ceasefire");
      const answer = answerCeasefire(m, "blue", false);
      eq(answer.error, undefined, "aid runs through every cease-fire state: the truce is answered");
      eq(m.ceasefire.status, "declined", "aid runs through every cease-fire state: the answer declined");
      const before = JSON.stringify(m.ceasefire);
      const peaceBefore = peaceActive(m);
      const r = useTool(m, "blue", "aid", { x: 190, y: 30 });
      eq(r.error, undefined, "aid runs through every cease-fire state: a gift lands under a declined truce");
      eq(aidEvent(r) && aidEvent(r).cost, price, "aid runs through every cease-fire state: the declined gift costs the price");
      eq(m.sides.blue.cash, 500000 - price, "aid runs through every cease-fire state: the declined gift charged");
      eq(JSON.stringify(m.ceasefire), before, "aid runs through every cease-fire state: the declined truce is untouched");
      eq(peaceActive(m), peaceBefore, "aid runs through every cease-fire state: the declined gift leaves the peace window as it found it");
      states.push("declined");
    }
    // war: no truce on the table at all.
    {
      const m = board("cf-war");
      eq(m.ceasefire, undefined, "aid runs through every cease-fire state: the war baseline has no truce");
      const r = useTool(m, "blue", "aid", { x: 190, y: 30 });
      eq(r.error, undefined, "aid runs through every cease-fire state: a gift lands during the war");
      eq(aidEvent(r) && aidEvent(r).cost, price, "aid runs through every cease-fire state: the war gift costs the price");
      eq(m.sides.blue.cash, 500000 - price, "aid runs through every cease-fire state: the war gift charged");
      states.push("war");
    }
    eq(states, ["pending", "accepted", "declined", "war"], "aid runs through every cease-fire state: all four states graded");
  }

  // ---- AC4's row honesty: the kit row closes when every target is force-held -------------------
  // pb374's R1 arms grade the useTool door ("Those cities are held by force..."); the kit row's own
  // closure is the PB-379 rule - a row that opens onto nothing but refusals is a lie - and nothing
  // in this tree graded it. When every enemy city is held by force the aid row closes with the
  // no-cities sentence; with one enemy city left un-held the row opens again. (pb228 grades the
  // home-country closure; this is the force-held one.)
  {
    // No neutral pair here: a neutral city is a legal target and would keep the row honestly
    // open, so the arm's board carries only the enemy cities it is about to hold by force.
    const enemyOnly = (seed) => {
      const m = board(seed);
      m.sites = m.sites.filter((s) => s.id !== 30 && s.id !== 32);
      return m;
    };
    const m = enemyOnly("brief");
    for (const id of [12, 14, 16]) {
      recordSiteProvenance(m, m.sites.find((s) => s.id === id), SITE_TAKEN_BY_FORCE);
    }
    const held = kitBriefing(m, "blue").find((e) => e.name === "aid");
    must(held, "the kit row closes when every target is force-held: the aid row exists");
    eq(held.allowed, false, "the kit row closes when every target is force-held: the row is closed");
    eq(held.reason, "There is no city to turn.", "the kit row closes when every target is force-held: with the no-cities sentence");
    const door = useTool(m, "blue", "aid", { x: 180, y: 22 });
    eq(door.error, "Those cities are held by force; foreign aid cannot sway them.",
      "the kit row closes when every target is force-held: the useTool door agrees (pb374 R1)");
    // Control: two of three held, one enemy city left - the row opens again.
    const m2 = enemyOnly("brief-open");
    recordSiteProvenance(m2, m2.sites.find((s) => s.id === 12), SITE_TAKEN_BY_FORCE);
    recordSiteProvenance(m2, m2.sites.find((s) => s.id === 14), SITE_TAKEN_BY_FORCE);
    const open = kitBriefing(m2, "blue").find((e) => e.name === "aid");
    eq(open.allowed, true, "the kit row closes when every target is force-held: one city left opens the row");
    eq(open.reason, null, "the kit row closes when every target is force-held: the open row carries no reason");
  }
}