// The match object. It lives in the server, in JavaScript; the page only draws what it is
// sent. This module owns the opening position for each era and the shape everything else
// reads. See docs/CONTRACTS.md.
//
// The archive's opening was a land piece on each capital plus one ship at sea. 1918, 1942,
// 1986 and the concealed start keep that; 2023 starts empty on purpose. The two sea cells
// are the archive's own ocean cells off the capital-to-capital corridor (match_state.gd:
// SEA_BLUE, SEA_RED) - positions, not combat or economy figures.

import { randomBytes } from "node:crypto";

import { SEATS, bundledBoard } from "./board.mjs";
import { capitalRows, capitalSet, capitalsFromFile } from "./capitals.mjs";
import { generateWorld, isConcealedEra } from "./worldgen.mjs";
import { openingForce } from "./dispositions.mjs";
// PB-562: the opening attitude table, seeded from the era table's raw site bytes the way the
// archive's loader does it.
import { applyEraOpening, eraTable } from "./era.mjs";
import { seedAttitude } from "./opinion.mjs";
import { combatRules, handicapDefault, opponentPool, rosterFor, roundSeconds, startPool } from "./rules.mjs";
import { DOMAIN_BY_KIND } from "./shop.mjs";
// PB-245b: 1986 and 2023 open in the cold war (manual printed p.31), so the opening position carries
// the peace state from the deal. 1918 and 1942 get null and open at war (AC5).
import { openingPeace } from "./peace.mjs";
// The opening satellite pair is seeded from the same module that owns every other satellite write
// (PB-224, PM 8913 §2: 1986/2023 open with one per side, every other era with none).
import { startSatellites } from "./satellite.mjs";
// PB-625: the opening army is a PLACEMENT too. A measured disposition can put a land piece on
// water (1942 blue's infantry at 276,93 and red's tank at 168,52 both sit on ocean cells), and the
// original stamps the cargo bit for them at layout load; without this they open as shore infantry
// sitting in the sea. The predicate is placement.mjs's, so buy and setup share one rule.
import { transportAtPlacement } from "./placement.mjs";

export const ERAS = ["1918", "1942", "1986", "2023", "9999"];

// Ocean cells off the corridor. X wraps, Y does not.
export const SEAS = {
  blue: { x: 0, y: 15 },
  red: { x: 300, y: 70 },
};

export function eraOf(value) {
  const era = String(value ?? "1986");
  return ERAS.includes(era) ? era : "1986";
}

function piece(side, domain, x, y, kind = null, extra = {}) {
  // Strength is part of the piece's shape now (T-003): a unit opens at the config's maximum and
  // the page draws the bar from these two fields.
  const max = combatRules().maxStrength;
  const strength = Number(extra.strength) > 0 ? Math.min(Number(extra.strength), max) : max;
  const out = {
    id: extra.id || `${side}:${domain}`,
    side,
    domain,
    kind,
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    strength,
    maxStrength: max,
    pinned: false,
  };
  // The original's kind 3 is infantry that stood still long enough to dig in; every setup piece on
  // eligible ground opens that way (docs/re/COMBAT.md). Carried as the remake's own flag, not as a
  // second kind name.
  if (extra.entrenched === true) out.entrenched = true;
  return out;
}

// The opening force used to carry `kind: null`, so the Buy panel said "two opening units have no
// recorded type" (T-007 AC9). The archive's order of battle was never recovered, but the roster
// was: an era's first land unit and first sea unit are the honest names for the piece the setup
// puts on each capital and at sea, and they are the era's own names, not invented ones.
function openingKinds(era) {
  const roster = rosterFor(era) || [];
  const firstOf = (domain, fallback) =>
    roster.find((kind) => DOMAIN_BY_KIND[kind] === domain) || fallback;
  return { land: firstOf("land", "infantry"), sea: firstOf("sea", "cruiser") };
}

