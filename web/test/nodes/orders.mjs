// orders — land orders. See docs/CONTRACTS.md and the `orders` node in
// docs/web-loop.graph.json. Every pace figure is read from rules.landPace; none is written
// here. If move.mjs stops walking one step per running round, stops wrapping X, stops
// refusing wasteland, or lets a piece share a cell, these assertions fail.

import { boardPayload, CELL_W, CELL_H } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { upkeepResources } from "../../server/resources.mjs";
import { issueOrder, advance, blockedCells, wrapX } from "../../server/move.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { landPace, isRefused } from "../../server/rules.mjs";

export const name = "orders";

export async function run(ctx) {
  const { fail } = ctx;

  const board = boardPayload();
  if (!board || !Array.isArray(board.cells)) fail("orders needs the board cells: " + board.source);
  const cellAt = (x, y) => board.cells[y * CELL_W + wrapX(x)];
  const terrainAt = (x, y) => cellAt(x, y);
  if (board.cells.length !== CELL_W * CELL_H) fail("board cell count " + board.cells.length);

  // ---- the opening land piece and one open step on a running round -------------------
  // PB-633: 1986 opens on its measured 66-piece army, so "the" player piece is picked from the
  // roster - a blue land piece with a free one-pace neighbour - never assumed to be the old
  // two-piece opening (whose ids were blue:land / blue:sea).
  const match = openMatch("1986");
  const occupied = () => new Set(match.pieces.map((unit) => unit.x + "," + unit.y));
  let blueLand = null;
  let stepX = -1;
  let stepY = -1;
  for (const unit of match.pieces) {
    if (unit.side !== "blue" || unit.domain !== "land") continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const x = wrapX(unit.x + dx);
      const y = unit.y + dy;
      if (y < 0 || y >= CELL_H) continue;
      if (landPace(cellAt(x, y)) !== 1) continue;
      if (occupied().has(x + "," + y)) continue;
      blueLand = unit;
      stepX = x;
      stepY = y;
      break;
    }
    if (blueLand) break;
  }
  if (!blueLand) fail("1986 has no blue land piece with an open step: " + JSON.stringify(match.pieces.map((p) => p.id)));
  const blueId = blueLand.id;
  const blueSea = match.pieces.find((unit) => unit.side === "blue" && unit.domain === "sea");
  if (!blueSea) fail("1986 has no blue sea piece");
  if (blueLand.domain !== "land" || blueLand.side !== "blue") fail("blue land shape " + JSON.stringify(blueLand));

  const stepPace = landPace(terrainAt(stepX, stepY));
  if (stepPace !== 1) fail("the picked step is not open ground: " + stepPace);

  const ordered = issueOrder(match, "blue", blueId, stepX, stepY);
  if (!ordered.ok) fail("an open step was refused: " + JSON.stringify(ordered));
  if (!Array.isArray(ordered.path) || ordered.path.length !== 1) {
    fail("an open step is not one step: " + JSON.stringify(ordered.path));
  }
  const first = ordered.path[0];
  if (first.x !== stepX || first.y !== stepY) fail("ordered path ends at " + JSON.stringify(first));
  if (first.pace !== stepPace) fail("ordered step pace " + first.pace + " is not the rule's " + stepPace);

  // PB-670: the order write zeroes a land piece's meter, so the pass it is issued on is the fill;
  // the next running tick is the step. Faithful to one port round = one original pass.
  upkeepResources(match);
  match.clock = "running";
  const ticked = tickMatch(match);
  const moved = ticked.events.find((event) => event.type === "move" && event.pieceId === blueId);
  if (!moved) fail("one running tick did not move blue:land: " + JSON.stringify(ticked.events));
  if (moved.x !== stepX || moved.y !== stepY) fail("move event is " + JSON.stringify(moved));
  if (blueLand.x !== stepX || blueLand.y !== stepY) fail("blue:land is at " + blueLand.x + "," + blueLand.y);
  if (blueLand.path.length !== 0) fail("blue:land kept a path after the last step: " + JSON.stringify(blueLand.path));

  // ---- refusals: unknown piece, wrong side, a sea piece, Y off the map ---------------
  const unknown = issueOrder(match, "blue", "blue:ghost", stepX, stepY);
  if (!unknown.error) fail("an unknown piece id was accepted");
  const wrongSide = issueOrder(match, "red", blueId, stepX, stepY);
  if (!wrongSide.error) fail("a piece of the other side was ordered by blue");
  // A sea piece is not a land order: since the lanes node it routes on the lane graph instead.
  // Either it gets a lane path or it refuses; it must never be walked as if it were on land.
  const seaOrder = issueOrder(match, "blue", blueSea.id, 0, 16);
  if (seaOrder.ok) {
    if (!Array.isArray(seaOrder.path) || !seaOrder.path.length) fail("a sea order returned an empty path");
    const end = seaOrder.path[seaOrder.path.length - 1];
    if (end.x !== 0 || end.y !== 16) fail("a sea order did not end at the destination: " + JSON.stringify(end));
  }
  const tooFarSouth = issueOrder(match, "blue", blueId, stepX, CELL_H);
  if (!tooFarSouth.error) fail("an order off the Y range (y=" + CELL_H + ") was accepted");
  const negative = issueOrder(match, "blue", blueId, stepX, -1);
  if (!negative.error) fail("an order off the Y range (y=-1) was accepted");

  // ---- an enemy-held cell is a target; a friendly-held cell is a plan-time refusal -----
  // Two player-like sides used to stand eight cells apart for a thousand rounds because the order
  // to close was refused as if it were a collision. An ENEMY cell is now accepted; the walk stops
  // one short (advance reports `blocked`), which is where combat happens. A FRIEND-held cell is
  // still refused by planOrder at its holder check (PM 6416, Manual p.10): units pass through
  // friends on the route but may not stop in the same space, so that refusal keeps refusing the
  // destination. It is pinned once, in order_wire's planted-mate leg - not here. (Named by symbol,
  // not by line: the line number moved twice - 323 -> 328 -> past both - and a stale anchor reads
  // as a different refusal.)
  // PB-633: plant the enemy on a free land cell a few east of the walker instead of assuming the
  // old two-piece opening's red:land cell at 183,25 - the measured 1986 army stands everywhere.
  const redLand = match.pieces.find((unit) => unit.side === "red" && unit.domain === "land");
  if (!redLand) fail("1986 has no red land piece");
  let heldX = -1;
  for (let d = 3; d < 24 && heldX < 0; d += 1) {
    const x = wrapX(blueLand.x + d);
    if (landPace(cellAt(x, blueLand.y)) !== 1) continue;
    if (occupied().has(x + "," + blueLand.y)) continue;
    heldX = x;
  }
  if (heldX < 0) fail("no free land cell east of the walker to plant the enemy on");
  redLand.x = heldX;
  redLand.y = blueLand.y;
  redLand.path = [];
  const held = issueOrder(match, "blue", blueId, heldX, blueLand.y);
  if (held.error) fail("an order onto the enemy's cell was refused: " + held.error);
  if (!Array.isArray(held.path) || !held.path.length) fail("an attack order returned no path");
  const blocked = blockedCells(match);
  if (!blocked.has(heldX + "," + blueLand.y) || !blocked.has(String(stepX) + "," + String(stepY))) {
    fail("blockedCells missed a held cell: " + JSON.stringify([...blocked]));
  }

  // ---- wasteland is refused ----------------------------------------------------------
  // A blast makes wasteland at runtime; this extract has none, so one plain cell is marked
  // refused for the length of the check and restored afterwards. move.mjs must read terrain
  // and refuse it, not merely trust a blacklist of piece ids.
  const wastelandX = 170;
  const wastelandY = 10;
  const wastelandIndex = wastelandY * CELL_W + wastelandX;
  if (board.cells[wastelandIndex] !== 8) fail("the probe cell is not plain: " + board.cells[wastelandIndex]);
  const saved = board.cells[wastelandIndex];
  let wasteland;
  try {
    board.cells[wastelandIndex] = 14;
    if (!isRefused(14)) fail("rules no longer refuses id 14");
    if (landPace(14) !== -1) fail("rules landPace(14) is " + landPace(14));
    wasteland = issueOrder(match, "blue", blueId, wastelandX, wastelandY);
  } finally {
    board.cells[wastelandIndex] = saved;
  }
  if (!wasteland.error) fail("a wasteland order was accepted");
  if (!/wasteland/i.test(String(wasteland.error))) fail("wasteland refusal reads: " + wasteland.error);

  // ---- slow ground takes more rounds, at whatever pace the rules give -----------------
  // The probe cell is derived from the extract rather than hardcoded: forest is NOT slow
  // ground any more (T-016 Q5 measured it at one beat, the same as plain), so the old
  // (166,8) forest coordinate now pins the wrong rule. Scan for a mountain cell whose west
  // neighbour is plain, and walk in from there.
  const slowMatch = openMatch("1986");
  // A pace-2 cell costs two rounds only for a one-cell-a-round walker; a tank's credit crosses it
  // in one, so the probe takes an infantry from the measured roster (PB-633).
  const walker = slowMatch.pieces.find((unit) => unit.side === "blue" && unit.domain === "land" && unit.kind === "infantry")
    || slowMatch.pieces.find((unit) => unit.side === "blue" && unit.domain === "land");
  if (!walker) fail("1986 has no blue land piece for the slow-ground probe");
  slowMatch.pieces = [walker];
  let slowX = -1;
  let slowY = -1;
  for (let y = 0; y < CELL_H && slowX < 0; y += 1) {
    for (let x = 1; x < CELL_W; x += 1) {
      if (terrainAt(x, y) === 10 && terrainAt(x - 1, y) === 8 && !isRefused(terrainAt(x - 1, y))) {
        slowX = x;
        slowY = y;
        break;
      }
    }
  }
  if (slowX < 0) fail("no mountain cell with a plain west neighbour in this extract");
  walker.x = slowX - 1;
  walker.y = slowY;
  walker.path = [];
  walker.pace = 1;
  const slowPace = landPace(terrainAt(slowX, slowY));
  if (slowPace < 2) fail("the probe neighbour is not slow ground: " + slowPace + " at " + slowX + "," + slowY);
  const slowOrder = issueOrder(slowMatch, "blue", walker.id, slowX, slowY);
  if (!slowOrder.ok) fail("a slow-ground step was refused: " + JSON.stringify(slowOrder));
  if (slowOrder.path.length !== 1) fail("slow path length " + slowOrder.path.length);
  if (slowOrder.path[0].pace !== slowPace) fail("slow step pace " + slowOrder.path[0].pace + " vs " + slowPace);
  slowMatch.clock = "running";
  // PB-670: no charge crosses on the first pass (the order write zeroes the meter and the pass is
  // the fill). A slow cell then costs what 0x1976 says - forest 30, jungle 60, polar 50 - so an
  // infantry needs several fills to afford it. Grade the crossing, not a round count.
  let slowPass = 0;
  while ((walker.x !== slowX || walker.y !== slowY) && slowPass < 6) {
    tickMatch(slowMatch);
    slowPass += 1;
  }
  if (walker.x !== slowX || walker.y !== slowY) fail("slow ground was never crossed: " + walker.x + "," + walker.y + " after " + slowPass + " passes");

  // ---- X wraps, Y does not -----------------------------------------------------------
  // The seam columns are ocean on this extract, so the wrap probe walks a transport cell
  // from x=319 to x=0 at the same row: one step, taken at the transport pace.
  const wrapMatch = openMatch("1986");
  const traveler = wrapMatch.pieces.find((unit) => unit.side === "blue" && unit.domain === "land");
  if (!traveler) fail("1986 has no blue land piece for the wrap probe");
  wrapMatch.pieces = [traveler];
  traveler.x = 319;
  traveler.y = 5;
  traveler.path = [];
  traveler.pace = 1;
  if (landPace(terrainAt(0, 5)) < 1) fail("the seam cell at 0,5 is refused");
  const wrapOrder = issueOrder(wrapMatch, "blue", traveler.id, 0, 5);
  if (!wrapOrder.ok) fail("a wrapping step was refused: " + JSON.stringify(wrapOrder));
  if (wrapOrder.path.length !== 1) fail("wrap path length " + wrapOrder.path.length + ": " + JSON.stringify(wrapOrder.path));
  if (wrapOrder.path[0].x !== 0 || wrapOrder.path[0].y !== 5) fail("wrap step is " + JSON.stringify(wrapOrder.path[0]));
  if (wrapX(320) !== 0 || wrapX(-1) !== CELL_W - 1) fail("wrapX does not wrap: " + wrapX(320) + "," + wrapX(-1));
  const eastward = issueOrder(wrapMatch, "blue", traveler.id, CELL_W, 5);
  if (!eastward.ok) fail("x=320 was refused instead of wrapping to x=0: " + JSON.stringify(eastward));
  if (eastward.path.length !== 1 || eastward.path[0].x !== 0 || eastward.path[0].y !== 5) {
    fail("x=320 did not wrap to cell 0,5: " + JSON.stringify(eastward.path));
  }
  const wrapMatch2 = openMatch("1986");
  const walker2 = wrapMatch2.pieces.find((unit) => unit.side === "blue" && unit.domain === "land");
  if (!walker2) fail("1986 has no blue land piece for the second wrap probe");
  wrapMatch2.pieces = [walker2];
  walker2.x = 319;
  walker2.y = 5;
  walker2.path = [];
  walker2.pace = 1;
  issueOrder(wrapMatch2, "blue", walker2.id, 0, 5);
  wrapMatch2.clock = "running";
  const rounds = Math.max(1, landPace(terrainAt(0, 5)));
  for (let i = 0; i < rounds; i++) tickMatch(wrapMatch2);
  if (walker2.x !== 0 || walker2.y !== 5) fail("the wrapping walk did not finish at 0,5: " + walker2.x + "," + walker2.y);

  // ---- a piece stops one short of another piece's cell -------------------------------
  const clash = openMatch("1986");
  const front = clash.pieces.find((unit) => unit.side === "blue" && unit.domain === "land");
  const wall = clash.pieces.find((unit) => unit.side === "red" && unit.domain === "land");
  if (!front || !wall) fail("1986 has no blue/red land pair for the clash probe");
  clash.pieces = [front, wall];
  front.x = 165;
  front.y = 8;
  front.path = [{ x: 166, y: 8, pace: 1 }];
  front.pace = 1;
  wall.x = 166;
  wall.y = 8;
  wall.path = [];
  const clashEvents = advance(clash);
  if (front.x !== 165 || front.y !== 8) fail("the walker shared the held cell: " + front.x + "," + front.y);
  // PB-097b (PM 8574 §2): an attack order onto an enemy-held cell COMPLETES as ENGAGE once the
  // walker is inside engage range. The path is cleared (nothing to retry) and the target is
  // recorded; the fight itself is combat.resolve's. The old arm kept the path, emitted a `blocked`
  // retry and re-attempted every round, which parked the unit one cell short for the whole match.
  const engaged = clashEvents.find((event) => event.type === "engage" && event.pieceId === blueId);
  if (!engaged) fail("contact on the ordered cell did not complete as ENGAGE: " + JSON.stringify(clashEvents));
  if (engaged.target !== wall.id || engaged.by !== wall.id) {
    fail("engage event names " + JSON.stringify(engaged.target) + " by " + JSON.stringify(engaged.by));
  }
  if (clashEvents.some((event) => event.type === "blocked" && event.pieceId === blueId)) {
    fail("an engaging walker still emitted a blocked retry: " + JSON.stringify(clashEvents));
  }
  if (front.path.length !== 0) fail("the walker kept a path after engaging: " + JSON.stringify(front.path));
  if (front.fighting !== wall.id) fail("the engaged walker recorded no target: " + JSON.stringify(front.fighting));
  if (Number(front.holdRounds || 0) !== 0) fail("an engaged walker still counts a hold: " + front.holdRounds);

  // ---- an empty roster is an error, not a crash --------------------------------------
  const empty = openMatch("2023");
  if (empty.pieces.length !== 0) fail("2023 opened with " + empty.pieces.length + " pieces");
  const noRoster = issueOrder(empty, "blue", "blue:land", 79, 44);
  if (!noRoster.error) fail("an order against an empty roster was accepted");
  if (advance(empty).length !== 0) fail("advance invented movement with no pieces");
}
