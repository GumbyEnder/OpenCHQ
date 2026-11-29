// PB-385 - every oil field names its nation, and the producer word is never folded.
//
// The gap (PM 10931, from the served 1986 room at 58462bf): the 20 type-5 oil fields carry a
// country_id, but the 35 wells drawn from world.json's own list carry only the producer word
// (`region`), so the held-pointer line read "Permian Basin - oil field - you" with no nation.
// The manual names the flag on any oil field (L485) and its tutorial names the Iranian flag over
// the Iranian fields (L179).
//
// What fails if this node is removed:
//   (p1-region-map)    a producer word in world.json has no mapping, the mapping points past the
//                      namable table, a producer word is folded into a neighbouring nation
//                      (Russia into USSR, UK/Norway into UK), or the bake was rewritten to carry
//                      the extension rows;
//   (p2-well-nations)  a drawn well reaches the page with no country_id, an id the nation table
//                      cannot name, or an id its own region word does not support, in any of the
//                      four eras;
//   (p3-type5-intact)  the 20 type-5 oil fields lose the country_id they already had;
//   (p4-line)          the held-pointer line drops the nation the wire now carries.
//
// Arm order is the mutant order: the map is graded before the board it feeds, so a bad row reds
// (p1-region-map) and not the downstream arm that would also notice it.
//
// The source decision is named in web/data/oilRegions.json: the producer word, never the territory
// raster or a neighbouring site (both measured wrong on this board), and no merging (PM 10938).

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { matchSites } from "../../server/board.mjs";
import { bakedCountries, countries, countryName } from "../../server/countries.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { openMatch } from "../../server/match.mjs";
import { countryExtension, oilCountryId, oilRegions } from "../../server/oilfields.mjs";
import { forSeat } from "../../server/view.mjs";
import { siteHoverLine } from "../../public/command.mjs";

export const name = "pb385_oil_nations";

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

const isWell = (site) => site && (site.kind === "oilfield" || site.kind === "well");
const resolvable = (id) => Number.isInteger(id) && typeof countryName(id) === "string" && countryName(id).length > 0;

// The 10 producer words the archive's 38-row table lacks, in the PM's own order (10938): ids 38-47.
const EXTENSION_ROWS = [
  "Romania", "Azerbaijan", "Russia", "Ecuador", "UK/Norway",
  "UAE", "Qatar", "Algeria", "Angola", "Indonesia/Malaysia",
];
// The 15 producer words the table already names, and the archive id each must keep.
const ARCHIVE_IDS = {
  "USA": 0, "Canada": 6, "Mexico": 22, "Venezuela": 27, "Brazil": 26,
  "Saudi Arabia": 20, "Kuwait": 30, "Iraq": 37, "Iran": 15, "Libya": 18,
  "Nigeria": 25, "Indonesia": 36, "China": 12, "India": 19, "Australia": 29,
};