// Opening pieces for one era. 2023 places none. A year the original's round-0 capture covers
// spawns the captured army exactly - same kinds, same cells, same side, dug-in infantry included
// (T-013b). Every year without a capture keeps the four-piece opening: a land piece on each seat
// and a ship at sea, labelled UNMEASURED in web/data/dispositions.json.
//
// `seats` is the era's own seats (eraSeats below). Without it the archive's fixed pair is used,
// which is what a rolled year draws from anyway.
export function openingPieces(era, seats = SEATS, options = null) {
  const year = eraOf(era);
  if (year === "2023") return [];
  // PB-502: the concealed era opens with NOTHING. Measured three launches (PB-498(d)): 0x906 has
  // no active unit and 0x3588 no site, at r0/r10/r20, while the same dump on 1942 at r0 finds 60.
  // Both sides buy their army out of the 10000 the generator hands them.
  if (year === "9999") return [];
  const force = openingForce(year);
  if (force) {
    const out = [];
    for (const side of ["blue", "red"]) {
      let serial = 0;
      for (const row of force.sides[side]) {
        // PB-788 test fixture (lobby's fixtureNoAir): a leg that grades a GROUND exchange opens a
        // room with the era's aircraft left out of the deal, so the bot's air arm cannot reach into
        // the cells being graded. It is not a game rule - no public room can ask for it - and it
        // changes no other row, so the army, the sites and the seats are exactly the era's own.
        if (options && options.noAir === true && String(row.kind) === "aircraft") continue;
        // `open` keeps these ids out of the namespace a purchase uses (`<side>:<kind>:<n>`, from
        // seat.bought), so a bought unit can never collide with a setup piece (T-013b).
        let id = `${side}:open:${row.kind}:${serial}`;
        while (out.some((unit) => unit.id === id)) id = `${side}:open:${row.kind}:${++serial}`;
        // PB-792: an aircraft row rides this same loop. Its kind is what makes it air
        // (`placement.layerOf`), its domain is "land" like a purchased plane, and it arrives ready
        // - the original's layout has no readiness byte, so `inactiveUntil` is simply absent.
        out.push(piece(side, row.domain, row.x, row.y, row.kind, {
          id,
          strength: row.strength,
          entrenched: row.entrenched,
        }));
        serial += 1;
      }
    }
    return out;
  }
  const kinds = openingKinds(year);
  const blue = seats.blue || SEATS.blue;
  const red = seats.red || SEATS.red;
  return [
    piece("blue", "land", blue.x, blue.y, kinds.land),
    piece("blue", "sea", SEAS.blue.x, SEAS.blue.y, kinds.sea),
    piece("red", "land", red.x, red.y, kinds.land),
    piece("red", "sea", SEAS.red.x, SEAS.red.y, kinds.sea),
  ];
}

// PB-646: the original's 1918/1942/1986 seat table - one compiled-in 6-byte constant, not a rule
// derived from the file's capital rows.
//
// FUN_20b1_01b6's `era < 3` branch (decompiled.c 13164-13187, gate `cmp [0x19e],2` at 20b1:0c21)
// reads one byte per side and era and writes ONLY the seat cells:
//     site = byte[side*3 + era + DS:0x1bbe]
//     site -> 0x146a (blue) / 0x146c (red), x from word[0xf5e+site*2], y from byte[0x1006+site]
// It never calls FUN_23aa_0b46, so an era<3 opening carries none of 0b46's writes: no 10000 at
// 0x1446, no owner/subtype byte, no 2000 at 0x148e. 2023 is the overlay that DOES call 0e1c/0b46
// (decompiled.c 17339-17349); it must never index this table.
//
// The six bytes, read from the pinned image CHQ_unpacked.EXE (file offset 0x3446e; DS base 0x328b0,
// from "STARTING MONEY" at file 0x3578d = DS:0x2EDD):
//     11 3e 3e 0b 0b 3f
//     blue bytes 0-2  [17 Paris, 62 Washington, 62 Washington]
//     red  bytes 3-5  [11 Berlin, 11 Berlin,      63 Moscow]
// 1918's pair is also the one measured live (0x146a = 17, 0x146c = 11). A reader pointed at an
// image whose sha256 differs must fail loudly rather than re-index these bytes - the node test and
// /mnt/nas/host-ops/openchq/pb646-seats/read-seat-table.py both check the hash before the offset.
export const SEAT_TABLE_IMAGE = Object.freeze({
  name: "CHQ_unpacked.EXE",
  sha256: "e8f1fac5a88ffc1a1875fc3b73f8446168f6fb33e9f692c0615520c4aef1e2da",
  dsAddress: 0x1bbe,
  fileOffset: 0x3446e,
});
export const SEAT_TABLE_BYTES = Object.freeze([0x11, 0x3e, 0x3e, 0x0b, 0x0b, 0x3f]);
// Indexed by era NUMBER, never by the year string: 1918/1942/1986 are 0/1/2. Nothing outside the
// three file eras has an entry, and seatSiteId refuses to answer for them.
export const SEAT_ERA_NUMBER = Object.freeze({ "1918": 0, "1942": 1, "1986": 2 });
const SEAT_SIDE_OFFSET = Object.freeze({ blue: 0, red: 3 });

