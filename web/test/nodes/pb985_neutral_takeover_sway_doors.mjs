// PB-985 — the first-foothold sway door of occupy()'s capture walk: three conjuncts, each one
// load-bearing, none of them individually pinned before this node. Tests-only; zero product bytes.
//
// Manual p.31 ("Violating Neutrality", chq-manual-layout.txt L1227-1230; verified against the
// 70-page edition 2026-12-26 — the heading opens at the foot of printed p.30 and the sentence
// runs on p.31): "If the enemy captures a city within a neutral country, the remainder of that
// nation can be swayed to your side with only minimal foreign aid efforts." The producer is ONE
// line in economy.mjs (:611, inside the capture walk's change-of-hands branch):
//
//   if (from === null && String(kind) === "city" && countryWasNeutral(sites, site)) {
//     recordNationSway(match, site, side, match.round);
//   }
//
// The neutrality test it leans on (countryWasNeutral, :467-479) counts CITIES only: a same-
// country base or oil field never closes the door, and the city being captured is skipped
// (`other === site`) because its owner byte is still the OLD value while occupy() runs —
// `from` is the only record of what the cell was. late.recordNationSway (:435) writes the
// per-country ledger the aid price reads; the manual prints no count for the discount.
//
// AC1 census (base 25b6e1f9; house rule #19219 item 3 — unmerged sibling pb* branches on BOTH
// remotes scanned): the capture walk itself is pinned (pb344 — occupy() in the full tick;
// pb925 — the event ordering, whose header names the countryWasNeutral read at :611 as one of
// the three calls between the event push and setOwner; pb707 — the index gate), as are the
// reward/timer rungs (pb155, incl. arm 4's oil-field flip through the walk), the airstrip
// destruction (pb290, pb911), the contested capital (pb303), side-less pieces and the
// dock-follows-port rule (t021, pb320, pb355), the ownerless ruin (pb568), the cash ceiling
// (pb151) and the capital-flip income recount (pb937). On the sway ledger itself pb374 (f)
// pins the POSITIVE first foothold (Beijing) and the discount's consumer side, and its two
// negative controls are entangled: "held" sets BOTH signals (the captured city is enemy-owned
// AND the country's other cities are red-held), so removing the from conjunct alone leaves it
// green (countryWasNeutral blocks), and removing the country conjunct alone leaves it green
// (from blocks); "lonely" pins the country-less city, a different door. Unmerged siblings add
// nothing here: pb852 grades the capture+militia LOG leg, pb862 the capture persistence and
// repair gates, pb966 the oil field's upkeep well-take bookkeeping, pb356-neutral-floor the
// load-floor fixtures, pb087/pb320/pb355/pb593b docks and fixtures — measured by git grep for
// nationSway/countryWasNeutral on each branch: only pb374's own files mention them. So four
// rungs were dark on this tree:
//   1. the kind conjunct — no node asserts the ABSENCE of a sway record when a BASE is taken
//      in a neutral country (p.23 lets land units take bases; p.31's sentence is about a city);
//   2. the from conjunct in isolation — an enemy-city take whose country's OTHER cities are
//      all neutral (countryWasNeutral would return TRUE; only `from === null` closes the door);
//   3. the countryWasNeutral conjunct in isolation — a neutral-city take whose sister city is
//      held by the OTHER side (from is null and the kind is city; only the sister's owner byte
//      closes the door);
//   4. the city-only filter — an enemy-owned BASE in the captured city's country does not
//      close the door (economy.mjs:475 skips non-city sites); the manual's neutrality language
//      counts cities ("the more cities it has", "captures a city within a neutral country"),
//      and the filter is the port's reading of that silence, pinned here as shipped.
//
// Manual pages verified against the 70-page edition (Manual.pdf, printed page == PDF page,
// footer check on p.23): p.23 "Land units can capture enemy cities, bases, and oil fields...
// If the unit reaches the center of the city without being destroyed, that city is 'liberated'
// and joins the attacker's side."; p.31 the sentence above. No mismatch to flag for the cited
// pages; the card's sweep pages (p.6, p.10-12, p.27-28) are the scope survey, not cites of
// this guard's arms.
//
// Arms (all through the production writer — occupy() on a synthetic room, pb966/pb937's
// fixture shape; no tick, no board extract, no server, no seed):
//   (pb985-control-first-foothold-record)        a fully neutral two-city country, red takes one
//                              city: the capture event, the owner flip and the sway record
//                              (by/round/site/name) all land. The negative arms cannot pass
//                              vacuously while this arm is green.
//   (pb985-kind-door-closes-on-base)             the same fully neutral country holds a base as
//                              well; red takes the BASE: p.23 lets the base change hands and
//                              the capture event fires, but the door stays shut — p.31's
//                              sentence is about a CITY.
//   (pb985-from-door-closes-on-enemy-city)       a country whose one city is already the
//                              enemy's: blue takes it, the event carries from:"red", the city
//                              changes hands, but no record is written — the country was not
//                              neutral. countryWasNeutral would have returned TRUE here (the
//                              country's other city is neutral), so ONLY the from conjunct
//                              closes this door; pb374's held fixture cannot separate it.
//   (pb985-country-door-closes-on-held-sister)   a neutral city whose sister city is held by
//                              the OTHER side: red takes the neutral city — from is null and
//                              the kind is city, but a side already holds a city of the
//                              country, so the door stays shut. pb374's held blocks on from
//                              first; this arm isolates the country conjunct.
//   (pb985-city-only-filter-ignores-base)        the captured city's country holds an
//                              ENEMY-OWNED BASE: the record is still written — the shipped
//                              neutrality test counts cities only (:475's filter).
//
// What fails if this node is removed:
//   - the kind conjunct (:611) is dropped and a base or oil-field take in a neutral country
//     writes the first-foothold record, discounting aid for a nation whose city was never
//     taken;
//   - the from conjunct (:611) is dropped and re-taking an ENEMY city in an otherwise neutral
//     country writes a fresh record — a country that was never neutral reads as a broken
//     neutral, and its enemy gets the discount;
//   - the countryWasNeutral call (:611) is dropped and a foothold in a country a side already
//     holds writes a record, handing the discount to a nation that was never neutral;
//   - the city-only filter (:475) is dropped and an enemy-owned BASE in the captured city's
//     country closes the door, so the first real city take of a half-base nation writes
//     nothing.
//
// The battery beside it (web/test/mutants/pb985_neutral_takeover_sway_doors_mutants.py) breaks
// one conjunct at a time and requires each mutant to red exactly one named arm. The guard
// mints no new open-value marks; the pb743 split is not owed.

