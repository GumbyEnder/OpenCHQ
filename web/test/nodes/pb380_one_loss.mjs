// Node test: PB-380 - a destroyed piece reads exactly ONE loss line, keyed on the PIECE ID.
//
// The symptom (PM 11029 §3): "lost an infantry 5 cells north-west of Gorkiy" printed twice about
// one payday apart in an r0-r56 log, and nobody knew whether two units died or one event replayed.
// AC (a) is the measured answer; this pin is AC (b), and it is keyed on the piece id rather than on
// the sentence or the cell, because two units can die on one cell in one round (PB-216's
// overrun/destroyed pair is exactly that shape and must still read twice).
//
// Arms:
//   n1-seeded-run       a deterministic bot run (1942): every loss line names a piece, and no piece
//                       appears in two loss lines.
//   n1-overrun-kill     PM 14919 §3(a) / PB-709: a FIXTURE in which the tank's own overrun exchange is
//                       the killing blow (the 40-round soak has no such kill once PB-709's false
//                       overruns are gone - r13 is an exchange a third unit finishes). The pair is
//                       graded on its credit: the piece that died is the DEFENDER, the tank is the
//                       killer, and the loser's seat reads one line naming that piece.
//   n1-overrun-one-line the same kill with its destroyed event at the piece's own cell and the overrun
//                       at the winner's arrival cell (the r13 shape PB-708 fixes): ONE line, still.
//   n1-contact-attempt  PM 14608 (b): the soak also proves a PINNED tank ordered onto the infantry
//                       beside it still ATTEMPTS the step. The p.23 PINNED word is a status, not a
//                       walk gate (Manual p.9: "the tank keeps moving"); the meter is the budget.
//   n2-payday           the same destroyed event re-delivered one round later (a payday tick, payEvery
//                       is 1) produces no second line.
//   n3-resume           a room save/resume (rooms.packMatch/unpackMatch, JSON round-tripped) keeps the
//                       memory, so the same re-delivery after the reload is still silent.
//   n4-two-deaths       two different pieces dying on the SAME cell in one round still read as two
//                       losses - the guard may not collapse real deaths.
//   n5-fog              a kill the seat cannot see is not consumed: the piece is not marked told, so a
//                       later sighting of the same loss can still read.
//   n6-contact-win      PM 14608 (c): a scripted tank on plain beside weak infantry, ordered through,
//                       advances in the pass it meets the infantry and reads the two-event "Overrun."
//                       shape - graded on the exact Log lines: the loser reads "lost an infantry", the
//                       winner reads "an enemy infantry was overrun", nobody reads a second loss.
//   n6-contact-loss     the mirror: a tank that loses the exchange does NOT advance and reads the
//                       exe's "Overrun. The tank was lost." destroyed note, which the loser's seat
//                       reads as "lost a tank" and the other seat as "an enemy unit was destroyed";
//                       no win-shape overrun event exists for it.
//
// Seeded run only: no network, no browser, no clock. This is the same harness the AC (a) probe used
// (/mnt/nas/host-ops/openchq/pb380/probe-loss2.mjs).
//
// PB380_ARMS=soak|contact runs one half of the node; the mutant battery uses it so a product mutant
// that reds both (b) and (c) can be shown red on each arm by name. The default runs both.

import { boardPayload, CELL_W } from "../../server/board.mjs";
import { advance } from "../../server/move.mjs";
import { landPace } from "../../server/rules.mjs";
import { openMatch } from "../../server/match.mjs";
import { peaceActive, resumeWar } from "../../server/peace.mjs";
import { ordersFor } from "../../server/bot.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";

export const name = "pb380_one_loss";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const LOSS = /^lost /;
// config/game.json resources.meterCap = 80 (the exe's 0x50 fill cap, FUN_15f4_0664 4797).
const METER_CAP = 80;

const wrap = (x) => ((Number(x) % CELL_W) + CELL_W) % CELL_W;
const reach = (a, b) => {
  const raw = Math.abs(wrap(a.x) - wrap(b.x));
  return Math.max(Math.min(raw, CELL_W - raw), Math.abs(Number(a.y) - Number(b.y)));
};

