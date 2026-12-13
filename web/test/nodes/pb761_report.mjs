// PB-761 node leg: the engagement reports follow the original's trigger, and the original's
// settle counter is what keeps a piece quiet afterwards.
//
// The exe has ONE report emitter, FUN_194c_02e6 (`194c:02e6`, decompiled.c 7137-7171): it prints
// the piece's own class line and stamps `0xd16 = 10` (:7169). What differs per class is the GATE:
//   carrier, as attacker   7123  `uVar5 == 9 && d16 == 0`
//   carrier, as target     7126  `uVar6 == 9 && d16 == 0`
//   submarine, as attacker 7116  `uVar5 == 7 && (bVar2 & 7) == 0 && d16 == 0`   (a MOVING boat is silent)
//   acquisition            7525  a stationary piece acquires an enemy kind 7 or kind 9 target that
//                                is still (`0xc46 & 7 == 0`) and quiet (`d16 == 0`) - carried once
//                                for both kinds, and printed with the emitter's enemy-side words,
//                                which are the two SPOTTED strings (0xc6 / 0xff).
// The port reads the pass's own `shot` events for the exchange (attacker `pieceId`, `target`), so
// "in range" alone is silent now - that proximity reading was the stand-in trigger PB-452a shipped,
// and docs/re/COMBAT.md's carrier-engaged row recorded it as stale against these call sites.
//
// Arms:
//   A  carrier as ATTACKER: it fires, nothing fires at it -> one "Our carrier engaged" on its cell
//   B  carrier as TARGET: the shot event resolve() emits names the carrier as `target` -> one line
//   C  in range, NO exchange -> silent (the case the old proximity trigger got wrong)
//   D  stationary submarine fires -> "Our sub engaged", once, on the sub's cell
//   E  a submarine that MOVED this pass and fires -> silent (7116's `bVar2 & 7` gate)
//   F  acquisition, kind 7: a still enemy submarine held by a still piece re-announces on the
//      tenth visit and not before
//   G  acquisition, kind 9: the same for a carrier, and the wording is the spotted string
//   H  acquisition with a MOVING VIEWER: the still, quiet-expired target IS re-announced once per
//      quiet window - 7525 tests the ACQUIRED piece's state, not the acquirer's (PB-770)
//   I  the counter itself: an exchange every other round reports once per ten visits, not once per
//      exchange
//   J  save/reload: the remaining quiet visits survive a JSON round-trip of the match
//   K  no damage or cadence delta: the exchange still lands its damage, and `shotEveryRounds` is
//      still the owner-kept D-017 value
//   L  acquisition with a MOVING ACQUIRED piece: silent while the boat is under way, and the same
//      boat speaks the round it stops - the control that keeps (l)'s silence from being a dead
//      fixture (7525's `(local_8 & 7) == 0` is the target's own move state)
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { combatRules } from "../../server/rules.mjs";
// PB-777 re-cut: arms (e) and (l) grade the activity counter instead of the retired move state.
import { stampActivity } from "../../server/activity.mjs";

export const name = "pb761_report";

function seaPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 9999, maxStrength: 9999, credit: 0, transport: false, ...extra,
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

const engaged = (lines) => lines.filter((line) => String((line && line.text) || "") === "Our carrier engaged" ||
  String((line && line.text) || "") === "Our carriers engaged");
const subEngaged = (lines) => lines.filter((line) => /^Our subs? engaged$/.test(String((line && line.text) || "")));
const subSpotted = (lines) => lines.filter((line) => String((line && line.text) || "") === "Enemy sub spotted");
const carrierSpotted = (lines) => lines.filter((line) => String((line && line.text) || "") === "Enemy carrier spotted");
const shots = (events) => (events || []).filter((event) => event && event.type === "shot");
// The view wraps x; a contact's line carries the wrapped cell, so the arm compares like with like.
const wrapXOf = (piece) => (Number(piece.x) + CELL_W) % CELL_W;

