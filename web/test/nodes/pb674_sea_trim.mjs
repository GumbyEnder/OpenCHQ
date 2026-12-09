// PB-674 — a sea leg ends at the FIRST arrival at its own end cell.
// Owner: game.
//
// What breaks if this is removed: lanePlan appends the requested end as the LAST anchor, so a route
// whose leg toward an intermediate lane waypoint crosses the end cell first sails on and comes back
// to it. Measured at d9116ff (origin/web, PB-670 landed): seaRoute(176,52 -> 173,43) was 25 cells
// and stood on 173,43 twice - once at step 17 on the way out to waypoint 175,39, again at step 25
// as the appended anchor. A tank ordered 176,53 -> 173,42 (Istanbul) stored a 26-cell crossing plan
// on that route, walked 173,43 -> 174,41 -> 175,39 -> 175,40 -> 174,42 and arrived five steps and
// three rounds late (live d9116ff, PM 14634). The trim lives on the route itself (lanes.mjs), so a
// ship's own plan and a land order's sea leg both see it, and no land-planner or order-cell rule
// has to know about it.
//
// A sea leg's own end cell is the last water cell the plan walks; a lane spur BETWEEN waypoints
// (the lanes "are standard paths, and are not always the most efficient", Manual p.22) is not this
// defect and is left alone - see the census the sweep row prints.
//
// Rows, each red on the pre-fix code by name:
//   PB674-trim-a    seaRoute(176,52 -> 173,43) is 17 cells and visits 173,43 once, last
//   PB674-trim-wp   no lane waypoint past the arrival is still reported on the route
//   PB674-trim-b    the 176,53 -> 173,42 tank plan is 18 cells, no 174,41/175,39 after 173,43
//   PB674-trim-dup  no stored land-crossing plan repeats the cell its sea leg ended on
//   PB674-trim-ship the recorded ship lane routes (carrier 3, submarine 7) are byte-identical
import { createHash } from "node:crypto";
import { boardPayload, CELL_W, matchSites, resolveDataRoot } from "../../server/board.mjs";
import { laneGraph, seaRoute, seaWaypoints } from "../../server/lanes.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { planOrder, wrapX } from "../../server/move.mjs";

export const name = "pb674_sea_trim";

const key = (cell) => wrapX(cell.x) + "," + Number(cell.y);
const md5 = (text) => createHash("md5").update(text).digest("hex");

function must(ok, why) {
  if (!ok) throw new Error(why);
}

function wetCell(x, y) {
  const board = boardPayload();
  const terrain = Number(board.cells[Number(y) * CELL_W + wrapX(x)]);
  return terrain >= 0 && terrain <= 2;
}

