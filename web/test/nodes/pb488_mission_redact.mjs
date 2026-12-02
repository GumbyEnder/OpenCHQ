// PB-488: the mission's raw draws are the ACTING seat's record. The other seat reads the odds the
// mission produced, never the 0..99 draws behind them.
//
// frodo 12162: PB-486 stamped `roll`/`roll2`/`localE`/`localA`/`nibble` onto the launch and every
// `strike_hit` (airOdds in air.mjs), and `air_mission_failed` already published them. The air stream
// is an LCG over a 32-bit state and a published 0..99 draw is ~6.6 bits, so a seat that reads both
// rolls off a few of its opponent's missions can narrow the state and predict the opponent's future
// rolls. The events are NOT the actor's private copy: `sendMission`'s result is queued with
// `queueEvents`, one list drains into the round, and the film stores those events verbatim for both
// seats.
//
// THE FIX (PM 12163 AC): `missionEventsForSeat(events, seat)` builds the reader's own copy - the
// actor keeps `roll`/`roll2`, every other seat gets the derived odds (`localE`/`localA`/`nibble`)
// with the draws removed. It is applied at the two places a seat is handed events: the round's log
// beat (deliverSeatLog, one shared list fanned out per seat) and the film read (framesFor, whose
// frames a participant can replay). The stored frame is NOT rewritten, so the digest does not move.
//
// Arms (labels are the mutant targets):
//   (a) the acting seat keeps the raw draws - launch, strike_hit and air_mission_failed alike - and
//       the shared list still carries them after the other seat's copy was built (nothing is
//       redacted in place: the queue and the film frame are one record, not two);
//   (b) the other seat's copy has NO roll/roll2 on any of the three shapes and KEEPS the derived
//       odds (localE/localA/nibble) plus the branch, the killed aircraft and the sentence;
//   (c) the film is read per seat: both seats read the same stored round, each sees its own draws
//       and not the other's; the stored payload still carries both (verbatim), the digest is
//       unchanged by a read, and an account that did not sit in the match gets null;
//   (d) redaction is FIELD-level: the projected list still prints the defender's repelled sentence
//       and the attacker's failure sentence, and it prints exactly the lines the unprojected list
//       does - a redaction that ate the event would take the sentence with it.
//
// The node collects failures and throws them all at the end, so one mutant run can show every arm
// it reds.
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { missionEventsForSeat, sendMission } from "../../server/air.mjs";
import { logLines } from "../../server/log.mjs";
import { draw } from "../../server/rng.mjs";

export const name = "pb488_mission_redact";

const failures = [];

function fail(message) {
  // The mutant battery greps the arm labels out of this text, so every failure carries the prefix.
  failures.push("pb488: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

const SITE = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };
const AT = { x: 82, y: 46 };

function plane(id, side, x, y, extra = {}) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, strength: 100, ...extra };
}

function hull(id, side, kind, x, y, extra = {}) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier" || kind === "destroyer";
  return { id, side, kind, x, y, domain: sea ? "sea" : "ground", strength: 100, path: [], pace: 1, ...extra };
}

function match(pieces, extra = {}) {
  return {
    round: 1,
    pieces,
    sites: [SITE],
    capitals: {},
    sides: {},
    era: "1986",
    ...extra,
  };
}

// The stream is forced by finding a STATE that yields the two rolls the arm needs - never by
// stubbing the roll itself, so the draw and its state advance are exercised as production runs them.
function stateFor(pair) {
  const [want1, want2] = pair;
  for (let state = 1; state < 200000; state++) {
    const first = draw(state);
    if (Math.floor(first.value * 100) !== want1) continue;
    const second = draw(first.state);
    if (Math.floor(second.value * 100) !== want2) continue;
    return state;
  }
  throw new Error("pb488: no stream state yields rolls " + JSON.stringify(pair));
}

function withRolls(m, pair) {
  m.airRng = { state: stateFor(pair) };
  return m;
}

function shapes(events) {
  const byType = (type) => (Array.isArray(events) ? events : []).filter((event) => event && event.type === type);
  return { launch: byType("strike").length ? byType("strike") : byType("bomb"), hit: byType("strike_hit"), missed: byType("air_mission_failed") };
}

const DRAWS = ["roll", "roll2"];
const ODDS = ["localE", "localA", "nibble"];

function carriesDraws(event) {
  return DRAWS.some((field) => event && event[field] !== undefined);
}

function texts(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => String(line && line.text ? line.text : ""));
}

