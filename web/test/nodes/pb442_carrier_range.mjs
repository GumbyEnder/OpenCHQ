// PB-442: carrier stand-off - where the carrier outranges the cruiser, and where it does not.
//
// Manual p.42 (and p.24's ladder): "Carriers have a longer range than cruisers". The card's premise
// is that a carrier ONE empty cell from an enemy cruiser hits it and takes no return fire. The
// recovered range table says otherwise, and this leg grades the port against BOTH readings so the
// PM can rule on the sentence instead of on a memory:
//
//   docs/re/COMBAT.md s3 - FUN_194c_0832 maps kind -> range class (0x194c: `0 0 0 0 0 1 1 2 3 4 5 5`)
//   and reads the 6x6 matrix at 0x1956, whose values are SQUARED distance thresholds:
//     class 3 (cruiser, kind 8) -> 10  = engages at dist^2 <= 9  (3 cells)
//     class 4 (carrier, kind 9) -> 17  = engages at dist^2 <= 16 (4 cells)
//   config/game.json combat.seaRangeCells is the same ladder as cells: {submarine:2, cruiser:3,
//   carrier:4}. So the carrier DOES outrange the cruiser by exactly one cell, and the cruiser still
//   answers a carrier that sits two cells away (one empty cell) - which is what the original's own
//   matrix says, because 4 <= 10.
//
// Arms, both on the real 1942 board, ships only, no orders, no path, no site under either hull:
//   A. THE CARD'S GEOMETRY - carrier and cruiser with one EMPTY cell between them (dist^2 = 4).
//      Both thresholds admit it, so the carrier fires AND the cruiser returns fire. This is pinned
//      as the current (and recovered-original) behaviour, not as a defect: the card's "no return
//      fire" at this distance contradicts the measured matrix.
//   B. THE MANUAL SENTENCE'S GEOMETRY - four cells apart (dist^2 = 16, three empty cells between).
//      Only the carrier's 17 admits it; the cruiser's 10 does not. One shot, cruiser strength falls,
//      carrier strength untouched. This is the stand-off the sentence describes.
//
// No product change: the card says "if the port differs, say so and don't change it until I rule".
import { warMatch } from "../wartime.mjs";
import { matchSites, boardPayload, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { combatRules, seaRangeFor } from "../../server/rules.mjs";
import { damageFor, engageRange2 } from "../../server/combat.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb442_carrier_range";

function hull(id, side, kind, x, y, strength, max) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength, maxStrength: max, transport: false,
    entrenched: false, pinned: false,
  };
}

const WATER_MAX_ID = 2; // move.mjs/placement.mjs: terrain ids <= 2 are water

// A row of `span` consecutive water cells on the 1942 board with no site on any of them.
function waterRun(board, span) {
  const cells = boardPayload().cells;
  const siteCells = new Set((board.sites || []).map((s) => Number(s.y) * CELL_W + Number(s.x)));
  if (!Array.isArray(cells)) return null;
  for (let y = 1; y < 40; y += 1) {
    for (let x = 1; x + span <= 40; x += 1) {
      let ok = true;
      for (let k = 0; k < span; k += 1) {
        const id = Number(cells[y * CELL_W + x + k]);
        if (!(id <= WATER_MAX_ID) || siteCells.has(y * CELL_W + x + k)) { ok = false; break; }
      }
      if (ok) return { x, y };
    }
  }
  return null;
}

