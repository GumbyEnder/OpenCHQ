// pb1039_sub_close_range_collapse — PB-1039: the submarine-sighting aging and the close-range
// (d^2 <= 2) re-spot collapse as coded at base 3368367 (PB-782 §3, PB-783 open), pinned so a
// later DOSBox / exe answer shows up here as a deliberate red, not a silent drift. The port's
// tickSightMemory has NO sub-target collapse: once a boat carries a live counter, the original
// re-spots it from a surface observer only inside d^2 <= 2 (~1.4 cells); three cells away it is
// not re-stamped and ages 2->3->...->7->0 over six tick steps (PB-782 §3, the 0xC46&7 writer/
// ticker family, report gate 194c:0284). The PORT re-seeds on any re-sighting inside the
// observer's sight radius regardless of distance (view.mjs:316 "makes a re-sighting re-seed
// instead of increment", the seed at :338, the age at :347), so a boat with a live counter held
// at d^2 > 2 stays drawn in the port where the exe would let it collapse. This pin characterizes
// that coded behaviour; PB-783 owns putting the class-aware collapse back and is gated on a
// DOSBox read of 0xD16 and of the six-step collapse, so the original's behaviour is NOT
// confirmed from the exe. No product changes.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-783 open, not confirmed from the exe"
//
// AC1 CENSUS — the sub-sighting path at base 3368367:
//   SIGHTING  view.mjs tickSightMemory (:317) is the one writer+ticker of the 0xC46&7 memory.
//     Per enemy piece per tick: liveSight (:292, the PB-593 sub door at :296-297 + the radius
//     gate withinSight -> rules.mjs distance2 <= sightRadius2 :609-611) re-seeds the entry
//     {n: submarine ? 6 : 1 (:338), x, y, strength}; the entry then ages entry.n = (n+1) & 7
//     (:347) and is deleted at 0 (:348). Death clears off-board ids (:350-354). A re-sighting
//     therefore RE-SEEDS (n back to 6, then aged to 7) rather than incrementing — and that
//     re-seed is distance-blind inside the radius.
//   STAMP     match.sight[side][sightKey(unit)] = {n, x, y, strength}; n is the 0xC46&7 counter;
//     sightCounter (:228) reads it, rememberedAt (:283) returns the entry only while n != 0.
//     The stamp is a per-seat SNAPSHOT, not a reference (pb734's header).
//   AGING     seed 6 for a sub, 1 for everything else; +1 &7 per tick call; TWO calls per port
//     round — tick.mjs:186 (the pass call site, FUN_194c_1636 :8054) and tick.mjs:360 (the round
//     call site, FUN_15f4_0664 :4697). So a sub is drawn for ONE tick value (6->7, then 7->0)
//     and a non-sub for six (1->2..7->0); in ROUNDS a sub is hidden by the first round and a
//     non-sub by the third (pb734 arm f, pb761/pb777 grade the round consequence).
//   D2<=2     ABSENT. There is no d^2<=2 re-spot rule anywhere in the port: liveSight gates the
//     re-seed only by the sub door and by the observer's sight radius (combat.rangeMatrix column
//     5, rules.mjs:552/582), never by a close-range threshold on the re-spot. The exe's d^2<=2
//     re-spot restriction (PB-782 §3) is not ported. PB-783 owns it, gated on the DOSBox leg.
//   CONFIG    no config key governs this rung. The sight radius is combat.rangeMatrix column 5
//     (rules.mjs:552, PB-752); activity.mjs ACTIVITY_TICKS = 6 is the class-blind event-half
//     calibration and PB-783 owns putting the class back there — neither is graded by this pin.
//   PINS      (cited, not re-graded) pb734_sight_memory grades the seed+age ladder — arm (b) the
//     sub 6->7->0 one-tick draw, arm (f) the ROUNDS non-sub ladder — and pb875_sub_visibility_
//     guard arm (c) re-covers the one-value sub memory on the wire at the last-seen cell;
//     pb593_sub_visibility, pb762_perclass_sight, pb283_sub_hide, pb413_sub_doors and sight grade
//     the sub hiding door (a never-spotted still boat stays hidden); pb761_report and
//     pb777_report_gate grade the round-cadence consequence. Arms (a) and (c) of the card are
//     therefore COVERED and are NOT re-graded here (see DARKNESS below).
//   DARK SEAM this pin adds: the ABSENCE of the exe's d^2<=2 re-spot collapse — a sub carrying a
//     live counter, re-spotted by a surface observer at d^2 > 2, is re-seeded and stays drawn in
//     the port, and no existing pin grades that re-spot is distance-blind.
//   DARKNESS probe: /mnt/nas/host-ops/openchq/pb1039/probe-levers-v2.stdout (broad family, clean
//     signal logic: 24 baseline-green sub/sight pins, 3 baseline-crash artifacts excluded). The
//     collapse lever (L-5, the exe d^2<=2 re-spot rule ADDED to liveSight) reds NOTHING — it is
//     the dark seam, and probe-l5-verify.stdout proves L-5 FIRES (the d^2=9 re-spot counter goes
//     7 -> 0 under it). The arm-(a) levers are caught: L-1 sub-seed and L-2 age-two-steps red
//     pb734+pb875; L-3 cadence-round-off reds pb734+pb761+pb777. The arm-(c) lever L-4 sub-door-
//     off reds pb283+pb408+pb413+pb446+pb593+pb762+pb875+sight. Fixture measurements:
//     probe-fixtures.json (a sub at d^2=1/2/4 ages identically to d^2=25; a live-counter sub at
//     d^2=9 holds 7 on re-spot; a still sub is never seeded).
//
// Arms (the card's, as coded):
//   B: a sub at d^2 <= 2 ages on the standard ladder as coded (B-1), AND the re-spot is NOT
//      collapsed — a sub carrying a live counter at d^2 = 9 (> 2), held in continuous contact,
//      is re-seeded and holds counter 7 where the exe (PB-782 §3) would let it age out (B-2).
//      This is the card's arm (b) "a sub at d2<=2: the aging as coded" plus the card title's
//      close-range collapse; the arm token "B" preserves the card's (b) mapping.
//   The card's arms (a) (a sub spotted once at range then out of sight) and (c) (a control sub
//   never spotted stays hidden) are COVERED by the pins cited above and are deliberately NOT
//   re-graded here, per the card's "uncovered arms only".
//
// Honest notes: PB-783 stays OPEN — whether the ORIGINAL collapses a live-counter sub beyond
// d^2 <= 2 is not confirmed from the exe (the DOSBox leg is owed). The port's distance-blind
// re-spot is a known deviation (PB-782 §3 verdict: "the port's tickSightMemory has no sub-target
// collapse"); this pin freezes the deviation so PB-783's fix, when it lands, reddens arm B on
// purpose. Card arm (a)'s ROUND dimension (a sub hidden by round 1 in ROUNDS) is compositionally
// covered — seed 6 + age +1 + two calls per round, every one of those levers pinned (L-1/L-2/L-3
// above) — but is NOT directly asserted by any single pin; that is flagged, not re-graded here.
// The fixture is root-invariant by construction: it builds a 1942 board with openMatch and
// SYNTHETIC pieces and reads no extract, so OPENCHQ_DATA is irrelevant and the real account
// database is never opened (the bundled-board sites census is empty at the fixture cells, so no
// dock door interferes — probe-fixtures.json sitesCensus). Arm B's B-1 close-range aging is
// census/context (the ladder is pb734's, cited); the discriminator that M-1 reddens is B-2's
// d^2=9 re-spot. A lone arm token "B" is intentional — the pin grades one uncovered arm.
//
// What fails if this node is removed: the close-range collapse lineage is ungraded — a change to
// the re-spot's distance-blindness (PB-783 adding the exe collapse without re-grading, or any
// edit that starts gating the re-seed on a close-range threshold) would pass silently, and no
// other pin in the tree reaches the d^2<=2 re-spot rule or the live-counter re-spot at range.
//
// Mutants: web/test/mutants/pb1039_sub_close_range_collapse_mutants.py
//   M-1 collapse-respot -> {B}.
//   standalone: node web/test/nodes/_only.mjs pb1039_sub_close_range_collapse.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1039_sub_close_range_collapse.mjs node web/test/run.mjs
import { openMatch } from "../../server/match.mjs";
import { rememberedAt, sightCounter, tickSightMemory } from "../../server/view.mjs";
import { forSeat } from "../../server/view.mjs";
import { tickMatch } from "../../server/tick.mjs";

