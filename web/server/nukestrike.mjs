// The nuke's damage arm (PB-230). Owner: game, 2026-11-24.
//
// Manual p.30: a nuke is used once, aimed at a map cell, and costs 10 billion (p.28 USE NUKES 10).
// Its kill zone destroys everything within three spaces of ground zero - land, sea and air units,
// cities, bases and oil fields, BOTH sides' - and leaves wasteland behind, where attrition is
// extreme enough to kill (p.21). Satellites and satellite killers are above the board and are
// untouched.
//
// WHAT IS MEASURED AND WHAT IS NOT
//   * cost 10b: config `prices.nuke` (manual p.28), charged by late.mjs before this module runs.
//   * three-nuke lead: DECODED (PB-156), late.nukeStatus.
//   * capital shield: DECODED (PB-514, from the PB-513 ruling - PM 12481 §2/§3, frodo D-031).
//     FUN_2dfc_13b4 @ 2dfc:13b4 (decompiled.c 25660-25683) walks the site table, keeps
//     `subtype & 7 != 0 && subtype < 3` (a capital, either side) and answers hit as soon as
//     FUN_188b_0216(cell, site) < 0x19. There is NO owner test, so a capital shields itself and
//     every cell within five tiles of any capital. The missile command refuses with catalogue id
//     0xDC, the archive's own line "Capital protected by abm system". The 25 is a SQUARED tile
//     distance in the same wrapped metric PB-511 ports as worldgen.distanceSquared, and the
//     compare is strict, so 25 exactly (five tiles) is a legal aim. This replaces the 2-cell
//     CHEBYSHEV stand-in the archive's silence used to force (PB-230/PB-233).
//   * kill zone: the manual's "within three spaces" (p.30) is the exe's DISC, decoded in PB-537:
//     FUN_1eb5_0eae walks a +-2 box and keeps FUN_188b_0216(cell, aim) < 8 (decompiled.c 12044-12053),
//     a squared, wrapped tile distance - 21 cells, every cell within two tiles on an axis and the
//     four inner corners, but NOT the (2,2) corners. The threshold is `nukes.blastDist2` and the
//     manual's count stays `nukes.killRadius` (3) for the sentences. Pieces, sites and wasteland all
//     read the one predicate (blast.inDisc), so the three arms cannot disagree about the shape.
//   * flash: a COSMETIC pass over the SITE records, decoded in PB-537 and corrected in 12791 §3a:
//     the ownership loop that follows the damage pass (decompiled.c 12167-12261) reads each site's
//     type at 0x1102 (12210), keeps the anchor inside FUN_188b_0216(aim) < 0x1E (12216-12218) and
//     paints that record (12225) - one animation frame. Sites destroyed in R1 had their type zeroed
//     at 12057, so the flash is the SURVIVORS, read off match.sites after the drop. `nukes.flashDist2`
//     carries the 30 and the event carries the cells; the page paints them for one frame and writes
//     nothing. TOLERANCE, named: the exe picks frame 2 instead of 1 when the subtype's low three bits
//     are 5 (12219-12224), and this port has no 0x1102 subtype byte to test (sites carry `kind`
//     strings), so every kind takes frame 1.
//   * wasteland attrition: the rate is the existing `combat.attritionPerRound.wasteland` stand-in.
//     The lethality is not a new number - move.attritionStep has always given wasteland a floor of
//     0 and every other terrain a 20% floor - it only needs the cell to READ as wasteland.
//
// Geometry and removal are blast.mjs's (PB-231), so the build has ONE radius rule: the killer
// satellite and the nuke cannot drift apart.

import { blastHits, discCells, discSpan, inDisc } from "./blast.mjs";
import { rules } from "./rules.mjs";
import { CELL_W, TERRAIN, boardPayload } from "./board.mjs";
import { countryName } from "./countries.mjs";
import { NO_REGION, regionAt, regionSites, territoryReady } from "./territory.mjs";
import { siteAtCell } from "./siteindex.mjs";
import { siteKindOf } from "./sitetype.mjs";
import { setOwner } from "./owners.mjs";
import { capitalRows } from "./capitals.mjs";
// PB-514: the capital shield is the exe's own squared tile distance, and PB-511 already ports
// FUN_188b_0216 (wrap included) for the worldgen capital rule. One metric, one spelling.
import { distanceSquared } from "./worldgen.mjs";

