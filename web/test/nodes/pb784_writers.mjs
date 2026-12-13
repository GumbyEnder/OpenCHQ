// PB-784 node leg: the two event writers the port did not have.
//
// PB-782's audit lists every assignment to `[x+0xC46]`; two of them had no port writer:
//   `194c:02a7` (class from `194c:0274`/:027f)  the EXCHANGE stamps the ATTACKER's own byte:
//                                               class 1, or 6 when the attacker is a submarine,
//                                               whatever the attacker's kind and whatever the
//                                               report gate decided.
//   `194c:14a2` (FUN_194c_141c)                 an ENEMY AIRCRAFT inside `d^2 < 0x191` stamps class 1
//                                               on the piece, and a submarine is exempt
//                                               (`(byte[0x906] & 0xf) != 7`).
//
// Arms:
//   (a1) a surface attacker that lands a hit reads class 1 this round (the 15834 section 6 case: the
//        DEFENDER fires back at the attacking boat and gets its own stamp)
//   (a2) a submarine attacker reads class 6
//   (a3) the write is BELOW the report read: a boat that fires while quiet reports this round, and is
//        silenced from the next one - the write cannot silence the round it belongs to
//   (a4) a militia producer has no record and stamps nothing
//   (a5) the attacker stamp writes BOTH settle fields (reportQuiet and settleQuiet), not the byte only
//   (b1) an enemy aircraft at d^2 = 100 stamps class 1; at d^2 = 121 it does not
//   (b2) a submarine inside the aircraft radius is exempt
//   (b3) a same-side aircraft stamps nothing
//   (b4) the aircraft stamp writes both settle fields and does NOT bump the pick's report fence
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines, stampExchangeWriters, AIRCRAFT_OVERFLOW_D2 } from "../../server/log.mjs";
import { activityOf } from "../../server/activity.mjs";

export const name = "pb784_writers";

function seaPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 9999, maxStrength: 9999, credit: 0, transport: false, ...extra,
  };
}

function airPiece(id, side, x, y) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, credit: 0, transport: false,
  };
}

