// pb1015_air_designation_reach_too_far — PB-1015: the air-designation reach ("Too far") lane and
// the move-order side of the same question, characterized as the code does it TODAY (PM #19843
// queue order, card queued #19809-class, source Open RE Questions Q85 / PB-500).
//
// REMAKE CHARACTERIZATION, NOT APPROVAL. Every arm below is labelled (PM ruling #19867 item 1
// replaces the card's original label; the stale Q85 premise stays recorded below):
//   "remake characterization; post-PB-540 port matches exe 0xe3e4 10/15
//    squared-Euclidean (FUN_188b_0216) per Q85"
// Manual p.21: there is no distance limit on movement, and an illegal destination gets a
// status-bar message. The exe's "Too far" message 0x00b is emitted only in the mission-designation
// handler FUN_1ac5_0390 (mov ax,0x0b at 1ac5:04f4); the land/sea move order FUN_194c_0bfa carries
// no distance word. The port mirrors that split: designation carries a circle refusal, move orders
// carry no distance gate of any kind.
//
// STALE PREMISE, RECORDED (AC1 census): the card's Q85 cite — "the port instead uses PB-178's
// restrictedReach 6, measured Chebyshev (web/server/air.mjs:780-789), plus a reach of 10 used as a
// maximum" — describes the PRE-PB-540 tree. PB-540 commit 2 (in the tree at base 2641689) rewrote
// every air circle gate: the circles are now per-era config maps and the metric is `paces`, the
// wrap-aware SQUARED EUCLIDEAN of FUN_188b_0216, not Chebyshev. This pin characterizes the
// post-PB-540 tree; the recorded deviation the card cites no longer exists in it.
//
// Code read at base 2641689 (AC1 citations):
//   circles:   web/server/air.mjs:172 airCircle (per-era map from config/game.json, 0 = no gate),
//              :178 airReach, :182 restrictedReach; config carries reach {1918:70,1942:70,
//              1986:100,2023:100,9999:70} and restrictedReach {1918:10,1942:10,1986:15,2023:15,
//              9999:10} — the exe's own 0xe3e4/0xe2a8 pair (FUN_20b1_16c8 @ 20b1:16c8).
//   metric:    web/server/air.mjs:212 paces (wrap-aware squared Euclidean, the 0216 compare);
//              :194 chebyshev survives ONLY in baseFor's berth ring scan (FUN_107e_4140), on purpose.
//   designation gate: air.mjs:956-973 — strike AND bomb targets past restrictedReach^2 are refused
//              with "That target is <d> cells from the aircraft; an air strike/a bombing run must be
//              inside the restricted air radius (<r> cells). Only a transfer may use the maximum
//              radius (<m> cells)."; the gate sits AFTER the bomb kind/owner/emptiness tests and
//              BEFORE the oil or the plane is touched, so a far click costs nothing. Patrol keeps
//              the open range on purpose. Transfer gate: air.mjs:479-486 (loaded = restricted,
//              unloaded = maximum, same paces compare).
//   move orders: web/server/move.mjs:453 planOrder — NO distance check anywhere on the land or sea
//              path; the only route refusals are terrain-class (wasteland, :539) and the walk
//              path-COST budget (walkLine :232-254, class-3 sum reaches 100 → "No route: the ground
//              on that line costs more than a march (Manual p.21, path cost 100).", planLandPath
//              :290-321). issueOrder :586 delegates to planOrder. Manual p.21's "no distance limit"
//              holds: a 120-cell land order is ACCEPTED (measured), and the only long-line refusal
//              is the terrain-cost sentence, never a distance word.
//
// NON-DUPLICATION (AC1 census): pb178_bomb_radius grades the BOMB boundary and the PB-193 door
// modes; pb540b_reach_eras grades the per-era config maps and provenance, the BOMB-side boundary
// per era (15/16, 10/11), the BOMB-side diagonal (91,51 in 1986: 242 > 225), the transfer edges
// (80/101, 14/16, 70/71), loader-strict and no-six; air_missions grades mission pricing AND the
// strike-side +1 door (:141-147); pb297 the strike arithmetic; pb325 the berth ring. The unmerged
// PB-998 lane (62b14fb on both remotes) adds pb998_mission_target_kind — target KIND, not reach.
// PB-500 carries no pin in the tree (its Q85 scope note binds air.mjs's lane only). Census
// corrected per frodo re-gate #19877 (record-only; the arms are unchanged): C overlaps
// air_missions.mjs:141-147 (+ air.mjs:119-124) — both pre-existing nodes grade the strike-side +1
// door and its sentence (measured red under gate-off and text-drift mutations, #19877), so what C
// adds is exact-string equality and the printed numbers, not a new lane. A/B/D are the dark arms:
// (A) move orders carry no distance cap — a distance-cap mutant reddens nothing today; (B) the
// inclusive edge itself ACCEPTED; (D) the strike-side diagonal, the metric discriminator.
//
// Darkness measured with the mutant probe before this pin was written: a naive distance cap added
// to planOrder reddens zero existing nodes (the move lane is dark); the designation gate is lit on
// the bomb side (pb540b/pb178 red on a gate mutant) and dark on the strike-side sentence.
//
// Arms fail collected, not thrown: the battery grades the EXACT arm set each mutant reds through
// BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx), pb416's pattern.
// All four arm verdicts below were MEASURED on the clean tree at base before the pin was written.

