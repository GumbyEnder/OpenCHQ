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
//                       appears in two loss lines. The run's overrun kill is ONE line even though the
//                       engine emits two events for it (destroyed + overrun).
//   n1-contact-attempt  PM 14608 (b): a PINNED tank ordered onto the infantry beside it still
//                       ATTEMPTS the step. The p.23 PINNED word is a status, not a walk gate
//                       (Manual p.9: "the tank keeps moving"); the meter is the budget. Staged on a
//                       pace-1 land pair since PB-807 (the soak's own census no longer walks a tank
//                       into contact now that a calm pass does not buy - room 16539).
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

// PB-711 (a): the census used to call the HELD beat an attempt, so a pinned tank that was held out
// of the cell on a round it never fired - its meter still full because nothing was spent - read as
// the p.9 regression. Split the two: an EXCHANGE is the beat's own shot pair (or the win/death of
// the attempt, which is the same beat resolved); a HOLD is the held beat with no shot for the pair
// that round. Only exchanges grade the meter bar; holds are counted beside them in the census line.
//
// Which side the held beat names (move.mjs, the hold push at both the beaten and the not-yet-due
// branch): `{type:"overrun_hold", pieceId: piece.id, by: occupant.id}` - `piece` is the young WALKER
// that could not get in, `occupant` is the holder standing on the cell. PB-701's comment said the
// reverse and keyed on `by`, so a tank's own hold never matched anything; the census was carried by
// the shot events alone. Keyed on `pieceId` here, which is what the emitter writes.
function overrunBeat(events, id) {
  const shots = events.filter((e) => e.type === "shot" && e.overrun === true && e.pieceId === id);
  const won = events.some((e) => e.type === "overrun" && e.pieceId === id);
  const died = events.some((e) =>
    (e.type === "destroyed" && e.note === "Overrun." && e.by === id) ||
    (e.type === "destroyed" && e.pieceId === id && /^Overrun\./.test(String(e.note || ""))));
  const held = events.some((e) => e.type === "overrun_hold" && e.pieceId === id);
  return { exchanged: shots.length > 0 || won || died, held: held && shots.length === 0, shots: shots.length };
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
  // PB-710: the soak plays the 84-row asset list, not the year's board, and its bars (the pinned
  // tank's meter, the one line per piece) were derived on THAT board. openMatch now takes the era's
  // opening for a type-less roster, so the fixture states the board it was written on rather than
  // inheriting a line-up its trajectory was never gated on.
  const match = openMatch(era, sites, { seed: 1, eraOpening: false });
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
    const beat = overrunBeat(events, tank.id);
    // PB-725 telemetry: the bill is taken at the BOTTOM of the pass and the additive fill (+ the
    // kind's allowance, capped at 80) lands in a later step of the same round, so a tank that fights
    // every other round reads a saturated 80 at the START of each of them. `meterAfter` and
    // `debtAfter` are recorded so a reader can see the pass did bill (debt 13 on an exchange round,
    // 0 on a held one) without turning the fill into a failure.
    const live = (match.pieces || []).find((p) => p.id === tank.id);
    contactAttempts.push({
      round, tank: tank.id, pinned: tank.pinned, meter: tank.meter, foe: foe.id,
      attempted: beat.exchanged, held: beat.held,
      meterAfter: live ? Number(live.meter) : null,
      debtAfter: live ? Number(live.moveDebt || 0) : null,
    });
  }
  return { round, events, before, contactAttempts, logs: { blue: logLines(match, "blue", events, round), red: logLines(match, "red", events, round) } };
}

// PB-701: one real overrun KILL, staged on the live board and ticked through advance(), in the shape
// playOneRound hands the soak: events plus both seats' lines for one round. A tank at a full meter is
// ordered onto an adjacent infantry at strength 10 on two pace-1 land cells, so the engine's own
// exchange decides the kill - nothing here fabricates an event.
function stagedOverrunFrame(seededRounds) {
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
  must(flat, "(n1-seeded-run) the board has no two pace-1 land cells to stage the overrun pair on");
  const tank = { id: "blue:staged:tank:1", side: "blue", domain: "land", kind: "tank",
    x: flat.x, y: flat.y, strength: 100, meter: METER_CAP, pace: 1,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }] };
  const foot = { id: "red:staged:infantry:1", side: "red", domain: "land", kind: "infantry",
    x: flat.x + 1, y: flat.y, strength: 10, meter: METER_CAP, pace: 1, path: [] };
  const staged = { era: "1942", sites: [], round: seededRounds + 1, clock: "running", pieces: [tank, foot] };
  const events = advance(staged);
  const round = Number(staged.round) || seededRounds + 1;
  return {
    round, events, before: snapshot(staged), contactAttempts: [],
    staged: { tank: tank.id, foot: foot.id },
    logs: { blue: logLines(staged, "blue", events, round), red: logLines(staged, "red", events, round) },
  };
}

