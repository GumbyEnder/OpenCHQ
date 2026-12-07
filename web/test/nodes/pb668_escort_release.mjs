// pb668_escort_release - a link cannot outlive its cargo.
//
// PM 14353's diagnostic on the real 1942 board: at the link (r32) and again four rounds later the
// seat's payload carried blue:open:infantry:19 afloat (ocean, transport true, strength 100); the
// first sail order reached the server; from the next attempt on the id was gone from the payload for
// all 47 remaining tries, and the room's saved final state held no piece with that id and no piece
// carrying either half of the link. The cargo was SUNK, not landed - a landed piece keeps its id -
// and the ship spent the rest of the run holding an id nothing answers.
//
// PB-668: when the cargo dies, lands or leaves cargo state, clear BOTH halves, log once to the owner
// and let the hull fall back to its own orders (an empty path, not the dead cargo's station).
//
// Arms:
//   a  sunk: the id is in the link and not in the match -> one escort_released {why:"sunk"}, both
//      halves cleared, the hull's station path emptied;
//   b  landed: the piece is there with transport:false -> why:"landed", and the transport's own
//      escortedBy is cleared too (it still carried the ship's id);
//   c  captured: the piece is there on the other side -> why:"captured";
//   d  non-vacuity: a healthy pair emits NO release and does get a station;
//   e  once: the round after the release emits nothing (a link already cleared is not re-told);
//   f  the log: the owner gets one line naming the reason, the enemy gets none;
//   g  the tick: the release rides THIS round's events, not pendingEvents.
//
// Mutants: web/test/mutants/pb668_release_mutants.py (silent clear, one half only, dead station kept).
import { followEscorts } from "../../server/escort.mjs";
import { logLines } from "../../server/log.mjs";
import { openMatch } from "../../server/match.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb668_escort_release";

function fail(message) {
  throw new Error("pb668: " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": " + a + " !== " + b);
}

function ship(id, side, x, y, extra = {}) {
  const max = combatRules().maxStrength;
  return { id, side, domain: "sea", kind: "carrier", x, y, path: [], pace: 1, transport: false, strength: max, maxStrength: max, ...extra };
}

function land(id, side, x, y, extra = {}) {
  const max = combatRules().maxStrength;
  return { id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1, strength: max, maxStrength: max, ...extra };
}

function match(pieces) {
  return { era: "1986", round: 10, foughtRound: -1, pieces, capitals: {}, sites: [], sides: {} };
}

function onlyRelease(events, label) {
  const rows = (events || []).filter((event) => event && event.type === "escort_released");
  eq(label + ": exactly one release", rows.length, 1);
  return rows[0];
}

