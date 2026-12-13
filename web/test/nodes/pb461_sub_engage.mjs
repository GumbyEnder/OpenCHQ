// PB-461 node leg: "Our sub engaged" (PM 11890), the mirror of PB-452a's carrier warning.
//
// The original carries the string "Our sub engaged in the " at exe_strings.txt:457 (table index
// 216), one line under PB-452a's "Our carrier engaged in the " (:450). The sea half of both is
// PB-455's to earn, and the card orders the SHORT form until cell->sea exists: the port prints
// "Our sub engaged" and never the dangling "in the ". What this leg pins:
//   A. a real 1942 contact: a blue submarine two cells from a red carrier ticks into a fight, and
//      blue's log carries EXACTLY ONE "Our sub engaged" line, tagged "engaged", whose cell is the
//      SUBMARINE's - never the enemy's.
//   B. once per ENGAGEMENT, not per round: a second and third round of the same contact add none,
//      and a sub that leaves the area and comes back raises it again.
//   C. the control: a blue CRUISER in the same slot raises nothing - the line names a submarine.
//   D. the level gate: painted at level 3, hidden at 2, 1 and 0, and the strip's newest crisis at 3
//      is this line.
//   E. the short form: no "in the", no digits, no place clause, no sea name.
//   F. the peace gate: at the cold war a sub near an enemy is not an engagement.
//   G. one boat, two enemies in range: still ONE line, and still singular.
import { openMatch } from "../../server/match.mjs";
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { emptyLog, appendLog, newestCrisis, paintedLines } from "../../public/logview.mjs";
import { MESSAGE_LEVELS } from "../../public/messagelevel.mjs";

export const name = "pb461_sub_engage";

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

