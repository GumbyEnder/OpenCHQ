// Node test for PB-233 AC (a): a strike moves world opinion, and only where it landed.
//
// What breaks if this node is removed: a nuke leaves no diplomatic mark at all, or it moves every
// country on the board instead of the ones the blast covered, or the archive's halving / odd-nudge /
// clamp arithmetic silently becomes a flat subtraction.
//
// Ghidra: FUN_1eb5_0eae, decompiled.c 12133-12166 - a signed byte per nation at 0x13e4, moved by
// (0x13be[nation] & 0xf) * one global sign, HALVED when the magnitude is no bigger than the
// referenced attitude, nudged by one when the halved value is 0 and the gate byte is odd, clamped
// +-0x7f. The magnitude's per-nation nibble table does not exist in this build, so
// `nukes.attitudeShift` is a STAND-IN from the archive's 1..15 range.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { useTool } from "../../server/late.mjs";
import { attitudeOf, attitudeShift, attitudeWeights, shiftAttitude } from "../../server/aftermath.mjs";
import { blastCountries, blastDist2, cellCountry, homeCountriesOf, resolvedCapitals } from "../../server/nukestrike.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb233_attitude";

const WATER = new Set(["ocean", "docks", "shallows"]);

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

function withNukes(on, patch = {}) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: on };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete custom.nukes[key];
    else custom.nukes[key] = value;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "pb233a-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(custom, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  return () => {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
    rmSync(dir, { recursive: true, force: true });
  };
}

function terrainAt(grid, x, y) {
  const id = grid[Number(y) * 320 + ((Number(x) % 320) + 320) % 320];
  return id === undefined || id === null ? null : TERRAIN[Number(id)] || null;
}

function fixture(era = "1986") {
  const payload = boardPayload();
  const match = openMatch(era, payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  return { match, payload };
}

// A land cell outside Blue's home country, far enough from every capital for a full blast - scanned
// from the board, so a board change moves the target with it (the pb230_nuke_strike shape).
function pickTarget(match, payload, { margin = 3 } = {}) {
  const home = homeCountriesOf(match, "blue") || new Set();
  const capitals = resolvedCapitals(match).list;
  for (let y = margin; y < 136 - margin; y += 1) {
    for (let x = margin; x < 320 - margin; x += 1) {
      const t = terrainAt(payload.cells, x, y);
      if (!t || WATER.has(t)) continue;
      let near = false;
      for (const cap of capitals) {
        if (Math.abs(cap.x - x) <= margin && Math.abs(cap.y - y) <= margin) near = true;
      }
      if (near) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null) continue;
      if (home.has(here.country)) continue;
      return { x, y, country: here.country };
    }
  }
  return null;
}