export async function run(ctx) {
  const fail = ctx.fail;
  const root = resolveDataRoot();
  if (!root) ctx.skip("pb674_sea_trim: no data root resolved (set OPENCHQ_DATA or OPENCHQ_EXTRACT)");

  const dock = { x: 173, y: 43 };

  // ---- A. the route literal ----------------------------------------------------------------
  const route = seaRoute(root, { x: 176, y: 52 }, dock);
  must(route, "PB674-trim-a: seaRoute(176,52 -> 173,43) was refused");
  must(route.length === 17,
    "PB674-trim-a: seaRoute(176,52 -> 173,43) walks " + route.length + " cells, not 17");
  const keyed = route.map(key);
  const visits = keyed.filter((cell) => cell === key(dock)).length;
  must(visits === 1, "PB674-trim-a: 173,43 is on the route " + visits + " times, not once");
  must(keyed[keyed.length - 1] === key(dock),
    "PB674-trim-a: the route ends on " + keyed[keyed.length - 1] + ", not 173,43");

  // ---- A2. waypoints past the arrival are not on the route ---------------------------------
  const waypointIndices = seaWaypoints(root, { x: 176, y: 52 }, dock);
  must(Array.isArray(waypointIndices), "PB674-trim-wp: seaWaypoints(176,52 -> 173,43) was refused");
  const graph = laneGraph(root);
  must(!graph.error && graph.waypoints.length, "PB674-trim-wp: the lane graph did not load");
  const onRoute = new Set(keyed);
  const stray = waypointIndices.filter((index) => {
    const wp = graph.waypoints[index];
    return !wp || !onRoute.has(key(wp));
  });
  must(stray.length === 0,
    "PB674-trim-wp: waypoint(s) " + stray.join(",") + " are anchored past the arrival and still reported");
  must(waypointIndices.join(",") === "82,76",
    "PB674-trim-wp: the anchored waypoints are " + waypointIndices.join(",") + ", not 82,76");

  // ---- B. the tank plan the live report took ------------------------------------------------
  const match = openMatch("1942", matchSites("1942"));
  seedOwners(match);
  const tank = match.pieces.find((piece) => piece.id === "blue:open:tank:2");
  must(tank, "PB674-trim-b: the 1942 opening has no blue:open:tank:2");
  must(wrapX(tank.x) === 176 && Number(tank.y) === 53,
    "PB674-trim-b: blue:open:tank:2 opens at " + tank.x + "," + tank.y + ", not 176,53");
  const plan = planOrder(match, "blue", "blue:open:tank:2", 173, 42);
  must(plan && plan.ok, "PB674-trim-b: 176,53 -> 173,42 was refused: " + (plan && plan.error));
  const path = plan.path.map(key);
  must(path.length === 18, "PB674-trim-b: the plan is " + path.length + " cells, not 18");
  must(path[path.length - 1] === "173,42",
    "PB674-trim-b: the plan ends on " + path[path.length - 1] + ", not 173,42");
  const counts = new Map();
  for (const cell of path) counts.set(cell, (counts.get(cell) || 0) + 1);
  const repeats = [...counts].filter(([, n]) => n > 1).map(([cell]) => cell);
  must(repeats.length === 0, "PB674-trim-b: the plan repeats " + repeats.join(" "));
  const atDock = path.indexOf("173,43");
  must(atDock >= 0, "PB674-trim-b: the plan never stands on the dock 173,43");
  const after = path.slice(atDock + 1);
  must(!after.includes("174,41") && !after.includes("175,39"),
    "PB674-trim-b: the plan still carries 174,41/175,39 past 173,43 (" + after.join(" ") + ")");
  must(plan.crossing === true, "PB674-trim-b: 176,53 -> 173,42 is not graded a crossing");

  // ---- C. sweep: no stored land-crossing plan repeats its own sea end ----------------------
  // The opening's land pieces ordered 10 cells each way. Every plan whose line crosses water is
  // graded: the last water cell of the stored path is where the sea leg ended, and it may be stood
  // on only once. A lane spur between waypoints elsewhere in the leg is not this rule (census
  // below); a repeat of the sea end is the overshoot.
  let plans = 0;
  let crossings = 0;
  let spurPlans = 0;
  const offenders = [];
  const spurs = [];
  for (const piece of match.pieces.filter((unit) => unit.domain === "land")) {
    for (const [dx, dy] of [[10, 0], [-10, 0], [0, 9], [0, -9]]) {
      const tx = wrapX(piece.x + dx);
      const ty = Number(piece.y) + dy;
      if (ty < 0 || ty >= 135 || wetCell(tx, ty)) continue;
      const trial = planOrder(match, piece.side, piece.id, tx, ty);
      if (!trial || trial.error) continue;
      plans++;
      if (trial.crossing !== true) continue;
      crossings++;
      const cells = trial.path.map(key);
      const tally = new Map();
      for (const cell of cells) tally.set(cell, (tally.get(cell) || 0) + 1);
      let seaEnd = null;
      for (let i = cells.length - 1; i >= 0; i--) {
        const [x, y] = cells[i].split(",").map(Number);
        if (wetCell(x, y)) { seaEnd = cells[i]; break; }
      }
      if (tally.get(seaEnd) > 1) {
        offenders.push(piece.id + " " + piece.x + "," + piece.y + "->" + tx + "," + ty +
          " seaEnd " + seaEnd + " x" + tally.get(seaEnd));
      }
      if ([...tally.values()].some((n) => n > 1)) {
        spurPlans++;
        const dup = [...tally].find(([, n]) => n > 1)[0];
        spurs.push(dup);
      }
    }
  }
  must(crossings >= 20,
    "PB674-trim-dup: the sweep found only " + crossings + " crossing plans of " + plans + " - the row grades nothing");
  must(offenders.length === 0,
    "PB674-trim-dup: " + offenders.length + " stored crossing plan(s) revisit their sea end: " + offenders.join("; "));
  console.log("pb674 sea trim: " + plans + " plans, " + crossings + " crossings, 0 sea-end repeats; " +
    spurPlans + " plan(s) repeat a cell inside a lane spur (" + spurs.join(" ") + ") - Manual p.22, not this rule");

  // ---- D. the ship planner's lane routes are unchanged -------------------------------------
  // Recorded at d9116ff (pre-fix) and re-measured here: a ship's own order already trimmed on the
  // order cell through stopAtDestination, so the trim on the route must not move it.
  for (const [id, length, rounds, digest] of [
    ["blue:open:carrier:3", 136, 68, "54c489eec097e9229663fbf07fff1f30"],
    ["blue:open:submarine:7", 175, 88, "96ebf74012c29b2095e6a56d4623aa2b"],
  ]) {
    const ship = match.pieces.find((piece) => piece.id === id);
    must(ship, "PB674-trim-ship: the 1942 opening has no " + id);
    const sail = planOrder(match, ship.side, id, 173, 43);
    must(sail && sail.ok, "PB674-trim-ship: " + id + " -> 173,43 was refused: " + (sail && sail.error));
    const cells = sail.path.map(key);
    must(cells.length === length,
      "PB674-trim-ship: " + id + " plans " + cells.length + " cells, not the recorded " + length);
    must(sail.rounds === rounds,
      "PB674-trim-ship: " + id + " quotes " + sail.rounds + " rounds, not the recorded " + rounds);
    const hash = md5(cells.join(" "));
    must(hash === digest, "PB674-trim-ship: " + id + "'s lane route changed (" + hash + ", recorded " + digest + ")");
  }

  console.log("pb674_sea_trim: the dock is reached once, the tank plan is 18 cells, " +
    "no crossing repeats its sea end, and the recorded ship lane routes are identical");
}
