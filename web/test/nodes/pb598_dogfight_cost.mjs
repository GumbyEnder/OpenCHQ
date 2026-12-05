// PB-598: the dogfight's OWN four rounds. FUN_1ac5_0dbe @ 1ac5:0dbe writes the scramble cost at
// :8739 (FUN_1c0d_0cb4(found plane, 4)) and then, inside FUN_1ac5_1156 @ 1ac5:1156, calls the SAME
// routine again at :8844 with 4 - before it reads the second roll at :8845. FUN_1c0d_0cb4 ADDS to
// the low nibble of 0x13a0 and clamps at 0xF (:9555-9559), so the two writes compose:
//
//   a scrambler that REACHES the mission  4 + 4            = 8 rounds (ready at the start)
//   one already away                       owed + 4 + 4    = owed + 8, capped 15
//   a scramble at range (local_e >= 9)     the :8739 4 only
//
// Manual p.24 prints "inactive for only four rounds" for CAP, which is the DISTANT case; the exe's
// close dogfight double-charges. This pin is the code's reading (MANUAL-CONTRADICTED), and the
// distant arm is the control that keeps the second write from leaking out of the dogfight branch -
// it runs FIRST, so a resolver that charges 8 for every scramble reds the control by name instead of
// accidentally satisfying the dogfight arm.
//
// Arms:
//   (a) CONTROL: a plane at dist^2 100 (a scramble, local_e 100) owes exactly 4, not 8;
//   (b) a READY plane that reaches the mission owes 8 - on the no-engagement roll and on both-fly -
//       and the interceptor's death is a different branch (the timer is moot once the plane is gone);
//   (c) a plane already owing 3 owes 11 after the dogfight (ADD, not reset);
//   (d) a plane already owing 10 ends at the exe's clamp, 15 (14 + 4 capped);
//   (e) the ATTACKER still owes the mission's 8, and only 8 - the second write is the interceptor's;
//   (f) a mission with no enemy aircraft in range scrambles nobody.
import {
  inactiveRounds,
  resolveAirMission,
  sendMission,
  SCRAMBLE_ROUNDS,
  UNREADY_CAP,
} from "../../server/air.mjs";
import { draw } from "../../server/rng.mjs";

export const name = "pb598_dogfight_cost";

function fail(message) {
  throw new Error("pb598: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

const HOME = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };
const AT = { x: 82, y: 46 };
const ROUND = 1;

function plane(id, side, x, y, extra = {}) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, strength: 100, ...extra };
}

function hull(id, side, kind, x, y, extra = {}) {
  return { id, side, domain: "ground", kind, x, y, path: [], strength: 100, ...extra };
}

function match(pieces, extra = {}) {
  return {
    round: ROUND,
    pieces,
    sites: [HOME],
    capitals: {},
    sides: {},
    era: "1986",
    ...extra,
  };
}

function stateFor(pair) {
  const [want1, want2] = pair;
  for (let state = 1; state < 200000; state++) {
    const first = draw(state);
    if (Math.floor(first.value * 100) !== want1) continue;
    const second = draw(first.state);
    if (Math.floor(second.value * 100) !== want2) continue;
    return state;
  }
  fail("no stream state yields rolls " + JSON.stringify(pair));
  return 0;
}

function withRolls(m, pair) {
  m.airRng = { state: stateFor(pair) };
  return m;
}

// dist^2 4 from AT - inside the exe's `local_e < 9` dogfight gate.
const dogfighter = (extra = {}) => plane("e1", "red", 84, 46, extra);
// dist^2 100 - found by the scan (101 start, strict compare) but far outside the dogfight gate.
const distant = (extra = {}) => plane("e1", "red", 92, 46, extra);