export async function run(ctx) {
  // PB-233 (f): the shipped default is ARMED; a forced-off config still refuses at nukeStatus.
  assertShippedNukesArmed();
  must(/decompiled\.c 12133/.test(String(rules().nukes.attitudeShiftSource)),
    "config nukes.attitudeShiftSource must name the routine and the line range it ports");
  must(new RegExp("STAND-IN").test(String(rules().nukes.attitudeShiftSource)),
    "the magnitude is a stand-in and its source must say so");

  const restore = withNukes(true);
  try {
    let payload;
    try {
      payload = boardPayload();
      must(Boolean(payload && payload.cells), "the board has no terrain grid");
    } catch {
      ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
    }

    // --- a(i). one strike: the roster sweep, the measured weights, the belligerent skip ---------
    // PB-555 s2 supersedes the pre-s2 expectation here ("the blast's countries, by one config
    // magnitude"): the archive's pass is `for (i = 0; i < 0x26; i++)` with the belligerents skipped
    // (decompiled.c 12126-12128) and the magnitude is the measured per-country nibble 0x13be[i] & 0xf.
    // The file, not the old numbers, is what these rows are written from.
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      must(Boolean(target), "no land cell outside Blue's home country could be found");
      const at = { x: target.x, y: target.y };
      // PB-562 RETIRES the old "no country has an opinion before any strike": the archive's loader
      // zeroes 0x13e4 and then SEEDS it from the site records (decompiled.c 13660-13734), so the
      // 1986 opening is the DOSBox witness's before-table, not {}. Countries 0..7 below are that
      // witness's first row, reproduced from the era table's raw bytes (web/server/opinion.mjs).
      eq("PB-562: the opening table is seeded, not empty", attitudeOf(match, 0), 13);
      eq("PB-562: ... and the sign is per country", attitudeOf(match, 1), -7);
      eq("PB-562: ... the first eight countries of the witness before-table",
        [0, 1, 2, 3, 4, 5, 6, 7].map((country) => attitudeOf(match, country)),
        [13, -7, 2, 1, -1, -1, 1, 2]);
      const opening = { ...match.attitude };

      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("a legal launch was refused: " + result.error);
      const event = (result.events || []).find((entry) => entry.type === "nuke_attitude");
      must(Boolean(event), "the launch emitted no nuke_attitude event");
      const weights = attitudeWeights("1986");
      must(Array.isArray(weights) && weights.length === 38, "the 1986 weight table is not published");
      eq("the event says the pass is the whole roster", event.scope, "roster");
      eq("the event says the weights are measured", event.weights, "measured");
      eq("the two belligerents are skipped", event.skipped, [0, 1]);
      must(event.bias && Number.isInteger(event.bias.index), "the event carries no bias read");
      for (const row of event.moved) {
        eq("country " + row.country + " moved by its MEASURED weight", row.weight, weights[row.country]);
      }
      must(new Set(event.moved.map((row) => row.weight)).size > 1,
        "every country moved by one magnitude: the measured table did not reach the sweep");
      // The pass is world-wide: a country the blast never touched still moves.
      const blast = new Set(blastCountries(match, at, blastDist2(), []));
      must(event.moved.some((row) => !blast.has(row.country)),
        "the sweep moved only the blast's countries; the archive's pass is the roster");
      // ... except a country whose nibble is 0, and the two belligerents.
      // Rider 3 wording: with NO draw the pass never selects a weight-0 country, so it stays out.
      // That is the fallback's silence, not a rule - the archive's gate is d7e[i] & 1 and a supplied
      // draw moves such a country -1 (pb555_loyalty_sweep's (k-nudge) arm).
      eq("with no draw a weight-0 country is not selected", Object.prototype.hasOwnProperty.call(match.attitude, "15"), false);
      // PB-562: the belligerents OPEN with a seeded opinion (13 and -7), and the strike must leave
      // it exactly where the seed put it - the archive skips them (1eb5:126f), it does not zero them.
      eq("the two belligerents keep their OPENING opinion",
        [attitudeOf(match, 0), attitudeOf(match, 1)], [opening[0], opening[1]]);
      eq("the seed really is nonzero, so the row above is not {0,0} by accident",
        [opening[0], opening[1]], [13, -7]);
      const movedCountries = event.moved.map((row) => row.country);
      for (const country of movedCountries) {
        must(Object.prototype.hasOwnProperty.call(match.attitude, String(country)),
          "a moved country has no ledger row: " + country);
      }
      for (const [country, value] of Object.entries(opening)) {
        if (movedCountries.includes(Number(country))) continue;
        eq("an unmoved seeded country keeps its opening value: " + country, match.attitude[country], value);
      }

      // A second strike walks the same roster at the same measured weights. What it does NOT pin is
      // the SET SIZE: PB-562 opens the table seeded and s2b's rider 1 re-reads the slot bias inside
      // the loop, so a country whose weight the seeded attitude halves to nothing drops out of the
      // moved list on the next strike. The weight table, not the count, is the invariant here.
      const again = useTool(match, "blue", "nuke", at);
      if (again.error) fail("the second legal launch was refused: " + again.error);
      const second = (again.events || []).find((entry) => entry.type === "nuke_attitude");
      must(Boolean(second), "the second launch emitted no nuke_attitude event");
      must(second.moved.length > 0, "the second strike moved nothing at all");
      const entering = weights
        .map((weight, country) => (weight > 0 && country !== 0 && country !== 1 ? country : -1))
        .filter((country) => country >= 0);
      for (const row of second.moved) {
        eq("the second strike's row " + row.country + " carries its measured weight",
          row.weight, weights[row.country]);
        must(entering.includes(row.country),
          "the second strike moved a country outside the measured entering set: " + row.country);
        must(row.shift === -row.weight || row.shift === -Math.trunc(row.weight / 2),
          "the second strike's shift is neither the weight nor its half: "
          + row.country + " " + row.shift);
      }
    }

    // --- a(ii). the archive's arithmetic: halving against the SLOT's attitude, the odd nudge,
    // the clamp -------------------------------------------------------------------------------
    {
      const { match } = fixture();
      match.attitude = { "0": 16, "1": 1, "2": 2, "3": -126 };
      // The halved-to-zero NUDGE lives in pb555_loyalty_sweep's (k-nudge) arm: since s2b rider 3 its
      // gate is `d7e[i] & 1` and the retired rule was the country's own attitude parity. What stays
      // here is the halving threshold and the clamp.
      shiftAttitude(match, [0], { base: 4, bias: 16 });
      eq("a weight the slot's attitude matches takes HALF the hit", attitudeOf(match, 0), 14);
      shiftAttitude(match, [1], { base: 1, bias: 1 });
      eq("with no draw a halved-to-zero hit moves nothing", attitudeOf(match, 1), 1);
      shiftAttitude(match, [2], { base: 1, bias: 3 });
      eq("the same halved-to-zero hit above the bias moves nothing", attitudeOf(match, 2), 2);
      shiftAttitude(match, [3], { base: 4, bias: 0 });
      eq("the ledger clamps at -0x7f", attitudeOf(match, 3), -127);
      eq("every move is against the firer", shiftAttitude(match, [0], { base: 4, bias: 0 })[0].shift < 0, true);
      // The pre-s2 reading compared the magnitude against the COUNTRY'S OWN attitude; the archive
      // compares it against the slot's (1eb5:11cf-11d5). A country at 16 with a 0 bias keeps its
      // full weight, which the own-attitude rule would have halved.
      const own = fixture().match;
      own.attitude = { "9": 16 };
      eq("the halving reference is not the country's own attitude",
        shiftAttitude(own, [9], { base: 4, bias: 0 })[0].shift, -4);
    }

    // --- a(iii). the magnitude follows config where no table is measured ----------------------
    {
      const restoreOverlay = withNukes(true, { attitudeShift: 6 });
      try {
        eq("attitudeShift reads config", attitudeShift(), 6);
        eq("1942 has no measured nibble row", attitudeWeights("1942"), null);
        const { match } = fixture("1942");
        // PB-562: the table opens seeded in every era whose site records speak, so the arm is
        // opening - magnitude, not 0 - magnitude (1942's country 9 opens at -1 from its records).
        const opening = attitudeOf(match, 9);
        shiftAttitude(match, [9]);
        eq("the ledger moves by the CONFIG magnitude, not the shipped 4", attitudeOf(match, 9), opening - 6);
      } finally {
        restoreOverlay();
      }
    }
  } finally {
    restore();
  }
}