// The table's site id for one side of one era number. Throws on a side or era number the table does
// not cover, so a 2023 or rolled year can never borrow a file-era seat by accident.
export function seatSiteId(side, eraNumber) {
  const offset = SEAT_SIDE_OFFSET[side];
  if (offset === undefined) throw new Error("PB-646: the seat table has no offset for side " + JSON.stringify(side));
  const number = Number(eraNumber);
  if (!Number.isInteger(number) || number < 0 || number > 2) {
    throw new Error("PB-646: the seat table covers era numbers 0-2 (1918/1942/1986), not " + JSON.stringify(eraNumber));
  }
  const siteId = SEAT_TABLE_BYTES[offset + number];
  if (!Number.isInteger(siteId) || siteId <= 0) {
    throw new Error("PB-646: seat table byte " + (offset + number) + " is not a site id");
  }
  return siteId;
}

// The table's six answers, derived from the bytes above rather than typed a second time.
export const SEAT_TABLE_PAIRS = Object.freeze({
  blue: Object.freeze([0, 1, 2].map((number) => seatSiteId("blue", number))),
  red: Object.freeze([0, 1, 2].map((number) => seatSiteId("red", number))),
});

// The era's two seats: the original's table for 1918/1942/1986, and the archive pair for the years
// whose capitals are rolled (2023, the concealed start), which have no rows and keep it untouched.
//
// The table ids are joined to the board's live sites: the seat is the site the table names, never
// the side's first/last/highest owned capital row (1918 blue owns London 10 AND Paris 17, and the
// original starts blue on Paris). A site list that is present but missing a table id is a broken
// board and is refused, not silently re-pointed at another capital. A caller with no site list at
// all (a pure fixture) still gets the archive pair; it has no cells to join the ids to.
export function eraSeats(era, sites = []) {
  const out = { blue: { ...SEATS.blue }, red: { ...SEATS.red } };
  const year = eraOf(era);
  const eraNumber = SEAT_ERA_NUMBER[year];
  if (eraNumber === undefined) return out;
  const byId = new Map((sites || []).map((site) => [String(site && site.id), site]));
  if (!byId.size) return out;
  for (const side of ["blue", "red"]) {
    const siteId = seatSiteId(side, eraNumber);
    const site = byId.get(String(siteId));
    if (!site) {
      throw new Error("PB-646: era " + year + " " + side + " seat " + siteId + " is not in this board's site list");
    }
    out[side] = { name: String(site.name), x: Number(site.x), y: Number(site.y), siteId: Number(site.id) };
  }
  return out;
}

// PB-502: the concealed era's two seats are the generator's capitals, not the archive pair. Every
// caller that reads a seat (capital points, the concealment note, the win check's site ids) follows
// the generated board this way, so there is no second copy of "where blue starts".
function seatsFromGenerated(generated) {
  const out = {};
  const bySide = new Map((generated.capitals || []).map((capital) => [capital.owner, capital]));
  for (const side of ["blue", "red"]) {
    const capital = bySide.get(side);
    if (!capital) {
      out[side] = { ...SEATS[side] };
      continue;
    }
    out[side] = {
      name: String(capital.name || SEATS[side].name),
      x: Number(capital.x),
      y: Number(capital.y),
      siteId: Number(capital.siteId),
    };
  }
  return out;
}

