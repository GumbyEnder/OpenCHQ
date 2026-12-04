// PB-554 node: a LAKE is a legal paradrop destination, and only sea (id <= 2) is refused.
//
// Ruling (PM 12838, PB-545): the exe's drop gate FUN_1ac5_0390 (:8324) passes on terrain > 2 with an
// empty cell, and the landing gate FUN_1ac5_0afc (:8648) tests only for a site. Lake is terrain id 3
// (board.mjs TERRAIN), so a lake cell clears both; the port's overWater test is `id <= 2`
// (air.mjs, the same WATER_MAX_ID the walker uses), which already matches. DOSBox-UNVERIFIED: this
// pins the decoded rule, not a run in the original.
//
// The two arms are deliberately adjacent, so the mutant is the only thing that can move them:
//   arm 1 (accept)  a full-strength infantry drops onto a lake cell that is empty, holds no site and
//                   lies inside the aircraft's restricted radius; it LANDS there and pays
//                   S - trunc(S/5), the lever read from config (100 -> 80), not typed here.
//   arm 2 (control) the same order onto an ocean cell (id 0) inside the same radius is refused with
//                   the existing sentence, and neither the strength nor the position moves.
//
// What breaks without this node: `overWater` widens to `<= 3` (a lake becomes water, the manual says
// nothing about it) or narrows to `<= 1` (docks and shallows start accepting drops), and no fixture
// notices - the existing paradrop pins use land cells only.
//
// Mutant that must red arm 1 and leave arm 2 green: web/test/mutants/pb554_lake_paradrop_mutants.py
import { warMatch } from "../wartime.mjs";
import { paradrop } from "../../server/air.mjs";
import { combatRules } from "../../server/rules.mjs";
import { boardPayload, CELL_W, TERRAIN } from "../../server/board.mjs";

export const name = "pb554_lake_paradrop";

// Measured on the shipped board (OPENCHQ_DATA): the first lake cell, a plain cell for the aircraft
// four cells east of it, a plain loader one cell further, and an ocean cell inside the same circle.
const LAKE = { x: 71, y: 33 };
const PLANE_AT = { x: 74, y: 33 };
const LOADER_AT = { x: 75, y: 33 };
const SEA = { x: 78, y: 28 };

const WATER_TEXT = "A paradrop lands on land only; that cell is water.";

function terrainIdAt(cells, x, y) {
  return Number(cells[Number(y) * CELL_W + ((Number(x) % CELL_W) + CELL_W) % CELL_W]);
}

function board() {
  const match = warMatch("1986", []);
  match.round = 10;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  // No site anywhere: the lake cell is empty by construction, which is what the landing gate needs.
  match.sites = [];
  match.pieces = [{
    id: "blue:air:554", side: "blue", domain: "air", kind: "aircraft",
    x: PLANE_AT.x, y: PLANE_AT.y, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    strength: 100, maxStrength: 100, inactiveUntil: 0,
  }];
  return match;
}

function infantry(id, strength, at = LOADER_AT) {
  return {
    id, side: "blue", domain: "land", kind: "infantry", x: at.x, y: at.y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength, maxStrength: 100, entrenched: true,
  };
}

