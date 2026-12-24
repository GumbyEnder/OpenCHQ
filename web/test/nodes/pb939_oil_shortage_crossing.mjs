// Node test: PB-939 — the oil-shortage CROSSING: the round-by-round drain to exactly zero, the
// dry flip and its once-per-crossing event, the stall and the refusal that ride on the crossing
// round, the funded-round recovery, and the free-era control that never crosses at all.
// Manual p.6 (fuel: "when the reserve is exhausted, units stop moving") and p.27 ("Economics and
// Oil"): the reserve is drained by consumption each round; the side goes short when the reserve
// cannot cover the Out terms; the crunch then bites and a funded round lifts it.
//
// Seam (b) of PB-939, and the slice NEITHER pb366 NOR pb899 mutation-tests:
//   - pb366_oil_crunch grades a side that STARTS dry (held seeded to 0): the static crunch state
//     and its four effects. It never counts how the side GOT there, and it never counts dry EVENTS
//     (events.find only - a per-round repeat would pass it).
//   - pb899_oil_economy_shortage grades the budget's accounting (rates, cap clamp, owner-blind
//     count, the REFUEL crossing event). Its battery M-3 mutates the refuel guard line; the DRY
//     guard line next to it has no mutant anywhere in the tree.
//   - t033_oil grades the piece meters; pb496/pb651 the per-era seeds; pb661 the order bill and
//     the (PB-670-retired) oil_hold copy; pb632 the dry-terminal exemption.
// This pin grades the state machine between them: settleOil's drain-to-zero, the dry flip on the
// crossing round, the transition-guarded dry event, movementBlocked + spendOil on the crossing
// round, the refuel transition back, and the 1942 rewrite branch that keeps the control era from
// ever crossing. Verified against the tree before this file was written (resources.mjs settleOil,
// ~811-860): `next = short ? 0 : Math.max(wallet, floor)`, `meter.dry = next <= 0`,
// `if (meter.dry && !wasDry)` / `if (!meter.dry && wasDry)`, and the free-era rewrite branch.
//
// What fails if this node is removed:
//   - the short-round zeroing can regress to draining the wallet to the floor: held stays
//     positive, dry never flips, and the side never stops - nothing reds (pb366 starts at 0);
//   - `meter.dry = next <= 0` can become `< 0`: held is 0 but the side reads funded - movement
//     and the air bill keep going on a side the manual says is out;
//   - the dry event's `!wasDry` guard can go: the crunch line repeats every round (log spam the
//     manual's "messages report the crunch" does not describe) - pb366's events.find passes;
//   - movementBlocked can stop gating on the dry flag (the manual's "units stop moving");
//   - the refuel transition can go silent on the funded recovery round;
//   - the free-era branch can be disabled so 1942 runs the budget path and crosses like 1986.
//
// Arms (each fails with its own letter; the battery declares the first-failing letter):
//   (a) the crossing-to-zero: a funded 1986 side drains toward zero round by round, never
//       negative, and the short round leaves held at EXACTLY 0 with dry=true;
//   (b) the event-once: across the crossing and the rounds after, EXACTLY ONE dry event;
//   (c) the crossing-round stall and refusal: movementBlocked names fuel, the ordered land piece
//       stands (order live, no oil_hold - PB-670/t033), and the air bill refuses on credit;
//   (d) the funded recovery: a funded settlement off the dry state emits exactly one refuel
//       event, lifts dry, restores held > 0, and unblocks movement;
//   (e) the era control: the same fixture in 1942 never crosses - held stays at the seeded cap,
//       dry stays false, no dry/refuel events, movement unblocked.
// Battery: web/test/mutants/pb939_oil_shortage_crossing_mutants.py
import { boardPayload, matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { issueOrder, advance } from "../../server/move.mjs";
import { openMatch } from "../../server/match.mjs";
import { meterOf, movementBlocked, resourceSpec, spendOil, upkeepResources } from "../../server/resources.mjs";

export const name = "pb939_oil_shortage_crossing";

function fail(message) {
  throw new Error(message);
}

// PB-366's fixture shape minus the held=0 seeding: a 1986 board whose blue side owns no oil
// field (they move to red), so In stays small against a full Out, but the reserve STARTS at the
// era's seeded row (3000) and must DRAIN across rounds to reach the crossing. That drain is the
// subject; pb366 skips it by starting at zero.
function fundedRoom(era) {
  const board = boardPayload();
  const match = openMatch(era, matchSites(era, board));
  seedOwners(match);
  match.clock = "running";
  match.round = 1;
  for (const site of match.sites) {
    if (!site) continue;
    if (site.owner === "blue" && Number(site.type) === 5) site.owner = "red";
  }
  return match;
}

function landPiece(match) {
  return match.pieces.find(
    (piece) => piece && piece.side === "blue" && !/air/.test(String(piece.kind || "")) && piece.domain !== "air"
  );
}

// A land cell next to the piece, so the walk is legal terrain and the only reason it can fail is
// the oil block (pb366's helper, same rules: water 3, coastline 14 and occupied cells skipped).
function landStep(board, piece, match) {
  const held = new Set(((match && match.pieces) || []).map((unit) => unit.x + "," + unit.y));
  for (let r = 1; r <= 3; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = ((piece.x + dx) % CELL_W + CELL_W) % CELL_W;
        const y = piece.y + dy;
        if (y < 0 || y >= board.height) continue;
        if (held.has(x + "," + y)) continue;
        const id = board.cells[y * CELL_W + x];
        if (typeof id === "number" && id > 2 && id !== 3 && id !== 14) return { x, y };
      }
    }
  }
  return null;
}

