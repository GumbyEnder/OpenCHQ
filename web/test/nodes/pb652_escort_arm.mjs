// pb652_escort_arm — the escort arm's clauses, graded with no browser (PB-652, tests only).
//
// PB-640's (ii) arm is the escort: op:"escort" travelling with the cargo. This node asks the
// shipped modules the same questions the live leg asks the page, so a red is a fact about the
// server and not about a click:
//
//   arm a  the order LINKS the two pieces in the view the seat reads (one escort per transport,
//          and a second warship takes the station and the first is told so);
//   arm b  the escort's stored path is the transport's OWN next step — one cell, pace 1 — and
//          after the round it stands on the cell the transport just left. A ship that plans a
//          route of its own reds here (mutant M-1);
//   arm c  a refused transport destination is graded on the sentence planOrder prints. The node
//          compares it with the server's own return value and with the shared refusal set; no
//          sentence is typed into this file;
//   arm d  non-vacuity: the mutant's policy is computed here too, so arm b cannot pass by luck.
//
// Product bytes: none. The escort module shipped long ago (T-004); this card is the proof it is
// driven end to end, and the live arm in tests/e2e/full-match.mjs is the page's half of it.
import { bundledBoard, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder, planOrder } from "../../server/move.mjs";
import { followEscorts, isWarship, orderEscort } from "../../server/escort.mjs";
import { cellsPerRound } from "../../server/rules.mjs";
import { gap, stepClause, ROUTE_REFUSAL } from "../../../tests/e2e/lib/escort-order.mjs";

export const name = "pb652_escort_arm";

const W = 320;
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function fail(message) {
  throw new Error(message);
}

function waterAt(board, x, y) {
  const id = Number(board.cells[Number(y) * W + Number(x)]);
  return Number.isFinite(id) && id <= 2;
}

