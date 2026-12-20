// pb866_air_missions_guard — the transfer's berth and side rules and the bomb's timer arithmetic,
// on the half of the same producers the air pins have not yet covered. PB-866, tests-only.
//
// ALREADY PINNED, cited not re-armed:
//   * strike damage: pb297_air_strike — land (s>>1)+1 on the remaining bar, sea per-kind constants
//     from combat.airStrikeShipDamage (PB-348, decompiled.c 8795-8814). The manual's "half" and
//     "three strikes" shapes are retired; kinds 8/9 need four strikes.
//   * inactivity: pb293_air_inactivity — strike 8 / CAP 4, CAP-while-inactive adds, the transfer
//     stacks (min(15, owed+cost)), the briefing offers what the server accepts.
//   * transfer charge: pb526_air_transfer — transferRounds 8 with the exe cites (FUN_1ac5_09c4
//     :8567, file 0xed39), stacks, caps at 15, never shortens a wait.
//   * loaded transfer: pb296a_transfer_load — infantry within 3 of the plane's START (LOAD_CELLS,
//     the printed page's number), entrenched, destination inside the restricted circle (PB-178);
//     arm (e) excludes the carrier-BASED plane.
//   * paradrop: pb296b_paradrop (carrier-excluded, land-only, not-enemy-city, not-enemy-unit),
//     pb540_paradrop_site (loader within 3, squared-euclidean strict pick, non-moving, destination
//     inside the circle), pb542_paradrop_loss (S - trunc(S/5)), pb554_lake_paradrop (lake legal,
//     sea refused).
//   * bomb on a fresh site: pb157_bomb — city/base/capital lose cash and take the 5-round stop;
//     a field queues oil; refused runs cost nothing. pb478_bomb_lines — the four sentences and the
//     & 7 == 5 kind test. pb178_bomb_radius — the two circles and whose mission obeys which.
//
// WHAT THIS NODE GRADES (unguarded ground on transferPlane and the bomb block):
//   (a) PB866-transfer-carrier — p.22/p.25 name the carrier as an unloaded-transfer destination.
//       A friendly carrier's cell is a berth (air.mjs:459-462); the event reads it "a carrier"
//       (:519, :533); the plane rebases onto the carrier's cell and pays the config's charge.
//   (b) PB866-transfer-loaded-no-carrier — p.25: a LOADED transfer lands at "a friendly city or
//       base", not on a carrier (air.mjs:470-471). Distinct from pb296a (e): that arm grades the
//       carrier-BASED plane; this one grades the carrier-CELL destination.
//   (c) PB866-transfer-side — the berth search refuses an enemy site ("is not yours", air.mjs:465)
//       and a cell with no berth at all ("go only to a friendly city, base or carrier", :466).
//   (d) PB866-bomb-stack — p.25's "five ADDITIONAL rounds": the product stacks onto a site that is
//       already unready (air.mjs:1119, the max of the round and the site's readyRound, plus the
//       config's bombCityUnreadyRounds). pb157 grades the fresh site (round + 5); the stack is here.
//   (e) PB866-bomb-oil-no-stop — the production stop is the city/base path only (air.mjs:1117 the
//       !facility gate, :1134 the event's unready 0): a bombed field keeps producing; its oil cut
//       is pb157's pinned half. The exe's only kind test is `& 7 == 5` (pb478) and the port
//       follows that split.
import { warMatch } from "../wartime.mjs";
import { sendMission } from "../../server/air.mjs";
import { rules } from "../../server/rules.mjs";
import { readyRoundOf } from "../../server/readiness.mjs";

export const name = "pb866_air_missions_guard";

const ROUND = 10;
const PLANE = "blue:air:866";
const CARRIER = "blue:carrier:866";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": expected " + b + ", got " + a);
}

function plane(id, side, x, y, extra = {}) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100, ...extra };
}

