// Node test: PB-499 (PM 12284 item 4) - the exe's three unit tables, counted over BOTH seats.
//
// The buy confirm FUN_2dfc_0a16 @ 2dfc:0a16 (decompiled.c 25069-25117) tests money first (:25079)
// and then the free-slot finder FUN_1ac5_0008(type) (:25084-25088); a full table returns 0xff and
// the confirm posts catalogue 0x005 "Too many units" (:25086, DS:0x410C, no full stop). The finder
// scans 100 records for type < 5 (land and sea) at 0x906 (:8113), 30 for type 5 (air) at 0x1364
// (:8120), and 10 for types 6/7 (satellites) at 0xf54 (:8127). The records carry only owner bits,
// so both seats share each table.
//
// Arms (each fails with its own letter):
//   (a) the config rows and the reader agree on 100 / 30 / 10.
//   (b) land+sea: 99 records accept a purchase, the 100th is refused with the exe's exact sentence,
//       and the refusal charges nothing and adds no record.
//   (c) side-blind: 100 records owned by RED refuse BLUE's purchase - a per-seat count would let it
//       through.
//   (d) air is its own table: 29 aircraft accept the 30th, a 30-aircraft board refuses the next,
//       and 30 aircraft do not consume a land+sea slot.
//   (e) the class-6/7 table: 9 satellites accept the 10th, a full table refuses BOTH satellite
//       kinds, and the refusal charges nothing.
//   (f) money before the table: a broke seat with a FULL table hears the pool sentence at all
//       three doors (economy.buy, buySatellite, buyKiller), not "Too many units".
//
// Mutants that must red this file: the count scoped to one seat (c), one cap for every class
// (d)+(e), and the cap asked before the pool (f). Battery: web/test/mutants/pb499_unit_cap_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { warMatch } from "../wartime.mjs";
import { buy } from "../../server/economy.mjs";
import { buyKiller, buySatellite } from "../../server/satellite.mjs";
import { capClassOf, TOO_MANY_UNITS, unitCapRefusal, unitCaps, unitsInClass } from "../../server/unitcap.mjs";

export const name = "pb499_unit_cap";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error("pb499: " + message);
}

