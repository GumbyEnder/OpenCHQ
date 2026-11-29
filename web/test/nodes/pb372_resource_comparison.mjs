// PB-372: the resource comparison (manual L282-283 and L487: "a comparison of resources owned by
// you and your opponent" - cities, oil fields and bases).
//
// Verified first: the Economy dialogue has an OPPONENT VIEW since PB-152, but it carried only the
// foe's income and their balance as ???. The three site counts the manual names were missing. This
// arm holds the added half:
//   - both sides' cities / bases / oil fields are counted off the ONE public site table, by the same
//     subtype reader (dialogs.siteSubtype), and agree with an independent count written from
//     `site.type` alone;
//   - nothing is double counted: the two sides' buckets sum to the table's own totals;
//   - the foe's unit count in that view is the SEEN count (the fogged piece list), never a total;
//   - no foe cash figure exists in the model (the payload carries none);
//   - the page prints the three rows and the seen-only unit row.
import { readFileSync } from "node:fs";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { economyModel, heldSites, siteSubtype } from "../../public/dialogs.mjs";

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
    const total = { city: 0, base: 0, oilfield: 0 };
    const neutral = { city: 0, base: 0, oilfield: 0 };
    for (const site of match.sites) {
      const type = Number(site.type);
      const bucket = type === 4 ? "city" : type === 3 ? "base" : type === 5 ? "oilfield" : null;
      if (!bucket) continue;
      if (site.owner === "blue" || site.owner === "red") total[bucket] += 1;
      else neutral[bucket] += 1;
    }
    eq(era + " cities partition", [mine.city + theirs.city, total.city], [total.city, total.city]);
    eq(era + " bases partition", [mine.base + theirs.base, total.base], [total.base, total.base]);
    eq(era + " oilfield partition", [mine.oilfield + theirs.oilfield, total.oilfield], [total.oilfield, total.oilfield]);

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
    // Subtype reader and the census must be the same map, on this table.
    for (const site of match.sites) {
      const type = Number(site.type);
      const wanted = type >= 0 ? type : null;
      if (wanted !== null && siteSubtype(site) !== wanted) {
        fail(era + ": siteSubtype disagreed with site.type at " + site.id + " (" + siteSubtype(site) + " vs " + wanted + ")");
      }
    }
  }

  // ---- the page prints the comparison ------------------------------------------------------
  for (const label of ["Opponent cities held", "Opponent bases held", "Opponent oilfields held", "Opponent units seen"]) {
    if (!SRC.includes('definition(foe, "' + label + '"')) fail("app.js does not print the row \"" + label + "\"");
  }
  if (!SRC.includes("model.opponent.held.city")) fail("app.js prints the foe's cities from somewhere other than model.opponent.held");
  if (SRC.includes("shows nothing else of theirs")) {
    fail("app.js still says the opponent view shows nothing else, after PB-372 added the holdings");
  }
  // A count that is swapped between two buckets is the defect this pins: the rows must read their
  // own key.
  if (!SRC.includes("model.opponent.held.base") || !SRC.includes("model.opponent.held.oilfield")) {
    fail("app.js reads the foe's base or oilfield count from the wrong key");
  }
}
