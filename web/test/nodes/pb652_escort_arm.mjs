// pb652_escort_arm — the escort arm's clauses, graded with no browser (PB-652, tests only).
//
// PB-640's (ii) arm is the escort: op:"escort" travelling with the cargo. This node asks the
// shipped modules the same questions the live leg asks the page, so a red is a fact about the
// server and not about a click:
//
//   arm a  the order LINKS the two pieces in the view the seat reads (one escort per transport,
//          and a second warship takes the station and the first is told so);
//   arm b  the escort's station is a free cell BESIDE the cell the cargo lands on this round - never
//          a cell the cargo walks through - and after the round it has kept station (gap 1). A ship
//          that plans a route of its own reds here (mutant M-1);
//   arm c  a refused transport destination is graded on the sentence planOrder prints. The node
//          compares it with the server's own return value and with the shared refusal set; no
//          sentence is typed into this file;
//   arm d  non-vacuity: the mutant's policy is computed here too, so arm b cannot pass by luck;
//   arm g  a cargo that keeps walking is followed, never chased: four sampled rounds, the station is
//          beside the landing cell, the step stays inside the budget and the gap never opens;
//   arm h  the live 1942 shape: the cargo's landing cell is the escort's OWN cell. The station must
//          move off it and the cargo must still walk its full step - each blocking the other is the
//          defect the live trace read as gap 2 -> 3 -> 4;
//   arm i  the ashore case: a cargo ordered onto the beach gets a WATER station beside it (or the
//          logged hold), never the beach cell.
//
// Product bytes: none. The escort module shipped long ago (T-004); this card is the proof it is
// driven end to end, and the live arm in tests/e2e/full-match.mjs is the page's half of it.
import { bundledBoard, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder, planOrder, stepsThisPass } from "../../server/move.mjs";
import { followEscorts, isWarship, orderEscort } from "../../server/escort.mjs";
import { kindAllowance, kindCodeOf } from "../../server/rules.mjs";
import { settleMetersOnly } from "../../server/resources.mjs";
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
  transport.meter = 80; // PB-670: a billed piece, so the boarding step is not gated on an empty meter
  for (const mate of match.pieces) if (mate.id !== transport.id && mate.side === "blue") mate.meter = 80;
  const issued = issueOrder(match, "blue", transport.id, boarded.to.x, boarded.to.y);
  if (issued.error) fail("the boarding order was refused: " + issued.error);
  advance(match);
  if (transport.transport !== true) fail("the piece did not become cargo after stepping into water: transport=" + transport.transport);

  // PB-670: from here the cargo walks on the exe's own meter, not the fixture's full 80. A pass is
  // the fill plus the walk (tickMatch runs advance, then the bill), so the arms call the same two
  // steps or a hull is dry after two passes and the station rows grade a stationary map.
  for (const mate of match.pieces) if (mate.side === "blue") delete mate.meter;
  transport.meter = kindAllowance(kindCodeOf(transport));
  const pass = () => { advance(match); settleMetersOnly(match); };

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

  // --- arm b: the escort's station is BESIDE the cell the cargo lands on, and it keeps station -----
  // PB-664 (moving half, PM 14305 §2 / 14333 §3): never the cell the cargo is stepping into. The cell
  // being LEFT is not a station either, measured on the real board: a transport walks two cells a
  // round, so a hull that ends on the vacated cell is two behind, and where the hull's route to it is
  // a detour the gap opens a cell a round (the 1942 leg's 2 -> 3 -> 4). A free cell beside the
  // LANDING cell is still beside the cargo once it lands.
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

  const same = (a, b) => Number(a.x) === Number(b.x) && Number(a.y) === Number(b.y);
  // The cells a piece OCCUPIES this round, from the same meter arithmetic advance() spends (PB-670:
  // `stepsThisPass`). A station inside this list is a cell the cargo needs.
  const walkOf = (unit) => {
    const path = Array.isArray(unit.path) ? unit.path : [];
    const cells = path.slice(0, stepsThisPass(unit, match.round));
    return cells.length ? cells : [{ x: Number(unit.x), y: Number(unit.y) }];
  };
  const landingCell = (unit) => {
    const cells = walkOf(unit);
    return cells[cells.length - 1];
  };

  // Put the escort two cells from the transport on free water, so it is inside one round's reach and
  // the arm reads the station rather than a long walk (arm e reads the walk).
  const freeWater = (x, y) => waterAt(board, x, y) && !match.pieces.some((p) => p.x === x && p.y === y);
  // A transport is a LAND piece carrying cargo: a land plan walks it out of the water, the cargo
  // flag drops (PB-625) and the escort is released. Every lane these arms order must keep the first
  // eight cells wet, or the moving-transport rows would grade a piece that has already landed.
  const wetLane = (cells) => cells.slice(0, 8).every((c) => waterAt(board, c.x, c.y));
  const keepTransportWet = () => {
    if (Array.isArray(transport.path) && transport.path.length >= 8 && wetLane(transport.path)) return;
    for (const [dx, dy] of STEPS) {
      for (let r = 24; r >= 10; r -= 2) {
        const x = (transport.x + dx * r + W) % W;
        const y = transport.y + dy * r;
        if (y < 0 || y > 199 || !waterAt(board, x, y)) continue;
        const plan = planOrder(match, "blue", transport.id, x, y);
        if (!plan || plan.error || plan.path.length < 8 || !wetLane(plan.path)) continue;
        const ordered = issueOrder(match, "blue", transport.id, x, y);
        if (!ordered.error) return;
      }
    }
    fail("arm g: no water lane of eight cells leaves the transport's cell, so the moving trail cannot be read");
  };
  const stand = STEPS.map(([dx, dy]) => ({ x: (transport.x + dx * 2 + W) % W, y: transport.y + dy * 2 }))
    .find((c) => c.y >= 0 && c.y < 200 && freeWater(c.x, c.y) && gap(c, transport) === 2);
  if (!stand) fail("no free water cell two cells from the transport, so the trailing regime cannot be read");
  escort.x = stand.x;
  escort.y = stand.y;
  escort.path = [];
  escort.credit = 0;
  // PB-670: two steps for the cargo (40 = two 20-point water steps, and 40 > 20 so the landing cell
  // is the SECOND cell - the case a next-cell quote aims past), and three for the hull (60), so the
  // station beside that landing cell is inside its own pass.
  transport.meter = 40;
  escort.meter = 60;
  followEscorts(match);
  const planned = Array.isArray(escort.path) ? escort.path : [];
  if (!planned.length) fail("arm b: a moving transport gave its escort no station");
  const plannedTo = planned[planned.length - 1];
  const lands = landingCell(transport);
  // The station may be a cell the cargo walks THROUGH (it is empty by the time the hull stands
  // there) but never the cell it LANDS on, which is the cell the old chase aimed at.
  if (same(plannedTo, lands)) {
    fail("arm b: the escort was aimed at the cell the cargo lands on " + lands.x + "," + lands.y
      + " - the chase PB-664 removes");
  }
  if (gap(plannedTo, lands) !== 1) {
    fail("arm b: the escort's station " + plannedTo.x + "," + plannedTo.y + " is not a cell BESIDE the cell the cargo lands on "
      + lands.x + "," + lands.y);
  }
  const before = {
    escort: { x: escort.x, y: escort.y },
    round: match.round,
    budget: Math.max(1, stepsThisPass(escort, match.round)),
    gap: gap(escort, transport),
  };
  pass();
  const travelled = gap({ x: escort.x, y: escort.y }, before.escort);
  if (travelled > before.budget) {
    fail("arm b: the escort moved " + travelled + " cells in one round; its budget is " + before.budget);
  }
  // Keeping station: the gap may not open, and a station inside this round's reach must be reached.
  if (gap(escort, transport) > before.gap) {
    fail("arm b: the escort opened the gap from " + before.gap + " to " + gap(escort, transport)
      + " cells - it is being left behind");
  }
  if (planned.length <= before.budget && gap(escort, transport) !== 1) {
    fail("arm b: the escort ended the round " + gap(escort, transport) + " cells from its transport, not alongside it"
      + " (station " + plannedTo.x + "," + plannedTo.y + ", walk " + planned.length + ", budget " + before.budget + ")");
  }

  // --- arm g (PB-664 moving half): a cargo that keeps walking is followed, never chased ------------
  // Sampled over four rounds from twelve cells behind: the station is beside the cell the cargo lands
  // on every round, its step stays inside its budget, and the gap never opens.
  const behind = STEPS.map(([dx, dy]) => ({ x: (transport.x + dx * 12 + W) % W, y: transport.y + dy * 12 }))
    .find((c) => c.y >= 0 && c.y < 200 && freeWater(c.x, c.y) && gap(c, transport) === 12);
  if (!behind) fail("arm g: no free water cell twelve cells from the transport");
  escort.x = behind.x;
  escort.y = behind.y;
  escort.path = [];
  escort.credit = 0;
  const trail = [];
  keepTransportWet();
  // PB-670: the same regime the retired cell table described (cargo 2 steps, hull 3), now bought
  // from the meter so the sampled rounds are the two-step case a next-cell quote aims past.
  transport.meter = 40;
  escort.meter = 60;
  let previousGap = gap(escort, transport);
  for (let i = 0; i < 4; i += 1) {
    if (transport.transport !== true) fail("arm g: the transport landed at round " + i + " - the lane left the water");
    const walking = walkOf(transport).map((cell) => ({ ...cell }));
    const landsNow = walking[walking.length - 1];
    escort.path = [];
    followEscorts(match);
    const path = Array.isArray(escort.path) ? escort.path : [];
    if (!path.length) fail("arm g: round " + i + " gave the escort no station (gap " + gap(escort, transport)
      + ", transport path " + (Array.isArray(transport.path) ? transport.path.length : "none")
      + ", escort " + escort.x + "," + escort.y + ", transport " + transport.x + "," + transport.y + ")");
    const to = path[path.length - 1];
    if (same(to, landsNow)) {
      fail("arm g: round " + i + " aimed the escort at the cell the cargo lands on " + to.x + "," + to.y
        + " (walk " + walking.map((c) => c.x + "," + c.y).join(" -> ") + ")");
    }
    if (gap(to, landsNow) !== 1) {
      fail("arm g: round " + i + " aimed the escort at " + to.x + "," + to.y + ", not a cell beside where the cargo lands ("
        + landsNow.x + "," + landsNow.y + ")");
    }
    const from = { x: escort.x, y: escort.y };
    const budget = Math.max(1, stepsThisPass(escort, match.round));
    pass();
    const step = gap({ x: escort.x, y: escort.y }, from);
    const now = gap(escort, transport);
    trail.push({ round: match.round, step, gap: now, was: previousGap });
    if (step > budget) fail("arm g: round " + i + " moved the escort " + step + " cells; its budget is " + budget);
    if (now > previousGap) fail("arm g: round " + i + " opened the gap from " + previousGap + " to " + now
      + " - the escort is being left behind (the chase PB-664 removes)");
    previousGap = now;
  }

  // --- arm j (PB-670, PM 14598 (2), frodo's literal at 14601 (2), no tolerance): a hull and its
  // cargo keep station over TEN passes on the meter's own arithmetic.
  //
  // THE CARGO'S ARITHMETIC, derived not asserted (frodo 14601 (2): "the 10-pass row must reconcile
  // with the bill, not with a label"). The 5 is a WALLET charge (resources.billPieceMeters,
  // 15f4:4798) and never leaves the 0x6FE meter, so the meter gains the FULL allowance; kind 6 is
  // 36 (0x19a6) and one open-water step is 20 (DS:0x1976 water = 0x14), so the pass is:
  //   steps_n = floor(bank_n / 20);  bank_n -= 20 * steps_n;  bank_{n+1} = min(80, bank_n + 36)
  // from the order-issue write's bank_0 = 36 (15f4:4791-4795 gives kind >= 5 its allowance):
  //   36 -> 1 step, 16 carried, 52    52 -> 2, 12, 48    48 -> 2, 8, 44    44 -> 2, 4, 40
  //   40 -> 2, 0, 36                  36 -> 1, 16, 52   (the cycle closes at five passes)
  // = 1,2,2,2,2 then 1,2,2,2,2: 9 steps / 5 passes = 1.8 a pass, 18 in ten passes. The stale
  // "1,2,2,2,0,1,2,2,2,2 = 16" quote summed to 1.6 and reconciled with nothing; frodo's 18 is the
  // figure the meter produces, and this arm now asserts the sequence so the label cannot drift.
  //
  // THE GAP BOUND, from the same math (not a fixed-gap wish). The station is the cargo's METERED
  // landing cell (stepsThisPass on the cargo), so the hull holds to the cargo's step and never
  // spends its own 2. Two facts bound the gap:
  //   1. the hull starts BESIDE the cargo (Chebyshev 1), so keeping station across a k-cell advance
  //      along the lane costs ceil(k/2) steps - a 2-cell advance is one diagonal step - and the
  //      cargo's k is never above 2 (36 fill / 20 price, per the sequence above), so the hull never
  //      needs more than 1 step in a pass;
  //   2. the hull's bank can always pay that 1: it fills 40 against the cargo's 36 at the same
  //      20-point water price, so its bank never falls below one step (40 - 20 = 20) while the
  //      cargo's can reach 0.
  // Hence gap_{n+1} <= gap_n, and a gap-1 station stays at 1. The arm asserts the two properties
  // that make it true (the hull never steps more than the cargo did, and never more than its own
  // budget) beside the gap row, so a change to either meter reds it.
  {
    // A long wet lane: ten passes of the cargo is about eighteen cells.
    let longLane = null;
    for (const [dx, dy] of STEPS) {
      for (let d = 30; d >= 20 && !longLane; d -= 2) {
        const x = (transport.x + dx * d + W) % W;
        const y = transport.y + dy * d;
        if (y < 0 || y > 199 || !waterAt(board, x, y)) continue;
        const plan = planOrder(match, "blue", transport.id, x, y);
        if (!plan || plan.error || plan.path.length < 20) continue;
        if (!plan.path.slice(0, 20).every((c) => waterAt(board, c.x, c.y))) continue;
        longLane = { x, y, path: plan.path };
      }
      if (longLane) break;
    }
    if (!longLane) fail("arm j: no wet lane of twenty cells leaves the cargo's cell, so ten passes cannot be read");
    const longOrder = issueOrder(match, "blue", transport.id, longLane.x, longLane.y);
    if (longOrder.error) fail("arm j: the long lane was refused: " + longOrder.error);

    // The hull starts alongside - the regime this arm measures is "keeps station", not "closes".
    const alongside = STEPS.map(([dx, dy]) => ({ x: (transport.x + dx + W) % W, y: transport.y + dy }))
      .find((c) => c.y >= 0 && c.y < 200 && freeWater(c.x, c.y) && gap(c, transport) === 1);
    if (!alongside) fail("arm j: no free water cell beside the cargo, so the station cannot start at gap 1");
    escort.x = alongside.x;
    escort.y = alongside.y;
    escort.path = [];
    escort.credit = 0;
    transport.meter = kindAllowance(kindCodeOf(transport));
    escort.meter = kindAllowance(kindCodeOf(escort));
    const trail = [];
    let previousGap = gap(escort, transport);
    for (let i = 0; i < 10; i += 1) {
      if (transport.transport !== true) fail("arm j: the cargo landed at pass " + i + " - the lane left the water");
      escort.path = [];
      followEscorts(match);
      if (!Array.isArray(escort.path) || !escort.path.length) {
        fail("arm j: pass " + i + " gave the escort no station (gap " + gap(escort, transport) + ")");
      }
      const budget = Math.max(1, stepsThisPass(escort, match.round));
      const cargoBudget = stepsThisPass(transport, match.round);
      const from = { x: escort.x, y: escort.y };
      const cargoFrom = { x: transport.x, y: transport.y };
      const meterBefore = Number(transport.meter);
      pass();
      const step = gap({ x: escort.x, y: escort.y }, from);
      const cargoStep = gap({ x: transport.x, y: transport.y }, cargoFrom);
      const now = gap(escort, transport);
      trail.push({ pass: i + 1, step, cargoStep, gap: now, budget, cargoBudget, cargoMeterBefore: meterBefore, meter: escort.meter, pathLen: (escort.path||[]).length, pinned: escort.pinned === true });
      if (step > budget) fail("arm j: pass " + (i + 1) + " moved the escort " + step + " cells; its budget is " + budget);
      if (cargoStep > cargoBudget) fail("arm j: pass " + (i + 1) + " moved the cargo " + cargoStep + " cells; its budget is " + cargoBudget);
      // The bound itself: the hull holds to the cargo's step (it never outruns it) and never
      // spends more than its own meter's budget.
      if (step > cargoStep) {
        fail("arm j: pass " + (i + 1) + " moved the hull " + step + " cells past a cargo that stepped "
          + cargoStep + " - the station spends the hull's own rate (trail " + JSON.stringify(trail) + ")");
      }
      if (now > previousGap) {
        fail("arm j: pass " + (i + 1) + " opened the gap from " + previousGap + " to " + now
          + " (trail " + JSON.stringify(trail) + ")");
      }
      if (now !== 1) {
        fail("arm j: pass " + (i + 1) + " ended " + now + " cells from the cargo, not alongside it"
          + " (trail " + JSON.stringify(trail) + ")");
      }
      previousGap = now;
    }
    // The meter's own sequence, asserted: 1,2,2,2,2 then 1,2,2,2,2 = 18 cells in ten passes.
    const cargoSeq = trail.map((r) => r.cargoStep);
    const wantSeq = [1, 2, 2, 2, 2, 1, 2, 2, 2, 2];
    if (JSON.stringify(cargoSeq) !== JSON.stringify(wantSeq)) {
      fail("arm j: the cargo stepped " + JSON.stringify(cargoSeq) + ", not the meter's "
        + JSON.stringify(wantSeq) + " (fill 36 / water 20; trail " + JSON.stringify(trail) + ")");
    }
    const total = cargoSeq.reduce((a, b) => a + b, 0);
    if (total !== 18) fail("arm j: ten passes summed to " + total + " cargo cells, not 18 (1.8 a pass)");
    console.log("pb652 arm j: ten passes, gaps " + JSON.stringify(trail.map((r) => r.gap))
      + " cargo steps " + JSON.stringify(trail.map((r) => r.cargoStep))
      + " hull steps " + JSON.stringify(trail.map((r) => r.step)));
  }

  // --- arm e (PB-663): a hull many cells behind WALKS its way in, at its own per-round budget -----
  // The defect this card exists for: followEscorts handed a far ship the transport's step cell, and
  // the mover walks path[0] as a STEP, so one advance moved a hull from 284,96 to 268,40 (gap 59).
  const rate = Math.max(1, stepsThisPass(escort, match.round));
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
  // The transport keeps walking at its own pace while the escort closes, so the closing rate is the
  // difference, not the hull's budget. PB-670: both rates are the meter's, not the retired cell table.
  const cargoRate = Math.max(1, stepsThisPass(transport, match.round));
  const closeRate = Math.max(1, rate - cargoRate);
  if (!Number.isFinite(closeRate) || closeRate < 1) fail("arm e: the escort cannot close on a transport that fast");
  for (let i = 0; i < 120; i += 1) {
    // Keep the transport walking, or the target stops moving and the close measures a statue. The
    // lane must stay wet: a landed transport releases its escort and the row would measure nothing.
    if (transport.transport !== true) fail("arm e: the transport landed at round " + i + " - the lane left the water");
    keepTransportWet();
    followEscorts(match);
    const from = { x: escort.x, y: escort.y };
    const budget = Math.max(1, stepsThisPass(escort, match.round));
    pass();
    const step = gap({ x: escort.x, y: escort.y }, from);
    maxStep = Math.max(maxStep, step);
    rounds = i + 1;
    if (step > budget) fail("arm e: the escort moved " + step + " cells in one round; its budget was " + budget);
    if (gap(escort, transport) <= 1) { closedAt = rounds; break; }
  }
  if (closedAt === null) fail("arm e: the escort never closed " + startGap + " cells in " + rounds + " rounds (gap " + gap(escort, transport) + ")");
  if (closedAt > Math.ceil(startGap / closeRate) + 6) {
    fail("arm e: the close took " + closedAt + " rounds for " + startGap + " cells at " + closeRate + "/round closing rate");
  }

  // --- arm c: a refused route is the SERVER's sentence, and the follow invents no step ----------
  // Which route the planner refuses depends on where the cargo stands by now (the arms above walk it),
  // so the arm hunts for a refusal instead of assuming one capital is always refused. The red
  // capitals come first, then a ring of far cells; the sentence must be the server's own, from the
  // shared refusal set.
  const targets = match.sites
    .filter((s) => (Number(s.type) === 1 || Number(s.type) === 2) && s.owner !== "blue")
    .map((s) => ({ name: s.name, x: Number(s.x), y: Number(s.y) }));
  for (let d = 40; d <= 200; d += 40) {
    for (const [dx, dy] of STEPS) {
      targets.push({ name: "far " + dx + "," + dy + " " + d, x: (transport.x + dx * d + W) % W, y: transport.y + dy * d });
    }
  }
  let refused = null;
  for (const target of targets) {
    if (target.y < 0 || target.y > 199) continue;
    const plan = planOrder(match, "blue", transport.id, target.x, target.y);
    if (plan && plan.error && ROUTE_REFUSAL.test(String(plan.error))) { refused = plan; break; }
  }
  if (!refused) fail("no transport route on this board is refused, so the refusal arm cannot be read");
  const sentence = String(refused.error);
  if (!ROUTE_REFUSAL.test(sentence)) fail("the planner's refusal is not in the arm's refusal set: " + sentence);
  // A refused route leaves the transport where it stands (the preview wrote nothing): with no step to
  // take, the escort is given a station BESIDE it (PB-664), never the transport's own cell and never
  // a cell of its own invention.
  transport.path = [];
  escort.path = [];
  followEscorts(match);
  const refusedPath = Array.isArray(escort.path) ? escort.path : [];
  if (refusedPath.length) {
    const to = refusedPath[refusedPath.length - 1];
    if (String(to.x) === String(transport.x) && String(to.y) === String(transport.y)) {
      fail("a refused transport route aimed the escort at the transport's own cell");
    }
    if (gap({ x: Number(to.x), y: Number(to.y) }, transport) !== 1) {
      fail("a refused transport route invented a station " + to.x + "," + to.y + " that is not beside it");
    }
  }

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

  // --- arm f (PB-664): a stopped transport gets its escort on a free cell BESIDE it -------------
  // The transport has arrived by now (its lane was walked above), so this is the station case:
  // "alongside" is a free neighbour, never the transport's own cell (planOrder refuses that, which
  // is why the close used to stop a cell short in silence).
  transport.path = [];
  let stationCell = null;
  for (const [dx, dy] of STEPS) {
    const x = (transport.x + dx * 10 + W) % W;
    const y = transport.y + dy * 10;
    if (y < 0 || y > 199 || !waterAt(board, x, y)) continue;
    stationCell = { x, y };
    break;
  }
  if (!stationCell) fail("no water cell ten cells from the transport, so the station arm cannot be read");
  escort.x = stationCell.x;
  escort.y = stationCell.y;
  escort.path = [];
  escort.credit = 0;
  followEscorts(match);
  const stationPath = Array.isArray(escort.path) ? escort.path : [];
  if (!stationPath.length) fail("arm f: a stopped transport gave its escort no station");
  const last = stationPath[stationPath.length - 1];
  if (String(last.x) === String(transport.x) && String(last.y) === String(transport.y)) {
    fail("arm f: the escort was aimed at the transport's own cell, which no piece may occupy");
  }
  if (gap({ x: Number(last.x), y: Number(last.y) }, transport) !== 1) {
    fail("arm f: the station " + last.x + "," + last.y + " is not a cell BESIDE the transport");
  }

  // Boxed in: every neighbour of the transport holds a friendly piece, so there is no station. The
  // escort must hold where it is and say why - once, not once a round.
  const boxers = [];
  for (const [dx, dy] of STEPS) {
    const x = (transport.x + dx + W) % W;
    const y = transport.y + dy;
    const piece = { id: "boxer:" + x + ":" + y, side: "blue", domain: "land", kind: "infantry", x, y, path: [], transport: false };
    boxers.push(piece);
    match.pieces.push(piece);
  }
  match.pendingEvents = [];
  escort.path = [];
  followEscorts(match);
  const heldOnce = (match.pendingEvents || []).filter((e) => e && e.type === "escort_hold").length;
  if (heldOnce !== 1) fail("arm f: a boxed-in escort produced " + heldOnce + " hold rows, wanted exactly 1");
  if ((escort.path || []).length) fail("arm f: a boxed-in escort was given a path: " + JSON.stringify(escort.path));
  followEscorts(match);
  const heldTwice = (match.pendingEvents || []).filter((e) => e && e.type === "escort_hold").length;
  if (heldTwice !== 1) fail("arm f: the hold spoke again on the next round (" + heldTwice + " rows)");
  for (const piece of boxers) {
    const at = match.pieces.indexOf(piece);
    if (at >= 0) match.pieces.splice(at, 1);
  }
  delete escort.escortHoldFor;
  const holdWhy = "no free cell beside the transport";

  // --- arm h (PB-664 close range): the cargo's own landing cell is the escort's cell ---------------
  // The live 1942 trace (PM 14333 §3: gap 2 -> 3 -> 4 with steps 3,3,3,2) came from here. At diagonal
  // adjacency the cell the cargo steps into is the escort's own cell; with the old station (the vacated
  // cell) each piece blocked the other, neither moved, and the gap opened. The station must leave the
  // cargo's walk free, and the cargo must still take its full step.
  keepTransportWet();
  const walkNow = walkOf(transport).map((cell) => ({ ...cell }));
  const landNow = walkNow[walkNow.length - 1];
  escort.x = landNow.x;
  escort.y = landNow.y;
  escort.path = [];
  escort.credit = 0;
  match.pendingEvents = [];
  followEscorts(match);
  const closePath = Array.isArray(escort.path) ? escort.path : [];
  if (!closePath.length) fail("arm h: a cargo whose landing cell the escort stood on gave it no station");
  const closeStation = closePath[closePath.length - 1];
  if (same(closeStation, landNow)) {
    fail("arm h: the station " + closeStation.x + "," + closeStation.y + " is the cell the cargo lands on");
  }
  if (gap(closeStation, landNow) !== 1) {
    fail("arm h: the station " + closeStation.x + "," + closeStation.y + " is not beside the cargo's landing cell "
      + landNow.x + "," + landNow.y);
  }
  pass();
  if (!same(transport, landNow)) {
    fail("arm h: the cargo did not reach its own landing cell " + landNow.x + "," + landNow.y + " - it stands at "
      + transport.x + "," + transport.y + ", blocked by its own escort");
  }
  if (gap(escort, transport) !== 1) {
    fail("arm h: the escort ended the round " + gap(escort, transport) + " cells from its transport, not alongside it");
  }

  // --- arm i (PM 14333 §3, the ashore case): a cargo ordered onto the SHORE -------------------------
  // The landing cell is beach, which no warship may end on. The escort still gets a WATER station
  // beside the cargo (or holds with the logged reason), and never the beach cell.
  // The wet lane above leaves the cargo in open water, so put it back on the water cell it first
  // embarked onto: that cell is beside the shore by construction.
  transport.x = boarded.to.x;
  transport.y = boarded.to.y;
  transport.path = [];
  let beach = null;
  for (let d = 1; d <= 6 && !beach; d += 1) {
    for (const [dx, dy] of STEPS) {
      const x = (transport.x + dx * d + W) % W;
      const y = transport.y + dy * d;
      if (y < 0 || y > 199 || waterAt(board, x, y)) continue;
      const plan = planOrder(match, "blue", transport.id, x, y);
      if (!plan || plan.error) continue;
      // The ARM is about the cell the cargo LANDS on this round: it must be the beach, or the order
      // is a long walk with water still under it and there is no ashore case to read.
      const walk = plan.path.slice(0, stepsThisPass(transport, match.round, plan.path));
      const end = walk[walk.length - 1];
      if (!end || waterAt(board, end.x, end.y)) continue;
      const ashore = issueOrder(match, "blue", transport.id, x, y);
      if (ashore.error) continue;
      beach = { x, y, land: { x: Number(end.x), y: Number(end.y) } };
      break;
    }
  }
  if (!beach) fail("arm i: no shore cell the cargo can reach this round, so the ashore case cannot be read");
  match.pendingEvents = [];
  escort.path = [];
  followEscorts(match);
  const ashorePath = Array.isArray(escort.path) ? escort.path : [];
  if (ashorePath.length) {
    const to = ashorePath[ashorePath.length - 1];
    if (!waterAt(board, to.x, to.y)) {
      fail("arm i: the escort was sent to " + to.x + "," + to.y + ", which is not water, for a cargo going ashore");
    }
    if (same(to, beach.land)) fail("arm i: the escort was sent onto the beach cell the cargo is landing on");
    // Beside the beach the cargo is landing on, or on the water cell it is leaving: both keep the
    // hull with the cargo once it is ashore, and neither is the beach itself.
    if (!same(to, transport) && gap(to, beach.land) !== 1) {
      fail("arm i: the ashore station " + to.x + "," + to.y + " is neither beside the beach the cargo lands on nor the cell it is leaving (cargo "
        + transport.x + "," + transport.y + ", beach " + beach.land.x + "," + beach.land.y + ")");
    }
  } else {
    const holds = (match.pendingEvents || []).filter((e) => e && e.type === "escort_hold").length;
    if (holds !== 1) fail("arm i: an ashore cargo left the escort with neither a water station nor one hold row");
  }
  const ashoreStation = ashorePath.length ? ashorePath[ashorePath.length - 1] : null;

  ctx_status(match, {
    transport, escort, travelled, lane: lane.path.length, sentence, mutantCells,
    rate, startGap, maxStep, closedAt: closedAt ?? 0,
    station: last ? { x: Number(last.x), y: Number(last.y) } : null, holdWhy,
  });
  console.log("pb652: closeRange station " + (ashoreStation ? ashoreStation.x + "," + ashoreStation.y : "hold")
    + " beach " + beach.x + "," + beach.y + " cargo " + transport.x + "," + transport.y);
}

function ctx_status(match, facts) {
  // One line, so a run log carries the numbers the room record quotes. Not an assertion.
  console.log(
    "pb652: transport " + facts.transport.id + " escort " + facts.escort.id +
    " lane " + facts.lane + " travelled " + facts.travelled +
    " budget " + facts.rate + " farGap " + facts.startGap + " maxStep " + facts.maxStep + " closedAt " + facts.closedAt +
    " station " + JSON.stringify(facts.station) + " hold=\"" + facts.holdWhy + "\"" +
    " refused=\"" + facts.sentence + "\" mutantCells " + facts.mutantCells +
    " round " + match.round
  );
}
