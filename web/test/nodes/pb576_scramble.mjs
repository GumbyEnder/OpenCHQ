// PB-576: the scramble write-back. FUN_1ac5_0dbe @ 1ac5:0dbe finds the nearest enemy aircraft with
// FUN_1ac5_1206 and then calls FUN_1c0d_0cb4(that aircraft, 4) at decompiled.c:8735-8739 - BEFORE
// the dogfight branch at :8741. FUN_1c0d_0cb4 adds 4 to the plane's low timing nibble (0x13a0,
// clamped at 0xF) and clears its ready bit (0x1364 & 0xf7). So a plane in range is scrambled by
// every mission, whether that mission goes on to dogfight, fails, or lands.
//
// Arms (PM 13193 AC3, plus the two the write needs to be honest):
//   (a) ready enemy at dist^2 100 is scrambled (+4, ready cleared); at 101 it is not;
//   (b) not-ready enemy found at dist^2 49 (read as 98) gets +4 ON its existing 3, and at dist^2 64
//       (read as 128) it is out of range and untouched;
//   (c) the cap is the exe's 15: a plane already owing 13 ends at 15, not 17;
//   (d) only the NEAREST of two is touched;
//   (e) a plane scrambled at the range edge no longer intercepts the next mission that round (its
//       doubled distance is 200 >= 101), which is the card's "can't intercept while inactive";
//   (f) a TRANSFER never scrambles: sendMission routes it to FUN_1ac5_09c4's port before the
//       resolver, the exe's transfer path is a separate function, and manual 803 exempts it.
//
// The roll stream is forced by finding a STATE that yields the two rolls, never by stubbing
// airRoll, the same way pb468_air_fail does it.
import {
  inactiveRounds,
  resolveAirMission,
  scrambleAircraft,
  sendMission,
  SCRAMBLE_ROUNDS,
  UNREADY_CAP,
} from "../../server/air.mjs";
import { draw } from "../../server/rng.mjs";

export const name = "pb576_scramble";

