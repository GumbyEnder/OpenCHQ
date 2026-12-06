// PB-526 pin: an air transfer leaves the plane unready 8 ROUNDS, not 4, and the exe has no
// readiness gate on the transfer - the charge STACKS onto any wait the plane already carries,
// capped at 15.
//
// The exe: FUN_1ac5_09c4 @ 1ac5:09c4 (decompiled.c:8524-8573) validates owner, target site side and
// range, then at :8567 pushes 8 into FUN_1c0d_0cb4 (CHQ_unpacked.EXE file 0xed39:
// `mov ax,0x8; push ax; push bx; call 0c0d:0cb4`). FUN_1c0d_0cb4 ADDS n to the low nibble of
// piece[0x13a0], capped 0xF, and clears ready bit 8; the round pass decrements once per round and
// sets bit 8 at 0 (decompiled.c:4822-4833). The old config's 4 was the engaged interceptor's cost
// (decompiled.c:8739, :8930), a different rule.
//
// Producer: web/server/air.mjs transferPlane, reached through sendMission(..., "transfer", target).
//
// The citable note for this branch - PB-620's report-only record - is
// docs/re/AIR_TRANSFER_UNREADY.md (FUN_1ac5_09c4, decompiled.c :8567, file 0xED39 mov ax,0x8).
// That card added no arm: this file and its mutant battery already pin the value.
//
// Arms match the PM 12583 s3 AC letters:
//   (a) an unready plane (5 rounds left) transfers, is NOT refused, and ends at 13; the briefing
//       still offers the transfer to an unready plane.
//   (b) the config is 8 with the exe citation (and no "no air path" sentence); a ready transfer is
//       8; 12 left lands on the 15 cap; a transfer never shortens the wait (2 left -> 10).
//   (c) the mutant row lives in web/test/mutants/pb526_air_transfer_mutants.py.
import { warMatch } from "../wartime.mjs";
import { airBriefing, sendMission } from "../../server/air.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "pb526_air_transfer";

const ROUND = 10;
const PLANE = "blue:air:526";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function ok(value, label) {
  if (!value) fail(label);
}

function board(unready = 0) {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "Near Base", x: 83, y: 43, kind: "base", type: 3, owner: "blue" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 95, y: 50 } };
  match.pieces = [{
    id: PLANE, side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: ROUND + unready,
  }];
  return match;
}

const planeOf = (match) => match.pieces.find((piece) => piece.id === PLANE);
const leftOf = (match) => Number(planeOf(match).inactiveUntil) - ROUND;

export async function run() {
  const air = rules().air || {};

  // ---- (b) the number and its source --------------------------------------------------------
  {
    eq(Number(air.transferRounds), 8, "b: config air.transferRounds");
    const src = String(air.transferRoundsSource || "");
    ok(/FUN_1ac5_09c4/.test(src), "b: the source note does not cite FUN_1ac5_09c4");
    ok(/0xed39/i.test(src), "b: the source note does not cite CHQ_unpacked.EXE file 0xed39");
    ok(!/decompiled\.c has no air path/i.test(src), "b: the source note still claims decompiled.c has no air path");
    ok(/8567/.test(src), "b: the source note does not cite :8567, the charge site");
  }

  // ---- (b) a ready plane is charged exactly 8 ------------------------------------------------
  {
    const match = board(0);
    const order = sendMission(match, "blue", PLANE, "transfer", { x: 83, y: 43 });
    if (order.error) fail("b: a ready plane's transfer was refused: " + order.error);
    eq(leftOf(match), 8, "b: a ready plane's transfer leaves it unready");
    const [line] = airBriefing(match, "blue");
    eq(line.ready, false, "b: the transferred plane still reads ready");
    eq(line.roundsLeft, 8, "b: the badge's rounds left");
  }

  // ---- (a) an UNREADY plane may transfer, and the charge stacks ------------------------------
  {
    const match = board(5);
    const [before] = airBriefing(match, "blue");
    eq(before.ready, false, "a: the fixture's plane must start unready");
    ok(before.missions.some((mission) => mission.mode === "transfer"),
      "a: the briefing withholds the transfer from an unready plane; the exe has no readiness gate");
    const order = sendMission(match, "blue", PLANE, "transfer", { x: 83, y: 43 });
    if (order.error) fail("a: an unready plane (5 rounds left) was refused its transfer: " + order.error);
    eq(leftOf(match), 13, "a: 5 remaining + 8 must be 13, not a reset to 8");
    eq(planeOf(match).x, 83, "a: the unready plane did not rebase");
  }

  // ---- (b) the cap, and never shortening a wait ----------------------------------------------
  {
    const capped = board(12);
    const order = sendMission(capped, "blue", PLANE, "transfer", { x: 83, y: 43 });
    if (order.error) fail("b: an unready plane (12 left) was refused its transfer: " + order.error);
    eq(leftOf(capped), 15, "b: 12 remaining + 8 must clamp to 15 (the exe's 0xF nibble)");

    const short = board(2);
    const again = sendMission(short, "blue", PLANE, "transfer", { x: 83, y: 43 });
    if (again.error) fail("b: an unready plane (2 left) was refused its transfer: " + again.error);
    eq(leftOf(short), 10, "b: a transfer must ADD to the wait, never shorten it (2 + 8)");
  }
}
