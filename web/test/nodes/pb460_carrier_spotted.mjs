// PB-460 node leg: "Enemy carrier spotted" - the fourth of the original's four crisis strings.
//
//   "Enemy carrier spotted in the "  (string-table entry 274; PB-455 measured the four as the
//                                     216/217 sub pair and the 273/274 carrier pair, all four
//                                     present in the shipped image at table + 2*index)
//
// PB-452a shipped the other three (217 "Enemy sub spotted", 273 "Our carrier engaged"); 274 is the
// mirror of the sub sighting and this leg pins it. The sea half is PB-455's to earn, so the port
// prints the part it can prove - and never a city-relative guess at a region.
//
// Arms:
//   A. a red carrier entering blue's sight, with no contact, reads EXACTLY "Enemy carrier spotted":
//      no digits, no place clause. Same round: blue's own carrier is what watches; the line's cell
//      is the CARRIER's cell (where the piece entered), which is the last cell the seat already sees.
//   B. once per SPOTTING, not per round: a carrier that sits there is not re-announced, and one
//      that leaves sight and comes back is announced again (PB-393's entry rule, inherited).
//   C. the level gate: tag "spotted" - painted at 3, hidden at 2/1/0, and the strip's newest crisis
//      at 3 is this line while at 2 it is not.
//   D. the controls: (i) a cruiser in the same slot keeps the generic "an enemy is in sight ...";
//      (ii) a sub keeps "Enemy sub spotted"; (iii) a stacked group that includes a carrier keeps its
//      own count sentence instead of collapsing to the carrier line.
import { openMatch } from "../../server/match.mjs";
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { forSeat } from "../../server/view.mjs";
import { emptyLog, appendLog, newestCrisis, paintedLines } from "../../public/logview.mjs";
import { MESSAGE_LEVELS } from "../../public/messagelevel.mjs";

export const name = "pb460_carrier_spotted";

// PB-1043: this pin reads ctx.config.sightCells in-process, so standalone under _only.mjs it
// declares the PB-1008 requiresCtx class and is handed run.mjs's makeContext (config + fail),
// not the bare helper ctx that has neither. The export is inert in-suite: run.mjs hands every
// pin the full makeContext already.
export const requiresCtx = true;

function seaPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, credit: 0, transport: false, ...extra,
  };
}

// A horizontal run of cells with no site within six cells, so no militia and no capture can colour
// the round: the only thing happening is the piece under test.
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

const spottedLines = (lines) => lines.filter((line) => line && line.tag === "spotted");
const carrierSpotted = (lines) =>
  lines.filter((line) => String((line && line.text) || "") === "Enemy carrier spotted");
const hasDigits = (text) => /\d/.test(String(text || ""));