// A blast with no usable radius configured refuses rather than picking a number here: 3 is the
// manual's count and config carries it, so a null answer means the config lost a key this ticket
// added, not that a default is wanted.
export const NUKE_RADIUS_UNKNOWN = "This build's nuke has no kill zone configured, so a launch is refused.";

export const NUKE_NEEDS_CELL = "A nuke needs a target cell: pick the ground you want to hit.";
export const NUKE_OFF_MAP = "The target is off the map.";
// PB-514: the archive's own catalogue line (id 0xDC, DS 0x4C67), printed verbatim. The PM ruling
// asks for this exact text, so it is not rewritten into a player-facing sentence the way the old
// stand-in was: this is what the original said.
export const CAPITAL_SHIELD_TEXT = "Capital protected by abm system";
// FUN_2dfc_13b4's compare (`uVar2 < 0x19`, decompiled.c 25680): a SQUARED tile distance from
// FUN_188b_0216, strict. 0x19 = 25, so five tiles exactly is NOT shielded and 24 would be - a value
// no pair of integer cells can produce, which is why the node proves that boundary on the metric.
export const CAPITAL_SHIELD_DIST2 = 0x19;
export const NUKE_HOME_COUNTRY = "That cell is in your own home country. A nuke may not be used on home ground, " +
  "even where it has been invaded.";
export const NUKE_HOME_UNKNOWN = "This match's capitals or territory did not resolve, so a nuke cannot tell your " +
  "home country from a target.";

// Water as the walker reads it (board.TERRAIN 0-2: ocean, docks, shallows). A lake is land with its
// own attrition, so a lake in the blast becomes wasteland like any other land cell.
const WATER = new Set(["ocean", "docks", "shallows"]);

// The site kinds a blast levels. Capitals are NOT in this set: the kill radius can reach a capital
// from outside the shield (a missile lands five tiles away and its three-cell blast still covers
// it), and the manual's list (p.30) is units, cities, bases and oil fields. A dock is a port, not
// one of the three, and stays standing.
const DESTROYABLE = new Set(["city", "base", "oilfield"]);

// null = the config has no usable nuke radius. The caller refuses; it never substitutes a number,
// because 3 comes from the manual and lives in config, so a missing key is a lost key, not a default.
export function killRadius() {
  const value = Number((rules().nukes || {}).killRadius);
  return Number.isInteger(value) && value >= 1 ? value : null;
}

// PB-537: the decoded shape threshold (`nukes.blastDist2`, 8). Pieces, sites and wasteland all read
// this one number; killRadius above is the manual's sentence. null = the config lost the key, and a
// launch refuses rather than falling back to the 7x7 square PB-230 shipped.
export function blastDist2() {
  const value = Number((rules().nukes || {}).blastDist2);
  return Number.isInteger(value) && value >= 1 ? value : null;
}

// PB-537: the cosmetic flash threshold (`nukes.flashDist2`, 30). A missing key costs the flash, not
// the launch: this is decoration the exe paints for one frame, and no rule may charge 10b for it.
export function flashDist2() {
  const value = Number((rules().nukes || {}).flashDist2);
  return Number.isInteger(value) && value >= 1 ? value : null;
}

function wrapX(x) {
  return ((Number(x) % CELL_W) + CELL_W) % CELL_W;
}

// The board's own grid, read the way move.mjs reads it: cached once per process, null when the
// extract is missing. A host with no terrain cannot tell land from water, so a blast there paints
// no wasteland rather than guessing.
let cellsCache;
function grid() {
  if (cellsCache !== undefined) return cellsCache;
  try {
    cellsCache = boardPayload().cells || null;
  } catch {
    cellsCache = null;
  }
  return cellsCache;
}

