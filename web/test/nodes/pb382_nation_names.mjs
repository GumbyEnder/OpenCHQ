// PB-382 - a nation named in a sentence is named in full, from ONE server table.
//
// The symptom (PM 10908, from the served b7f92ae 1986 room): the aid toast read
//   "Foreign aid to Kamchatskiy: USSR ter has gone neutral."
// "USSR ter" is the archive's own shorthand in the baked country list (game_meta.json
// countries[34], beside countries[33] = "USA ter"), so the sentence was right and the name was a
// field abbreviation. PB-385's note in web/data/oilRegions.json reserves `extension.overrides` as
// the seam: the bake stays untouched and the name is fixed where every reader already looks.
//
// What fails if this node is removed:
//   (n1-full-name)   a name in the table is a clipped field again - the "ter" shape, a trailing
//                    period, or the archive's own shorthand reachable through the table - so the
//                    bug can come back through any id, not only the two that showed it;
//   (n2-one-table)   the bake is edited instead of overridden, an override points past the table,
//                    an id in the table has no name, or the table stops being bake + extension;
//   (n3-all-ids)     an id a board can carry (any era's site, any mapped oil region, any extension
//                    row) has no name to give a sentence;
//   (n4-sentence)    the aid sentence does not name the nation in full (it reads the bake directly,
//                    or it names the city's own field instead of the table);
//   (n5-page)        the page is handed a name table of its own instead of the server's, so the
//                    hover and the sentence can drift apart.
//
// Arm order is the mutant order: a clipped name is caught before the table it sits in, the table
// before the ids it serves, and the ids before the two readers.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { bakedCountries, countries, countryName } from "../../server/countries.mjs";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { forSeat } from "../../server/view.mjs";
import { countryExtension, oilRegions } from "../../server/oilfields.mjs";
import { siteHoverLine } from "../../public/command.mjs";

export const name = "pb382_nation_names";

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

const here = path.dirname(fileURLToPath(import.meta.url));
const world = JSON.parse(readFileSync(path.join(here, "..", "..", "data", "world.json"), "utf8"));

const ERAS = ["1918", "1942", "1986", "2023"];
const named = (id) => Number.isInteger(id) && typeof countryName(id) === "string" && countryName(id).length > 0;

// The archive's two abbreviated rows, and the full names the port resolves them to. Both live in
// web/data/oilRegions.json's extension.overrides; the archive strings must survive in the bake.
const ARCHIVE_SHORTHAND = { 33: "USA ter", 34: "USSR ter" };
const FULL_NAMES = { 33: "USA territories", 34: "USSR territories" };

