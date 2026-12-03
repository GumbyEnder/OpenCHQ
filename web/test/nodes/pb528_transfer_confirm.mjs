// PB-528 pin: an ACCEPTED air transfer tells the player where the plane went and how long it is
// unready, in ONE line; a refused transfer still says only its refusal.
//
// The defect (PM 12606 hand-check on 879d0c3): the transfer's own note never reached the message bar,
// so the bar kept the previous line - the buy, or the range refusal from the leg before - and a
// successful transfer read as though it had failed. Two producers were wrong: air.mjs answered with a
// sentence that named neither the berth nor the wait, and app.js's `ack` handler suppressed every
// mission's note (PB-324, correct for a strike whose `missioned` frame already speaks) without asking
// whether the event was a transfer.
//
// Wording is a PORT CHOICE, UNVERIFIED against the archive (it prints no transfer line). The FACTS are
// not: the berth this order used, and `inactiveRounds` AFTER the charge was added.
//
// Arms (each failure names its own letter):
//   (a) a ready transfer: exactly one event, its note names the berth and "unready 8 more rounds",
//       and the event's own `unready`/`to` fields agree with the sentence.
//   (b) a transfer onto an existing wait (5 left): the sentence says 13, i.e. it reads the wait the
//       order PRODUCED, not the config cost.
//   (c) a refused transfer (out of range): the refusal sentence comes back and NO event is emitted,
//       so a refusal can never flash a confirmation.
//   (d) the page: app.js's ack loop says a transfer's note even when the mission id settled, and still
//       suppresses every other mission's note.
//
// Mutant battery: web/test/mutants/pb528_transfer_confirm_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { warMatch } from "../wartime.mjs";
import { sendMission } from "../../server/air.mjs";

export const name = "pb528_transfer_confirm";

const ROUND = 10;
const PLANE = "blue:air:528";
const here = path.dirname(fileURLToPath(import.meta.url));
const appFile = path.resolve(here, "..", "..", "public", "app.js");

function fail(message) {
  throw new Error("pb528: " + message);
}

// Every failure names its arm as the leading token of the label ("a: ..."), so the battery's
// `pb528: (a)` capture grades one arm per mutant. A label is still the camelCase sentence.
function armOf(label) {
  const hit = /^([a-d])(?::|\s|$)/.exec(String(label));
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

function board(unready = 0) {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "Near Base", x: 83, y: 43, kind: "base", type: 3, owner: "blue" },
    // Outside the transfer's stand-in reach, so the range refusal is the one under test.
    { id: 12, name: "Far City", x: 200, y: 120, kind: "city", type: 4, owner: "blue" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 95, y: 50 } };
  match.pieces = [{
    id: PLANE, side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: ROUND + unready,
  }];
  return match;
}

export async function run() {
  // ---- (a) a ready transfer: one line, the berth, the wait ------------------------------------
  {
    const match = board(0);
    const order = sendMission(match, "blue", PLANE, "transfer", { x: 83, y: 43 });
    if (order.error) fail("(a) a ready plane's transfer was refused: " + order.error);
    const events = order.events || [];
    const transfers = events.filter((event) => event.type === "transfer");
    eq(transfers.length, 1, "a: one order must produce exactly one transfer event (one line)");
    const [event] = transfers;
    eq(event.note, "Transfer. Rebases to Near Base; unready 8 more rounds.", "a: the line a player reads");
    eq(event.to, "Near Base", "a: the event names the berth it used");
    eq(event.unready, 8, "a: the event carries the wait it left");
    eq(Number(match.pieces[0].inactiveUntil) - ROUND, 8, "a: the piece agrees with the sentence");
    ok(/unready 8 more rounds\.$/.test(String(event.note)), "a: the wait is not in the sentence");
    ok(!/you pick/.test(String(event.note)), "a: the note still says \"the base you pick\"");
  }

  // ---- (b) onto an existing wait: the sentence reads the result, not the cost ------------------
  {
    const match = board(5);
    const order = sendMission(match, "blue", PLANE, "transfer", { x: 83, y: 43 });
    if (order.error) fail("(b) an unready plane (5 left) was refused its transfer: " + order.error);
    const [event] = order.events.filter((e) => e.type === "transfer");
    eq(event.unready, 13, "b: 5 remaining + 8 must leave 13");
    eq(event.note, "Transfer. Rebases to Near Base; unready 13 more rounds.", "b: the line states the produced wait");
  }

  // ---- (c) a refused transfer: its refusal, and no confirmation -------------------------------
  {
    const match = board(0);
    const refused = sendMission(match, "blue", PLANE, "transfer", { x: 200, y: 120 });
    ok(Boolean(refused.error), "c: an out-of-range transfer was not refused");
    ok(/out of the aircraft's transfer range/.test(String(refused.error)),
      "c: the refusal lost its sentence: " + JSON.stringify(refused.error));
    eq(refused.events || [], [], "c: a refusal must not carry a transfer event");
    eq(match.pieces[0].x, 80, "c: a refused transfer moved the plane");
  }

  // ---- (d) the page says a transfer's note, and only a transfer's ------------------------------
  {
    const source = readFileSync(appFile, "utf8");
    const start = source.indexOf('} else if (message.op === "ack") {');
    const end = source.indexOf('} else if (message.op === "delta") {');
    ok(start >= 0 && end > start, "d: the ack branch is not where this pin expects it");
    const body = source.slice(start, end);
    // PB-532: the exemption is no longer an inline comparison; it is the audited named set.
    // The claim is unchanged - a transfer's note survives PB-324's suppression - so this arm now
    // reads the set the loop consults instead of the expression that used to spell it out.
    const setDecl = /const ACK_NOTE_KEEPS = new Set\(\[([^\]]*)\]\);/.exec(source);
    ok(setDecl, "d: the named ack-note exemption set is not declared");
    ok(/"transfer"/.test(setDecl[1]), "d: the named exemption set does not keep a transfer's note");
    ok(/ACK_NOTE_KEEPS\.has\(String\(event\.type\)\)/.test(body),
      "d: the ack branch does not let a transfer's note through PB-324's suppression");
    ok(/event\.note && \(!ownMission \|\| keepNote\)/.test(body),
      "d: the ack branch stopped consulting the exemption for this event");
    // The suppression itself must survive for every other mission kind: the guard is the pair.
    ok(/missionSettled\.has\(String\(message\.id\)\)/.test(body),
      "d: the own-mission suppression was dropped entirely");
    ok(/say\(String\(event\.note\)\)/.test(body), "d: the note is never said at all");
  }

  console.log("pb528_transfer_confirm ok: an accepted transfer emits one event whose line names the "
    + "berth and the wait it produced (8 ready, 13 stacked), a refusal carries no event, and the page "
    + "says a transfer's note while still suppressing the other missions'");
}
