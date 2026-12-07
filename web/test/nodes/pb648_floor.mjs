// Node test: pb648_floor - a leg that parks its whole army is not evidence of a war.
//
// PB-648 (14078 §5): SOAK_OK needs a movement floor. The soak's stall clock only watches pieces the
// policy says are NOT parked, so the a935afb 52663281 deal - bill short (In 800 == fixed 800), one
// order, zero re-orders - ran 900/900 rounds parked and still read SOAK_OK. `floorViolations` is the
// leg-level rule:
//   (park)  no ground piece changes cell for N=20 war-on samples -> violation
//   (piece) a piece that HAS moved must change cell again within N rounds -> violation
// A garrison that never received an order is exempt in (piece); peace samples and held clocks are
// skipped in both.
//
// Arms: the 900/900 park reproduced as a red; the same park labelled with the a935afb deal as a red;
// a marching scout with a standing garrison as OK; a scout that moved once then stopped as a red
// naming that piece; a 19-round hold as OK and a 20-round hold as red; a peace-only leg as OK.
//
// What breaks if this is removed: a parked leg reads SOAK_OK and 647's AC(e) can be "met" without a
// war (14092 §2). The mutant `floor off` turns the park arms green, which is exactly this test's red.

export const name = "pb648_floor";

import { DEFAULT_FLOOR_ROUNDS, floorViolations } from "../../../tests/e2e/soak-floor.mjs";

function fail(message) {
  throw new Error(message);
}

function eq(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(what + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
}

function must(ok, message) {
  if (!ok) fail(message);
}

// A leg: `at(round, side, id)` answers the piece's cell for that round; omitted pieces are absent.
function leg(rounds, at, war = true) {
  const out = [];
  for (let round = 0; round < rounds; round += 1) {
    const ground = [];
    for (const side of ["blue", "red"]) {
      for (const id of [1, 2]) {
        const cell = at(round, side, id);
        if (cell) ground.push([side + ":inf:" + id, side, cell[0], cell[1]]);
      }
    }
    out.push({ round, war, ground });
  }
  return out;
}

export async function run() {
  eq("the floor's default window is the card's 20 rounds", DEFAULT_FLOOR_ROUNDS, 20);

  // ---- the defect: 900/900 parked, the shape a935afb 52663281 produced -----------------------
  const park = floorViolations(leg(900, () => [10 + 0, 10]), { rounds: 20 });
  must(!park.ok, "the 900/900 park leg read OK: " + JSON.stringify(park.violations.slice(0, 2)));
  eq("the park leg names one floor violation", park.violations.length, 1);
  eq("the park leg's rule", park.violations[0].rule, "floor");
  must(/no ground piece has moved a cell in 20 rounds/.test(park.violations[0].detail),
    "the park leg's detail is: " + park.violations[0].detail);
  eq("the park is dated at the end of the first full window", park.violations[0].round, 19);

  // The same park under the a935afb deal's identity. The deal itself is soak-policy's business; this
  // arm pins that the floor does not care how the board was dealt - it grades the war.
  const a935 = floorViolations(leg(900, (round, side, id) => (side === "blue" ? [38, 52] : [6, 30])), { rounds: 20 });
  must(!a935.ok, "the a935afb 52663281 park deal read OK under the floor");
  must(/no ground piece has moved/.test(a935.violations[0].detail), "the a935afb detail is: " + a935.violations[0].detail);

  // ---- a real war: a scout marches, the garrison stands -------------------------------------------------
  const marching = floorViolations(leg(120, (round, side, id) => {
    if (side === "blue" && id === 1) return [40 + Math.floor(round / 5), 20]; // moves every 5 rounds
    if (side === "red" && id === 1) return [200, 20]; // never ordered: a garrison
    return null;
  }), { rounds: 20 });
  must(marching.ok, "a leg with a marching scout and a standing garrison read " + JSON.stringify(marching.violations.slice(0, 2)));

  // ---- a piece that moved once and then stopped -------------------------------------------------------
  const stopped = floorViolations(leg(80, (round, side, id) => {
    if (side === "blue" && id === 1) return [round === 0 ? 40 : 41, 20]; // one step, then never again
    if (side === "blue" && id === 2) return [60 + Math.floor(round / 5), 30]; // keeps the leg moving
    if (side === "red" && id === 1) return [200, 20];
    return null;
  }), { rounds: 20 });
  must(!stopped.ok, "a scout that moved once and then stopped read OK");
  const stoppedRow = stopped.violations.find((v) => /blue:inf:1/.test(v.detail)) || null;
  must(stoppedRow, "the stopped scout is not named: " + JSON.stringify(stopped.violations));
  eq("the stopped scout's rule", stoppedRow.rule, "floor");

  // ---- the window edges: a 19-round hold is a detour, a 20-round hold is a park -----------------------
  const hold = (rounds) => floorViolations(leg(rounds + 3, (round, side, id) => {
    if (side !== "blue") return null;
    if (id === 2) return [60 + Math.floor(round / 5), 30]; // keeps the leg itself moving
    if (round === 0) return [39, 20]; // one step in, so the piece is marching
    return [round <= rounds + 1 ? 40 : 41, 20];
  }), { rounds: 20 });
  must(hold(19).ok, "a 19-round hold read " + JSON.stringify(hold(19).violations));
  must(!hold(20).ok, "a 20-round hold read OK");

  // ---- peace and held clocks are not a park -----------------------------------------------------------
  const peace = floorViolations(leg(200, () => [10, 10], false), { rounds: 20 });
  must(peace.ok, "a peace-only leg read " + JSON.stringify(peace.violations));
}
