// Node test: PB-380 - a destroyed piece reads exactly ONE loss line, keyed on the PIECE ID.
//
// The symptom (PM 11029 §3): "lost an infantry 5 cells north-west of Gorkiy" printed twice about
// one payday apart in an r0-r56 log, and nobody knew whether two units died or one event replayed.
// AC (a) is the measured answer; this pin is AC (b), and it is keyed on the piece id rather than on
// the sentence or the cell, because two units can die on one cell in one round (PB-216's
// overrun/destroyed pair is exactly that shape and must still read twice).
//
// Arms:
//   n1-seeded-run   a deterministic bot run (1942): every loss line names a piece, and no piece
//                   appears in two loss lines. The run's overrun kill is ONE line even though the
//                   engine emits two events for it (destroyed + overrun).
//   n2-payday       the same destroyed event re-delivered one round later (a payday tick, payEvery
//                   is 1) produces no second line.
//   n3-resume       a room save/resume (rooms.packMatch/unpackMatch, JSON round-tripped) keeps the
//                   memory, so the same re-delivery after the reload is still silent.
//   n4-two-deaths   two different pieces dying on the SAME cell in one round still read as two
//                   losses - the guard may not collapse real deaths.
//   n5-fog          a kill the seat cannot see is not consumed: the piece is not marked told, so a
//                   later sighting of the same loss can still read.
//
// Seeded run only: no network, no browser, no clock. This is the same harness the AC (a) probe used
// (/mnt/nas/host-ops/openchq/pb380/probe-loss2.mjs).

import { boardPayload } from "../../server/board.mjs";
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
  const result = tickMatch(match);
  const events = result.events || [];
  const round = Number(match.round) || 0;
  return { round, events, logs: { blue: logLines(match, "blue", events, round), red: logLines(match, "red", events, round) } };
}

export async function run() {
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
  // The run's overrun kill is the engine's own two-event shape: destroyed (note "Overrun.") and
  // overrun, for one piece. It must still read as ONE line to the seat that lost it. The loser is
  // read from the event (PB-645 moved the AI's defence, so the seeded run's victim is whichever
  // seat the bots actually left on that cell; the arm grades the LINE, not which seat lost).
  const overrun = frames
    .map((frame) => ({ frame, event: frame.events.find((e) => e.type === "destroyed" && e.note === "Overrun.") }))
    .find((row) => row.event);
  must(overrun, "(n1-seeded-run) the seeded run produced no overrun kill to grade");
  const overrunLoss = lossLines.filter((line) => line.side === overrun.event.side && line.round === overrun.frame.round);
  must(overrunLoss.length === 1,
    "(n1-seeded-run) the overrun kill at r" + overrun.frame.round + " read as " + overrunLoss.length +
    " loss lines for " + overrun.event.side + ": " + JSON.stringify(overrunLoss.map((line) => line.text)));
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

  // ---- n6: the p.9 contact rule, scripted (PM 14603 (3) allows this as an EXTRA row) ----------
  // The soak arm above is the regression; this row pins the rule itself, seed-free. A TANK in
  // contact with the infantry it is ordered onto walks and overruns even while its PINNED status is
  // set (the flag is p.23's status word, not a veto), and an INFANTRY in the same shape with a
  // drained meter (-10, the militia's 9063 store) stands where it is.
  {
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
    must(flat, "(n6-contact) the board has no two pace-1 land cells in a row");
    const mk = (id, side, kind, x, y, extra = {}) =>
      ({ id, side, kind, domain: "land", x, y, strength: 100, meter: 80, path: [], ...extra });

    const tank = mk("blue:tank:1", "blue", "tank", flat.x, flat.y, {
      pinned: true,
      path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
    });
    const foot = mk("red:infantry:1", "red", "infantry", flat.x + 1, flat.y, { strength: 10 });
    const atkTank = { era: "1942", sites: [], round: 1, clock: "running", pieces: [tank, foot] };
    const evTank = advance(atkTank);
    must([tank.x, tank.y].join(",") === [flat.x + 1, flat.y].join(","),
      "(n6-contact) a pinned tank in contact with the infantry it was ordered onto did not walk into the cell");
    const tankKill = evTank.find((e) => e.type === "destroyed" && e.note === "Overrun.");
    const tankOvr = evTank.find((e) => e.type === "overrun" && e.note === "Overrun.");
    must(tankKill, "(n6-contact) the tank's overrun emitted no destroyed event with the note \"Overrun.\"");
    must(tankOvr, "(n6-contact) the tank's overrun emitted no overrun event - the two-event line is gone");

    const walker = mk("red:infantry:2", "red", "infantry", flat.x, flat.y, {
      meter: -10,   // the militia's 0xfff6 store (decompiled.c 9063)
      path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
    });
    const wall = mk("blue:tank:2", "blue", "tank", flat.x + 1, flat.y);
    const defFoot = { era: "1942", sites: [], round: 1, clock: "running", pieces: [walker, wall] };
    const evFoot = advance(defFoot);
    must([walker.x, walker.y].join(",") === [flat.x, flat.y].join(","),
      "(n6-contact) an infantry at -10 meter stepped: the pin is no longer the meter's");
    must(!evFoot.some((e) => e.type === "overrun" || e.type === "overrun_hold"),
      "(n6-contact) a starved infantry still attempted an overrun");
  }

  console.log("pb380_one_loss: " + lossLines.length + " loss lines over " + frames.length +
    " seeded rounds, one per piece id; the overrun pair at r" + overrun.frame.round +
    " reads once; a payday re-emit and a save/resume re-emit read nothing; two real deaths on one cell still read twice");
}
