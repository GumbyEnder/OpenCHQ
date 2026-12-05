// The era's capital set, as the original keeps it in the site byte 0x1102.
//
// A site is a capital when `byte & 7` is 1 or 2. Its owner is `byte & 0xC0`: 0x40 blue, 0x80 red,
// 0x00 neutral. The win check at 1c0d:000c loops the whole site array, ignores absent sites, ignores
// everything that is not a capital, and returns 1 only when every active capital carries the side's
// owner bits. There is no separate capital flag, and a neutral capital blocks both sides.
//
// For 1918, 1942 and 1986 the file (web/data/eras.json, baked from CBR-TYPE.DTn) carries the
// subtype and the owner, so this module reads them and invents nothing:
//   1918: 10 London blue, 11 Berlin red, 17 Paris blue                        (3)
//   1942: 10 London blue, 11 Berlin red, 17 Paris red, 35 Tokyo red,
//         62 Washington blue, 63 Moscow blue                                  (6)
//   1986: 10 London blue, 35 Tokyo blue, 62 Washington blue, 63 Moscow red    (4)
// 2023 and the concealed year ("9999", shown as ???? in the UI) carry no subtype-1/2 row at all, so
// their two capitals cannot come from the data: they are rolled at launch by rollCapitals() below.
// That draw runs after seedOwners, not inside openMatch - see economy.seedOwners - because the pool is
// "sites the side already owns", and on the unseeded board every owner is still null. A literal "????"
// string is not an era id: eraOf sends it to 1986, so only the code's own 9999 rolls.
import { eraTable } from "./era.mjs";
import { siteTypeOf } from "./sitetype.mjs";
// One generator for the whole server (PB-156): the nuke rolls and the capital draw share it.
import { mulberry32, seedOf } from "./rng.mjs";

export const CAPITAL_TYPES = [1, 2];
const SIDES = ["blue", "red"];

function isCapitalType(value) {
  const type = Number(value);
  return type === 1 || type === 2;
}

// The era's capital rows, from the baked table: [{ id, type, owner }]. `source` is "file" when the
// original wrote the owners from its data file, "rolled" when the year ships none.
export function capitalRows(era) {
  const table = eraTable(era);
  if (!table) return { era: String(era), source: "none", rows: [] };
  const rows = table.sites.filter((row) => isCapitalType(row.type));
  // `source` is read as evidence (the A4 drift guard), so it is derived from the rows themselves:
  // rows present means the file named the owners, no rows means the year rolled them. The old
  // ownerSource-first form had a dead branch - with rows present it always answered "file" - and a
  // table that claims rolled owners while carrying capital rows would have been reported as file.
  // That is a baked-data contradiction, so it fails rather than being papered over.
  const source = rows.length ? "file" : "rolled";
  if (rows.length && table.ownerSource !== "file") {
    throw new Error("era " + era + " carries capital rows but ownerSource is " + JSON.stringify(table.ownerSource));
  }
  return { era: String(era), source, rows };
}

// The file's capitals, joined to the site list the match is being built from, so a capital carries
// its id, its name and its cell. A row with no live site is reported, never silently dropped: the
// 84-row table and the site list disagreeing is a data bug worth failing on.
export function capitalsFromFile(era, sites) {
  const { rows, source } = capitalRows(era);
  const byId = new Map((sites || []).map((site) => [Number(site && site.id), site]));
  const missing = [];
  const list = [];
  for (const row of rows) {
    const site = byId.get(Number(row.id));
    if (!site) {
      missing.push(Number(row.id));
      continue;
    }
    // The label is read off the site record, not off the row: the site's owner byte is what the win
    // check reads, so a list that carries its own copy can disagree with the board and report a
    // holder nobody has. The row is the fallback only for a caller that hands in sites with no
    // owner field at all (a fabricated fixture), and there it is still the file's answer.
    const byte = Object.prototype.hasOwnProperty.call(site, "owner") ? site.owner : row.owner;
    list.push({
      siteId: Number(row.id),
      name: site.name,
      x: Number(site.x),
      y: Number(site.y),
      owner: SIDES.includes(byte) ? byte : null,
    });
  }
  return { era: String(era), source, list, missing };
}

// A site the draw may pick: on the map, and SUBTYPE 4, never the asset list's word.
//
// PB-607: the exe's picker FUN_23aa_0b18 @ 23aa:0b18 (decompiled.c:17064-17077) folds a random byte
// into 0..63 and RETRIES until the record's subtype is exactly 4, so a base (3) can never be drawn
// there. This function used to admit kind city/capital/base, and `kind` disagrees with the subtype on
// 14 of 84 sites - site 0 at 182,13 is `kind:"city"` with subtype 3. Measured on the pre-fix tree,
// 500 seeds of 2023: blue drew a subtype-4 site 500/500, red drew subtype-3 site 0 on 153 of them
// (30.6%), and a drawn base never pays, so red's income stayed 7 where the exe has 6. The filter is
// on siteTypeOf for that reason, not on kind.
function holdable(site) {
  if (!site) return false;
  if (!Number.isFinite(Number(site.x)) || !Number.isFinite(Number(site.y))) return false;
  return siteTypeOf(site) === 4;
}

