// Node pb696_step_cost_row — the step cost is read off the 0x1996 ROW, so a painted facility cell
// pays the oil-field row's 20 and not the raw id 15's floored 0.
//
// PB-696 (PM 15002, AC 1-5). PB-694 taught every reader of a DS:0x1996 row to index through
// terrainRowId() — the exe paints a subtype-5 site's anchor as subtype+2 = 7 (FUN_20b1_1a24, file
// 0x15B52-0x15B7D), so the exe has no code 15 at all. The step table is a DIFFERENT table at the same
// footing: DS:0x1976, 16 bytes at file 0x34226 (image CHQ_unpacked.EXE md5 d66cf37892b53e109f0bd032f9236c29):
//   14 14 14 14 14 14 14 14 14 1e 28 14 3c 32 32 00
// Byte 7 (oilfield) is 0x14 = 20. Byte 15 is 0x00, and that byte is UNREACHABLE in the original:
// no cell is ever painted 15, because FUN_20b1_1a24 writes 7. The port kept id 15 for drawing, so
// stepCostFor(15) was reading the one byte the exe can never index, and every reader floored that 0
// to 1 (Math.max(1, ...)) — a facility cell charged 1 point a step instead of 20.
//
// The step itself is priced by the cell the piece STANDS ON (FUN_15f4_0002 4517-4519:
// `bVar4 = *(byte *)(piece+0x836); uVar10 = *(byte *)(bVar4 + 0x1976);`, taken only while
// `uVar10 <= piece[0x6fe]` and debited the same amount at 4526-4529). So 0x836 is the same painted
// byte the 0x1996 rows are read with, and it has to fold identically: one lookup, terrainRowId,
// inside stepCostFor — the five move.mjs readers keep passing the raw painted id.
//
// WHAT THIS NODE GRADES:
//   PB696-fold        terrainRowId(15) === 7, stepCostFor(15) === stepCostFor(7) === 20 (row 7)
//   PB696-table       ids 0-14 are untouched: the whole measured 16-byte vector, byte for byte
//   PB696-leave       a piece standing on 189,56 (site_77, subtype 5) pays 20 to leave and is debited
//                     20; a 1-point piece cannot leave it at all
//   PB696-enter       the step that lands ON 189,56 is priced by the ground it left (190,56 desert,
//                     row 11 = 20), and a 19-point piece cannot pay that either
//   PB696-reader-340  stepsThisPass, no route in hand (credit / ground price)
//   PB696-reader-346  stepsThisPass, route in hand (per-step price)
//   PB696-reader-407  walkRounds (per-pass pace quote)
//   PB696-reader-1241 isStationary (the AC6 detour trigger) — behavioural: a friend parked on the
//                     facility with 1 point IS stationary, so the walker detours and arrives
//   PB696-reader-1422 advance (the charged step)
//   PB696-readers     the reader census: move.mjs still has exactly the five stepCostFor call sites,
//                     each passing the raw painted id, and each of them is exercised above
//
// Mutants that must red this file: web/test/mutants/pb696_step_cost_row_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { boardPayload, CELL_W, TERRAIN } from "../../server/board.mjs";
import { warMatch } from "../wartime.mjs";
import { advance, issueOrder, stepsThisPass, walkRounds, terrainNameAt } from "../../server/move.mjs";
import { upkeepResources, pieceMeterOf } from "../../server/resources.mjs";
import { stepCostFor, terrainRowId, kindCodeOf } from "../../server/rules.mjs";

export const name = "pb696_step_cost_row";

// site_77 on the shipped 1986 board: subtype 5, kind `facility`, painted port id 15.
const SITE = { x: 189, y: 56 };
const WELL = { x: 190, y: 56 }; // the drawn "Kirkuk" well: bare desert, row 11
const TARGET = { x: 193, y: 56 }; // desert past the site, so the line through 189,56 is the order

// The measured 0x1976 vector, ids 0..14 in order (byte 15 is the unreachable 0x00).
const MEASURED_0_14 = [20, 20, 20, 20, 20, 20, 20, 20, 20, 30, 40, 20, 60, 50, 50];

function must(ok, message) {
  if (!ok) throw new Error("node test pb696_step_cost_row: " + message);
}

function eq(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("node test pb696_step_cost_row: " + message + ": " + a + " !== " + b);
}