function blueEvents(events) {
  return (events || []).filter((event) => event && event.side === "blue");
}

export async function run() {
  const match = fundedRoom("1986");
  const board = boardPayload();
  const meter = meterOf(match, "blue", "fuel");
  const seed = Number(meter.held);
  if (!(seed > 0)) fail("(a) the fixture did not open funded: held " + JSON.stringify(meter.held));

  // ---- (a) the drain and the crossing round --------------------------------------------------
  // Round 1: In is small but the reserve covers the terms - held drains, still funded.
  let events = blueEvents(upkeepResources(match));
  const afterOne = Number(meter.held);
  if (!(afterOne > 0 && afterOne < seed)) {
    fail("(a) the funded round did not drain the reserve: seed " + seed + " -> held " + afterOne);
  }
  if (meter.dry !== false) fail("(a) the funded round flipped dry early: held " + afterOne);
  if (events.some((event) => event.type === "dry")) fail("(a) a dry event fired before the crossing");

  // Round 2: the terms outrun what is left - held lands on EXACTLY 0 and dry flips true.
  events = blueEvents(upkeepResources(match));
  const afterTwo = Number(meter.held);
  if (afterTwo !== 0) {
    fail("(a) the short round did not leave the reserve at exactly 0 (never negative, never "
      + "drained to the floor): held " + afterTwo);
  }
  if (meter.dry !== true) fail("(a) the crossing round left dry false at held 0");

  // ---- (b) the event-once ---------------------------------------------------------------------
  const crossingDries = events.filter((event) => event.type === "dry");
  if (crossingDries.length !== 1 || crossingDries[0].kind !== "fuel") {
    fail("(b) the crossing round emitted " + JSON.stringify(crossingDries) + ", expected exactly one fuel dry event");
  }
  // Round 3: still short, still at zero - and SILENT. The crunch is said once per episode.
  events = blueEvents(upkeepResources(match));
  if (Number(meter.held) !== 0) fail("(a) the reserve moved off zero while short: held " + meter.held);
  const repeatDries = events.filter((event) => event.type === "dry");
  if (repeatDries.length !== 0) {
    fail("(b) the dry event repeated on a later dry round: " + JSON.stringify(repeatDries));
  }

  // ---- (c) the crossing-round stall and refusal -----------------------------------------------
  if (movementBlocked(match, "blue") !== "fuel") {
    fail("(c) movementBlocked did not name fuel on the crossing round: "
      + JSON.stringify(movementBlocked(match, "blue")));
  }
  const walker = landPiece(match);
  if (!walker) fail("(c) the 1986 board has no blue land piece to stall");
  const step = landStep(board, walker, match);
  if (!step) fail("(c) no land cell next to the blue walker");
  const from = { x: walker.x, y: walker.y };
  const order = issueOrder(match, "blue", walker.id, step.x, step.y);
  if (!order || order.ok !== true) {
    fail("(c) the dry side's order was refused instead of held live: " + JSON.stringify(order));
  }
  const moved = advance(match);
  if (walker.x !== from.x || walker.y !== from.y) {
    fail("(c) the stalled side's piece moved anyway: " + JSON.stringify(from) + " -> " + walker.x + "," + walker.y);
  }
  if (moved.some((event) => event && event.type === "move" && event.side === "blue")) {
    fail("(c) the stalled side produced a move event");
  }
  if (moved.some((event) => event && event.type === "oil_hold")) {
    fail("(c) PB-670 retired the side-level oil_hold and it is back: " + JSON.stringify(moved));
  }
  const bill = spendOil(match, "blue", 20);
  if (bill.ok !== false) fail("(c) the air bill went on credit at zero reserve: " + JSON.stringify(bill));

  // ---- (d) the funded recovery ----------------------------------------------------------------
  // A funded settlement off the dry state lifts it: exactly one refuel event, dry false, held
  // back above zero, movement unblocked. The funded seed below is fixture input written the way
  // the seat keeps it: meterOf treats seat.fuel/seat.dry as the COPY OF RECORD for fuel and
  // re-syncs the meter from them on every read, so a bare meter.held write would be reverted
  // before settle ever saw it (pb366 seeds the seat the same way). dry is deliberately set to
  // true, so the refuel transition is settle's to make, not the fixture's.
  if (!match.sides || !match.sides.blue) fail("(d) the fixture lost its blue seat");
  match.sides.blue.fuel = seed;
  match.sides.blue.dry = true;
  events = blueEvents(upkeepResources(match));
  const refuels = events.filter((event) => event.type === "refuel");
  if (refuels.length !== 1) {
    fail("(d) the funded recovery emitted " + JSON.stringify(refuels) + ", expected exactly one refuel event");
  }
  if (meter.dry !== false) fail("(d) the funded recovery left dry true at held " + meter.held);
  if (!(Number(meter.held) > 0)) fail("(d) the funded recovery did not restore held: " + meter.held);
  if (movementBlocked(match, "blue") !== null) {
    fail("(d) movement stayed blocked after the recovery: " + JSON.stringify(movementBlocked(match, "blue")));
  }

  // ---- (e) the era control: 1942 never crosses -------------------------------------------------
  // The rewrite pins held to the spec's CAP (10000 on the recovered rows), not to the era's
  // opening seed (3000) - the first settlement already lifts it - so the control grades the cap.
  const fuelSpec = resourceSpec("fuel");
  const cap = Number.isFinite(Number(fuelSpec && fuelSpec.reserveCap))
    ? Number(fuelSpec.reserveCap) : Number(fuelSpec && fuelSpec.reserve);
  const early = fundedRoom("1942");
  const earlyMeter = meterOf(early, "blue", "fuel");
  if (!(Number(earlyMeter.held) > 0)) fail("(e) the 1942 fixture did not open funded: " + JSON.stringify(earlyMeter.held));
  let earlyDries = 0;
  let earlyRefuels = 0;
  for (let round = 0; round < 3; round += 1) {
    const earlyEvents = blueEvents(upkeepResources(early));
    earlyDries += earlyEvents.filter((event) => event.type === "dry").length;
    earlyRefuels += earlyEvents.filter((event) => event.type === "refuel").length;
    if (Number(earlyMeter.held) !== cap) {
      fail("(e) the 1942 reserve was not rewritten to the cap: expected " + cap + ", got " + earlyMeter.held);
    }
    if (earlyMeter.dry !== false) fail("(e) the 1942 side went dry");
  }
  if (earlyDries !== 0 || earlyRefuels !== 0) {
    fail("(e) the 1942 control emitted dry/refuel events: " + JSON.stringify([earlyDries, earlyRefuels]));
  }
  if (movementBlocked(early, "blue") !== null) fail("(e) the 1942 side was blocked from moving");
}