export async function run() {
  eq("the scramble write is the exe's 4", SCRAMBLE_ROUNDS, 4);
  eq("the timer clamps at the exe's 15", UNREADY_CAP, 15);

  // --- (a) CONTROL FIRST: a scramble at range stays the exe's 4 --------------------------------
  {
    const far = distant();
    const m = withRolls(match([plane("p1", "blue", 80, 44), far]), [0, 40]);
    eq("(a) the control: a ready plane owes nothing before the mission", inactiveRounds(far, ROUND), 0);
    const result = resolveAirMission(m, "blue", AT, null);
    eq("(a) dist^2 100 is a scramble, not a dogfight", result.localE, 100);
    eq("(a) the mission flies", result.branch, "flown");
    eq("(a) a scramble at range costs 4 and no more", inactiveRounds(far, ROUND), 4);
  }

  // --- (b) a ready plane that reaches the mission owes 8 ---------------------------------------
  {
    const noEngage = dogfighter();
    const m = withRolls(match([plane("p1", "blue", 80, 44), noEngage]), [0, 10]);
    const result = resolveAirMission(m, "blue", AT, null);
    eq("(b) dist^2 4 takes the dogfight branch", result.branch, "dogfight-no-engagement");
    must(result.interceptor && result.interceptor.id === "e1",
      "(b) the resolver did not name the interceptor: " + JSON.stringify(result.interceptor));
    eq("(b) a dogfight costs the exe's SECOND 4 on top of the scramble's 4",
      inactiveRounds(noEngage, ROUND), 8);
    eq("(b) the stored timer is now + 8", noEngage.inactiveUntil, ROUND + 8);

    const bothFly = dogfighter();
    const m2 = withRolls(match([plane("p1", "blue", 80, 44), bothFly]), [0, 40]);
    const aborted = resolveAirMission(m2, "blue", AT, null);
    eq("(b) roll2 40 is both fly", aborted.branch, "dogfight-aborted");
    eq("(b) and both fly still costs the interceptor 8", inactiveRounds(bothFly, ROUND), 8);

    const lost = dogfighter();
    const m3 = withRolls(match([plane("p1", "blue", 80, 44), lost]), [0, 60]);
    const killed = resolveAirMission(m3, "blue", AT, null);
    eq("(b) roll2 60 destroys the interceptor instead of charging it",
      [killed.branch, killed.killed], ["dogfight-interceptor-lost", "interceptor"]);
  }

  // --- (c) an already-away plane ADDS 8 --------------------------------------------------------
  {
    const away = dogfighter({ inactiveUntil: ROUND + 3 }); // dist^2 4 -> read 8, still inside 9
    const m = withRolls(match([plane("p1", "blue", 80, 44), away]), [0, 40]);
    const result = resolveAirMission(m, "blue", AT, null);
    eq("(c) the unready plane is still found (doubled dist^2 8)", result.localE, 8);
    eq("(c) 3 owed + 4 scramble + 4 dogfight", inactiveRounds(away, ROUND), 11);
  }

  // --- (d) the clamp is the exe's 15 -----------------------------------------------------------
  {
    const nearly = dogfighter({ inactiveUntil: ROUND + 10 }); // doubled dist^2 8
    const m = withRolls(match([plane("p1", "blue", 80, 44), nearly]), [0, 40]);
    resolveAirMission(m, "blue", AT, null);
    eq("(d) 10 + 4 is 14, and the second 4 clamps at 15", inactiveRounds(nearly, ROUND), 15);
    eq("(d) the stored timer is now + 15", nearly.inactiveUntil, ROUND + 15);
  }

  // --- (e) the attacker is charged once, by the launch ------------------------------------------
  {
    const target = hull("t1", "red", "tank", AT.x, AT.y);
    const screen = dogfighter();
    const p1 = plane("p1", "blue", 80, 44);
    const m = withRolls(match([p1, target, screen]), [0, 40]);
    const order = sendMission(m, "blue", "p1", "strike", AT);
    must(order.ok, "(e) the strike was refused: " + order.error);
    eq("(e) the aborted mission damages nothing", target.strength, 100);
    eq("(e) the attacker owes the mission's 8, not 16", inactiveRounds(p1, ROUND), 8);
    eq("(e) the interceptor owes its own 8", inactiveRounds(screen, ROUND), 8);
  }

  // --- (f) no enemy aircraft in range: nobody is touched ---------------------------------------
  {
    const m = withRolls(match([plane("p1", "blue", 80, 44)]), [0, 40]);
    const result = resolveAirMission(m, "blue", AT, null);
    eq("(f) no interceptor", result.interceptor, null);
    eq("(f) the plain-roll range is the 0x65 start", result.localE, 101);
    eq("(f) the attacker carries no idle plane's timer", m.pieces[0].inactiveUntil, undefined);
  }
}
