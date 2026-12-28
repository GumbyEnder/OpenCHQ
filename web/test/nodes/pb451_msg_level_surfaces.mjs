// PB-451: the two warning surfaces that used to ignore the Message Level (PM 11745 ruling).
//
// Manual p.32 l.1031: "level zero gives no warning messages"; p.19 l.504 lists "Enemy threatening
// <city>" among the crisis messages the levels scroll through. The ruling: a capital alarm is a
// WARNING, not an exemption. So the crisis strip paints the lines the level admits, and the capital
// banner asks alarmVisibleAt(level). Both repaint on a level change with no reload.
//
// This leg drives a REAL 1942 board (tickMatch), not fixed strings alone:
//   A. the alarm: a red tank five cells from the blue capital raises the threat; the seat's payload
//      carries {distance, name}; alarmText turns it into the sentence; alarmVisibleAt keeps it at
//      3/2/1 and silences it at 0.
//   B. the strip at 3: the newest crisis is the sighting that came with the same round (tagged
//      "spotted", carrying its cell).
//   C. the strip at 2 and below: the sighting is not a crisis the level admits, so the strip names
//      no sighting - and at 1 the capital line is still painted while a plain city threat is not.
//   D. level 0 is not "blank the strip": a first fight is untagged news with a cell, so it survives
//      every level. The level filters warnings, it does not switch the strip off.
//   E. the page wiring: one picker (logview.newestCrisis over paintedLines), the banner through
//      alarmVisibleAt, and a level change that repaints both without a reload.
import { readFileSync } from "node:fs";
import { warMatch } from "../wartime.mjs";
import { matchSites, boardPayload, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { forSeat } from "../../server/view.mjs";
import { alarmText } from "../../public/command.mjs";
import { appendLog, emptyLog, newestCrisis, paintedLines } from "../../public/logview.mjs";
import { MESSAGE_LEVELS, alarmVisibleAt, showsLineAt } from "../../public/messagelevel.mjs";

export const name = "pb451_msg_level_surfaces";

function tank(id, side, x, y, strength, max) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength, maxStrength: max, transport: false,
    entrenched: false, pinned: false,
  };
}

// Two adjacent PLAIN cells that carry no site (pb441 reads the same shape): plain ground means the
// damage matrix decides the fight, and no site means no militia and no capture in the log.
function contactCells(board) {
  const cells = boardPayload().cells;
  const siteCells = new Set((board.sites || []).map((site) => Number(site.y) * CELL_W + Number(site.x)));
  if (!Array.isArray(cells)) return null;
  for (let y = 1; y < 20; y += 1) {
    for (let x = 1; x < 40; x += 1) {
      const a = Number(cells[y * CELL_W + x]);
      const b = Number(cells[y * CELL_W + (x + 1)]);
      if (a !== 0 || b !== 0) continue;
      if (siteCells.has(y * CELL_W + x) || siteCells.has(y * CELL_W + (x + 1))) continue;
      return { x, y };
    }
  }
  return null;
}

const cellOf = (line) => Number(line && line.x) + "," + Number(line && line.y);