function eq(actual, expected, label) {
  if (actual !== expected) fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

// The economy fixture's board and sites: Washington and Moscow are capitals, the blue cities are
// friendly ground a land unit may stand on, and the blue dock berths a hull. Only the cells the
// test buys into matter.
const SITES = [
  { id: 0, name: "Washington", x: 79, y: 44, kind: "capital", country_id: 0 },
  { id: 1, name: "Moscow", x: 183, y: 25, kind: "capital", country_id: 1 },
  { id: 10, name: "New York", x: 80, y: 40, kind: "city", country_id: 0 },
  { id: 11, name: "Chicago", x: 75, y: 42, kind: "city", country_id: 0 },
  { id: 12, name: "Kiev", x: 180, y: 22, kind: "city", country_id: 1 },
  { id: 20, name: "Norfolk", x: 2, y: 16, kind: "dock", country_id: 0 },
];

function boardFixture() {
  const width = 320;
  const height = 136;
  const terrain = ["ocean", "docks", "shallows", "lake", "capital", "base", "city", "oilfield",
    "plain", "forest", "mountain", "desert", "jungle", "polar", "wasteland", "facility"];
  const cells = new Array(width * height).fill(0); // ocean
  for (let y = 32; y <= 52; y++) {
    for (let x = 58; x <= 92; x++) cells[y * width + x] = 8; // plain around the blue cities
  }
  for (let y = 12; y <= 20; y++) {
    for (let x = 0; x <= 8; x++) cells[y * width + x] = 8; // plain around the blue dock
  }
  return { width, height, cells, terrain };
}

const BOARD = boardFixture();

function freshMatch() {
  const match = warMatch("1986", []);
  match.sites = SITES.map((site) => ({ ...site, owner: null }));
  // The fixture owns every record it counts: the archive's 1986 opening is not part of a cap arm.
  match.pieces = [];
  match.satellites = [];
  match.sides.blue.cash = 1000000000;
  match.sides.red.cash = 1000000000;
  return match;
}

function fillUnits(match, kind, count, side = "blue") {
  for (let i = 0; i < count; i++) {
    match.pieces.push({
      id: `${side}:${kind}:fill${i}`,
      side,
      kind,
      domain: "land",
      x: -1 - i,
      y: -1,
      strength: 100,
      maxStrength: 100,
    });
  }
}

function fillSatellites(match, kind, count, side) {
  for (let i = 0; i < count; i++) {
    match.satellites.push({ id: `${side}:${kind}:fill${i}`, side, kind, x: 116, y: 38, radius: 6, fuel: 3 });
  }
}

export async function run() {
  // (a) the exe's three literals, from the shipped file and through the reader.
  const file = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const rows = file.unitCaps || {};
  eq(rows.landSea, 100, "(a) config unitCaps.landSea");
  eq(rows.air, 30, "(a) config unitCaps.air");
  eq(rows.special, 10, "(a) config unitCaps.special");
  const watched = unitCaps();
  eq(watched.landSea, 100, "(a) unitCaps() landSea");
  eq(watched.air, 30, "(a) unitCaps() air");
  eq(watched.special, 10, "(a) unitCaps() special");
  eq(TOO_MANY_UNITS, "Too many units", "(a) the exe's sentence, with no full stop");

  // (b) land+sea: 99 accept, 100 refuses, and the refusal is free.
  const roomy = freshMatch();
  fillUnits(roomy, "infantry", 60);
  fillUnits(roomy, "tank", 39);
  eq(unitsInClass(roomy, "landSea"), 99, "(b) the fixture's land+sea count");
  const lastSlot = buy(roomy, "blue", "infantry", 80, 40, BOARD);
  if (!lastSlot || lastSlot.ok !== true) fail("(b) 99 land+sea records refused a purchase: " + JSON.stringify(lastSlot));
  eq(unitsInClass(roomy, "landSea"), 100, "(b) the accepted purchase fills the table");

  const full = freshMatch();
  fillUnits(full, "infantry", 100);
  const cashBefore = full.sides.blue.cash;
  const piecesBefore = full.pieces.length;
  const refused = buy(full, "blue", "infantry", 80, 40, BOARD);
  eq(refused && refused.error, TOO_MANY_UNITS, "(b) the 100-record table's refusal sentence");
  eq(full.sides.blue.cash, cashBefore, "(b) a cap refusal must charge nothing");
  eq(full.pieces.length, piecesBefore, "(b) a cap refusal must add no record");

  // (c) the table is shared: RED's 100 records refuse BLUE's purchase.
  const shared = freshMatch();
  fillUnits(shared, "infantry", 100, "red");
  const sharedRefusal = buy(shared, "blue", "infantry", 80, 40, BOARD);
  eq(sharedRefusal && sharedRefusal.error, TOO_MANY_UNITS, "(c) red's records must fill the shared table");

  // (d) air has its own 30, and aircraft do not spend a land+sea slot.
  const airy = freshMatch();
  eq(capClassOf("aircraft"), "air", "(d) aircraft is the type-5 record");
  fillUnits(airy, "aircraft", 29);
  eq(unitsInClass(airy, "air"), 29, "(d) the fixture's air count");
  eq(unitsInClass(airy, "landSea"), 0, "(d) aircraft must not count as land+sea");
  const airSlot = buy(airy, "blue", "aircraft", 80, 40, BOARD);
  if (!airSlot || airSlot.ok !== true) fail("(d) 29 aircraft refused the 30th: " + JSON.stringify(airSlot));
  eq(unitsInClass(airy, "air"), 30, "(d) the accepted aircraft fills the air table");

  const airFull = freshMatch();
  fillUnits(airFull, "aircraft", 30);
  const airCash = airFull.sides.blue.cash;
  const airRefusal = buy(airFull, "blue", "aircraft", 80, 40, BOARD);
  eq(airRefusal && airRefusal.error, TOO_MANY_UNITS, "(d) the 30-aircraft table's refusal");
  eq(airFull.sides.blue.cash, airCash, "(d) an air cap refusal must charge nothing");

  const airOnly = freshMatch();
  fillUnits(airOnly, "aircraft", 30);
  const landNext = buy(airOnly, "blue", "infantry", 80, 40, BOARD);
  if (!landNext || landNext.ok !== true) fail("(d) 30 aircraft must not refuse a land purchase: " + JSON.stringify(landNext));

  // (e) the class-6/7 table: 10 shared by both satellite kinds and both seats.
  const orbit = freshMatch();
  eq(capClassOf("reconSat"), "special", "(e) reconSat is a type-6/7 record");
  eq(capClassOf("killerSat"), "special", "(e) killerSat is the same table");
  fillSatellites(orbit, "reconSat", 5, "red");
  fillSatellites(orbit, "killerSat", 4, "blue");
  eq(unitsInClass(orbit, "special"), 9, "(e) the fixture's satellite count");
  const tenth = buySatellite(orbit, "blue", 116, 38);
  if (!tenth || tenth.ok !== true) fail("(e) 9 satellites refused the 10th: " + JSON.stringify(tenth));
  eq(unitsInClass(orbit, "special"), 10, "(e) the accepted satellite fills the table");

  const orbitFull = freshMatch();
  fillSatellites(orbitFull, "reconSat", 6, "red");
  fillSatellites(orbitFull, "killerSat", 4, "blue");
  const satCash = orbitFull.sides.blue.cash;
  const satRefusal = buySatellite(orbitFull, "blue", 116, 38);
  eq(satRefusal && satRefusal.error, TOO_MANY_UNITS, "(e) a full class-6/7 table refuses a recon satellite");
  eq(orbitFull.sides.blue.cash, satCash, "(e) the satellite refusal must charge nothing");
  // The killer door runs after its own launch-cell test, so the fixture names a blue capital row;
  // the refusal this arm is about is the shared table, not the berth.
  orbitFull.capitalSet = { era: "1986", source: "fixture", list: [{ siteId: 0, owner: "blue" }], missing: [] };
  const killerRefusal = buyKiller(orbitFull, "blue", 120, 40);
  eq(killerRefusal && killerRefusal.error, TOO_MANY_UNITS, "(e) the same table refuses a satellite killer");
  eq(orbitFull.sides.blue.cash, satCash, "(e) the killer refusal must charge nothing");
  eq(unitCapRefusal(orbitFull, "nuke"), null, "(e) a kind outside the three tables is not capped here");

  // (f) money first, then the table: the exe's confirm posts catalogue 0x003 at :25079 BEFORE it
  // asks the finder for a free slot at :25084-:25088, so a broke seat looking at a full table
  // hears the pool sentence. Cap-first reads the same full table and says "Too many units", which
  // is the order flip this arm exists to catch. Each door that carries the pair is graded here:
  // a full table plus no cash must charge nothing and add no record either way.
  const brokeLand = freshMatch();
  fillUnits(brokeLand, "infantry", 100);
  brokeLand.sides.blue.cash = 0;
  const landBroke = buy(brokeLand, "blue", "infantry", 80, 40, BOARD);
  eq(landBroke && landBroke.error, "Not enough in blue's pool for a infantry.",
    "(f) a broke seat with a full land+sea table hears the pool sentence");
  eq(brokeLand.sides.blue.cash, 0, "(f) the pool refusal leaves the purse alone");
  eq(brokeLand.pieces.length, 100, "(f) the pool refusal adds no record");

  const brokeOrbit = freshMatch();
  fillSatellites(brokeOrbit, "reconSat", 6, "red");
  fillSatellites(brokeOrbit, "killerSat", 4, "blue");
  brokeOrbit.sides.blue.cash = 0;
  brokeOrbit.capitalSet = { era: "1986", source: "fixture", list: [{ siteId: 0, owner: "blue" }], missing: [] };
  const satBroke = buySatellite(brokeOrbit, "blue", 116, 38);
  eq(satBroke && satBroke.error, "Not enough in blue's pool for a recon satellite.",
    "(f) a broke seat with a full class-6/7 table hears the pool sentence at the recon door");
  eq(brokeOrbit.satellites.length, 10, "(f) the recon pool refusal adds no record");
  const killerBroke = buyKiller(brokeOrbit, "blue", 120, 40);
  eq(killerBroke && killerBroke.error, "Not enough in blue's pool for a satellite killer.",
    "(f) a broke seat with a full class-6/7 table hears the pool sentence at the killer door");
  eq(brokeOrbit.satellites.length, 10, "(f) the killer pool refusal adds no record");
  eq(brokeOrbit.sides.blue.cash, 0, "(f) neither satellite pool refusal charges");
}
