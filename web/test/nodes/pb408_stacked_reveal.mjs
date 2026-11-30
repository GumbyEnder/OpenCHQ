// PB-408: a stacked sighting (count > 1) names the door its pieces came through.
//
// PB-404b made a SINGLE enemy sighting say "revealed by Intel" / "revealed by satellite" instead of
// "in sight", and deliberately left a stacked group on the old wording. That leftover is this card:
// two units under the intel bar read as if the seat's own troops had eyes on them, and a group that
// mixed plain sight with a paid reveal said "in sight" over both.
//
// The arms read the shipped sentence out of `logLines`, the same entry the Crisis strip and the Log
// render, not a hand-built string:
//
//   (a) INTEL STACK      two red pieces at one cell, both known only through the running bar
//                        -> "2 enemy units are revealed by Intel", never "in sight"
//   (b) SATELLITE STACK  two red pieces at one cell, both only from a pass
//                        -> "2 enemy units are revealed by satellite"
//   (c) MIXED            a red tank in plain sight and a red submarine (hidden from sight, PB-295)
//                        at the same cell under the bar -> one sentence that counts 1 in sight and
//                        1 revealed by Intel; the revealed piece is never called "in sight"
//   (d) CONTROL          two red tanks in plain sight -> "2 enemy units are in sight", no reveal word
//   (e) ONE PIECE        the PB-404b single-piece sentences are unchanged by this card's rewrite
//
// Every reading is through `forSeat` inside logLines; `source` on those pieces is set by the shipped
// view (PB-404), so the arm grades the producer + wording together.

import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { scanSpec } from "../../public/scan.mjs";
import { buySatellite, tickSatellites } from "../../server/satellite.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb408_stacked_reveal";

function fail(message) {
  throw new Error("node test pb408_stacked_reveal: " + message);
}

function piece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: extra.domain || "land", kind, x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, movedRound: -1,
    strength: 100, maxStrength: 100,
    ...extra,
  };
}

function board(era, round = 4) {
  const match = openMatch(era, []);
  match.clock = "running";
  match.round = round;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [];
  match.seen = {};
  return match;
}

// Era 9999 withholds ordinary sight until red's capital has been found from a blue piece; the bar's
// reveal crosses that gate (PB-223), which is what lets two far red pieces be on the wire at all.
function concealedBoard() {
  const match = board("9999");
  match.capitals = { blue: { x: 79, y: 44 }, red: { x: 260, y: 90 } };
  match.sites = [{ id: 10, name: "Home", kind: "city", owner: "blue", x: 79, y: 44 }];
  match.pieces = [
    piece("blue:home", "blue", "tank", 79, 44),
    piece("red:stack-1", "red", "tank", 255, 44),
    piece("red:stack-2", "red", "infantry", 255, 44),
  ];
  return match;
}

// Put the bar's leading edge five cells PAST `x` now, instead of sleeping a pass out inside a pin.
// The span is [lead - barCells, lead), so backing to exactly x leaves x on the excluded edge and the
// arm would flap on scheduler jitter; five cells is a fifth of the 20-cell bar.
function cover(match, x) {
  const spec = scanSpec(320);
  match.scan.startedAt = Date.now() - Math.round(((x + 5) / spec.cellsPerSecond) * 1000);
}

function spottedLines(match, side = "blue") {
  return logLines(match, side, [], match.round).filter((line) => line.tag === "spotted");
}

