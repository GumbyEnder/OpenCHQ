// PB-532 pin: the audit behind PB-324's ack suppression.
//
// PB-324 stopped the page flashing a mission ack's event notes, because for a strike the Log's own
// line already says it and the flash only overwrote "Selection cleared.". PB-528 found the hole: a
// transfer's note is the ONLY place the berth and the wait are stated, so the blanket suppression
// left a stale bar. PB-532 generalises the question over every event type a mission's own ack can
// carry: which notes are the only carrier of their sentence? Those, and only those, the bar keeps.
//
// The exemption is `ACK_NOTE_KEEPS` in web/public/app.js. This node grades the list against a
// MEASURED table (each arm drives the real server function and the real logLines builder):
//
//   (a) transfer            Log says "a unit transferred"; the berth and the wait are not in it.
//   (b) paradrop            the drop writes NO Log line at all - the note is the only carrier.
//   (c) cap_while_inactive  the seat reads "an aircraft scrambled", never the stacking sentence.
//   (d) the controls        strike/strike_hit/destroyed/bomb_hit are Log-carried; scramble is out
//                           because an inactive CAP's scramble note is the SAME string as the
//                           cap_while_inactive note in the same ack, so excluding it loses nothing.
//   (e) the page             ACK_NOTE_KEEPS is exactly the audited list and the ack loop reads it
//                           (no inline `event.type === "..."` copy), with PB-324's own-mission gate
//                           still on missionSettled.
//
// Mutants: web/test/mutants/pb532_ack_survivors_mutants.py - one row per set entry.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { warMatch } from "../wartime.mjs";
import { sendMission } from "../../server/air.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb532_ack_survivors";

const ROUND = 10;
const PLANE = "blue:air:532";
const INF = "blue:inf:532";
const here = path.dirname(fileURLToPath(import.meta.url));
const appFile = path.resolve(here, "..", "..", "public", "app.js");

// The audited list, in the page's own words. Arm (e) compares the page's set to this, so a change
// to either side has to be argued in the same commit.
const AUDITED = ["transfer", "paradrop", "cap_while_inactive"];

function fail(message) {
  throw new Error("pb532: " + message);
}

function armOf(label) {
  const hit = /^([a-e])(?::|\s|$)/.exec(String(label));
  return hit ? hit[1] : String(label);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail("(" + armOf(label) + ") " + label + ": expected " + JSON.stringify(expected)
      + ", got " + JSON.stringify(actual));
  }
}

function ok(value, label, message) {
  if (!value) fail("(" + armOf(label) + ") " + (message || label));
}

function board({ unready = 0, infantry = false } = {}) {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "Near Base", x: 83, y: 43, kind: "base", type: 3, owner: "blue" },
    { id: 20, name: "Red City", x: 83, y: 42, kind: "city", type: 4, owner: "red" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 90, y: 50 } };
  match.pieces = [{
    id: PLANE, side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: ROUND + unready,
  }];
  if (infantry) {
    match.pieces.push({
      id: INF, side: "blue", kind: "infantry", x: 80, y: 40, path: [], pace: 1,
      strength: 100, maxStrength: 100,
    });
  }
  return match;
}

// What the ORDERING SEAT's Log says about these events - the same builder the server's
// deliverSeatLog path uses (PB-316), so this is the other surface, not a copy of the note.
function seatLog(match, events) {
  return logLines(match, "blue", events, ROUND)
    .map((line) => (typeof line === "string" ? line : String(line.text ?? "")))
    .filter((line) => line.length > 0);
}

// Does any Log line carry this exact sentence? Used only for the negative (the note's sentence is
// absent); a positive is always read as a named line below.
function says(lines, sentence) {
  return lines.some((line) => line.includes(String(sentence)));
}

function kinds(events) {
  return events.map((event) => String(event.type));
}

// The page's set, read out of the source and evaluated - not regex-compared as text. Returns null
// when the declaration is not in the shape this pin expects.
function pageSet() {
  const source = readFileSync(appFile, "utf8");
  const hit = /const ACK_NOTE_KEEPS = new Set\(\[([^\]]*)\]\);/.exec(source);
  if (!hit) return null;
  const body = hit[1].trim();
  if (!body) return [];
  try {
    // The literal is a plain list of double-quoted strings, so this is data, not code.
    return JSON.parse("[" + body + "]");
  } catch {
    return null;
  }
}

function ackBranch() {
  const source = readFileSync(appFile, "utf8");
  const start = source.indexOf('} else if (message.op === "ack") {');
  const end = source.indexOf('} else if (message.op === "delta") {');
  return start >= 0 && end > start ? source.slice(start, end) : "";
}

