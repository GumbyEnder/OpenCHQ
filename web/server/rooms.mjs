// Durable rooms. A room is a row: id, mode, era, clock, seats and the match blob.
// The process is a cache in front of this table, never the owner of a game.
//
// Writes are one upsert per state change. The probe in tools/bench-rooms.mjs measured a
// 1000-room snapshot at ~11 ms in one transaction against a 140 ms round budget, so
// per-change writes are affordable at the target scale. Two things buy that headroom, and
// neither shrinks the match:
//
//  - The row does not repeat the board's static site table. Sites are rebuilt from
//    board.mjs on load; the row carries which sites the room HAS, which side owns each, and
//    which site is unready. A running room keeps the full site list in memory either way.
//  - created_at is remembered per room, so a round does not SELECT before every upsert.
//
// There is deliberately no index on saved_at: every running room rewrites saved_at every
// round, and maintaining that index cost a third of the snapshot. The 24 h prune is a boot
// time scan of one table, which is cheap at this size.

import { randomBytes } from "node:crypto";

import { boardPayload, matchSites } from "./board.mjs";
import { capitalSetFor } from "./match.mjs";
import { matchSeedOf } from "./rng.mjs";
import { rules } from "./rules.mjs";
import { db } from "./db.mjs";
import { migrateMatch } from "./migrate.mjs";

db.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    era TEXT NOT NULL,
    clock TEXT NOT NULL,
    note TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at TEXT NOT NULL,
    saved_at TEXT NOT NULL
  );
  DROP INDEX IF EXISTS rooms_saved_at;