export async function run() {
  // --- a: sunk -------------------------------------------------------------------------------
  {
    const escort = ship("escort", "blue", 10, 10, { escorting: "t", path: [{ x: 11, y: 10, pace: 1 }], escortHoldFor: "t" });
    const m = match([escort]);
    const events = followEscorts(m);
    const event = onlyRelease(events, "arm a");
    eq("arm a: the reason is sunk", event.why, "sunk");
    eq("arm a: the event names the dead id", event.transportId, "t");
    eq("arm a: the event is the owner's", event.side, "blue");
    eq("arm a: the ship's half is cleared", escort.escorting, undefined);
    eq("arm a: the hold memory is cleared", escort.escortHoldFor, undefined);
    eq("arm a: the dead cargo's station is not kept", escort.path, []);

    // --- e: once - a link already cleared is not re-told -------------------------------------
    eq("arm e: the next round emits nothing", followEscorts(m), []);
  }

  // --- b: landed ----------------------------------------------------------------------------
  {
    // A landed transport keeps its id and its own escortedBy until the release clears it.
    const transport = land("t", "blue", 11, 10, { transport: false, escortedBy: "escort" });
    const escort = ship("escort", "blue", 10, 10, { escorting: "t", path: [{ x: 11, y: 10, pace: 1 }] });
    const events = followEscorts(match([escort, transport]));
    const event = onlyRelease(events, "arm b");
    eq("arm b: the reason is landed", event.why, "landed");
    eq("arm b: the ship's half is cleared", escort.escorting, undefined);
    eq("arm b: the transport's half is cleared", transport.escortedBy, undefined);
    eq("arm b: the station path is cleared", escort.path, []);
  }

  // --- c: captured --------------------------------------------------------------------------
  {
    const transport = land("t", "red", 11, 10, { transport: true, escortedBy: "escort" });
    const escort = ship("escort", "blue", 10, 10, { escorting: "t" });
    const events = followEscorts(match([escort, transport]));
    const event = onlyRelease(events, "arm c");
    eq("arm c: the reason is captured", event.why, "captured");
    eq("arm c: the ship's half is cleared", escort.escorting, undefined);
    eq("arm c: the new owner's half is cleared", transport.escortedBy, undefined);
  }

  // --- d: non-vacuity - a healthy pair is left alone ---------------------------------------
  {
    const transport = land("t", "blue", 11, 10, { transport: true, escortedBy: "escort" });
    const escort = ship("escort", "blue", 10, 10, { escorting: "t" });
    const events = followEscorts(match([escort, transport]));
    eq("arm d: a live pair emits no release", events, []);
    eq("arm d: a live pair still names its cargo", escort.escorting, "t");
    if (!Array.isArray(escort.path)) fail("arm d: the escort lost its path array");
  }

  // --- f: the log ---------------------------------------------------------------------------
  {
    const escort = ship("escort", "blue", 10, 10, { escorting: "t" });
    const m = match([escort]);
    const event = onlyRelease(followEscorts(m), "arm f");
    const mine = logLines(m, "blue", [event], 11);
    if (!mine.length) fail("arm f: the release produced no log line");
    if (!/stopped escorting/i.test(mine[0].text)) fail("arm f: the line does not name the release: " + mine[0].text);
    if (!/sunk/i.test(mine[0].text)) fail("arm f: the line does not name the reason: " + mine[0].text);
    eq("arm f: one line, not two", mine.length, 1);

    const landed = land("t2", "blue", 11, 10, { transport: false });
    const m2 = match([ship("escort2", "blue", 10, 10, { escorting: "t2" }), landed]);
    const event2 = onlyRelease(followEscorts(m2), "arm f-landed");
    const mineLanded = logLines(m2, "blue", [event2], 11);
    if (!/landed/i.test(mineLanded[0].text)) fail("arm f: a landed cargo's line does not say landed: " + mineLanded[0].text);

    eq("arm f: the enemy is not told about your release", logLines(m, "red", [event], 11).length, 0);
    eq("arm f: the enemy is not told about the landing", logLines(m2, "red", [event2], 11).length, 0);
  }

  // --- g: the tick carries it this round ----------------------------------------------------
  {
    const max = combatRules().maxStrength;
    const m = openMatch("1986", []);
    m.clock = "running";
    m.pieces = [{
      id: "blue:open:cruiser:1", side: "blue", domain: "sea", kind: "cruiser",
      x: 8, y: 0, path: [], pace: 1, facing: null, fighting: null, shots: 0,
      strength: max, maxStrength: max, escorting: "blue:open:infantry:9",
    }];
    const ticked = tickMatch(m);
    const releases = (ticked.events || []).filter((event) => event && event.type === "escort_released");
    eq("arm g: the tick's own event list carries the release", releases.length, 1);
    eq("arm g: the reason is sunk", releases[0].why, "sunk");
    eq("arm g: the tick did not park it on pendingEvents",
      (ticked.match.pendingEvents || []).filter((event) => event && event.type === "escort_released").length, 0);
    const hull = ticked.match.pieces.find((piece) => piece.id === "blue:open:cruiser:1");
    eq("arm g: the hull is free of the dead id", hull.escorting, undefined);
  }

  console.log("pb668: sunk/landed/captured each clear both halves, empty the station path and emit one"
    + " escort_released (owner's log line names the reason); a live pair emits nothing; the tick"
    + " carries the release in its own round");
}