export async function run(ctx) {
  const { fail, base } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb451: " + message);
  };

  // ---- A. the alarm on a real board ------------------------------------------------------------
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  const capital = board.capitals && board.capitals.blue;
  expect(Boolean(capital), "(a) the 1942 board has no blue capital");
  // Five cells out: inside the alarm radius (tick.mjs's own figure) and inside the sight rule, so
  // the same round produces both the alarm line and the sighting.
  const red = tank("red:tank:451", "red", (capital.x + 5) % CELL_W, capital.y, 100, 100);
  const blue = tank("blue:tank:451", "blue", (capital.x + 8) % CELL_W, capital.y, 100, 100);
  board.pieces = [blue, red];
  const opening = tickMatch(board);

  const payload = forSeat(board, "blue");
  expect(Boolean(payload.alarm), "(a) a red tank five cells from the blue capital raised no alarm on the seat payload");
  expect(Number(payload.alarm.distance) === 5, "(a) the alarm distance reads " + payload.alarm.distance);
  const sentence = alarmText(payload.alarm);
  expect(/^Enemy troops 5 cells from /.test(sentence), "(a) the banner sentence reads " + JSON.stringify(sentence));
  expect(alarmVisibleAt(3) === true && alarmVisibleAt(2) === true && alarmVisibleAt(1) === true,
    "(a) a capital alarm must stay up at levels 3/2/1; alarmVisibleAt reads " +
      [3, 2, 1].map(alarmVisibleAt).join("/"));
  expect(alarmVisibleAt(0) === false, "(a) level zero must silence the capital alarm, but alarmVisibleAt(0) is true");
  expect(alarmVisibleAt(0) === showsLineAt(0, "serious"),
    "(a) alarmVisibleAt and the Log disagree at level 0 - one rule, two answers");
  // The banner and the Log must name the same level a threat is serious at, at every level.
  for (const level of MESSAGE_LEVELS) {
    expect(alarmVisibleAt(level) === showsLineAt(level, "serious"),
      "(a) alarmVisibleAt(" + level + ") disagrees with the Log's serious rule");
  }

  // ---- B. the strip at level 3 -----------------------------------------------------------------
  const alarmRound = logLines(board, "blue", opening.events, board.round);
  const crisisLines = alarmRound.filter((line) => Number.isFinite(Number(line.x)) && Number.isFinite(Number(line.y)));
  expect(crisisLines.length >= 1, "(b) the round raised no crisis line carrying a cell");
  const sighting = crisisLines.find((line) => line.tag === "spotted");
  expect(Boolean(sighting), "(b) the red tank within sight raised no spotted line: " + JSON.stringify(crisisLines));
  const serious = alarmRound.find((line) => line.tag === "serious" && /enemy troops/.test(line.text));
  expect(Boolean(serious), "(b) the capital alarm line is missing from the seat's log");
  const booked = emptyLog();
  appendLog(booked, alarmRound);

  const at3 = newestCrisis(booked, 3);
  expect(Boolean(at3), "(b) level 3 names no crisis although a sighting was just logged");
  expect(String(at3.text) === String(sighting.text), "(b) level 3 names " + JSON.stringify(at3.text) +
    " instead of the newest sighting " + JSON.stringify(sighting.text));
  expect(cellOf(at3) === cellOf(sighting), "(b) the strip's crisis cell reads " + cellOf(at3) +
    " instead of the sighting cell " + cellOf(sighting));
  expect(paintedLines(booked, 3).some((line) => line.tag === "spotted"),
    "(b) level 3 does not paint the sighting at all");

  // ---- C. the strip at 2, 1 and 0 --------------------------------------------------------------
  const at2 = newestCrisis(booked, 2);
  expect(at2 === null, "(c) level 2 still names a crisis (" + JSON.stringify(at2 && at2.text) +
    ") although the only cell line is a sighting the level hides");
  expect(!paintedLines(booked, 2).some((line) => line.tag === "spotted"),
    "(c) level 2 painted a spotted line");
  expect(paintedLines(booked, 2).some((line) => line.tag === "serious"),
    "(c) level 2 hid the capital alarm line, which is serious");

  const at1 = newestCrisis(booked, 1);
  expect(at1 === null, "(c) level 1 still names a hidden sighting");
  const at1Lines = paintedLines(booked, 1);
  expect(at1Lines.some((line) => line.tag === "serious" && /enemy troops/.test(line.text)),
    "(c) level 1 hid the capital alarm line");
  expect(!at1Lines.some((line) => line.tag === "threat"),
    "(c) level 1 kept a plain city threat, which is not serious");

  const at0 = newestCrisis(booked, 0);
  expect(at0 === null, "(c) level 0 still names the sighting as the current crisis");
  const at0Lines = paintedLines(booked, 0);
  expect(!at0Lines.some((line) => line.tag),
    "(c) level 0 painted a tagged warning: " + JSON.stringify(at0Lines.filter((line) => line.tag)));
  expect(!at0Lines.some((line) => /enemy troops/.test(line.text)),
    "(c) level 0 still painted the capital alarm line");

  // ---- D. level 0 is not "blank the strip": untagged news keeps its cell -----------------------
  const fight = warMatch("1942", matchSites("1942"));
  seedOwners(fight);
  fight.clock = "running";
  const at = contactCells(fight);
  expect(Boolean(at), "(d) the 1942 board carries no two adjacent plain cells away from every site");
  const mine = tank("blue:tank:451f", "blue", at.x, at.y, 100, 100);
  const theirs = tank("red:tank:451f", "red", at.x + 1, at.y, 20, 100);
  fight.pieces = [mine, theirs];
  const tick = tickMatch(fight);
  const fightLines = logLines(fight, "blue", tick.events, fight.round);
  const firstFight = fightLines.filter((line) => Number.isFinite(Number(line.x)) && !line.tag).pop();
  expect(Boolean(firstFight), "(d) a first fight produced no untagged line carrying a cell: " + JSON.stringify(fightLines));
  const fightLog = emptyLog();
  appendLog(fightLog, fightLines);
  for (const level of MESSAGE_LEVELS) {
    const named = newestCrisis(fightLog, level);
    expect(Boolean(named), "(d) level " + level + " blanked the strip over a first fight, which is news, not a warning");
    expect(String(named.text) === String(firstFight.text), "(d) level " + level + " names " + JSON.stringify(named.text) +
      " instead of the first fight " + JSON.stringify(firstFight.text));
  }

  // ---- E. the page wiring ----------------------------------------------------------------------
  // Read from disk, not over HTTP: this leg must also stand alone through run-one-node.mjs, which
  // hands a node no server (PB-449's lesson).
  const app = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
  expect(app.includes("newestCrisis(log, messageLevel)"),
    "(e) app.js does not pick the strip's crisis through newestCrisis(log, messageLevel)");
  expect(app.includes("!alarmVisibleAt(messageLevel)"),
    "(e) app.js paints the capital banner without asking alarmVisibleAt(messageLevel)");
  const cycle = app.slice(app.indexOf("function cycleMessageLevel()"), app.indexOf("function noteLog("));
  expect(cycle.includes("paintCrisisStrip()"), "(e) a level change does not repaint the crisis strip");
  expect(cycle.includes("paintAlarm()"), "(e) a level change does not repaint the capital banner");
  expect(app.includes("function paintAlarm()"), "(e) app.js has no single alarm painter");

  console.log(
    "pb451_msg_level_surfaces: alarm \"" + sentence + "\" at levels 3/2/1, silent at 0; " +
      "strip at 3 = \"" + sighting.text + "\" cell " + cellOf(sighting) + ", silent at 2/1/0; " +
      "first fight \"" + firstFight.text + "\" survives every level"
  );
}

// PB-1025: wire-class node (census #19953, re-measured at base 3368367). First wire reach
// pb451_msg_level_surfaces.mjs:62 (base); standalone under _only.mjs at base: ONE_OK at base only because the wire arm is conditional; the declaration pins the standalone verdict to the in-suite one. Class: server-wire.
// Declared at END-OF-FILE on purpose: a line inserted above any checked-in ledger anchor in
// this file would shift the anchor and stale the ledger (the PB-1020 EOF rule). The export is
// inert in-suite - runNodeTests never reads it - so in-suite counts cannot move; standalone,
// _only.mjs routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam) instead
// of the raw wire error.
export const requiresWire = true;