// ROLLED YEARS (2023, and 9999 - the concealed start, labelled ???? in the UI): two capitals, one for each side, drawn at launch from the sites that
// side already owns, so a rolled capital is always inside its own territory and never lands in
// enemy ground at round 0. Deterministic in `seed`, distinct by construction, and blue draws first.
//
// PB-607: the draw only PICKS. The subtype write that makes the pick a capital in the board's own
// terms is `applyCapitalSubtypes` below, called from seedOwners on the same list. Keeping the two
// apart is why the pinned seeds can check "the site the draw named is the site that changed".
//
// The distribution is a choice, not a measurement: what the original's overlay functions
// (FUN_23aa_0e1c, FUN_23aa_054c) actually do is still UNVERIFIED. This rule is recorded here and in
// docs/re/ERA_PHASE_B_SPEC.md so it can be checked against a captured 2023/???? launch later.
export function rollCapitals(sites, seed) {
  const random = mulberry32(seedOf(seed));
  const pool = (sites || []).filter(holdable);
  const picked = [];
  for (const side of SIDES) {
    const own = pool.filter((site) => site.owner === side && !picked.some((p) => p.siteId === Number(site.id)));
    // A side with no owned site to draw from falls back to any holdable site it does not already
    // share a cell with. Rolled years seed their owners from the country table, so this is a guard,
    // not the normal path.
    const from = own.length ? own : pool.filter((site) => !picked.some((p) => p.siteId === Number(site.id)));
    if (!from.length) continue;
    const site = from[Math.floor(random() * from.length) % from.length];
    picked.push({
      siteId: Number(site.id),
      name: site.name,
      x: Number(site.x),
      y: Number(site.y),
      // `drawnBy` is the side that drew it, not a claim about the board: the holder is the site
      // record, and after seeding that side owns the site (pinned in capital_open). Keeping it under
      // its own name means nothing reads it as a holder - holderOf never looks at the list.
      drawnBy: side,
      owner: SIDES.includes(site.owner) ? site.owner : null,
      rolled: true,
    });
  }
  return picked;
}

// The subtype write the draw owes. The exe hands each drawn site to FUN_23aa_0b46 @ 23aa:0b46
// (decompiled.c:17091-17092, called for 2023 at :17346), which stores `side + 1` into the site's
// subtype: blue (side 0) -> 1, red (side 1) -> 2. Without it a rolled year carries no subtype-1/2
// site at all, readiness.capitalDivisor counts no capital, and the divisor stays at the base 1 where
// the exe reads 1 + 1 = 2 for the one capital a side owns.
//
// The write is keyed on the row's `drawnBy`, never on the row's index. Index 0 is blue only because
// blue draws first; a list with one row (a side with no subtype-4 site to draw from) would take
// subtype 1 whatever side it belongs to, and that is the failure PB-607's M-5 pins.
export function applyCapitalSubtypes(match) {
  const capitalSet = match && match.capitalSet;
  if (!capitalSet || capitalSet.source !== "rolled") return [];
  const sites = Array.isArray(match.sites) ? match.sites : [];
  const written = [];
  for (const row of capitalSet.list || []) {
    if (!row) continue;
    const type = row.drawnBy === "blue" ? 1 : row.drawnBy === "red" ? 2 : 0;
    if (!type) continue;
    const site = sites.find((place) => place && Number(place.id) === Number(row.siteId));
    if (!site) continue;
    site.type = type;
    written.push({ siteId: Number(row.siteId), side: row.drawnBy, type });
  }
  return written;
}

// The set the match and the win check use: the file's capitals for the measured years, two rolled
// capitals for the years the file has none.
export function capitalSet(era, sites, seed) {
  const fromFile = capitalsFromFile(era, sites);
  if (fromFile.list.length) return fromFile;
  const list = rollCapitals(sites, seed === undefined ? era : seed);
  return { era: String(era), source: "rolled", list, missing: [] };
}

// Which side holds this capital right now, given the match's site records. A capital with no owner
// byte is held by nobody: that is the neutral capital the original lets block both sides.
export function holderOf(match, capital) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(capital.siteId));
  if (!site) return null;
  return SIDES.includes(site.owner) ? site.owner : null;
}

// The original's win condition lives in tick.checkWin, which reads the era's capital set through
// holderOf. This module used to carry a second copy (winnerOf) over a `match.capitals.list` shape
// nothing writes; two win implementations drift, so it is gone. The neutral-capital rule it pinned
// is pinned against checkWin in web/test/nodes/capitals_table.mjs.