const engagedLines = (lines) => lines.filter((line) => /^Our subs? engaged$/.test(String((line && line.text) || "")));
const hasDigits = (text) => /\d/.test(String(text || ""));

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb461: " + message);
  };

  // ---- A. a real contact: the sub warning, once, on the submarine's own cell -------------------
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  const at = openRun(board, 24);
  expect(Boolean(at), "(a) the 1942 board carries no open run of 24 site-free cells");
  const sub = seaPiece("blue:sub:461a", "blue", "submarine", at.x, at.y);
  const carrier = seaPiece("red:carrier:461a", "red", "carrier", at.x + 2, at.y);
  board.pieces = [sub, carrier];
  const first = tickMatch(board);
  expect(Number(board.round) === 1, "(a) the first tick did not land on round 1 (round " + board.round + ")");

  const round1 = logLines(board, "blue", first.events, board.round);
  const engaged1 = engagedLines(round1);
  expect(engaged1.length === 1, "(a) a blue sub in range of a red carrier produced " + engaged1.length +
    " sub lines, not one: " + JSON.stringify(round1));
  expect(String(engaged1[0].text) === "Our sub engaged",
    "(a) the sub line reads " + JSON.stringify(engaged1[0].text) + " instead of \"Our sub engaged\"");
  expect(hasDigits(engaged1[0].text) === false, "(a) the sub line carries a number: " + engaged1[0].text);
  expect(Number(engaged1[0].x) === at.x && Number(engaged1[0].y) === at.y,
    "(a) the sub line's cell is " + engaged1[0].x + "," + engaged1[0].y + " instead of the sub at " + at.x + "," + at.y);

  // ---- B. per engagement, not per round --------------------------------------------------------
  for (const round of [2, 3]) {
    const again = tickMatch(board);
    const lines = logLines(board, "blue", again.events, board.round);
    expect(engagedLines(lines).length === 0, "(b) round " + round +
      " repeated the sub warning while the contact held: " + JSON.stringify(engagedLines(lines)));
  }
  sub.x = at.x + 20;
  sub.movedRound = board.round;
  const leaving = tickMatch(board);
  expect(engagedLines(logLines(board, "blue", leaving.events, board.round)).length === 0,
    "(b) a sub 20 cells from the carrier still raised the sub warning");
  sub.x = at.x;
  sub.movedRound = board.round;
  for (const unit of [sub, carrier]) { unit.strength = 9999; unit.maxStrength = 9999; }
  // PB-761 (b): the settle counter gates the report, so the return inside the ten-visit window is
  // silent; the line comes back at the first exchange after the counter expires.
  const back = tickMatch(board);
  const returned = engagedLines(logLines(board, "blue", back.events, board.round));
  expect(returned.length === 0, "(b) a return inside the quiet window raised " + returned.length +
    " sub lines: " + JSON.stringify(returned));
  let late = [];
  for (let i = 0; i < 12 && !late.length; i += 1) {
    const tick = tickMatch(board);
    late = engagedLines(logLines(board, "blue", tick.events, board.round));
  }
  expect(late.length === 1, "(b) the sub never reported again after the quiet window (got " +
    late.length + " lines in 12 rounds)");

  // ---- C. the control: a cruiser is not a submarine --------------------------------------------
  const control = warMatch("1942", matchSites("1942"));
  seedOwners(control);
  control.clock = "running";
  control.pieces = [
    seaPiece("blue:cruiser:461c", "blue", "cruiser", at.x, at.y),
    seaPiece("red:sub:461c", "red", "submarine", at.x + 2, at.y),
  ];
  const controlTick = tickMatch(control);
  const controlLines = logLines(control, "blue", controlTick.events, control.round);
  expect(engagedLines(controlLines).length === 0,
    "(c) a blue CRUISER beside a red sub raised a sub warning: " + JSON.stringify(engagedLines(controlLines)));

  // ---- D. the level gate -----------------------------------------------------------------------
  const booked = emptyLog();
  appendLog(booked, round1);
  expect(paintedLines(booked, 3).some((line) => String(line.text) === "Our sub engaged"),
    "(d) level 3 does not paint the sub warning");
  for (const level of [2, 1, 0]) {
    expect(!paintedLines(booked, level).some((line) => String(line.text) === "Our sub engaged"),
      "(d) level " + level + " still painted the sub warning");
  }
  const crisis3 = newestCrisis(booked, 3);
  expect(Boolean(crisis3) && String(crisis3.text) === "Our sub engaged",
    "(d) level 3 names " + JSON.stringify(crisis3 && crisis3.text) + " as the crisis, not the sub warning");
  const news = round1.find((line) => !line.tag);
  expect(Boolean(news), "(d) the contact round carried no untagged news to control the level with");
  for (const level of MESSAGE_LEVELS) {
    expect(paintedLines(booked, level).some((line) => String(line.text) === String(news.text)),
      "(d) level " + level + " hid " + JSON.stringify(news.text) + ", which is news, not a warning");
  }

  // ---- E. the short form -----------------------------------------------------------------------
  const text = String(engaged1[0].text);
  expect(/in the|engaged in|\b(sea|ocean|atlantic|pacific|mediterranean)\b/i.test(text) === false,
    "(e) the sub line grew the sea clause PB-455 has not earned: " + text);
  expect(/ in sight|cell|\bof\b/.test(text) === false, "(e) the sub line grew a place clause: " + text);

  // ---- F. the peace gate -----------------------------------------------------------------------
  const cold = openMatch("1986", matchSites("1986"));
  seedOwners(cold);
  cold.clock = "running";
  cold.pieces = [
    seaPiece("blue:sub:461f", "blue", "submarine", at.x, at.y),
    seaPiece("red:carrier:461f", "red", "carrier", at.x + 2, at.y),
  ];
  const coldTick = tickMatch(cold);
  // PB-761: the trigger is the Exchange, so a gate arm that passes no events tests nothing. The
  // pass's own events plus one constructed exchange event (the shape resolve() emits) put a real
  // trigger in front of the gate; with peace ignored the line would appear from either.
  const coldEvent = {
    type: "shot", side: "blue", pieceId: "blue:sub:461f", target: "red:carrier:461f",
    targetSide: "red", attackerKind: "submarine", targetKind: "carrier", amount: 5, round: cold.round,
  };
  const coldLines = logLines(cold, "blue", [...coldTick.events, coldEvent], cold.round);
  expect(engagedLines(coldLines).length === 0, "(f) a peacetime sub beside a carrier raised an engagement warning");

  // ---- G. two of our boats engage in one round: ONE line, exactly the singular ------------------
  // PM 11896/11900: the exe has "Our sub engaged" and no plural, so two boats in contact in the
  // same round must not become "Our subs engaged" or two rows. One line, the exe's own words.
  const pair = warMatch("1942", matchSites("1942"));
  seedOwners(pair);
  pair.clock = "running";
  pair.pieces = [
    seaPiece("blue:sub:461g1", "blue", "submarine", at.x, at.y),
    seaPiece("red:carrier:461g", "red", "carrier", at.x + 2, at.y),
    seaPiece("blue:sub:461g2", "blue", "submarine", at.x + 8, at.y),
    seaPiece("red:cruiser:461g", "red", "cruiser", at.x + 6, at.y),
  ];
  const pairTick = tickMatch(pair);
  const pairLines = engagedLines(logLines(pair, "blue", pairTick.events, pair.round));
  expect(pairLines.length === 1, "(g) two boats engaging in one round produced " + pairLines.length +
    " sub lines, not one: " + JSON.stringify(pairLines));
  expect(String(pairLines[0].text) === "Our sub engaged",
    "(g) two boats engaging in one round reads " + JSON.stringify(pairLines[0].text) +
    ", not the original's singular");
  const pairCell = [Number(pairLines[0].x), Number(pairLines[0].y)];
  expect(JSON.stringify(pairCell) === JSON.stringify([at.x, at.y]) ||
    JSON.stringify(pairCell) === JSON.stringify([at.x + 8, at.y]),
    "(g) the two-boat line sits on " + pairCell + ", which is neither of our submarines");

  // ---- H. one boat, two enemies in range: still ONE line, still singular -----------------------
  const swarm = warMatch("1942", matchSites("1942"));
  seedOwners(swarm);
  swarm.clock = "running";
  swarm.pieces = [
    seaPiece("blue:sub:461h", "blue", "submarine", at.x, at.y),
    seaPiece("red:carrier:461h", "red", "carrier", at.x + 2, at.y),
    seaPiece("red:cruiser:461h", "red", "cruiser", at.x, at.y + 2),
  ];
  const swarmTick = tickMatch(swarm);
  const swarmLines = engagedLines(logLines(swarm, "blue", swarmTick.events, swarm.round));
  expect(swarmLines.length === 1, "(h) one sub in range of two enemies produced " + swarmLines.length +
    " lines, not one: " + JSON.stringify(swarmLines));
  expect(String(swarmLines[0].text) === "Our sub engaged",
    "(h) one sub in range of two enemies reads " + JSON.stringify(swarmLines[0].text) + ", not the singular");

  // ---- L. contact WITHOUT an exchange: silent, for twelve rounds ---------------------------------
  // PB-761: 7116 is an attacker's gate. A still submarine that sits inside an enemy's reach and
  // never fires raises nothing, however long the contact holds - the case the old proximity reading
  // got wrong. `lastShotRound` 9999 keeps the pair in contact with its shot clock parked.
  const parked = warMatch("1942", matchSites("1942"));
  seedOwners(parked);
  parked.clock = "running";
  parked.pieces = [
    seaPiece("blue:sub:461l", "blue", "submarine", at.x, at.y, { lastShotRound: 9999 }),
    seaPiece("red:cruiser:461l", "red", "cruiser", at.x + 2, at.y, { lastShotRound: 9999 }),
  ];
  let quiet = 0;
  for (let round = 1; round <= 12; round += 1) {
    const tick = tickMatch(parked);
    quiet += engagedLines(logLines(parked, "blue", tick.events, parked.round)).length;
    expect(Number(parked.round) === round, "(l) the parked fixture left the round sequence at " + parked.round);
  }
  expect(quiet === 0, "(l) a submarine in contact that never fired reported " + quiet + " times in 12 rounds");

  console.log(
    "pb461_sub_engage: \"" + engaged1[0].text + "\" once on cell " + engaged1[0].x + "," + engaged1[0].y +
      " tagged " + engaged1[0].tag + ", silent at levels 2/1/0, re-raised on return; cruiser control silent; " +
      "two boats in one round still one singular line; one boat in range of two foes still one singular line"
  );
}
