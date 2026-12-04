// PB-468 step 2: an air mission can FAIL, and the port resolves the exe's own odds.
//
// The resolver is FUN_1ac5_0dbe @ 1ac5:0dbe (decompiled.c 8679-8823). Every number graded below is
// read out of that export, not off the manual:
//   * local_e starts at 0x65 (101) and FUN_1ac5_1206 @ 1ac5:1206 (:8863-8905) lowers it to the
//     minimum squared, wrap-aware distance from the TARGET to an enemy aircraft over all 30 slots -
//     no distance filter, so dist^2 100 counts and 101 does not. A NON-READY interceptor's dist^2 is
//     doubled (:8882-8885).
//   * local_a = 0x3c + (nibble > 7 ? 10 : 0) - (local_e >> 1); the fail test is `100 - local_a < roll`
//     (:8729) with roll in 0..99, so the chance is local_a - 1 percent and the boundary roll is
//     100 - local_a EXCLUSIVE: at local_a 10, roll 90 is GREEN and 91 is the first RED.
//   * local_e < 9 (:8730) takes the dogfight FUN_1ac5_1156 @ 1ac5:1156 (:8830-8855) on roll 0x148a;
//     ready 50/25/25 across both-fly / interceptor-lost / attacker-lost, unready 50/40/10 (bit 8
//     clear = not ready). The exe's `return 0` covers TWO branches there - the scrambler never
//     arriving (:8845-8847, no kill) and the interceptor being destroyed (:8849-8851) - so an unready
//     interceptor's 50 is 25 no-engagement + 25 interceptor-lost, and the port keeps them apart.
//   * :8732-8745 splits a plain failure: the top local_a/3 of the failing band is a shoot-down (the
//     roll's parity picks the victim, even or no interceptor = the attacker), the rest ABORT.
//   * FUN_1ac5_0968 @ 1ac5:0968 (:8501-8521) prints an id in 0xe..0x15, `id ^= 1` for one seat, so
//     each id is a seat-flipped PAIR. The abort prints 0x14; a shoot-down returns silently after the
//     kill. PM 11935 orders the attacker's sentence on every failed or aborted mission - a PORT
//     DECISION, recorded where the code says so - and the defender's sentence on a failure it SEES.
//
// Arms:
//   (a) no interceptor: local_e 101, local_a 10; roll 90 flies, 91 fails, and the split is the
//       decoded one (91..96 abort, 97..99 shoot somebody down, parity picking the victim);
//   (b) range: dist^2 100 is found, 101 is not; a non-ready aircraft at dist^2 50 is read as 100;
//   (c) the type nibble adds exactly 10 - carrier (9) and cruiser (8) only, submarine (7) and the
//       land kinds take nothing (config map, PORT DECISION);
//   (d) the dogfight runs at local_e 8 and NOT at 9; its bands are counted over all 100 rolls at both
//       readiness states, in FOUR outcomes, so "no engagement" is never graded as a kill;
//   (e) a flown mission damages the target; a failed one damages nothing and prints the pair;
//   (f) a shoot-down removes the aircraft the branch names, on the right side;
//   (g) the defender reads "We repelled an air mission" only when it can see the cell;
//   (h) a transfer never fails (the exe has no failure path for a rebase);
//   (i) the two exe literals, read from the string table when OPENCHQ_DATA is mounted;
//   (j) the forced air stream is LOOPBACK-ONLY, so no variable settable on the deployed host can
//       fix the odds: token + seed on a 0.0.0.0 server roll unforced, and the suite's own 127.0.0.1
//       server still gets its two zero rolls.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  airRoll,
  dogfightOutcome,
  nearestInterceptor,
  resolveAirMission,
  sendMission,
  typeNibbleOf,
} from "../../server/air.mjs";
import { logLines } from "../../server/log.mjs";
import { draw } from "../../server/rng.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "pb468_air_fail";

const FAILED = "Our air mission failed";
const REPELLED = "We repelled an air mission";

function fail(message) {
  throw new Error("pb468: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

const SITE = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };
const AT = { x: 82, y: 46 };

function plane(id, side, x, y, extra = {}) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, strength: 100, ...extra };
}

function hull(id, side, kind, x, y, extra = {}) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier" || kind === "destroyer";
  return { id, side, kind, x, y, domain: sea ? "sea" : "ground", strength: 100, path: [], pace: 1, ...extra };
}

