// PB-452a node leg: the two crisis lines the message bar carries for submarines (PM 11768).
//
//   "Enemy sub spotted in the "  (exe_strings.txt:255; manual p.19 l.504 "Enemy sub spotted in the
//                                North Atlantic")
//   "Our carrier engaged in the " (exe_strings.txt:450; manual p.44 l.1280: "Don't ignore 'Carrier
//                                Engaged' warning messages. This can sometimes mean that an enemy
//                                sub, not yet spotted, has been detected somewhere in the area.")
//
// The sea half of both sentences is PB-455's to earn; until cell->sea exists the port prints the
// part it can prove. What this leg pins:
//   A. a real 1942 contact: a red sub two cells from a blue carrier ticks into a fight, and blue's
//      log carries EXACTLY ONE "Our carrier engaged" line, tagged "engaged", whose cell is the
//      CARRIER's - never the sub's. The same round carries "Enemy sub spotted" for the sighting.
//   B. the warning is per DETECTION, not per round: a second round of the same contact adds none,
//      and a sub that leaves the area and comes back raises it again.
//   C. the control: the same sub next to a blue CRUISER raises nothing - the line is about a
//      carrier, not about "a ship is in range".
//   D. the level gate (AC3): the line paints at level 3 and is hidden at 2, 1 and 0; the strip's
//      newest crisis at 3 is this line, at 2 it is not.
//   E. the sighting wording on a real board: a moving sub inside radar with no contact reads
//      "Enemy sub spotted" - no place clause, no digits - once per spotting, and a surface hull in
//      the same slot still reads "an enemy is in sight ..." (the old sentence is not lost).
//   F. the peace gate: at the cold-war peace a sub near a carrier is not an engagement.
import { openMatch } from "../../server/match.mjs";
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { forSeat } from "../../server/view.mjs";
import { sightRadius2 } from "../../server/rules.mjs";
import { emptyLog, appendLog, newestCrisis, paintedLines } from "../../public/logview.mjs";
import { MESSAGE_LEVELS } from "../../public/messagelevel.mjs";

export const name = "pb452a_carrier";
// PB-1008: the carrier arms read ctx.config (sightCells) and report through ctx.fail in-process;
// the bare {} census ctx cannot grade it - the first failed expect calls the undefined fail.
// Declaring requiresCtx makes _only.mjs hand the pin run.mjs's makeContext: the suite's own
// ctx shape (fail/config), no server, because nothing here touches the wire.
export const requiresCtx = true;

function seaPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, credit: 0, transport: false, ...extra,
  };
}

// A horizontal run of cells with no site within six cells, so no militia and no capture can colour
// the round: the only thing happening is the piece pair under test.
function openRun(match, width) {
  const sites = match.sites || [];
  for (let y = 5; y < 70; y += 1) {
    for (let x = 5; x < CELL_W - 20; x += 1) {
      let clear = true;
      for (let i = 0; i < width && clear; i += 1) {
        for (const site of sites) {
          const dx = Math.abs(Number(site.x) - (x + i));
          const dy = Math.abs(Number(site.y) - y);
          if (Math.max(dx, dy) <= 6) { clear = false; break; }
        }
      }
      if (clear) return { x, y };
    }
  }
  return null;
}

const engagedLines = (lines) => lines.filter((line) => /^Our carriers? engaged$/.test(String((line && line.text) || "")));
const spottedLines = (lines) => lines.filter((line) => line && line.tag === "spotted");
const hasDigits = (text) => /\d/.test(String(text || ""));

