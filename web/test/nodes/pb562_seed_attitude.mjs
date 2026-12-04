// Node test for PB-562: the match OPENS with a seeded attitude table, the way the archive's loader
// builds it.
//
// What breaks if this node is removed: every country starts at 0 and "no country has an opinion
// before any strike" comes back as a rule; or the seed reads the masked subtype instead of the raw
// 0x1102 byte and loses the sign and magnitude; or the halving threshold is exercised only on a
// table nobody could ever have at a match's start.
//
// Ghidra: decompiled.c 13660-13734. The loader zeroes 0x13e4 per country (13672), then walks the
// 0x54 site records and, for each record whose byte has low nibble 4 and at least one of 0xc0 set,
// adds sign(0x40) * max((byte & 0x30) >> 4, 1) into that record's country (13706-13723). The byte
// written back to 0x1102 is masked 0xcf, so the magnitude is gone from the record after loading -
// which is why the raw byte rides the era table (tools/bake_eras.mjs) and not `type`.
//
// Witness: one 1986 DOSBox run. Its before-table's first eight countries are
// [13, -7, 2, 1, -1, -1, 1, 2]; the whole 38-byte row is recomputed here from the data files, not
// copied from the module under test.

import { matchSites } from "../../server/board.mjs";
import { eraTable } from "../../server/era.mjs";
import { openMatch } from "../../server/match.mjs";
import { attitudeContribution, seedAttitude, seedAttitudeReport } from "../../server/opinion.mjs";
import { attitudeOf, shiftAttitude, SWEEP_ROSTER } from "../../server/aftermath.mjs";

export const name = "pb562_seed_attitude";

const WITNESS_BEFORE_1986 = [13, -7, 2, 1, -1, -1, 1, 2];