`);

const IDLE_HOURS = 24;
const SIDES = ["blue", "red"];

const upsertStmt = db.prepare(`
  INSERT INTO rooms (id, mode, era, clock, note, state, created_at, saved_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    mode = excluded.mode,
    era = excluded.era,
    clock = excluded.clock,
    note = excluded.note,
    state = excluded.state,
    saved_at = excluded.saved_at
`);

const createdById = new Map();
const existingCreatedStmt = db.prepare("SELECT created_at FROM rooms WHERE id = ?");

function nowIso() {
  return new Date().toISOString();
}

// The board's site table, once per process per era. A room row stores its own MEMBERSHIP now
// (PB-124, `siteIds` below) and the static half (name, cell, kind, country, the era's subtype
// `type`) is the same for every room of that era on this board.
//
// Two things live here, and they are different questions:
//  - the era roster is what matchSites(era) hands openMatch at the bell: the year's live rows with
//    their `type`, then the docks and oil wells the asset list does not carry at all. A rebuild
//    from boardPayload().sites alone answered the 84-row picture list, so every resumed room lost
//    its 150 docks and its wells and gained the rows the year drops (PB-124).
//  - `type` is not on the asset list; it is joined in by the baked era table. A rebuilt site that
//    loses it is a site the page cannot classify, which is PB-120's resume path - a stored 1918
//    room came back with no `type` on any row, so capitalMarkers() fell through to the fixed-seat
//    fallback and named the London/Berlin cells "Washington"/"Moscow".
//
// The owner byte applyEra() copies is NOT taken here: the row's own siteOwners carry the live
// owners, and the static half never writes an owner.
let staticsCache = null;
function siteStatics(era) {
  const key = String(era === undefined || era === null ? "" : era);
  if (!staticsCache) staticsCache = new Map();
  if (staticsCache.has(key)) return staticsCache.get(key);
  const map = new Map();
  try {
    // No era (a row from before eras, or the raw-list fallback lookup): the bare asset list.
    const roster = key === "" ? (boardPayload().sites || []) : matchSites(key, boardPayload());
    for (const site of roster || []) {
      if (!site || site.id === undefined) continue;
      const id = String(site.id);
      map.set(id, {
        id: site.id,
        name: site.name,
        x: site.x,
        y: site.y,
        kind: site.kind,
        ...(site.type === undefined ? {} : { type: site.type }),
        // PB-364: the static half carries the label too. A rebuilt room row that dropped it would
        // send the page back to the asset list's word on the next load (the PB-120/PB-124 lesson:
        // a field not in this map is a field a resumed room does not have).
        ...(site.siteKind === undefined ? {} : { siteKind: site.siteKind }),
        ...(site.country_id === undefined ? {} : { country_id: site.country_id }),
        ...(site.port === undefined ? {} : { port: site.port }),
        ...(site.region === undefined ? {} : { region: site.region }),
      });
    }
  } catch {
    // No extract on this host: rooms there open with no sites, so there is nothing to add.
  }
  staticsCache.set(key, map);
  return map;
}

// PB-704: THE STORED ROW IS THE PIECES.
//
// Measured on this tree (/mnt/nas/host-ops/openchq/pb704/{piecekeys,midgame-keys}.mjs, real
// match.mjs rooms, rooms.packMatch output): a fresh 1986 row is 14,768 B of which `pieces` is
// 12,996 B (88.0%); the same room at round 30 is 47,249 B of which `pieces` is 43,746 B (92.6%).
// A piece is a fixed-shape record whose rule fields are few and whose IDLE fields are many:
// `fighting` null, `path` [] and `pinned` false on 126/126 fresh pieces; `fightRounds` 0 and
// `meterDry` false on 57/57 at r30; `moveDebt` 0 on 29/29 land pieces; `heldBy`/`heldCell` null on
// the same. Those keys cost bytes on every save and every flush slice and say nothing a reader
// does not already assume.
//
// Two properties this must have, both graded by web/test/nodes/pb704_row_compact.mjs:
//   1. The elision is keyed on an EXPLICIT table, never on falsiness. `pace: 1`, `strength: 100`
//      and `maxStrength: 100` are values a piece must never lose to a truthiness test, and a rule
//      field added by a later card (absent from the table) is CARRIED, not dropped.
//   2. It is EXACT, and it keeps the ORDER. Each packed piece carries `$p`: three base36 chars per
//      dropped key - the table bit, then how many kept keys came before it - appended in the order
//      the keys appeared. unpackPiece re-inserts each one at its own position, so unpack(pack(m))
//      is the same pieces BYTE for byte, which is the contract PB-205 grades on a save slot (its
//      node compares JSON.stringify). A bare mask plus "append the defaults" is deep-equal and
//      still red PB-205: order is part of the record.
//      A row written by an earlier build has no `$p` and passes through untouched instead of
//      acquiring defaults it never had.
const PIECE_ELIDABLE = Object.freeze([
  "facing", "fighting", "path", "pinned", "shots", "fightRounds", "meterDry",
  "moveDebt", "stillRounds", "heldBy", "heldCell", "holdRounds", "transport",
]);
// The bit index of each entry is its position above, so this list may only EVER be appended to:
// a row written today is read by builds whose table is a prefix of this one. PIECE_BIT is the same
// list as a lookup, because packPiece runs once per piece per flush slice and an indexOf per key
// (or an Object.entries per piece) is the difference between this card paying for itself and
// costing more than it saves - measured: Object.entries here took the round from 8.9x to 8.2x and
// the full snapshot from 26 ms to 35 ms before this loop replaced it.
const PIECE_BIT = Object.freeze({
  facing: 0, fighting: 1, path: 2, pinned: 3, shots: 4, fightRounds: 5, meterDry: 6,
  moveDebt: 7, stillRounds: 8, heldBy: 9, heldCell: 10, holdRounds: 11, transport: 12,
});
const PIECE_DEFAULT = Object.freeze({
  facing: null,
  fighting: null,
  path: null, // an empty route; restored as a fresh [] so two pieces never share one array
  pinned: false,
  shots: 0,
  fightRounds: 0,
  meterDry: false,
  moveDebt: 0,
  stillRounds: 0,
  heldBy: null,
  heldCell: null,
  holdRounds: 0,
  transport: false,
});

// One piece, minus the keys that are at their own default, plus the record of WHICH keys went and
// WHERE each one sat. `for..in` and a lookup object, not Object.entries: this is on the round path.
//
// `$p` is that record: three base36 chars per dropped key, in the order the keys appeared in the
// piece - one char of table bit, two chars of "how many kept keys came before it". The ORDER matters
// and a bare mask does not carry it: PB-205's contract is that a save slot's body IS this function's
// output and that unpack(pack(m)) gives back the same pieces BYTE for byte (its node compares
// JSON.stringify), so a restored key has to come back at its original position, not appended. A mask
// alone passed my own deep-equal arm and red PB-205 - the shipped contract is the stronger one.
const DROP_GROUP = 3;

export function packPiece(piece) {
  if (!piece || typeof piece !== "object") return piece;
  let drops = "";
  let kept = 0;
  const row = {};
  for (const key in piece) {
    const bit = PIECE_BIT[key];
    const value = piece[key];
    if (bit !== undefined) {
      const empty = key === "path"
        ? Array.isArray(value) && value.length === 0
        : value === PIECE_DEFAULT[key];
      if (empty) {
        // Two base36 digits of position: a piece carries ~20 keys today, and a one-digit cap would
        // start corrupting rows silently the day a card pushes a dropped key past the 36th.
        drops += bit.toString(36) + kept.toString(36).padStart(2, "0");
        continue;
      }
    }
    row[key] = value;
    kept += 1;
  }
  // Nothing at a default: hand the piece back untouched rather than return a copy of it.
  if (drops === "") return piece;
  row.$p = drops;
  return row;
}

// The inverse. A row with no `$p` (any build before PB-704, or a piece with nothing to elide) is
// returned as it came. Positions are insertions into the kept keys, so the rebuilt record has the
// original key order and two rows of the same match are the same bytes.
export function unpackPiece(row) {
  if (!row || typeof row !== "object" || typeof row.$p !== "string") return row;
  const { $p, ...rest } = row;
  const kept = Object.keys(rest);
  if ($p.length % DROP_GROUP !== 0) return { ...rest }; // a truncated record restores the kept keys
  const drops = [];
  for (let group = 0; group < $p.length; group += DROP_GROUP) {
    const bit = parseInt($p[group], 36);
    const at = parseInt($p.slice(group + 1, group + DROP_GROUP), 36);
    if (!Number.isFinite(bit) || !Number.isFinite(at) || bit >= PIECE_ELIDABLE.length) continue;
    drops.push({ bit, at });
  }
  // Stable sort: two keys that sat next to each other keep the order the piece had them in, because
  // they were appended to `$p` in that order.
  drops.sort((a, b) => a.at - b.at);
  const piece = {};
  let d = 0;
  for (let s = 0; s <= kept.length; s += 1) {
    while (d < drops.length && drops[d].at === s) {
      const key = PIECE_ELIDABLE[drops[d].bit];
      piece[key] = key === "path" ? [] : PIECE_DEFAULT[key];
      d += 1;
    }
    if (s === kept.length) break;
    piece[kept[s]] = rest[kept[s]];
  }
  return piece;
}

// The match with the site table replaced by ownership lists. Everything the match mutates
// (round, clock, pieces, sides, capitals, winner) stays as it is, including routes: a row
// is the paused game, and a route step is not something to drop for a smaller file.
//
// PB-205 exports it: a named save slot's body IS this function's output, so the slot store and the
// room store cannot drift into two serializations.
export function packMatch(match) {
  if (!match || typeof match !== "object") return null;
  const { sites, ...rest } = match;
  const siteOwners = { blue: [], red: [] };
  const sitesUnready = [];
  const siteReadyRounds = {};
  // PB-472: the per-seat "known" mark is site byte 0x1102's low bits (blue 0x08, red 0x10), the
  // original's own once-only memory for the concealed era's sight sweep. The site record carries it
  // as `known`; without this map a save/load would rebuild every site clean and the sentence would
  // fire again on the next round. Only non-zero masks are written.
  const siteKnown = {};
  // PB-124: which sites the room HAS is part of the delta, not a property of the board. Without
  // it the restore asked the era and every room came back as that era's whole roster - 1918 lost
  // all 150 docks and 9 wells and gained 59 cities the year does not hold, which is a refused hull
  // for every side whose berths were docks and an income scan over the wrong ground.
  const siteIds = [];
  // PB-546: a levelled site KEEPS its row with `type: 0` (the exe's cleared type byte). The pack row
  // rebuilds every site from the era/world static half, which would hand the old subtype back on
  // load, so the cleared ids ride the row as their own list - the same shape as siteOwners.
  const sitesLevelled = [];
  for (const site of sites || []) {
    if (!site) continue;
    siteIds.push(site.id);
    if (site.type === 0) sitesLevelled.push(site.id);
    if (SIDES.includes(site.owner)) siteOwners[site.owner].push(site.id);
    // T-011 replaced the boolean with the round a site comes back. The boolean is still written
    // for a row read by an older build, and the round is what a current build reads back.
    const readyRound = Number(site.readyRound);
    if (Number.isFinite(readyRound) && readyRound > 0) {
      siteReadyRounds[String(site.id)] = Math.floor(readyRound);
      sitesUnready.push(site.id);
    }
    const known = Number(site.known);
    if (Number.isFinite(known) && known > 0) siteKnown[String(site.id)] = Math.floor(known);
  }
  // PB-704: the piece table goes out through packPiece (each row carries `$p`, its own elision
  // record with positions), and an EMPTY site map is ABSENT rather than written. Assignment, never
  // `delete`: V8 drops
  // a spread object into dictionary mode on delete, and stringifying a dictionary-mode match cost
  // more than the ~71 B this saves (measured; the pieces are 88-93% of the row and are where the
  // bytes that matter are). All four read as "empty" when absent - unpackMatch's `|| []` and
  // `: {}` fallbacks are the same answer - so no row vintage changes meaning.
  //
  // siteIds and siteOwners stay UNCONDITIONAL and are not folded: an empty `siteIds` is not an
  // absent one (unpack rebuilds the era roster on that difference, PB-124), and `siteOwners` is
  // the pre-T-001 row discriminator unpack keys on. Two fields where absent means something else
  // are worth their ~50 B.
  const row = { ...rest };
  row.pieces = Array.isArray(rest.pieces) ? rest.pieces.map(packPiece) : rest.pieces;
  row.siteIds = siteIds;
  row.siteOwners = siteOwners;
  if (sitesUnready.length) row.sitesUnready = sitesUnready;
  if (Object.keys(siteReadyRounds).length) row.siteReadyRounds = siteReadyRounds;
  if (Object.keys(siteKnown).length) row.siteKnown = siteKnown;
  if (sitesLevelled.length) row.sitesLevelled = sitesLevelled;
  // PB-381: whether the match ever DECIDED its owners, written as a row fact rather than inferred.
  // A match saved before economy.seedOwners first ran (lobby/setup/round-0) says false, and the
  // loader must not hand it back marked as seeded. In this build every room's match is seeded at the
  // bell (lobby.opened), so no live row says false; it is the fail-safe the loader's condition is
  // measured against (web/test/nodes/pb381_seed_once.mjs s4).
  row.ownersSeeded = match.ownersSeeded === true;
  row.moneyUnit = "millions";
  return row;
}

// A row written while the port carried a resource kind the config no longer defines can still
// name that kind on a seat. Nothing reads an unknown kind at runtime, but leaving the field in
// the restored match would let a future config reuse the name and resurrect a stock from an old
// save. The config table is the schema: drop every kind this era does not define, at the load
// boundary, and leave the rest of the row untouched.
function dropRetiredResources(match) {
  if (!match || typeof match !== "object") return match;
  const table = rules().resources;
  const era = String(match.era ?? "");
  const live = new Set();
  if (table && typeof table === "object") {
    for (const [kind, spec] of Object.entries(table)) {
      if (kind.startsWith("_") || !spec || typeof spec !== "object") continue;
      if (Array.isArray(spec.eras) && !spec.eras.map(String).includes(era)) continue;
      live.add(kind);
    }
  }
  for (const side of SIDES) {
    const seat = match.sides && match.sides[side];
    if (!seat || typeof seat !== "object") continue;
    const resources = seat.resources;
    if (!resources || typeof resources !== "object") continue;
    for (const kind of Object.keys(resources)) {
      if (!live.has(kind)) delete resources[kind];
    }
    if (Object.keys(resources).length === 0) delete seat.resources;
  }
  return match;
}

// Rows written before T-001 stored cash in whole billions and could carry the generic "ship"
// kind. migrate.mjs owns that migration; unpack runs it on every load.

// Rebuild the full site list from the board, then apply the ownership the row recorded.
// A row written before this format (a plain sites array) is passed through untouched, but is
// still migrated for unit kinds and the money scale.
export function unpackMatch(packed) {
  if (!packed || typeof packed !== "object") return null;
  // PB-381: NOT marked. A row without `siteOwners` is either a pre-T-001 row or a match saved before
  // its owners were ever decided; both have to be seeded, and the marker would stop it.
  if (!packed.siteOwners && Array.isArray(packed.sites)) {
    return dropRetiredResources(restorePackedRow(withCapitalSet(migrateMatch({ ...packed }))));
  }
  const { siteOwners, sitesUnready, siteIds, sites, siteKnown, siteReadyRounds, sitesLevelled, ...rest } = packed;
  const owners = new Map();
  for (const side of SIDES) {
    for (const id of (siteOwners && siteOwners[side]) || []) owners.set(String(id), side);
  }
  const unready = new Set(((sitesUnready || [])).map((id) => String(id)));
  // PB-704: siteReadyRounds is destructured OUT of the row, like the rest of the site table. It used
  // to ride `...rest` onto the loaded match, so a saved room carried a stray copy of its own site
  // table around and wrote it back on the next save. The map is read here and rebuilt onto the
  // sites; the match does not need it. (A row written before this card still loads the same.)
  const readyRounds = siteReadyRounds && typeof siteReadyRounds === "object" ? siteReadyRounds : {};
  // PB-472: the concealed era's per-seat known bits, keyed by site id. A row written before the map
  // existed has no marks, which is the honest reading of that row: nothing was recorded.
  const knownMasks = siteKnown && typeof siteKnown === "object" ? siteKnown : {};
  // PB-546: the ids the strike levelled. Their cleared subtype is a ROW fact, not a property of the
  // era static half the rebuild starts from.
  const levelled = new Set((Array.isArray(sitesLevelled) ? sitesLevelled : []).map((id) => String(id)));

  const rebuilt = [];
  // PB-124: a row that recorded its membership rebuilds exactly that list, in that order, with the
  // era's static half (including `type`) on every id the era roster names. Ids the era roster does
  // not carry at all - a dock or a well is not in the 84-row asset list - fall back to the bare
  // board list so a row is never rebuilt thinner than it was saved.
  // A row written before PB-124 recorded no membership; the era's whole roster is the best answer
  // it admits, which is what it got before, minus the rows the year drops.
  const eraMap = siteStatics(rest.era);
  const rawMap = siteStatics();
  // PB-502: the concealed era's 84 generated cells are the ROOM's, not the era's. `world` is the
  // opening copy openMatch stored on the match (packMatch spreads every non-site field), so a saved
  // 9999 room rebuilds the exact cells it was dealt instead of asking siteStatics for an asset list
  // the era does not have. A row written before this field is a pre-PB-502 room: it keeps whatever
  // roster its pack row recorded, which is the old 271-site board it was played on.
  const worldMap = Array.isArray(rest.world)
    ? new Map(rest.world.filter(Boolean).map((site) => [String(site.id), site]))
    : null;
  const baseFor = (id) => {
    const fromWorld = worldMap ? worldMap.get(String(id)) : null;
    if (fromWorld) {
      // The row's own owner/known are the pack row's answer (siteOwners / siteKnown); the snapshot
      // only carries geometry, subtype and kind.
      const { owner: _owner, known: _known, ...staticHalf } = fromWorld;
      return staticHalf;
    }
    return eraMap.get(String(id)) || rawMap.get(String(id));
  };
  const entries = Array.isArray(siteIds) && siteIds.length
    ? siteIds.map((id) => [String(id), baseFor(id)])
    : [...eraMap];
  for (const [key, base] of entries) {
    if (!base) continue;
    const owner = owners.get(key) ?? null;
    // A row from before T-011 carries the boolean only, with no duration: the city comes back on
    // the next round rather than staying unready forever, so a loaded room can produce again.
    const legacy = unready.has(key) && !Number.isFinite(Number(readyRounds[key]));
    const readyRound = legacy ? (Number(rest.round) || 0) + 1 : Number(readyRounds[key]);
    const known = Number(knownMasks[key]);
    rebuilt.push({
      ...base,
      owner,
      // PB-546: a levelled row is restored as a levelled row, whatever subtype the static half had.
      ...(levelled.has(key) ? { type: 0, siteKind: "" } : {}),
      ...(Number.isFinite(readyRound) && readyRound > 0 ? { readyRound } : {}),
      ...(Number.isFinite(known) && known > 0 ? { known: Math.floor(known) } : {}),
    });
  }
  const match = migrateMatch({ ...rest, sites: rebuilt });
  return dropRetiredResources(seededOnLoad(restorePackedRow(withCapitalSet(match)), packed.ownersSeeded));
}

// PB-704: the inverse of packPiece. Every piece row is expanded through its own `$p` record; a row
// from a build before this card carries no record and is handed back untouched.
function restorePackedRow(match) {
  if (!match || typeof match !== "object") return match;
  if (Array.isArray(match.pieces)) match.pieces = match.pieces.map(unpackPiece);
  return match;
}

// PB-381: a row's owners ARE the record - every site it names is blue or red, and every null
// between them is a decision the match already made (an aid step that left the city neutral), not a
// blank for economy.seedOwners to guess at again. So a loaded match whose row carries `siteOwners`
// is marked seeded, whatever its vintage: rows written before the marker existed would otherwise be
// re-seeded on their first purchase or round, which silently re-owned aid-neutral cities in a rolled
// era. The exception is a row that says `ownersSeeded: false` - a match saved before seedOwners ever
// ran - which is NOT marked, so the first seed after the reload is the one that happens (and the
// second is the no-op). A row with no `siteOwners` at all is pre-T-001 and is not marked either: its
// ownership was never recorded in a form the loader can trust. The marker is the same boolean
// seedOwners sets, so the two paths cannot spell it differently.
function seededOnLoad(match, decided) {
  if (match && typeof match === "object" && decided !== false) match.ownersSeeded = true;
  return match;
}

// Rows written before B-3b carry no capital set, and without one the win check refuses every set and
// the room could never be finished. Rebuild it from the board the row already carries: the file years
// are the same join as at launch, and a rolled year re-rolls from the recorded owners with its era as
// the seed (deterministic, though not necessarily the rooms' original draw).
//
// This runs on every unpack path, including the pre-T-001 one above: a legacy row hits the same wall
// on load, and putting the rebuild after that early return left exactly the hole this guard exists
// to close.
function withCapitalSet(match) {
  if (!match) return match;
  // PB-486 bounce (frodo 12159 s6): the mint is INDEPENDENT of the capital set. The rows in the
  // table at ship time have this shape, not a pre-B-3b one: the pre-PB-486 openMatch stored
  // `capitalSeed: options.seed` = undefined, packMatch's `...rest` carried the undefined, and JSON
  // drops it through the store - while capitalSet was always written. With the mint nested inside the
  // capital-set guard below, every room open at deploy loaded with no seed and streamed on the
  // fixture constant for the rest of its life. The mint is STORED, so it is the row's only draw and
  // every later load replays the same streams.
  //
  // A loaded room KEEPS the capital set it saved: the capitals are the win condition and they were
  // drawn from the old seed, so re-rolling them here would move a live board. That room's old leak
  // already materialised - rewriting a win condition is not a repair; only its streams get the new
  // seed from now on.
  if (match.capitalSeed === undefined || match.capitalSeed === null || match.capitalSeed === "") {
    match.capitalSeed = randomBytes(4).readUInt32BE(0);
  }
  if (!match.capitalSet || !Array.isArray(match.capitalSet.list)) {
    match.capitalSet = capitalSetFor(match.era, match.sites, matchSeedOf(match));
  }
  return match;
}

// T-034 step 3: the open grace windows, as wall-clock deadlines in milliseconds. Only the two sides,
// only finite values: a row written by an older build carries none, and a hand-edited row cannot arm
// a window the lobby never opened.
function graceWindows(source) {
  const out = {};
  if (!source || typeof source !== "object") return out;
  for (const side of ["blue", "red"]) {
    const at = Number(source[side]);
    if (Number.isFinite(at) && at > 0) out[side] = Math.round(at);
  }
  return out;
}

// The row keeps the seats and anything the match will need. It is JSON so the match shape
// can grow without a migration per node.
export function saveRoom(room) {
  const windows = graceWindows(room.grace);
  const state = JSON.stringify({
    seats: room.seats ?? {},
    match: packMatch(room.match),
    resume: room.resume === true,
    // The room's own clock speed (T-004, Manual p.34-35). It lives in the row's state JSON because
    // the table's columns are the room's identity, not its settings.
    speed: Number.isInteger(room.speed) ? room.speed : 1,
    // PB-134: which seat is holding the clock, and whether the room itself is stopped by a
    // disconnect. A restart must not hand a held clock back with no holds: either seat's `run`
    // would then lift a pause the other seat still owns.
    holds: {
      blue: Boolean(room.holds && room.holds.blue === true),
      red: Boolean(room.holds && room.holds.red === true),
    },
    roomHold: room.holdRoom === true,
    // T-034 step 3: an open grace window must survive a restart, or a deploy would forgive an
    // abandonment it never saw; the deadline is absolute, so the row cannot restart the window.
    grace: Object.keys(windows).length ? windows : undefined,
  });
  let created = createdById.get(room.id);
  if (!created) {
    try {
      const existing = existingCreatedStmt.get(room.id);
      created = existing ? existing.created_at : nowIso();
    } catch {
      // A room id that is not a string, or a failed read, still gets a stamp.
      created = nowIso();
    }
    createdById.set(room.id, created);
  }
  upsertStmt.run(
    room.id,
    String(room.mode ?? "bot"),
    String(room.era ?? "1986"),
    String(room.clock ?? "held"),
    String(room.note ?? ""),
    state,
    created,
    nowIso()
  );
  return true;
}

export function deleteRoom(id) {
  db.prepare("DELETE FROM rooms WHERE id = ?").run(id);
  createdById.delete(id);
}

// A room is durable within FLUSH_SECONDS of rounds. The tick marks a room dirty; each round
// writes a slice of the dirty rooms, so 1000 running rooms never all hit the disk in the
// same 0.14 s round. A player action (create, order, run, hold, leave, a win) still saves
// immediately, because those are the changes a player would notice losing.
export const FLUSH_SECONDS = 2;

// How many rounds of the configured length fit in that window. A 5 s round writes every
// dirty room each round; a 0.14 s round writes about a fifteenth.
export function flushWindow(roundSeconds) {
  const round = Math.max(0.001, Number(roundSeconds) || 0.14);
  return Math.max(1, Math.ceil(FLUSH_SECONDS / round));
}

// `window` is how many rounds a dirty room may wait before it is written.
export function flushRooms(list, cursor = 0, window = 1) {
  const dirty = list.filter((room) => room && room.dirty);
  if (!dirty.length) return { cursor, written: 0 };
  const rounds = Math.max(1, Math.floor(window) || 1);
  const slice = Math.max(1, Math.ceil(dirty.length / rounds));
  let written = 0;
  // One transaction for the slice. Without it each upsert is its own commit, which costs
  // more than the state it writes.
  db.exec("BEGIN");
  try {
    for (let i = 0; i < slice; i++) {
      const room = dirty[(cursor + i) % dirty.length];
      saveRoom(room);
      room.dirty = false;
      written += 1;
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { cursor: cursor + slice, written };
}

export function roomCount() {
  return db.prepare("SELECT COUNT(*) AS n FROM rooms").get().n;
}

// A room always comes back paused. Nothing may keep a clock running across a restart: the
// server owns the clock, and a fresh process must not resume rounds nobody asked for.
export function loadRooms() {
  const rows = db.prepare("SELECT * FROM rooms ORDER BY saved_at").all();
  return rows.map((row) => {
    let state = {};
    try {
      state = JSON.parse(row.state) || {};
    } catch {
      state = {};
    }
    const match = unpackMatch(state.match ?? null);
    createdById.set(row.id, row.created_at);
    // A restored game is paused, and so is its match: one clock, never two. The one exception
    // is a room that was marked to resume when the process drained for a deploy: that stop was
    // ours, not the player's, so the match comes back running with the clock it had.
    const resuming = state.resume === true && row.clock === "running" && Boolean(state.seats);
    if (match && typeof match === "object") match.clock = resuming ? "running" : "held";
    return {
      id: row.id,
      mode: row.mode,
      era: row.era,
      clock: resuming ? "running" : "held",
      resume: false,
      note: resuming ? "Resumed after a deploy." : String(row.note || ""),
      seats: state.seats ?? {},
      match,
      // A row written before T-004 carries no speed: it plays at the old single clock, which is
      // speed 1.
      speed: Number.isInteger(state.speed) ? Math.min(6, Math.max(0, state.speed)) : 1,
      // PB-134: a restored held room has nobody connected, so it is stopped by the room until a
      // seat rejoins; the holds each seat left are kept, because those are that seat's, not ours.
      holds: {
        blue: Boolean(state.holds && state.holds.blue === true),
        red: Boolean(state.holds && state.holds.red === true),
      },
      holdRoom: resuming ? false : state.roomHold === true || row.clock !== "running",
      // T-034 step 3: the windows that were open when the process stopped. They come back with
      // their ORIGINAL deadlines, so a restart neither forgives nor restarts an absence. A room the
      // drain marked to resume carried the deploy's own disconnect: those windows are ours and are
      // dropped, or a slow deploy would score a war nobody abandoned.
      grace: resuming ? {} : graceWindows(state.grace),
      savedAt: row.saved_at,
    };
  });
}

// Games nobody has touched in a day are not worth the row.
export function pruneRooms(hours = IDLE_HOURS) {
  const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const done = db.prepare("DELETE FROM rooms WHERE saved_at < ?").run(cutoff);
  return Number(done.changes || 0);
}
