// PB-907 — the two unguarded KIND-NIBBLE gates of FUN_194c_000e: the 7064 flank clause's ATTACKER
// half (`attacker kind < 7`) and the 7082 shore clause's TARGET half (`target kind < 5`).
//
// VERIFY-FIRST (the card's rule). The PB-907 scope is land/sea/air combat resolution, flank
// multipliers, infantry entrenchment defense, city militia defense and terrain cover. Almost all
// of it is already pinned, and this node cites the pins instead of re-cutting them:
//   - land resolution:        combat.mjs, measured_combat, combat_rules AC1-AC9, combat_vs_doc,
//                             pb608 (matrix cells, cover arithmetic, resolve layer), pb873 (the
//                             dying tank's last exchange), pb202 (pairDue reads the per-piece clock)
//   - sea resolution:         combat_rules AC8 (shore halve is integer), AC9 (the sub's land column
//                             is 0), pb608's five shore values, pb616 (cargo shore), combat_vs_doc
//                             s3 (the 0x1956 reach classes)
//   - air resolution:         pb474 (shoot-down lines), pb478 (bombing lines), pb576 (scramble),
//                             pb598 (dogfight cost), pb788 (dispatch), pb468 (air fail), pb798 leg
//   - flank multipliers:      pb285 (x1.5/x2, third-piece gate, city/mountain cover-first, the
//                             integer form), combat_vs_doc s10 (the modifier ORDER as arithmetic)
//   - entrenchment defense:   combat_rules AC7 (the kind-3 matrix column), measured_combat +
//                             combat_vs_doc s4 (entrenchDamageFactor must stay 1), pb906 (the tick
//                             path: kind exclusion, moving/fighting resets)
//   - militia defense:        pb286 (occupancy damage), pb288 (the occupied-cell reach), pb216
//   - terrain cover:          pb282, pb678, combat_vs_doc s7, t016_terrain (the dig-in ids, the
//                             shore d^2 boundary)
//   - the exchange bill:      pb613, pb718, pb725 (billExchangeMove)
//
// WHAT NONE OF THEM PINS: PB-608 armed the DEFENDER half of both kind gates (a sea or cargo
// defender is never flanked, pb608 arms 136-153; cargo never reads the shore cap, arms 187-198)
// and pb285 armed the positive multipliers on land. The two halves it left are graded here:
//   1. 7064 `attacker kind < 7` (decompiled.c 7064, cited in pb285's own header line 7 and in
//      COMBAT.md s2.2: "subs never flank", "never flanked"; manual p.24 "there is no flanking at
//      sea"). A hull - sub 7, cruiser 8, carrier 9 - shooting at a faced, busy LAND defender gets
//      NO flank/rear bonus, however perfect the geometry. No existing arm fires a hull attacker at
//      a land defender with facing + a third piece: every hull arm in the tree is either a sea
//      DEFENDER (combat_rules AC6, pb608 141-149) or a shore shot at d^2 > 2 with no facings
//      (pb608 168-198, combat_vs_doc s2.3). Widen or drop the gate and the whole suite stays
//      green while hulls start rearing infantry.
//   2. 7082 `target kind < 5` (decompiled.c 7082-7093, cited in pb608's header line 18). Shore
//     fire is a ship-vs-SHORE clause: a ship-vs-ship pairing at range is never a shore shot, so a
//     weakened cruiser duelling another cruiser is never capped/halved. No existing arm puts a sea
//     DEFENDER beyond range2 - s2.3 and pb608's shore arms are all cruiser-onto-land.
//
// The arms call damageFor DIRECTLY on the served board's real cells (the same discipline pb608
// uses): a plain cell for the flank geometry, an ocean cell for the ship-vs-ship arm. The
// mutation battery kills each arm by name:
//
//   p907-land-attacker-flanks           a land attacker with no stamped facing reads as facing the
//                                       defender (bearing) and rears it - the positive control
//   p907-cruiser-never-rears            a hull attacker never reads a rear bonus on land
//   p907-carrier-never-flanks           the gate is a kind RANGE, not one kind: carrier too
//   p907-ship-ship-never-shore-capped   ship-vs-ship at range is never a shore shot

import { CELL_W, boardPayload } from "../../server/board.mjs";
import { damageFor } from "../../server/combat.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb907_flank_shore_kind_gates";

const SEA = new Set(["submarine", "cruiser", "carrier"]);

function must(ok, why) {
  if (!ok) throw new Error(why);
}

function piece(id, side, kind, x, y, extra = {}) {
  return {
    id,
    side,
    domain: SEA.has(kind) ? "sea" : "land",
    kind,
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    strength: 100,
    maxStrength: 100,
    ...extra,
  };
}

// The defender's cell decides terrain cover, so the board has to supply a plain cell and an ocean
// cell. Both are FOUND by scanning the served extract, never remembered (pb608's discipline).
function findCell(cells, want) {
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i] !== want) continue;
    const x = i % CELL_W;
    if (x < 6) continue;
    return { x, y: Math.floor(i / CELL_W) };
  }
  return null;
}

