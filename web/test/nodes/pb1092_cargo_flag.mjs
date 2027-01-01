// PB-1092 — the landed-infantry transport (cargo) flag: one served-path characterization.
//
// What fails if this is removed:
//   - the cargo flag's set/clear rounds stop being pinned: a product change to syncTransport
//     (move.mjs) or to the step gate that calls it could move the flag-set round, the landing
//     round, or the flag value on either, and nothing in the suite would say so
//   - the AC3 mutant class (force-the-flag-on / skip-the-step-sync) would have no served path
//     to redden: the battery pb1092_cargo_flag_mutants.py grades this pin's arms
//   - the "landed" half of the flag lifecycle would rest on the combat/escort legs alone,
//     none of which pin the ROUND the flag clears
//
// The path (measured at base ff4c97f, PB-1091 tip; evidence
// /mnt/nas/host-ops/openchq/pb1092/ac1-census.md + the probe stdouts):
//   1942 blue opening, ONE infantry (blue:open:infantry:0, Vladivostok 267,39 city),
//   ONE order to 269,39 (plain) through the docks cell 268,39 - the shortest surviving
//   land->sea->land crossing on the board (seaSteps 1, 4 rounds). No other orders.
//
//   r0  267,39 city    flag false (not cargo; no opening stamp on this unit)
//   r1  267,39 city    flag false, no step (pathLen 2)
//   r2  267,39 city    flag false, no step (pathLen 2)
//   r3  268,39 docks   flag TRUE  - SET on the boarding step; event embarked:infantry
//   r4  269,39 plain   flag FALSE - CLEARED on the landing step; event landed:infantry
//                      (+entrench); pathLen 0 on arrival
//   r5  269,39 plain   flag FALSE - the next round; the unit stands, pathLen 0
//
// The pins below are CHARACTERIZATION, not a correctness verdict: the manual's rule refs
// (l.547-548, l.581, l.661 per the card) leave WHEN the original clears the flag marked
// unverified by the card of record (the marking lives in ac1-census.md §7 so this file
// mints no ledger line), and a plain pdftotext extraction of Manual.pdf does not
// reproduce those line numbers. This leg records what the port does at base; if the served
// build drifts, the marks red with the actual figures - that is the pin working.
//
// Arms (the battery grades the exact red set):
//   S  the flag-SET side: r0 not cargo, the set round, the embarked event, the water cell
//   L  the landing side: the first land round after the set, the landed event, the land cell
//   F  the flag VALUES: on the landing round and on the next (both false at base)
//   A guard: if the flag is never set, L and F red as vacuous rather than pass on nothing.
//
// Standalone: node web/test/nodes/_only.mjs pb1092_cargo_flag.mjs
// In-suite:   OPENCHQ_NODES_ONLY=pb1092_cargo_flag.mjs node web/test/run.mjs
// The board is whatever the host has (extract or the bundled world); both grids agree on
// every cell this leg reads (measured, ac1-census.md). A board that disagrees FAILS this leg
// by name - no silent skip, so the standalone and in-suite verdicts never diverge.

import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, planOrder, terrainNameAt, isWater } from "../../server/move.mjs";
import { tickMatch } from "../../server/tick.mjs";

export const name = "pb1092_cargo_flag";

const START = { x: 267, y: 39 }; // Vladivostok, blue, the opening's first infantry
const DOCK = { x: 268, y: 39 };  // the one water step: docks
const LAND = { x: 269, y: 39 };  // the plain it lands on
const TICKS = 5;                 // r1..r5: set round, landing round, and the round after

// The measured pins at base ff4c97f. Recorded, not judged.
const PIN = {
  setRound: 3,        // the round the flag is first true (boarding step onto the docks)
  landRound: 4,       // the first round the unit stands on land after that
  flagAtLand: false,  // the flag on the landing round
  flagAtNext: false,  // the flag on the next round
};

function open() {
  const match = openMatch("1942", matchSites("1942"));
  match.clock = "running";
  match.round = 0;
  return match;
}