// The transfer board: a blue city to base in, a friendly carrier three cells out, an enemy city
// and an empty cell for the refusals. Every cell sits inside the 1986 circles (reach 100,
// restricted 15), so a refusal here is the berth or side rule and nothing else.
function transferBoard() {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 12, name: "Kiev", x: 84, y: 44, kind: "city", type: 4, owner: "red" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 95, y: 50 } };
  match.pieces = [
    plane(PLANE, "blue", 80, 40),
    { id: CARRIER, side: "blue", domain: "sea", kind: "carrier", x: 83, y: 41,
      path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100 },
  ];
  return match;
}

const planeOf = (match) => match.pieces.find((piece) => piece.id === PLANE);

// The bomb board: the plane bases in its own city; the target sits one cell out, inside the
// restricted circle (PB-178) and unoccupied, with the air stream fixed to the flown path
// (airRng state 10359, the pb157/pb468 fixture) so the run resolves and the pin reads the bomb.
function bombBoard(target) {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sides.red.fuel = 5000;
  match.airRng = { state: 10359 };
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    target,
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 95, y: 50 } };
  match.pieces = [plane(PLANE, "blue", 80, 40)];
  return match;
}

export async function run() {
  const air = (rules() || {}).air || {};
  const transferCost = Number(air.transferRounds);
  const stopRounds = Number(air.bombCityUnreadyRounds);
  if (!(transferCost > 0)) fail("pb866: config air.transferRounds is missing; the carrier berth's charge is the pin's yardstick");
  if (!(stopRounds > 0)) fail("pb866: config air.bombCityUnreadyRounds is missing; the stack arm has no number to add");

  // ---- (a) the carrier's cell is an unloaded berth (p.22/p.25) ---------------------------------
  {
    const match = transferBoard();
    const order = sendMission(match, "blue", PLANE, "transfer", { x: 83, y: 41 });
    if (order.error) {
      fail("PB866-transfer-carrier: a transfer to a friendly carrier's cell was refused ("
        + JSON.stringify(order.error) + "); p.22/p.25 name the carrier as an unloaded destination");
    }
    const moved = planeOf(match);
    eq([moved.x, moved.y], [83, 41], "PB866-transfer-carrier: the plane did not rebase onto the carrier's cell");
    const event = (order.events || []).find((entry) => entry.type === "transfer");
    if (!event) fail("PB866-transfer-carrier: the transfer emitted no transfer event");
    eq(event.to, "a carrier", "PB866-transfer-carrier: the event does not read the berth as the carrier");
    eq(event.unready, transferCost, "PB866-transfer-carrier: the charge is not the config's transfer cost");
    eq(Number(moved.inactiveUntil), ROUND + transferCost, "PB866-transfer-carrier: the plane does not owe the config's charge");
  }

  // ---- (b) a LOADED transfer lands at a city or base, not on a carrier (p.25) ------------------
  {
    const match = transferBoard();
    match.pieces.push({ id: "blue:inf:866", side: "blue", domain: "land", kind: "infantry",
      x: 81, y: 40, path: [], pace: 1, facing: null, fighting: null, shots: 0,
      strength: 100, maxStrength: 100, entrenched: true, transport: false });
    const order = sendMission(match, "blue", PLANE, "transfer", { x: 83, y: 41, load: "blue:inf:866" });
    if (!order.error) {
      fail("PB866-transfer-loaded-no-carrier: a loaded transfer onto a carrier's cell was ACCEPTED; p.25 lands a loaded transfer at a friendly city or base");
    }
    if (!/carrier/i.test(order.error)) {
      fail("PB866-transfer-loaded-no-carrier: the refusal does not name the carrier: " + order.error);
    }
    const moved = planeOf(match);
    const rider = match.pieces.find((piece) => piece.id === "blue:inf:866");
    eq([moved.x, moved.y], [80, 40], "PB866-transfer-loaded-no-carrier: the refused order moved the plane");
    eq([rider.x, rider.y], [81, 40], "PB866-transfer-loaded-no-carrier: the refused order moved the infantry");
    eq(moved.inactiveUntil ?? null, null, "PB866-transfer-loaded-no-carrier: the refused order charged the plane");
  }

  // ---- (c) the berth search refuses the enemy's sites and cells with no berth ------------------
  {
    const enemy = transferBoard();
    const refused = sendMission(enemy, "blue", PLANE, "transfer", { x: 84, y: 44 });
    if (!refused.error) fail("PB866-transfer-side: an enemy city was accepted as a transfer berth");
    if (!/not yours/i.test(refused.error)) {
      fail("PB866-transfer-side: the enemy refusal does not say whose the site is: " + refused.error);
    }
    eq([planeOf(enemy).x, planeOf(enemy).y], [80, 40], "PB866-transfer-side: the refused enemy transfer moved the plane");

    const empty = transferBoard();
    const bare = sendMission(empty, "blue", PLANE, "transfer", { x: 88, y: 46 });
    if (!bare.error) fail("PB866-transfer-side: a cell with no berth was accepted");
    if (!/friendly city, base or carrier/i.test(bare.error)) {
      fail("PB866-transfer-side: the no-berth refusal does not name the berths: " + bare.error);
    }
    eq([planeOf(empty).x, planeOf(empty).y], [80, 40], "PB866-transfer-side: the refused bare-cell transfer moved the plane");
  }

  // ---- (d) the bomb ADDS to a site that is already unready (p.25 "five additional rounds") -----
  {
    const match = bombBoard({ id: 12, name: "Kiev", x: 82, y: 41, kind: "city", type: 4, owner: "red" });
    const site = match.sites.find((entry) => entry.id === 12);
    site.readyRound = ROUND + 3; // already unready: three rounds left when the bomb lands
    const order = sendMission(match, "blue", PLANE, "bomb", { x: 82, y: 41 });
    if (order.error) fail("PB866-bomb-stack: the bombing run was refused: " + JSON.stringify(order.error));
    const hit = (order.events || []).find((entry) => entry.type === "bomb_hit");
    if (!hit) fail("PB866-bomb-stack: the run emitted no bomb_hit event");
    eq(readyRoundOf(site), ROUND + 3 + stopRounds,
      "PB866-bomb-stack: the bomb overwrote the site's existing timer instead of adding to it (p.25 'five additional rounds'; producer air.mjs:1119)");
    eq(hit.unready, stopRounds, "PB866-bomb-stack: the event does not carry the config's stop");
  }

  // ---- (e) the field keeps producing: the stop is the city/base path only ----------------------
  {
    const match = bombBoard({ id: 13, name: "Field", x: 82, y: 41, kind: "facility", type: 5, owner: "red" });
    const site = match.sites.find((entry) => entry.id === 13);
    const cashBefore = Number(match.sides.red.cash);
    const order = sendMission(match, "blue", PLANE, "bomb", { x: 82, y: 41 });
    if (order.error) fail("PB866-bomb-oil-no-stop: the bombing run was refused: " + JSON.stringify(order.error));
    const hit = (order.events || []).find((entry) => entry.type === "bomb_hit");
    if (!hit) fail("PB866-bomb-oil-no-stop: the run emitted no bomb_hit event");
    eq(readyRoundOf(site), 0,
      "PB866-bomb-oil-no-stop: the bombed field was given a production stop; p.25 names the stop for cities and bases, and the exe's only kind test is & 7 == 5 (pb478)");
    eq(hit.unready, 0, "PB866-bomb-oil-no-stop: the event carries a stop for the field");
    eq(Number(match.sides.red.cash), cashBefore, "PB866-bomb-oil-no-stop: the field took cash; the field's loss is oil (pb157)");
  }

  console.log("pb866 ok: carrier berth, loaded-carrier refusal, side and berth refusals, bomb stack, field's open stop");
}