function openRun(match, width) {
  const sites = match.sites || [];
  for (let y = 5; y < 70; y += 1) {
    for (let x = 5; x < CELL_W - 30; x += 1) {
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

const shotAt = (id, target, round, kind) => ({
  type: "shot", side: "blue", pieceId: id, target, targetSide: "red",
  attackerKind: kind || "cruiser", targetKind: "submarine", amount: 5, round,
});

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb784: " + message);
  };

  const boardAt = () => {
    const board = warMatch("1942", matchSites("1942"));
    seedOwners(board);
    board.clock = "running";
    return board;
  };
  const at = openRun(warMatch("1942", matchSites("1942")), 40);
  expect(Boolean(at), "the 1942 board carries no open run of 40 site-free cells");

  // ---- (a1) the DEFENDER fires on an attacking boat and gets its own class ----------------------
  // 15834 section 6 measured the missing half: a blue cruiser firing at a red submarine took damage
  // and kept `activityOf` 0, no class, no settle, while the boat that fired got class 6. The byte
  // the exe writes at `:7121` is the ATTACKER's, whatever its kind.
  {
    const board = boardAt();
    const cruiser = seaPiece("blue:cruiser:784a1", "blue", "cruiser", at.x, at.y);
    const raider = seaPiece("red:sub:784a1", "red", "submarine", at.x + 2, at.y);
    board.pieces = [cruiser, raider];
    const tick = tickMatch(board);
    const shots = (tick.events || []).filter((event) => event && event.type === "shot" && event.militia !== true);
    expect(shots.some((event) => String(event.pieceId) === cruiser.id),
      "(a1) the cruiser did not fire, so the arm measured nothing: " + JSON.stringify(tick.events));
    logLines(board, "blue", tick.events, board.round);
    logLines(board, "red", tick.events, board.round);
    stampExchangeWriters(board, tick.events, board.round);
    expect(activityOf(cruiser, board.round) !== 0,
      "(a1) the surface attacker kept a zero activity counter after landing a hit (the 15834 section 6 defect)");
    expect(Number(cruiser.actClass) === 1,
      "(a1) a surface attacker was stamped class " + cruiser.actClass + ", not 1");
  }

  // ---- (a2) a submarine attacker is class 6 -----------------------------------------------------
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:784a2", "blue", "submarine", at.x, at.y);
    const foe = seaPiece("red:cruiser:784a2", "red", "cruiser", at.x + 2, at.y);
    board.pieces = [sub, foe];
    const events = [shotAt(sub.id, foe.id, 7, "submarine")];
    stampExchangeWriters(board, events, 7);
    expect(activityOf(sub, 7) !== 0, "(a2) an attacking submarine was not stamped at all");
    expect(Number(sub.actClass) === 6, "(a2) an attacking submarine was stamped class " +
      sub.actClass + ", not 6");
    expect(Number(foe.actClass || 0) === 0,
      "(a2) the piece that was fired AT was stamped by the attacker's write");
  }

  // ---- (a3) the write is BELOW the report read -------------------------------------------------
  // The exe guarantees this by ordering (`:7121` sits under the emitter branch): the gate reads the
  // old byte and the write lands after it. Run the port's own sequence - lines first, writers second
  // - and require the firing round to report and the next round to be silent.
  {
    const board = boardAt();
    board.round = 11;
    const sub = seaPiece("blue:sub:784a3", "blue", "submarine", at.x, at.y);
    board.pieces = [sub];
    const lines = logLines(board, "blue", [shotAt(sub.id, "red:cruiser:784a3", 11, "submarine")], 11);
    const engaged = lines.filter((line) => /^Our subs? engaged$/.test(String((line && line.text) || "")));
    expect(engaged.length === 1, "(a3) the firing round printed " + engaged.length +
      " sub lines, not one: " + JSON.stringify(lines));
    stampExchangeWriters(board, [shotAt(sub.id, "red:cruiser:784a3", 11, "submarine")], 11);
    expect(activityOf(sub, 11) !== 0, "(a3) the exchange writer did not stamp the boat");
    board.round = 12;
    const next = logLines(board, "blue", [shotAt(sub.id, "red:cruiser:784a3", 12, "submarine")], 12);
    const again = next.filter((line) => /^Our subs? engaged$/.test(String((line && line.text) || "")));
    expect(again.length === 0, "(a3) the boat reported again the round after the write: " +
      JSON.stringify(next));
  }

  // ---- (a4) a militia producer has no record to stamp ------------------------------------------
  {
    const board = boardAt();
    const piece = seaPiece("red:cruiser:784a4", "red", "cruiser", at.x, at.y);
    board.pieces = [piece];
    stampExchangeWriters(board, [{
      type: "shot", side: "blue", pieceId: "militia:city", target: piece.id, targetSide: "red",
      attackerKind: "militia", targetKind: "cruiser", amount: 2, militia: true, round: 5,
    }], 5);
    expect(activityOf(piece, 5) === 0, "(a4) a militia shot stamped the piece it hit");
  }

  // ---- (a5) the attacker stamp writes BOTH settle fields ----------------------------------------
  // One byte in the exe (`0xD16`), two fields in the port (`reportQuiet`, `settleQuiet`). A writer
  // that planted only the activity byte would leave the pair disagreeing - the exact hazard frodo
  // 15834 section 2 named - so the arm reads both fields at the stamp.
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:784a5", "blue", "submarine", at.x, at.y);
    board.pieces = [sub];
    stampExchangeWriters(board, [shotAt(sub.id, "red:cruiser:784a5", 9, "submarine")], 9);
    expect(Number(sub.reportQuiet) > 0, "(a5) the attacker stamp left reportQuiet at " + sub.reportQuiet);
    expect(Number(sub.settleQuiet) > 0, "(a5) the attacker stamp left settleQuiet at " + sub.settleQuiet);
    expect(Number(sub.reportRound) === 9, "(a5) the attacker stamp left reportRound at " + sub.reportRound);
    expect(Number(board.reportsThisRound || 0) === 0,
      "(a5) the attacker stamp counted itself as a report (" + board.reportsThisRound + "), which fences the pick");
  }

  // ---- (b1) the aircraft overflow radius is d^2 <= 100 (0x191 in the exe's half-cells) ----------
  {
    const board = boardAt();
    const near = seaPiece("blue:cruiser:784b1", "blue", "cruiser", at.x, at.y);
    const far = seaPiece("blue:cruiser:784b1b", "blue", "cruiser", at.x, at.y + 4);
    const plane = airPiece("red:air:784b1", "red", at.x + 10, at.y);
    board.pieces = [near, far, plane];
    const d2 = 10 * 10;
    expect(d2 <= AIRCRAFT_OVERFLOW_D2, "the fixture's near pair is outside the constant");
    stampExchangeWriters(board, [], 3);
    expect(activityOf(near, 3) !== 0, "(b1) an enemy aircraft at d^2 = 100 did not stamp the piece");
    expect(Number(near.actClass) === 1, "(b1) the aircraft stamp wrote class " + near.actClass + ", not 1");
    // 11 cells is 121: outside. Same round, so the near piece's stamp is the only writer.
    plane.x = at.x + 11;
    far.y = at.y + 4;
    near.actRound = -1;
    near.actClass = 0;
    stampExchangeWriters(board, [], 3);
    expect(activityOf(near, 3) === 0, "(b1) an enemy aircraft at d^2 = 121 stamped the piece");
  }

  // ---- (b2) a submarine is exempt from the aircraft write --------------------------------------
  {
    const board = boardAt();
    const sub = seaPiece("blue:sub:784b2", "blue", "submarine", at.x, at.y);
    const plane = airPiece("red:air:784b2", "red", at.x + 3, at.y);
    board.pieces = [sub, plane];
    stampExchangeWriters(board, [], 4);
    expect(activityOf(sub, 4) === 0,
      "(b2) a submarine was stamped by the aircraft overflow, which the exe's kind test forbids");
  }

  // ---- (b3) a same-side aircraft stamps nothing ------------------------------------------------
  {
    const board = boardAt();
    const own = seaPiece("blue:cruiser:784b3", "blue", "cruiser", at.x, at.y);
    const plane = airPiece("blue:air:784b3", "blue", at.x + 2, at.y);
    board.pieces = [own, plane];
    stampExchangeWriters(board, [], 6);
    expect(activityOf(own, 6) === 0, "(b3) a friendly aircraft stamped its own side's piece");
    expect(activityOf(plane, 6) === 0, "(b3) the aircraft was stamped by its own pass");
  }

  // ---- (b4) the aircraft stamp writes both settle fields and fences nothing ---------------------
  // This is the SILENT writer: nothing is printed for it, so it must not bump `reportsThisRound` or
  // the round-end pick (`dispatchRoundEnd`) would skip a round the exe picks in.
  {
    const board = boardAt();
    const near = seaPiece("blue:cruiser:784b4", "blue", "cruiser", at.x, at.y);
    const plane = airPiece("red:air:784b4", "red", at.x + 4, at.y);
    board.pieces = [near, plane];
    stampExchangeWriters(board, [], 7);
    expect(Number(near.reportQuiet) > 0, "(b4) the aircraft stamp left reportQuiet at " + near.reportQuiet);
    expect(Number(near.settleQuiet) > 0, "(b4) the aircraft stamp left settleQuiet at " + near.settleQuiet);
    expect(Number(board.reportsThisRound || 0) === 0,
      "(b4) the silent aircraft stamp bumped the pick's report fence (" + board.reportsThisRound + ")");
  }
}