// One side's opening state. `cash` is passed in by openMatch because the two sides no longer open
// on the same number: the player's side gets the era's recovered pool, and the opponent's side gets
// the starting-money spinner (Manual p.17), which is the handicap and not the player's cash.
function sideState(era, cash = null) {
  return {
    cash: cash === null || cash === undefined ? startPool(era) : cash,
    fuel: null, // set from rules().fuel.reserve by economy; null means untouched
    dry: false,
    cities: [],
    wells: [],
    bought: 0,
  };
}

// The era's capital set for this match: the file's subtype-1/2 rows joined to the live sites.
// `tick.checkWin` reads this list, so it is membership and nothing else - the holder is the site
// record's owner, written by `economy.occupy` when troops take the cell (B-3b ruling).
//
// A file year whose site list does not carry every row keeps the gap in `missing` rather than
// rolling replacements: the win check refuses to decide a match on a partial set, because a
// capital silently dropped would make the win easier than the original's. The years with no capital
// rows (2023 and the concealed 9999) get the two rolled capitals, which is the reading that ships.
// The literal "????" label is not an era id: eraOf sends it to 1986, so it inherits 1986's four
// file capitals rather than rolling - a test-only path, pinned in capital_open.
export function capitalSetFor(year, sites, seed) {
  const { rows } = capitalRows(year);
  if (!rows.length) return capitalSet(year, sites, seed);
  const joined = capitalsFromFile(year, sites);
  return { era: joined.era, source: "file", list: joined.list, missing: joined.missing };
}

