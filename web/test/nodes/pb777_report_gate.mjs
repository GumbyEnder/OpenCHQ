// PB-777 node leg: the report gates read the exe's terms, not `movedRound`.
//
// PM 15765 (a'') as amended by frodo 15770: the gate at `194c:0284` / `:7525` is the SUBJECT's
// activity counter (`0xC46 & 7` - nothing has happened to it in the last six tick steps) AND its
// settle byte (`0xD16 == 0`). The counter is written by EVENTS, never by a step:
//   `194c:0274/027f` + `:7121`  class 1, or 6 when the attacker is a submarine ("a boat that fires
//                               is now visible" - the submarine sighting seed)
//   `194c:1490`                 class 1, enemy aircraft inside d^2 <= 400
//   `:7479`                     class 5, region-claim
//   `:7520`                     class 6 on the candidate an acquisition took
// and it ages (`194c:0632-0657`): a write in pass P reads 2 at the end of P, 3..7 over five more,
// 0 on the seventh. `web/server/activity.mjs` is that reader/writer pair.
//
// Arms (PB-777 card §4):
//   (c1) a submarine that STEPS AND FIRES in one round reports when its record is quiet
//   (c2) a wedged, ordered submarine stays under way for (b) and is still gated for (a)
//   (c3) settle > 0 silences regardless of the counter
//   (c4) a boat that fires two passes running reports ONCE (its counter is non-zero on the second)
//   (b1) ordered to a cell it does not occupy -> under way
//   (b2) ordered to the cell it already stands on -> still
//   (e)  the settle byte itself: 10 on the activity stamp, one visit per round, 0 on the tenth
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { underWay } from "../../server/combat.mjs";
import { settleOf, SETTLE_VISITS } from "../../server/view.mjs";
import { activityOf, stampActivity, ACTIVITY_TICKS } from "../../server/activity.mjs";

export const name = "pb777_report_gate";

function seaPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 9999, maxStrength: 9999, credit: 0, transport: false, ...extra,
  };
}

function openRun(match, width) {
  const sites = match.sites || [];
  for (let y = 5; y < 70; y += 1) {
    for (let x = 5; x < CELL_W - 20; x += 1) {
      let clear = true;
      for (let i = 0; i < width && clear; i += 1) {
        for (const site of sites) {
          if (Math.max(Math.abs(Number(site.x) - (x + i)), Math.abs(Number(site.y) - y)) <= 6) { clear = false; break; }
        }
      }
      if (clear) return { x, y };
    }
  }
  return null;
}