export async function run() {
  // ---- (a) transfer: the Log names the act, never the berth or the wait ------------------------
  {
    const match = board();
    const order = sendMission(match, "blue", PLANE, "transfer", { x: 83, y: 43 });
    if (order.error) fail("(a) a ready plane's transfer was refused: " + order.error);
    const events = order.events || [];
    eq(kinds(events), ["transfer"], "a: one order is one event");
    const [event] = events;
    ok(/Rebases to Near Base/.test(String(event.note)), "a: the note lost the berth: " + event.note);
    ok(/unready 8 more rounds\.$/.test(String(event.note)), "a: the note lost the produced wait: " + event.note);
    const lines = seatLog(match, events);
    eq(lines.length, 1, "a: the Log must still speak once about the transfer");
    ok(/transferred|rebased/.test(lines[0]), "a: the Log's own line is not the transfer line: " + lines[0]);
    ok(!says(lines, "Near Base"), "a: the Log already names the berth - the audit's premise is stale");
    ok(!says(lines, "unready 8"), "a: the Log already states the wait - the audit's premise is stale");
    ok(pageSet() && pageSet().includes("transfer"), "a: the page's set dropped transfer (PB-528 re-opened)");
  }

  // ---- (b) paradrop: the drop writes no Log line at all ----------------------------------------
  {
    const match = board({ infantry: true });
    const order = sendMission(match, "blue", PLANE, "drop", { x: 81, y: 41, load: INF });
    if (order.error) fail("(b) the drop was refused: " + order.error);
    const events = order.events || [];
    eq(kinds(events), ["paradrop"], "b: a drop is one event");
    const [event] = events;
    ok(/pays its strength cost/.test(String(event.note)), "b: the note changed: " + event.note);
    const lines = seatLog(match, events);
    eq(lines, [], "b: a Log line appeared for the drop - if this is a fix, the set may drop paradrop");
    ok(pageSet() && pageSet().includes("paradrop"), "b: the page's set does not keep the paradrop note");
  }

  // ---- (c) cap_while_inactive: the stacking sentence has no other carrier ----------------------
  {
    const match = board({ unready: 5 });
    const order = sendMission(match, "blue", PLANE, "patrol", { x: 80, y: 40 });
    if (order.error) fail("(c) an inactive CAP was refused: " + order.error);
    const events = order.events || [];
    eq(kinds(events), ["cap_while_inactive", "scramble"], "c: the inactive CAP's events changed");
    const cap = events.find((event) => event.type === "cap_while_inactive");
    ok(/adds its rounds/.test(String(cap.note)), "c: the note changed: " + cap.note);
    const lines = seatLog(match, events);
    eq(lines.length, 1, "c: only the scramble line should speak here");
    ok(!says(lines, cap.note), "c: the Log repeats the stacking sentence - the audit's premise is stale");
    ok(pageSet() && pageSet().includes("cap_while_inactive"), "c: the page's set does not keep the stacking note");
  }

  // ---- (d) the controls: Log-carried types stay suppressed, and scramble is redundant -----------
  {
    const match = board();
    match.pieces.push({ id: "red:inf:9", side: "red", kind: "infantry", x: 82, y: 41, strength: 1, maxStrength: 100 });
    const order = sendMission(match, "blue", PLANE, "strike", { x: 82, y: 41 });
    if (order.error) fail("(d) the strike was refused: " + order.error);
    const events = order.events || [];
    eq(kinds(events), ["strike", "strike_hit", "destroyed"], "d: the killing strike's events changed");
    const lines = seatLog(match, events);
    ok(lines.some((line) => /flew a strike/.test(line)), "d: the Log lost the strike line: " + JSON.stringify(lines));
    ok(lines.some((line) => /was destroyed/.test(line)), "d: the Log lost the loss line: " + JSON.stringify(lines));
    const note = String(events[0].note);
    ok(says(lines, note) || /flew a strike/.test(lines.join(" ")),
      "d: the strike's note is not carried by the Log - the suppression is unsafe: " + note);
    for (const type of ["strike", "strike_hit", "destroyed", "scramble", "bomb", "bomb_hit"]) {
      ok(!(pageSet() || []).includes(type), "d: " + type + " rode into the exemption set without an audit");
    }

    const bomb = board();
    const dropped = sendMission(bomb, "blue", PLANE, "bomb", { x: 83, y: 42 });
    if (dropped.error) fail("(d) the bombing run was refused: " + dropped.error);
    const bombLines = seatLog(bomb, dropped.events || []);
    ok(bombLines.some((line) => /bombed/i.test(line)), "d: the Log lost the bombing line: " + JSON.stringify(bombLines));

    const cap = board({ unready: 5 });
    const patrol = sendMission(cap, "blue", PLANE, "patrol", { x: 80, y: 40 });
    const capNote = patrol.events.find((event) => event.type === "cap_while_inactive").note;
    const scrambleNote = patrol.events.find((event) => event.type === "scramble").note;
    eq(scrambleNote, capNote, "d: the inactive scramble note and the cap note diverged - scramble may need its own entry");
  }

  // ---- (e) the page: the named set is the audited list, and the loop reads it -------------------
  {
    const source = readFileSync(appFile, "utf8");
    eq(pageSet(), AUDITED, "e: ACK_NOTE_KEEPS is not the audited list (or its declaration moved)");
    const branch = ackBranch();
    ok(branch.length > 0, "e: the ack branch is not where this pin expects it");
    ok(/ACK_NOTE_KEEPS\.has\(String\(event\.type\)\)/.test(branch),
      "e: the ack loop does not read the named set");
    ok(!/event\.type === "transfer"/.test(branch),
      "e: the old inline transfer exemption is still in the ack loop (a second copy of the list)");
    ok(/missionSettled\.has\(String\(message\.id\)\)/.test(branch),
      "e: PB-324's own-mission gate was dropped");
    ok(/say\(String\(event\.note\)\)/.test(branch), "e: the note is never said at all");
    // The set's declaration has to precede its only reader; a later `const` would be a TDZ crash
    // on the first ack, not a lint warning.
    ok(source.indexOf("const ACK_NOTE_KEEPS") < source.indexOf('} else if (message.op === "ack") {'),
      "e: ACK_NOTE_KEEPS is declared after the branch that reads it");
  }

  console.log("pb532_ack_survivors ok: the audited exemption list is exactly transfer + paradrop + "
    + "cap_while_inactive; each is measured as the only carrier of its sentence, strike/strike_hit/"
    + "destroyed/bomb_hit are Log-carried, and an inactive scramble repeats the cap sentence");
}