const shotsOf = (tick) => (Array.isArray(tick.events) ? tick.events : []).filter((e) => e && e.type === "shot");

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = combatRules();
  const max = Number(cfg.maxStrength);

  // The ladder itself, asserted from the runtime's own read: 4 > 3 > 2 cells.
  const carrierRange = Number(seaRangeFor("carrier", cfg));
  const cruiserRange = Number(seaRangeFor("cruiser", cfg));
  const subRange = Number(seaRangeFor("submarine", cfg));
  if (!(carrierRange > cruiserRange)) {
    fail("pb442 ladder: seaRangeCells gives carrier " + carrierRange + " and cruiser " + cruiserRange
      + "; the manual's ladder needs carrier > cruiser");
  }
  if (!(cruiserRange > subRange)) {
    fail("pb442 ladder: seaRangeCells gives cruiser " + cruiserRange + " and submarine " + subRange
      + "; the ladder needs cruiser > submarine");
  }

  // Thresholds, read through the pair predicate the server uses.
  const probeCarrier = hull("probe:carrier", "blue", "carrier", 0, 0, max, max);
  const probeCruiser = hull("probe:cruiser", "red", "cruiser", 2, 0, max, max);
  const carrierHit = Number(engageRange2(probeCarrier, probeCruiser, cfg));
  const cruiserHit = Number(engageRange2(probeCruiser, probeCarrier, cfg));
  if (!(carrierHit > cruiserHit)) {
    fail("pb442 ladder: engageRange2 carrier->cruiser " + carrierHit + " is not greater than cruiser->carrier "
      + cruiserHit);
  }
  if (!(carrierHit >= 16)) fail("pb442 ladder: the carrier's threshold " + carrierHit + " does not admit dist^2=16 (4 cells)");
  if (!(cruiserHit >= 4)) fail("pb442 ladder: the cruiser's threshold " + cruiserHit + " does not admit dist^2=4 (2 cells)");

  // ---- A: one empty cell between (dist^2 = 4) ------------------------------------------------
  const near = waterRun(warMatch("1942", matchSites("1942")), 3);
  if (!near) fail("pb442 (a): the 1942 board carries no run of three water cells away from every site");
  const boardA = warMatch("1942", matchSites("1942"));
  seedOwners(boardA);
  boardA.clock = "running";
  const carrierA = hull("blue:carrier:442a", "blue", "carrier", near.x, near.y, max, max);
  const cruiserA = hull("red:cruiser:442a", "red", "cruiser", near.x + 2, near.y, max, max);
  boardA.pieces = [carrierA, cruiserA];
  const expectedA = damageFor(carrierA, cruiserA, cfg).amount;
  const tickA = tickMatch(boardA);
  const shotsA = shotsOf(tickA);
  if (carrierA.fighting !== cruiserA.id) fail("pb442 (a): the carrier does not acquire the cruiser at one empty cell");
  if (cruiserA.fighting !== carrierA.id) {
    fail("pb442 (a): the cruiser does NOT acquire the carrier at one empty cell; the port is reading the card's "
      + "geometry - report the reading instead of changing it");
  }
  const fromCarrierA = shotsA.filter((s) => s.side === "blue");
  const fromCruiserA = shotsA.filter((s) => s.side === "red");
  if (fromCarrierA.length !== 1 || fromCruiserA.length !== 1) {
    fail("pb442 (a): one empty cell produced " + fromCarrierA.length + " carrier shot(s) and "
      + fromCruiserA.length + " cruiser shot(s); both thresholds (carrier " + carrierHit + ", cruiser "
      + cruiserHit + ") admit dist^2=4");
  }
  if (Number(fromCarrierA[0].amount) !== Number(expectedA)) {
    fail("pb442 (a): the carrier hit for " + fromCarrierA[0].amount + ", expected the matrix cell " + expectedA);
  }
  const nearRows = { carrier: Number(carrierA.strength), cruiser: Number(cruiserA.strength) };

  // ---- B: four cells apart, three empty cells between (dist^2 = 16) --------------------------
  const far = waterRun(warMatch("1942", matchSites("1942")), 5);
  if (!far) fail("pb442 (b): the 1942 board carries no run of five water cells away from every site");
  const boardB = warMatch("1942", matchSites("1942"));
  seedOwners(boardB);
  boardB.clock = "running";
  const carrierB = hull("blue:carrier:442b", "blue", "carrier", far.x, far.y, max, max);
  const cruiserB = hull("red:cruiser:442b", "red", "cruiser", far.x + 4, far.y, max, max);
  boardB.pieces = [carrierB, cruiserB];
  const expectedB = damageFor(carrierB, cruiserB, cfg).amount;
  const tickB = tickMatch(boardB);
  const shotsB = shotsOf(tickB);
  if (carrierB.fighting !== cruiserB.id) {
    fail("pb442 (b): the carrier does not acquire the cruiser at four cells (dist^2=16, threshold " + carrierHit + ")");
  }
  if (cruiserB.fighting !== null && cruiserB.fighting !== undefined) {
    fail("pb442 (b): the cruiser acquired the carrier at four cells (threshold " + cruiserHit + " excludes 16)");
  }
  const fromCarrierB = shotsB.filter((s) => s.side === "blue");
  const fromCruiserB = shotsB.filter((s) => s.side === "red");
  if (fromCarrierB.length !== 1) fail("pb442 (b): the stand-off round carried " + fromCarrierB.length + " carrier shots, expected 1");
  if (fromCruiserB.length !== 0) {
    fail("pb442 (b): the cruiser returned fire at four cells (" + fromCruiserB.length + " shot(s)); that is the "
      + "return fire the manual's sentence forbids");
  }
  if (Number(cruiserB.strength) !== max - Number(expectedB)) {
    fail("pb442 (b): the cruiser reads " + cruiserB.strength + " after one carrier hit, expected " + (max - Number(expectedB)));
  }
  if (Number(carrierB.strength) !== max) {
    fail("pb442 (b): the carrier took damage (" + carrierB.strength + ") without a return shot");
  }
  const farRows = { carrier: Number(carrierB.strength), cruiser: Number(cruiserB.strength) };

  // The losing line the seat reads, for the removal-style report: a cruiser hit at range reads as
  // a normal shot line, and the carrier's own seat reads its hit with no incoming line.
  const carrierSeat = logLines(boardB, "blue", tickB.events, boardB.round).map((l) => l.text).join(" | ");
  if (!/landed a hit on an enemy cruiser/.test(carrierSeat)) {
    fail("pb442 (b) log: the carrier's seat does not read its own hit; read: " + carrierSeat);
  }

  console.log("pb442 ladder: carrier " + carrierRange + " cells (threshold " + carrierHit + "), cruiser "
    + cruiserRange + " cells (threshold " + cruiserHit + "), submarine " + subRange + " cells");
  console.log("pb442 (a) one empty cell at " + near.x + "," + near.y + " vs " + (near.x + 2) + "," + near.y
    + " (dist^2=4): carrier fired for " + expectedA + ", cruiser returned fire; rows carrier "
    + nearRows.carrier + " cruiser " + nearRows.cruiser
    + " - the card's 'no return fire' is not what the recovered matrix says at this distance");
  console.log("pb442 (b) four cells at " + far.x + "," + far.y + " vs " + (far.x + 4) + "," + far.y
    + " (dist^2=16): carrier fired for " + expectedB + ", cruiser silent; rows carrier " + farRows.carrier
    + " cruiser " + farRows.cruiser + "; blue seat read \"" + carrierSeat + "\"");
}