// PB-711 (b): one PURE HOLD, staged on the same kind of pair the kill frame uses. A caught pair
// exchanges on one beat and is then held out of the cell on the next: the beat is not due
// (shotEveryRounds = 2), so move.mjs emits overrun_hold and NO shot at all. The arm grades what
// being held costs - nothing, on either side. Measured on the 1942 board at 168,5 (the first
// pace-1 land pair): the exchange round reads 100/100 -> 83/74, the hold round 83/74 -> 83/74.
function stagedHoldFrame(seededRounds) {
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
  must(flat, "(n1-hold-cost) the board has no two pace-1 land cells to stage the hold pair on");
  const tank = { id: "blue:held:tank:1", side: "blue", domain: "land", kind: "tank",
    x: flat.x, y: flat.y, strength: 100, meter: METER_CAP, pace: 1,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }] };
  const foot = { id: "red:held:infantry:1", side: "red", domain: "land", kind: "infantry",
    x: flat.x + 1, y: flat.y, strength: 100, meter: METER_CAP, pace: 1, path: [] };
  const staged = { era: "1942", sites: [], round: seededRounds + 1, clock: "running", pieces: [tank, foot] };
  const beatEvents = advance(staged);
  must(beatEvents.some((e) => e.type === "shot" && e.overrun === true),
    "(n1-hold-cost) the staging round did not exchange, so the next round's hold proves nothing: " +
    JSON.stringify(beatEvents.map((e) => e.type)));
  staged.round = seededRounds + 2;
  const before = { tank: Number(tank.strength), foot: Number(foot.strength) };
  const events = advance(staged);
  const holdRound = Number(staged.round) || seededRounds + 2;
  const after = { tank: Number(tank.strength), foot: Number(foot.strength) };
  // PB-807 re-baseline: the next DUE beat after a hold. shotEveryRounds = 2, so the round after the
  // held one exchanges again; the soak's own "held, then fought" rows went with the census the buy's
  // move invalidated, and this is the same claim on a fixture that can promise the cadence.
  staged.round = holdRound + 1;
  const nextEvents = advance(staged);
  const nextBeat = overrunBeat(nextEvents, tank.id);
  return {
    round: holdRound, events, before, after,
    tank: tank.id, foot: foot.id,
    next: { round: Number(staged.round), events: nextEvents, exchanged: nextBeat.exchanged === true, held: nextBeat.held === true },
  };
}

// PB-807 re-baseline (room 16539): the PINNED contact attempt, STAGED on the same pace-1 land pair
// the kill and hold frames use. One tank carrying p.23's PINNED status word, a full meter, and one
// order onto the infantry standing beside it: Manual p.9 ("the tank keeps moving") makes the status a
// display word, and the step is paid from the meter, so the pair exchanges. A
// `if (piece.pinned === true) continue;` in the step loop leaves the tank standing on a full meter
// with no event at all, which is mutant M-7 in web/test/mutants/pb380_one_loss_mutants.py.
//
// Why this is staged and no longer read off the soak: PB-807 moved the buy onto 1185's arm (inside
// 0bd6's site loop, gated on a negative stored site score, leaving the loop at 1183 when no own site
// is threatened), so a calm pass buys nothing and the soak's action/repeat economy moved with it. The
// 40-round census now holds ONE contact row in 41 rounds - a tank that cannot pay the step - so the
// soak no longer exercises this arm (measured before and after: 10 rows with pinned attempts and
// held-then-fought beats at 9401314, 1 row here). The kill and hold frames below were staged for the
// same reason when PB-701 removed the false overruns.
function stagedPinnedContactFrame(seededRounds) {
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
  must(flat, "(n1-contact-attempt) the board has no two pace-1 land cells to stage the contact pair on");
  const tank = { id: "blue:pinned:tank:1", side: "blue", domain: "land", kind: "tank",
    x: flat.x, y: flat.y, strength: 100, meter: METER_CAP, pace: 1, pinned: true,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }] };
  const foot = { id: "red:pinned:infantry:1", side: "red", domain: "land", kind: "infantry",
    x: flat.x + 1, y: flat.y, strength: 100, meter: METER_CAP, pace: 1, path: [] };
  const staged = { era: "1942", sites: [], round: seededRounds + 1, clock: "running", pieces: [tank, foot] };
  const events = advance(staged);
  return {
    round: Number(staged.round) || seededRounds + 1, events,
    tank: tank.id, foot: foot.id, pinned: tank.pinned === true,
    cells: { tank: [tank.x, tank.y], foot: [foot.x, foot.y] },
  };
}

