// PB-876 guard: paradrop and air transport (loaded air transfer) against the manual's printed
// p.22, p.25 and p.51 - the two orders the manual splits at the friendly-city sentence:
//
//   p.22: an air unit may transport infantry to any land location except enemy cities via
//         paradrop; infantry within three spaces; infantry lose strength leaving heavy
//         equipment behind; a friendly city target makes it an air transport moving both units.
//   p.25: the loaded sentence - within three spaces of the air unit's start point AND
//         entrenched; a friendly city or base in the smaller circle = air transport and the air
//         unit becomes unready. The paradrop restrictions - target on land and not on an enemy
//         city or unit, the air unit stays at its base and becomes unready, dropped infantry
//         suffers a minor combat loss; carrier-based air may not paradrop.
//   p.51: "WWII or later, infantry loses 25% on an airdrop" - the page's figure. The port follows
//         the exe's 20 per cent (decompiled.c:8655, S - trunc(S/5), NO era branch) and the
//         difference is the RECORDED known difference in config combat.paradropLoss.source
//         (PB-542 PM ruling (a)). Citation note: this card says p.51, the product's source note
//         and pb542 cite p.50 l.1453 - the page number is not re-adjudicated here, the figure is
//         (0.2, pinned by pb542).
//
// VERIFY-FIRST (what is already pinned - cited, not re-pinned):
//   pb296a_transfer_load.mjs (a)-(e),(l): loaded transfer - rider within LOAD_CELLS=3 of the
//     plane's START, entrenched required, friendly city/base destination inside the restricted
//     circle, carrier-BASED plane excluded from loaded transfer, owed unready stacks (cap 15).
//   pb296b_paradrop.mjs (f),(g),(h),(j),(m) + controls (i),(k): carrier-based drop refused, land
//     only, enemy city refused, enemy unit refused, plane stays home and goes unready, an
//     inactive plane cannot fly, and the paradropLoss source structure (decompiled.c:8655,
//     FUN_1ac5_0afc, trunc(S/5), p.50, p.22, p.25, KNOWN DIFFERENCE, 25). Arm (k) pins the
//     lever's application on a bare cell; (d) below pins the same lever on a friendly-city cell.
//   pb526_air_transfer.mjs: transfer charge 8 (MEASURED FUN_1ac5_09c4 :8567), stacks, cap 15,
//     never shortens, briefing offers the transfer to an unready plane
//     (docs/re/AIR_TRANSFER_UNREADY.md, PB-620).
//   pb540_paradrop_site.mjs (a)-(f): pickup metric is squared distance with wrap and the STRICT
//     pick compare dist^2 < 9 (ledger row R-92, open), non-moving gate (type nibble), the small
//     circle (0xc704 = 15 for 1986/2023 else 10), entrenched NOT required for the drop (the
//     p.25 entrenched clause is the transfer sentence's), :8345 refuses any unit on the drop
//     cell, and the page loader's pick ships the rule. pb540b_reach_eras_mutants.py: era reach.
//   pb542_paradrop_loss.mjs: the loss lever 0.2, the bar ladder 100->80 / 50->40 / 24->20 /
//     9->8 / 4->4, NO era branch, and the source-note structure.
//   pb552/PB-557 (pb552_berth_mutants.py): the pb296b PARADROP page leg's berth fixture - live
//     leg infrastructure, not a rule pin.
//   pb554_lake_paradrop.mjs: lake paradrop legal, sea refused - carried as ledger row R-53
//     (open, needs a DOSBox run); cited, not re-pinned.
//   PB-398: the pb296a page leg's own harness contract (check count, dead-port arm, Air-door
//     capture) - leg infrastructure, not a rule pin.
//   PB-866 (branch pb866-air-missions-guard @ e540cc95, NOT merged at d85b2d65): the transfer
//     berth/side arms and the bomb stack - cited as branch work only.
//   e2e legs: tests/e2e/pb296a-transfer-load.mjs and tests/e2e/pb296b-paradrop.mjs (era 9999,
//     PB-543) carry the page-side pickup and drop flows.
//   Ledger rows carried, not re-opened: R-92 (the dist^2 < 9 pickup family, open), R-53 (lake
//     paradrop, open, DOSBox), R-05 (transfer-unready, settled).
//
// Arms here (the ground the survey left open on these two orders):
//   (a) the pickup is INFANTRY-ONLY at both doors - paradrop refuses a tank and a riding
//       transport, loaded transfer refuses a tank; infantry controls at both doors.
//   (b) the pickup is FRIENDLY-ONLY at both doors - an enemy rider is refused at both doors and
//       an enemy aircraft cannot fly the drop; friendly controls.
//   (c) the paradrop pickup does NOT read the entrenched bit (PB-540 ruling: the p.25
//       "entrenched" clause is the loaded-transfer sentence's), while the transfer door does.
//   (d) a drop onto a FRIENDLY CITY stays a drop: p.22's "becomes an air transport" sentence is
//       the transfer order's rule (pb296a(a) pins both-move there); the paradrop order follows
//       p.25 rule 2 - the plane stays home and unready, the rider pays the lever's loss and
//       lands. One open question is marked under (d) for the ledger: the exe's friendly-city
//       behaviour was never decoded (decompiled.c carries no air path at all).
import { warMatch } from "../wartime.mjs";
import { airBriefing, paradrop, sendMission } from "../../server/air.mjs";
import { terrainIdAt } from "../../server/move.mjs";