export async function run(ctx) {
  const { fail, config } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb761: " + message);
  };

  const boardAt = () => {
    const board = warMatch("1942", matchSites("1942"));
    seedOwners(board);
    board.clock = "running";
    return board;
  };
  const at = openRun(warMatch("1942", matchSites("1942")), 24);
  expect(Boolean(at), "the 1942 board carries no open run of 24 site-free cells");

  // ---- A. carrier as ATTACKER ----------------------------------------------------------------
  // A carrier reaches four cells; a cruiser reaches three. At four cells only the carrier fires,
  // so the report can only have come from 7123 (attacker), never from being hit.
  {
    const board = boardAt();
    const carrier = seaPiece("blue:carrier:761a", "blue", "carrier", at.x, at.y);
    const cruiser = seaPiece("red:cruiser:761a", "red", "cruiser", at.x + 4, at.y);
    board.pieces = [carrier, cruiser];
    const tick = tickMatch(board);
    const shotEvents = shots(tick.events);
    expect(shotEvents.length === 1, "(a) the four-cell carrier/cruiser pass produced " + shotEvents.length +
      " shot events, not one: " + JSON.stringify(shotEvents));
    expect(String(shotEvents[0].pieceId) === carrier.id,
      "(a) the carrier is not the attacker: " + JSON.stringify(shotEvents[0]));
    expect(String(shotEvents[0].target) !== carrier.id, "(a) the fixture fired at the carrier after all");
    const lines = logLines(board, "blue", tick.events, board.round);
    const found = engaged(lines);
    expect(found.length === 1, "(a) a firing carrier produced " + found.length + " engagement lines: " +
      JSON.stringify(lines));
    expect(Number(found[0].x) === at.x && Number(found[0].y) === at.y,
      "(a) the line's cell is " + found[0].x + "," + found[0].y + " instead of the carrier's " + at.x + "," + at.y);
    expect(Number(carrier.reportQuiet) === 10, "(a) the carrier's settle counter is " + carrier.reportQuiet +
      " after reporting, not 10");
  }

  // ---- B. carrier as TARGET (7126) ------------------------------------------------------------
  // The shot event below is the shape resolve() emits (asserted in (a)); logLines is the unit under
  // test, so the target arm drives its argument directly instead of hunting for a hull that
  // out-ranges a carrier.
  {
    const board = boardAt();
    const carrier = seaPiece("blue:carrier:761b", "blue", "carrier", at.x, at.y);
    board.pieces = [carrier];
    board.round = 2;
    const event = {
      type: "shot", side: "red", pieceId: "red:cruiser:761b", target: carrier.id, targetSide: "blue",
      attackerKind: "cruiser", targetKind: "carrier", amount: 5, round: 2,
    };
    const lines = logLines(board, "blue", [event], 2);
    const found = engaged(lines);
    expect(found.length === 1, "(b) a carrier that was only the TARGET produced " + found.length +
      " engagement lines: " + JSON.stringify(lines));
    expect(Number(found[0].x) === at.x && Number(found[0].y) === at.y,
      "(b) the target arm's cell is not the carrier's own");
  }

  // ---- C. in range, no exchange -> silent -----------------------------------------------------
  {
    const board = boardAt();
    board.round = 2;
    const carrier = seaPiece("blue:carrier:761c", "blue", "carrier", at.x, at.y, { lastShotRound: 2 });
    const sub = seaPiece("red:sub:761c", "red", "submarine", at.x + 2, at.y, { lastShotRound: 2, movedRound: 1 });
    board.pieces = [carrier, sub];
    const tick = tickMatch(board);
    expect(shots(tick.events).length === 0, "(c) the no-exchange fixture fired: " + JSON.stringify(tick.events));
    const lines = logLines(board, "blue", tick.events, board.round);
    expect(engaged(lines).length === 0, "(c) a submarine merely inside the carrier's range raised the " +
      "carrier warning - proximity is not the original's trigger: " + JSON.stringify(lines));
    expect(Number(carrier.reportQuiet || 0) === 0, "(c) the silent round stamped the counter");
  }

  // ---- D. stationary submarine fires -> "Our sub engaged" -------------------------------------
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:761d", "blue", "submarine", at.x, at.y);
    const cruiser = seaPiece("red:cruiser:761d", "red", "cruiser", at.x + 2, at.y);
    board.pieces = [sub, cruiser];
    const tick = tickMatch(board);
    expect(shots(tick.events).some((event) => String(event.pieceId) === sub.id),
      "(d) the fixture's submarine did not fire: " + JSON.stringify(tick.events));
    const lines = logLines(board, "blue", tick.events, board.round);
    const found = subEngaged(lines);
    expect(found.length === 1, "(d) a firing, still submarine produced " + found.length + " sub lines: " +
      JSON.stringify(lines));
    expect(Number(found[0].x) === at.x && Number(found[0].y) === at.y,
      "(d) the sub line's cell is not the submarine's own");
    expect(Number(sub.reportQuiet) === 10, "(d) the sub's settle counter is " + sub.reportQuiet + ", not 10");
  }

  // ---- E. a submarine that STEPPED this pass announces itself (PB-777 re-cut) -------------------
  // PB-761 graded the opposite here ("a boat that moved does not announce itself"), reading the
  // port's `movedRound`. The byte at `194c:0284` is the ACTIVITY counter and the mover
  // (`FUN_16ee_0008`) never writes it (frodo 15770), so a boat that stepped AND fired speaks; what
  // silences it is a counter planted by an event, which the second half of the arm drives.
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:761e", "blue", "submarine", at.x, at.y);
    const cruiser = seaPiece("red:cruiser:761e", "red", "cruiser", at.x + 2, at.y);
    board.pieces = [sub, cruiser];
    // The pass it fires in is the pass it moved in: move.mjs writes `movedRound` for exactly that.
    sub.movedRound = 1;
    const tick = tickMatch(board);
    expect(Number(board.round) === 1, "(e) the fixture did not land on round 1");
    expect(shots(tick.events).some((event) => String(event.pieceId) === sub.id),
      "(e) the moving submarine did not fire, so the arm measured nothing");
    const lines = logLines(board, "blue", tick.events, board.round);
    expect(subEngaged(lines).length === 1, "(e) a submarine that stepped and fired produced " +
      subEngaged(lines).length + " sub lines, not one: " + JSON.stringify(lines));
    // The other half: the same boat with a counter planted by an event is silent.
    const board2 = boardAt();
    const boat = seaPiece("blue:sub:761e2", "blue", "submarine", at.x, at.y);
    const foe = seaPiece("red:cruiser:761e2", "red", "cruiser", at.x + 2, at.y);
    board2.pieces = [boat, foe];
    stampActivity(boat, 0, 1);
    const tick2 = tickMatch(board2);
    const lines2 = logLines(board2, "blue", tick2.events, board2.round);
    expect(subEngaged(lines2).length === 0,
      "(e) a boat whose activity counter is non-zero announced itself: " + JSON.stringify(lines2));
  }

  // ---- F. acquisition, kind 7: re-announced on the tenth visit, not before ---------------------
  {
    const board = boardAt();
    const watcher = seaPiece("blue:cruiser:761f", "blue", "cruiser", at.x, at.y, { lastShotRound: 9999 });
    // Contact keeps the still boat visible (view.mjs's sub rule) without an exchange that would
    // sink it; `lastShotRound` 9999 on both members means the pair is never due.
    const sub = seaPiece("red:sub:761f", "red", "submarine", at.x + 2, at.y, { lastShotRound: 9999 });
    board.pieces = [watcher, sub];
    let first = tickMatch(board);
    const entry = subSpotted(logLines(board, "blue", first.events, board.round));
    expect(entry.length === 1, "(f) the submarine's entry produced " + entry.length + " spotted lines: " +
      JSON.stringify(logLines(board, "blue", first.events, board.round)));
    expect(Number(sub.reportQuiet) === 10, "(f) the entry line did not stamp the acquired piece");
    let reannounced = [];
    let reannounceRound = 0;
    for (let round = 2; round <= 12; round += 1) {
      const tick = tickMatch(board);
      const found = subSpotted(logLines(board, "blue", tick.events, board.round));
      if (found.length) {
        reannounced = reannounced.concat(found);
        if (!reannounceRound) reannounceRound = board.round;
      }
    }
    expect(reannounced.length === 1, "(f) a held contact re-announced " + reannounced.length +
      " times over rounds 2-12, not once");
    expect(reannounceRound === 11, "(f) the re-announcement landed at round " + reannounceRound +
      ", not on the tenth visit after the entry (round 11)");
  }

  // ---- G. acquisition, kind 9: the same, with the carrier's own words --------------------------
  {
    const board = boardAt();
    const watcher = seaPiece("blue:carrier:761g", "blue", "carrier", at.x, at.y, { lastShotRound: 9999 });
    const foe = seaPiece("red:carrier:761g", "red", "carrier", at.x + 3, at.y, { lastShotRound: 9999 });
    board.pieces = [watcher, foe];
    const first = tickMatch(board);
    const entry = carrierSpotted(logLines(board, "blue", first.events, board.round));
    expect(entry.length === 1, "(g) an enemy carrier's entry produced " + entry.length +
      " carrier spotted lines: " + JSON.stringify(logLines(board, "blue", first.events, board.round)));
    let count = 0;
    let roundOf = 0;
    for (let round = 2; round <= 12; round += 1) {
      const tick = tickMatch(board);
      const found = carrierSpotted(logLines(board, "blue", tick.events, board.round));
      if (found.length) { count += found.length; if (!roundOf) roundOf = board.round; }
    }
    expect(count === 1 && roundOf === 11, "(g) the carrier re-announced " + count + " times, first at round " +
      roundOf + " - expected once, at round 11");
  }

  // ---- H. acquisition with a MOVING VIEWER: it still re-announces (PB-770) ---------------------
  {
    const board = boardAt();
    const watcher = seaPiece("blue:carrier:761h", "blue", "carrier", at.x, at.y, { lastShotRound: 9999 });
    const foe = seaPiece("red:carrier:761h", "red", "carrier", at.x + 3, at.y, { lastShotRound: 9999 });
    board.pieces = [watcher, foe];
    const first = tickMatch(board);
    // The entry round is reported here (and stamps the counter), exactly as in (g); this arm is
    // about the RE-report, which needs the counter and the sight memory the entry round writes.
    carrierSpotted(logLines(board, "blue", first.events, board.round));
    let count = 0;
    const atRounds = [];
    for (let round = 2; round <= 12; round += 1) {
      const tick = tickMatch(board);
      // The viewer is under way in every round of the window. PB-770: 7525's move state is the
      // ACQUIRED piece's (`local_8` is `byte[local_1e + 0xc46]`, :7498), so a moving viewer holding
      // a still, quiet-expired contact re-announces it exactly as a still one does.
      watcher.movedRound = board.round;
      const found = carrierSpotted(logLines(board, "blue", tick.events, board.round));
      if (found.length) atRounds.push(board.round);
      count += found.length;
    }
    expect(count === 1, "(h) a moving viewer re-announced the contact " + count + " times at " +
      JSON.stringify(atRounds) + ", not once");
    expect(atRounds[0] === 11, "(h) the moving viewer's re-announcement landed at round " + atRounds[0] +
      ", not on the tenth visit after the entry (round 11)");
    expect(Number(foe.movedRound || 0) !== 11, "(h) the acquired piece moved in the round it reported");
  }

  // ---- I. the counter: one report per ten visits, not one per exchange ------------------------
  {
    const board = boardAt();
    const ours = seaPiece("blue:carrier:761i", "blue", "carrier", at.x, at.y);
    const foe = seaPiece("red:carrier:761i", "red", "carrier", at.x + 3, at.y);
    board.pieces = [ours, foe];
    const rounds = [];
    let exchanges = 0;
    for (let round = 1; round <= 21; round += 1) {
      const tick = tickMatch(board);
      exchanges += shots(tick.events).filter((event) => String(event.pieceId) === ours.id ||
        String(event.target) === ours.id).length;
      if (engaged(logLines(board, "blue", tick.events, board.round)).length) rounds.push(board.round);
    }
    expect(exchanges >= 8, "(i) the fixture only exchanged " + exchanges + " times in 21 rounds");
    expect(rounds.length >= 2, "(i) the carrier reported " + rounds.length + " times in 21 rounds, not twice: " +
      JSON.stringify(rounds));
    expect(rounds[1] - rounds[0] === 10, "(i) the two reports are " + (rounds[1] - rounds[0]) +
      " rounds apart, not ten: " + JSON.stringify(rounds));
  }

  // ---- J. save/reload: the remaining quiet visits survive --------------------------------------
  {
    const board = boardAt();
    const ours = seaPiece("blue:carrier:761j", "blue", "carrier", at.x, at.y);
    const foe = seaPiece("red:carrier:761j", "red", "carrier", at.x + 3, at.y);
    board.pieces = [ours, foe];
    const first = tickMatch(board);
    expect(engaged(logLines(board, "blue", first.events, board.round)).length === 1,
      "(j) the pre-save round did not report");
    const quietBefore = Number(ours.reportQuiet);
    const reloaded = JSON.parse(JSON.stringify(board));
    const kept = reloaded.pieces.find((piece) => String(piece.id) === ours.id);
    expect(Number(kept.reportQuiet) === quietBefore,
      "(j) the save dropped the counter: " + kept.reportQuiet + " vs " + quietBefore);
    let early = 0;
    for (let round = 2; round <= 10; round += 1) {
      const tick = tickMatch(reloaded);
      early += engaged(logLines(reloaded, "blue", tick.events, reloaded.round)).length;
    }
    expect(early === 0, "(j) the reloaded room reported " + early + " times inside the quiet window");
    let late = 0;
    for (let round = 11; round <= 12; round += 1) {
      const tick = tickMatch(reloaded);
      late += engaged(logLines(reloaded, "blue", tick.events, reloaded.round)).length;
    }
    expect(late >= 1, "(j) the reloaded room never reported after the window expired");
  }

  // ---- K. no damage or cadence delta ----------------------------------------------------------
  {
    const every = Number(combatRules().shotEveryRounds);
    expect(every === 2, "(k) shotEveryRounds reads " + every + ", not the owner-kept D-017 value 2");
    const board = boardAt();
    const ours = seaPiece("blue:carrier:761k", "blue", "carrier", at.x, at.y);
    const foe = seaPiece("red:carrier:761k", "red", "carrier", at.x + 3, at.y);
    board.pieces = [ours, foe];
    tickMatch(board);
    expect(Number(foe.strength) < 9999 && Number(ours.strength) < 9999,
      "(k) the exchange lands no damage: ours " + ours.strength + ", theirs " + foe.strength);
  }

  // ---- L. acquisition with a MOVING ACQUIRED piece (PB-777 re-cut) ------------------------------
  // The mirror of (h), and the arm PB-761 graded on `movedRound`: the exe's counter is not a move
  // state, so a boat under way re-announces on the SAME ten-visit clock as a still one. What the
  // ship does with movement now is nothing at all - the counter and the settle byte decide.
  {
    const board = boardAt();
    const watcher = seaPiece("blue:cruiser:761l", "blue", "cruiser", at.x, at.y, { lastShotRound: 9999 });
    const boat = seaPiece("red:sub:761l", "red", "submarine", at.x + 2, at.y, { lastShotRound: 9999 });
    board.pieces = [watcher, boat];
    const first = tickMatch(board);
    const entry = subSpotted(logLines(board, "blue", first.events, board.round));
    expect(entry.length === 1, "(l) the entry round produced " + entry.length +
      " spotted lines, so the arm measured nothing");
    let whileMoving = 0;
    let roundOf = 0;
    for (let round = 2; round <= 12; round += 1) {
      const tick = tickMatch(board);
      // Under way in every round, and left on its cell: `movedRound` is the port's "spent its last
      // step this round" stamp (view.mjs movedThisRound). No path is set, because the walker would
      // consume it on the next tick and take the boat out of the watcher's sight - the arm is about
      // the GATE, and the exe's move/order state is bit 6 of `0xC46`, never bits 2:0, so it cannot
      // hold the announcement back. (The order bit itself is graded in pb777_report_gate (b1)/(b2).)
      boat.movedRound = board.round;
      const lines = logLines(board, "blue", tick.events, board.round);
      // `sightText` names the DOOR (PB-404b), not the kind, so the entry announcement is counted by
      // its tag at the contact's cell - every spotted-class line this seat gets about the boat.
      const found = lines.filter((line) => line && line.tag === "spotted"
        && Number(line.x) === Number(wrapXOf(boat)) && Number(line.y) === Number(boat.y));
      if (found.length) { whileMoving += found.length; if (!roundOf) roundOf = board.round; }
    }
    expect(whileMoving === 1, "(l) a MOVING contact was announced " + whileMoving +
      " times over rounds 2-12, not once");
    expect(roundOf === 11, "(l) the moving contact was announced at round " + roundOf +
      ", not on the ten-visit clock after the entry (round 11)");
  }
}
