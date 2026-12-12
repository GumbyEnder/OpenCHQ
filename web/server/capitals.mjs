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
// PB-753: the roll is not the last word for those years - it is WRITTEN back onto the two sites it
// drew (applyCapitalSubtypes), so a board that carries subtype 1/2 is the room's own pair and
// capitalsFromBoard reads it back instead of rolling a second time.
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

// The room's OWN capital pair, read back off the board's subtype write (PB-753).
//
// The original keeps the capital set in the site byte 0x1102, and a rolled year (2023, and the
// concealed 9999) writes the DRAW back onto the two sites it picked: `applyCapitalSubtypes` below
// stores side+1 (1 blue, 2 red), the exe's FUN_23aa_0b46 @ 23aa:0b46. So a board that already
// carries subtype 1/2 names the room's own pair, and for a film row written before PB-741 that mark
// is the ONLY record of it - the row stored no `capitalSet`.
//
// PB-749 measured what not reading it costs: 12 of 12 marked 9999 films forked with a pair DISJOINT
// from the room's, because `rollCapitals` admits only subtype-4 sites and the launch write had
// already turned the room's two capitals into 1/2 - the re-roll was excluded from its own draw by
// construction. The forked war was won by taking a neutral city the room never had, and the capital
// panel named two cities the room never fought over.
//
// The read is on the SUBTYPE byte, never on `siteTypeOf`'s kind fallback. A 271-site pre-PB-607
// board carries `kind: "capital"` on Washington/Moscow with no subtype at all; those rows are not a
// room's draw (that pair is the archive's fixed cells, and `kind` carries no side, so a kind read
// would hand BOTH capitals to blue). Those rows keep the old roll, or are refused at the fork door
// when they carry no seed either (PM 15525 ruling 2, history.capitalForkRefusal).
export function capitalsFromBoard(sites) {
  const list = [];
  const seen = new Set();
  for (const site of Array.isArray(sites) ? sites : []) {
    if (!site || site.id === undefined) continue;
    // Number(undefined) is NaN and Number(null) is 0, so a site with no subtype byte cannot match;
    // a "1" spelled as a string from a hand-shaped row still reads as the byte it names.
    const type = Number(site.type);
    if (type !== 1 && type !== 2) continue;
    const siteId = Number(site.id);
    if (seen.has(siteId)) continue;
    seen.add(siteId);
    list.push({
      siteId,
      name: String(site.name || ""),
      x: Number(site.x),
      y: Number(site.y),
      // The subtype names the side that drew it. `drawnBy`, not `owner`: the holder is the site
      // record (holderOf), the same split rollCapitals keeps.
      drawnBy: type === 1 ? "blue" : "red",
      owner: SIDES.includes(site.owner) ? site.owner : null,
    });
  }
  return list;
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
  if (!capitalSet) return [];
  // PB-753: a "board" set was READ OFF the subtypes, so this write is the identity wherever the
  // marks survived - and it RESTORES them where a reload's rebuild dropped them. rooms.unpackMatch
  // rebuilds a pre-PB-502 9999 row's sites from the raw asset list, which carries no subtype at all:
  // without this the forked capitals came back type-less and readiness.capitalDivisor stopped
  // counting them (1/1 instead of 1+Cap), i.e. the income rule and the win rule disagreed after a
  // save and a reload. The levelled-site loop in rooms.unpackMatch runs AFTER this and wins, so a
  // capital a strike levelled (PB-546) is not resurrected here. "generated" stays out on purpose: the
  // generator's own two rows already carry the subtypes it wrote.
  if (capitalSet.source !== "rolled" && capitalSet.source !== "board") return [];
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

// The set the match and the win check use: the file's capitals for the measured years, the board's
// own subtype write for a row that already carries the launch draw, two rolled capitals for the
// years the file has none.
//
// PB-753: the board read sits BETWEEN the file and the roll, because it is the room's own answer
// whenever it exists - and it is the only answer a pre-PB-741 film row has (that row stored no set,
// and a re-roll cannot return the room's pair: the draw's pool is subtype 4 and the launch write
// already turned those two sites into 1/2). `source: "board"` is a third label on purpose:
//   - economy.seedOwners re-draws only a "rolled" set (economy.mjs:212), so a set read back from the
//     board is never replaced by a fresh roll on the first purchase in a forked room;
//   - applyCapitalSubtypes rewrites a "rolled" or a "board" set, so a reload whose rebuilt sites
//     dropped the subtypes gets them back from the set that was read off them.
// Nothing else keys on the label; the file years never reach this branch (they return above).
export function capitalSet(era, sites, seed) {
  const fromFile = capitalsFromFile(era, sites);
  if (fromFile.list.length) return fromFile;
  const fromBoard = capitalsFromBoard(sites);
  if (fromBoard.length) return { era: String(era), source: "board", list: fromBoard, missing: [] };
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