function terrainName(x, y) {
  const cells = grid();
  if (!cells) return null;
  const id = cells[Number(y) * CELL_W + wrapX(x)];
  return id === undefined || id === null ? null : TERRAIN[Number(id)] || null;
}

// The bundled roster. A site's country is a property of the map, not of who holds it, so the era's
// country map answers the same before and after a capture; ownership always comes from the match's
// live row, which is read first. This exists so a match whose own roster dropped a site still names
// that site's country instead of calling the ground foreign.
let bundledSitesCache;
function bundledSites() {
  if (bundledSitesCache !== undefined) return bundledSitesCache;
  try {
    bundledSitesCache = boardPayload().sites || [];
  } catch {
    bundledSitesCache = [];
  }
  return bundledSitesCache;
}

function countryOfSite(site) {
  if (!site) return null;
  const country = site.country_id;
  return country === undefined || country === null ? null : Number(country);
}

function siteById(match, id) {
  if (id === undefined || id === null) return null;
  const live = (match && Array.isArray(match.sites) ? match.sites : [])
    .find((place) => place && String(place.id) === String(id));
  return live || bundledSites().find((place) => place && String(place.id) === String(id)) || null;
}

// ONE capital resolution, read by BOTH refusals (PM 8963 / frodo 8962 §4). The era's capital set
// joined to live sites is the resolved set; the seat pair (`match.capitals`) is the fallback for a
// match that carries no set, and that fallback reports itself incomplete so the caller fails closed.
//
// `side` is the set's own holder byte, captured when the set was built - that is what makes the
// home-country refusal hold after an invasion: the site's live owner flips and the set's answer does
// not. `complete` is false when the set reported missing rows, joined to nothing, or a row has no
// usable cell, because a partial set silently shrinks home ground (PB-228's precedent).
export function resolvedCapitals(match) {
  const set = match && match.capitalSet;
  const list = [];
  let declared = false;
  let complete = false;
  if (set && Array.isArray(set.list)) {
    declared = true;
    // The era's own holder bytes, by site id. `capitalSet.list` rows built from the file carry the
    // SITE's owner, which is still null before seedOwners, so the file's row is the authority on
    // which side a capital belongs to - and it is static, which is what makes the answer hold after
    // an invasion.
    let fileOwners = new Map();
    try {
      for (const row of capitalRows(String((match && match.era) ?? "")).rows) {
        fileOwners.set(String(row.id), row.owner);
      }
    } catch {
      fileOwners = new Map();
    }
    for (const row of set.list) {
      if (!row) continue;
      const site = siteById(match, row.siteId) || siteAtCell((match && match.sites) || [], row.x, row.y);
      const x = Number(site && site.x !== undefined ? site.x : row.x);
      const y = Number(site && site.y !== undefined ? site.y : row.y);
      const holder = row.owner !== undefined && row.owner !== null ? row.owner
        : (row.drawnBy !== undefined && row.drawnBy !== null ? row.drawnBy
          : (fileOwners.get(String(row.siteId)) ?? (site && site.owner)));
      list.push({
        side: holder === "blue" || holder === "red" ? holder : null,
        siteId: row.siteId !== undefined && row.siteId !== null ? Number(row.siteId) : null,
        name: (site && site.name) || row.name || null,
        x,
        y,
        country: countryOfSite(site),
      });
    }
    complete = list.length > 0
      && !(Array.isArray(set.missing) && set.missing.length > 0)
      && list.every((entry) => Number.isFinite(entry.x) && Number.isFinite(entry.y));
  } else if (match && match.capitals) {
    declared = true;
    const sites = Array.isArray(match.sites) ? match.sites : [];
    for (const side of ["blue", "red"]) {
      const at = match.capitals[side];
      if (!at || !Number.isFinite(Number(at.x)) || !Number.isFinite(Number(at.y))) continue;
      const site = siteAtCell(sites, at.x, at.y);
      list.push({
        side,
        siteId: site ? Number(site.id) : null,
        name: (site && site.name) || null,
        x: Number(at.x),
        y: Number(at.y),
        country: countryOfSite(site),
      });
    }
  }
  return { list, declared, complete };
}

