// PB-463 node leg: "We repelled an air mission" (exe_strings.txt:630; PM 11864).
//
// AUDIT, measured before the code was written: the port says NOTHING about a failed enemy air
// mission because it has no air defense at all -- no interceptor, no flak, no dogfight, no
// mission-failure roll (grep web/server for "intercept|repel|flak|anti-air" finds only the
// scramble's own sentence; air.mjs resolves a strike, a bombing run, a paradrop, a transfer and a
// CAP, and every ordered mission executes). The manual p.25 failure states ("an aborted mission",
// "your plane being shot down") are a die roll this port never makes.
//
// The one outcome the port CAN represent is a mission that went in and landed nothing: a `strike`
// event with no strike_hit and no destroyed piece credited to that plane in the same batch. That is
// the hook -- PORT DECISION, UNVERIFIED as the original's call site -- and the DEFENDER reads the
// original's own failure sentence for it, on the bar and in the Log, once per mission.
//
// Arms:
//   (a) an enemy strike that lands nothing reads "We repelled an air mission" exactly once, with
//       bar:true, and no digits;
//   (b) a successful enemy strike does NOT read it -- the defender keeps "an enemy strike went in";
//   (c) our own strike reads "an aircraft flew a strike" and never the repel sentence (it is the
//       defender's line);
//   (d) the line is on the MESSAGE BAR: bar:true, untagged, ring-worthy, painted at levels 3/2/1/0;
//   (e) a rebuild of the same round is idempotent: one line, not two;
//   (f) an enemy strike the defender cannot see reads nothing at all (the legibility gate is the
//       same one every enemy line uses).
import { openMatch } from "../../server/match.mjs";
import { sendMission } from "../../server/air.mjs";
import { logLines } from "../../server/log.mjs";
import { emptyLog, appendLog, paintedLines } from "../../public/logview.mjs";
import { emptyBar, pushMessage, ringWorthy } from "../../public/msgbar.mjs";
import { MESSAGE_LEVELS } from "../../public/messagelevel.mjs";

export const name = "pb463_repelled_air";

function plane(id, side, x, y) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, inactiveUntil: 0, strength: 100, maxStrength: 100,
  };
}

function tank(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
  };
}

// Blue holds New York with a plane on it; Red holds a base four cells south with its own plane, and
// a blue tank stands six cells north of that base. Every strike target below sits inside the
// restricted air radius (6, config) and, except in arm (f), inside blue's sight (8, config).
function board() {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.round = 10;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sides.blue.fuel = 5000;
  match.sides.red.fuel = 5000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 30, name: "Minsk Base", x: 80, y: 44, kind: "base", type: 3, owner: "red" },
  ];
  match.pieces = [
    plane("blue:plane", "blue", 80, 40),
    plane("red:plane", "red", 80, 44),
    tank("blue:tank", "blue", 80, 38),
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 80, y: 44 } };
  return match;
}

