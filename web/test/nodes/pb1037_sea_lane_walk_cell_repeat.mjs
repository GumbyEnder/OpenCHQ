// pb1037_sea_lane_walk_cell_repeat — PB-1037: the sea-lane walk's CELL REPEATS as coded at base
// 3368367 ("lane spurs"), pinned so a later DOSBox answer (PB-674 / R-33 lane: whether the
// original's ships ever walked a detour that revisits a cell) shows up here as a deliberate red,
// not a silent drift. The repeats are the lane graph's own detours: a land order whose line
// crosses water sends its sea leg through the lane router, and the router joins waypoints and
// expands each leg cell by cell, dropping only an exact repeat of the cell just pushed
// (lanes.mjs:562-570) — no global "already seen" set, because that "cut loops" (the comment's
// own word at :563-564). PB-674 trims a leg's own end cell at first arrival (:579-586); a spur
// BETWEEN waypoints is left alone (MOVEMENT.md R-33, PM 14643 ruling 2: the lanes "are standard
// paths, and are not always the most efficient"). This pin characterizes the coded behaviour;
// R-33 stays open and the original's behaviour is not confirmed from the exe. No product changes.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-674 open, not confirmed from the exe"
//
// AC1 CENSUS — the sea-lane path build and walk at base 3368367:
//   BUILD   lanes.mjs joinLane :388 (waypoint join for a cell), seaRoute :597 / waterStepRoute
//     :608 (the two router surfaces), seaWaypoints :618 (the anchors a route reports).
//     The walk expansion: push :566 drops only an exact repeat of the cell just pushed —
//     adjacent dedupe, nothing more (:563-564: "A global 'already seen' set looked tidier but
//     cut loops"). The PB-674 trim (:579-586) cuts a leg at its FIRST arrival at its own end
//     cell and drops waypoints the walk never reaches (:587-592); it does not touch a spur
//     between waypoints.
//   WALK    move.mjs planLandPath :290 splices the sea leg between the first and last water
//     cells of the straight line; seaLeg :261 walks a short hop (<= SHORT_HOP_CELLS :259 water
//     cells) by BFS and a long hop through seaRoute; planOrder :453 prices the walk and marks
//     crossing :636 when any step is water.
//   PLANS   the 1942 opening sweep in the pb674 section-C shape (land pieces, +10/0 -10/0 and
//     0/+9 0/-9, dry targets): 128 plans, 34 crossings, of which exactly 4 repeat a cell —
//     R-33's "4 of the 34". The three cells the PM named locate all four:
//       148,32 -> blue:open:infantry:20  148,30 -> 148,39  len 82, 80 at sea, 12 cells x2
//       266,45 -> red:open:infantry:3    269,48 -> 269,39  len 19, 17 at sea, 3 cells x2
//       266,45 -> red:open:infantry:10   272,45 -> 272,36  len 23, 22 at sea, 3 cells x2
//       258,45 -> red:open:infantry:12   261,46 -> 251,46  len 12, 6 at sea, 1 cell x2
//     Census evidence: /mnt/nas/host-ops/openchq/pb1037/census.stdout (AC1 run, base 3368367).
//   PINS    pb674_sea_trim.mjs grades the trim itself (rows a/wp/b/dup + the two ship digests)
//     and ONE route's waypoint report (176,52 -> 173,43); no pin grades the four spur plans'
//     repeat lists or step counts, and none grades a control crossing that passes the same
//     named cells with zero repeats. Those are the dark arms below.
//   DARKNESS probe: the candidate-mutant experiment
//     /mnt/nas/host-ops/openchq/pb1037/mutant-experiment.stdout ran six levers against the
//     draft arms at base — global dedupe {A,B}, adjacent-dedupe removal {A,B,C},
//     SHORT_HOP_CELLS 3->60 {A,B,C}, wet-waypoint filter off {A,B}, trim off {A,B}, and the
//     far-shore splice off-by-one {B,C}. Every lever that moves the repeat list also moves the
//     step counts (they are one walk fact), and none moves a control alone without moving both
//     spur arms; the battery below carries that coupling in its declared sets.
//
// Arms:
//   A: the four named plans exist, each passes the cell the PM named it by, and each repeats
//      EXACTLY the listed cells, each x2 — the spur repeat list as coded (card arm (a)).
//   B: the same four plans' step counts as coded: crossing true, path length, sea steps
//      (card arm (b)).
//   C: two control crossings that pass the same named cells repeat NOTHING, with exact path
//      length and sea steps: blue:open:infantry:0 (267,39 -> 267,48, via 266,45) and
//      red:open:infantry:8 (158,27 -> 148,27, via 148,32) (card arm (c)).
//
// Honest notes: whether the ORIGINAL's ships ever walked a spur that revisits a cell is not
// confirmed from the exe (R-33's DOSBox leg, DOSBOX_RUNBOOK.md) — the repeats are characterized
// here, not endorsed. The sweep population is the pb674 section-C shape, so the "4 of the 34"
// is graded the same way the precedent grades it. The facts are root-invariant: planOrder gives
// the same six plans on the bundled board (no data root) as on the extract (measured both ways,
// census + experiment logs), so the legs grade without OPENCHQ_DATA and the real account
// database is never opened.
//
// Mutants: web/test/mutants/pb1037_sea_lane_walk_cell_repeat_mutants.py
//   M-1 spur-flatten      -> {A, B}; M-2 junction-double -> {A, B, C}; M-3 splice-offbyone -> {B, C}.
//   standalone: node web/test/nodes/_only.mjs pb1037_sea_lane_walk_cell_repeat.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1037_sea_lane_walk_cell_repeat.mjs node web/test/run.mjs
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { planOrder, wrapX } from "../../server/move.mjs";