export async function run(ctx) {
  const { fail, config } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb452a: " + message);
  };
  const sight = Number(config && config.sightCells);
  expect(Number.isInteger(sight) && sight > 0, "config.sightCells is not a positive integer");
  // PB-762: the carrier's own radius is 37 dist2 (class 4); the sighting fixture puts the boat one
  // dist2 inside that border, at (6,1).
  const carrierR2 = Number(sightRadius2({ kind: "carrier" }));
  expect(Number.isInteger(carrierR2) && carrierR2 === 37, "a carrier viewer is not class 4 (37 dist2)");
  const cruiserR2 = Number(sightRadius2({ kind: "cruiser" }));
  expect(Number.isInteger(cruiserR2) && cruiserR2 === 26, "a cruiser viewer is not class 3 (26 dist2)");

  // ---- A. a real contact: the carrier warning, once, on the carrier's cell ---------------------
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  const at = openRun(board, 24);
  expect(Boolean(at), "(a) the 1942 board carries no open run of 24 site-free cells");
  const carrier = seaPiece("blue:carrier:452a", "blue", "carrier", at.x, at.y);
  const sub = seaPiece("red:sub:452a", "red", "submarine", at.x + 2, at.y);
  board.pieces = [carrier, sub];
  const first = tickMatch(board);
  expect(Number(board.round) === 1, "(a) the first tick did not land on round 1 (round " + board.round + ")");

  // The sub is in contact, so it is visible and the sighting line rides the same round.
  const blueSees = forSeat(board, "blue").pieces.map((unit) => String(unit.id));
  expect(blueSees.includes("red:sub:452a"), "(a) the fighting sub is not in blue's own view");
  const round1 = logLines(board, "blue", first.events, board.round);
  const engaged1 = engagedLines(round1);
  expect(engaged1.length === 1, "(a) a red sub in range of a blue carrier produced " + engaged1.length +
    " carrier lines, not one: " + JSON.stringify(round1));
  expect(String(engaged1[0].text) === "Our carrier engaged",
    "(a) the carrier line reads " + JSON.stringify(engaged1[0].text) + " instead of \"Our carrier engaged\"");
  expect(hasDigits(engaged1[0].text) === false, "(a) the carrier line carries a number: " + engaged1[0].text);
  expect(Number(engaged1[0].x) === at.x && Number(engaged1[0].y) === at.y,
    "(a) the carrier line's cell is " + engaged1[0].x + "," + engaged1[0].y + " instead of the carrier at " + at.x + "," + at.y);
  const sighting1 = spottedLines(round1);
  expect(sighting1.length === 1, "(a) the contact round carried " + sighting1.length + " spotted lines, not one");

  // ---- B. per detection, not per round ---------------------------------------------------------
  for (const round of [2, 3]) {
    const again = tickMatch(board);
    const lines = logLines(board, "blue", again.events, board.round);
    expect(engagedLines(lines).length === 0, "(b) round " + round + " repeated the carrier warning while the sub had not left: " +
      JSON.stringify(engagedLines(lines)));
  }
  // Leave the area: out of the sub's own reach (2) and out of the carrier's (4), and out of sight (8).
  sub.x = at.x + 20;
  sub.movedRound = board.round;
  const leaving = tickMatch(board);
  const away = logLines(board, "blue", leaving.events, board.round);
  expect(engagedLines(away).length === 0, "(b) a sub 20 cells away still raised the carrier warning");
  // Come back. PB-761 (b): the settle counter (`0xd16`, ten visits) now gates the report, so a
  // return INSIDE the window is silent - the original's own shape, and the reason the old
  // "a return is a new detection" arm had to be re-cut. The arm proves both halves: nothing at the
  // return, and one line at the first exchange after the counter expires.
  sub.x = at.x + 2;
  sub.movedRound = board.round;
  for (const unit of [carrier, sub]) { unit.strength = 9999; unit.maxStrength = 9999; }
  const back = tickMatch(board);
  const returned = engagedLines(logLines(board, "blue", back.events, board.round));
  expect(returned.length === 0, "(b) a return inside the quiet window raised " + returned.length +
    " carrier lines: " + JSON.stringify(returned));
  let late = [];
  for (let i = 0; i < 12 && !late.length; i += 1) {
    const tick = tickMatch(board);
    late = engagedLines(logLines(board, "blue", tick.events, board.round));
  }
  expect(late.length === 1, "(b) the carrier never reported again after the quiet window (got " +
    late.length + " lines in 12 rounds)");

  // ---- C. the control: a cruiser is not a carrier ----------------------------------------------
  const control = warMatch("1942", matchSites("1942"));
  seedOwners(control);
  control.clock = "running";
  control.pieces = [
    seaPiece("blue:cruiser:452a", "blue", "cruiser", at.x, at.y),
    seaPiece("red:sub:452c", "red", "submarine", at.x + 2, at.y),
  ];
  const controlTick = tickMatch(control);
  const controlLines = logLines(control, "blue", controlTick.events, control.round);
  expect(engagedLines(controlLines).length === 0, "(c) a sub beside a blue CRUISER raised a carrier warning: " +
    JSON.stringify(engagedLines(controlLines)));

  // ---- D. the level gate (AC3) -----------------------------------------------------------------
  const booked = emptyLog();
  appendLog(booked, round1);
  expect(paintedLines(booked, 3).some((line) => line.tag === "engaged"),
    "(d) level 3 does not paint the carrier warning");
  for (const level of [2, 1, 0]) {
    expect(!paintedLines(booked, level).some((line) => line.tag === "engaged"),
      "(d) level " + level + " still painted the carrier warning");
    expect(!paintedLines(booked, level).some((line) => line.tag === "spotted"),
      "(d) level " + level + " still painted the spotted line");
  }
  const crisis3 = newestCrisis(booked, 3);
  expect(Boolean(crisis3) && String(crisis3.tag) === "engaged",
    "(d) level 3 names " + JSON.stringify(crisis3 && crisis3.text) + " as the crisis, not the carrier warning");
  expect(Number(crisis3.x) === at.x && Number(crisis3.y) === at.y,
    "(d) the strip's jump is " + crisis3.x + "," + crisis3.y + " instead of the carrier's cell");
  const crisis2 = newestCrisis(booked, 2);
  expect(!crisis2 || (crisis2.tag !== "engaged" && crisis2.tag !== "spotted"),
    "(d) level 2 still names a warning the level hides as the crisis: " + JSON.stringify(crisis2 && crisis2.text));
  const news = round1.find((line) => !line.tag);
  expect(Boolean(news), "(d) the contact round carried no untagged news to control the level with");
  for (const level of MESSAGE_LEVELS) {
    expect(paintedLines(booked, level).some((line) => String(line.text) === String(news.text)),
      "(d) level " + level + " hid " + JSON.stringify(news.text) + ", which is news, not a warning");
  }

  // ---- E. the sighting on a real board: wording, once, and the surface control ------------------
  const sightBoard = warMatch("1942", matchSites("1942"));
  seedOwners(sightBoard);
  sightBoard.clock = "running";
  const far = seaPiece("red:sub:452e", "red", "submarine", at.x + 6, at.y + 1, { movedRound: 1 });
  sightBoard.pieces = [seaPiece("blue:carrier:452e", "blue", "carrier", at.x, at.y), far];
  sightBoard.round = 0;
  const moveTick = tickMatch(sightBoard); // round 1: the sub's movedRound matches it
  expect(Number(sightBoard.round) === 1, "(e) the sighting fixture did not tick to round 1");
  const sightLines = logLines(sightBoard, "blue", moveTick.events, sightBoard.round);
  const subSighting = spottedLines(sightLines);
  expect(subSighting.length === 1, "(e) a moving sub inside radar raised " + subSighting.length + " spotted lines, not one");
  expect(String(subSighting[0].text) === "Enemy sub spotted",
    "(e) the sub sighting reads " + JSON.stringify(subSighting[0].text));
  expect(hasDigits(subSighting[0].text) === false, "(e) the sub sighting carries a number: " + subSighting[0].text);
  expect(/ in sight|cell|\bof\b/.test(subSighting[0].text) === false,
    "(e) the sub sighting grew a place clause the seas have not earned: " + subSighting[0].text);
  // Same boat, still there, not moving: the spotting is not re-announced round after round.
  const still = tickMatch(sightBoard);
  const stillLines = logLines(sightBoard, "blue", still.events, sightBoard.round);
  expect(spottedLines(stillLines).length === 0, "(e) the still sub was re-announced as spotted: " +
    JSON.stringify(spottedLines(stillLines)));
  // The surface control: a cruiser in the same slot keeps the old sentence, place clause and all.
  const surface = warMatch("1942", matchSites("1942"));
  seedOwners(surface);
  surface.clock = "running";
  surface.pieces = [
    seaPiece("blue:carrier:452e2", "blue", "carrier", at.x, at.y),
    seaPiece("red:cruiser:452e", "red", "cruiser", at.x + 5, at.y, { movedRound: 1 }),
  ];
  surface.round = 0;
  const surfaceTick = tickMatch(surface);
  const surfaceLines = spottedLines(logLines(surface, "blue", surfaceTick.events, surface.round));
  expect(surfaceLines.length === 1, "(e) the surface control raised " + surfaceLines.length + " spotted lines, not one");
  expect(/^an enemy is in sight/.test(String(surfaceLines[0].text)),
    "(e) a surface hull at the same slot stopped reading \"an enemy is in sight\": " + surfaceLines[0].text);

  // ---- F. the peace gate -----------------------------------------------------------------------
  const cold = openMatch("1986", matchSites("1986"));
  seedOwners(cold);
  cold.clock = "running";
  cold.pieces = [
    seaPiece("blue:carrier:452f", "blue", "carrier", at.x, at.y),
    seaPiece("red:sub:452f", "red", "submarine", at.x + 2, at.y),
  ];
  const coldLines = logLines(cold, "blue", [], cold.round);
  expect(engagedLines(coldLines).length === 0, "(f) a peacetime sub beside a carrier raised an engagement warning");

  console.log(
    "pb452a_carrier: \"" + engaged1[0].text + "\" once on cell " + engaged1[0].x + "," + engaged1[0].y +
      " (sub at " + (at.x + 2) + "," + at.y + "), silent at levels 2/1/0, re-raised on return; \"" +
      subSighting[0].text + "\" once per spotting; cruiser control reads \"" + surfaceLines[0].text + "\""
  );
}
