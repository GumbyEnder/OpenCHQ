// PB-619: the port's capital set is the exe's predicate on every shipped era.
//
// The exe (docs/re/PB619_CAPITAL_TIMER.md (a)): FUN_1c0d_000c @ 1c0d:000c, decompiled.c
// 8980-8999 -
//
//   bVar1 = *(byte *)(local_6 + 0x1102);
//   if (((bVar1 != 0) && ((bVar1 & 7) < 3)) && ((bVar1 & 0xc0) != param_1)) break;
//
// so a capital is a site with byte != 0 and subtype < 3. The port (web/server/capitals.mjs) uses
// `type === 1 || type === 2`. The two rules can differ only on a site whose byte is nonzero and
// whose subtype nibble is 0 (owner bits set): the exe would count it, the port would not. There
// is no such byte in any baked era table, which is why the two name the same sites.
//
// Arm a grades, per era: the raw-byte predicate against the literal set, capitalRows against the
// same set, and the set capitalSetFor() hands the win check (for the years the file names its
// capitals). 2023's file set is empty by the same predicate; its runtime draw is PB-618's arm.
//
// Product bytes: none.

import { matchSites } from "../../server/board.mjs";
import { eraTable } from "../../server/era.mjs";
import { capitalRows } from "../../server/capitals.mjs";
import { capitalSetFor } from "../../server/match.mjs";

export const name = "pb619_capital_predicate";

const ERAS = ["1918", "1942", "1986", "2023"];
const EXE_CAPITALS = {
  1918: [10, 11, 17],
  1942: [10, 11, 17, 35, 62, 63],
  1986: [10, 35, 62, 63],
  2023: [],
};
// The years whose file names the capitals; 2023 and 9999 roll theirs at launch.
const FILE_YEARS = new Set(["1918", "1942", "1986"]);

function fail(message) {
  throw new Error("a: " + message);
}
function must(cond, message) {
  if (!cond) fail(message);
}
function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}
function ids(rows) {
  return (rows || []).map((row) => Number(row.id)).sort((a, b) => a - b);
}

export async function run() {
  try {
    check();
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    // A throw from the product (e.g. capitalRows refusing a rolled year with file rows) is the
    // same arm red, so it gets the same letter the battery grades.
    throw new Error(message.startsWith("a: ") ? message : "a: " + message);
  }
}

function check() {
  for (const era of ERAS) {
    const table = eraTable(era);
    must(Boolean(table), era + ": no baked era table");

    // The exe predicate over the raw bytes.
    const exe = (table.sites || [])
      .filter((row) => Number(row.byte) !== 0 && (Number(row.byte) & 7) < 3)
      .map((row) => Number(row.id))
      .sort((a, b) => a - b);
    eq(exe, EXE_CAPITALS[era], era + ": the baked bytes no longer match the exe predicate's set");

    // The port's file predicate.
    eq(ids(capitalRows(era).rows), exe, era + ": capitalRows is not the exe predicate");

    // The only class where `(byte&7) < 3` and `type 1/2` could disagree.
    const sub0 = (table.sites || [])
      .filter((row) => Number(row.byte) !== 0 && (Number(row.byte) & 7) === 0)
      .map((row) => Number(row.id));
    eq(sub0, [], era + ": a nonzero subtype-0 byte exists, so the exe predicate and type 1/2 differ");

    // The set the win check reads. The file years carry the file's list; 2023 opens with none and
    // rolls its two capitals at launch (PB-618 arm b pins that draw), so its *file* set here is [].
    const set = capitalSetFor(era, matchSites(era), 7702);
    eq(set.source, FILE_YEARS.has(era) ? "file" : "rolled", era + ": capitalSetFor source");
    if (FILE_YEARS.has(era)) {
      const carried = (set.list || []).map((row) => Number(row.siteId)).sort((a, b) => a - b);
      eq(carried, exe, era + ": the match's capital set is not the exe predicate");
      eq(set.missing, [], era + ": the file set has a capital with no live site");
    } else {
      eq(capitalRows(era).rows.length, 0, era + ": a rolled year must open with no file capital");
    }

    // No site the exe rejects is in the set.
    const rejected = (table.sites || [])
      .filter((row) => Number(row.byte) === 0 || (Number(row.byte) & 7) >= 3)
      .map((row) => Number(row.id));
    for (const id of ids(capitalRows(era).rows)) {
      must(!rejected.includes(id), era + ": the port counts site " + id + " a capital and the exe does not");
    }
  }
}