export async function run() {
  const cfg = combatRules();
  let cells = null;
  try {
    cells = boardPayload().cells || null;
  } catch {
    cells = null;
  }
  must(cells && cells.length > CELL_W * 8, "the extract serves no board cells: this pin needs the shipped board");
  const plain = findCell(cells, 8);
  must(plain, "the board has no plain cell at x >= 6 to stand the flank geometry on");
  const ocean = findCell(cells, 0);
  must(ocean, "the board has no ocean cell at x >= 6 for the ship-vs-ship arm");

  // The defender for every flank arm: dug-in infantry (matrix column 3, the entrench discount),
  // already facing east and already fighting a THIRD piece - the 7064 geometry in its worst form.
  // A tank attacker reads cell 2->3 = 20 on the plain (pb608 pins the cell), so the positive
  // control's rear is 40 and a hull attacker that wrongly reared would read 40 too.
  const facedDef = () => piece("red:foot", "red", "infantry", plain.x, plain.y, {
    entrenched: true,
    facing: "e",
    fighting: "red:anchor",
  });

  // p907-land-attacker-flanks — the positive control, and the bearing fallback in one arm. The
  // attacker carries NO stamped facing (the remake has not walked it yet), so damageFor reads it
  // as bearing from attacker to defender - east here, the defender's own facing - and the rear
  // branch must fire: 20 doubled to 40. Without this arm the two hull arms could pass vacuously
  // (a gate that never fires looks identical to a gate that fires for everyone but hulls), and the
  // invert/bearing mutants would have nothing to die to.
  {
    const tank = piece("blue:tank", "blue", "tank", plain.x - 1, plain.y);
    const hit = damageFor(tank, facedDef(), cfg);
    must(hit.rear === true, "(p907-land-attacker-flanks) a land attacker with no stamped facing reads as facing the defender and rears it");
    must(Number(hit.covered) === 20, "(p907-land-attacker-flanks) the dug-in cell on the plain is 20, got " + hit.covered);
    must(Number(hit.amount) === 40, "(p907-land-attacker-flanks) the rear doubles the 20 cell to 40, got " + hit.amount);
  }

  // p907-cruiser-never-rears — 7064's attacker half. A cruiser (kind 8, attackerCode 8) adjacent
  // to the same faced, busy land defender: the bearing is east, the defender faces east, the rear
  // geometry is perfect - and the kind gate must refuse the bonus. d^2 is 1, so this is NOT a
  // shore shot either; the clause that would otherwise touch this pairing is the flank clause
  // alone. (Manual p.24 / COMBAT.md s2.2: the bonus is land-vs-land; "subs never flank".)
  {
    const cruiser = piece("blue:cruiser", "blue", "cruiser", plain.x - 1, plain.y);
    const hit = damageFor(cruiser, facedDef(), cfg);
    must(hit.rear === false, "(p907-cruiser-never-rears) a cruiser shooting a faced, busy land defender must never read a rear bonus");
    must(Number(hit.amount) === Number(hit.covered), "(p907-cruiser-never-rears) the covered cell must land unmultiplied, got " + hit.amount + " on " + hit.covered);
    must(hit.shoreFire === false, "(p907-cruiser-never-rears) an adjacent shot (d^2 1) is not a shore shot");
  }

  // p907-carrier-never-flanks — the gate is a kind RANGE (code < 7), not a single excluded kind.
  // A carrier (code 9) with the defender facing NORTH: the attacker's bearing east is neither the
  // defender's facing nor its opposite, so the flank geometry is perfect - and the gate must
  // refuse. Cell 9->3 is the odd 5 (pb608 pins it), so a wrongly flanked carrier would read 7.
  {
    const carrier = piece("blue:carrier", "blue", "carrier", plain.x - 1, plain.y);
    const defender = piece("red:foot2", "red", "infantry", plain.x, plain.y, {
      entrenched: true,
      facing: "n",
      fighting: "red:anchor",
    });
    const hit = damageFor(carrier, defender, cfg);
    must(hit.flank === false, "(p907-carrier-never-flanks) a carrier must never read a flank bonus from any facing");
    must(Number(hit.amount) === Number(hit.covered), "(p907-carrier-never-flanks) the covered cell must land unmultiplied, got " + hit.amount + " on " + hit.covered);
  }

  // p907-ship-ship-never-shore-capped — 7082's target half. Two cruisers at d^2 9 (inside the
  // class-3 reach of 10, beyond the shore range2 of 2), the defender weakened to 54 so the shore
  // cap WOULD bite if the clause read it: cap 24 < 25 halves the 25-cell to 12. The target kind
  // gate (code 8 is not < 5) must keep the duel clean: 25, uncapped, unhalved.
  {
    const shooter = piece("blue:cruiser", "blue", "cruiser", ocean.x - 3, ocean.y);
    const target = piece("red:cruiser", "red", "cruiser", ocean.x, ocean.y, { strength: 54 });
    const hit = damageFor(shooter, target, cfg);
    must(hit.shoreFire === false, "(p907-ship-ship-never-shore-capped) ship-vs-ship at range is never a shore shot");
    must(Number(hit.amount) === 25, "(p907-ship-ship-never-shore-capped) the cruiser duel reads the 8->8 cell of 25 uncapped, got " + hit.amount);
    must(Number(target.strength) === 54, "(p907-ship-ship-never-shore-capped) damageFor must not touch strength");
  }
}