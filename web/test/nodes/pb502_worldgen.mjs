// Node test: PB-502 - the concealed era's board is GENERATED (FUN_23aa_054c), not the asset list.
//
// THE FINDING (PM 12308 s2, game 12303): era 4 is the only generated board. 054c builds 84 sites per
// launch - ids 0..0x3f cities, 0x40..0x53 oil fields - writes one random LAND cell per site, turns
// twelve city centres into subtype 3 with a >=900-unit separation, and 0b46 hands each side ONE
// capital (blue 0x49, red 0x92). Everything else is `& 7`-neutral. The port instead loaded 1986's
// asset list and seeded ownership from the country table: 48 blue sites / 13 cities / 3 wells, with
// both capitals rolled INSIDE that owned territory.
//
// Arms (each failure names its own letter; h is split because the bit is not observable on the wire):
//   (a) the board: 84 sites, ids/type split 64/20, every cell on land, 12 centres subtype 3, and the
//       composition the two measured launches carry {type 4:50, 5:20, 3:12, 1:1, 2:1}.
//   (b) seedOwners treats 9999 as file-owned: exactly 1 blue + 1 red owned site, 82 neutral - and
//       the owned pair IS the capitals. No country/region owner survives.
//   (c) capitals.mjs takes the generator's two: capitalSet.source "generated" at creation and
//       "board" at the LOADER door (PB-753: the board's own subtype write is read back before any
//       roll), the list is exactly the two owned sites, one per side, and match.capitals points at
//       those cells (no roll).
//   (d) zero units: both seats open empty - the measured launch has 0x906 all zero - while a 1942
//       control still carries the archive roster (so the arm is not vacuous).
//   (e) the seed owns the board: same seed -> byte-identical board and capitals; two seeds -> two
//       boards. A pack/unpack round trip keeps the cells, capitals and known bits.
//   (f) the file eras are untouched: 1942/1986/2023 still open on their own asset rosters.
//   (g) the 12-centre rule: twelve subtype-3 cities, every pair at least 900 units apart.
//   (h1) the fog MATCH arm (server state): every neutral site's known mask is 0, blue's capital
//        carries 0x08 only, red's 0x10 only.
//   (h2) the fog WIRE arm (seat payload): Blue at r0 sees EXACTLY one site row - its own capital -
//        and payload.capitals carries blue only; the neutral 82 do not ride the seat list, and a row
//        this seat sweeps into knowledge appears on the next read (PB-484b still holds). Red's
//        capital is absent from Blue's payload and from its capitals map while hidden (PB-490).
//   (i) the oil readout: 9999 Blue r0, no orders, held 10000, in 200, out 200, unmet false, dry
//       false - and held stays flat at 10000 over 20 real ticks (in == out, no owned field, no unit).
//
// Mutant battery: web/test/mutants/pb502_worldgen_mutants.py (M-1..M-8, declared in frodo 12314 s6).
import { boardPayload, matchSites } from "../../server/board.mjs";
import { capitalSetFor, openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { meterOf, oilReadout } from "../../server/resources.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { forSeat } from "../../server/view.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import {
  CAPITAL_MIN_DIST2,
  CENTRE_COUNT,
  CENTRE_RADIUS_UNITS,
  CITY_IDS,
  SITE_COUNT,
  distanceSquared,
  distanceUnits,
  generateWorld,
} from "../../server/worldgen.mjs";

export const name = "pb502_worldgen";

const CONCEALED = "9999";
const BLUE = 0x08;
const RED = 0x10;

function fail(message) {
  throw new Error("pb502: " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail("(" + label + ") expected " + b + ", got " + a);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

const TERRAIN_WATER = new Set([0, 2, 3]);

function boardOf() {
  const board = boardPayload();
  must("a", board && Array.isArray(board.cells), "the board payload carries no cells (OPENCHQ_DATA?)");
  return board;
}

// A generated match through the product door: openMatch then seedOwners, the two calls lobby.opened
// makes. No fixture sites - the era supplies its own board.
function concealed(seed) {
  const match = openMatch(CONCEALED, matchSites(CONCEALED), seed === undefined ? {} : { seed });
  seedOwners(match);
  return match;
}

function ownersOf(match) {
  const out = { blue: 0, red: 0, neutral: 0 };
  for (const site of match.sites) {
    if (site.owner === "blue") out.blue += 1;
    else if (site.owner === "red") out.red += 1;
    else out.neutral += 1;
  }
  return out;
}

function typeCounts(match) {
  const out = {};
  for (const site of match.sites) {
    const type = siteTypeOf(site);
    out[type] = (out[type] || 0) + 1;
  }
  return out;
}

function fingerprint(match) {
  return match.sites
    .map((site) => [site.id, site.x, site.y, siteTypeOf(site), site.owner, Number(site.known) || 0]
      .join("|"))
    .join(";");
}

export async function run() {
  const board = boardOf();
  const match = concealed(7);

  // ---- (b) ownership: the generator owns exactly the two capitals --------------------------------
  // Ownership is graded BEFORE the board's shape on purpose: a build that falls back to the
  // asset-list board fails on the OWNER set first (48 country-owned sites), which is the arm a
  // fallback must red - not on a site count.
  eq("b", ownersOf(match), { blue: 1, red: 1, neutral: 82 });
  const blueSite = match.sites.find((site) => site.owner === "blue");
  const redSite = match.sites.find((site) => site.owner === "red");
  must("b", Boolean(blueSite && redSite), "the board lost an owned capital");
  eq("b", siteTypeOf(blueSite), 1);
  eq("b", siteTypeOf(redSite), 2);
  // Region/country seeding would have produced dozens of owners; nothing but the pair may be owned.
  eq("b", match.sites.filter((site) => site.owner !== null).map((site) => Number(site.id)).length, 2);
  // And seeding is once: a second call must not re-decide the board.
  seedOwners(match);
  eq("b", ownersOf(match), { blue: 1, red: 1, neutral: 82 });

  // ---- (a) the board's shape, on the shipped terrain ---------------------------------------------
  eq("a", match.sites.length, SITE_COUNT);
  eq("a", typeCounts(match), { 1: 1, 2: 1, 3: 12, 4: 50, 5: 20 });
  for (const site of match.sites) {
    const id = Number(site.id);
    const type = siteTypeOf(site);
    // 054c:16808-16815 - the id split decides the type before any cell is drawn.
    if (id < CITY_IDS) {
      must("a", type !== 5, "city id " + id + " came out as an oil field");
    } else {
      must("a", type === 5, "oil id " + id + " came out as type " + type);
    }
    const cell = board.cells[Number(site.y) * board.width + Number(site.x)];
    must("a", !TERRAIN_WATER.has(cell), "site " + id + " sits on water cell " + cell +
      " at " + site.x + "," + site.y);
  }
  must("a", match.sites.filter((site) => siteTypeOf(site) === 3 && Number(site.id) < CITY_IDS).length === 12,
    "a centre is not a city id (the 12 are drawn from the 64 cities)");

  // ---- (c) the capital set is the generator's pair, not a roll -----------------------------------
  eq("c", match.capitalSet.source, "generated");
  eq("c", match.capitalSet.list.length, 2);
  eq("c", match.capitalSet.list.map((row) => row.owner).sort(), ["blue", "red"]);
  eq("c",
    match.capitalSet.list.map((row) => Number(row.siteId)).sort((a, b) => a - b),
    match.sites.filter((site) => site.owner === "blue" || site.owner === "red")
      .map((site) => Number(site.id)).sort((a, b) => a - b));
  eq("c", match.capitals.blue, { x: Number(blueSite.x), y: Number(blueSite.y) });
  eq("c", match.capitals.red, { x: Number(redSite.x), y: Number(redSite.y) });
  // The exe's separation: red's capital is more than 0x5db (1499) SQUARED tiles from blue's
  // (054c:16912, uVar9 = FUN_188b_0216's dx*dx+dy*dy). PB-511: the metric, not a converted one.
  must("c", distanceSquared(match.capitals.blue, match.capitals.red) > CAPITAL_MIN_DIST2,
    "the two capitals are " + distanceSquared(match.capitals.blue, match.capitals.red) +
    " squared tiles apart, at or under 0x5db = " + CAPITAL_MIN_DIST2);
  // The generated set did not come through capitals.mjs's roll. PB-753: the door reads the BOARD's
  // own subtype write first (`source: "board"` - the generator's two 0b46 capitals), and `"rolled"`
  // is what only a board with no mark at all gets. A build that falls back to the roll reds here.
  eq("c", capitalSetFor(CONCEALED, match.sites, 7).source, "board");

  // ---- (d) zero units, both seats, with a live control ------------------------------------------
  eq("d", match.pieces.length, 0);
  eq("d", forSeat(match, "blue").pieces.length, 0);
  eq("d", forSeat(match, "red").pieces.length, 0);
  // 1942 opens with the archive roster in this same build: the arm is about era 4, not about a
  // fixture that forgot to place pieces.
  const control = openMatch("1942", matchSites("1942"));
  must("d", control.pieces.length > 0, "the 1942 control opens empty too, so (d) proves nothing");

  // ---- (e) the seed owns the board --------------------------------------------------------------
  const again = concealed(7);
  eq("e", fingerprint(again), fingerprint(match));
  eq("e", again.capitalSeed, match.capitalSeed);
  const other = concealed(8);
  must("e", fingerprint(other) !== fingerprint(match), "two seeds produced the same board");
  must("e", JSON.stringify(other.capitals) !== JSON.stringify(match.capitals),
    "two seeds produced the same capital cells");
  // Same seed through the pure generator too (the lobby's door is not the only reader).
  eq("e", JSON.stringify(generateWorld(7, board).sites), JSON.stringify(generateWorld(7, board).sites));
  // A saved room keeps the generated cells, the capitals and the known bits.
  const packed = packMatch(match);
  const loaded = unpackMatch(JSON.parse(JSON.stringify(packed)));
  eq("e", fingerprint(loaded), fingerprint(match));
  eq("e", loaded.capitalSet.list.map((row) => Number(row.siteId)).sort(),
    match.capitalSet.list.map((row) => Number(row.siteId)).sort());
  eq("e", loaded.capitals, match.capitals);

  // ---- (f) the file eras are untouched (suite-wide green is the other half) ---------------------
  for (const era of ["1942", "1986", "2023"]) {
    const sites = matchSites(era, board);
    const opened = openMatch(era, sites);
    eq("f", opened.sites.length, sites.length);
    eq("f", opened.capitalSet.source === "generated", false);
  }
  must("f", match.sites.length !== matchSites(CONCEALED, board).length,
    "the concealed board still carries the asset-list roster");

  // ---- (g) the 12-centre rule -------------------------------------------------------------------
  const centres = match.sites.filter((site) => siteTypeOf(site) === 3);
  eq("g", centres.length, CENTRE_COUNT);
  for (let i = 0; i < centres.length; i++) {
    for (let j = i + 1; j < centres.length; j++) {
      const gap = distanceUnits(centres[i], centres[j]);
      must("g", gap >= CENTRE_RADIUS_UNITS,
        "centres " + centres[i].id + "/" + centres[j].id + " are " + gap + " units apart");
    }
  }

  // ---- (h1) the known mask in server state -------------------------------------------------------
  for (const site of match.sites) {
    const mask = Number(site.known) || 0;
    if (site.owner === "blue") {
      eq("h1", mask, BLUE);
    } else if (site.owner === "red") {
      eq("h1", mask, RED);
    } else {
      eq("h1", mask, 0);
    }
  }
  eq("h1", match.sites.filter((site) => (Number(site.known) || 0) === (BLUE | RED)).length, 0);

  // ---- (h2) the seat's wire list ----------------------------------------------------------------
  const blueView = forSeat(match, "blue");
  eq("h2", blueView.sites.map((site) => Number(site.id)), [Number(blueSite.id)]);
  eq("h2", blueView.sites[0].owner, "blue");
  eq("h2", Object.prototype.hasOwnProperty.call(blueView.sites[0], "known"), false);
  eq("h2", Object.keys(blueView.capitals).sort(), ["blue"]);
  must("h2", !blueView.capitals.red, "Blue's payload carries red's capital point while hidden (PB-490)");
  const redView = forSeat(match, "red");
  eq("h2", redView.sites.map((site) => Number(site.id)), [Number(redSite.id)]);
  eq("h2", Object.keys(redView.capitals).sort(), ["red"]);
  // A neutral row this seat's own sweep marks appears on the next read - the gate is per site and
  // per seat, not a set-wide flag.
  const neutral = match.sites.find((site) => site.owner === null && siteTypeOf(site) === 4);
  must("h2", Boolean(neutral), "the fixture found no neutral city");
  neutral.known = BLUE;
  const swept = forSeat(match, "blue");
  must("h2", swept.sites.some((site) => Number(site.id) === Number(neutral.id)),
    "a neutral row carrying blue's own known bit is still off Blue's list");
  must("h2", !forSeat(match, "red").sites.some((site) => Number(site.id) === Number(neutral.id)),
    "blue's bit put the row on red's list too");
  neutral.known = 0;

  // ---- (i) the oil readout at r0 and over 20 real ticks -----------------------------------------
  const oil = oilReadout(match, "blue");
  eq("i", [oil.held, oil.in, oil.out, oil.unmet, oil.dry], [10000, 200, 200, false, false]);
  eq("i", [oil.wells, oil.fields, oil.cities, oil.pieces, oil.air], [0, 0, 0, 0, 0]);
  const redOil = oilReadout(match, "red");
  eq("i", [redOil.held, redOil.in, redOil.out, redOil.unmet, redOil.dry], [10000, 200, 200, false, false]);
  must("i", Boolean(meterOf(match, "blue", "fuel")), "the seat carries no fuel meter");
  eq("i", meterOf(match, "blue", "fuel").held, 10000);

  match.clock = "running";
  const trail = [];
  for (let round = 1; round <= 20; round++) {
    tickMatch(match);
    const now = oilReadout(match, "blue");
    trail.push({
      round: Number(match.round),
      held: now.held,
      in: now.in,
      out: now.out,
      unmet: now.unmet,
      dry: now.dry,
      fuel: meterOf(match, "blue", "fuel").held,
      cash: match.sides.blue.cash,
    });
  }
  const drifted = trail.filter((row) =>
    row.held !== 10000 || row.fuel !== 10000 || row.in !== 200 || row.out !== 200 ||
    row.unmet !== false || row.dry !== false);
  must("i", drifted.length === 0,
    "the reserve moved with no orders and no owned field: " + JSON.stringify(drifted.slice(0, 3)));
  // The 20-round table the card's note (j) carries, printed once so the report can quote it without
  // re-running the leg: port fuel and cash at r0/r10/r20.
  const at = (round) => trail.find((row) => row.round === round);
  console.log("pb502 note (j): r0 fuel 10000 cash 50000; r10 fuel " + at(10).fuel + " cash " + at(10).cash +
    "; r20 fuel " + at(20).fuel + " cash " + at(20).cash);
}
