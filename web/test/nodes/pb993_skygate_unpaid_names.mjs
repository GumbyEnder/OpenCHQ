// PB-993: a gate-skipped payday must still SAY WHICH cities went unpaid - and the sentence's four
// formatting rungs are this pin. Manual p.27 (70-page edition, verified against the printed page):
// "Each round, each of your cities produces 50 million dollars in income" - the payday the sky gate
// can cut. Manual p.30 (verified): "Production Reduction: After a certain number of nukes have been
// dropped ... All city production is reduced by 25 per cent or more when this occurs." The port
// decodes the cut as a 5n-per-cent roll (PB-156 / PB-564) and, since PB-233 AC(b), a skipped payday
// names the cities it took with the gate's own numbers, "so the player can see the rule instead of a
// purse that silently did not fill" (economy.mjs, the PB-233 comment at the gate). This pin grades
// the NAME LIST itself - the rung pb233 reaches for but never measures.
//
// Verify-first census (this card, house rule #19219 item 3; full notes in
// /mnt/nas/host-ops/openchq/pb993/census-notes.md): the economy/oil/capture/buy domain is densely
// pinned - the gate arithmetic and ladder by pb564_fifth_nuke_gate and pb233 b(i)/b(ii), the
// legibility CORE (roll, per cent, detonations, first city name, other side paid, exactly two draws)
// by pb233 b(iii)/b(iv), the paying-site COUNT formula by pb150/pb363/pb360/pb937, the credit clamp
// by pb151, the fuel bar by pb483, and UNMERGED pb981 grades the order-free rationing OUTCOME via
// billPieceMeters (explicitly not which piece), pb960 the buy era door, pb985 the neutral-takeover
// sway, pb966 the well-take tally, pb858 the buy readiness ring. An overlap scan of every unmerged
// sibling branch for payingCities / cityNames / income_skipped / "went unpaid" / "No pay this
// round" found NO HITS, and payingCities itself has zero direct test-tree references. What is dark
// is the formatting: pb233's fixture requires a non-empty expected list and asserts only the FIRST
// name, the real board has one capital per side and every city named, and no pin measures the
// eight-name cap, the empty branch, the free-capital choice, or the coordinate fallback.
//
// Lineage, not defect: the named sentence is the port's own wording - the manual states the rule
// (p.30), not the wire text. Which capital the list drops on a multi-capital side is the port's
// stable choice (the id-sorted first); the count contract (type-4 cities plus every capital after
// the first - ONE capital pays nothing) is PB-150/PB-363's and is not re-graded here. The census
// carries this card's marking; the header stays off the ledger's tracked tokens on purpose.
//
// Arms (pay() on hand-built rooms; the skip seed is SEARCHED at runtime off the shipped nuke stream,
// never frozen - blue's roll must cut at 5 detonations while red's pays, so exactly one gate-skip
// event exists per room and the graded side is unambiguous):
//   (pb993-unpaid-names-truncated)        A. ten paying cities: the note shows the first eight by
//                                          name and "and 2 more", while the event's cityNames and
//                                          cities keep EVERY name - the cap decorates the sentence,
//                                          it never truncates the record
//   (pb993-unpaid-empty-list)             B. a side whose only capital-eligible site is the free
//                                          capital: cities 0, cityNames empty, and the note's other
//                                          branch - "you hold no paying city", no unpaid list
//   (pb993-free-capital-excluded-by-id)   C. two capitals with scrambled ids and a scrambled scan
//                                          order: the id-sorted FIRST capital (smallest id) is the
//                                          one dropped, and the list is id-sorted, not scan-ordered
//   (pb993-unpaid-coordinate-fallback)    D. a paying city with no usable name prints its
//                                          coordinates, in the singular note ("this city")
import { openMatch } from "../../server/match.mjs";
import { atWar } from "../wartime.mjs";
import { pay, seedOwners, incomeGateDetail } from "../../server/economy.mjs";
import { cityIncome } from "../../server/rules.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

const NATO = ["ALPHA", "BRAVO", "CHARLIE", "DELTA", "ECHO", "FOXTROT", "GOLF", "HOTEL", "INDIA", "JULIET"];

// Hand-built rows: the paying buckets read the subtype (sitetype.mjs: 4 -> city, 1 -> capital), and
// the owner is set outright so seedOwners (called again inside pay()) is a no-op on these sites.
const city = (id, name, x, y) => ({ id, name, x, y, kind: "city", type: 4, owner: "blue" });
const redCity = (id, name, x, y) => ({ id, name, x, y, kind: "city", type: 4, owner: "red" });
const cap = (id, name, x, y) => ({ id, name, x, y, kind: "capital", type: 1, owner: "blue" });

function room(sites, seed) {
  const match = atWar(openMatch("1986", []));
  match.sites = sites.map((s) => ({ ...s }));
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  match.round = 1; // payEvery is 1 (Manual p.27): any positive round is a payday round
  match.over = false;
  match.nukes = { detonated: 5 }; // the 5th detonation: the 25-per-cent level pb564 grades
  match.capitalSeed = seed;
  seedOwners(match);
  return match;
}

// The same two draws pay() will make (SIDES is blue-then-red, one roll each), on a throwaway room:
// the first seed whose blue roll cuts while red's pays. Deterministic off the shipped stream; a
// config that disarms the nukes makes this search fail loudly rather than grade nothing.
function skipSeed(sites) {
  for (let seed = 1; seed <= 400; seed += 1) {
    const match = room(sites, seed);
    const blue = incomeGateDetail(match, "blue");
    const red = incomeGateDetail(match, "red");
    if (!blue.paid && red.paid) return { seed, roll: blue.roll };
  }
  return null;
}

