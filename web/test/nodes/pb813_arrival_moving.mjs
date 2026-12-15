// pb813_arrival_moving — the arrival round reads "moving", and the point lost on a lake is a
// STANDING attrition charge, not a fight (PB-813; the quirk PM saw in PB-480's lake hand-check).
//
// THE EXE SHAPE, both halves.
//
// (1) "moving" on the arrival round is the exe's own two-beat, not a port artefact. The per-piece
//     pass clears the under-orders flag at the TOP of a visit and re-sets it before it steps:
//         decompiled.c 4519  0xc46 &= 0xbf                    (clear, every visit)
//         decompiled.c 4520  target(0x96e/0xa3e) != current   -> 4522 sets 0x40 again
//         decompiled.c 4527  FUN_16ee_0008(record, 0)         (one cell)
//     FUN_16ee_0008 (`16ee:0008`, :5105-5655) writes neither 0xc46 nor 0xcae and does not call the
//     settle routine, so nothing clears the flag in the visit that lands on the destination cell.
//     The clear can only happen on the NEXT visit, when 4519 runs again and 4520 finds target ==
//     current (the walker rewrote target := destination: FUN_16ee_0dce's 5748). So the piece reads
//     "under orders" through the whole arrival pass and settles one pass later - the port's
//     `movedRound` word (stateOf, PB-206) reproduces exactly that, one round out of one pass.
//     Arrival itself is a SNAP, not an interpolation: FUN_16ee_130e (`16ee:130e`, 5938) copies the
//     destination onto the current cell. That is MOVEMENT.md:238-240.
//
// (2) The strength falling with no fight is ATTRITION, and it is charged to a piece that has
//     ARRIVED as well as to one that is still walking: the call at 4532 is outside the
//     0x40 branch that closes at 4531, so it runs once per piece per pass whatever the piece is
//     doing. The amount is `byte[0x1996 + terrain] & 0x1f` (9055, 9093) - 3 for a lake (row 3) -
//     with a floor of 0x14 for every 0x80-clear row (9083-9088).
//
// WHAT IS *NOT* FAITHFUL, and is not this card's to change: the MAGNITUDE. The port charges the
// labelled per-round stand-in (D-024, `combat.attritionPerRound.lake` = 0.5/round) where the exe
// charges 3 per PASS, and passes-per-round is D-017's open conversion. The node asserts the shape
// (a standing charge, charged on the arrival round too) and PRINTS the gap under a named token
// instead of asserting either number - so a later ruling can move the rate without reddening this
// row, and the gap cannot go quiet.
import { CELL_W, boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder, attritionStep } from "../../server/move.mjs";
import { forSeat } from "../../server/view.mjs";
import { combatRules, landPace } from "../../server/rules.mjs";

export const name = "pb813_arrival_moving";

const LAKE = { x: 78, y: 41 };   // the one-cell landlocked lake PB-476/PB-480 anchor on
const START = { x: 79, y: 44 };  // the 1986 blue infantry's own opening cell

function must(ok, why) {
  if (!ok) throw new Error(why);
}

function unit(id, side, x, y, kind = "infantry") {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, meter: 80,
  };
}

