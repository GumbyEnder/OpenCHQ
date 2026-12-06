// pb617_kind6_label — the measured 36-point row is kind 6 (tank in a transport), not a carrier.
//
// What fails if this is removed:
//   - the config row measured at unit 35 drifts back to "carrier", which is kind 9 and a
//     40-point budget, so a reader takes 1.64-1.81 cells/pass as the carrier's rate;
//   - the PB-609 nibble map and the movement labels stop agreeing, and a later card has to
//     re-derive which unit the water run actually drove;
//   - "carrier" loses its only pinned statement (kind 9, 40 points, PREDICTED, no run).
//
// Record: docs/re/MOVEMENT.md:454 and notes/t008/s2_unit35_k6_s*.txt. The harness drove idx 35
// and printed "kind 6 idx 35" at every speed; the same idx read 2 after the rounds (Q35). So the
// label follows the nibble observed during the run, and PB-609 fixes nibble 6 as tank in a
// transport. The carrier row (kind 9) has no run.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb617_kind6_label";

const here = path.dirname(fileURLToPath(import.meta.url));
const configFile = path.resolve(here, "..", "..", "..", "config", "game.json");

// PB-609 s2: the 0x906 nibble -> unit map. Fixed here as the one label set the table may use.
const KIND_NAME = [
  "empty slot",
  "infantry",
  "tank",
  "entrenched infantry",
  "no unit",
  "infantry in a transport",
  "tank in a transport",
  "submarine",
  "cruiser",
  "carrier"
];

export async function run(ctx) {
  const { fail } = ctx;
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  const byKind = config.measured && config.measured.cellsPerRoundByKind;
  if (!byKind) fail("config.measured.cellsPerRoundByKind is missing");

  for (let kind = 0; kind <= 9; kind += 1) {
    const row = byKind[String(kind)];
    if (!row) fail("no cellsPerRoundByKind row for kind " + kind);
    if (row.kindName !== KIND_NAME[kind]) {
      fail("kind " + kind + " kindName is " + JSON.stringify(row.kindName) +
        ", PB-609 says " + JSON.stringify(KIND_NAME[kind]));
    }
  }

  // The measured water row: unit 35 read 6, the 36-point budget. Its evidence name must say
  // kind 6 and must not call it a carrier.
  const six = byKind["6"];
  if (six.status !== "MEASURED") fail("kind 6 must stay MEASURED, not " + six.status);
  if (six.allowance !== 36) fail("kind 6 allowance is " + six.allowance + ", not 36");
  if (!/kind 6/.test(six.evidenceRef || "")) fail("kind 6 evidenceRef does not name kind 6: " + six.evidenceRef);
  if (/carrier/i.test(six.evidenceRef || "")) fail("kind 6 evidenceRef still calls it a carrier: " + six.evidenceRef);
  for (const speed of ["1", "3", "6"]) {
    const band = six.cellsPerPass[speed];
    if (!Array.isArray(band) || band[0] < 1.64 || band[1] > 1.81) {
      fail("kind 6 speed " + speed + " band left the measured 1.64-1.81 cells/pass: " + JSON.stringify(band));
    }
  }

  // The carrier is kind 9, 40 points, and still PREDICTED: no run exists for it.
  const nine = byKind["9"];
  if (nine.kindName !== "carrier") fail("kind 9 kindName is " + nine.kindName + ", not carrier");
  if (nine.allowance !== 40) fail("kind 9 allowance is " + nine.allowance + ", not 40");
  if (nine.status !== "PREDICTED") fail("kind 9 is " + nine.status + "; no run measured a carrier");
  if (nine.evidenceRef) fail("kind 9 is PREDICTED but carries an evidenceRef: " + nine.evidenceRef);

  // The same nibble map in the combat config, so one label cannot drift alone.
  const damageKind = config.combat.measured.value.damageMatrix.kinds;
  if (damageKind["6"]) fail("damageMatrix.kinds must not name a kind 6 unit: " + damageKind["6"]);
  if (damageKind["9"] !== "carrier") fail("damageMatrix.kinds[9] is " + damageKind["9"] + ", not carrier");
  const byCargo = config.combat.transportDamageKindByCargo.value;
  if (byCargo.infantry !== 5 || byCargo.tank !== 6) {
    fail("transportDamageKindByCargo is " + JSON.stringify(byCargo) + ", PB-609 says infantry 5 / tank 6");
  }
}