const repelled = (lines) => lines.filter((line) => String((line && line.text) || "") === "We repelled an air mission");
const hasDigits = (text) => /\d/.test(String(text || ""));

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb463: " + message);
  };

  // ---- (a) an enemy strike that lands nothing ------------------------------------------------
  const missBoard = board();
  const miss = sendMission(missBoard, "red", "red:plane", "strike", { x: 80, y: 39 });
  expect(!miss.error, "(a) the red strike order was refused: " + miss.error);
  expect((miss.events || []).filter((event) => event.type === "strike").length === 1,
    "(a) the strike order produced no strike event");
  const missBlue = logLines(missBoard, "blue", miss.events, missBoard.round);
  const repel1 = repelled(missBlue);
  expect(repel1.length === 1, "(a) an enemy strike that landed nothing produced " + repel1.length +
    " repel lines, not one: " + JSON.stringify(missBlue));
  expect(hasDigits(repel1[0].text) === false, "(a) the repel line carries a number: " + repel1[0].text);

  // ---- (b) a successful enemy strike does not read it ----------------------------------------
  const hitBoard = board();
  const hit = sendMission(hitBoard, "red", "red:plane", "strike", { x: 80, y: 38 });
  expect(!hit.error, "(b) the red strike on the tank was refused: " + hit.error);
  expect((hit.events || []).some((event) => event.type === "strike_hit"),
    "(b) the strike on the tank recorded no hit: " + JSON.stringify(hit.events));
  const hitBlue = logLines(hitBoard, "blue", hit.events, hitBoard.round);
  expect(repelled(hitBlue).length === 0, "(b) a successful enemy strike read \"We repelled an air mission\": " +
    JSON.stringify(repelled(hitBlue)));
  expect(hitBlue.some((line) => String(line.text) === "an enemy strike went in"),
    "(b) a successful enemy strike lost its own defender sentence: " + JSON.stringify(hitBlue.map((line) => line.text)));

  // ---- (c) our own strike never reads the defender's sentence --------------------------------
  const ownBoard = board();
  const own = sendMission(ownBoard, "blue", "blue:plane", "strike", { x: 80, y: 41 });
  expect(!own.error, "(c) the blue strike order was refused: " + own.error);
  const ownBlue = logLines(ownBoard, "blue", own.events, ownBoard.round);
  expect(repelled(ownBlue).length === 0, "(c) our own strike read \"We repelled an air mission\": " +
    JSON.stringify(repelled(ownBlue)));
  expect(ownBlue.some((line) => String(line.text) === "an aircraft flew a strike"),
    "(c) our own strike lost its attacker sentence: " + JSON.stringify(ownBlue.map((line) => line.text)));

  // ---- (d) on the bar: bar:true, untagged, ring-worthy, painted at every level ----------------
  expect(repel1[0].bar === true, "(d) the repel line is not on the message bar: " + JSON.stringify(repel1[0]));
  expect(!repel1[0].tag, "(d) the repel line carries a warning tag: " + JSON.stringify(repel1[0].tag));
  expect(ringWorthy(repel1[0]) === true, "(d) the repel line is not ring-worthy");
  const ring = emptyBar();
  expect(pushMessage(ring, repel1[0]) === 1, "(d) the ring refused the repel line");
  expect(ring.lines.length === 1 && String(ring.lines[0].text) === "We repelled an air mission",
    "(d) the ring did not hold the repel line: " + JSON.stringify(ring.lines.map((line) => line.text)));
  const booked = emptyLog();
  appendLog(booked, missBlue);
  for (const level of MESSAGE_LEVELS) {
    expect(paintedLines(booked, level).some((line) => String(line.text) === "We repelled an air mission"),
      "(d) level " + level + " hid the repel line, which is not a warning");
  }

  // ---- (e) a rebuild is idempotent ------------------------------------------------------------
  const rebuilt = logLines(missBoard, "blue", miss.events, missBoard.round);
  expect(repelled(rebuilt).length === 1, "(e) rebuilding the round produced " + repelled(rebuilt).length +
    " repel lines, not one");

  // ---- (f) an enemy strike out of sight reads nothing ----------------------------------------
  const farBoard = board();
  farBoard.pieces = [
    plane("red:plane:far", "red", 80, 44),
    tank("blue:tank:far", "blue", 60, 30),
  ];
  const far = sendMission(farBoard, "red", "red:plane:far", "strike", { x: 86, y: 44 });
  expect(!far.error, "(f) the far strike order was refused: " + far.error);
  expect((far.events || []).some((event) => event.type === "strike"),
    "(f) the far strike produced no event");
  const farBlue = logLines(farBoard, "blue", far.events, farBoard.round);
  expect(repelled(farBlue).length === 0, "(f) an enemy strike 26 cells from the nearest blue piece read a repel line");
  expect(farBlue.some((line) => String(line.text) === "an enemy strike went in") === false,
    "(f) an enemy strike out of sight still reached the defender's log: " +
      JSON.stringify(farBlue.map((line) => line.text)));

  console.log(
    "pb463_repelled_air: \"" + repel1[0].text + "\" once on a zero-hit enemy strike, bar:true and painted at " +
      MESSAGE_LEVELS.join("/") + "; a strike that hits keeps \"an enemy strike went in\"; own and unseen strikes silent"
  );
}