export async function run(ctx = {}) {
  const failHard = typeof ctx.fail === "function" ? ctx.fail : fail;

  // (a) INTEL STACK — both pieces exist on this seat's wire only because the bar covers their
  // column, so both carry source "intel". The sentence must say so once for the group.
  {
    const match = concealedBoard();
    const bought = useTool(match, "blue", "intel");
    if (!bought || bought.ok !== true) failHard("(a) the intel purchase was refused: " + JSON.stringify(bought));
    if (!match.scan) failHard("(a) the intel purchase armed no scan, so there is no bar to attribute");
    cover(match, 255);
    const spotted = spottedLines(match);
    const line = spotted.find((entry) => /revealed by Intel/.test(entry.text)) || null;
    if (!line) failHard("(a) no stacked intel line was raised: " + JSON.stringify(spotted.map((entry) => entry.text)));
    if (!line.text.startsWith("2 enemy units are revealed by Intel")) {
      failHard("(a) a stacked intel group said " + JSON.stringify(line.text) + ", not \"2 enemy units are revealed by Intel\" (a place suffix may follow)");
    }
    if (/\bin sight\b/.test(line.text)) failHard("(a) a stacked intel group still says \"in sight\": " + line.text);
  }

  // (b) SATELLITE STACK — the other paid door, same shape. This also proves the two doors are not
  // collapsed into one word at group size.
  {
    const match = board("1986");
    match.peace = null;
    match.pieces = [
      piece("blue:home", "blue", "tank", 40, 44),
      piece("red:orbit-1", "red", "tank", 200, 100),
      piece("red:orbit-2", "red", "infantry", 200, 100),
    ];
    const bought = buySatellite(match, "blue", 200, 100);
    if (!bought || bought.ok !== true) failHard("(b) the satellite purchase was refused: " + JSON.stringify(bought));
    tickSatellites(match);
    const spotted = spottedLines(match);
    const line = spotted.find((entry) => /revealed by satellite/.test(entry.text)) || null;
    if (!line) failHard("(b) no stacked satellite line was raised: " + JSON.stringify(spotted.map((entry) => entry.text)));
    if (!line.text.startsWith("2 enemy units are revealed by satellite")) {
      failHard("(b) a stacked satellite group said " + JSON.stringify(line.text) + ", not \"2 enemy units are revealed by satellite\" (a place suffix may follow)");
    }
    if (/\bin sight\b/.test(line.text)) failHard("(b) a stacked satellite group still says \"in sight\": " + line.text);
  }

  // (c) MIXED — a tank inside the blue tank's sight and a submarine at the same cell. The submarine
  // has not moved and is not fighting, so ordinary sight does not answer for it (PB-295); the bar
  // does. One group, two doors: the sentence must count both and must not call the submarine a
  // plain sighting.
  {
    const match = board("1986");
    match.peace = null;
    match.pieces = [
      piece("blue:near", "blue", "tank", 155, 32),
      piece("red:seen", "red", "tank", 158, 33),
      piece("red:sub", "red", "submarine", 158, 33, { domain: "sea" }),
    ];
    const bought = useTool(match, "blue", "intel");
    if (!bought || bought.ok !== true) failHard("(c) the intel purchase was refused: " + JSON.stringify(bought));
    cover(match, 158);
    const spotted = spottedLines(match);
    const line = spotted.find((entry) => /in sight/.test(entry.text) && /revealed by Intel/.test(entry.text)) || null;
    if (!line) failHard("(c) no mixed sight/reveal line was raised: " + JSON.stringify(spotted.map((entry) => entry.text)));
    if (!line.text.startsWith("1 enemy unit is in sight and 1 is revealed by Intel")) {
      failHard("(c) a mixed group said " + JSON.stringify(line.text) + ", not \"1 enemy unit is in sight and 1 is revealed by Intel\"");
    }
  }

  // (d) CONTROL — a stacked group both of whose pieces are in plain sight keeps the old sentence and
  // must not sprout a reveal word. Without this arm a fix that prints "revealed by Intel" on every
  // stack would pass (a)-(c).
  {
    const match = board("1986");
    match.peace = null;
    match.pieces = [
      piece("blue:near", "blue", "tank", 155, 32),
      piece("red:seen-1", "red", "tank", 158, 33),
      piece("red:seen-2", "red", "infantry", 158, 33),
    ];
    const spotted = spottedLines(match);
    const line = spotted[0] || null;
    if (!line) failHard("(d) no stacked sight line was raised");
    if (!line.text.startsWith("2 enemy units are in sight")) {
      failHard("(d) a stacked plain sighting said " + JSON.stringify(line.text) + ", not \"2 enemy units are in sight\"");
    }
    if (/revealed by/.test(line.text)) failHard("(d) a plain sighting claims a paid reveal: " + line.text);
  }

  // (e) ONE PIECE — the PB-404b sentences survive the rewrite byte-for-byte. pb404 owns these arms in
  // full; this is the control that keeps this card from moving a single-piece sentence while it
  // teaches the stacked ones a new shape.
  {
    const match = concealedBoard();
    match.pieces = [piece("blue:home", "blue", "tank", 79, 44), piece("red:far", "red", "tank", 255, 44)];
    const bought = useTool(match, "blue", "intel");
    if (!bought || bought.ok !== true) failHard("(e) the intel purchase was refused: " + JSON.stringify(bought));
    cover(match, 255);
    const line = spottedLines(match)[0] || null;
    if (!line) failHard("(e) no single-piece line was raised");
    if (!line.text.startsWith("an enemy is revealed by Intel")) {
      failHard("(e) a single intel piece said " + JSON.stringify(line.text) + ", not \"an enemy is revealed by Intel\"");
    }
  }

  if (typeof ctx.mark === "function") ctx.mark("pb408_stacked_reveal");
  return "ok";
}