export async function run() {
  const table = countries();
  const baked = bakedCountries();
  must(Array.isArray(table) && table.length === 48,
    "(p1-region-map) the namable table is not the bake plus 10 rows: " + (Array.isArray(table) ? table.length : typeof table));

  // ---- (p1-region-map): the bake is untouched, the map is complete, nothing is folded ----------
  eq("(p1-region-map) the bake keeps the archive's 38 rows", [baked.length, baked[0], baked[1], baked[34], baked[37]],
    [38, "USA", "USSR", "USSR ter", "Iraq"]);
  eq("(p1-region-map) the extension rows are ids 38-47, named as the oil list prints them",
    countryExtension().names, EXTENSION_ROWS);
  eq("(p1-region-map) ids 38-47 read back in order",
    EXTENSION_ROWS.map((_, i) => countryName(38 + i)), EXTENSION_ROWS);

  const words = [...new Set((Array.isArray(world.wells) ? world.wells : [])
    .map((well) => (well && typeof well.region === "string" ? well.region.trim() : ""))
    .filter(Boolean))].sort();
  must(words.length >= 25, "(p1-region-map) world.json carries only " + words.length + " producer words");
  const unmapped = words.filter((word) => !Number.isInteger(oilCountryId(word)));
  eq("(p1-region-map) producer words with no mapping", unmapped, []);
  const map = oilRegions();
  const dangling = Object.keys(map).filter((word) => !resolvable(map[word])).map((word) => word + ":" + map[word]);
  eq("(p1-region-map) mapped ids the nation table cannot name", dangling, []);

  const archiveDrift = Object.keys(ARCHIVE_IDS)
    .filter((word) => oilCountryId(word) !== ARCHIVE_IDS[word])
    .map((word) => word + ":" + oilCountryId(word) + "!=" + ARCHIVE_IDS[word]);
  eq("(p1-region-map) the archive's own producers keep the archive's ids", archiveDrift, []);
  eq("(p1-region-map) no producer word is folded into another nation",
    EXTENSION_ROWS.map((word) => countryName(oilCountryId(word))), EXTENSION_ROWS);
  eq("(p1-region-map) an unknown producer word is not guessed", oilCountryId("Atlantis"), null);
  eq("(p1-region-map) no producer word, no nation", [oilCountryId(null), oilCountryId("")], [null, null]);

  // ---- (p2-well-nations): every drawn well, every era, names the nation its region names --------
  for (const era of ["1918", "1942", "1986", "2023"]) {
    const wells = matchSites(era).filter(isWell);
    must(wells.length >= 9, "(p2-well-nations) era " + era + " drew only " + wells.length + " wells");
    const unresolved = wells
      .filter((site) => !resolvable(site.country_id))
      .map((site) => site.id + ":" + site.region + ":" + site.country_id);
    eq("(p2-well-nations) era " + era + " wells with no resolvable nation", unresolved, []);
    const disagree = wells
      .filter((site) => Number(site.country_id) !== oilCountryId(site.region))
      .map((site) => site.id + ":carries " + site.country_id + " region " + site.region);
    eq("(p2-well-nations) era " + era + " wells whose id its region does not support", disagree, []);
  }
  const wells1986 = matchSites("1986").filter(isWell);
  must(wells1986.length === 35,
    "(p2-well-nations) the 1986 board drew " + wells1986.length + " wells, expected the 35 the served room counted");
  const nations1986 = [...new Set(wells1986.map((site) => countryName(site.country_id)))].sort();
  must(nations1986.length >= 20,
    "(p2-well-nations) the 35 wells name only " + nations1986.length + " nations: " + nations1986.join(", "));
  must(nations1986.includes("USA") && nations1986.includes("Iran"),
    "(p2-well-nations) the 1986 well nations are missing USA/Iran: " + nations1986.join(", "));
  must(nations1986.includes("Russia") && nations1986.includes("Azerbaijan"),
    "(p2-well-nations) the 1986 wells folded a producer word: " + nations1986.join(", "));

  // ---- (p3-type5-intact): the 20 type-5 fields keep the ids they already carried ------------------
  const match = openMatch("1986", matchSites("1986"));
  seedOwners(match);
  const view = forSeat(match, "blue");
  const type5 = view.sites.filter((site) => site.siteKind === "oil");
  must(type5.length === 20, "(p3-type5-intact) the room carries " + type5.length + " type-5 oil fields, expected 20");
  const lost = type5.filter((site) => !resolvable(site.country_id)).map((site) => site.id + ":" + site.country_id);
  eq("(p3-type5-intact) type-5 oil fields that lost their nation", lost, []);

  // ---- (p4-line): the held-pointer line carries what the wire carries -----------------------------
  const drawn = view.sites.filter(isWell);
  must(drawn.length === 35, "(p4-line) the room carries " + drawn.length + " drawn wells, expected 35");
  const blank = drawn.filter((site) => !resolvable(site.country_id)).map((site) => site.id);
  eq("(p4-line) wells on the wire with no nation", blank, []);
  const perms = drawn.find((site) => site.id === "texas_permian");
  const kirkuk = drawn.find((site) => site.id === "iraq_kirkuk");
  const ahvaz = drawn.find((site) => site.id === "iran_ahvaz");
  must(perms && kirkuk && ahvaz, "(p4-line) the room is missing the wells the live leg hovers");
  eq("(p4-line) Permian Basin names USA from blue's chair", siteHoverLine(perms, "blue", table),
    "Permian Basin — oil field — USA — you");
  eq("(p4-line) Kirkuk names Iraq", siteHoverLine(kirkuk, "blue", table),
    "Kirkuk — oil field — Iraq — neutral");
  eq("(p4-line) Ahvaz names Iran", siteHoverLine(ahvaz, "blue", table),
    "Ahvaz — oil field — Iran — neutral");
}
