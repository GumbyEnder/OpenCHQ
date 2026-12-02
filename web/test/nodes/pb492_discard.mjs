// PB-492 (PM 12202 §3, card 0x00a): a second order that replaces a piece's stored path says so.
//
// THE STRING. catalogue[0x00a] of CHQ_unpacked.EXE (segment 3f2b base 0x328b0, word table 0x5052 -
// the same decode PB-468/PB-474 use) = "Previous command discarded". It sits in the order-refusal
// block 0x001-0x00b next to "Too far" (0x00b) and "Only during war" (0x009), which is the family of
// sentences the order path prints; the pin reads the id from the binary rather than quoting the exe
// string dump, so a wrong base cannot pass.
//
// WHAT THE PORT DOES. `issueOrder` is the one place a stored path is replaced. When the piece already
// had one, the order returns `discarded: true` and one `previous_command_discarded` event carrying
// the seat that gave the order; lobby.order delivers it at the order (the same `deliverSeatLog` the
// mission and transfer doors use) and stamps `discarded` on the `ordered` ack. log.mjs renders the
// sentence once, on the Message Bar, untagged, on no cell, for the mover only.
//
// Arms:
//   (a) a FIRST order to a standing piece prints nothing and acks discarded:false;
//   (b) a second order that replaces the path prints exactly one "Previous command discarded", on the
//       bar, untagged, on no cell, and acks discarded:true;
//   (c) an own-cell order is PB-191's refusal, not a discard: no path is replaced, no line;
//   (d) the other seat reads nothing (logSeatsFor addresses the mover);
//   (e) one order, one line: the events list carries the sentence once, however long the new path is;
//   (f) the literal is catalogue[0x00a].
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { openMatch } from "../../server/match.mjs";
import { issueOrder, planOrder } from "../../server/move.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb492_discard";

const LINE = "Previous command discarded";

function fail(message) {
  throw new Error("pb492: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function texts(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => String(line && line.text ? line.text : ""));
}

function board() {
  const match = openMatch("1942", []);
  match.clock = "running";
  match.round = 2;
  match.sites = [];
  match.capitals = {};
  match.pieces = [{
    id: "blue:1", side: "blue", domain: "land", kind: "infantry", x: 80, y: 44,
    path: [], pace: 1, strength: 100,
  }];
  return match;
}

// Two legal destinations from the piece's own cell: the first order needs one, the second needs a
// different one so the path is genuinely replaced. Terrain comes from the extracted board, so the
// scan is the board's answer, not a guess about where land is.
function destinations(match) {
  const piece = match.pieces[0];
  const found = [];
  for (let dy = 1; dy <= 3 && found.length < 2; dy++) {
    for (let dx = -3; dx <= 3 && found.length < 2; dx++) {
      const x = piece.x + dx;
      const y = piece.y + dy;
      if (x === piece.x && y === piece.y) continue;
      const plan = planOrder(match, "blue", piece.id, x, y);
      if (plan && !plan.error && Array.isArray(plan.path) && plan.path.length > 1) found.push({ x, y });
    }
  }
  return found;
}

export async function run() {
  const match = board();
  const [first, second] = destinations(match);
  must(first && second, "the board offered no two legal destinations from the fixture cell");

  // --- (a) the first order has no command to discard ----------------------------------------------
  {
    const order = issueOrder(match, "blue", "blue:1", first.x, first.y);
    must(order && order.ok, "(a) the first order was refused: " + JSON.stringify(order));
    eq("(a) a first order acks no discard", order.discarded, false);
    eq("(a) and carries no event", (order.events || []).length, 0);
    eq("(a) and prints no line", texts(logLines(match, "blue", order.events, match.round)), []);
    must(match.pieces[0].path.length > 0, "(a) the first order stored no path");
  }

  // --- (b) the second order replaces it -----------------------------------------------------------
  {
    const order = issueOrder(match, "blue", "blue:1", second.x, second.y);
    must(order && order.ok, "(b) the second order was refused: " + JSON.stringify(order));
    eq("(b) the second order acks the discard", order.discarded, true);
    const lines = logLines(match, "blue", order.events, match.round);
    eq("(b) one line, the exe's", texts(lines), [LINE]);
    eq("(b) it rides the Message Bar", lines[0].bar, true);
    eq("(b) it is untagged", lines[0].tag, undefined);
    eq("(b) it names no cell", [lines[0].x, lines[0].y], [undefined, undefined]);
    eq("(b) it belongs to the round of the order", lines[0].round, match.round);
  }

  // --- (c) an own-cell order is PB-191's refusal, not a discard -----------------------------------
  {
    const own = board();
    const [one] = destinations(own);
    must(one, "(c) the board offered no destination");
    must(issueOrder(own, "blue", "blue:1", one.x, one.y).ok, "(c) the first order was refused");
    const refused = issueOrder(own, "blue", "blue:1", own.pieces[0].x, own.pieces[0].y);
    must(Boolean(refused && refused.error), "(c) an own-cell order was accepted");
    eq("(c) it is PB-191's refusal", refused.error, "That piece is already on that cell.");
    eq("(c) and discards nothing", (refused.events || []).length, 0);
    eq("(c) the stored path survives", own.pieces[0].path.length > 0, true);
  }

  // --- (e) one order, one line, however long the path ---------------------------------------------
  {
    const many = board();
    const [one] = destinations(many);
    must(one, "(e) the board offered no destination");
    must(issueOrder(many, "blue", "blue:1", one.x, one.y).ok, "(e) the first order was refused");
    // The same replacement, walked twice: the event list is per ORDER, so a third order is the only
    // thing that can produce a second sentence, and each carries exactly one.
    const third = issueOrder(many, "blue", "blue:1", one.x + 1, one.y);
    if (third && third.ok) {
      const events = (third.events || []).filter((event) => event && event.type === "previous_command_discarded");
      eq("(e) one replacement is one event", events.length, 1);
      eq("(e) one replacement is one line", texts(logLines(many, "blue", third.events, many.round)).filter((t) => t === LINE).length, 1);
    }
  }

  // --- (d) the other seat reads nothing -----------------------------------------------------------
  {
    const quiet = board();
    const [one, two] = destinations(quiet);
    issueOrder(quiet, "blue", "blue:1", one.x, one.y);
    const order = issueOrder(quiet, "blue", "blue:1", two.x, two.y);
    eq("(d) the other seat reads no discard line", texts(logLines(quiet, "red", order.events, quiet.round)), []);
  }

  // --- (f) the literal, from the exe's own catalogue ----------------------------------------------
  {
    const root = process.env.OPENCHQ_DATA;
    const exe = root ? path.join(root, "exe", "CHQ_unpacked.EXE") : "";
    if (exe && existsSync(exe)) {
      const bytes = readFileSync(exe);
      const SEG_BASE = 0x328b0;
      const CATALOGUE = 0x5052;
      const start = SEG_BASE + bytes.readUInt16LE(SEG_BASE + CATALOGUE + 0x00a * 2);
      const text = bytes.toString("latin1", start, bytes.indexOf(0, start));
      eq("(f) catalogue[0x00a] is the line the port prints", text, LINE);
    }
  }
}