// The countries a seat's home ground is in: every country one of THIS side's capitals stands in,
// from the same resolved set the capital shield reads. Owner-independent on purpose (the manual's
// refusal says "even if it's been invaded"), and deliberately NOT late.homeCountries(), which
// follows the HOLDER because aid's rule is about the opponent's ground as it stands today.
export function homeCountriesOf(match, side) {
  const { list, declared } = resolvedCapitals(match);
  if (!declared) return null;
  const out = new Set();
  for (const capital of list) {
    if (capital.side !== side) continue;
    // A side's capital whose country cannot be named makes the home SET unknowable, not smaller:
    // refusing on the missing one is PB-228's partial-set rule applied to this guard.
    if (capital.country === null) return null;
    out.add(capital.country);
  }
  if (out.size) return out;
  // A set that carries no holder bytes (a hand-built fixture) still answers from the seat's own
  // capital cell. Country ids are static, so this loses nothing after an invasion.
  const at = match && match.capitals && match.capitals[side];
  if (at && Number.isFinite(Number(at.x)) && Number.isFinite(Number(at.y))) {
    const here = siteAtCell((match && match.sites) || [], at.x, at.y);
    const country = countryOfSite(here);
    if (country !== null) out.add(country);
  }
  return out.size ? out : null;
}

// The country a cell stands in, through the era's own region -> site row (CBR-REGN), so a cell with
// no site ON it still answers. A null country means the map has no answer for this cell - an
// unassigned region, a region row with no site, or a site with no country byte - and the caller
// refuses rather than reading that as foreign ground (PM 8963).
export function cellCountry(match, x, y) {
  if (!match || !territoryReady()) return null;
  const era = String(match.era ?? "");
  const rows = regionSites(era);
  if (!Array.isArray(rows)) return null;
  const region = regionAt(x, y);
  if (region === NO_REGION) return { country: null, region, reason: "no region" };
  const siteId = rows[region];
  if (siteId === undefined || siteId === null) return { country: null, region, reason: "no site row" };
  const site = siteById(match, siteId);
  if (!site) return { country: null, region, reason: "no site" };
  const country = countryOfSite(site);
  return { country, region, reason: country === null ? "no country byte" : null };
}

// Every country the blast touched, which is the set the after-effects (PB-233) read: the manual's
// "cities in [the attacked country] switch", so the set has to be the ground the strike actually
// covered, not the one cell it was aimed at. Cells the map cannot name (ocean, an unassigned
// region) contribute nothing - a launch is not refused for them, they simply have no nation to
// sway. A levelled site's own country byte is added too, so a city the blast destroyed still
// counts as an attacked nation even where its cell's region row does not resolve.
export function blastCountries(match, at, dist2 = blastDist2(), sites = []) {
  const out = new Set();
  const span = dist2 === null ? 0 : discSpan(dist2);
  if (!span) return [];
  for (let dy = -span; dy <= span; dy += 1) {
    const y = at.y + dy;
    if (y < 0 || y > 135) continue;
    for (let dx = -span; dx <= span; dx += 1) {
      if (dx * dx + dy * dy >= dist2) continue;
      const here = cellCountry(match, wrapX(at.x + dx), y);
      if (here && here.country !== null) out.add(here.country);
    }
  }
  for (const site of Array.isArray(sites) ? sites : []) {
    const country = countryOfSite(site);
    if (country !== null) out.add(country);
  }
  return [...out].sort((a, b) => a - b);
}