// The shapes a clipped archive field can take. A nation's name may not end on one.
const CLIPPED = /(\bter|\bterr|\bterr\.|\bgov|\bprov|\bis\.?|\bSt\.?|\.)\s*$/i;
const wordBound = (text) => new RegExp("\\b" + String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i");

// One seat, one red city in the territories nation (country 34) and the opponent's capital in its
// own nation - the 1986 shape the toast was read from, cut down to the arms that matter.
function fixture() {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.sides.blue.cash = 500000;
  match.sides.red.cash = 500000;
  match.pieces = [];
  const city = (id, cityName, x, y, owner, country) => ({ id, name: cityName, x, y, kind: "city", owner, country_id: country });
  match.sites = [
    city(10, "Washington", 80, 40, "blue", 0),
    city(60, "Kamchatskiy", 190, 12, "red", 34),
    city(90, "Moscow", 183, 25, "red", 1),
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

export async function run() {
  const bake = bakedCountries();
  const table = countries();
  const extension = countryExtension();

  // ---- (n1-full-name): no name the server can print is a clipped field ------------------------
  const clipped = table
    .map((value, id) => (CLIPPED.test(String(value || "")) ? id + ":" + value : null))
    .filter((row) => row !== null);
  eq("(n1-full-name) names still reading as an abbreviated field", clipped, []);
  const shorthandLeft = Object.entries(ARCHIVE_SHORTHAND)
    .filter(([, short]) => table.some((value) => wordBound(short).test(String(value || ""))))
    .map(([id, short]) => id + ":" + short);
  eq("(n1-full-name) archive shorthand still reachable through the table", shorthandLeft, []);
  eq("(n1-full-name) the two territories nations read in full",
    [table[33], table[34]], [FULL_NAMES[33], FULL_NAMES[34]]);

  // ---- (n2-one-table): the bake keeps the archive's bytes; the override is the only seam -------
  eq("(n2-one-table) the bake still carries the archive's shorthand",
    [bake.length, bake[33], bake[34]], [38, ARCHIVE_SHORTHAND[33], ARCHIVE_SHORTHAND[34]]);
  eq("(n2-one-table) the override set is exactly the two abbreviated ids",
    Object.keys(extension.overrides).sort(), ["33", "34"]);
  eq("(n2-one-table) the table is the bake plus the extension rows and nothing else",
    table.length, bake.length + extension.names.length);
  const empty = table
    .map((value, id) => (typeof value === "string" && value.trim() ? null : id))
    .filter((id) => id !== null);
  eq("(n2-one-table) ids in the table with no name", empty, []);
  eq("(n2-one-table) an id past the table has no name and is not invented",
    [countryName(-1), countryName(table.length), countryName(null)], [null, null, null]);

  // ---- (n3-all-ids): every id a board can carry resolves, not just the one that showed the bug --
  const carried = new Set();
  for (const era of ERAS) {
    const sites = matchSites(era);
    must(sites.length > 100, "(n3-all-ids) era " + era + " drew only " + sites.length + " sites");
    for (const site of sites) {
      if (site && site.country_id !== undefined && site.country_id !== null) carried.add(Number(site.country_id));
    }
  }
  for (const id of Object.values(oilRegions())) carried.add(Number(id));
  for (const id of Object.keys(extension.overrides)) carried.add(Number(id));
  extension.names.forEach((_, i) => carried.add(bake.length + i));
  const ids = [...carried].sort((a, b) => a - b);
  must(ids.length >= 30, "(n3-all-ids) the four boards carry only " + ids.length + " nation ids");
  const nameless = ids.filter((id) => !named(id)).map(String);
  eq("(n3-all-ids) board ids the table cannot name", nameless, []);
  must(ids.includes(33) && ids.includes(34),
    "(n3-all-ids) the territories ids are not on any board this pin grades: " + ids.join(","));

  // ---- (n4-sentence): the aid sentence names the nation the table names -----------------------
  const match = fixture();
  const kam = match.sites.find((site) => site.id === 60);
  const answer = useTool(match, "blue", "aid", { x: kam.x, y: kam.y });
  const aidEvent = ((answer && answer.events) || []).find((row) => row && row.type === "aid") || null;
  const note = String((aidEvent && aidEvent.note) || "");
  must(note.length > 0, "(n4-sentence) the aid call produced no sentence at all");
  must(note.includes(FULL_NAMES[34]),
    "(n4-sentence) the sentence does not name the table's full name: " + JSON.stringify(note));
  must(!wordBound(ARCHIVE_SHORTHAND[34]).test(note),
    "(n4-sentence) the sentence still carries the archive's clipped field: " + JSON.stringify(note));

  // ---- (n5-page): the page is handed the server's table, never a copy of its own ---------------
  const view = forSeat(match, "blue");
  eq("(n5-page) the room frame carries the server's table", view.countries, countries());
  const hover = siteHoverLine({ ...kam, owner: "red" }, "blue", view.countries);
  eq("(n5-page) the held-pointer line names the nation the sentence names",
    hover, "Kamchatskiy — city — " + FULL_NAMES[34] + " — enemy");
  must(!wordBound(ARCHIVE_SHORTHAND[34]).test(hover),
    "(n5-page) the held-pointer line still reads the clipped field: " + JSON.stringify(hover));

  console.log("pb382 nation names: " + ids.length + " board ids, table " + table.length +
    ", bake " + bake.length + " (untouched), overrides " + Object.keys(extension.overrides).join("/"));
}