export async function run() {
  // Two missions from BLUE, on a red tank sitting at the target cell (so the defender can SEE the
  // failure and read its own sentence): one that flies and hits, one that fails.
  const flownMatch = withRolls(match([plane("p1", "blue", 80, 44), hull("t1", "red", "tank", AT.x, AT.y)]), [0, 0]);
  const flown = sendMission(flownMatch, "blue", "p1", "strike", AT);
  must(flown && flown.ok, "(a) the flying strike was refused: " + JSON.stringify(flown && flown.error));

  const missedMatch = withRolls(match([plane("p1", "blue", 80, 44), hull("t1", "red", "tank", AT.x, AT.y)]), [91, 0]);
  const missed = sendMission(missedMatch, "blue", "p1", "strike", AT);
  must(missed && missed.ok, "(a) the failing strike was refused: " + JSON.stringify(missed && missed.error));

  const flownShapes = shapes(flown.events);
  const missedShapes = shapes(missed.events);
  must(flownShapes.launch.length === 1, "(a) the flown strike carries no launch event");
  must(flownShapes.hit.length >= 1, "(a) the flown strike carries no strike_hit event");
  must(missedShapes.launch.length === 1, "(a) the failing strike carries no launch event");
  must(missedShapes.missed.length === 1, "(a) the failing strike carries no air_mission_failed event");

  // ---- (a) the acting seat keeps the raw draws on all three shapes ----------------------------
  for (const [label, event] of [
    ["launch (flown)", flownShapes.launch[0]],
    ["strike_hit", flownShapes.hit[0]],
    ["air_mission_failed", missedShapes.missed[0]],
  ]) {
    eq("(a) the actor's " + label + " keeps the raw roll", typeof event.roll, "number");
    eq("(a) the actor's " + label + " keeps the raw roll2", typeof event.roll2, "number");
    for (const field of ODDS) eq("(a) the actor's " + label + " keeps " + field, typeof event[field], "number");
  }
  // The actor's own projection is the identity: no needless copy, and nothing removed.
  {
    const same = missionEventsForSeat(flown.events, "blue");
    eq("(a) the actor's projection returns the same event objects",
      same.map((event, index) => event === flown.events[index]), flown.events.map(() => true));
  }

  // ---- (b) the other seat gets the odds, not the draws ----------------------------------------
  {
    const seen = missionEventsForSeat(flown.events, "red");
    const seenMissed = missionEventsForSeat(missed.events, "red");
    const scan = [
      ["launch (flown)", seen.find((event) => event && (event.type === "strike" || event.type === "bomb"))],
      ["strike_hit", seen.find((event) => event && event.type === "strike_hit")],
      ["air_mission_failed", seenMissed.find((event) => event && event.type === "air_mission_failed")],
    ];
    for (const [label, event] of scan) {
      must(Boolean(event), "(b) the other seat lost the whole " + label + " event");
      if (!event) continue;
      eq("(b) the other seat's " + label + " carries no raw roll", event.roll, undefined);
      eq("(b) the other seat's " + label + " carries no raw roll2", event.roll2, undefined);
      for (const field of ODDS) {
        eq("(b) the other seat's " + label + " keeps " + field, typeof event[field], "number");
      }
      eq("(b) the other seat's " + label + " is still the actor's mission", event.side, "blue");
    }
    eq("(b) the failure still names its branch",
      (seenMissed.find((event) => event && event.type === "air_mission_failed") || {}).branch,
      missedShapes.missed[0].branch);
    eq("(b) the failure still carries its sentence",
      (seenMissed.find((event) => event && event.type === "air_mission_failed") || {}).note,
      missedShapes.missed[0].note);
    // Nothing was redacted in place: the shared list (the queue, and the film's frame) is one record.
    for (const event of [...flown.events, ...missed.events]) {
      if (event && event.type === "income") continue;
      eq("(a) the shared " + String(event && event.type) + " event still carries its draws", carriesDraws(event), true);
    }
  }

  // ---- (c) the film is read per seat ---------------------------------------------------------
  {
    const history = await import("../../server/history.mjs");
    const { openMatch } = await import("../../server/match.mjs");
    const { matchSites } = await import("../../server/board.mjs");
    const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb488-"));
    const handle = new DatabaseSync(path.join(dir, "openchq.sqlite"));
    handle.exec("PRAGMA journal_mode = WAL");
    history.ensureHistorySchema(handle);

    const openm = openMatch("1942", matchSites("1942"));
    openm.round = 3;
    const room = {
      id: "pb488-film",
      seats: { blue: { username: "ada", kind: "human" }, red: { username: "grace", kind: "human" } },
      match: openm,
    };
    must(history.startFilm(room, handle), "(c) the film did not start");

    // One round carrying BOTH seats' missions: blue flew and hit, red failed.
    const frameEvents = [
      { type: "strike", side: "blue", pieceId: "b1", mode: "strike", roll: 12, roll2: 33, localE: 101, localA: 10, nibble: 0, round: 3 },
      { type: "strike_hit", side: "blue", pieceId: "b1", target: "r1", domain: "ground", amount: 40, before: 100, strength: 60, roll: 12, roll2: 33, localE: 101, localA: 10, nibble: 0, round: 3 },
      { type: "strike", side: "red", pieceId: "r9", mode: "strike", roll: 71, roll2: 8, localE: 42, localA: 39, nibble: 9, round: 3 },
      { type: "air_mission_failed", side: "red", pieceId: "r9", mode: "strike", branch: "aborted", aborted: true, killed: null, roll: 95, roll2: 8, localE: 42, localA: 39, nibble: 9, round: 3 },
    ];
    history.appendFrame(room, frameEvents, handle);
    const digestBefore = (() => {
      room.match.over = true;
      room.match.winner = "blue";
      room.match.winReason = { kind: "resignation", side: "red", round: 3 };
      const closed = history.closeFilm(room, [], handle);
      return closed && closed.digest;
    })();
    must(digestBefore, "(c) the film did not close with a digest");

    // The stored record is verbatim for both seats - the leak exists because the frame is ONE blob.
    const stored = history.framesOf("pb488-film", handle);
    must(stored.length >= 1, "(c) the film stored no rounds");
    eq("(c) the stored frame keeps blue's draws", stored[0].frame.events[0].roll, 12);
    eq("(c) the stored frame keeps red's draws", stored[0].frame.events[2].roll, 71);

    const asBlue = history.framesFor("ada", "pb488-film", handle);
    const asRed = history.framesFor("grace", "pb488-film", handle);
    must(asBlue && asBlue.length, "(c) the blue seat cannot read its own film");
    must(asRed && asRed.length, "(c) the red seat cannot read its own film");

    const blueFrame = (asBlue[0] && asBlue[0].frame && Array.isArray(asBlue[0].frame.events))
      ? asBlue[0].frame.events : [];
    const redFrame = (asRed[0] && asRed[0].frame && Array.isArray(asRed[0].frame.events))
      ? asRed[0].frame.events : [];
    const at = (list, index) => (Array.isArray(list) && list[index]) || {};
    eq("(c) the blue seat keeps its own launch draw", at(blueFrame, 0).roll, 12);
    eq("(c) the blue seat keeps its own hit draw", at(blueFrame, 1).roll2, 33);
    eq("(c) the blue seat does NOT see red's launch draw", at(blueFrame, 2).roll, undefined);
    eq("(c) the blue seat does NOT see red's failure draw", at(blueFrame, 3).roll, undefined);
    eq("(c) and still reads red's derived odds", [at(blueFrame, 2).localE, at(blueFrame, 2).localA], [42, 39]);
    eq("(c) the red seat keeps its own launch draw", at(redFrame, 2).roll, 71);
    eq("(c) the red seat keeps its own failure draw", at(redFrame, 3).roll, 95);
    eq("(c) the red seat does NOT see blue's launch draw", at(redFrame, 0).roll, undefined);
    eq("(c) the red seat does NOT see blue's hit draw", at(redFrame, 1).roll2, undefined);
    eq("(c) and still reads blue's derived odds", [at(redFrame, 0).localE, at(redFrame, 0).localA], [101, 10]);

    // The read did not rewrite the record: the blob is byte-identical and the digest stands.
    const storedAfter = history.framesOf("pb488-film", handle);
    eq("(c) a read does not rewrite the stored round", storedAfter[0].frame.events[2].roll, 71);
    eq("(c) the digest is the one the film closed with", Number(history.filmFor("ada", "pb488-film", handle).final_digest === digestBefore), 1);
    eq("(c) an account that did not sit in the match reads nothing", history.framesFor("mallory", "pb488-film", handle), null);
    handle.close();
  }

  // ---- (d) the redaction is field-level: the sentences survive it -----------------------------
  {
    const seenMissed = missionEventsForSeat(missed.events, "red");
    const repelled = texts(logLines(missedMatch, "red", seenMissed, 1));
    const ownFailure = texts(logLines(missedMatch, "blue", missionEventsForSeat(missed.events, "blue"), 1));
    eq("(d) the defender still reads its repelled sentence", repelled.includes("We repelled an air mission"), true);
    eq("(d) the defender does not read the attacker's sentence", repelled.includes("Our air mission failed"), false);
    eq("(d) the attacker still reads its own failure", ownFailure.includes("Our air mission failed"), true);
    const seenFlown = missionEventsForSeat(flown.events, "red");
    const redsStrike = texts(logLines(flownMatch, "red", seenFlown, 1));
    eq("(d) the defender still reads the enemy strike", redsStrike.includes("an enemy strike went in"), true);
    // Field-level, not event-level: on two fresh copies of the same match the projected list prints
    // exactly the lines the unprojected list does (logLines remembers what a seat has seen on the
    // MATCH, so the two calls must not share one).
    const clone = (value) => JSON.parse(JSON.stringify(value));
    eq("(d) the projection changes no line for the defender",
      texts(logLines(clone(missedMatch), "red", missionEventsForSeat(missed.events, "red"), 1)),
      texts(logLines(clone(missedMatch), "red", missed.events, 1)));
    eq("(d) the projection changes no line for the actor",
      texts(logLines(clone(flownMatch), "blue", missionEventsForSeat(flown.events, "blue"), 1)),
      texts(logLines(clone(flownMatch), "blue", flown.events, 1)));
  }

  if (failures.length) {
    throw new Error("pb488 redacted-draws failures:\n  - " + failures.join("\n  - "));
  }
  console.log("pb488: the actor keeps roll/roll2 on launch, strike_hit and air_mission_failed; the other "
    + "seat gets the derived odds only, on the log beat and on the film frame; the stored record and its "
    + "digest do not move.");
}