import { warMatch } from "../wartime.mjs";
import { planOrder } from "../../server/move.mjs";
import { sendMission } from "../../server/air.mjs";

export const name = "pb1015_air_designation_reach_too_far";

const failures = [];

function armFail(arm, message) {
  failures.push(arm + ": " + message);
}

function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}

function eq(arm, what, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) armFail(arm, what + ": " + a + " !== " + b);
}

// The pb540b fixture shape: a 1942 board at war, Blue's berth at 80,40, one aircraft ready.
function baseMatch(era) {
  const m = warMatch(era, []);
  m.round = 10;
  m.clock = "running";
  m.sides.blue.cash = 50000;
  m.sides.red.cash = 50000;
  m.sides.blue.fuel = 5000;
  m.sides.red.fuel = 5000;
  m.capitals = { blue: { x: 80, y: 40 }, red: { x: 300, y: 100 } };
  return m;
}

function plane() {
  return { id: "blue:air:1015", side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: 0 };
}

function inf(id, side, x, y) {
  return { id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, entrenched: true };
}

export async function run() {
  // ---- A: move orders carry no distance cap. Label: remake characterization; post-PB-540 port
  // matches exe 0xe3e4 10/15 squared-Euclidean (FUN_188b_0216) per Q85. The exe's move order
  // FUN_194c_0bfa carries no distance word (Q85); Manual
  // p.21: "there is no distance limit on movement". Measured: a 120-cell land order is ACCEPTED
  // (crossing via the sea leg, 95 rounds), and the only long-line refusal the walker produces is
  // the terrain path-COST budget's own sentence — never a distance word.
  {
    const near = baseMatch("1942");
    near.sites = [
      { id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
      { id: 12, name: "Far", x: 200, y: 40, kind: "city", type: 4, owner: "blue" },
    ];
    near.pieces = [inf("blue:inf:1015", "blue", 80, 40)];
    const plan = planOrder(near, "blue", "blue:inf:1015", 200, 40);
    must("A", plan && plan.ok === true && !plan.error,
      "A a 120-cell land order must be accepted (no distance cap): " + JSON.stringify(plan && plan.error));
    eq("A", "the accepted order quotes a finite round count", plan && Number.isFinite(plan.rounds) && plan.rounds > 0, true);
    must("A", plan && Array.isArray(plan.path) && plan.path.length >= 1, "A the accepted order carries a path");

    const far = baseMatch("1942");
    far.sites = [
      { id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
      { id: 12, name: "Far", x: 240, y: 40, kind: "city", type: 4, owner: "blue" },
    ];
    far.pieces = [inf("blue:inf:1015", "blue", 80, 40)];
    const long = planOrder(far, "blue", "blue:inf:1015", 240, 40);
    must("A", long && long.error, "A the 240-cell line must carry a refusal: " + JSON.stringify(long && long.ok));
    eq("A", "the long-line refusal is the terrain-cost march budget, not a distance word",
      long && long.error, "No route: the ground on that line costs more than a march (Manual p.21, path cost 100).");
  }

  // ---- B: a strike exactly at the 1942 restricted edge (10 cells) is ACCEPTED. Label: remake characterization; post-PB-540 port
  // matches exe 0xe3e4 10/15 squared-Euclidean (FUN_188b_0216) per Q85. paces = 100, the gate compares
  // away > restricted*restricted, so the edge itself is inside.
  {
    const m = baseMatch("1942");
    m.sites = [{ id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" }];
    m.pieces = [plane(), inf("red:inf:1015", "red", 90, 40)];
    const v = sendMission(m, "blue", "blue:air:1015", "strike", { x: 90, y: 40 });
    must("B", v && !v.error, "B the edge strike must be accepted: " + JSON.stringify(v && v.error));
    eq("B", "the accepted order carries ok", v && v.ok, true);
  }

  // ---- C: one cell beyond the edge is refused with the code's own sentence, and the refusal
  // costs the plane nothing (the gate sits before the oil and the launch). Label: remake characterization; post-PB-540 port
  // matches exe 0xe3e4 10/15 squared-Euclidean (FUN_188b_0216) per Q85. The port's analogue of the exe's 0x00b
  // "Too far" (FUN_1ac5_0390, 1ac5:04f4) is this sentence, not a bare message id.
  {
    const m = baseMatch("1942");
    m.sites = [{ id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" }];
    m.pieces = [plane(), inf("red:inf:1015", "red", 91, 40)];
    const v = sendMission(m, "blue", "blue:air:1015", "strike", { x: 91, y: 40 });
    must("C", v && v.error, "C the 11-cell strike must be refused: " + JSON.stringify(v && v.ok));
    eq("C", "the refusal is the code's own sentence", v && v.error,
      "That target is 11 cells from the aircraft; an air strike must be inside the restricted air radius (10 cells). Only a transfer may use the maximum radius (70 cells).");
    eq("C", "the refusal costs the plane nothing", m.pieces.find((p) => p.id === "blue:air:1015").inactiveUntil, 0);
  }

  // ---- D: the diagonal that tells the coded metric from Chebyshev. Label: remake
  // characterization; post-PB-540 port matches exe 0xe3e4 10/15 squared-Euclidean
  // (FUN_188b_0216) per Q85. Offset (8,8): chebyshev 8 would ride inside the 10-circle;
  // the coded paces is 128, which does not (128 > 100). PB-540 commit 2's note: "the old chebyshev
  // reading let a diagonal click round a corner into the circle" — this arm pins that it cannot.
  {
    const m = baseMatch("1942");
    m.sites = [{ id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" }];
    m.pieces = [plane(), inf("red:inf:1015", "red", 88, 48)];
    const v = sendMission(m, "blue", "blue:air:1015", "strike", { x: 88, y: 48 });
    must("D", v && v.error, "D the (8,8) diagonal must be refused: chebyshev 8 rides inside 10 but the coded paces 128 does not: " + JSON.stringify(v && v.ok));
    eq("D", "the diagonal refusal is the code's own sentence", v && v.error,
      "That target is 11.3 cells from the aircraft; an air strike must be inside the restricted air radius (10 cells). Only a transfer may use the maximum radius (70 cells).");
  }

  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
}