// The nation under a CELL of the generated (concealed, "9999") board (PB-503).
//
// The exe prints an oil field as "An oilfield in <country>" (token 0x02d, file 0x36ca0). A generated
// site has no country field of its own - it is a random land cell - so the port has to read the
// nation off the ground it stands on. It does that through the one territory model it already has,
// not through a second nation raster:
//
//   cell -> territory region (web/data/territory.json, 184 quads)
//        -> the region's site for the era (CBR-REGN via regionSites; "9999" donates the 2023 row)
//        -> that site's country_id (matchSites, the same join the classic board ships)
//        -> the country NAME (countries.mjs, archive list + curated extension).
//
// This is a derivation, and it is labelled as one: the exe's own source for a generated site's
// nation was not driven (no DOSBox tooltip was captured on a generated oil field). What is measured
// is coverage: across 100 seeds / 2,000 generated oil sites, 1,970 resolve through the era row and
// 30 land in region 125, the one region CBR-REGN leaves unassigned in EVERY era row and that holds
// no named site. Those answer null, and the caller prints "An oilfield" with no nation rather than
// naming a neighbour it cannot see (the rule countries.mjs already states).
//
// It is NOT oilfields.oilCountryId's curated per-region map: that one names the PRODUCER of a drawn
// well ("Kirkuk -> Saudi Arabia" is right there for the well, wrong for the ground). This module
// names the ground.
import { matchSites } from "./board.mjs";
import { regionAt, regionSites, NO_REGION } from "./territory.mjs";
import { countryName } from "./countries.mjs";

const tables = new WeakMap();

function tableFor(board) {
  if (!board || typeof board !== "object") return null;
  const hit = tables.get(board);
  if (hit) return hit;
  const built = { byId: new Map(), row: regionSites("9999") };
  for (const era of ["2023", "1986"]) {
    for (const site of matchSites(era, board)) {
      if (!site || site.id === undefined || site.id === null) continue;
      if (site.country_id === undefined || site.country_id === null) continue;
      if (!Number.isInteger(Number(site.country_id))) continue;
      if (!built.byId.has(String(site.id))) built.byId.set(String(site.id), Number(site.country_id));
    }
  }
  // The asset list is the last join: a region's era row can name a site the year drops, and the
  // site table still carries its nation.
  for (const site of Array.isArray(board.sites) ? board.sites : []) {
    if (!site || site.id === undefined || site.id === null) continue;
    if (site.country_id === undefined || site.country_id === null) continue;
    if (!Number.isInteger(Number(site.country_id))) continue;
    if (!built.byId.has(String(site.id))) built.byId.set(String(site.id), Number(site.country_id));
  }
  tables.set(board, built);
  return built;
}

// The nation's country_id under a cell, or null when the ground has none the port can name.
export function countryIdAtCell(x, y, board) {
  const table = tableFor(board);
  if (!table) return null;
  const region = regionAt(x, y);
  if (region === NO_REGION || !Array.isArray(table.row)) return null;
  const siteId = table.row[region];
  if (siteId === null || siteId === undefined) return null;
  const id = table.byId.get(String(siteId));
  return Number.isInteger(id) ? id : null;
}

// The NAME of the nation under a cell, or null. Null is a fact, not a failure: the caller prints
// the noun with no nation rather than inventing one.
export function countryAtCell(x, y, board) {
  const id = countryIdAtCell(x, y, board);
  return id === null ? null : countryName(id);
}
