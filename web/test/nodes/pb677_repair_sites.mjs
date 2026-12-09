// Node pb677_repair_sites — manual p.21's repair rows against FUN_1c0d_0656's terrain table.
//
// PB-677 (PM 14645 AC). The manual asterisks Base, City and Dock as repair ground and does NOT
// asterisk Capital. The exe repairs where `DS:0x1986[terrain] != 0` (decompiled.c 9291-9297:
// docks 2, capital/base/city/oilfield 1), so a CAPITAL repairs in the original as well - the
// manual's footnote is a manual/exe difference, not a port bug. This node grades the port's rule
// against the exe's:
//
//   resting on an OWN base/city/capital (land)        -> +repairPerRound, one repair_tick
//   resting in an OWN dock (sea)                      -> +repairPerRound
//   resting on an OWN oil field (type 5, land)        -> +repairPerRound (0x1986[7] = 1)
//   MOVING over any of them                           -> nothing
//   an ENEMY site                                     -> nothing
//   a land piece on a dock                            -> nothing (ships only in a dock, p.23)
//
// What fails if this is removed: the capital row (a port that follows the manual's asterisk
// instead of the exe would red it), the moving arm (rest and move are the same in the pass
// loop unless this is asserted), and the dock domain split.

import { repairStep } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb677_repair_sites";

function must(ok, message) {
  if (!ok) throw new Error("node test pb677_repair_sites: " + message);
}

function probe(kind, { side = "red", owner = "red", domain = "land", moving = false, strength = 50, site = true } = {}) {
  const match = {
    round: 3,
    sites: site ? [{ id: 5, name: "Site", kind, x: 10, y: 10, owner }] : [],
    pieces: [{
      id: side + ":probe:1", side, domain, kind: domain === "sea" ? "cruiser" : "infantry",
      x: 10, y: 10, strength, path: moving ? [{ x: 11, y: 10 }] : [], fighting: null,
    }],
  };
  const events = repairStep(match);
  return { piece: match.pieces[0], strength: match.pieces[0].strength, events };
}

export async function run() {
  const rate = combatRules().repairPerRound;
  must(rate > 0, "repairPerRound is " + rate + ", so every repair row below would pass vacuously");

  // ---- (a) resting on each of the four manual rows ------------------------------------------
  for (const kind of ["city", "base", "capital"]) {
    const at = probe(kind);
    must(at.events.length === 1, "resting on an own " + kind + " emitted " + at.events.length + " repair events, expected 1");
    must(at.strength === 50 + rate, "resting on an own " + kind + " repaired 50 -> " + at.strength + ", expected " + (50 + rate));
    must(at.piece.repairing === true, "a piece repairing on " + kind + " must carry the repairing cue");

    // the same row, moving: the pass loop must not repair a piece with a live path.
    const walking = probe(kind, { moving: true });
    must(walking.events.length === 0, "MOVING over an own " + kind + " emitted a repair event");
    must(walking.strength === 50, "MOVING over an own " + kind + " repaired 50 -> " + walking.strength);
  }

  // Capital is the row the manual does not asterisk: the port repairs it because the exe does.
  const capital = probe("capital");
  must(capital.strength === 50 + rate, "the port must repair on an own capital (0x1986[4] = 1), got " + capital.strength);

  // ---- dock: ships only ---------------------------------------------------------------------
  const ship = probe("dock", { domain: "sea" });
  must(ship.events.length === 1, "a ship resting in an own dock emitted " + ship.events.length + " repair events, expected 1");
  must(ship.strength === 50 + rate, "a ship in an own dock repaired 50 -> " + ship.strength);
  const shipMoving = probe("dock", { domain: "sea", moving: true });
  must(shipMoving.events.length === 0, "a MOVING ship in an own dock repaired");

  const foot = probe("dock", { domain: "land" });
  must(foot.events.length === 0, "a LAND piece on a dock repaired; repair there is for ships only (p.23)");

  // ---- oil field: the exe's 0x1986[7] = 1, a manual omission --------------------------------
  const field = probe("facility");
  must(field.events.length === 1, "resting on an own oil field (type 5) emitted " + field.events.length + " repair events, expected 1");
  must(field.strength === 50 + rate, "an own oil field repaired 50 -> " + field.strength);

  // ---- enemy ground and full strength -------------------------------------------------------
  for (const kind of ["city", "base", "capital", "facility"]) {
    const enemy = probe(kind, { owner: "blue" });
    must(enemy.events.length === 0, "an ENEMY " + kind + " repaired the piece standing on it");
    must(enemy.strength === 50, "an ENEMY " + kind + " repaired 50 -> " + enemy.strength);
  }
  const full = probe("city", { strength: 100 });
  must(full.events.length === 0, "a full-strength piece on an own city emitted a repair event");

  console.log("pb677_repair_sites ok: +" + rate + "/round resting on own city/base/capital (capital is the " +
    "manual's un-asterisked row and the exe's 0x1986[4]=1), own dock for ships only, own oil field (type 5); " +
    "moving, enemy ground and full strength repair nothing - manual p.21 asterisk vs exe = MANUAL-EXE DIFFERENCE, exe governs.");
}