export async function run(ctx) {
  const { fail } = ctx;
  let cells;
  try {
    cells = boardPayload().cells || null;
  } catch {
    cells = null;
  }
  if (!cells) {
    ctx.skip("no extracted terrain on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
    return;
  }

  // ---- the staging itself is measured, never assumed -------------------------------------------
  const lakeId = terrainIdAt(cells, LAKE.x, LAKE.y);
  if (lakeId !== 3) {
    fail("the fixture's lake cell " + LAKE.x + "," + LAKE.y + " carries terrain id " + lakeId
      + " (" + (TERRAIN[lakeId] || "?") + "), not 3 (lake); the board changed under the fixture");
  }
  const planeId = terrainIdAt(cells, PLANE_AT.x, PLANE_AT.y);
  if (planeId <= 2) fail("the aircraft's station " + PLANE_AT.x + "," + PLANE_AT.y + " is water (id " + planeId + ")");
  const seaId = terrainIdAt(cells, SEA.x, SEA.y);
  if (!(seaId <= 2)) {
    fail("the control cell " + SEA.x + "," + SEA.y + " carries terrain id " + seaId
      + " (" + (TERRAIN[seaId] || "?") + "), not sea (id <= 2)");
  }

  const combat = combatRules();
  const lever = Number(combat.paradropLoss);
  if (!(lever > 0 && lever < 1)) fail("combat.paradropLoss is not a fraction: " + JSON.stringify(lever));
  const full = Number(combat.maxStrength) || 100;
  const expectedLoss = Math.trunc(full * lever);
  const expected = full - expectedLoss;
  if (expected !== 80) {
    // Not a hard-coded 80: the number under the pin is the config's own lever applied to the bar.
    fail("config's lever " + lever + " on a full " + full + " bar gives " + expected + ", and PB-554's pin is 80");
  }

  // ---- arm 2 (control): sea is still refused, before anything moves -----------------------------
  const seaMatch = board();
  const seaRider = infantry("blue:inf:554:sea", full);
  seaMatch.pieces.push(seaRider);
  const seaOrder = paradrop(seaMatch, "blue", seaRider.id, SEA, "blue:air:554");
  if (!seaOrder.error) {
    fail("arm 2: a drop onto ocean cell " + SEA.x + "," + SEA.y + " (id " + seaId + ") was ACCEPTED; sea must still be refused");
  }
  if (String(seaOrder.error) !== WATER_TEXT) {
    fail("arm 2: the sea refusal no longer carries the existing sentence: " + JSON.stringify(seaOrder.error));
  }
  if (Number(seaRider.x) !== LOADER_AT.x || Number(seaRider.y) !== LOADER_AT.y) {
    fail("arm 2: the refused drop moved the infantry to " + seaRider.x + "," + seaRider.y);
  }
  if (Number(seaRider.strength) !== full) {
    fail("arm 2: the refused drop still cost strength: " + seaRider.strength + " of " + full);
  }
  console.log("pb554 arm 2: ocean cell " + SEA.x + "," + SEA.y + " (id " + seaId + " " + TERRAIN[seaId]
    + ") still refused with the existing sentence, strength untouched");

  // ---- arm 1: the lake lands, and the cost is the config's lever -------------------------------
  const match = board();
  const rider = infantry("blue:inf:554:lake", full);
  match.pieces.push(rider);
  const order = paradrop(match, "blue", rider.id, LAKE, "blue:air:554");
  if (order.error) {
    fail("arm 1: a drop onto lake cell " + LAKE.x + "," + LAKE.y + " (terrain id " + lakeId
      + ", empty, no site, in range) was refused: " + order.error);
  }
  if (Number(rider.x) !== LAKE.x || Number(rider.y) !== LAKE.y) {
    fail("arm 1: the accepted drop landed at " + rider.x + "," + rider.y + ", not on the lake cell "
      + LAKE.x + "," + LAKE.y);
  }
  if (Number(rider.strength) !== expected) {
    fail("arm 1: a full-strength lake drop landed at " + rider.strength + ", not S - trunc(S/5) = "
      + expected + " (lever " + lever + " from config)");
  }
  const event = (order.events || []).find((entry) => entry.type === "paradrop");
  if (!event) fail("arm 1: the lake drop emitted no paradrop event");
  if (Number(event.loss) !== expectedLoss || Number(event.strength) !== expected) {
    fail("arm 1: the event carries loss " + event.loss + " / strength " + event.strength
      + ", not " + expectedLoss + " / " + expected);
  }
  console.log("pb554 arm 1: lake cell " + LAKE.x + "," + LAKE.y + " (id " + lakeId + " " + TERRAIN[lakeId]
    + ") accepted; infantry " + full + " -> " + rider.strength + " (loss " + event.loss + ", lever " + lever + ")");
}