// The missile's capital shield (PB-514). FUN_2dfc_13b4 @ 2dfc:13b4 (decompiled.c 25660-25683)
// walks every site slot, keeps the capital subtypes (`& 7` != 0 and < 3) and answers hit on the
// FIRST capital whose FUN_188b_0216(cell, capital) is < 0x19. There is no owner test in the
// archive, so a capital protects itself and both sides' capitals protect a target: reading the
// resolved set (both owners) is the rule, not a convenience. distanceSquared is PB-511's port of
// FUN_188b_0216, wrap included, so the aim and the worldgen rule share one metric.
export function shieldedCapital(match, cell) {
  for (const capital of resolvedCapitals(match).list) {
    if (!Number.isFinite(capital.x) || !Number.isFinite(capital.y)) continue;
    if (distanceSquared(capital, cell) < CAPITAL_SHIELD_DIST2) return capital;
  }
  return null;
}

// The aim check: every refusal sits above the charge, so a refused launch costs 0.
export function nukeTarget(match, side, target) {
  if (!target || target.x === undefined || target.y === undefined) return { error: NUKE_NEEDS_CELL };
  const x = Number(target.x);
  const y = Number(target.y);
  if (!Number.isInteger(x) || !Number.isInteger(y) || y < 0 || y > 135) return { error: NUKE_OFF_MAP };
  const cell = { x: wrapX(x), y };
  // The radius is config, and a missing key refuses here rather than inside nukeStrike: a launch
  // that bought a strike with no zone would be the one path that charges for nothing. PB-537: the
  // ZONE is the decoded disc threshold, so that is the key the refusal guards.
  const radius = killRadius();
  if (radius === null || blastDist2() === null) return { error: NUKE_RADIUS_UNKNOWN };
  // PB-514: the missile's capital shield, above the charge, so a refusal costs 0. The archive's
  // own line is the whole message, and the 5-tile rule is strict (see CAPITAL_SHIELD_DIST2).
  // b(ii) fails closed (PM 8963): a match that cannot name its capitals, a set that did not fully
  // resolve, a home-country set that came back empty, and a cell the territory map cannot name all
  // refuse and charge 0 rather than reading "I could not tell" as "not home ground". Every one of
  // these sits above the charge in late.useTool, so a refusal costs 0.
  const capitals = resolvedCapitals(match);
  const home = capitals.declared ? homeCountriesOf(match, side) : null;
  if (!capitals.declared || !capitals.complete || !home) {
    return { error: NUKE_HOME_UNKNOWN, capitals: { declared: capitals.declared, complete: capitals.complete, resolved: home ? home.size : 0 } };
  }
  const here = cellCountry(match, cell.x, cell.y);
  // PB-516: the exe's id-8 arm tests the cell's HOME COUNTRY (catalogue 0xDB) before the capital
  // shield (0xDC) and the per-side lead count (0x146e) - FUN_2dfc_0d6e, decompiled.c 25330-25346.
  // So a cell that is both home ground and inside a capital's five tiles reads the home sentence,
  // which is what the archive prints; the shield is graded only where home does not already refuse.
  if (here && here.country !== null && home.has(here.country)) {
    const named = countryName(here.country);
    return {
      error: NUKE_HOME_COUNTRY,
      country: here.country,
      name: named || null,
    };
  }
  // The shield stays above the sea shortcut: a fleet inside a capital's five tiles is refused too.
  const shield = shieldedCapital(match, cell);
  if (shield) return { error: CAPITAL_SHIELD_TEXT, capital: { x: shield.x, y: shield.y, side: shield.side } };
  // PB-242 (frodo 8985 §1, PM 8991 §2): NO_REGION + WATER is not an unknown country. Water belongs
  // to no country, so no home-country rule can reach it and a fleet at sea is a legal aim - which is
  // the point of a sea aim. NO_REGION + land is still unknown (every such cell on this map is lake),
  // and a real region whose site row, site or country byte is missing is a mapping gap rather than
  // "belongs to no country": both keep refusing below. The terrain read is the SAME one
  // wastelandCells() uses, so "is this the sea" has one source and not two.
  if (here && here.region === NO_REGION) {
    const sea = terrainName(cell.x, cell.y);
    if (sea && WATER.has(sea)) return { ok: true, cell, homeGuard: true, water: true, terrain: sea };
  }
  if (!here || here.country === null) {
    return {
      error: NUKE_HOME_UNKNOWN,
      cell: { x: cell.x, y: cell.y },
      reason: here ? here.reason : "no territory",
      // The reason alone ("no region") does not tell a player that the cell was land or water, and
      // PB-242 makes exactly that distinction the difference between a legal aim and a refusal.
      terrain: here && here.region === NO_REGION ? terrainName(cell.x, cell.y) : null,
    };
  }
  // PB-522: a second `home.has(here.country)` test stood here and could never run. The 0xDB arm
  // above already returned on the same predicate, and the guard just above it has established
  // `here && here.country !== null`, so this copy was dead code - two statements of one rule, and
  // only the first reachable. Removed so the home-country rule has exactly one home in this file;
  // the fall-through is the legal aim and nothing else. The node and the battery that grade the
  // ORDER (pb516_refusal_order, pb516_order_mutants) are untouched and still green.
  return { ok: true, cell, homeGuard: true };
}