// A fresh match. Round 0 is held: no clock, no orders, no movement yet. `sites` is the board
// asset list with an owner per site, filled by the economy module when oil lands.
//
// `options.handicapSide` names the side that is NOT the player, and `options.opponentPool` is the
// spinner value in billions. Without them both sides open on the recovered player pool, which is
// what a two-human match does: p.17's spinner handicaps an opponent, and there is no bot to
// handicap when two people sit down.
export function openMatch(era, sites = [], options = {}) {
  const year = eraOf(era);
  const side = options && (options.handicapSide === "blue" || options.handicapSide === "red")
    ? options.handicapSide
    : null;
  // The spinner the original would have shown, per era (p.17 applies to all scenarios). An era
  // whose config records no default (or no bot to handicap) applies no value at all: both sides
  // then open on the player's pool.
  const eraSpinner = side === null ? null : handicapDefault(year);
  const spinner = eraSpinner === null
    ? null
    : (options.opponentPool === undefined || options.opponentPool === null
      ? eraSpinner
      : Number(options.opponentPool));
  const opponentCash = side === null ? null : opponentPool(year, spinner);
  // PB-486: every match carries its own seed. `options.seed` is the lobby's (and every test's) way
  // to pin one; with none supplied a fresh 32-bit number is drawn here and stored on the match as
  // `capitalSeed`, so the capital roll, the air stream, the nuclear stream and the aftermath switch
  // all read ONE per-match number that a saved room, a reload or a replay reproduces exactly.
  //
  // Before this, an unpinned match fell back to the era STRING: every fresh 1986 room hashed to
  // seedOf("air:1986") and drew 97 on its first air roll, so the first air mission of every room
  // died on the same roll - and every concealed (9999) room rolled the same two capital sites, which
  // is a concealed-information leak, not just a replay quirk. The exe's own seeding is UNVERIFIED
  // (no seed routine was named in the disassembly), so a per-match random seed is a PORT DECISION.
  const supplied = options && options.seed;
  const seed = supplied === undefined || supplied === null || supplied === ""
    ? randomBytes(4).readUInt32BE(0)
    : supplied;
  // The site records every other module reads: the asset list's cell, kind and country, plus the
  // era table's subtype and opening owner (R2: `type` beside `kind`, never inside it).
  //
  // PB-502: the concealed era has no asset list. FUN_23aa_054c generates its 84 sites per launch
  // (worldgen.mjs), and the seed just minted above is the one that generates them, so a room's
  // board is as replayable as its capital draw. `world` is kept on the match because the generated
  // cells are not a property of the era: rooms.unpackMatch rebuilds a saved room from it.
  const generated = isConcealedEra(year) ? generateWorld(seed, options.board) : null;
  const raw = generated && generated.sites.length ? generated.sites : sites;
  // PB-710: the era's OPENING is the table's, and CREATION is where a match takes it, through the
  // same table the reload reads. A room's static half is rebuilt per recorded id on load
  // (rooms.unpackMatch: siteStatics(era) -> board.matchSites), so the fields creation may take are
  // exactly the ones that rebuild takes: `type`, PB-127's demoted `kind`, the PB-364 word, and the
  // owner the file years write. Membership is the pack row's `siteIds` and the 2023 draw is
  // capitals.rollCapitals', so neither is touched here. Before this, a match opened from the
  // type-less 84-row asset list - every fixture, every caller that hands openMatch a bare board -
  // paid by kind before the save and by the era subtype after it: 66 of 1942's 84 table rows
  // changed class across one reload and the pay moved with them.
  //
  // `eraOpening: false` is for a FIXTURE that wants the board it built rather than the year's, and
  // it is an option on purpose: nothing here infers intent from whether rows happen to carry a
  // subtype. A generated (concealed) board needs no such option - it has no era table row and its
  // own generator is the writer of its subtypes.
  const source = generated && generated.sites.length || options.eraOpening === false
    ? raw
    : applyEraOpening(raw, year);
  const opening = source.map((site) => ({
    id: site.id,
    name: site.name,
    x: site.x,
    y: site.y,
    kind: site.kind,
    // The era table's subtype travels beside `kind`, never inside it, and the table's owner is
    // the opening for the years the original wrote one from a file. Docks and oil wells are not
    // in the table: neither field reaches them, and the economy seeds them from country/region.
    ...(site.type === undefined ? {} : { type: site.type }),
    // PB-364: the manual's word for this site, carried from board.matchSites so the page's inspect
    // line reads the subtype instead of the asset list's `kind` (Sevastopol id 21 is subtype 3).
    // PB-710: the word follows the subtype where the table has one - era.applyEraOpening writes both,
    // so a caller holding the type-less asset list gets the table's word too instead of the asset
    // list's own (1942's sites 11 and 17 arrive labelled "city"; the table makes them subtype 2 and
    // 1). A row the table does not name keeps whatever word its caller supplied, which is what the
    // reload's rawMap fallback hands back for the same id.
    ...(site.siteKind === undefined ? {} : { siteKind: site.siteKind }),
    // PB-562: the raw 0x1102 byte stays OUT of the site table (pb511 pins its hash and every wire
    // payload carries these rows). openMatch reads it from the era table by id when it seeds.
    owner: site.owner === "blue" || site.owner === "red" ? site.owner : null,
    // PB-502: the generated board's known bits ride the site record (blue's capital 0x08 only, red's
    // 0x10 only, every neutral 0). view.mjs deliberately keeps `known` OFF the wire, so this is the
    // server's own mark and rooms.packMatch's `siteKnown` map is how a saved room keeps it.
    ...(site.known === undefined ? {} : { known: site.known }),
    // A dock or a well carries the country or region the asset list named, so ownership
    // seeds from the board rather than from a guess.
    ...(site.country_id === undefined ? {} : { country_id: site.country_id }),
    // PB-320: a dock's port, so its owner can follow the city it serves.
    ...(site.port === undefined ? {} : { port: site.port }),
    ...(site.region === undefined ? {} : { region: site.region }),
  }));
  // The era's own seats, read from the file rows joined to those sites (T-013b).
  //
  // PB-502: the concealed era has no file rows, so eraSeats would hand back the archive's fixed pair
  // (Washington/Moscow at 79,44 / 183,25) - two cells the generated board does not own. Its seats ARE
  // the generator's two capitals (054c:16900-16923 -> 0b46), and the capital set is those two rows.
  const seats = generated && generated.capitals.length
    ? seatsFromGenerated(generated)
    : eraSeats(year, opening);
  // The capital set is the win condition (B-3b). For the generated era it is the generator's own two
  // rows, `source: "generated"`, so economy.seedOwners' rolled-era re-draw does not run over them.
  const openingCapitalSet = generated && generated.capitals.length
    ? {
      era: year,
      source: "generated",
      list: generated.capitals.map((capital) => ({
        siteId: Number(capital.siteId),
        name: String(capital.name || ""),
        x: Number(capital.x),
        y: Number(capital.y),
        owner: capital.owner,
        drawnBy: capital.drawnBy,
      })),
      missing: [],
    }
    : capitalSetFor(year, opening, seed);
  // T-032 Part B: the opponent level the lobby seated. Stored on the match so the bot's two
  // levers survive a reload; a match opened without one reads the lobby default in bot.mjs.
  const level = Number(options && options.opponentLevel);
  // PB-625: stamp the cargo bit on every opening piece the layout puts on water, once, at the
  // placement - the original's 0x906 |= 4 branch runs in its unit-reset/placement routine. The
  // terrain is the match's own board: a generated era carries it in options.board, and every
  // shipped era is the bundled grid the server already paints from.
  const openingPiecesOnBoard = openingPieces(year, seats, options);
  const placementBoard = options && options.board && Array.isArray(options.board.cells)
    ? options.board
    : bundledBoard();
  for (const unit of openingPiecesOnBoard) {
    if (transportAtPlacement(unit.domain, unit.kind, unit.x, unit.y, placementBoard)) {
      unit.transport = true;
    }
  }
  return {
    era: year,
    round: 0,
    roundSeconds: roundSeconds(),
    clock: "held",
    ...(Number.isInteger(level) ? { opponentLevel: level } : {}),
    pieces: openingPiecesOnBoard,
    // The satellites that are already in orbit at round 0 (PM 8913 §2). Outside `pieces` on
    // purpose: they block no cell, take no fire and capture nothing (manual p.29 L924, L930).
    satellites: startSatellites(year),
    // The two seats are what the page labels and what the player is told to defend. They are not
    // the win condition any more: `capitalSet` is (B-3b), and it is the era's whole list. T-013b:
    // they are the era's own capitals (eraSeats), so a 1942 red seat is Berlin, never blue Moscow.
    capitals: {
      blue: { x: seats.blue.x, y: seats.blue.y },
      red: { x: seats.red.x, y: seats.red.y },
    },
    // The original's site array. `capitalSet` is the win condition (B-3b); `capitalSeed` is what a
    // rolled era drew it with, kept on the match so a reload re-rolls the same two capitals. PB-486:
    // it is the match's own seed now, always present, and every per-match stream reads it.
    capitalSet: openingCapitalSet,
    capitalSeed: seed,
    // PB-502: a generated board's geometry is the room's, not the era's. packMatch spreads every
    // non-site field, so this rides the saved row and rooms.unpackMatch rebuilds from it - the
    // era-static map (rooms.siteStatics) is the asset list and cannot describe 9999.
    ...(generated && generated.sites.length ? { world: opening } : {}),
    sides: {
      blue: sideState(year, side === "blue" ? opponentCash : null),
      red: sideState(year, side === "red" ? opponentCash : null),
    },
    // What the slot actually holds, so the report and the Economy dialog can say what was set.
    handicap: side === null || spinner === null || !Number.isFinite(spinner)
      ? null
      : { side, billions: spinner, unit: "billion" },
    sites: opening,
    // PB-562: world opinion OPENS with a value. The archive's loader zeroes 0x13e4 and then seeds
    // it from the site records before the first order (decompiled.c 13660-13734), so "no country
    // has an opinion before any strike" was the port's gap, not the rule. Countries that sum to 0
    // stay absent, so the ledger still distinguishes "never touched" from "moved".
    attitude: seedAttitude(opening, new Map(
      ((eraTable(year) && eraTable(year).sites) || [])
        .filter((row) => row && row.byte !== undefined)
        .map((row) => [String(row.id), row.byte]),
    )),
    foughtRound: -1,
    winner: null,
    over: false,
    // Round 0 of 1986 and 2023 is the cold war (p.31). 1918/1942 carry null here and open at war.
    peace: openingPeace(year),
  };
}

// What a seat may see. The view module narrows this; until then the opening position is
// symmetric and both sides travel in the room view.
export function piecesFor(match, side = null) {
  if (!match || !Array.isArray(match.pieces)) return [];
  const list = side ? match.pieces.filter((unit) => unit.side === side) : match.pieces;
  return list.map((unit) => ({ ...unit }));
}