export async function run(ctx) {
  // The single-node driver `test/nodes/_only.mjs` runs a node with the helper ctx (PB-1020),
  // so `fail` is always the suite's own; no skip is handed and none is used here.
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };

  // ---- the board guard: fail by name, never skip ----------------------------------------
  const board = boardPayload();
  if (!board || !board.cells) {
    fail("S0: no board on this host (neither extract nor bundled world) - the pin cannot grade");
  }
  const terrain = {
    start: terrainNameAt(START.x, START.y),
    dock: terrainNameAt(DOCK.x, DOCK.y),
    land: terrainNameAt(LAND.x, LAND.y),
  };
  if (terrain.start !== "city" || !isWater(DOCK.x, DOCK.y) || terrain.dock !== "docks" || terrain.land !== "plain") {
    fail("S0: the board drifted from the pinned crossing: 267,39=" + terrain.start + " 268,39=" + terrain.dock
      + " 269,39=" + terrain.land + " (want city / docks / plain) - re-measure the card");
  }

  // ---- the served path: one infantry, one order, no others -------------------------------
  const probe = open();
  const unit = probe.pieces.find((p) => p.side === "blue" && p.kind === "infantry"
    && p.x === START.x && p.y === START.y);
  if (!unit) {
    fail("S0: the 1942 opening has no blue infantry on Vladivostok (267,39) - the pin cannot grade");
  }
  const plan = planOrder(probe, "blue", unit.id, LAND.x, LAND.y);
  if (plan.error || !Array.isArray(plan.path) || plan.path.length === 0 || !(plan.seaSteps > 0)) {
    fail("S0: the pinned order was refused or lost its sea step: " + (plan.error || "empty path"));
  }

  const match = open();
  const mover = match.pieces.find((p) => p.id === unit.id);
  const issued = issueOrder(match, "blue", mover.id, LAND.x, LAND.y);
  if (issued.error) fail("S0: the order was refused at issue: " + issued.error);

  // ---- the timeline: r1..r5, one row per round -------------------------------------------
  const rows = [{
    round: 0, x: mover.x, y: mover.y,
    terrain: terrainNameAt(mover.x, mover.y),
    water: isWater(mover.x, mover.y),
    cargo: mover.transport === true,
    pathLen: (mover.path || []).length,
    events: [],
  }];
  for (let i = 0; i < TICKS; i++) {
    const ticked = tickMatch(match) || {};
    const round = match.round;
    const alive = match.pieces.some((p) => p.id === mover.id);
    if (!alive) {
      rows.push({ round, dead: true });
      break;
    }
    const cur = match.pieces.find((p) => p.id === mover.id);
    rows.push({
      round, x: cur.x, y: cur.y,
      terrain: terrainNameAt(cur.x, cur.y),
      water: isWater(cur.x, cur.y),
      cargo: cur.transport === true,
      pathLen: (cur.path || []).length,
      events: (ticked.events || []).filter((e) => e.pieceId === mover.id)
        .map((e) => e.type + (e.kind ? ":" + e.kind : "")),
    });
  }

  // ---- the derivations the card names -----------------------------------------------------
  const setRow = rows.find((r) => !r.dead && r.cargo === true) || null;
  const setRound = setRow ? setRow.round : null;
  let landRow = null;
  if (setRow) {
    landRow = rows.find((r) => !r.dead && r.round > setRound && r.water === false) || null;
  }
  const nextRow = landRow ? rows.find((r) => !r.dead && r.round === landRow.round + 1) || null : null;

  // ---- the marks ----------------------------------------------------------------------------
  const reds = [];
  const mark = (arm, label, ok, detail) => {
    if (!ok) reds.push(arm + ": " + label + " — " + detail);
  };

  const r0 = rows[0];
  mark("S", "r0 not cargo", r0.cargo === false && r0.water === false,
    "r0 cargo=" + r0.cargo + " water=" + r0.water + " at " + r0.x + "," + r0.y + " (" + r0.terrain + ")");

  if (setRound === null) {
    // The guard: with the flag never set, every downstream measurement is vacuous.
    mark("S", "the flag is set on a step", false, "no round in r1..r" + TICKS + " carries cargo=true; timeline: " + timelineText(rows));
    for (const [arm, label] of [["L", "the first land round after the set"], ["F", "the flag values"]]) {
      mark(arm, label, false, "vacuous - the flag was never set; timeline: " + timelineText(rows));
    }
  } else {
    mark("S", "the set round", setRound === PIN.setRound,
      "set at r" + setRound + ", want r" + PIN.setRound + "; timeline: " + timelineText(rows));
    const embark = (setRow.events || []).includes("embarked:infantry");
    mark("S", "the embarked event on the set round", embark,
      "r" + setRound + " events=[" + (setRow.events || []).join(",") + "], want embarked:infantry");
    mark("S", "the set round is the water cell", setRow.x === DOCK.x && setRow.y === DOCK.y && setRow.water === true,
      "set at " + setRow.x + "," + setRow.y + " water=" + setRow.water + ", want " + DOCK.x + "," + DOCK.y);

    if (!landRow) {
      mark("L", "the first land round after the set", false,
        "the unit never stood on land after r" + setRound + " within r1..r" + TICKS + "; timeline: " + timelineText(rows));
      mark("F", "the flag values", false, "no landing round to read; timeline: " + timelineText(rows));
    } else {
      mark("L", "the landing round", landRow.round === PIN.landRound,
        "landed at r" + landRow.round + ", want r" + PIN.landRound + "; timeline: " + timelineText(rows));
      const landed = (landRow.events || []).includes("landed:infantry");
      mark("L", "the landed event on the landing round", landed,
        "r" + landRow.round + " events=[" + (landRow.events || []).join(",") + "], want landed:infantry");
      mark("L", "the landing round is the land cell", landRow.x === LAND.x && landRow.y === LAND.y && landRow.water === false,
        "landed at " + landRow.x + "," + landRow.y + " water=" + landRow.water + ", want " + LAND.x + "," + LAND.y);

      mark("F", "the flag on the landing round", landRow.cargo === PIN.flagAtLand,
        "r" + landRow.round + " cargo=" + landRow.cargo + ", want " + PIN.flagAtLand);
      if (!nextRow) {
        mark("F", "the flag on the next round", false, "no r" + (landRow.round + 1) + " row; timeline: " + timelineText(rows));
      } else {
        mark("F", "the flag on the next round", nextRow.cargo === PIN.flagAtNext,
          "r" + nextRow.round + " cargo=" + nextRow.cargo + ", want " + PIN.flagAtNext);
      }
    }
  }

  // The measurements go on the record even when green: the suite captures this stdout, and
  // the census doc cites it.
  console.log("pb1092 timeline (1942 blue, " + unit.id + " " + START.x + "," + START.y + " -> " + LAND.x + "," + LAND.y
    + ", seaSteps=" + plan.seaSteps + ", rounds=" + plan.rounds + "):");
  console.log("  " + timelineText(rows));
  console.log("  pinned: setRound=" + PIN.setRound + " landRound=" + PIN.landRound
    + " flagAtLand=" + PIN.flagAtLand + " flagAtNext=" + PIN.flagAtNext
    + " | measured: setRound=" + setRound + " landRound=" + (landRow ? landRow.round : null)
    + " flagAtLand=" + (landRow ? landRow.cargo : null)
    + " flagAtNext=" + (nextRow ? nextRow.cargo : null));

  if (reds.length) fail(reds.join(" | "));
}

function timelineText(rows) {
  return rows.map((r) => r.dead
    ? "r" + r.round + "=DEAD"
    : "r" + r.round + " @" + r.x + "," + r.y + "(" + r.terrain + ") w=" + (r.water ? 1 : 0)
      + " t=" + (r.cargo ? 1 : 0) + " pathLen=" + r.pathLen
      + (r.events && r.events.length ? " [" + r.events.join(",") + "]" : "")
  ).join(" ; ");
}