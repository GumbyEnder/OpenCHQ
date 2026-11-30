// PB-400 - a quit that lands while an intel pass is still sweeping must not throw.
//
// The defect: lobby `leave()` answers with `endRoom(...)`, which sends `{op: "room", room: null,
// reason: "<name> left the match."}`. app.js assigned `room = message.room` and then asked
// `scanKeepsAcrossRound(scan, room.round, ...)` -- `null.round` -> TypeError. Inside applyMessage,
// so the `say(message.reason)` further down never ran: the quit that ended the match also swallowed
// the sentence that said so.
//
// Why it hid: `scan &&` short-circuits, so a quit with no armed pass never reached the deref and the
// existing layout pin (quitting a clean sandbox) stayed green. The pin needs room === null WITH a
// live pass -- the browser leg (tests/e2e/pb400-quit-live-scan.mjs) buys Intel and quits inside the
// sweep, because only the page can hold a pass.
//
// Why one predicate and not a guard: patching only the round compare moves the throw one line down
// to `scanAddPieces(scan, room.pieces, room.you)` -> "null.pieces". So the rule is stated once, in
// scan.mjs: a pass lives in a room. The call-site arms below keep that the only question app.js asks.
import { readFileSync } from "node:fs";
import { SCAN, scanKeepsAcrossRound, scanKeepsItself, scanState } from "../../public/scan.mjs";

export const name = "pb400-quit-scan";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const startedAt = 1_700_000_000_000;
const armed = (round) => ({ startedAt, boardW: SCAN.boardW, round, intelIds: new Set(), intelPieces: [] });
const roomAt = (round) => ({ id: "war-1", round, you: "blue", pieces: [{ id: "blue:infantry:1", side: "blue", x: 40, y: 60 }] });

export async function run() {
  // ---- the rule: with a room, the T-022 behaviour is untouched -------------------------------
  const scan = armed(4);
  must(scanKeepsItself(scan, roomAt(4), startedAt + 2_000) === true,
    "a pass in its own round must still be kept");
  must(scanKeepsItself(scan, roomAt(5), startedAt + 2_000) === true,
    "a started pass must still survive a round tick under it (T-022, room 7630)");
  must(scanKeepsItself(scan, roomAt(5), startedAt + 16_850) === false,
    "a finished pass must still be dropped when the round moves on");
  must(scanKeepsItself(scan, roomAt(4), startedAt + 16_850) === true,
    "a finished pass in its own round must still be kept (the original is continuous)");
  // The delegation is real, not a second copy of the interval: the same question, same answer.
  for (const [round, at] of [[4, 2_000], [5, 2_000], [5, 16_850]]) {
    must(scanKeepsItself(scan, roomAt(round), startedAt + at) ===
      scanKeepsAcrossRound(scan, round, startedAt + at, SCAN.boardW),
      "at round " + round + " / +" + at + "ms the predicate disagreed with scanKeepsAcrossRound");
  }

  // ---- the arm that must bite: the room is gone ----------------------------------------------
  // room === null is the lobby's quit answer. Keeping the pass here is what made applyMessage throw
  // on null.round; it must answer false, and it must answer false without reading the room.
  let kept = "threw";
  try {
    kept = scanKeepsItself(scan, null, startedAt + 2_000);
  } catch (err) {
    must(false, "a pass cannot survive the room it was sold in: the predicate threw on room:null (" +
      (err && err.message ? err.message : String(err)) + ")");
  }
  must(kept === false,
    "a pass cannot survive the room it was sold in: scanKeepsItself(scan, null) returned " + JSON.stringify(kept));

  // No room and no pass is the lobby's ordinary state, and it must stay quiet.
  must(scanKeepsItself(null, null, startedAt) === false,
    "no pass and no room must answer false");
  must(scanKeepsItself(null, roomAt(4), startedAt) === false,
    "no pass must answer false even with a room");

  // ---- the call site: ONE predicate, so the second throw cannot be walked into --------------
  // Measured shape of the defect: `scan && !scanKeepsAcrossRound(scan, room.round, ...)` followed by
  // `if (scan) { ... scanAddPieces(scan, room.pieces, room.you) }`. A guard on the compare alone
  // moves the TypeError to the merge. The page must ask the room question once, in scan.mjs.
  const appSource = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
  const calls = appSource.split("scanKeepsItself(scan, room, Date.now())").length - 1;
  must(calls === 1,
    "app.js must ask scanKeepsItself(scan, room, Date.now()) exactly once on the room frame, found " + calls);
  must(!/scanKeepsAcrossRound\s*\(\s*scan\s*,\s*room\./.test(appSource),
    "app.js must not compare the pass against room.round itself: the null room is that predicate's job");
  must(!/if\s*\(\s*room\s*&&\s*room\.round\b/.test(appSource),
    "app.js must not 'fix' the compare with a room && guard: that leaves the merge on null.pieces");
}