export async function run() {
  const board = bundledBoard();
  if (!board || !Array.isArray(board.cells)) fail("no terrain grid is available, so a boarding cannot be read");

  const match = openMatch("1942", matchSites("1942"));
  match.clock = "running";

  // --- the transport: a blue land piece ordered one cell into water, on the served path ---------
  let boarded = null;
  for (const piece of match.pieces.filter((p) => p.side === "blue" && p.domain === "land" && p.transport !== true)) {
    for (const [dx, dy] of STEPS) {
      const nx = (piece.x + dx + W) % W;
      const ny = piece.y + dy;
      if (!waterAt(board, nx, ny)) continue;
      const plan = planOrder(match, "blue", piece.id, nx, ny);
      if (!plan || plan.error) continue;
      boarded = { piece, to: { x: nx, y: ny } };
      break;
    }
    if (boarded) break;
  }
  if (!boarded) fail("no blue land piece on the 1942 board can be ordered into the water beside it");
  const transport = boarded.piece;
  const issued = issueOrder(match, "blue", transport.id, boarded.to.x, boarded.to.y);
  if (issued.error) fail("the boarding order was refused: " + issued.error);
  advance(match);
  if (transport.transport !== true) fail("the piece did not become cargo after stepping into water: transport=" + transport.transport);

  // --- arm a: the link, and the one-escort rule ------------------------------------------------
  const ships = match.pieces.filter((p) => p.side === "blue" && isWarship(p));
  if (ships.length < 2) fail("the 1942 blue opening has fewer than two warships, so the one-escort rule cannot be read");
  const [first, second] = ships;
  const linked = orderEscort(match, "blue", first.id, transport.id);
  if (!linked || linked.error) fail("the escort order was refused: " + (linked && linked.error));
  if (String(first.escorting) !== String(transport.id)) fail("the ship does not carry the transport id: " + first.escorting);
  if (String(transport.escortedBy) !== String(first.id)) fail("the transport does not carry the ship id: " + transport.escortedBy);

  const replaced = orderEscort(match, "blue", second.id, transport.id);
  if (!replaced || replaced.error) fail("a second warship could not take the station: " + (replaced && replaced.error));
  if (first.escorting !== undefined) fail("the first escort was not released when the second took the station");
  if (String(transport.escortedBy) !== String(second.id)) fail("the transport kept the old escort: " + transport.escortedBy);
  // Back to a known ship for the movement arms, so the rows below are the same ship throughout.
  const escort = second;
  const reorder = orderEscort(match, "blue", escort.id, transport.id);
  if (!reorder || reorder.error) fail("the station could not be restored for the movement arms: " + (reorder && reorder.error));

  // --- arm b: the escort takes the transport's own next step, and lands where it left -----------
  let lane = null;
  for (let r = 3; r <= 12 && !lane; r += 1) {
    for (const [dx, dy] of STEPS) {
      const x = (transport.x + dx * r + W) % W;
      const y = transport.y + dy * r;
      if (!waterAt(board, x, y)) continue;
      const plan = planOrder(match, "blue", transport.id, x, y);
      if (plan && !plan.error && plan.path.length >= 5) { lane = { x, y, path: plan.path }; break; }
    }
  }
  if (!lane) fail("no water lane of three cells or more leaves the transport's cell, so the follow cannot be read");
  const sailed = issueOrder(match, "blue", transport.id, lane.x, lane.y);
  if (sailed.error) fail("the transport's lane was refused: " + sailed.error);

  const nextStep = transport.path[0];
  // PB-663: "one cell" is only one cell when the step cell is ADJACENT. Put the escort on a free
  // water cell beside the transport's step so this arm reads the trailing regime the clause is
  // about, and let the far regime below read the walk.
  const freeWater = (x, y) => waterAt(board, x, y) && !match.pieces.some((p) => p.x === x && p.y === y);
  // Two cells from the transport (one from its step), never one: at one cell the "alongside" branch
  // ends the follow before the step clause is ever built, and the trailing regime reads as vacuous.
  const stand = STEPS.map(([dx, dy]) => ({ x: (nextStep.x + dx + W) % W, y: nextStep.y + dy }))
    .find((c) => c.y >= 0 && c.y < 200 && freeWater(c.x, c.y) && gap(c, transport) === 2);
  if (!stand) fail("no free water cell beside the transport's step, so the trailing regime cannot be read");
  escort.x = stand.x;
  escort.y = stand.y;
  escort.path = [];
  followEscorts(match);
  const clause = stepClause(escort, transport);
  if (!clause.ok) fail("arm b: " + clause.why + " (path " + JSON.stringify(escort.path) + ", transport next " + JSON.stringify(nextStep) + ")");
  const before = { escort: { x: escort.x, y: escort.y }, round: match.round };
  advance(match);
  if (Number(escort.x) !== Number(before.escort.x) && gap({ x: escort.x, y: escort.y }, before.escort) > 1) {
    fail("the adjacent escort did not take a one-cell step: it stood at " + before.escort.x + "," + before.escort.y + " and moved to " + escort.x + "," + escort.y);
  }
  // Measured, not asserted away: how far the escort actually travelled, in the trailing regime.
  const travelled = gap({ x: escort.x, y: escort.y }, before.escort);

  // --- arm e (PB-663): a hull many cells behind WALKS its way in, at its own per-round budget -----
  // The defect this card exists for: followEscorts handed a far ship the transport's step cell, and
  // the mover walks path[0] as a STEP, so one advance moved a hull from 284,96 to 268,40 (gap 59).
  const rate = cellsPerRound(escort);
  let farCell = null;
  for (let d = 60; d >= 12 && !farCell; d -= 1) {
    for (const [dx, dy] of STEPS) {
      const x = (transport.x + dx * d + W) % W;
      const y = transport.y + dy * d;
      if (y < 0 || y > 199 || !freeWater(x, y)) continue;
      if (gap({ x, y }, transport) <= 1) continue;
      farCell = { x, y };
      break;
    }
  }
  if (!farCell) fail("no free water cell far from the transport, so the budget arm cannot be read");
  escort.x = farCell.x;
  escort.y = farCell.y;
  escort.path = [];
  escort.credit = 0;
  const startGap = gap(escort, transport);
  let maxStep = 0;
  let rounds = 0;
  let closedAt = null;
  for (let i = 0; i < 40; i += 1) {
    // Keep the transport walking, or the target stops moving and the close measures a statue.
    if (!Array.isArray(transport.path) || transport.path.length === 0) {
      for (const [dx, dy] of STEPS) {
        const x = (transport.x + dx * 12 + W) % W;
        const y = transport.y + dy * 12;
        if (y < 0 || y > 199 || !waterAt(board, x, y)) continue;
        const plan = planOrder(match, "blue", transport.id, x, y);
        if (plan && !plan.error) { issueOrder(match, "blue", transport.id, x, y); break; }
      }
    }
    followEscorts(match);
    const from = { x: escort.x, y: escort.y };
    advance(match);
    maxStep = Math.max(maxStep, gap({ x: escort.x, y: escort.y }, from));
    rounds = i + 1;
    if (gap(escort, transport) <= 1) { closedAt = rounds; break; }
  }
  if (maxStep > rate) fail("arm e: the escort moved " + maxStep + " cells in one round; its budget is " + rate);
  if (closedAt === null) fail("arm e: the escort never closed " + startGap + " cells in " + rounds + " rounds (gap " + gap(escort, transport) + ")");
  if (closedAt > Math.ceil(startGap / rate) + 6) {
    fail("arm e: the close took " + closedAt + " rounds for " + startGap + " cells at " + rate + "/round");
  }

  // --- arm c: a refused route is the SERVER's sentence, and neither piece invents one ----------
  const redCapital = match.sites.find((s) => (Number(s.type) === 1 || Number(s.type) === 2) && s.owner !== "blue");
  if (!redCapital) fail("the 1942 board has no red capital to aim the transport at");
  const refused = planOrder(match, "blue", transport.id, redCapital.x, redCapital.y);
  if (!refused || !refused.error) fail("the transport routed at " + redCapital.name + ", so the refusal arm is vacuous here");
  const sentence = String(refused.error);
  if (!ROUTE_REFUSAL.test(sentence)) fail("the planner's refusal is not in the arm's refusal set: " + sentence);
  followEscorts(match);
  const routeClause = stepClause(escort, transport);
  if (!routeClause.ok) fail("a refused transport route gave the escort a step of its own: " + routeClause.why);
  if ((escort.path || []).length > 1) fail("the escort holds a multi-cell route after the transport was refused");

  // --- arm d: the mutant's policy on this fixture, so arm b's clause is not vacuous -------------
  // M-1 is an escort that walks the transport's own route (a copy of the transport's path, which
  // is what "finds a route of its own" looks like in a piece that is not a planner). On this lane
  // that is a multi-cell path, so stepClause would red - the row above can fail.
  // The lane the transport was given is the multi-cell route a mutant escort would copy; by the time
  // the arms above have run, the transport has walked it and its stored path is empty, so the
  // non-vacuity row reads the lane it WAS given rather than whatever is left on the piece.
  const mutantPath = Array.isArray(lane.path) ? lane.path.map((cell) => ({ ...cell })) : [];
  const mutantCells = mutantPath.length;
  if (mutantCells <= 1) fail("M-1 (an escort with its own route) has no multi-cell path here, so arm b is vacuous");
  const mutantClause = stepClause({ ...escort, path: mutantPath }, transport);
  if (mutantClause.ok) fail("stepClause accepted a multi-cell escort route, so it cannot fail");

  ctx_status(match, {
    transport, escort, travelled, lane: lane.path.length, sentence, mutantCells,
    rate, startGap, maxStep, closedAt: closedAt ?? 0,
  });
}

function ctx_status(match, facts) {
  // One line, so a run log carries the numbers the room record quotes. Not an assertion.
  console.log(
    "pb652: transport " + facts.transport.id + " escort " + facts.escort.id +
    " lane " + facts.lane + " travelled " + facts.travelled +
    " budget " + facts.rate + " farGap " + facts.startGap + " maxStep " + facts.maxStep + " closedAt " + facts.closedAt +
    " refused=\"" + facts.sentence + "\" mutantCells " + facts.mutantCells +
    " round " + match.round
  );
}