function match(pieces, extra = {}) {
  return {
    round: 1,
    pieces,
    sites: [SITE],
    capitals: {},
    sides: {},
    era: "1986",
    ...extra,
  };
}

// The stream is forced by finding a STATE that yields the two rolls the arm needs - never by
// stubbing the roll itself, so the draw and its state advance are exercised as production runs them.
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

function arms(events) {
  return (Array.isArray(events) ? events : []).filter((event) => event && event.type === "air_mission_failed");
}

function texts(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => String(line && line.text ? line.text : ""));
}

function lineFor(lines, text) {
  return (Array.isArray(lines) ? lines : []).find((line) => line && String(line.text) === text) || null;
}

export async function run() {
  const config = (rules() && rules().air) || {};
  must(config.intercept && typeof config.intercept === "object", "config has no air.intercept block");
  must(/1ac5:0dbe/.test(String(config.intercept.source)), "the intercept block does not cite the resolver");
  eq("the base percentage is the exe's 0x3c", Number(config.intercept.basePercent), 60);
  eq("the dogfight gate is the exe's 9", Number(config.intercept.dogfightBelow), 9);

  // --- (a) no interceptor: local_e 101, local_a 10, and the strict compare's boundary -----------
  {
    const m = withRolls(match([plane("p1", "blue", 80, 44)]), [89, 0]);
    const flown = resolveAirMission(m, "blue", AT, null);
    eq("(a) with no interceptor local_e is the 0x65 start", flown.localE, 101);
    eq("(a) local_a is 0x3c - (101 >> 1)", flown.localA, 10);
    eq("(a) roll 89 flies", flown.flown, true);
    eq("(a) roll 89 takes no failure branch", flown.branch, "flown");

    const edge = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44)]), [90, 0]), "blue", AT, null);
    eq("(a) roll 90 still flies - the compare is strict, so the chance is local_a - 1", edge.flown, true);

    const red = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44)]), [91, 0]), "blue", AT, null);
    eq("(a) roll 91 is the first failing roll at local_a 10", red.flown, false);
    eq("(a) 91 is inside the abort band (local_a / 3 = 3, so 97..99 shoot down)", red.branch, "aborted");
    eq("(a) an abort kills nobody", red.killed, null);

    // :8732-8745 - the shoot-down band is the top local_a/3 rolls, and the parity picks the victim.
    const shotAttacker = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44)]), [98, 0]), "blue", AT, null);
    eq("(a) roll 98 is a shoot-down", shotAttacker.branch, "shot-down");
    eq("(a) an even roll (or no interceptor) destroys the attacker", shotAttacker.killed, "attacker");
    eq("(a) a shoot-down also fails the mission", shotAttacker.flown, false);
  }

  // --- (b) the interception range and the non-ready doubling -----------------------------------
  {
    const at = { x: 80, y: 44 };
    const hundred = match([plane("p1", "blue", 80, 44), plane("e1", "red", 90, 44)]);
    const found = nearestInterceptor(hundred, "blue", at, 1);
    must(found && found.d2 === 100, "(b) dist^2 100 must count as an interceptor, read " + JSON.stringify(found));
    const oneOhOne = match([plane("p1", "blue", 80, 44), plane("e1", "red", 90, 45)]);
    must(nearestInterceptor(oneOhOne, "blue", at, 1) === null, "(b) dist^2 101 must not count");
    eq("(b) and local_e stays at the 101 start",
      resolveAirMission(withRolls(oneOhOne, [0, 0]), "blue", at, null).localE, 101);

    const ready = match([plane("p1", "blue", 80, 44), plane("e1", "red", 85, 44)]);
    const readyRead = nearestInterceptor(ready, "blue", at, 1);
    must(readyRead && readyRead.d2 === 25, "(b) a ready interceptor five cells out must read dist^2 25, read "
      + JSON.stringify(readyRead));
    const unready = match([plane("p1", "blue", 80, 44), plane("e1", "red", 85, 44, { inactiveUntil: 9 })]);
    const unreadyRead = nearestInterceptor(unready, "blue", at, 1);
    must(unreadyRead && unreadyRead.d2 === 50, "(b) the same aircraft unready must have its dist^2 doubled, read "
      + JSON.stringify(unreadyRead));

    const far = match([plane("p1", "blue", 80, 44), plane("e1", "red", 85, 50, { inactiveUntil: 9 })]);
    eq("(b) unready at dist^2 61 doubles past the start and is ignored", nearestInterceptor(far, "blue", at, 1), null);
  }

  // --- (c) the type nibble adds exactly 10, behind the config map -------------------------------
  {
    eq("(c) a carrier is nibble 9 in the map", typeNibbleOf("carrier"), 9);
    eq("(c) a cruiser is nibble 8", typeNibbleOf("cruiser"), 8);
    eq("(c) a submarine is nibble 7 and takes no bonus", typeNibbleOf("submarine"), 7);
    eq("(c) a tank is nibble 2", typeNibbleOf("tank"), 2);
    eq("(c) a kind the map does not name answers 0 (no invented class)", typeNibbleOf("hovercraft"), 0);
    const bare = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44)]), [0, 0]), "blue", AT, null);
    const sub = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44)]), [0, 0]), "blue", AT, "submarine");
    const cruiser = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44)]), [0, 0]), "blue", AT, "cruiser");
    const carrier = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44)]), [0, 0]), "blue", AT, "carrier");
    eq("(c) nibble 7 adds nothing", sub.localA - bare.localA, 0);
    eq("(c) nibble 8 adds exactly 10", cruiser.localA - bare.localA, 10);
    eq("(c) nibble 9 adds exactly 10", carrier.localA - bare.localA, 10);
  }

  // --- (d) the dogfight gate and both readiness bands ------------------------------------------
  {
    const at = { x: 80, y: 44 };
    // PB-576: ONE call, read twice. The resolver now scrambles the plane it found, so a second
    // mission on the same match would search a doubled distance (8 -> 16) and is no longer the
    // same arm; before the write-back this pair happened to agree because the search was stateless.
    const gate = resolveAirMission(withRolls(match([plane("p1", "blue", 80, 44), plane("e1", "red", 82, 46)]), [0, 60]), "blue", at, null);
    eq("(d) dist^2 8 is a dogfight", gate.localE, 8);
    must(String(gate.branch).startsWith("dogfight"),
      "(d) local_e 8 did not take the dogfight branch, it read " + gate.branch);
    const out = () => match([plane("p1", "blue", 80, 44), plane("e1", "red", 83, 44)]);
    eq("(d) dist^2 9 is not a dogfight", resolveAirMission(withRolls(out(), [0, 60]), "blue", at, null).localE, 9);
    eq("(d) and a roll of 0 flies it", resolveAirMission(withRolls(out(), [0, 60]), "blue", at, null).branch, "flown");

    const count = (ready) => {
      const tally = { 0: 0, 1: 0, 2: 0, 3: 0 };
      for (let roll = 0; roll < 100; roll++) tally[dogfightOutcome(roll, ready)] += 1;
      return tally;
    };
    // Readiness is the status byte's bit 8: SET means ready, so FUN_1ac5_1156's 0x19 edge is the
    // UNREADY aircraft's band. Four outcomes, because the exe's `return 0` is TWO branches: 0 = the
    // scrambler never arrives (:8845-8847, no kill), 3 = the interceptor is destroyed (:8849-8851).
    eq("(d) a ready interceptor's bands are 50/25/25 across both-fly / interceptor-lost / attacker-lost",
      count(true), { 0: 0, 1: 50, 3: 25, 2: 25 });
    eq("(d) an unready interceptor's bands are 50/40/10, and its 50 is 25 no-engagement + 25 interceptor-lost",
      count(false), { 0: 25, 3: 25, 1: 40, 2: 10 });

    // Each outcome reachable through the resolver.
    //
    // PB-576: a plane the resolver FOUND has already been scrambled by FUN_1c0d_0cb4 at
    // decompiled.c:8735-8739 (ready bit cleared) before FUN_1ac5_1156 reads it at :8833, so every
    // resolver-level dogfight flies the 0x19 bands. The ready 0-edge bands stay the pure function's
    // contract for the :8930 caller, counted above.
    const dog = (piece, roll2) => {
      const m = withRolls(match([plane("p1", "blue", 80, 44), piece()]), [0, roll2]);
      return resolveAirMission(m, "blue", at, null);
    };
    // PB-576: a FACTORY, not a shared object. The resolver now mutates the plane it finds, so
    // reusing one instance across arms would let the first call's +4 change the next arm's search.
    const readyPlane = () => plane("e1", "red", 82, 46);
    // Unready doubles the distance, so the dogfight arm has to sit inside 9 AFTER the doubling:
    // (81,45) is dist^2 2 from the target, read as 4.
    const unreadyPlane = () => plane("e1", "red", 81, 45, { inactiveUntil: 9 });
    // PB-576: 10 sits below the unready edge (0x19), so the scrambler never arrives. Before the
    // write-back this read as a ready plane's "both fly".
    eq("(d) a found plane flies the unready bands: roll2 10 is no engagement",
      dog(readyPlane, 10).branch, "dogfight-no-engagement");
    eq("(d) a found plane, roll2 60: the interceptor is lost and the mission lands",
      dog(readyPlane, 60).branch, "dogfight-interceptor-lost");
    eq("(d) a found plane, roll2 80: the attacker is lost", dog(readyPlane, 80).branch, "dogfight-attacker-lost");
    // :8845-8847 - an UNREADY interceptor's low band kills NOTHING. a31d0a0 called this an
    // interceptor loss and destroyed a live aircraft; this arm is what keeps that closed.
    const noShow = dog(unreadyPlane, 10);
    eq("(d) unready, roll2 10: the scrambler never arrives - mission lands, nobody dies",
      noShow.branch, "dogfight-no-engagement");
    eq("(d) unready, roll2 10: no aircraft is destroyed", noShow.killed, null);
    eq("(d) unready, roll2 10: the mission still damages", noShow.flown, true);
    eq("(d) unready, roll2 60: the interceptor IS lost in the 50..74 band",
      dog(unreadyPlane, 60).branch, "dogfight-interceptor-lost");
    eq("(d) unready, roll2 40: both fly", dog(unreadyPlane, 40).branch, "dogfight-aborted");
    eq("(d) unready, roll2 80: the attacker is lost", dog(unreadyPlane, 80).branch, "dogfight-attacker-lost");
    eq("(d) unready, roll2 90: both fly (the 85..99 tail)", dog(unreadyPlane, 90).branch, "dogfight-aborted");
    eq("(d) a lost interceptor does not fail the mission", dog(readyPlane, 60).flown, true);
  }

  // --- (e) a flown mission damages; a failed one does not, and prints both sentences -------------
  {
    const target = hull("t1", "red", "tank", AT.x, AT.y);
    const flown = withRolls(match([plane("p1", "blue", 80, 44), target]), [0, 0]);
    const hit = sendMission(flown, "blue", "p1", "strike", AT);
    must(hit.ok, "(e) the flying strike was refused: " + hit.error);
    eq("(e) a flown strike damages the target", target.strength < 100, true);
    eq("(e) a flown strike prints no failure", arms(hit.events).length, 0);

    // frodo 12138 item 2: the odds ride the LAUNCH and the HIT, not only the failure. Before this,
    // a mission that flew and hit published no roll at all, so the client payload could not show
    // that the stream is per match for exactly the case that proves it.
    const launch = (hit.events || []).find((event) => event && event.type === "strike");
    must(launch, "(e) the flown strike pushed no launch event");
    eq("(e) the launch carries the mission's roll", launch.roll, 0);
    eq("(e) the launch carries the second roll", launch.roll2, 0);
    eq("(e) the launch carries local_a and local_e", [launch.localA, launch.localE], [10, 101]);
    const landed = (hit.events || []).find((event) => event && event.type === "strike_hit");
    must(landed, "(e) the flown strike pushed no strike_hit event");
    eq("(e) the hit carries the same two rolls", [landed.roll, landed.roll2], [launch.roll, launch.roll2]);
    eq("(e) the hit carries local_a and local_e", [landed.localA, landed.localE], [10, 101]);

    const missedTarget = hull("t1", "red", "tank", AT.x, AT.y);
    // A red infantry one cell from the target cell is the defender's eyes for arm (g).
    const watcher = hull("w1", "red", "infantry", AT.x, AT.y + 1);
    const missed = withRolls(match([plane("p1", "blue", 80, 44), missedTarget, watcher]), [91, 0]);
    const result = sendMission(missed, "blue", "p1", "strike", AT);
    must(result.ok, "(e) the failing strike was refused: " + result.error);
    eq("(e) a failed strike damages nothing", missedTarget.strength, 100);
    const [failure] = arms(result.events);
    must(failure, "(e) the failed mission pushed no air_mission_failed event");
    eq("(e) the event says which branch it took", failure.branch, "aborted");
    eq("(e) the event carries both rolls", [failure.roll, failure.roll2], [91, 0]);
    eq("(e) the event carries local_a and local_e", [failure.localA, failure.localE], [10, 101]);

    const mine = logLines(missed, "blue", result.events, 1);
    const own = lineFor(mine, FAILED);
    must(own, "(e) the attacker's log has no failure sentence: " + JSON.stringify(texts(mine)));
    eq("(e) the attacker's line rides the Message Bar", own.bar, true);
    eq("(e) the attacker's line is untagged", own.tag, undefined);
    eq("(e) the attacker's line names no cell", [own.x, own.y], [undefined, undefined]);
    eq("(e) the attacker reads it once", texts(mine).filter((text) => text === FAILED).length, 1);

    const theirs = logLines(missed, "red", result.events, 1);
    const seen = lineFor(theirs, REPELLED);
    must(seen, "(g) the defender that can see the cell has no repelled sentence: " + JSON.stringify(texts(theirs)));
    eq("(g) the defender's line rides the Message Bar", seen.bar, true);
    eq("(g) the defender does not read the attacker's sentence", texts(theirs).includes(FAILED), false);

    // Arm (g): no red piece within sight of the cell -> the defender reads nothing. A bombing run
    // on an EMPTY enemy city is the clean shape: the site is the target, so the defender has no unit
    // at the cell to see it with, and the failure still resolves.
    const redTown = { id: "rs", name: "Red Town", kind: "city", owner: "red", x: AT.x, y: AT.y };
    const blind = withRolls(match([plane("p1", "blue", 80, 44)], { sites: [SITE, redTown] }), [91, 0]);
    const blindResult = sendMission(blind, "blue", "p1", "bomb", AT);
    must(blindResult.ok, "(g) the failing bombing run was refused: " + blindResult.error);
    eq("(g) the bombing run failed", arms(blindResult.events).length, 1);
    const blindLines = texts(logLines(blind, "red", blindResult.events, 1));
    eq("(g) a defender with no eyes on the cell reads no repelled sentence", blindLines.includes(REPELLED), false);
    eq("(g) and the attacker still reads its own line",
      texts(logLines(blind, "blue", blindResult.events, 1)).includes(FAILED), true);
  }

  // --- (f) a shoot-down removes the aircraft the branch names -----------------------------------
  {
    const target = hull("t1", "red", "tank", AT.x, AT.y);
    const m = withRolls(match([plane("p1", "blue", 80, 44), target]), [98, 0]);
    const result = sendMission(m, "blue", "p1", "strike", AT);
    must(result.ok, "(f) the strike was refused: " + result.error);
    eq("(f) the attacker is gone", m.pieces.some((piece) => piece.id === "p1"), false);
    eq("(f) the target is untouched", target.strength, 100);
    const gone = (result.events || []).find((event) => event.type === "destroyed");
    must(gone, "(f) no destroyed event for the shot-down attacker");
    eq("(f) the destroyed event names the attacker's side", gone.side, "blue");
    eq("(f) the attacker still reads its failure", texts(logLines(m, "blue", result.events, 1)).includes(FAILED), true);

    // The other victim: an odd failing roll with an interceptor in range destroys the interceptor
    // and the mission still fails (:8740-8745 then local_10 = 2 returns).
    const target2 = hull("t1", "red", "tank", AT.x, AT.y);
    const escort = plane("e1", "red", 85, 44);
    const m2 = withRolls(match([plane("p1", "blue", 80, 44), target2, escort]), [97, 98]);
    const result2 = sendMission(m2, "blue", "p1", "strike", AT);
    must(result2.ok, "(f) the escorted strike was refused: " + result2.error);
    const lost = (result2.events || []).find((event) => event.type === "destroyed");
    must(lost, "(f) the interceptor's loss is not on the wire");
    eq("(f) an odd failing roll destroys the interceptor", lost.side, "red");
    eq("(f) and the mission still failed", arms(result2.events).length, 1);
    eq("(f) the target is untouched by a repelled strike", target2.strength, 100);
  }

  // --- (h) a transfer never fails --------------------------------------------------------------
  {
    const m = withRolls(match([plane("p1", "blue", 80, 44), plane("e1", "red", 82, 46, { inactiveUntil: 9 })]), [99, 99]);
    const moved = sendMission(m, "blue", "p1", "transfer", { x: 80, y: 44 });
    must(moved.ok, "(h) the transfer was refused: " + moved.error);
    eq("(h) a rebase pushes no failure event", arms(moved.events).length, 0);
    eq("(h) the aircraft is still on the board", m.pieces.some((piece) => piece.id === "p1"), true);
  }

  // --- the stream is on the match, so a reload replays the same two rolls ----------------------
  {
    const one = match([plane("p1", "blue", 80, 44)]);
    const two = match([plane("p1", "blue", 80, 44)]);
    eq("(i) two matches with the same identity roll the same two numbers",
      [airRoll(one), airRoll(one)], [airRoll(two), airRoll(two)]);
    const saved = JSON.parse(JSON.stringify(one));
    eq("(i) a saved stream continues where it left off, not from the seed",
      [airRoll(one), airRoll(one)], [airRoll(saved), airRoll(saved)]);
    eq("(i) and the state rides the match object", Number.isInteger(one.airRng.state), true);
  }

  // --- (j) the forced stream is LOOPBACK-ONLY, so a live host cannot fix the odds ----------------
  // The suite's server is spawned on 127.0.0.1 with the fixture token; the DEPLOYED host holds the
  // same token (live leg accounts register with it) and binds 0.0.0.0. Measured on the live service
  // 2026-12-01: OPENCHQ_TEST_TOKEN present, OPENCHQ_WEB_HOST=0.0.0.0, OPENCHQ_AIR_SEED absent. So
  // the gate has to be the bind address, and both directions are graded here.
  {
    const saved = {
      seed: process.env.OPENCHQ_AIR_SEED,
      token: process.env.OPENCHQ_TEST_TOKEN,
      host: process.env.OPENCHQ_WEB_HOST,
    };
    const firstTwo = (m) => [airRoll(m), airRoll(m)];
    const restore = (key, value) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    try {
      delete process.env.OPENCHQ_AIR_SEED;
      delete process.env.OPENCHQ_TEST_TOKEN;
      delete process.env.OPENCHQ_WEB_HOST;
      const unforced = firstTwo(match([plane("p1", "blue", 80, 44)]));

      process.env.OPENCHQ_AIR_SEED = "10359";
      process.env.OPENCHQ_TEST_TOKEN = "suite-fixture-token";
      process.env.OPENCHQ_WEB_HOST = "0.0.0.0";
      eq("(j) a seed plus a token on a 0.0.0.0 server does NOT fix the rolls",
        firstTwo(match([plane("p1", "blue", 80, 44)])), unforced);

      process.env.OPENCHQ_WEB_HOST = "127.0.0.1";
      eq("(j) the same seed on the suite's loopback server gives its two zero rolls",
        firstTwo(match([plane("p1", "blue", 80, 44)])), [0, 0]);

      delete process.env.OPENCHQ_TEST_TOKEN;
      eq("(j) and loopback without the fixture token does not fix them either",
        firstTwo(match([plane("p1", "blue", 80, 44)])), unforced);
    } finally {
      restore("OPENCHQ_AIR_SEED", saved.seed);
      restore("OPENCHQ_TEST_TOKEN", saved.token);
      restore("OPENCHQ_WEB_HOST", saved.host);
    }
  }

  // --- (i) the two literals, from the string table itself when the extract is mounted ----------
  const data = process.env.OPENCHQ_DATA || "";
  const table = data ? path.join(data, "data", "exe_strings.txt") : "";
  if (table && existsSync(table)) {
    const lines = readFileSync(table, "utf8").split("\n");
    eq("(i) exe_strings.txt:449 is the attacker's sentence", lines[448], FAILED);
    eq("(i) exe_strings.txt:630 is the defender's sentence", lines[629], REPELLED);
  } else {
    console.log("pb468_air_fail: OPENCHQ_DATA is not mounted, so the string table read is SKIPPED " +
      "(the two literals are pinned against the export's addresses in the code comment)");
  }

  console.log("pb468_air_fail: local_e 101/100/101-bounds and the non-ready doubling; local_a 10 with " +
    "roll 90 green and 91 red; nibble 8/9 add exactly 10; dogfight at dist^2 8 not 9, bands " +
    "50/25/25 ready and 50/40/10 unready (the unready 50 is 25 no-engagement + 25 interceptor-lost, " +
    "and nothing dies in the first of them); a failed strike damages nothing and prints " +
    "\"Our air mission failed\" / \"We repelled an air mission\" (sight-gated); a shoot-down removes " +
    "the aircraft the branch names; a transfer never fails");
}
