// pb870_naval_bombardment — PB-870: naval bombardment and the coastal fire guard.
//
// What fails if this node is removed:
//   - a hull-vs-land reach column drifts (cruiser 10 / carrier 17)     -> the A1/A2 ladder arms red
//   - the shore's return-fire window moves off "within one space"      -> the A3 ladder arms red
//     (d2 <= 2, diagonal included; p.44)
//   - a ship stops bombarding at the table value, or the sub starts    -> B1/B2/B3 red
//     bombarding (p.42)
//   - the shore clause stops reading at exactly d2 > 2, or the         -> B4's adjacent no-cap arm reds
//     adjacent shot gets capped
//   - coastal fire stops answering at 35, or a hull survives three     -> B4 red (p.44: "ships can be
//     exchanges off an adjacent shore                                     sunk quickly by coastal fire")
//   - the bombardment floor moves off strength-cap (30), the cap       -> B5 red
//     halving goes floating-point, or PB-347's refusal is dropped
//
// Sources: Manual pp. 8/9 (ship ranges, "bombard without taking return fire"), p. 42 (submarines
// cannot bombard; the manual's "20 per cent" shore floor), p. 44 (within one space -> return damage);
// docs/re/COMBAT.md s2.3 (shore cap, PB-347/350/608), s3 (0x1956 squared ranges), s10/s11 (wiring);
// docs/re/T016_TERRAIN.md s5 Q47 (the cap numbers carry the tag "disassembly" and were never
// live-measured).
//
// Rows already pinned elsewhere are CITED, not re-cut:
//   - the sub's land column is 0 (it never acquires land): combat_vs_doc s3 "the sub acquired land
//     (column 0)" / "0x1956 class 2 -> land is 0"; measured_combat "the sub's land column is not 0
//     in the range matrix"; pb204_sea_engage_squared "a submarine has no land candidate at all".
//   - the sub's damage row is 0 against land: measured_combat "Class 2 (kind 7) has a 0 against
//     land: the sub cannot shoot ashore."
//   - the shore cap's single-shot arithmetic (cap 70/20/0, the (2,2) diagonal, PB-347's refusal):
//     combat_vs_doc s2.3.
//   - cargo (kind 5/6) never reads the cap; the halving is integer: pb608_land_damage + its battery.
//
// UNVERIFIED against the original (the card's line 17, marked here so the report inherits it):
//   - cap 30 / halveBelow 25 / range2 2: config terrain.shoreFire carries the tag "disassembly"
//     (docs/re/COMBAT.md s2.3, T016_TERRAIN.md s5 Q47); never live-measured.
//   - the manual p.42 floor is "20 per cent": config combat.bombardFloor carries 0.2 with the source
//     "Manual p.42, UNMEASURED. The original's real shore-fire rule is different and measured ...",
//     and rules.mjs parses the lever, but no code reads it. The OBSERVED floor is the cap - an
//     absolute strength-30 stop, graded by B5 - not a fraction. The manual's 20 per cent is not
//     implemented and is not pinned as if it were.
//   - product behaviour where it differs from the manual: there is no separate bombard branch - a
//     ship bombarding IS an ordinary ranged shore shot under the cap (combat.mjs damageFor); the
//     difference from the manual's prose is graded here, not changed in product code.

import { CELL_W, boardPayload } from "../../server/board.mjs";
import { candidatesFor, damageFor, engageRange2, resolve } from "../../server/combat.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb870_naval_bombardment";

const must = (ok, message) => {
  if (!ok) throw new Error(message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(message + ": " + a + " !== " + b);
};

const SEA = new Set(["submarine", "cruiser", "carrier"]);
const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: SEA.has(kind) ? "sea" : "land", kind, x, y,
  path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100, meter: 80, ...extra,
});

const cfg = combatRules();