function cellId(x, y) {
  return boardPayload().cells[Number(y) * CELL_W + Number(x)];
}

function piece(id, kind, x, y, meter, pathLen = 0, side = "blue") {
  const cells = [];
  for (let i = 1; i <= pathLen; i += 1) cells.push({ x: x + i, y });
  return {
    id, side, kind, domain: "land", x, y, path: cells, meter, meterDry: false,
    credit: 0, pace: 1, strength: 99, maxStrength: 99, transport: false, entrenched: false,
  };
}

function room() {
  const match = warMatch("1986", []);
  match.sites = [];
  match.pieces = [];
  match.round = 1;
  match.clock = "running";
  return match;
}

export async function run() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const moveSource = readFileSync(path.join(here, "..", "..", "server", "move.mjs"), "utf8");

  // ---- PB696-fold: one row, one price ---------------------------------------------------------
  eq(TERRAIN[15], "facility", "PB696-fold: the port's 16th id is `facility`");
  eq(TERRAIN[7], "oilfield", "PB696-fold: id 7 is the exe's oil-field code");
  eq(terrainRowId(15), 7, "PB696-fold: the facility id folds onto the exe's code 7");
  eq(stepCostFor(7), 20, "PB696-fold: row 7 costs 20 (DS:0x1976 byte 7 = 0x14)");
  eq(stepCostFor(15), 20, "PB696-fold: a painted facility cell costs the row's 20, not the raw id's 0");
  eq(stepCostFor(15), stepCostFor(terrainRowId(15)), "PB696-fold: the quote is the row's, not the id's");
  eq(kindCodeOf(piece("k", "tank", 0, 0, 0)) > 0, true, "PB696-fold: a land kind is metered");

  // ---- PB696-table: ids 0-14 do not move ------------------------------------------------------
  const before = MEASURED_0_14; // the vector this node's card names as the pre-change quote
  const after = [];
  for (let id = 0; id <= 14; id += 1) after.push(stepCostFor(id));
  eq(after, before, "PB696-table: stepCostFor on ids 0-14 is the measured vector, unchanged");
  must(stepCostFor(15) !== stepCostFor(14), "PB696-table: id 15 is not id 14");
  must(stepCostFor(15) !== 0, "PB696-table: the raw id 15 byte (0x00) is not what a facility charges");

  // ---- PB696-leave / PB696-enter: the arm on site 77 ------------------------------------------
  eq(cellId(SITE.x, SITE.y), 15, "PB696-leave: 189,56 is painted port id 15 (site_77)");
  eq(terrainNameAt(SITE.x, SITE.y), "facility", "PB696-leave: the board calls that cell `facility`");
  eq(cellId(WELL.x, WELL.y), 11, "PB696-enter: 190,56 is bare desert (row 11)");
  eq(stepCostFor(cellId(SITE.x, SITE.y)), 20, "PB696-leave: leaving 189,56 costs the row's 20");

  {
    // Leaving: a tank on the site with 19 points cannot pay 20; with 20 it steps once and is debited.
    const match = room();
    const dry = piece("blue:dry", "tank", SITE.x, SITE.y, 19, 1);
    match.pieces = [dry];
    advance(match);
    eq([dry.x, dry.y, pieceMeterOf(dry)], [SITE.x, SITE.y, 19],
      "PB696-leave: 19 cannot pay the facility row's 20, so the piece stays and is not debited");
    must(dry.path.length === 1, "PB696-leave: the order is kept, not cleared");

    const paid = piece("blue:paid", "tank", SITE.x, SITE.y, 20, 1);
    match.pieces = [paid];
    advance(match);
    eq([paid.x, paid.y, pieceMeterOf(paid)], [SITE.x + 1, SITE.y, 0],
      "PB696-leave: 20 pays the facility row and the debit is the same 20");

    // The card's 1-point case: pre-fix this read the raw id's 0, floored to 1, and the step was taken.
    const one = piece("blue:one", "tank", SITE.x, SITE.y, 1, 1);
    match.pieces = [one];
    advance(match);
    eq([one.x, one.y, pieceMeterOf(one)], [SITE.x, SITE.y, 1],
      "PB696-leave: a 1-point piece cannot leave the facility at all (the row says 20)");
  }

  {
    // Entering: the step onto 189,56 is priced by the ground it leaves (190,56 = desert row 11 = 20).
    const match = room();
    const dry = piece("blue:enter-dry", "tank", WELL.x, WELL.y, 19);
    dry.path = [{ x: SITE.x, y: SITE.y }];
    match.pieces = [dry];
    advance(match);
    eq([dry.x, dry.y], [WELL.x, WELL.y], "PB696-enter: 19 cannot pay the 20-point desert step onto the site");

    const paid = piece("blue:enter-paid", "tank", WELL.x, WELL.y, 20);
    paid.path = [{ x: SITE.x, y: SITE.y }];
    match.pieces = [paid];
    advance(match);
    eq([paid.x, paid.y, pieceMeterOf(paid)], [SITE.x, SITE.y, 0],
      "PB696-enter: 20 pays the entry step onto 189,56");
    eq(stepCostFor(cellId(paid.x, paid.y)), 20,
      "PB696-enter: once on it, the cell prices the next step off it at the facility row's 20");
  }

  // ---- PB696-reader-340: stepsThisPass with no route in hand ----------------------------------
  {
    const match = room();
    const parked = piece("blue:parked", "tank", SITE.x, SITE.y, 19, 0);
    match.pieces = [parked];
    eq(stepsThisPass(parked), 0,
      "PB696-reader-340: a 19-point piece on the facility quotes 0 steps (ground price 20)");
    parked.meter = 20;
    eq(stepsThisPass(parked), 1, "PB696-reader-340: 20 quotes 1 step");
    parked.meter = 1;
    eq(stepsThisPass(parked), 0, "PB696-reader-340: a 1-point piece quotes 0 steps, not 1");
  }

  // ---- PB696-reader-346: stepsThisPass with a route in hand -----------------------------------
  {
    const match = room();
    const walker = piece("blue:walker", "tank", SITE.x, SITE.y, 19, 1);
    match.pieces = [walker];
    eq(stepsThisPass(walker), 0,
      "PB696-reader-346: the first step out of the facility is the row's 20, so 19 buys none");
    walker.meter = 40;
    eq(stepsThisPass(walker), 1, "PB696-reader-346: 40 buys the facility step (and the land cap is 1)");
  }

  // ---- PB696-reader-407: walkRounds quotes the same ground ------------------------------------
  {
    const route = [{ x: SITE.x + 1, y: SITE.y }, { x: SITE.x + 2, y: SITE.y }];
    const walker = piece("blue:quote", "tank", SITE.x, SITE.y, 19, 0);
    const routed = walkRounds(walker, route);
    eq(routed, 3,
      "PB696-reader-407: 19 points on the facility, then 20/20 desert steps, is a 3-round quote");
    const flat = piece("blue:quote-flat", "tank", SITE.x, SITE.y, 19, 0);
    flat.x = WELL.x; // same 19 points, same 20-point ground, one cell east — the route must agree
    eq(walkRounds(flat, route), 3, "PB696-reader-407: the desert control quotes the same 3 rounds");
  }

  // ---- PB696-reader-1422: advance charges it ------------------------------------------------
  {
    const match = room();
    const walker = piece("blue:charge", "tank", SITE.x, SITE.y, 19, 1);
    match.pieces = [walker];
    const walked = advance(match);
    eq([walker.x, pieceMeterOf(walker)], [SITE.x, 19],
      "PB696-reader-1422: advance takes no step the row cannot pay");
    must(!walked.some((e) => e.type === "blocked"),
      "PB696-reader-1422: a short meter is not a blocker — no blocked line for a bill it cannot pay");
  }

  // ---- PB696-reader-1241: isStationary, through the AC6 detour --------------------------------
  // isStationary only asks the meter question for a friend that HAS an order (an empty path is
  // stationary by definition above it), so the leg gives the friend one step — north, off the
  // walker's line — and grades what it can pay. At 1 point it cannot pay the facility row's 20, so it
  // is stationary and the walker walks around it; at 80 it pays and leaves the line, and the walker
  // walks straight through. Pre-fix the raw id priced that step at 1, so a 1-point friend read as
  // "walking" and the detour never fired.
  {
    const ROUNDS = 40;
    function runLeg(meter, { withFriend = true } = {}) {
      const match = room();
      const walker = piece("blue:walker", "tank", SITE.x - 4, SITE.y, 80, 0);
      const friend = piece("blue:friend", "tank", SITE.x, SITE.y, meter, 0);
      if (withFriend) match.pieces.push(friend);
      match.pieces.push(walker);
      const ordered = issueOrder(match, "blue", walker.id, TARGET.x, TARGET.y);
      must(ordered && ordered.ok, "PB696-reader-1241: the order must be accepted: " + JSON.stringify(ordered));
      must(ordered.path.some((step) => step.x === SITE.x && step.y === SITE.y),
        "PB696-reader-1241: the straight line must cross the friend's cell");
      if (withFriend) friend.path = [{ x: SITE.x, y: SITE.y - 1 }]; // ordered off the line, one step
      let arrived = null;
      for (let round = 0; round < ROUNDS && arrived === null; round += 1) {
        if (withFriend) friend.meter = meter; // the pass fill would hand it 24 and change the question
        advance(match);
        if (withFriend) friend.meter = meter;
        upkeepResources(match);
        if (walker.x === TARGET.x && walker.y === TARGET.y && walker.path.length === 0) arrived = round;
      }
      return {
        arrived,
        detours: Number(walker.detours || 0),
        at: walker.x + "," + walker.y,
        friendAt: friend.x + "," + friend.y,
        friendPath: friend.path.length,
      };
    }
    const parked = runLeg(1);
    must(parked.arrived !== null,
      "PB696-reader-1241: a 1-point friend on the facility cannot pay the row's 20, so it IS stationary " +
      "and the walker detours around it; the walker held at " + parked.at);
    must(parked.detours > 0, "PB696-reader-1241: the arrival must be the detour, not the straight line");
    eq([parked.friendAt, parked.friendPath], [SITE.x + "," + SITE.y, 1],
      "PB696-reader-1241: the friend never paid the step, so it still holds its order on 189,56");
    const rich = runLeg(80);
    eq([rich.arrived !== null, rich.detours], [true, 0],
      "PB696-reader-1241 control: an 80-point friend pays the row and leaves the line, so the walker " +
      "walks straight (arrived r" + rich.arrived + ", detours " + rich.detours + ")");
    eq([rich.friendAt, rich.friendPath], [SITE.x + "," + (SITE.y - 1), 0],
      "PB696-reader-1241 control: the friend stepped north off the line");
    const alone = runLeg(80, { withFriend: false });
    eq([alone.arrived !== null, alone.detours], [true, 0],
      "PB696-reader-1241 control: with no friend on the line the walker arrives with no detour");
  }

  // ---- PB696-readers: the census of move.mjs call sites ---------------------------------------
  {
    const lines = moveSource.split("\n");
    const calls = [];
    lines.forEach((line, index) => {
      if (!line.includes("stepCostFor(")) return;
      calls.push({ line: index + 1, text: line.trim() });
    });
    eq(calls.length, 5, "PB696-readers: move.mjs still has exactly five stepCostFor call sites");
    const raw = calls.filter((call) => call.text.includes("stepCostFor(terrainAt(") ||
      call.text.includes("stepCostFor(here)"));
    eq(raw.length, 5, "PB696-readers: every site hands stepCostFor the raw painted id (the fold lives inside)");
    eq(calls.map((c) => c.line), [340, 346, 407, 1241, 1422],
      "PB696-readers: the five sites are 340, 346, 407, 1241, 1422");
    must(!moveSource.includes("stepCostFor(terrainRowId("),
      "PB696-readers: no reader folds by hand — one lookup, inside stepCostFor");
  }

  console.log(
    "pb696_step_cost_row ok: site_77 at 189,56 is port id 15, and its step row is the exe's row 7 " +
    "(DS:0x1976 byte 7 = 0x14 = 20), not the raw id's 0x00. Leaving the cell costs 20 and debits 20, " +
    "entering it is priced by the desert it leaves (row 11 = 20), and a 1-point piece cannot leave at " +
    "all. Readers quoted: stepsThisPass(no route) 19->0 steps, stepsThisPass(route) 19->0 / 40->1, " +
    "walkRounds 3 rounds where the raw-id quote said 2, advance takes no step at 19 and debits exactly " +
    "20 at 20, and isStationary sees a 1-point friend on the facility as stationary so the AC6 walker " +
    "detours and arrives (an 80-point friend pays the row, leaves the line, and the walker goes " +
    "straight). Ids 0-14 read " +
    JSON.stringify(after) + ", the measured vector, unchanged."
  );
}