// An overrun ATTEMPT is any event move.mjs emits BY the tank: the win pair (destroyed + overrun),
// the held beat (overrun_hold), the overrun shots, or its own death on the attempt ("Overrun. The
// tank was lost."). Combat's ordinary exchange never sets `overrun`.
// PB-701: the held beat names the HOLDER in `pieceId` and the ATTACKER in `by` (measured on the
// 1942 soak: {type:"overrun_hold", pieceId:"red:open:tank:0", by:"blue:open:infantry:22"}), so the
// old `pieceId === id` key credited the tank with the infantry's attempt and read a pinned tank at a
// full meter as a regression it never committed. The actor is `by`; the `overrun` event names the
// winner in `pieceId`, which is the tank's own attempt.
function attemptedOverrun(events, id) {
  return events.some((e) =>
    (e.type === "overrun" && e.pieceId === id) ||
    (e.type === "overrun_hold" && e.by === id) ||
    (e.type === "destroyed" && e.note === "Overrun." && e.by === id) ||
    (e.type === "destroyed" && e.pieceId === id && /^Overrun\./.test(String(e.note || ""))) ||
    (e.type === "shot" && e.overrun === true && e.pieceId === id));
}

function snapshot(match) {
  return (match.pieces || []).map((p) => ({
    id: p.id, side: p.side, kind: p.kind, domain: p.domain,
    pinned: p.pinned === true, meter: Number(p.meter), x: p.x, y: p.y,
    order: Array.isArray(p.path) && p.path.length
      ? { x: Number(p.path[0].x), y: Number(p.path[0].y) } : null,
  }));
}

function seededMatch(era) {
  const sites = (boardPayload() || {}).sites || [];
  const match = openMatch(era, sites, { seed: 1 });
  if (peaceActive(match)) {
    // PB-507: the window is real time, so this fixture spends it rather than reaching it by round.
    match.peace.units = 0;
    const until = Math.max(Number(match.round) || 0, 0);
    const out = resumeWar(match, "blue", until);
    if (out && out.error) throw new Error("pb380: could not leave the cold war: " + out.error);
    match.round = until;
  }
  match.clock = "running";
  return match;
}

function playOneRound(match) {
  for (const side of ["blue", "red"]) {
    try {
      ordersFor(match, side);
    } catch (err) {
      // A bot that declines to order is a quiet round, not a fixture failure; the pin grades the
      // log, and the seeded run's own loss appears with or without that side's orders.
    }
  }
  const before = snapshot(match);
  const result = tickMatch(match);
  const events = result.events || [];
  const round = Number(match.round) || 0;
  // PM 14608 (b): the soak's contact census. A tank whose next ordered step is an enemy infantry
  // one cell away is IN CONTACT; if the round carries any overrun event for it, it ATTEMPTED.
  const contactAttempts = [];
  for (const tank of before) {
    if (tank.kind !== "tank" || tank.domain !== "land" || !tank.order) continue;
    const foe = before.find((o) => o.id !== tank.id && o.side !== tank.side &&
      wrap(o.x) === wrap(tank.order.x) && Number(o.y) === Number(tank.order.y));
    if (!foe || foe.kind !== "infantry" || foe.domain !== "land") continue;
    if (reach(tank, foe) !== 1) continue;
    contactAttempts.push({
      round, tank: tank.id, pinned: tank.pinned, meter: tank.meter, foe: foe.id,
      attempted: attemptedOverrun(events, tank.id),
    });
  }
  return { round, events, before, contactAttempts, logs: { blue: logLines(match, "blue", events, round), red: logLines(match, "red", events, round) } };
}