// Which cells the blast turns to wasteland: every land cell in the DISC (PB-537), the destroyed
// sites' own cells included. Returned sorted and de-duplicated so two runs on one seed produce the
// same event, the same list and the same digest.
export function wastelandCells(match, at, dist2 = blastDist2()) {
  const out = [];
  const span = dist2 === null ? 0 : discSpan(dist2);
  if (!span) return out;
  for (let dy = -span; dy <= span; dy += 1) {
    const y = at.y + dy;
    if (y < 0 || y > 135) continue;
    for (let dx = -span; dx <= span; dx += 1) {
      if (dx * dx + dy * dy >= dist2) continue;
      const x = wrapX(at.x + dx);
      const name = terrainName(x, y);
      if (!name || WATER.has(name)) continue;
      out.push(x + "," + y);
    }
  }
  return [...new Set(out)].sort();
}

export function wastelandAt(match, x, y) {
  if (!match || !Array.isArray(match.wasteland)) return false;
  return match.wasteland.includes(wrapX(x) + "," + Number(y));
}

// The terrain lookup attritionStep takes (move.mjs): a wasteland cell reads as wasteland, everything
// else reads the board. Built once per round, not once per piece.
export function wastelandTerrain(match) {
  const list = Array.isArray(match.wasteland) ? match.wasteland : [];
  // No blast has landed in this room: hand back null so move.attritionStep keeps its own grid path
  // (and its per-round cost) exactly as it was before this ticket.
  if (!list.length) return null;
  const set = new Set(list);
  return (piece) => (set.has(wrapX(piece.x) + "," + Number(piece.y))
    ? "wasteland"
    : terrainName(piece.x, piece.y));
}

function addWasteland(match, cells) {
  const have = new Set(Array.isArray(match.wasteland) ? match.wasteland : []);
  const added = [];
  for (const key of cells) {
    if (have.has(key)) continue;
    have.add(key);
    added.push(key);
  }
  match.wasteland = [...have].sort();
  return added;
}