export const name = "pb876_paradrop_air_transport_guard";

const ROUND = 10;
const PLANE = "blue:air:876";
const CIRCLE = 15; // config air.restrictedReach["1986"], the p.25 small circle
const WATER_MAX_ID = 2; // the product's water class (air.mjs overWater): ocean/docks/shallows

function board() {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "Kiev", x: 82, y: 44, kind: "city", type: 4, owner: "red" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 82, y: 44 } };
  match.pieces = [{
    id: PLANE, side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: 0,
  }];
  return match;
}

function infantry(id, x, y, extra = {}) {
  return {
    id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, entrenched: true, ...extra,
  };
}

function tank(id, x, y, extra = {}) {
  return {
    id, side: "blue", domain: "land", kind: "tank", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, entrenched: true, ...extra,
  };
}

function enemyInfantry(id, x, y) {
  return {
    id, side: "red", domain: "land", kind: "infantry", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, entrenched: true,
  };
}

// A land cell inside the 1986 restricted circle that is not a site and holds no piece: the
// drops that should be legal use it. Mirrors the product's own water class (air.mjs overWater,
// terrain id <= 2) instead of pb296b's name check, so a docks or shallows cell can never stand
// in for land here.
function landCell(match) {
  for (let y = 30; y <= 55; y += 1) {
    for (let x = 70; x <= 95; x += 1) {
      const dx = x - 80;
      const dy = y - 40;
      if (dx * dx + dy * dy > CIRCLE * CIRCLE) continue;
      const id = terrainIdAt(x, y);
      if (id === null || id === undefined || Number(id) <= WATER_MAX_ID) continue;
      if ((match.sites || []).some((site) => Number(site.x) === x && Number(site.y) === y)) continue;
      if ((match.pieces || []).some((unit) => Number(unit.x) === x && Number(unit.y) === y)) continue;
      return { x, y };
    }
  }
  return null;
}

function forwardBase(match, cell) {
  match.sites.push({ id: 90 + (match.sites || []).length, name: "Forward Base", x: cell.x, y: cell.y, kind: "base", type: 4, owner: "blue" });
}