// ---------------------------------------------------------------------------------------------
// n1-overrun-kill / n1-overrun-one-line: PB-709's fixture (PM 14919 §3(a)).
//
// The seeded 40-round soak used to be asked for the overrun kill as well, and that was a fixture
// accident: before PB-709 it found one only because a defender that had STEPPED ASIDE was still
// reported as overrun. With that false overrun gone the soak's r13 is an overrun EXCHANGE (25 -> 7.5)
// whose infantry is finished by a third unit, so no `destroyed` note "Overrun." exists to grade and
// the arm went red for the absence of a scene, not for a defect. A test may not depend on a
// trajectory it does not control: the kill is scripted here, and the arm names what it grades.
//
// The credit is the point of PB-709: the held beat / the kill are keyed on the ACTOR. A mutant that
// credits the kill to the winner's own piece (the old `pieceId`-as-holder key) must red this arm.
function flatLandPair() {
  const grid = boardPayload().cells;
  for (let y = 1; y < 199; y++) {
    for (let x = 0; x < 319; x++) {
      const here = grid[y * 320 + x];
      const next = grid[y * 320 + x + 1];
      if (here >= 3 && next >= 3 && here !== 14 && next !== 14 && landPace(here) === 1 && landPace(next) === 1) {
        return { x, y };
      }
    }
  }
  return null;
}

function overrunKillArms() {
  const flat = flatLandPair();
  must(flat, "(n1-overrun-kill) the board has no two pace-1 land cells in a row");
  const tank = {
    id: "blue:tank:900", side: "blue", kind: "tank", domain: "land",
    x: flat.x, y: flat.y, strength: 100, meter: 80,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
  };
  const foot = {
    id: "red:infantry:900", side: "red", kind: "infantry", domain: "land",
    x: flat.x + 1, y: flat.y, strength: 10, meter: 80, path: [],
  };
  const match = { era: "1942", sites: [], round: 1, clock: "running", pieces: [tank, foot] };
  const events = advance(match);

  must([tank.x, tank.y].join(",") === [flat.x + 1, flat.y].join(","),
    "(n1-overrun-kill) the tank did not take the cell its overrun exchange cleared");
  const kill = events.find((e) => e.type === "destroyed" && e.note === "Overrun.");
  must(kill, "(n1-overrun-kill) the tank's overrun exchange emitted no destroyed event with the note \"Overrun.\"");
  must(kill.side === "red" && kill.pieceId === foot.id && kill.by === tank.id,
    "(n1-overrun-kill) the kill is not credited to the defender dying to the tank: " + JSON.stringify(kill));
  const won = events.find((e) => e.type === "overrun" && e.note === "Overrun.");
  must(won, "(n1-overrun-kill) the kill emitted no overrun event");
  must(won.side === "blue" && won.pieceId === tank.id && won.target === foot.id && won.targetSide === "red",
    "(n1-overrun-kill) the overrun event credits the kill to the wrong piece: " + JSON.stringify(won));

  const redLines = logLines(match, "red", events, 1).filter((line) => LOSS.test(String(line.text || "")));
  must(redLines.length === 1,
    "(n1-overrun-kill) the loser's seat read " + redLines.length + " loss lines for one kill: " +
    JSON.stringify(redLines.map((line) => line.text)));
  must(redLines[0].piece === foot.id,
    "(n1-overrun-kill) the loser's one line names " + JSON.stringify(redLines[0].piece) + ", not " + foot.id);
  const blueLines = logLines(match, "blue", events, 1);
  must(blueLines.filter((line) => line.text === "an enemy infantry was overrun").length === 1,
    "(n1-overrun-kill) the winner does not read exactly \"an enemy infantry was overrun\": " +
    JSON.stringify(blueLines.map((line) => line.text)));
  must(blueLines.filter((line) => LOSS.test(String(line.text || ""))).length === 0,
    "(n1-overrun-kill) the winner read a loss line for the kill it made");

  // The r13 shape: the `destroyed` event carries the piece's own cell, the `overrun` carries the
  // winner's arrival cell, so the cell key cannot pair them. The loser must still read ONE line.
  const elsewhere = { ...kill, x: flat.x + 8, y: flat.y + 3 };
  const batch = events.map((event) => (event === kill ? elsewhere : event));
  const oneLine = logLines(match, "red", batch, 1).filter((line) => LOSS.test(String(line.text || "")));
  must(oneLine.length === 1,
    "(n1-overrun-one-line) the loser's seat read " + oneLine.length + " loss lines for one kill told at two cells: " +
    JSON.stringify(oneLine.map((line) => line.text)));
  must(oneLine[0].piece === foot.id,
    "(n1-overrun-one-line) the one line names " + JSON.stringify(oneLine[0].piece) + ", not " + foot.id);

  // ---- the ARRIVAL overrun: the tank was held out of the cell, the holder died before the walk,
  // and the arrival is the overrun the log reads. This is the branch the seeded soak actually took
  // at r13 (a stale hold whose defender was already gone), and its credit is the held piece.
  const heldTank = {
    id: "blue:tank:901", side: "blue", kind: "tank", domain: "land",
    x: flat.x, y: flat.y, strength: 100, meter: 80,
    overrunBy: "red:infantry:901", overrunCell: { x: flat.x + 1, y: flat.y },
    overrunKind: "infantry", overrunSide: "red",
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
  };
  const heldMatch = { era: "1942", sites: [], round: 2, clock: "running", pieces: [heldTank] };
  const heldEvents = advance(heldMatch);
  const arrived = heldEvents.find((e) => e.type === "overrun" && e.note === "Overrun.");
  must(arrived, "(n1-overrun-one-line) the held tank walked in without an overrun event");
  must(arrived.target === "red:infantry:901" && arrived.targetSide === "red" && arrived.pieceId === heldTank.id,
    "(n1-overrun-one-line) the arrival overrun credits the kill to the wrong piece: " + JSON.stringify(arrived));
  const dead = {
    type: "destroyed", side: "red", pieceId: "red:infantry:901", by: "blue:tank:902",
    kind: "infantry", x: flat.x + 8, y: flat.y + 3, strength: 0, round: 2, note: "Overrun.",
  };
  const heldBatch = [...heldEvents, dead];
  const heldLines = logLines(heldMatch, "red", heldBatch, 2).filter((line) => LOSS.test(String(line.text || "")));
  must(heldLines.length === 1,
    "(n1-overrun-one-line) the arrival overrun told the loser " + heldLines.length + " times at two cells: " +
    JSON.stringify(heldLines.map((line) => line.text)));
  must(heldLines[0].piece === "red:infantry:901",
    "(n1-overrun-one-line) the arrival overrun's one line names " + JSON.stringify(heldLines[0].piece));
  return { round: 1, events, kill, tank, foot };
}