import { openMatch } from "../../server/match.mjs";
import { atWar } from "../wartime.mjs";
import { occupy } from "../../server/economy.mjs";

export const name = "pb985_neutral_takeover_sway_doors";

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // A synthetic room: no roster, no era seeding, so every reading below comes from sites this
  // test wrote. Round 4 so the record's round is a value that cannot be confused with 0.
  function room(sites, pieces) {
    const match = atWar(openMatch("1986", []));
    match.sites = sites;
    match.pieces = pieces;
    match.round = 4;
    match.over = false;
    match.sides.blue.cash = 500000;
    match.sides.red.cash = 500000;
    return match;
  }

  const city = (id, name, x, y, owner, country) =>
    ({ id, name, x, y, kind: "city", type: 4, owner, country_id: country });
  const base = (id, name, x, y, owner, country) =>
    ({ id, name, x, y, kind: "base", type: 3, owner, country_id: country });
  const inf = (side, x, y) => ({
    id: side + ":inf:pb985", side, domain: "land", kind: "infantry",
    x, y, path: [], pace: 1, strength: 100, maxStrength: 100,
  });
  const siteOf = (match, id) => match.sites.find((site) => site.id === id);
  const takes = (events) => events.filter((event) => event && event.type === "capture");
  const swayRecord = (match, country) => {
    const book = match.nationSway;
    return book && typeof book === "object" ? book[String(country)] : undefined;
  };

  // ---- control: the door opens for the cited case ------------------------------------------
  {
    const arm = "pb985-control-first-foothold-record";
    const match = room(
      [city(700, "Beijing", 220, 50, null, 90), city(701, "Shanghai", 224, 58, null, 90)],
      [inf("red", 220, 50)],
    );
    const events = occupy(match);
    const taken = takes(events);
    want(taken.length === 1 && taken[0].site === 700 && taken[0].side === "red" &&
      taken[0].from === null, arm,
      "exactly one capture event for the stood-on city carrying from:null, got " + JSON.stringify(taken));
    want(siteOf(match, 700).owner === "red", arm,
      "the captured city must change hands, got " + siteOf(match, 700).owner);
    want(siteOf(match, 701).owner === null, arm,
      "the sister city must stay neutral, got " + siteOf(match, 701).owner);
    const record = swayRecord(match, 90);
    want(Boolean(record), arm,
      "the first foothold in a fully neutral country wrote no sway record");
    want(record && record.by === "red", arm,
      "the record must name the side that broke the neutrality, got " + JSON.stringify(record));
    want(record && record.round === match.round, arm,
      "the record must carry the capture round, got " + JSON.stringify(record));
    want(record && record.site === 700 && record.name === "Beijing", arm,
      "the record must name the captured city, got " + JSON.stringify(record));
  }

  // ---- the kind conjunct: a base take in the same neutral country writes nothing ------------
  {
    const arm = "pb985-kind-door-closes-on-base";
    const match = room(
      [city(710, "Lanzhou", 200, 50, null, 91), base(711, "Lanzhou Base", 204, 54, null, 91)],
      [inf("red", 204, 54)],
    );
    const events = occupy(match);
    const taken = takes(events);
    want(taken.length === 1 && taken[0].site === 711 && taken[0].kind === "base" &&
      taken[0].from === null, arm,
      "the base take must emit exactly one capture event, got " + JSON.stringify(taken));
    want(siteOf(match, 711).owner === "red", arm,
      "p.23: a base changes hands like any site, got " + siteOf(match, 711).owner);
    want(swayRecord(match, 91) === undefined, arm,
      "the sway door opened for a BASE take in a neutral country - p.31's sentence is about a city");
  }

  // ---- the from conjunct, isolated: an enemy-city take whose country's other city is neutral --
  {
    const arm = "pb985-from-door-closes-on-enemy-city";
    const match = room(
      [city(720, "Vladivostok", 180, 22, "red", 92), city(721, "Harbin", 186, 36, null, 92)],
      [inf("blue", 180, 22)],
    );
    const events = occupy(match);
    const taken = takes(events);
    want(taken.length === 1 && taken[0].site === 720 && taken[0].from === "red", arm,
      "the take of the enemy city must emit one capture carrying from:\"red\", got " + JSON.stringify(taken));
    want(siteOf(match, 720).owner === "blue", arm,
      "the city must change hands, got " + siteOf(match, 720).owner);
    want(swayRecord(match, 92) === undefined, arm,
      "the door opened for an ENEMY city though the country's other city was neutral - the " +
      "country was not neutral, and `from` is the only record of what the cell was");
  }

  // ---- the country conjunct, isolated: a neutral-city take whose sister city is held by the
  // OTHER side (from is null and the kind is city; only the sister's owner byte closes the door) --
  {
    const arm = "pb985-country-door-closes-on-held-sister";
    const match = room(
      [city(730, "Chongqing", 210, 44, null, 93), city(731, "Guangzhou", 216, 52, "blue", 93)],
      [inf("red", 210, 44)],
    );
    const events = occupy(match);
    const taken = takes(events);
    want(taken.length === 1 && taken[0].site === 730 && taken[0].from === null, arm,
      "the neutral city take must emit one capture carrying from:null, got " + JSON.stringify(taken));
    want(siteOf(match, 730).owner === "red", arm,
      "the city must change hands, got " + siteOf(match, 730).owner);
    want(swayRecord(match, 93) === undefined, arm,
      "the door opened for a NEUTRAL city though the OTHER side already held a sister city " +
      "of the country");
  }

  // ---- the city-only filter: an enemy-owned BASE in the captured city's country keeps the door
  // open (the manual's neutrality language counts cities; the shipped filter counts cities only) --
  {
    const arm = "pb985-city-only-filter-ignores-base";
    const match = room(
      [city(740, "Ulaanbaatar", 160, 16, null, 94), base(741, "Ulaanbaatar Base", 164, 20, "red", 94)],
      [inf("blue", 160, 16)],
    );
    const events = occupy(match);
    const taken = takes(events);
    want(taken.length === 1 && taken[0].site === 740 && taken[0].from === null, arm,
      "the neutral city take must emit one capture carrying from:null, got " + JSON.stringify(taken));
    const record = swayRecord(match, 94);
    want(Boolean(record) && record.by === "blue", arm,
      "the enemy's BASE in the captured city's country closed the door - the shipped neutrality " +
      "test counts cities only; got " + JSON.stringify(record));
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb985 ok: the first-foothold sway door of occupy() is three load-bearing conjuncts " +
    "- the record lands for a city take in a fully neutral country (control), stays shut for a " +
    "base take, an enemy-city take and a take whose sister city is held by the other side, and " +
    "the neutrality test counts cities only (an enemy-owned base never closes it)");
}