export async function run(ctx) {
  const { fail } = ctx;
  const lever = Number(ctx.config.combat.paradropLoss.value);
  const strike = Number(ctx.config.air.strikeRounds);

  // ---- (a) the pickup is infantry-only at both doors (p.22, p.25) --------------------------------
  {
    // The paradrop door: a tank cannot drop (air.mjs:1253).
    const match = board();
    const rider = tank("blue:tnk:a1", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    if (!cell) fail("pb876: (a) no land cell near the plane on this board (set OPENCHQ_DATA); the arm cannot measure the kind rule");
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (!order.error) fail("pb876: (a) a paradrop that drops a TANK was ACCEPTED; the page's pickup is infantry (p.22, p.25)");
    else if (!/infantry/i.test(order.error)) fail("pb876: (a) the refusal for a tank drop does not name the infantry rule: " + order.error);
    if (rider.x !== 81 || rider.y !== 40) fail("pb876: (a) the refused tank drop moved the tank");
  }
  {
    // The paradrop door, riding half: an infantry flagged as riding a transport passes the kind
    // gate and must be stopped by the transport door (air.mjs:1254).
    const match = board();
    const rider = infantry("blue:inf:a2", 81, 40, { transport: true });
    match.pieces.push(rider);
    const cell = landCell(match);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (!order.error) fail("pb876: (a) a paradrop flown by a RIDING TRANSPORT was ACCEPTED");
    else if (!/transport/i.test(order.error)) fail("pb876: (a) the refusal does not name the transport: " + order.error);
    if (rider.x !== 81 || rider.y !== 40) fail("pb876: (a) the refused riding drop moved the infantry");
  }
  {
    // The loaded-transfer door: a tank cannot ride (air.mjs:438).
    const match = board();
    const rider = tank("blue:tnk:a3", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    forwardBase(match, cell);
    const order = sendMission(match, "blue", PLANE, "transfer", { x: cell.x, y: cell.y, load: rider.id });
    if (!order.error) fail("pb876: (a) a loaded transfer that carried a TANK was ACCEPTED");
    else if (!/infantry/i.test(order.error)) fail("pb876: (a) the transfer refusal does not name the infantry rule: " + order.error);
    if (rider.x !== 81 || rider.y !== 40) fail("pb876: (a) the refused transfer moved the tank");
  }
  {
    // Controls: infantry is picked up at both doors.
    const match = board();
    const rider = infantry("blue:inf:a4", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (order.error) fail("pb876: (a) the infantry CONTROL paradrop was refused: " + order.error);
    if (rider.x !== cell.x || rider.y !== cell.y) fail("pb876: (a) the infantry CONTROL did not land at " + cell.x + "," + cell.y);
  }
  {
    const match = board();
    const rider = infantry("blue:inf:a5", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    forwardBase(match, cell);
    const order = sendMission(match, "blue", PLANE, "transfer", { x: cell.x, y: cell.y, load: rider.id });
    if (order.error) fail("pb876: (a) the infantry CONTROL transfer was refused: " + order.error);
  }
  console.log("pb876 arm (a) ok");

  // ---- (b) the pickup is friendly-only at both doors (p.22) --------------------------------------
  {
    // The paradrop door: an enemy rider is not the player's to drop.
    const match = board();
    const rider = enemyInfantry("red:inf:b1", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (!order.error) fail("pb876: (b) a paradrop that dropped an ENEMY infantry was ACCEPTED");
    else if (!/red/i.test(order.error)) fail("pb876: (b) the refusal does not name the owner: " + order.error);
    if (rider.x !== 81 || rider.y !== 40) fail("pb876: (b) the refused drop moved the enemy infantry");
  }
  {
    // The loaded-transfer door: an enemy rider is not the player's to load.
    const match = board();
    const rider = enemyInfantry("red:inf:b2", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    forwardBase(match, cell);
    const order = sendMission(match, "blue", PLANE, "transfer", { x: cell.x, y: cell.y, load: rider.id });
    if (!order.error) fail("pb876: (b) a loaded transfer that carried an ENEMY infantry was ACCEPTED");
    else if (!/red/i.test(order.error)) fail("pb876: (b) the transfer refusal does not name the owner: " + order.error);
    if (rider.x !== 81 || rider.y !== 40) fail("pb876: (b) the refused transfer moved the enemy infantry");
  }
  {
    // The aircraft door: an ENEMY aircraft cannot fly the drop.
    const match = board();
    const rider = infantry("blue:inf:b3", 81, 40);
    const enemyPlane = {
      id: "red:air:876", side: "red", domain: "air", kind: "aircraft", x: 85, y: 35,
      path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
      inactiveUntil: 0,
    };
    match.pieces.push(rider, enemyPlane);
    const cell = landCell(match);
    const order = paradrop(match, "blue", rider.id, cell, enemyPlane.id);
    if (!order.error) fail("pb876: (b) a paradrop flown by an ENEMY aircraft was ACCEPTED");
    else if (!/red/i.test(order.error)) fail("pb876: (b) the aircraft refusal does not name the owner: " + order.error);
  }
  {
    // Control: blue rider, blue plane - accepted.
    const match = board();
    const rider = infantry("blue:inf:b4", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (order.error) fail("pb876: (b) the friendly CONTROL paradrop was refused: " + order.error);
  }
  console.log("pb876 arm (b) ok");

  // ---- (c) the paradrop pickup does not read the entrenched bit (PB-540 ruling) -------------------
  {
    // p.25's "entrenched" clause belongs to the loaded-transfer sentence; the exe's pick path
    // reads the moving nibble, not the entrenchment bit (PB-540, air.mjs:1267-1275). A
    // standing-still but unentrenched infantry CAN paradrop - a future "consistency fix" that
    // requires entrenchment for the drop reds here, while dropping the transfer's entrenchment
    // rule reds pb296a(c).
    const match = board();
    const rider = infantry("blue:inf:c1", 81, 40, { entrenched: false });
    match.pieces.push(rider);
    const cell = landCell(match);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (order.error) fail("pb876: (c) a paradrop of STANDING-STILL but NON-ENTRENCHED infantry was refused: "
      + order.error + " - the p.25 entrenched clause is the loaded-transfer sentence's (PB-540 ruling)");
    if (rider.x !== cell.x || rider.y !== cell.y) fail("pb876: (c) the non-entrenched drop did not land");
  }
  {
    // Control: the SAME unentrenched infantry is refused at the transfer door (air.mjs:449;
    // the refusal wording is pb296a(c)'s, only the refusal is graded here).
    const match = board();
    const rider = infantry("blue:inf:c2", 81, 40, { entrenched: false });
    match.pieces.push(rider);
    const cell = landCell(match);
    forwardBase(match, cell);
    const order = sendMission(match, "blue", PLANE, "transfer", { x: cell.x, y: cell.y, load: rider.id });
    if (!order.error) fail("pb876: (c) the transfer door accepted an UNENTRENCHED rider");
    else if (!/entrench/i.test(order.error)) fail("pb876: (c) the transfer refusal does not name entrenchment: " + order.error);
    if (rider.x !== 81 || rider.y !== 40) fail("pb876: (c) the refused transfer moved the rider");
  }
  console.log("pb876 arm (c) ok");

  // ---- (d) a drop onto a friendly city stays a drop (p.22 vs p.25 rule 2) -------------------------
  /* ==== PB-876 open question: the original's friendly-city paradrop ==== */
  // UNVERIFIED (manual p.22, PB-876): the page says a paradrop that targets a friendly city becomes an air transport moving both units, but the port's drop order keeps the plane home and pays the drop loss while the both-move rule lives in the loaded-transfer order; decompiled.c carries no air path, so the original's friendly-city conversion was never decoded and the split pinned below is the port's reading of p.22 against p.25 rule 2. PB-876
  {
    const match = board();
    const rider = infantry("blue:inf:d1", 81, 40);
    match.pieces.push(rider);
    const cell = landCell(match);
    // The p.22 test: a FRIENDLY city on the drop cell. p.25 rule 1 refuses only an ENEMY city
    // (pb296b(h)), so this drop is legal - and it stays a paradrop, not an air transport.
    match.sites.push({ id: 95, name: "Dropped City", x: cell.x, y: cell.y, kind: "city", type: 4, owner: "blue" });
    const plane = match.pieces.find((piece) => piece.id === PLANE);
    const from = { x: plane.x, y: plane.y };
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (order.error) fail("pb876: (d) a paradrop onto a FRIENDLY CITY was refused: " + order.error
      + " - p.25 rule 1 refuses only an enemy city; the both-move air transport is the transfer order's rule (pb296a(a))");
    if (rider.x !== cell.x || rider.y !== cell.y) fail("pb876: (d) the friendly-city drop did not land the infantry");
    // The drop pays the config lever, exactly as on a bare cell (pb296b(k) grades the bare cell;
    // the site branch must not change the bill). The lever is read, never typed: pb542 pins 0.2.
    const expectedLoss = Math.trunc(Number((100 * lever).toFixed(6)));
    if (Number(rider.strength) !== 100 - expectedLoss) {
      fail("pb876: (d) the infantry landed at strength " + rider.strength + " on a friendly-city drop, not 100 - trunc(100 x " + lever + ") = " + (100 - expectedLoss));
    }
    const event = (order.events || []).find((entry) => entry.type === "paradrop");
    if (!event) fail("pb876: (d) the friendly-city drop emitted no paradrop event");
    else if (Number(event.loss) !== expectedLoss) fail("pb876: (d) the event carries loss " + event.loss + ", not " + expectedLoss);
    if (rider.entrenched === true) fail("pb876: (d) the arrived infantry still reads entrenched");
    // p.25 rule 2: the plane stays home and goes unready - the same price a mission pays.
    if (plane.x !== from.x || plane.y !== from.y) fail("pb876: (d) the friendly-city drop moved the aircraft");
    if (Number(plane.inactiveUntil) !== ROUND + strike) {
      fail("pb876: (d) the aircraft owes " + (Number(plane.inactiveUntil) - ROUND) + " rounds after a friendly-city drop, not the mission price " + strike);
    }
    const line = airBriefing(match, "blue").find((entry) => entry.id === PLANE);
    if (!line) fail("pb876: (d) the aircraft is not in the seat briefing after a friendly-city drop");
    else if (line.ready !== false || Number(line.roundsLeft) !== strike) {
      fail("pb876: (d) the briefing shows the aircraft ready=" + line.ready + " roundsLeft=" + line.roundsLeft + " after a friendly-city drop; expected unready with " + strike + " rounds left");
    }
  }
  console.log("pb876 arm (d) ok");
}