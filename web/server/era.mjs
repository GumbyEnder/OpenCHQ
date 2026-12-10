// The era site table: which sites exist in a given year, what subtype byte they carry, and - for
// the years the original writes owners from a file - who owns them at the opening.
//
// The data is web/data/eras.json, baked from the extract by tools/bake_eras.mjs and committed, so a
// host with no extract still plays the original's opening. Nothing here reads the extract at
// runtime and nothing here touches world.json: the subtype travels as `type` and `kind` keeps the
// asset list's word, because the two disagree on 14 of 84 sites at 1986 (city-kind, capitals
// excluded) and mapping one onto the other would silently reclassify cities, income and the 20
// facilities. That 14 is the whole disagreement under the only mapping that exists (1/2 = capital,
// 4 = city, 5 = facility): the 12 sites whose 1986 row is type 3 and world.json calls city (0, 1,
// 2, 4, 21, 22, 51, 52, 54, 55, 57, 58), plus id 10 London and id 35 Tokyo, which the file calls
// type 1 and world.json calls city. eras.json's own _meta carries that same reading, written by
// tools/bake_eras.mjs; the earlier "34 of 84" was an earlier derivation and included the 20
// facility rows, which agree.
//
// B-1 landed the table and these two pure functions. B-2 wired them in: board.matchSites applies
// the era to the base list and carries `type`, match.openMatch copies `type` and the file's owner
// onto the match's sites, and economy.seedOwners trusts that owner for the file years instead of
// guessing from country_id.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { siteKindOf } from "./sitetype.mjs";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tableFile = path.join(projectDir, "web", "data", "eras.json");

let baked = null;
let attempted = false;

function load() {
  if (attempted) return baked;
  attempted = true;
  try {
    baked = JSON.parse(readFileSync(tableFile, "utf8"));
  } catch {
    baked = null;
  }
  return baked;
}

// The baked entry for an era, or null. A year the extract has no row for - "9999", junk, a missing
// file - is null, never a guess at 1986: ???? contradicts its own file row, so modelling it from
// the captures is forbidden.
export function eraTable(era) {
  if (era === null || era === undefined) return null;
  const world = load();
  if (!world || !world.eras) return null;
  const key = String(era);
  const entry = world.eras[key];
  if (!entry || !Array.isArray(entry.sites)) return null;
  return entry;
}

// Apply one era's opening to a site list and return a new list. Only the sites the 84-row table
// names are touched: a `type` of 0 means the site is absent that year and is dropped, everything
// else keeps its x/y and gains the subtype, plus the file's owner for the years that have one.
// Docks and oil wells are not in the table and pass through untouched. A year with no entry
// returns the input array itself - identity, not a copy.
export function applyEra(sites, era) {
  const table = eraTable(era);
  if (!table || !Array.isArray(sites)) return sites;

  const byId = new Map(table.sites.map((row) => [row.id, row]));
  const rolled = table.ownerSource === "rolled";
  const out = [];
  for (const site of sites) {
    const id = Number(site && site.id);
    const row = Number.isInteger(id) ? byId.get(id) : undefined;
    if (!row) {
      out.push(site);
      continue;
    }
    if (row.type === 0) continue;
    // A rolled era ships no owners: leave the site's current owner exactly as it was found, which
    // is what B-3 then rolls.
    if (rolled) {
      out.push({ ...site, type: row.type });
      continue;
    }
    const next = { ...site, type: row.type, owner: row.owner };
    // PB-127 row 1: DEMOTE-ONLY, and only from a file row. The asset list calls 62 Washington and
    // 63 Moscow capitals; 1918's file row gives them subtype 4 (city), so they are cities that
    // year and must be paid as cities (CITY_KINDS in economy.mjs). The rule is deliberately
    // one-way: London (type 1 at 1918/1942) and Tokyo (type 2 at 1942, type 1 at 1986) are
    // capitals by subtype while world.json calls them cities, and promoting them would stop three
    // paying sites from paying and would hand `kind === "capital"` a set the era's win check does
    // not use. Type 3 is unmapped and keeps the asset list's kind. A rolled era is skipped above
    // on source: 2023's row carries subtype 4 for 62/63 but its capitals are rolled by
    // capitals.rollCapitals(), not read off kind.
    if (next.kind === "capital" && Number(row.type) === 4) next.kind = "city";
    out.push(next);
  }
  return out;
}

// PB-710: the era's opening, applied to the rows a caller already holds - the SUBTYPE half of
// applyEra plus the owner the file years write, and never its membership half.
//
// A saved room is rebuilt per recorded id from the era's static half
// (rooms.unpackMatch: eraMap.get(id) || rawMap.get(id)), so the fields a reload takes from the table
// are `type`, the demoted `kind` (PB-127), the manual's word derived from the subtype and, for
// 1918/1942/1986, the owner - never membership (`siteIds` is the pack row's) and never the 2023
// draw (`capitals.rollCapitals` writes that, and a rolled era ships no owners). Creation has to take
// exactly those fields from exactly that table, or one reload moves a site's class and the pay with
// it: at a01d6e6 a 1942 match opened from the type-less 84-row asset list paid by the kind fallback
// before the save and by the era subtype after it, 66 rows changed class, and the first round after
// the load differed.
//
// A row the table does not name, or names subtype 0 (absent that year), is left EXACTLY as the
// caller built it. That is not a shortcut: it is what the reload's rawMap fallback does for the same
// id, so the two sides agree by construction instead of by a second rule.
export function applyEraOpening(sites, era) {
  const table = eraTable(era);
  if (!table || !Array.isArray(sites)) return sites;
  const byId = new Map(table.sites.map((row) => [row.id, row]));
  const rolled = table.ownerSource === "rolled";
  return sites.map((site) => {
    const id = Number(site && site.id);
    const row = Number.isInteger(id) ? byId.get(id) : undefined;
    if (!row || Number(row.type) === 0) return site;
    const next = { ...site, type: row.type };
    if (!rolled) {
      next.owner = row.owner;
      // PB-127 row 1: DEMOTE-ONLY, the same one-way rule applyEra carries, because the reload's
      // static half went through applyEra and has it.
      if (next.kind === "capital" && Number(row.type) === 4) next.kind = "city";
    }
    next.siteKind = siteKindOf(next);
    return next;
  });
}