function fail(message) {
  throw new Error(message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// The same read, written out of the DATA files rather than the module: site id -> country from
// matchSites, raw byte from the era table. If the module and this disagree, one of them moved.
function expectedLedger(era) {
  const table = eraTable(era);
  const bytes = new Map(((table && table.sites) || []).map((row) => [String(row.id), row.byte]));
  const out = {};
  for (const site of matchSites(era)) {
    const byte = bytes.get(String(site.id));
    if (!Number.isInteger(byte)) continue;
    if ((byte & 0x0f) !== 4 || (byte & 0xc0) === 0) continue;
    const sign = (byte & 0x40) !== 0 ? 1 : -1;
    const magnitude = (byte & 0x30) >> 4 || 1;
    const country = Number(site.country_id);
    if (!Number.isInteger(country) || country < 0) continue;
    out[String(country)] = (out[String(country)] || 0) + sign * magnitude;
  }
  return out;
}

export async function run(ctx) {
  // --- (a) the byte's own arithmetic ------------------------------------------------------------
  {
    eq("(a-byte) 0x44 is +1 (nibble 4, 0x40 set, magnitude 0 reads 1)", attitudeContribution(0x44), 1);
    eq("(a-byte) 0x54 is +1: bits 0x30 hold 0x10", attitudeContribution(0x54), 1);
    eq("(a-byte) 0x64 is +2: bits 0x30 hold 0x20", attitudeContribution(0x64), 2);
    eq("(a-byte) 0x84 is -1 (the 0x40 bit clear, 0x80 is the owner/side bit)", attitudeContribution(0x84), -1);
    eq("(a-byte) 0x74 is +3: bits 0x30 hold 0x30", attitudeContribution(0x74), 3);
    eq("(a-byte) 0x94 is -1", attitudeContribution(0x94), -1);
    eq("(a-byte) 0xa4 is -2", attitudeContribution(0xa4), -2);
    eq("(a-byte) 0xb4 is -3", attitudeContribution(0xb4), -3);
    eq("(a-byte) 0x43 does not speak: low nibble is not 4", attitudeContribution(0x43), null);
    eq("(a-byte) 0x04 does not speak: neither 0xc0 bit is set", attitudeContribution(0x04), null);
    eq("(a-byte) 0x80 does not speak: low nibble 0", attitudeContribution(0x80), null);
    eq("(a-byte) a non-byte is not a contribution", attitudeContribution("44"), null);
  }

  // --- (b) the 1986 witness before-table, from openMatch ----------------------------------------
  {
    const match = openMatch("1986", matchSites("1986"), { seed: 562 });
    const first = Array.from({ length: 8 }, (_, country) => attitudeOf(match, country));
    eq("(b-witness) the first eight countries are the DOSBox before-table", first, WITNESS_BEFORE_1986);
    const row = Array.from({ length: SWEEP_ROSTER }, (_, country) => attitudeOf(match, country));
    eq("(b-witness) the whole 38-byte opening is the data's own sum", row,
      Array.from({ length: SWEEP_ROSTER }, (_, country) => expectedLedger("1986")[String(country)] || 0));
    must(Object.keys(match.attitude).length > 8,
      "(b-witness) the opening table is not populated: " + JSON.stringify(match.attitude));
  }

  // --- (c) every classic era seeds from its own byte row ----------------------------------------
  {
    for (const era of ["1918", "1942", "1986"]) {
      const match = openMatch(era, matchSites(era), { seed: 562 });
      const row = Array.from({ length: SWEEP_ROSTER }, (_, country) => attitudeOf(match, country));
      eq("(c-era) " + era + " opens on the data's own sum", row,
        Array.from({ length: SWEEP_ROSTER }, (_, country) => expectedLedger(era)[String(country)] || 0));
    }
    // The concealed era is generated, not read from a file: it has no 0x54 byte row, so no seed.
    const gen = openMatch("9999", [], { seed: 562 });
    eq("(c-era) the generated era has no site bytes and opens at zero",
      JSON.stringify(gen.attitude || {}), "{}");
  }

  // --- (d) the seed is a pure read, and two matches do not share it -----------------------------
  {
    const sites = matchSites("1986");
    const a = seedAttitude(sites, new Map(
      eraTable("1986").sites.map((row) => [String(row.id), row.byte]),
    ));
    const again = seedAttitude(sites, new Map(
      eraTable("1986").sites.map((row) => [String(row.id), row.byte]),
    ));
    eq("(d-pure) seeding twice gives the same ledger", again, a);
    const first = openMatch("1986", sites, { seed: 562 });
    const second = openMatch("1986", sites, { seed: 562 });
    first.attitude["0"] = 99;
    eq("(d-pure) two matches do not share one ledger", second.attitude["0"], 13);
  }

  // --- (e) halving and headroom on the SEEDED table ---------------------------------------------
  {
    const match = openMatch("1986", matchSites("1986"), { seed: 562 });
    // Country 14 opens at +4 with weight 4: weight <= |bias| -> halve, so the strike moves -2, not
    // -4. This is the arithmetic the old zero-bias table could never show on a first strike.
    eq("(e-halving) country 14 opens at 4", attitudeOf(match, 14), 4);
    const halved = shiftAttitude(match, [14], { base: 4, bias: attitudeOf(match, 14) });
    eq("(e-halving) a weight equal to the seeded bias halves", halved[0].shift, -2);
    eq("(e-halving) ... and lands on 2", attitudeOf(match, 14), 2);
    // A weight above the bias does not halve.
    const whole = shiftAttitude(match, [12], { base: 3, bias: attitudeOf(match, 12) });
    eq("(e-halving) a weight above the seeded bias moves whole", whole[0].shift, -3);
    // +0x7f headroom and the -0x7f floor, on the same seeded object.
    match.attitude["20"] = 127;
    shiftAttitude(match, [20], { base: 4, bias: 0 });
    eq("(e-headroom) the top clamps at 0x7f", attitudeOf(match, 20), 123);
    match.attitude["21"] = -126;
    shiftAttitude(match, [21], { base: 4, bias: 0 });
    eq("(e-headroom) the bottom clamps at -0x7f", attitudeOf(match, 21), -127);
  }

  // --- (f) provenance: the sites that spoke and the ones that did not ---------------------------
  {
    const report = seedAttitudeReport(matchSites("1986"), new Map(
      eraTable("1986").sites.map((row) => [String(row.id), row.byte]),
    ));
    must(report.seeded.length > 0, "(f-provenance) no site spoke on the 1986 board");
    must(report.skipped.length > 0, "(f-provenance) no site was skipped on the 1986 board");
    must(report.seeded.every((row) => [1, 2, 3, -1, -2, -3].includes(row.delta)),
      "(f-provenance) a seeded contribution is outside the byte's range");
  }

  void ctx;
}