function soakArms() {
  // ---- n1: the seeded run ----------------------------------------------------------------
  const match = seededMatch("1942");
  const lossLines = [];      // { round, side, piece, text }
  const paydays = [];
  const frames = [];
  for (let i = 0; i < 40 && !match.over; i++) {
    const frame = playOneRound(match);
    frames.push(frame);
    for (const side of ["blue", "red"]) {
      for (const line of frame.logs[side]) {
        if (LOSS.test(String(line.text || ""))) {
          lossLines.push({ round: line.round, side, piece: line.piece, x: line.x, y: line.y, text: line.text });
        }
        if (/^paid /.test(String(line.text || ""))) paydays.push({ round: line.round, side });
      }
    }
  }
  must(lossLines.length >= 5, "(n1-seeded-run) the seeded run produced only " + lossLines.length + " loss lines; the arm grades nothing");
  for (const line of lossLines) {
    must(line.piece, "(n1-seeded-run) a loss line carries no piece id (" + line.side + " r" + line.round + "): " + line.text);
    // PB-378 integration: a destroyed piece is one of the manual's crisis classes, so the same row
    // must still carry its cell after this change rewrote which function pushes it.
    must(Number.isFinite(line.x) && Number.isFinite(line.y),
      "(n1-seeded-run) a loss line lost its crisis cell (" + line.side + " r" + line.round + "): " + line.text);
  }
  const seen = new Set();
  for (const line of lossLines) {
    const key = line.side + ":" + line.piece;
    must(!seen.has(key), "(n1-seeded-run) " + key + " was told more than once (r" + line.round + "): " + line.text);
    seen.add(key);
  }

  // ---- (b) a PINNED tank in contact still tries the step -----------------------------------
  // PM 14608 (b): the regression this guards is `if (piece.pinned) continue;` - a tank ordered onto
  // the infantry beside it stood still with a full meter instead of fighting through (Manual p.9).
  // The soak must therefore contain at least one tank that carries the p.23 PINNED word while it is
  // in contact AND emits an overrun event for that tank in the round. A gate would leave the census
  // row with attempted:false, and the meter row would show it was holding a bank it never spent.
  const contact = frames.flatMap((frame) => frame.contactAttempts || []);
  const attempts = contact.filter((row) => row.attempted);
  must(attempts.length > 0,
    "(n1-contact-attempt) no tank ordered onto an enemy in contact attempted the step in " + frames.length +
    " rounds; the soak no longer exercises the overrun arm at all (" + JSON.stringify(contact) + ")");
  const pinnedAttempts = attempts.filter((row) => row.pinned);
  must(pinnedAttempts.length > 0,
    "(n1-contact-attempt) no PINNED tank attempted the step while in contact: the soak's attempts came from " +
    "unpinned tanks only, so the p.23 status word was never tested as a movement gate (" +
    JSON.stringify(contact) + ")");
  for (const row of pinnedAttempts) {
    must(row.meter < METER_CAP,
      "(n1-contact-attempt) " + row.tank + " attempted at r" + row.round + " while its meter read the full " +
      row.meter + "; a pinned tank holding a full meter is the regression, not the rule");
  }

  must(paydays.length > 0, "(n1-seeded-run) the run carried no payday line, so n2 has no payday tick to stand on");

  // ---- n2: re-emit on the next round / payday tick ----------------------------------------
  const victim = lossLines[0];
  const victimFrame = frames.find((frame) => frame.round === victim.round);
  const victimEvent = ((victimFrame && victimFrame.events) || [])
    .find((event) => event.type === "destroyed" && event.side === victim.side);
  must(victimEvent, "(n2-payday) could not find the destroyed event at r" + victim.round + " for " + victim.side);
  const replayRound = victim.round + 1;
  const replay = logLines(match, victim.side, [{ ...victimEvent, round: replayRound }], replayRound);
  must(replay.filter((line) => LOSS.test(String(line.text || ""))).length === 0,
    "(n2-payday) the same loss re-emitted one round later read again: " +
    JSON.stringify(replay.map((line) => line.text)));

  // ---- n3: across a save/resume -----------------------------------------------------------
  const packed = packMatch(match);
  const reloaded = unpackMatch(JSON.parse(JSON.stringify(packed)));
  must(reloaded, "(n3-resume) the room did not reload");
  const reloadedTold = reloaded.lossTold && reloaded.lossTold[victim.side];
  must(reloadedTold && typeof reloadedTold === "object" &&
    Object.prototype.hasOwnProperty.call(reloadedTold, victim.piece),
    "(n3-resume) the loss memory did not survive the room save");
  const afterResume = logLines(reloaded, victim.side, [{ ...victimEvent, round: replayRound + 1 }], replayRound + 1);
  must(afterResume.filter((line) => LOSS.test(String(line.text || ""))).length === 0,
    "(n3-resume) the loss read again after a save/resume: " + JSON.stringify(afterResume.map((line) => line.text)));

  // ---- n4: two real deaths on one cell stay two lines -------------------------------------
  const twoDeaths = logLines(reloaded, "red", [
    { type: "destroyed", side: "red", pieceId: "red:infantry:901", kind: "infantry", x: 4, y: 4, round: replayRound + 2 },
    { type: "destroyed", side: "red", pieceId: "red:infantry:902", kind: "infantry", x: 4, y: 4, round: replayRound + 2 },
  ], replayRound + 2).filter((line) => LOSS.test(String(line.text || "")));
  must(twoDeaths.length === 2,
    "(n4-two-deaths) two pieces lost on one cell read as " + twoDeaths.length + " loss lines: " +
    JSON.stringify(twoDeaths.map((line) => line.text)));
  must(twoDeaths[0].piece !== twoDeaths[1].piece, "(n4-two-deaths) the two lines name one piece");

  // ---- n5: a kill out of sight is not consumed --------------------------------------------
  const fogMatch = { era: "1986", sites: [], pieces: [], round: 0, lossTold: {}, sightSeen: {} };
  const hidden = { type: "destroyed", side: "red", pieceId: "red:infantry:903", kind: "infantry", x: 300, y: 10, round: 50 };
  const blind = logLines(fogMatch, "blue", [hidden], 50).filter((line) => LOSS.test(String(line.text || "")));
  must(blind.length === 0, "(n5-fog) a kill out of sight was reported: " + JSON.stringify(blind.map((line) => line.text)));
  must(!fogMatch.lossTold.blue || !Object.prototype.hasOwnProperty.call(fogMatch.lossTold.blue, "red:infantry:903"),
    "(n5-fog) a kill out of sight was marked told, so a later sighting could never read");

  // ---- n1-overrun-kill / n1-overrun-one-line: the scripted kill, LAST in this arm --------------
  // (PM 14919 §3(a).) It runs after n4/n5 on purpose: the credit arms read piece ids off the log,
  // and a mutant that rewrites the line's piece key must be shown red on the arm that owns it
  // (n4-two-deaths), not on the fixture that happens to sit earlier in the file.
  overrunKillArms();

  console.log("pb380_one_loss: " + lossLines.length + " loss lines over " + frames.length +
    " seeded rounds, one per piece id; the scripted overrun kill reads once to its loser and is credited to" +
    " the defender that died; a payday re-emit and a save/resume re-emit read nothing; two real deaths on" +
    " one cell still read twice" +
    "; " + attempts.length + " overrun attempts in contact, " + pinnedAttempts.length + " of them while PINNED" +
    " (meters " + JSON.stringify(pinnedAttempts.map((row) => row.meter)) + ")");
}