export async function run(ctx) {
  // ---- A — the reach ladder: hulls out at 10/17, the shore answers at 2 -------------------------
  // 0x1956 squared thresholds read through the runtime. The hull-vs-LAND columns (class 3 and 4,
  // column 0) and the land-vs-hull columns (class 0, columns 2/3/4 = 2) are the two columns PB-870
  // owns; combat_vs_doc s3 grades the same rows against HULL targets, not these.
  const at = (x, y, kind, side = "red") => piece(side + ":" + kind, side, kind, x, y);
  const reach = (attackerPiece, defender) => candidatesFor(attackerPiece, [attackerPiece, defender]).length === 1;

  must(reach(at(100, 100, "cruiser", "blue"), at(103, 101, "infantry")) === true,
    "A1 a cruiser must engage a shore target at (3,1): d2=10 <= 10");
  must(reach(at(100, 100, "cruiser", "blue"), at(102, 103, "infantry")) === false,
    "A1 a cruiser must not engage a shore target at (2,3): d2=13 > 10");
  must(reach(at(100, 100, "cruiser", "blue"), at(104, 100, "infantry")) === false,
    "A1 a cruiser must not engage a shore target at (4,0): d2=16 > 10");
  must(reach(at(100, 100, "carrier", "blue"), at(104, 101, "infantry")) === true,
    "A2 a carrier must engage a shore target at (4,1): d2=17 <= 17");
  must(reach(at(100, 100, "carrier", "blue"), at(104, 102, "infantry")) === false,
    "A2 a carrier must not engage a shore target at (4,2): d2=20 > 17");
  must(reach(at(100, 100, "carrier", "blue"), at(105, 100, "infantry")) === false,
    "A2 a carrier must not engage a shore target at (5,0): d2=25 > 17");
  // p.44: "moving within one space of a land unit causes return damage" - one space is Chebyshev 1,
  // squared 2, and the diagonal (1,1) is inside it. (2,0) at d2=4 is two cells off and silent.
  must(reach(at(100, 100, "infantry", "blue"), at(101, 100, "cruiser")) === true,
    "A3 a shore unit must fire back at a cruiser one space off: (1,0) d2=1 <= 2");
  must(reach(at(100, 100, "infantry", "blue"), at(101, 101, "cruiser")) === true,
    "A3 a shore unit must fire back at a cruiser on the diagonal: (1,1) d2=2 <= 2");
  must(reach(at(100, 100, "infantry", "blue"), at(102, 100, "cruiser")) === false,
    "A3 a shore unit must not fire back at a cruiser two cells off: (2,0) d2=4 > 2");
  must(reach(at(100, 100, "infantry", "blue"), at(102, 101, "cruiser")) === false,
    "A3 a shore unit must not fire back at (2,1): d2=5 > 2");
  must(reach(at(100, 100, "infantry", "blue"), at(101, 101, "carrier")) === true,
    "A3 a shore unit must fire back at a carrier on the diagonal: (1,1) d2=2 <= 2");
  must(reach(at(100, 100, "infantry", "blue"), at(102, 100, "carrier")) === false,
    "A3 a shore unit must not fire back at a carrier two cells off: (2,0) d2=4 > 2");
  must(reach(at(100, 100, "infantry", "blue"), at(101, 101, "submarine")) === true,
    "A3 a shore unit must fire back at a submarine on the diagonal: (1,1) d2=2 <= 2");
  must(reach(at(100, 100, "infantry", "blue"), at(102, 100, "submarine")) === false,
    "A3 a shore unit must not fire back at a submarine two cells off: (2,0) d2=4 > 2");
  eq(engageRange2(at(100, 100, "cruiser", "blue"), at(103, 101, "infantry"), cfg), 10,
    "A4 0x1956 class 3 -> land is 10");
  eq(engageRange2(at(100, 100, "carrier", "blue"), at(104, 101, "infantry"), cfg), 17,
    "A4 0x1956 class 4 -> land is 17");
  eq(engageRange2(at(100, 100, "infantry", "blue"), at(101, 100, "cruiser"), cfg), 2,
    "A4 0x1956 class 0 -> cruiser is 2: the shore's window is one space");
  eq(engageRange2(at(100, 100, "infantry", "blue"), at(101, 101, "carrier"), cfg), 2,
    "A4 0x1956 class 0 -> carrier is 2");

  // ---- B — the shore battery, at the resolve layer ----------------------------------------------
  // The defender stands on the water cell, the way combat_vs_doc s2.3 stands its shore target: ocean
  // is not a cover terrain, so the table values read exact. The strip below carries every distance
  // the battery needs on one row: d2=1 at (w.x-1), d2=9 at (w.x-3), d2=16 at (w.x-4).
  const cells = (() => {
    try {
      return boardPayload().cells || null;
    } catch {
      return null;
    }
  })();
  if (!cells) {
    return ctx.skip("pb870_naval_bombardment: no board extract, so the shore-battery arms did not run");
  }
  let w = null;
  for (let i = 5; i < cells.length && !w; i++) {
    const x = i % CELL_W;
    if (x < 5) continue;
    if (cells[i] === 0 && cells[i - 1] === 0 && cells[i - 3] === 0 && cells[i - 4] === 0) {
      w = { x, y: Math.floor(i / CELL_W) };
    }
  }
  must(w, "the extract has no four-wide open-water strip to grade the shore battery on");

  // B1 — the cruiser bombards from the standoff: the table's 12, and nothing answers at d2=9
  // (p.8: the ship bombards "without taking return fire").
  const standoff = { round: 3, pieces: [
    piece("blue:cruiser", "blue", "cruiser", w.x - 3, w.y),
    piece("red:foot", "red", "infantry", w.x, w.y),
  ] };
  const b1 = resolve(standoff).filter((e) => e.type === "shot");
  eq(b1.length, 1, "B1 the standoff cruiser fires exactly one shot");
  eq(b1[0].pieceId, "blue:cruiser", "B1 the standoff shot is the cruiser's");
  eq(b1[0].amount, 12, "B1 a cruiser bombards infantry for the table's 12 (row 8 col 1)");
  eq(standoff.pieces[1].strength, 88, "B1 the shore target is at 88 after the bombardment");
  eq(standoff.pieces[0].strength, 100, "B1 no return fire at d2=9: the shore's window is d2=2 (p.8)");

  // B2 — the carrier's envelope: d2=16 is past the cruiser's 10, so only the carrier reaches
  // (p.8: the carrier's range beats the cruiser's), and the shore still cannot answer.
  const carrierStandoff = { round: 3, pieces: [
    piece("blue:carrier", "blue", "carrier", w.x - 4, w.y),
    piece("red:foot", "red", "infantry", w.x, w.y),
  ] };
  const b2 = resolve(carrierStandoff).filter((e) => e.type === "shot");
  eq(b2.length, 1, "B2 the carrier fires exactly one shot at d2=16");
  eq(b2[0].amount, 10, "B2 a carrier bombards infantry for the table's 10 (row 9 col 1)");
  eq(carrierStandoff.pieces[1].strength, 90, "B2 the shore target is at 90 after the bombardment");
  eq(carrierStandoff.pieces[0].strength, 100, "B2 no return fire at d2=16");

  // B3 — the sub stays silent even pressed against the shore (p.42). The adjacent shore unit may
  // still fire back (row 1 col 7 = 35, graded by A3); the sub's own silence is the pin.
  const subAdjacent = { round: 3, pieces: [
    piece("blue:sub", "blue", "submarine", w.x - 1, w.y),
    piece("red:foot", "red", "infantry", w.x, w.y),
  ] };
  const b3 = resolve(subAdjacent);
  const subShots = b3.filter((e) => e.type === "shot" && e.pieceId === "blue:sub");
  eq(subShots.length, 0, "B3 the submarine bombarded: a sub beside a shore target must stay silent (p.42)");
  eq(subAdjacent.pieces[0].fighting, null,
    "B3 the submarine never acquired the shore target (class 2 land column is 0)");

  // B4 — the adjacent exchange: within one space the cap does NOT read (the gate is d2 > 2) and the
  // shore fires back at the table's 35, so coastal fire sinks a hull in three exchanges (p.44).
  const noCapAdjacent = damageFor(
    piece("blue:cruiser", "blue", "cruiser", w.x - 1, w.y),
    piece("red:foot", "red", "infantry", w.x, w.y, { strength: 40 }),
    cfg,
  );
  eq(noCapAdjacent.shoreFire, false,
    "B4 a shot from within one space must not read the shore clause (the gate is d2 > 2)");
  eq(noCapAdjacent.amount, 12,
    "B4 the adjacent shot is the table's 12: at strength 40 a capped shot would halve to 6 and cap at 10");

  const batteryPieces = [
    piece("blue:cruiser", "blue", "cruiser", w.x - 1, w.y),
    piece("red:foot", "red", "infantry", w.x, w.y),
  ];
  const r3 = resolve({ round: 3, pieces: batteryPieces });
  const r3ship = r3.find((e) => e.type === "shot" && e.pieceId === "blue:cruiser");
  const r3shore = r3.find((e) => e.type === "shot" && e.pieceId === "red:foot");
  must(r3ship, "B4 the ship must fire from one space off");
  must(r3shore, "B4 the shore did not fire back at a ship within one space (p.44)");
  eq(r3ship.amount, 12, "B4 the ship bombards the adjacent shore unit for 12, uncapped");
  eq(r3shore.amount, 35, "B4 the shore fires back for the table's 35 (row 1 col 8)");
  eq(batteryPieces[0].strength, 65, "B4 the cruiser is at 65 after one exchange");
  eq(batteryPieces[1].strength, 88, "B4 the shore unit is at 88 after one exchange");
  const r5 = resolve({ round: 5, pieces: batteryPieces });
  eq(r5.filter((e) => e.type === "shot").length, 2, "B5x the second exchange is two shots");
  eq(batteryPieces[0].strength, 30, "B4 the cruiser is at 30 after two exchanges");
  eq(batteryPieces[1].strength, 76, "B4 the shore unit is at 76 after two exchanges");
  // The removal reassigns the MATCH's piece list, so the third round reads its own object back.
  const r7match = { round: 7, pieces: batteryPieces };
  const r7 = resolve(r7match);
  const sunk = r7.find((e) => e.type === "destroyed");
  must(sunk, "B4 the cruiser was not destroyed on the third exchange");
  eq(sunk.pieceId, "blue:cruiser", "B4 the sunk hull is the cruiser's");
  eq(sunk.kind, "cruiser", "B4 the destroyed event names the kind");
  eq(sunk.by, "red:foot", "B4 the shore unit landed the killing shot");
  eq(r7match.pieces.length, 1, "B4 the sunk hull is off the board");
  eq(r7match.pieces[0].strength, 64, "B4 the shore unit fired once more and stands at 64");

  // B5 — the floor ladder: a shore target never drops below strength-cap, the cap halves under 25,
  // and PB-347's refusal ends the bombardment at cap 0. 100 -> 88 -> 76 -> 64 -> 52 -> 46 -> 40 ->
  // 34 -> 30, then silence. The floor is the ABSOLUTE cap (30), not the manual p.42 "20 per cent":
  // combat.bombardFloor carries the manual's 0.2, marked UNMEASURED in the config, and nothing in
  // the product reads it (rules.mjs parses the lever; combat.mjs never looks at it). The cap numbers
  // themselves carry the tag "disassembly" and were never live-measured - UNVERIFIED against the
  // original (header).
  const siegePieces = [
    piece("blue:cruiser", "blue", "cruiser", w.x - 3, w.y),
    piece("red:foot", "red", "infantry", w.x, w.y),
  ];
  const ladder = [
    [3, 12, 88], [5, 12, 76], [7, 12, 64], [9, 12, 52],
    [11, 6, 46], [13, 6, 40], [15, 6, 34], [17, 4, 30],
    [19, 0, 30], [21, 0, 30],
  ];
  for (const [round, amount, after] of ladder) {
    const events = resolve({ round, pieces: siegePieces });
    const shots = events.filter((e) => e.type === "shot");
    // The floor invariant reads FIRST: a mutant that drops the cap line runs the ladder under the
    // floor, and that is the arm that owns the finding - the amount drift below is its symptom.
    must(siegePieces[1].strength >= 30,
      "B5 a shore target dropped below the floor at round " + round);
    if (amount === 0) {
      eq(shots.length, 0, "B5 a shot landed on a target at the floor (round " + round + ")");
    } else {
      eq(shots.length, 1, "B5 round " + round + " is one shot");
      eq(shots[0].amount, amount, "B5 round " + round + " the ladder reads " + amount);
    }
    eq(siegePieces[1].strength, after, "B5 the shore unit stands at " + after + " after round " + round);
  }
}