const subEngaged = (lines) => lines.filter((line) => /^Our subs? engaged$/.test(String((line && line.text) || "")));
const shotAt = (id, round) => ({
  type: "shot", side: "blue", pieceId: id, target: "red:cruiser:" + round, targetSide: "red",
  attackerKind: "submarine", targetKind: "cruiser", amount: 5, round,
});

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb777: " + message);
  };

  const boardAt = () => {
    const board = warMatch("1942", matchSites("1942"));
    seedOwners(board);
    board.clock = "running";
    return board;
  };
  const at = openRun(warMatch("1942", matchSites("1942")), 24);
  expect(Boolean(at), "the 1942 board carries no open run of 24 site-free cells");

  // ---- (c1) a submarine that STEPS and FIRES in one round, quiet record -> it reports -----------
  // PB-761 arm E graded the opposite (a boat that moved was silent). The byte is written by the
  // exchange, never by the step, so movement cannot silence this line.
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:777c1", "blue", "submarine", at.x, at.y);
    const cruiser = seaPiece("red:cruiser:777c1", "red", "cruiser", at.x + 2, at.y);
    // The pass it fires in is the pass it stepped in: move.mjs writes `movedRound` for exactly that,
    // and the port's walker leaves the finished step in `path` until the next order.
    sub.movedRound = 1;
    board.pieces = [sub, cruiser];
    const tick = tickMatch(board);
    const fired = (tick.events || []).some((event) => event && event.type === "shot" && String(event.pieceId) === sub.id);
    expect(fired, "(c1) the stepping submarine did not fire, so the arm measured nothing");
    expect(Number(sub.movedRound) === Number(board.round),
      "(c1) the fixture is not a mover this round (movedRound " + sub.movedRound + ", round " + board.round + ")");
    expect(activityOf(sub, board.round) === 0, "(c1) the fixture starts with a non-zero activity counter");
    const lines = logLines(board, "blue", tick.events, board.round);
    expect(subEngaged(lines).length === 1, "(c1) a submarine that stepped and fired produced " +
      subEngaged(lines).length + " sub lines, not one: " + JSON.stringify(lines));
    expect(activityOf(sub, board.round + 1) !== 0,
      "(c1) the report did not plant the activity class on the boat (the firing-pass counter reads 0)");
    // The emitter writes both bytes: the report's own quiet (`:7169`) and, because the exchange
    // planted the activity class, the spotted settle (`194c:168c`) - so the boat is settled at once.
    expect(settleOf(sub) === SETTLE_VISITS,
      "(c1) the report did not stamp the spotted settle: " + settleOf(sub));
  }

  // ---- (c2) a WEDGED, ordered submarine: under way for (b), still gated for (a) ------------------
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:777c2", "blue", "submarine", at.x, at.y, {
      path: [{ x: at.x + 1, y: at.y }],
    });
    const cruiser = seaPiece("red:cruiser:777c2", "red", "cruiser", at.x + 2, at.y);
    board.pieces = [sub, cruiser];
    expect(underWay(sub) === true, "(c2) a boat with an order on file is not under way");
    expect(Number(sub.movedRound || 0) !== 1, "(c2) the fixture is not wedged: it has a movement round stamped");
    // The order is blocked, so the boat stays on its cell - and something has happened to it, which
    // is the ONLY thing that can silence the line now.
    stampActivity(sub, 0, 1);
    const tick = tickMatch(board);
    const lines = logLines(board, "blue", tick.events, board.round);
    expect(subEngaged(lines).length === 0,
      "(c2) a wedged, ordered boat with a non-zero activity counter announced itself: " + JSON.stringify(lines));
    // Control: the same boat with a quiet record speaks, so the silence above is the counter's. The
    // exchange is driven through logLines' argument (as pb761 arm B does) so the owner-kept cadence
    // is not what decides the arm.
    sub.actRound = -1;
    sub.actClass = 0;
    sub.reportQuiet = 0;
    sub.reportRound = 0;
    sub.settleQuiet = 0;
    sub.settleRound = 0;
    const quietLines = logLines(board, "blue", [shotAt(sub.id, board.round)], board.round);
    expect(subEngaged(quietLines).length === 1,
      "(c2) control failed: the same boat with a quiet record printed " + subEngaged(quietLines).length +
      " lines, so (c2)'s silence proves nothing: " + JSON.stringify(quietLines));
  }

  // ---- (c3) settle > 0 silences regardless of the counter ---------------------------------------
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:777c3", "blue", "submarine", at.x, at.y);
    const cruiser = seaPiece("red:cruiser:777c3", "red", "cruiser", at.x + 2, at.y);
    board.pieces = [sub, cruiser];
    sub.settleQuiet = SETTLE_VISITS;
    sub.settleRound = 0;
    const tick = tickMatch(board);
    const lines = logLines(board, "blue", tick.events, board.round);
    expect(subEngaged(lines).length === 0,
      "(c3) a settled boat with a quiet counter announced itself: " + JSON.stringify(lines));
    expect(activityOf(sub, board.round) === 0, "(c3) the fixture's counter is non-zero, so the arm measured the wrong term");
    expect(settleOf(sub) > 0, "(c3) the settle stamp was spent before the gate ran");
  }

  // ---- (c4) a boat that fires two passes running reports ONCE -----------------------------------
  // Driven through logLines' arguments (the shape pb761 arm B uses) so both passes can fire: the
  // owner-kept cadence (D-017, every other round) must not be what silences the second line.
  {
    const board = boardAt();
    board.round = 3;
    const sub = seaPiece("blue:sub:777c4", "blue", "submarine", at.x, at.y);
    board.pieces = [sub];
    const first = logLines(board, "blue", [shotAt(sub.id, 3)], 3);
    expect(subEngaged(first).length === 1, "(c4) the first firing pass printed " + subEngaged(first).length +
      " lines, not one: " + JSON.stringify(first));
    expect(activityOf(sub, 4) !== 0, "(c4) the first report did not plant the activity class");
    board.round = 4;
    const second = logLines(board, "blue", [shotAt(sub.id, 4)], 4);
    expect(subEngaged(second).length === 0,
      "(c4) a boat firing two passes running reported twice: " + JSON.stringify(second));
    // Control: once the counter expires and the settle has run out, the same boat reports again.
    board.round = 3 + ACTIVITY_TICKS + 1;
    sub.settleQuiet = 0;
    sub.reportQuiet = 0;
    const later = logLines(board, "blue", [shotAt(sub.id, board.round)], board.round);
    expect(subEngaged(later).length === 1,
      "(c4) control failed: the boat never reported again after the window: " + JSON.stringify(later));
  }

  // ---- (b1)/(b2) the ORDER bit is order-cell vs position-cell -----------------------------------
  {
    const ordered = seaPiece("blue:sub:777b1", "blue", "submarine", 10, 10, { path: [{ x: 11, y: 10 }] });
    const atCell = seaPiece("blue:sub:777b2", "blue", "submarine", 10, 10, { path: [] });
    expect(underWay(ordered) === true,
      "(b1) a submarine ordered to a cell it does not occupy (and cannot reach) is not under way");
    expect(underWay(atCell) === false,
      "(b2) a submarine ordered to the cell it already stands on reads as under way");
    // A completed order empties the path: arrived means still, even though it stepped this pass.
    const arrived = seaPiece("blue:sub:777b3", "blue", "submarine", 10, 10, { path: [], movedRound: 4 });
    expect(underWay(arrived) === false, "(b2) an ARRIVED boat (path empty, moved this round) reads as under way");
  }

  // ---- (e) the settle byte's own clock ----------------------------------------------------------
  // `tickMatch` calls tickSightMemory twice per port round (PB-734's documented two-visit model) and
  // `0xD16` is a per-VISIT clock, so the ten visits are five port rounds. While the activity counter
  // is alive every pass re-stamps the settle (`194c:1685` -> `194c:168c`).
  {
    const board = boardAt();
    const watch = seaPiece("blue:cruiser:777e", "blue", "cruiser", at.x, at.y, { lastShotRound: 9999 });
    const foe = seaPiece("red:sub:777e", "red", "submarine", at.x + 2, at.y, { lastShotRound: 9999 });
    board.pieces = [watch, foe];
    const tick = tickMatch(board);
    const entry = logLines(board, "blue", tick.events, board.round);
    expect(subEngaged(entry).length === 0 && entry.some((line) => line && line.tag === "spotted"),
      "(e) the entry round did not plant a contact, so the arm measured nothing: " + JSON.stringify(entry));
    const seen = [];
    let lastActive = -1;
    // The writing round counts: the exe seeds 1 and the same pass ages it to 2, so a piece that was
    // fired at / acquired in round R is already active in R.
    seen.push({ round: board.round, act: activityOf(foe, board.round), settle: settleOf(foe) });
    if (activityOf(foe, board.round) !== 0) lastActive = board.round;
    for (let round = 0; round < 16; round += 1) {
      tickMatch(board);
      if (activityOf(foe, board.round) !== 0) lastActive = board.round;
      seen.push({ round: board.round, act: activityOf(foe, board.round), settle: settleOf(foe) });
    }
    const activeRows = seen.filter((row) => row.act !== 0);
    expect(activeRows.length === ACTIVITY_TICKS, "(e) the counter stayed non-zero for " + activeRows.length +
      " rounds, not " + ACTIVITY_TICKS + ": " + JSON.stringify(seen));
    const heldRows = seen.filter((row) => row.act !== 0 && row.settle !== SETTLE_VISITS);
    expect(heldRows.length === 0, "(e) the settle was not re-stamped on a pass the counter was alive: " +
      JSON.stringify(seen));
    const zeroAt = seen.find((row) => row.settle === 0 && row.round > lastActive);
    expect(Boolean(zeroAt), "(e) the settle byte never reached 0 after the counter expired: " + JSON.stringify(seen));
    // Two visits per port round (PB-734), so ten visits are five rounds.
    expect(zeroAt && zeroAt.round - lastActive === SETTLE_VISITS / 2, "(e) the settle reached 0 at round " +
      (zeroAt && zeroAt.round) + ", " + (zeroAt ? zeroAt.round - lastActive : "?") + " rounds after the last stamp, not " +
      (SETTLE_VISITS / 2) + " (ten visits at two visits per port round): " + JSON.stringify(seen));
  }
}