function soakArms() {
  // ---- n1: the seeded run ----------------------------------------------------------------
  const match = seededMatch("1942");
  const lossLines = [];      // { round, side, piece, text }
  const paydays = [];
  const frames = [];
  // One frame's lines into the two censuses. Split out because the staged overrun frame below is
  // graded by the same counters, and a second copy of this loop is how the two drift apart.
  const collect = (frame) => {
    for (const side of ["blue", "red"]) {
      for (const line of frame.logs[side]) {
        if (LOSS.test(String(line.text || ""))) {
          lossLines.push({ round: line.round, side, piece: line.piece, x: line.x, y: line.y, text: line.text });
        }
        if (/^paid /.test(String(line.text || ""))) paydays.push({ round: line.round, side });
      }
    }
  };
  for (let i = 0; i < 40 && !match.over; i++) {
    const frame = playOneRound(match);
    frames.push(frame);
    collect(frame);
  }
  const seededRounds = frames.length;
  // PB-701: the soak's overrun kill is STAGED, not hoped for. Removing the false overruns (a
  // defender that merely stepped aside, and the loser's overrun line written at the winner's cell)
  // took the seed-1 1942 run's only Overrun. kill with it: measured at 4fb8368, 40 and 80 rounds
  // carry seven overrun holds and one "Overrun. The tank was lost." but no kill, and r13's exchange
  // is finished as an ordinary kill after the infantry walks off the cell. The pair's own line is
  // still AC (b) and may not go ungraded, so stage one real exchange on a real board cell and tick
  // it through advance(): the engine emits the two events, and the line is read by the same
  // logLines the forty seeded rounds above used.
  const staged = stagedOverrunFrame(seededRounds);
  frames.push(staged);
  collect(staged);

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
  // PB-807 re-baseline: staged (see stagedPinnedContactFrame) because the soak's own census no longer
  // reaches the arm after the buy moved onto 1185's beat. It runs FIRST so a reinstate of the gate
  // reports this arm's name, not a frame the staging needs.
  const pinnedFrame = stagedPinnedContactFrame(seededRounds);
  const pinnedBeat = overrunBeat(pinnedFrame.events, pinnedFrame.tank);
  must(pinnedFrame.pinned === true,
    "(n1-contact-attempt) the fixture lost its PINNED status word, so it cannot grade p.23's rule that"
      + " the word is a status and not a walk gate");
  must(pinnedBeat.exchanged === true,
    "(n1-contact-attempt) a PINNED tank ordered onto the infantry beside it did not attempt the step:"
      + " the round carried no shot pair and no win or death for it (" +
      JSON.stringify(pinnedFrame.events.map((e) => e.type + ":" + (e.pieceId || ""))) +
      "), and a gate would leave it standing on a full meter");
  must(pinnedBeat.held === false,
    "(n1-contact-attempt) the pinned tank's beat read as a HOLD while it exchanged: " + JSON.stringify(pinnedBeat));

  // ---- PB-711 (b): being held costs nothing on either side ---------------------------------
  const holdFrame = stagedHoldFrame(seededRounds);
  must(holdFrame.events.some((e) => e.type === "overrun_hold" && e.pieceId === holdFrame.tank),
    "(n1-hold-cost) the staged pair emitted no held beat: " +
    JSON.stringify(holdFrame.events.map((e) => e.type + ":" + (e.pieceId || "") + "->" + (e.by || e.target || ""))));
  must(!holdFrame.events.some((e) => e.type === "shot"),
    "(n1-hold-cost) the held round exchanged: " + JSON.stringify(holdFrame.events.map((e) => e.type)));
  must(holdFrame.after.tank === holdFrame.before.tank && holdFrame.after.foot === holdFrame.before.foot,
    "(n1-hold-cost) a hold moved strength: tank " + holdFrame.before.tank + "->" + holdFrame.after.tank +
    ", infantry " + holdFrame.before.foot + "->" + holdFrame.after.foot);
  const holdBeat = overrunBeat(holdFrame.events, holdFrame.tank);
  must(holdBeat.held === true && holdBeat.exchanged === false,
    "(n1-hold-split) a held beat was classified as an exchange: " + JSON.stringify(holdBeat));
  // PB-807 re-baseline: the soak's own "a pinned tank that was held came back and fought" bar went
  // with the census it read. Its subject - a quiet beat does not end the fight - is graded on the
  // staged pair's NEXT due beat instead, which the fixture can promise and a trajectory cannot.
  must(holdFrame.next && holdFrame.next.exchanged === true,
    "(n1-hold-split) the round after a held beat carried no exchange: the pair's every-other-round"
      + " cadence stopped after a hold (" + JSON.stringify((holdFrame.next && holdFrame.next.events || []).map((e) => e.type)) + ")");

  // ---- PB-711 (a): a HELD beat is not an attempt -------------------------------------------
  // The classification is graded on the staged frames: the kill frame is an exchange, the hold frame
  // is a hold and NOT an exchange. Re-folding the held beat into an attempt reds here (mutant M-2).
  const killBeat = overrunBeat(staged.events, staged.staged.tank);
  must(killBeat.exchanged === true && killBeat.held === false,
    "(n1-hold-split) the staged overrun kill did not read as an exchange: " + JSON.stringify(killBeat));

  // The run's overrun kill is the engine's own two-event shape: destroyed (note "Overrun.") and
  // overrun, for one piece. It must still read as ONE line to the seat that lost it. The loser is
  // read from the event (PB-645 moved the AI's defence, so the seeded run's victim is whichever
  // seat the bots actually left on that cell; the arm grades the LINE, not which seat lost).
  const overrun = frames
    .map((frame) => ({ frame, event: frame.events.find((e) => e.type === "destroyed" && e.note === "Overrun.") }))
    .find((row) => row.event);
  must(overrun, "(n1-seeded-run) the seeded run produced no overrun kill to grade");
  // PB-709: the pair must be credited to the PIECES that fought it - the tank as the killer, the
  // infantry as the killed. Removing the false overruns is exactly the kind of change that re-keys a
  // line onto the holder instead of the actor (the overrun_hold defect one layer down), so the staged
  // exchange is graded on its credits and not only on its line count.
  if (overrun.frame.staged) {
    must(overrun.event.by === overrun.frame.staged.tank && overrun.event.pieceId === overrun.frame.staged.foot,
      "(n1-seeded-run) the overrun kill credited the wrong piece: " + JSON.stringify(overrun.event) +
      " (expected by=" + overrun.frame.staged.tank + " pieceId=" + overrun.frame.staged.foot + ")");
  }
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

  console.log("pb380_one_loss: " + lossLines.length + " loss lines over " + seededRounds +
    " seeded rounds, one per piece id; the overrun pair at r" + overrun.frame.round +
    " reads once; a payday re-emit and a save/resume re-emit read nothing; two real deaths on one cell still read twice" +
    "; a staged PINNED tank at " + JSON.stringify(pinnedFrame.cells) + " attempted its step (" +
      JSON.stringify(pinnedBeat) + ")" +
    "; the soak's own contact census holds " + frames.flatMap((frame) => frame.contactAttempts || []).length +
      " row(s) over " + seededRounds + " rounds - reported, not graded, since PB-807 moved the buy onto" +
      " 1185 and a calm pass no longer buys" +
    "; a staged hold at r" + holdFrame.round + " moved no strength (" +
      holdFrame.before.tank + "/" + holdFrame.before.foot + " -> " + holdFrame.after.tank + "/" +
      holdFrame.after.foot + ") and the next due beat at r" + holdFrame.next.round +
      " exchanged again (exchanged=" + holdFrame.next.exchanged + ")");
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