function contactArms() {
  // ---- n6: the p.9 contact rule, scripted, graded on the LOG LINES (PM 14608 (c)) ------------
  // A TANK in contact with the infantry it is ordered onto walks and overruns even while its PINNED
  // status is set: the flag is p.23's status word, not a veto (Manual p.9, "the tank keeps moving").
  // The deterministic win then reads as the engine's TWO-event pair (destroyed + overrun) and the
  // exact sentences are asserted; the MIRROR case is the same exchange with the tank too weak to
  // survive it, where the destroyed note is the exe's literal and there is no overrun event.
  const grid = boardPayload().cells;
  let flat = null;
  for (let y = 1; y < 199 && !flat; y++) {
    for (let x = 0; x < 319; x++) {
      const here = grid[y * 320 + x];
      const next = grid[y * 320 + x + 1];
      if (here >= 3 && next >= 3 && here !== 14 && next !== 14 && landPace(here) === 1 && landPace(next) === 1) {
        flat = { x, y };
        break;
      }
    }
  }
  must(flat, "(n6-contact-win) the board has no two pace-1 land cells in a row");
  const mk = (id, side, kind, x, y, extra = {}) =>
    ({ id, side, kind, domain: "land", x, y, strength: 100, meter: 80, path: [], ...extra });

  // ---- the win: a pinned tank at a full meter walks in and the pair reads ----
  const winTank = mk("blue:tank:1", "blue", "tank", flat.x, flat.y, {
    pinned: true,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
  });
  const winFoot = mk("red:infantry:1", "red", "infantry", flat.x + 1, flat.y, { strength: 10 });
  const winMatch = { era: "1942", sites: [], round: 1, clock: "running", pieces: [winTank, winFoot] };
  const winEvents = advance(winMatch);
  must([winTank.x, winTank.y].join(",") === [flat.x + 1, flat.y].join(","),
    "(n6-contact-win) a pinned tank in contact with the infantry it was ordered onto did not walk into the cell");
  must(winTank.pinned === true,
    "(n6-contact-win) the fixture lost its PINNED status word, so it cannot grade the p.23 flag as display-only");
  const winKill = winEvents.find((e) => e.type === "destroyed" && e.note === "Overrun.");
  const winOverrun = winEvents.find((e) => e.type === "overrun" && e.note === "Overrun.");
  must(winKill, "(n6-contact-win) the tank's overrun emitted no destroyed event with the note \"Overrun.\"");
  must(winKill.side === "red" && winKill.pieceId === winFoot.id && winKill.by === winTank.id,
    "(n6-contact-win) the two-event pair does not name the defender as destroyed by the tank: " + JSON.stringify(winKill));
  must(winOverrun, "(n6-contact-win) the tank's overrun emitted no overrun event - the two-event line is gone");
  must(winOverrun.side === "blue" && winOverrun.pieceId === winTank.id && winOverrun.targetSide === "red",
    "(n6-contact-win) the overrun event does not speak for the winning seat: " + JSON.stringify(winOverrun));
  const winBlue = logLines(winMatch, "blue", winEvents, 1);
  const winRed = logLines(winMatch, "red", winEvents, 1);
  const wonLine = winBlue.filter((line) => line.text === "an enemy infantry was overrun");
  must(wonLine.length === 1,
    "(n6-contact-win) the winner's Log does not read exactly \"an enemy infantry was overrun\": " +
    JSON.stringify(winBlue.map((line) => line.text)));
  must(winBlue.filter((line) => LOSS.test(String(line.text || ""))).length === 0,
    "(n6-contact-win) the winner read a loss line for the kill it made: " +
    JSON.stringify(winBlue.filter((line) => LOSS.test(String(line.text || ""))).map((line) => line.text)));
  const lostLine = winRed.filter((line) => line.text === "lost an infantry");
  must(lostLine.length === 1,
    "(n6-contact-win) the loser's Log does not read exactly \"lost an infantry\" once: " +
    JSON.stringify(winRed.map((line) => line.text)));
  must(lostLine[0].piece === winFoot.id,
    "(n6-contact-win) the loser's one-line reads for " + JSON.stringify(lostLine[0].piece) + ", not the overrun piece " + winFoot.id);

  // ---- the mirror: the tank loses the exchange and reads the exe's losing shape ----
  const deadTank = mk("blue:tank:2", "blue", "tank", flat.x, flat.y, {
    strength: 1, meter: 80,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
  });
  const strongFoot = mk("red:infantry:2", "red", "infantry", flat.x + 1, flat.y, { strength: 100 });
  const loseMatch = { era: "1942", sites: [], round: 1, clock: "running", pieces: [deadTank, strongFoot] };
  const loseEvents = advance(loseMatch);
  must([deadTank.x, deadTank.y].join(",") === [flat.x, flat.y].join(","),
    "(n6-contact-loss) the tank that lost the exchange still advanced into the infantry's cell");
  const tankLoss = loseEvents.find((e) => e.type === "destroyed" && e.pieceId === deadTank.id);
  must(tankLoss, "(n6-contact-loss) the losing tank emitted no destroyed event");
  must(tankLoss.note === "Overrun. The tank was lost.",
    "(n6-contact-loss) the losing tank's note is not the exe's literal: " + JSON.stringify(tankLoss.note));
  must(tankLoss.side === "blue" && tankLoss.by === strongFoot.id,
    "(n6-contact-loss) the losing event does not name the infantry as the killer: " + JSON.stringify(tankLoss));
  must(!loseEvents.some((e) => e.type === "overrun"),
    "(n6-contact-loss) a losing overrun still emitted the winner's overrun event: " +
    JSON.stringify(loseEvents.filter((e) => e.type === "overrun")));
  const loseBlue = logLines(loseMatch, "blue", loseEvents, 1);
  const loseRed = logLines(loseMatch, "red", loseEvents, 1);
  const ownLoss = loseBlue.filter((line) => line.text === "lost a tank");
  must(ownLoss.length === 1,
    "(n6-contact-loss) the tank's own seat does not read exactly \"lost a tank\" once: " +
    JSON.stringify(loseBlue.map((line) => line.text)));
  must(ownLoss[0].piece === deadTank.id,
    "(n6-contact-loss) the tank's one-line reads for " + JSON.stringify(ownLoss[0].piece) + ", not " + deadTank.id);
  const sawLoss = loseRed.filter((line) => line.text === "an enemy unit was destroyed");
  must(sawLoss.length === 1,
    "(n6-contact-loss) the infantry's seat does not read exactly \"an enemy unit was destroyed\" once: " +
    JSON.stringify(loseRed.map((line) => line.text)));

  console.log("pb380_one_loss contact: a PINNED tank at " + JSON.stringify(flat) + " walked through, overran, and the " +
    "pair read as \"an enemy infantry was overrun\" + \"lost an infantry\"; the mirror lost the tank on the same " +
    "step and read \"Overrun. The tank was lost.\" as \"lost a tank\" + \"an enemy unit was destroyed\"");
}

export async function run() {
  const only = String(process.env.PB380_ARMS || "").toLowerCase();
  if (only !== "contact") soakArms();
  if (only !== "soak") contactArms();
}