export async function run() {
  // The shipped config is ARMED; the gate below is only live with it (PB-233 f shared helper).
  assertShippedNukesArmed();

  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };
  const eqJson = (actual, expected, arm, msg) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      fails.push("(" + arm + ") " + msg + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
    }
  };
  const perCity = cityIncome();

  // One payday per room: the searched seed cuts blue and pays red, so exactly one gate-skip exists
  // and the purse moves only on the paid side. Returns the skip event or null (arm already red).
  function payOnce(sites, arm) {
    const found = skipSeed(sites);
    want(Boolean(found), arm, "no seed in 1..400 cuts blue's payday at 5 detonations while red is paid");
    if (!found) return null;
    const match = room(sites, found.seed);
    const blueBefore = match.sides.blue.cash;
    const redBefore = match.sides.red.cash;
    const events = pay(match);
    const skips = events.filter((e) => e.type === "income_skipped" && e.reason === "gate");
    want(skips.length === 1, arm, "exactly one gate skip is expected, got " + skips.length);
    want(match.sides.blue.cash === blueBefore, arm,
      "the skipping side's purse must not move: " + blueBefore + " -> " + match.sides.blue.cash);
    want(match.sides.red.cash === redBefore + perCity, arm,
      "the paid side must fill by one city income (" + perCity + "): " + redBefore + " -> " + match.sides.red.cash);
    if (skips.length !== 1) return null;
    const skip = skips[0];
    want(skip.side === "blue", arm, "the skipping side must be blue, got " + skip.side);
    want(skip.detonated === 5, arm, "the gate must report the 5th detonation, got " + skip.detonated);
    want(skip.note.includes(skip.percent + " per cent"), arm,
      "the note must carry the gate's own per cent: " + skip.note);
    want(skip.note.includes("rolled " + skip.roll), arm,
      "the note must carry the gate's own roll: " + skip.note);
    return skip;
  }

  // ---- A. the eight-name cap decorates the sentence, it never truncates the record --------------
  {
    const arm = "pb993-unpaid-names-truncated";
    const skip = payOnce([
      cap(1, "Washington", 79, 44),
      ...NATO.map((name, i) => city(10 + i, name, 60 + i, 40)),
      redCity(30, "Kiev", 180, 22),
    ], arm);
    if (skip) {
      want(skip.cities === NATO.length, arm,
        "the event must carry all ten paying cities, got " + skip.cities);
      eqJson(skip.cityNames, NATO, arm, "cityNames must keep every name past the eighth");
      const shown = NATO.slice(0, 8).join(", ");
      want(skip.note.includes(shown), arm, "the note must show the first eight names: " + skip.note);
      want(skip.note.includes("and " + (NATO.length - 8) + " more"), arm,
        "the note must cap at eight names with the count of the rest: " + skip.note);
      want(!skip.note.includes("INDIA") && !skip.note.includes("JULIET"), arm,
        "the note must not name the ninth and tenth cities: " + skip.note);
      want(skip.note.includes("these cities went unpaid"), arm,
        "a plural list takes the plural note: " + skip.note);
    }
  }

  // ---- B. the empty list says so, in its own words ----------------------------------------------
  {
    const arm = "pb993-unpaid-empty-list";
    const skip = payOnce([
      cap(1, "Washington", 79, 44), // the free capital: the only site a capital-eligible side holds
      redCity(30, "Kiev", 180, 22),
    ], arm);
    if (skip) {
      want(skip.cities === 0, arm, "a capital-only side has no paying cities, got " + skip.cities);
      eqJson(skip.cityNames, [], arm, "the event must carry an empty name list");
      want(skip.note.includes("you hold no paying city"), arm,
        "the empty branch must say the side holds no paying city: " + skip.note);
      want(!skip.note.includes("went unpaid"), arm,
        "the empty branch must not print an unpaid list: " + skip.note);
    }
  }

  // ---- C. the id-sorted FIRST capital is the free one, and the list is id-sorted ----------------
  {
    const arm = "pb993-free-capital-excluded-by-id";
    // Scan order deliberately scrambled against id order: cap 99 first, cap 10 last.
    const skip = payOnce([
      cap(99, "Later Capital", 70, 44),
      city(50, "Middle City", 72, 42),
      cap(10, "First Capital", 79, 44),
      redCity(30, "Kiev", 180, 22),
    ], arm);
    if (skip) {
      want(skip.cities === 2, arm, "two capitals and one city leave two paying sites, got " + skip.cities);
      eqJson(skip.cityNames, ["Middle City", "Later Capital"], arm,
        "the list must be id-sorted and drop the smallest-id capital");
      want(skip.note.includes("these cities went unpaid: Middle City, Later Capital"), arm,
        "the note must name the kept sites in id order: " + skip.note);
      want(!skip.note.includes("First Capital"), arm,
        "the dropped capital must not be named: " + skip.note);
    }
  }

  // ---- D. an unnamed paying city prints its coordinates, in the singular ------------------------
  {
    const arm = "pb993-unpaid-coordinate-fallback";
    const skip = payOnce([
      city(40, "", 7, 9),
      redCity(30, "Kiev", 180, 22),
    ], arm);
    if (skip) {
      want(skip.cities === 1, arm, "one unnamed city is still a paying city, got " + skip.cities);
      eqJson(skip.cityNames, ["7,9"], arm, "a city with no usable name must print its coordinates");
      want(skip.note.includes("this city went unpaid: 7,9"), arm,
        "the singular note must carry the coordinates: " + skip.note);
    }
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb993 ok: a gate-skipped payday names its unpaid cities - eight by name with 'and N more' "
    + "past the cap while the record keeps every name, the empty list says 'you hold no paying city', "
    + "the id-sorted first capital is the free one, and an unnamed city prints its coordinates");
}