export async function run(ctx) {
  const { fail, config } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb460: " + message);
  };
  const sight = Number(config && config.sightCells);
  expect(Number.isInteger(sight) && sight > 0, "config.sightCells is not a positive integer");

  const at = openRun(warMatch("1942", matchSites("1942")), 24);
  expect(Boolean(at), "(a) the 1942 board carries no open run of 24 site-free cells");
  // PB-762: inside the WATCHER's own radius, not one scalar. The watcher is a carrier - class 4,
  // dist2 37 - so five cells off (25) is in sight and still far outside any engage range (the
  // carrier row's widest engage threshold is 17).
  const farX = at.x + 5;

  // ---- A. the wording on a real board -----------------------------------------------------------
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  board.pieces = [
    seaPiece("blue:carrier:460a", "blue", "carrier", at.x, at.y),
    seaPiece("red:carrier:460a", "red", "carrier", farX, at.y, { movedRound: 1 }),
  ];
  board.round = 0;
  const first = tickMatch(board);
  expect(Number(board.round) === 1, "(a) the fixture did not tick to round 1 (round " + board.round + ")");
  const round1 = logLines(board, "blue", first.events, board.round);
  const sight1 = spottedLines(round1);
  expect(sight1.length === 1, "(a) an enemy carrier inside radar raised " + sight1.length +
    " spotted lines, not one: " + JSON.stringify(round1));
  expect(String(sight1[0].text) === "Enemy carrier spotted",
    "(a) the carrier sighting reads " + JSON.stringify(sight1[0].text) +
      " instead of \"Enemy carrier spotted\"");
  expect(hasDigits(sight1[0].text) === false,
    "(a) the carrier sighting carries a number: " + sight1[0].text);
  expect(/ in sight|cell|\bof\b| in the /.test(String(sight1[0].text)) === false,
    "(a) the carrier sighting grew a place or sea clause the port has not earned: " + sight1[0].text);
  expect(Number(sight1[0].x) === farX && Number(sight1[0].y) === at.y,
    "(a) the carrier sighting's cell is " + sight1[0].x + "," + sight1[0].y +
      " instead of the carrier's " + farX + "," + at.y);
  // The mirror on the other seat: red's view of blue's carrier says the same thing.
  const redSees = spottedLines(logLines(board, "red", first.events, board.round));
  expect(redSees.length === 1 && String(redSees[0].text) === "Enemy carrier spotted",
    "(a) red's view of the blue carrier reads " + JSON.stringify(redSees.map((line) => line.text)));

  // ---- B. once per spotting, not per round ------------------------------------------------------
  const still = tickMatch(board);
  const stillLines = logLines(board, "blue", still.events, board.round);
  expect(spottedLines(stillLines).length === 0, "(b) a carrier that held still was re-announced: " +
    JSON.stringify(spottedLines(stillLines)));
  // PB-734: a sighting is REMEMBERED for six tick steps (view.tickSightMemory, mirrored from the
  // exe's 0xc46&7 counter), so leaving sight for a single round no longer drops the contact: the
  // carrier stays on the map while the counter ages. The gap this arm measures is therefore a
  // REAL one - the carrier must stay out until the memory has expired, otherwise "the return" is
  // a piece that was never lost and the line would rightly not fire.
  const carrier = () => board.pieces.find((unit) => unit.id === "red:carrier:460a");
  const onTheWire = () => (forSeat(board, "blue").pieces || []).some((unit) => unit.id === "red:carrier:460a");
  carrier().x = at.x + sight + 6;
  let gapRounds = 0;
  for (let i = 0; i < 6 && onTheWire(); i += 1) {
    const leaving = tickMatch(board);
    gapRounds += 1;
    expect(spottedLines(logLines(board, "blue", leaving.events, board.round)).length === 0,
      "(b) a carrier that left sight still raised a spotted line");
  }
  expect(onTheWire() === false,
    "(b) the carrier never left blue's wire in " + gapRounds + " rounds out of sight, so its return proves nothing");
  carrier().x = farX;
  const back = tickMatch(board);
  const returned = carrierSpotted(logLines(board, "blue", back.events, board.round));
  // PB-761 (b): the settle counter (`0xd16`, ten visits) gates the report, so the return inside
  // the window is silent - the original's shape, and a re-cut of the old "a return always
  // re-announces" arm. The line comes back at the first round after the counter expires.
  expect(returned.length === 0, "(b) a return inside the quiet window raised " + returned.length +
    " carrier lines: " + JSON.stringify(returned));
  let late = [];
  for (let i = 0; i < 12 && !late.length; i += 1) {
    const tick = tickMatch(board);
    late = carrierSpotted(logLines(board, "blue", tick.events, board.round));
  }
  expect(late.length === 1, "(b) the carrier never re-announced after the quiet window (got " +
    late.length + " lines in 12 rounds)");

  // ---- C. the level gate -----------------------------------------------------------------------
  const booked = emptyLog();
  appendLog(booked, round1);
  expect(paintedLines(booked, 3).some((line) => line.tag === "spotted"),
    "(c) level 3 does not paint the carrier sighting");
  for (const level of [2, 1, 0]) {
    expect(!paintedLines(booked, level).some((line) => line.tag === "spotted"),
      "(c) level " + level + " still painted the carrier sighting");
  }
  const crisis3 = newestCrisis(booked, 3);
  expect(Boolean(crisis3) && String(crisis3.text) === "Enemy carrier spotted",
    "(c) level 3 names " + JSON.stringify(crisis3 && crisis3.text) + " as the crisis, not the carrier");
  const crisis2 = newestCrisis(booked, 2);
  expect(!crisis2 || String(crisis2.text) !== "Enemy carrier spotted",
    "(c) level 2 still names the carrier sighting as the crisis");

  // ---- D. the controls -------------------------------------------------------------------------
  // (i) a cruiser in the same slot keeps the generic sentence, place clause and all.
  const surface = warMatch("1942", matchSites("1942"));
  seedOwners(surface);
  surface.clock = "running";
  surface.pieces = [
    seaPiece("blue:carrier:460d1", "blue", "carrier", at.x, at.y),
    seaPiece("red:cruiser:460d1", "red", "cruiser", farX, at.y, { movedRound: 1 }),
  ];
  surface.round = 0;
  const surfaceTick = tickMatch(surface);
  const surfaceLines = spottedLines(logLines(surface, "blue", surfaceTick.events, surface.round));
  expect(surfaceLines.length === 1, "(d) a cruiser inside radar raised " + surfaceLines.length +
    " spotted lines, not one");
  expect(/^an enemy is in sight/.test(String(surfaceLines[0].text)),
    "(d) a cruiser at the carrier's slot stopped reading \"an enemy is in sight\": " + surfaceLines[0].text);
  expect(carrierSpotted(surfaceLines).length === 0,
    "(d) a cruiser is reported as an enemy carrier: " + surfaceLines[0].text);

  // (ii) a sub keeps the sub line - the two crisis wordings do not swallow each other.
  const boat = warMatch("1942", matchSites("1942"));
  seedOwners(boat);
  boat.clock = "running";
  boat.pieces = [
    seaPiece("blue:carrier:460d2", "blue", "carrier", at.x, at.y),
    seaPiece("red:sub:460d2", "red", "submarine", farX, at.y, { movedRound: 1 }),
  ];
  boat.round = 0;
  const boatTick = tickMatch(boat);
  const boatLines = spottedLines(logLines(boat, "blue", boatTick.events, boat.round));
  expect(boatLines.length === 1 && String(boatLines[0].text) === "Enemy sub spotted",
    "(d) a sub inside radar now reads " + JSON.stringify(boatLines.map((line) => line.text)));

  // (iii) a stacked group that includes a carrier keeps its own count sentence.
  const stack = warMatch("1942", matchSites("1942"));
  seedOwners(stack);
  stack.clock = "running";
  stack.pieces = [
    seaPiece("blue:carrier:460d3", "blue", "carrier", at.x, at.y),
    seaPiece("red:carrier:460d3", "red", "carrier", farX, at.y, { movedRound: 1 }),
    seaPiece("red:cruiser:460d3", "red", "cruiser", farX + 1, at.y, { movedRound: 1 }),
  ];
  // One cell, two enemies: the stacking arm is the same-cell case PB-123 groups into one line.
  stack.pieces[2].x = farX;
  stack.round = 0;
  const stackTick = tickMatch(stack);
  const stackLines = spottedLines(logLines(stack, "blue", stackTick.events, stack.round));
  expect(stackLines.length === 1, "(d) a stacked group of two enemies raised " + stackLines.length +
    " spotted lines, not one: " + JSON.stringify(stackLines));
  expect(/^2 enemy units are in sight/.test(String(stackLines[0].text)),
    "(d) a stacked group containing a carrier lost its count sentence: " + stackLines[0].text);
  expect(carrierSpotted(stackLines).length === 0,
    "(d) the stacked group collapsed to the single-carrier wording: " + stackLines[0].text);

  // ---- the level vocabulary still admits every line this leg adds ------------------------------
  for (const level of MESSAGE_LEVELS) {
    for (const line of round1) {
      expect(typeof line.text === "string" && line.text.length > 0,
        "(d) a line at level " + level + " has no text: " + JSON.stringify(line));
    }
  }

  console.log(
    "pb460_carrier_spotted: \"" + sight1[0].text + "\" once on cell " + sight1[0].x + "," + sight1[0].y +
      ", re-raised on return, silent at levels 2/1/0; cruiser control reads \"" + surfaceLines[0].text +
      "\"; stack reads \"" + stackLines[0].text + "\""
  );
}
