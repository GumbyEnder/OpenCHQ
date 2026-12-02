// Node test: PB-496 (PM 12284 item 1) - the starting fuel reserve is a PER-ERA row, not one number.
//
// The exe's setup writes 9999's starting hold at 10000 (FUN_23aa_0b46 @ 23aa:0b46, decompiled.c
// 17090), while the recovered 1986 row is 3000. The live 9999 leg ran dry at round 12 of a 93-step
// crossing on 600 In vs 854 Out, which is what a 3000 seed looks like; the same room on the exe's
// 10000 has more than three times the headroom.
//
// Arms (each fails with its own letter):
//   (a) the config row: fuel.reserve is still 3000 (the default every unnamed era reads) and
//       fuel.reserveByEra["9999"] is 10000 - read from the file AND through rules().
//   (b) the meter: a 9999 match opens with 10000 for BOTH seats (blue and red), from meterOf(),
//       the only creator of a seat's meter.
//   (c) the default row still rules: 1986, 1942 and 1918 each open at 3000 for both seats.
//   (d) the printed readout agrees with the meter: metersFor() reports the same reserve the meter
//       was seeded with, per era - so a fix in one reader cannot leave the page printing the other.
//
// The mutants that must red this file: reserveOf ignoring reserveByEra (a single global value),
// the 9999 config row left at 3000, and metersFor reading spec.reserve directly.
// Battery: web/test/mutants/pb496_reserve_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { meterOf, metersFor, reserveOf, resourceSpec } from "../../server/resources.mjs";
import { openMatch } from "../../server/match.mjs";

export const name = "pb496_reserve_by_era";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (actual !== expected) fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

function seatsOf(year) {
  const match = openMatch(year);
  const blue = meterOf(match, "blue", "fuel");
  const red = meterOf(match, "red", "fuel");
  return { match, blue, red };
}

export async function run() {
  // (a) the config row, twice: the file as shipped, and the loaded tunables the server reads.
  const file = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const fileFuel = file.resources.fuel;
  eq(fileFuel.reserve, 3000, "(a) the default reserve row moved off the recovered 3000");
  eq(fileFuel.reserveByEra && fileFuel.reserveByEra["9999"], 10000, "(a) config fuel.reserveByEra['9999']");
  const spec = resourceSpec("fuel");
  eq(spec.reserve, 3000, "(a) rules() carries the default reserve");
  eq(spec.reserveByEra && spec.reserveByEra["9999"], 10000, "(a) rules() carries the 9999 row");
  eq(reserveOf("fuel", "9999"), 10000, "(a) reserveOf reads the 9999 row");
  eq(reserveOf("fuel", "1986"), 3000, "(a) reserveOf falls back to the default row");

  // (b) 9999 opens at the exe's 10000, both seats, from the only meter creator.
  const at9999 = seatsOf("9999");
  eq(at9999.blue && at9999.blue.held, 10000, "(b) 9999 Blue's starting fuel");
  eq(at9999.red && at9999.red.held, 10000, "(b) 9999 Red's starting fuel");
  eq(at9999.blue && at9999.blue.dry, false, "(b) 9999 Blue opens dry by accident");

  // (c) every era the table does not name keeps the recovered 3000.
  for (const year of ["1986", "1942", "1918"]) {
    const { blue, red } = seatsOf(year);
    eq(blue && blue.held, 3000, "(c) " + year + " Blue's starting fuel");
    eq(red && red.held, 3000, "(c) " + year + " Red's starting fuel");
  }

  // (d) the readout the page prints is the same number the side spends from.
  for (const year of ["9999", "1986"]) {
    const { match, blue } = seatsOf(year);
    const row = metersFor(match, "blue").find((m) => m.kind === "fuel");
    if (!row) fail("(d) " + year + ": metersFor reported no fuel row");
    eq(row.held, blue.held, "(d) " + year + ": the readout's held disagrees with the meter");
    eq(row.reserve, blue.held, "(d) " + year + ": the readout's reserve disagrees with the meter's seed");
  }
}
