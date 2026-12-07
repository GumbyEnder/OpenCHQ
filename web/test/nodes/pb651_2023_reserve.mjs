// Node test: PB-651 (PM 14191 item 1) - a 2023 room opens on the original's 10000 reserve.
//
// The exe's setup seeds the oil reserve per scenario: FUN_20b1_01b6 writes 3000, and
// FUN_23aa_0b46 @ 23aa:0b46 (decompiled.c 17090) writes 10000 for the scenarios it is called for -
// 9999 (PB-496) and 2023 (called at :17346). The DOSBox leg /mnt/nas/host-ops/openchq/re-2023-economy
// (tag re2023-econA) read 0x1446 = 10000 on both seats at round 0 of a 2023 room, beside In 1200 and
// Out 450; two 2026-12-02 2023 war rooms read the same eight bytes. The port opened 2023 on the 3000
// default row instead, so the live legs printed In 600-800 against a fixed 800 - a negative surplus
// the original does not have (PM ruling 14191: divergence, not faithful).
//
// Arms (each fails with its own letter):
//   (a) the config row: fuel.reserve is still the 3000 default, fuel.reserveByEra["2023"] is 10000 -
//       read from the file AND through rules(), and reserveOf() answers the row rather than the default.
//   (b) the room: a 2023 match opens with 10000 for BOTH seats at round 0, through meterOf(), the only
//       creator of a seat's meter. Pinned on two seeds, because the capital draw must not move it.
//   (c) the default row still rules elsewhere: 1986, 1942 and 1918 open on 3000, 9999 keeps its own
//       10000 - a 2023 row must not become "everything is 10000".
//   (d) the printed readout agrees with the meter: metersFor() and oilReadout() report the same reserve
//       the side spends from, so a fix in one reader cannot leave the page printing the other.
//
// The mutant that must red this file: the 2023 key dropped from reserveByEra (arm a). Two more are
// declared in the battery: the meter ignoring the era row (arm b) and the readout ignoring it (arm d).
// Battery: web/test/mutants/pb651_2023_reserve_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { meterOf, metersFor, oilReadout, reserveOf, resourceSpec } from "../../server/resources.mjs";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb651_2023_reserve";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (actual !== expected) fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

// A real 2023 room: the era's live board, its country owners, and the rolled capitals - the same
// sequence the lobby runs in opened(). The seed is the only free variable.
function room2023(seed) {
  const match = openMatch("2023", matchSites("2023"), { seed });
  seedOwners(match);
  return match;
}

function seatsOf(match) {
  return { blue: meterOf(match, "blue", "fuel"), red: meterOf(match, "red", "fuel") };
}

export async function run() {
  // (a) the config row, twice: the file as shipped, and the loaded tunables the server reads.
  const file = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const fileFuel = file.resources.fuel;
  eq(fileFuel.reserve, 3000, "(a) the default reserve row moved off the recovered 3000");
  eq(fileFuel.reserveByEra && fileFuel.reserveByEra["2023"], 10000, "(a) config fuel.reserveByEra['2023']");
  const spec = resourceSpec("fuel");
  eq(spec.reserve, 3000, "(a) rules() carries the default reserve");
  eq(spec.reserveByEra && spec.reserveByEra["2023"], 10000, "(a) rules() carries the 2023 row");
  eq(reserveOf("fuel", "2023"), 10000, "(a) reserveOf reads the 2023 row");
  eq(reserveOf("fuel", "1986"), 3000, "(a) reserveOf still falls back to the default row");

  // (b) a 2023 room opens at the exe's 10000, both seats, round 0. Two seeds: the capital draw must
  // not be able to move the opening hold.
  for (const seed of [1, 52663281]) {
    const match = room2023(seed);
    eq(match.round, 0, "(b) the 2023 fixture is not at round 0");
    const { blue, red } = seatsOf(match);
    eq(blue && blue.held, 10000, "(b) 2023 Blue's starting reserve, seed " + seed);
    eq(red && red.held, 10000, "(b) 2023 Red's starting reserve, seed " + seed);
    eq(blue && blue.dry, false, "(b) 2023 Blue opens dry by accident");
    eq(match.sites.length > 84, true, "(b) the 2023 fixture did not play on the era's own board");
  }

  // (c) every era the table does not name keeps the recovered 3000; 9999 keeps its own row.
  for (const year of ["1986", "1942", "1918"]) {
    const match = openMatch(year, [], {});
    const { blue, red } = seatsOf(match);
    eq(blue && blue.held, 3000, "(c) " + year + " Blue's starting reserve");
    eq(red && red.held, 3000, "(c) " + year + " Red's starting reserve");
  }
  const concealed = openMatch("9999", [], {});
  eq(meterOf(concealed, "blue", "fuel").held, 10000, "(c) 9999 Blue's starting reserve");

  // (d) the readout the page prints is the same number the side spends from, on the real 2023 board.
  for (const seed of [1, 52663281]) {
    const match = room2023(seed);
    const { blue, red } = seatsOf(match);
    for (const side of ["blue", "red"]) {
      const row = metersFor(match, side).find((entry) => entry.kind === "fuel");
      if (!row) fail("(d) seed " + seed + " " + side + ": metersFor reported no fuel row");
      eq(row.held, side === "blue" ? blue.held : red.held, "(d) seed " + seed + " " + side + ": the readout's held disagrees with the meter");
      eq(row.reserve, 10000, "(d) seed " + seed + " " + side + ": the readout's reserve is not the 2023 row");
      const oil = oilReadout(match, side);
      eq(oil && oil.held, 10000, "(d) seed " + seed + " " + side + ": the oil panel's held is not the 2023 row");
      eq(oil && oil.cap, 10000, "(d) seed " + seed + " " + side + ": the 2023 hold is above the recovered cap");
    }
  }
}