export async function run(ctx) {
  const { fail } = ctx;
  must(typeof fail === "function", "pb813: the runner handed no fail()");
  const board = boardPayload();
  must(Array.isArray(board.cells), "pb813: the map extract is missing, so the lake cell cannot be read");

  // ---- (a) the arrival round reads "moving", the round after it reads "idle" -------------------
  const match = openMatch("1986", []);
  match.clock = "running";
  const walker = unit("blue:arrives", "blue", START.x, START.y);
  match.pieces = [walker];
  const order = issueOrder(match, "blue", walker.id, LAKE.x, LAKE.y);
  must(!order.error, "pb813: (a) the order onto the lake was refused: " + order.error);
  must(walker.path.length === 3, `pb813: (a) the order planned ${walker.path.length} cells, not the board's 3`);

  const seatOf = () => forSeat(match, "blue");
  const viewOf = () => (seatOf().pieces || []).find((piece) => piece.id === walker.id);
  const trace = [];
  let arrivalRound = null;
  for (let i = 0; i < 5 && arrivalRound === null; i += 1) {
    match.round = Number(match.round || 0) + 1;
    const events = advance(match);
    const view = viewOf();
    must(view, "pb813: (a) the walker fell out of the seat view mid-walk");
    trace.push({ round: match.round, x: view.x, y: view.y, path: view.path.length, state: view.state, moving: view.moving });
    // No fighting, ever: this walk crosses one empty lake cell.
    must(!events.some((e) => e.type === "shot" || e.type === "overrun"),
      "pb813: (a) the walk produced combat: " + JSON.stringify(events.map((e) => e.type)));
    must(view.fighting === null || view.fighting === undefined,
      "pb813: (a) the walker is flagged as fighting with nobody to fight: " + JSON.stringify(view.fighting));
    if (view.x === LAKE.x && view.y === LAKE.y && view.path.length === 0) arrivalRound = match.round;
  }
  must(arrivalRound !== null, "pb813: (a) the walker never arrived on the lake: " + JSON.stringify(trace));

  const arrival = trace.find((row) => row.round === arrivalRound);
  must(arrival.path === 0, "pb813: (a) the arrival round still holds a path: " + JSON.stringify(arrival));
  // 4519/4520/4522: the flag is cleared at the top of a visit and re-set before the step, so the
  // visit that lands on the destination ends with it STILL set and only the next visit settles it.
  must(arrival.state === "moving",
    "pb813: (a) the arrival round reads '" + arrival.state + "', not 'moving' (4519-4522, PB-206)");
  must(arrival.moving === true,
    "pb813: (a) viewPiece does not ship the arrival round as moving: " + JSON.stringify(arrival.moving));
  must(Number(walker.movedRound) === arrivalRound,
    `pb813: (a) the walker's stamp is round ${walker.movedRound}, not the arrival round ${arrivalRound}`);

  // ... and the very next round is the settled one. A port that kept the word (or that settled on
  // arrival) would read "moving" twice or never.
  match.round = arrivalRound + 1;
  const next = viewOf();
  must(next.state === "idle",
    "pb813: (a) the round after arrival reads '" + next.state + "', not 'idle' (the settle is the NEXT pass, 4519+4520)");
  must(next.moving === false, "pb813: (a) the round after arrival still ships moving: " + JSON.stringify(next.moving));

  // ---- (b) the lost point is ATTRITION, and it is charged on the arrival round too -------------
  // 4532 sits OUTSIDE the 0x40 branch (it closes at 4531): the drain is once per piece per pass,
  // arrived or walking. So the arrival round pays, and so does every round parked there.
  const rules = combatRules();
  const rows = Array.isArray(rules.attritionTableBytes) ? rules.attritionTableBytes : [];
  must(rows.length >= 4, "pb813: (b) the 0x1996 table is not in combat rules: " + JSON.stringify(rows));
  must(Number(rows[3]) === 3,
    `pb813: (b) the exe's lake row is ${rows[3]}, not 3 (0x1996 + 3, 9055)`);
  must((Number(rows[3]) & 0x80) === 0,
    "pb813: (b) the lake row now carries bit 0x80, so it would take the combat path instead of the floor");
  const lakeRate = Number(rules.attritionPerRound.lake || 0);
  must(lakeRate > 0, "pb813: (b) the port charges nothing for standing on a lake: " + lakeRate);

  // Park the walker on the lake and run the drain twice: the arrival round and the settled one.
  const parked = openMatch("1986", []);
  parked.clock = "running";
  const sitter = unit("blue:sits", "blue", LAKE.x, LAKE.y);
  parked.pieces = [sitter];
  const paid = [];
  for (let i = 0; i < 2; i += 1) {
    parked.round = Number(parked.round || 0) + 1;
    advance(parked);
    const events = attritionStep(parked);
    const drain = events.filter((e) => e.type === "attrition" && e.pieceId === sitter.id);
    const dead = events.filter((e) => e.type === "destroyed" && e.pieceId === sitter.id);
    must(dead.length === 0, "pb813: (b) a full-strength unit died to attrition on a lake: " + JSON.stringify(dead));
    must(drain.length === 1, "pb813: (b) round " + parked.round + " charged no attrition on (78,41): " + JSON.stringify(events));
    must(drain[0].terrain === "lake",
      "pb813: (b) the drain names terrain '" + drain[0].terrain + "', not the lake cell it stands on");
    must(drain[0].amount === lakeRate,
      `pb813: (b) the lake drain is ${drain[0].amount}, not the configured ${lakeRate}`);
    must(sitter.fighting === null || sitter.fighting === undefined,
      "pb813: (b) attrition set a fighting flag: " + JSON.stringify(sitter.fighting));
    paid.push(drain[0].amount);
  }
  must(paid.length === 2 && paid[0] === paid[1],
    "pb813: (b) the lake is not a STANDING charge - the second round did not pay the same: " + JSON.stringify(paid));
  // The 20% floor is the 0x80-clear branch (9083-9088). A lake row must still be floored, or a unit
  // would be destroyed by terrain it cannot leave in one round.
  must(Number(rules.attritionFloor) > 0,
    "pb813: (b) the 0x80-clear floor is gone: " + rules.attritionFloor);
  must(Number(rules.maxStrength) > 0, "pb813: (b) maxStrength is not readable: " + rules.maxStrength);

  // ---- (c) the rate gap, PRINTED not asserted (D-024/D-017 own the number) --------------------
  const exePerPass = Number(rows[3]) & 0x1f;
  console.log(
    `PB813-ARRIVAL-MOVING FAITHFUL: arrival round 'moving', next round 'idle' (4519-4522 + 16ee:0008); ` +
    `lake drain is a standing charge paid on the arrival round (4532), terrain ${LAKE.x},${LAKE.y} ` +
    `pace ${landPace(3)} beat`,
  );
  console.log(
    `PB813-LAKE-RATE DEVIATION: exe ${exePerPass}/pass (0x1996+3, floor 20 at 9083-9093) vs port ` +
    `${lakeRate}/round (combat.attritionPerRound.lake, D-024 stand-in; pass->round is D-017)`,
  );
}
