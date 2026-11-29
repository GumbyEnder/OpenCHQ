// PB-372: the resource comparison (manual L282-283 and L487: "a comparison of resources owned by
// you and your opponent" - cities, oil fields and bases).
//
// Verified first: the Economy dialogue has an OPPONENT VIEW since PB-152, but it carried only the
// foe's income and their balance as ???. The three site counts the manual names were missing. This
// arm holds the added half:
//   - both sides' cities / bases / oil fields are counted off the ONE public site table, by the same
//     subtype reader (dialogs.siteSubtype), and agree with an independent count written from
//     `site.type` alone;
//   - nothing is double counted: the two sides' buckets sum to the table's OWNED total, and the
//     unowned residue is asserted as its own number rather than folded in or dropped;
//   - the foe's unit count in that view is the SEEN count (the fogged piece list), never a total;
//   - no foe cash figure exists in the model (the payload carries none);
//   - the page prints the three rows and the seen-only unit row.
import { readFileSync } from "node:fs";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { economyModel, heldRows, heldSites, siteSubtype } from "../../public/dialogs.mjs";

export const name = "pb372_resource_comparison";

const SRC = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");

function fail(message) {
  throw new Error("pb372: " + message);
}

function eq(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(what + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
}

// An independent count straight off the site table, with the subtype map written out here rather
// than read from the module under test.
function census(sites, side) {
  const out = { city: 0, base: 0, oilfield: 0, capital: 0, dock: 0 };
  for (const site of sites) {
    if (!site || site.owner !== side) continue;
    const type = Number(site.type);
    if (type === 4) out.city += 1;
    else if (type === 3) out.base += 1;
    else if (type === 5) out.oilfield += 1;
    else if (type === 1 || type === 2) out.capital += 1;
    else if (site.kind === "dock" || site.kind === "docks") out.dock += 1;
  }
  return out;
}

export async function run(ctx) {
  const { config } = ctx;
  const board = boardPayload();
  for (const era of ["1942", "1986"]) {
    const match = openMatch(era, matchSites(era, board));
    match.peace = { ...(match.peace || {}), active: false };
    const view = forSeat(match, "blue");

    const room = {
      era,
      you: "blue",
      sites: view.sites,
      pieces: view.pieces,
      seat: view.seat,
      // PB-152's block, the one the toggle is gated on. The foe's holdings do not come from here.
      opponent: { income: { cities: Number(view.seat && view.seat.income && view.seat.income.cities) || 0, amount: 0 } },
      shop: [],
      satellites: Array.isArray(view.satellites) ? view.satellites : [],
    };
    const model = economyModel(room);
    if (!model.opponent) fail(era + ": the model lost the opponent block, so the toggle would vanish");
    if (!model.opponent.held) fail(era + ": the opponent block carries no site holdings (PB-372)");

    const mine = census(match.sites, "blue");
    const theirs = census(match.sites, "red");
    eq(era + " your cities", model.held.city, mine.city);
    eq(era + " your bases", model.held.base, mine.base);
    eq(era + " your oilfields", model.held.oilfield, mine.oilfield);
    eq(era + " their cities", model.opponent.held.city, theirs.city);
    eq(era + " their bases", model.opponent.held.base, theirs.base);
    eq(era + " their oilfields", model.opponent.held.oilfield, theirs.oilfield);

    // The comparison has to be a partition of the table, not two overlapping reads of it.
    // A site with no owner (a neutral settlement) belongs to neither column, so the partition is
    // over OWNED sites and the neutral residue is asserted as its own number rather than dropped.
    // This grades the MODULE's two buckets against an independent owned total; the earlier form
    // compared census() with itself and could not fail whatever the module did.
    const owned = { city: 0, base: 0, oilfield: 0 };
    const neutral = { city: 0, base: 0, oilfield: 0 };
    for (const site of match.sites) {
      const type = Number(site.type);
      const bucket = type === 4 ? "city" : type === 3 ? "base" : type === 5 ? "oilfield" : null;
      if (!bucket) continue;
      if (site.owner === "blue" || site.owner === "red") owned[bucket] += 1;
      else neutral[bucket] += 1;
    }
    // The residue is a board fact, written down: 1942 has one unowned city; 1986 has nine unowned
    // cities and one unowned field. If the board moves, this pin has to move with it.
    const NEUTRAL = {
      "1942": { city: 1, base: 0, oilfield: 0 },
      "1986": { city: 9, base: 0, oilfield: 1 },
    };
    eq(era + " neutral residue", neutral, NEUTRAL[era]);
    for (const key of ["city", "base", "oilfield"]) {
      eq(era + " " + key + " partition (model vs owned census)",
        model.held[key] + model.opponent.held[key], owned[key]);
    }

    // The foe's UNITS are the seat's seen count, never a total: the fogged piece list is the only
    // source, and it is strictly smaller than the match's red pieces on this board.
    const seenRed = view.pieces.filter((piece) => piece.side === "red").length;
    const trueRed = match.pieces.filter((piece) => piece.side === "red").length;
    eq(era + " foe units seen", model.units.known, seenRed);
    if (seenRed >= trueRed) fail(era + ": the fog hid nothing (" + seenRed + " of " + trueRed + "), so the seen-only row is vacuous");
    if (Object.hasOwn(model.opponent, "cash") || Object.hasOwn(model.opponent, "balance")) {
      fail(era + ": the opponent block grew a cash field; the payload carries none and the original prints ???");
    }
    // A room with no opponent block still gives the player a full own-side reading.
    const solo = economyModel({ you: "blue", sites: view.sites, pieces: view.pieces, seat: view.seat });
    if (solo.opponent !== null) fail(era + ": an opponent block appeared from a room that had none");
    eq(era + " own cities without an opponent", solo.held.city, mine.city);
  }

  // The subtype reader's fallback path: when the board carries no type byte the kind decides, and a
  // present type byte wins over the kind (PB-162: 1986 draws six bases and three capitals as "city").
  // The old check compared siteSubtype(site) to site.type on the real table, which the reader returns
  // by definition and so could not fail; this grades the branch that can.
  eq("subtype kind fallback", {
    city: siteSubtype({ kind: "city" }),
    capital: siteSubtype({ kind: "capital" }),
    base: siteSubtype({ kind: "base" }),
    facility: siteSubtype({ kind: "facility" }),
    dock: siteSubtype({ kind: "dock" }),
    unknown: siteSubtype({ kind: "nope" }),
    missing: siteSubtype(null),
    typedWins: siteSubtype({ type: 3, kind: "city" }),
  }, { city: 4, capital: 1, base: 3, facility: 5, dock: 0, unknown: 0, missing: 0, typedWins: 3 });

  // ---- the page prints the comparison ------------------------------------------------------
  // PB-372 rider (manual L283 and L487, "a comparison of resources owned by you and your opponent...
  // including the number of each that you hold"): every held row prints BOTH numbers, the foe's first
  // and the player's in "(you N)". Asserted three ways per row: heldRows carries each side's number,
  // the rendered text is exactly "<foe> (you <you>)", and the text PARSES into those two numbers - so
  // a mutant that drops the parenthetical or swaps the two numbers reds here rather than passing a
  // string compare against its own output.
  for (const era of ["1942", "1986"]) {
    const match = openMatch(era, matchSites(era, board));
    match.peace = { ...(match.peace || {}), active: false };
    const view = forSeat(match, "blue");
    const model = economyModel({
      era,
      you: "blue",
      sites: view.sites,
      pieces: view.pieces,
      seat: view.seat,
      opponent: { income: { cities: 0, amount: 0 } },
      shop: [],
      satellites: Array.isArray(view.satellites) ? view.satellites : [],
    });
    const mine = census(match.sites, "blue");
    const theirs = census(match.sites, "red");
    const rows = heldRows(model);
    eq(era + " held row labels", rows.map((row) => row.label), ["Cities held", "Bases held", "Oilfields held"]);
    for (const row of rows) {
      eq(era + " " + row.key + " row foe number", row.foe, theirs[row.key]);
      eq(era + " " + row.key + " row you number", row.you, mine[row.key]);
      eq(era + " " + row.key + " row text", row.value, theirs[row.key] + " (you " + mine[row.key] + ")");
      const parsed = /^(\d+) \(you (\d+)\)$/.exec(row.value);
      if (!parsed) fail(era + " " + row.key + " row is not '<foe> (you <you>)': " + JSON.stringify(row.value));
      eq(era + " " + row.key + " row text parses the foe's number", Number(parsed[1]), theirs[row.key]);
      eq(era + " " + row.key + " row text parses your number", Number(parsed[2]), mine[row.key]);
    }
    // A paired row that printed the foe twice would still parse, so require the discriminator row to
    // carry two different numbers. Cities differ in both eras (1942 16/29, 1986 10/29); 1986's bases
    // are 6 and 6, so the base row is graded by the two independent censuses above, not by difference.
    const cities = rows.find((row) => row.key === "city");
    if (cities.foe === cities.you) {
      fail(era + ": the cities row reads the same number on both sides, so the pairing is vacuous on this board");
    }
  }

  // The page paints those strings, from that helper - not a foe-only figure typed into the DOM code.
  if (!/for \(const row of heldRows\(model\)\) definition\(foe, row\.label, row\.value\)/.test(SRC)) {
    fail("app.js does not paint the held rows from heldRows(model)");
  }
  if (!SRC.includes('definition(foe, "Opponent units seen"')) fail("app.js does not print the seen-only unit row");
  if (SRC.includes('definition(foe, "Cities held"') || SRC.includes('definition(foe, "Opponent cities held"')) {
    fail("app.js types a held row instead of taking it from heldRows");
  }
  if (SRC.includes("shows nothing else of theirs")) {
    fail("app.js still says the opponent view shows nothing else, after PB-372 added the holdings");
  }
}