export const name = "pb1037_sea_lane_walk_cell_repeat";

const LABEL = "remake characterization; PB-674 open, not confirmed from the exe";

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

const key = (cell) => wrapX(cell.x) + "," + Number(cell.y);

// The four spur plans and their repeat lists as coded at base 3368367 (census, sorted "cell xN").
const SPURS = [
  {
    id: "blue:open:infantry:20", to: [148, 39], named: "148,32", len: 82, seaSteps: 80,
    repeats: ["144,47 x2", "145,47 x2", "146,47 x2", "147,47 x2", "148,32 x2", "148,47 x2",
      "149,32 x2", "149,46 x2", "150,45 x2", "151,44 x2", "154,42 x2", "155,43 x2"],
  },
  {
    id: "red:open:infantry:3", to: [269, 39], named: "266,45", len: 19, seaSteps: 17,
    repeats: ["265,47 x2", "266,45 x2", "266,46 x2"],
  },
  {
    id: "red:open:infantry:10", to: [272, 36], named: "266,45", len: 23, seaSteps: 22,
    repeats: ["265,47 x2", "266,45 x2", "266,46 x2"],
  },
  {
    id: "red:open:infantry:12", to: [251, 46], named: "258,45", len: 12, seaSteps: 6,
    repeats: ["258,45 x2"],
  },
];

// The two control crossings: same named cells, zero repeats (card arm (c)).
const CONTROLS = [
  { id: "blue:open:infantry:0", to: [267, 48], named: "266,45", len: 13, seaSteps: 12 },
  { id: "red:open:infantry:8", to: [148, 27], named: "148,32", len: 56, seaSteps: 53 },
];

function repeatList(cells) {
  const tally = new Map();
  for (const c of cells) tally.set(c, (tally.get(c) || 0) + 1);
  return [...tally].filter(([, n]) => n > 1).map(([c, n]) => c + " x" + n).sort();
}

export async function run() {
  const match = openMatch("1942", matchSites("1942"));
  seedOwners(match);

  for (const plan of SPURS) {
    const trial = planOrder(match, plan.id.split(":")[0], plan.id, plan.to[0], plan.to[1]);
    must("A", trial && !trial.error,
      plan.id + " -> " + plan.to.join(",") + " was refused: " + JSON.stringify(trial && trial.error));
    if (!trial || trial.error) continue;
    const cells = trial.path.map(key);
    must("A", cells.includes(plan.named),
      plan.id + " no longer passes its named cell " + plan.named);
    eq("A", plan.id + " repeat list", repeatList(cells), plan.repeats);

    must("B", trial.crossing === true, plan.id + " is no longer a crossing");
    eq("B", plan.id + " path length", cells.length, plan.len);
    eq("B", plan.id + " sea steps", trial.seaSteps, plan.seaSteps);
  }

  for (const ctl of CONTROLS) {
    const trial = planOrder(match, ctl.id.split(":")[0], ctl.id, ctl.to[0], ctl.to[1]);
    must("C", trial && !trial.error,
      ctl.id + " -> " + ctl.to.join(",") + " was refused: " + JSON.stringify(trial && trial.error));
    if (!trial || trial.error) continue;
    const cells = trial.path.map(key);
    must("C", cells.includes(ctl.named),
      ctl.id + " no longer passes its named cell " + ctl.named);
    eq("C", ctl.id + " repeat list (control, no spur)", repeatList(cells), []);
    eq("C", ctl.id + " path length", cells.length, ctl.len);
    eq("C", ctl.id + " sea steps", trial.seaSteps, ctl.seaSteps);
  }

  if (failures.length) throw new Error(failures.join(" | "));
}