function fail(message) {
  throw new Error("pb576: " + message);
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

const STILL = [0, 0];

export async function run() {
  eq("the scramble's rounds are the exe's 4", SCRAMBLE_ROUNDS, 4);
  eq("the write is capped at the exe's 15", UNREADY_CAP, 15);

  // --- (a) the range edge, and a ready plane loses exactly 4 --------------------------------
  {
    const near = plane("e1", "red", 92, 46); // dx 10 from AT -> dist^2 100
    const m = withRolls(match([plane("p1", "blue", 80, 44), near]), STILL);
    eq("(a) the control: the ready plane owes nothing before the mission", inactiveRounds(near, ROUND), 0);
    const result = resolveAirMission(m, "blue", AT, null);
    eq("(a) dist^2 100 is inside the scan", result.localE, 100);
    eq("(a) the plane in range is scrambled for the exe's 4", inactiveRounds(near, ROUND), 4);
    eq("(a) the write is from now, not added to an elapsed timer", near.inactiveUntil, ROUND + 4);

    const out = plane("e2", "red", 93, 46); // dx 11 -> dist^2 121
    const m2 = withRolls(match([plane("p1", "blue", 80, 44), out]), STILL);
    const miss = resolveAirMission(m2, "blue", AT, null);
    eq("(a) dist^2 121 is outside the scan", miss.localE, 101);
    eq("(a) a plane out of range is not scrambled", inactiveRounds(out, ROUND), 0);
    eq("(a) and carries no timer at all", out.inactiveUntil, undefined);
  }

  // --- (b) an already-away plane is found on its doubled distance, and +4 ADDS --------------
  {
    const away = plane("e1", "red", 89, 46, { inactiveUntil: ROUND + 3 }); // dist^2 49 -> read 98
    const m = withRolls(match([plane("p1", "blue", 80, 44), away]), STILL);
    const result = resolveAirMission(m, "blue", AT, null);
    eq("(b) the doubled distance is what the search kept", result.localE, 98);
    eq("(b) +4 lands ON the 3 it already owed", inactiveRounds(away, ROUND), 7);
    eq("(b) the timer is now + 7", away.inactiveUntil, ROUND + 7);

    const out = plane("e2", "red", 90, 46, { inactiveUntil: ROUND + 3 }); // dist^2 64 -> read 128
    const m2 = withRolls(match([plane("p1", "blue", 80, 44), out]), STILL);
    eq("(b) the doubled distance is out of range", resolveAirMission(m2, "blue", AT, null).localE, 101);
    eq("(b) so its timer is untouched", inactiveRounds(out, ROUND), 3);
  }

  // --- (c) the cap -------------------------------------------------------------------------
  {
    const nearly = plane("e1", "red", 92, 46, { inactiveUntil: ROUND + 13 });
    scrambleAircraft(nearly, ROUND);
    eq("(c) 13 + 4 is clamped to the exe's 15", inactiveRounds(nearly, ROUND), 15);
    eq("(c) the stored timer is now + 15", nearly.inactiveUntil, ROUND + 15);
  }

  // --- (d) only the nearest is touched ------------------------------------------------------
  {
    const nearest = plane("e1", "red", 87, 46); // dist^2 25
    const farther = plane("e2", "red", 89, 46); // dist^2 49
    const m = withRolls(match([plane("p1", "blue", 80, 44), farther, nearest]), STILL);
    const result = resolveAirMission(m, "blue", AT, null);
    eq("(d) the search names the nearest plane", result.interceptor && result.interceptor.id, "e1");
    eq("(d) the nearest is scrambled", inactiveRounds(nearest, ROUND), 4);
    eq("(d) the farther one is untouched", inactiveRounds(farther, ROUND), 0);
  }

  // --- (e) a plane scrambled at the edge cannot answer the next mission that round ----------
  {
    const edge = plane("e1", "red", 92, 46); // 100, then 200 while it owes 4
    const m = withRolls(match([plane("p1", "blue", 80, 44), edge]), STILL);
    resolveAirMission(m, "blue", AT, null);
    eq("(e) the first mission scrambled it", inactiveRounds(edge, ROUND), 4);
    const second = withRolls(match(m.pieces), STILL);
    second.airRng = { state: stateFor([0, 0]) };
    const again = resolveAirMission(second, "blue", AT, null);
    eq("(e) the next mission finds no interceptor", again.interceptor, null);
    eq("(e) and flies on the plain-roll range", again.localE, 101);
    eq("(e) the plane still owes its scramble", inactiveRounds(edge, ROUND), 4);
  }

  // --- (f) a bombing run is a mission too: the same write-back fires ------------------------
  {
    const redTown = { id: "rt", name: "Red Town", kind: "city", owner: "red", x: AT.x, y: AT.y };
    const enemy = plane("e1", "red", 92, 46); // dist^2 100 from the target
    const m = withRolls(match([plane("p1", "blue", 80, 44), enemy], { sites: [HOME, redTown] }), STILL);
    const bomb = sendMission(m, "blue", "p1", "bomb", AT);
    must(bomb.ok, "(f) the bombing run was refused: " + bomb.error);
    must((bomb.events || []).some((event) => event && event.type === "bomb_hit"),
      "(f) the bombing run did not land");
    eq("(f) the plane in range is scrambled by a bombing run too", inactiveRounds(enemy, ROUND), 4);
  }

  // --- (g) a transfer is not a mission and does not scramble --------------------------------
  {
    const dest = { id: "dest", name: "Dest", kind: "city", owner: "blue", x: 85, y: 44 };
    const enemy = plane("e1", "red", 90, 44);
    const p1 = plane("p1", "blue", 80, 44);
    const m = match([p1, enemy], { sites: [HOME, dest] });
    const moved = sendMission(m, "blue", "p1", "transfer", { x: 85, y: 44 });
    must(moved.ok, "(g) the transfer was refused: " + moved.error);
    eq("(g) the plane rebased", [p1.x, p1.y], [85, 44]);
    eq("(g) the enemy plane in range is NOT scrambled by a transfer", inactiveRounds(enemy, ROUND), 0);
    eq("(g) the transfer charges its own 8 rounds", inactiveRounds(p1, ROUND), 8);
  }
}