// The strike itself. Pure in the sense that it is the one writer: it reads the match, removes what
// the blast caught, paints the ground and hands back the events. The caller (late.mjs) owns the
// price, the counters, the warning and the winter roll.
export function nukeStrike(match, side, at) {
  const radius = killRadius();
  const dist2 = blastDist2();
  if (dist2 === null) return { error: NUKE_RADIUS_UNKNOWN };
  const hits = blastHits(match.pieces, at, { shape: "disc", dist2 });
  if (!hits.ok) return { error: hits.error };
  match.pieces = hits.survivors;

  // PB-546 + PB-568: the exe ZEROES the record's whole word at 0x1102 and keeps the slot
  // (decompiled.c 12056-12057: `bVar2 = *(byte *)(local_8 + 0x1102); *(undefined1 *)(local_8 +
  // 0x1102) = 0;`), and nothing removes a row. That byte is not only the subtype: its bits 7:6 are
  // the site's OWNER (the `& 0xc0` test at decompiled.c 2693 against the side word 0xe942 - PM 13148
  // cites the same condition as 2698, one line into the same multi-line test), so the original's
  // ruin is ownerless, not merely type-less. A levelled site therefore KEEPS id/name/x/y and
  // country_id, loses its subtype (`type: 0`) and loses its owner (`owner: null`). PB-546 shipped the
  // type half and kept the owner, which left a levelled city still painting its regions - PB-568
  // removes that deviation. country_id is NOT measured either way; the archive's byte carry does not
  // cover 0x105a, so it stays as seeded and the PM was told so (room 13151) rather than guessed.
  // owner:null is also what every consumer already reads: ownersFor (territory.mjs) answers null for
  // a site with no side, so the ground stops painting; occupy() (economy.mjs) re-owns the ruin when
  // a ground piece stands on it, and because the type stayed 0 it still pays nothing (PB-568 AC3).
  // `kind` stays the levelled kind on purpose: the nuke EVENT keeps carrying it (late.mjs's p.30 city
  // count and the Log line read the event, not the board).
  const doomed = [];
  for (const site of Array.isArray(match.sites) ? match.sites : []) {
    if (!site) continue;
    const caught = DESTROYABLE.has(String(site.kind)) && inDisc(at, site, dist2);
    if (!caught) continue;
    site.type = 0;
    setOwner(match, site, null);
    site.siteKind = siteKindOf(site);
    doomed.push(site);
  }

  const painted = addWasteland(match, wastelandCells(match, at, dist2));

  // PB-537 R2 (12791 §2a/§2b): the flash is the SITE records, read off the table AFTER the R1
  // pass. The exe's ownership loop walks the site slots (decompiled.c 12167-12261): 12210 reads the
  // record's type at 0x1102, 12216-12218 keeps the anchor inside a strict FUN_188b_0216(aim) <
  // 0x1E, and 12225 paints that record. A site destroyed in R1 had its type zeroed at 12057, and
  // PB-546 keeps that row instead of dropping it, so the exclusion has to be read rather than fall
  // out of the list: `site.type !== 0` IS the exe's 12210 test - a type-0 record never reaches
  // 12218. It is NOT `siteTypeOf(site) > 0`: docks and the world.json wells carry no subtype at all
  // (sitetype.mjs header), and they are live site records the flash must still paint. Only a written
  // 0 is the cleared byte. Cosmetic:
  // no strength moves, no cell is written; the page paints and sends nothing. Frame 1 for every
  // kind (the exe's frame-2 switch at 12219-12224 needs the 0x1102 subtype, which the port does not
  // carry - the gap is named in nukes.flashDist2Source). A config without the cosmetic threshold
  // loses the flash, never the launch.
  const fdist2 = flashDist2();
  const sitesAfterBlast = Array.isArray(match.sites) ? match.sites : [];
  const flash = fdist2 === null ? [] : sitesAfterBlast
    .filter((site) => site && site.type !== 0 && inDisc(at, site, fdist2))
    .map((site) => ({ id: site.id, kind: site.kind, x: site.x, y: site.y, owner: site.owner }));

  return { radius, dist2, cell: hits.cell, pieces: hits.killed, sites: doomed, wasteland: painted, flash };
}

// The one sentence the player reads. It names the decoded disc rather than letting a radius of 3
// read as a box, and counts what actually died instead of describing the rule.
export function nukeNote(strike) {
  const pieces = strike.pieces.length;
  const sites = strike.sites.length;
  return `Nuke at ground zero: ${pieces} unit${pieces === 1 ? "" : "s"} and ${sites} ` +
    `site${sites === 1 ? "" : "s"} destroyed. The manual's "within three spaces" is the exe's disc ` +
    `(d\xB2 < ${strike.dist2} tiles, ${discCells(strike.dist2)} cells). ` +
    `The ground there is wasteland.`;
}