export const name = "pb1039_sub_close_range_collapse";

const LABEL = "remake characterization; PB-783 open, not confirmed from the exe";

const failures = [];
function armFail(arm, message) {
  failures.push(arm + ": " + message + " - " + LABEL);
}
function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}
function eq(arm, what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    armFail(arm, what + ", expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// The observer is a blue cruiser scout at (100,60); the target is a synthetic red piece. A
// cruiser's sight radius squared is >= 25 (measured: a sub at d^2=25 is spotted), so d^2 = 1, 2,
// 9 and 25 are all inside the radius and the door (movedThisRound) is the only other gate.
const SCOUT_X = 100;
const SCOUT_Y = 60;

function piece(id, side, kind, x, y, extra = {}) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier";
  return {
    id, side,
    domain: kind === "aircraft" ? "air" : sea ? "sea" : "land",
    kind, x, y, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    ...extra,
  };
}

// pb734's sanctioned fixture shape: a 1942 board (public era, no concealment), clock running,
// the scout plus one synthetic target. openMatch without matchSites leaves the bundled site list
// empty at these cells, so inOwnDock is inert and the sub door is the only hide.
function board(kind, x, y, extra = {}) {
  const match = openMatch("1942");
  match.round = 10;
  match.clock = "running";
  match.pieces = [
    piece("blue:scout", "blue", "cruiser", SCOUT_X, SCOUT_Y),
    piece("red:target", "red", kind, x, y, extra),
  ];
  return match;
}

const seenByBlue = (m) => (forSeat(m, "blue").pieces || []).some((u) => u.id === "red:target");

export async function run() {
  // ---- B-1: a sub at d^2 <= 2 ages on the standard ladder as coded (card arm (b)) ----
  {
    // d^2 = 1: one cell east of the scout.
    const near = board("submarine", SCOUT_X + 1, SCOUT_Y, { movedRound: 10 });
    tickSightMemory(near);
    const sub = near.pieces[1];
    eq("B", "a sub at d^2=1 spotted seeds to 7 (6 then the same-pass tick)", sightCounter(near, "blue", sub), 7);
    must("B", seenByBlue(near), "a spotted sub at d^2=1 was not drawn");
    // Out of sight: the one-tick draw ends — 7 -> 0, deleted.
    sub.x = 160;
    sub.movedRound = null;
    tickSightMemory(near);
    eq("B", "a sub at d^2=1 out of sight ages 7 -> 0", sightCounter(near, "blue", sub), 0);
    must("B", !seenByBlue(near), "a sub out of sight was still drawn at counter 0");
    eq("B", "rememberedAt is null once the counter hits 0", rememberedAt(near, "blue", sub), null);

    // d^2 = 2: the same ladder — the aging is distance-blind, so the close range adds nothing.
    const d2 = board("submarine", SCOUT_X + 1, SCOUT_Y + 1, { movedRound: 10 });
    tickSightMemory(d2);
    eq("B", "a sub at d^2=2 seeds to the same 7", sightCounter(d2, "blue", d2.pieces[1]), 7);
    d2.pieces[1].x = 160;
    d2.pieces[1].movedRound = null;
    tickSightMemory(d2);
    eq("B", "a sub at d^2=2 out of sight ages to 0 like any range", sightCounter(d2, "blue", d2.pieces[1]), 0);
  }

  // ---- B-2: the re-spot is NOT collapsed — the dark seam (card title's close-range collapse) ----
  {
    // d^2 = 9: three cells east, inside the cruiser radius (>= 25) but beyond the exe's d^2 <= 2.
    const m = board("submarine", SCOUT_X + 3, SCOUT_Y, { movedRound: 10 });
    tickSightMemory(m);
    const sub = m.pieces[1];
    eq("B", "first sighting at d^2=9 seeds to 7", sightCounter(m, "blue", sub), 7);
    // Continuous contact: the boat is still moved this round, so the door stays open and the
    // observer re-spots it. As coded the re-spot RE-SEEDS — the counter holds at 7.
    sub.movedRound = 10;
    tickSightMemory(m);
    eq("B", "a live-counter sub re-spotted at d^2=9 holds 7 (the port does NOT collapse it)",
      sightCounter(m, "blue", sub), 7);
    must("B", seenByBlue(m), "a re-spotted sub at d^2=9 was not drawn");
    // The characterization: the exe (PB-782 §3) re-spots a live-counter boat only inside
    // d^2 <= 2; three cells away it is not re-stamped and ages out. The port holds it instead.
    // PB-783 owns the class-aware collapse, gated on the DOSBox leg — this assertion is the
    // deliberate red that fix will trip.
    must("B", sightCounter(m, "blue", sub) !== 0,
      "the port collapsed the live-counter sub at d^2=9 (PB-783 landed without re-grading?)");

    // Contrast: at d^2 = 1 the re-spot re-seeds identically — the re-spot is distance-blind, the
    // same door serves the close range and the far range alike (the collapse would split them).
    const close = board("submarine", SCOUT_X + 1, SCOUT_Y, { movedRound: 10 });
    tickSightMemory(close);
    close.pieces[1].movedRound = 10;
    tickSightMemory(close);
    eq("B", "a live-counter sub re-spotted at d^2=1 also holds 7 (distance-blind)",
      sightCounter(close, "blue", close.pieces[1]), 7);
  }

  if (failures.length) throw new Error(failures.join(" | "));
}