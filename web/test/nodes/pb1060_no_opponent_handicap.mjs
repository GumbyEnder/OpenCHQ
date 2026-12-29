// PB-1060 node leg: the NO OPPONENT launch, accepted by the lobby door AS CODED (card arm (c)).
//
// PB-1060's subject is the empty-value pin on the opponent-money spinner under NO OPPONENT
// (manual p.35 l.1126-1137, the manual's third setup choice). The page-side arms - the control's
// empty value and the switch-back re-apply - live in the browser leg
// (tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs). This leg grades the SERVER side of
// arm (c) hermetically: the lobby's own createLobby, over a throwaway data directory, accepts the
// exact message the page sends for a NO OPPONENT launch - the config's own sentinel as the level,
// and NO handicap - and the frame it sends back names the empty seat.
//
// Arm (the pin collects failures, so the red set is exact):
//   C  the NO OPPONENT launch is accepted as coded:
//      C1 the door accepts { op:"bot", era:"1942", side:"blue", level:<sentinel> } with NO
//         handicap - result.ok === true, the same message shape app.js:6045-6047 produces when
//         the spinner is disabled and empty under NO OPPONENT;
//      C2 the opened frame is of that era (1942);
//      C3 the machine is NOT seated - room.bot === null, so no seat is ever ordered by it
//         (the manual's second Switch Sides case is a real game, not a level-1 computer);
//      C4 the far seat is the empty seat NAMED IN WORDS - room.red.kind === "none" and its name
//         matches /no opponent/i - the layout sandbox's own kind, not a bot.
//
// Label (each arm carries it):
//   "remake characterization; opponent money defaults not confirmed from the exe"
// Manual p.17 says only that the opponent's money can be adjusted and gives no default; the
// per-era spinner defaults are remake values (rules.mjs handicapSpec sources carry the PB-265
// captures for 1918/1986/2023 and a labelled stand-in for 9999). Arm (c) grades the acceptance of
// the no-handicap launch, which carries no money at all, so the label records that the spinner's
// defaults - which this game never sets - are not confirmed from the exe.
//
// Verify-first (cited, not re-pinned):
//   pb312_no_opponent  the wire-level no-opponent game: the door accepts the sentinel and the far
//                      seat is empty (pb312_no_opponent.mjs:151-161), the spinner refusal when a
//                      value IS sent under no opponent (:141-146), and five still rounds. This node
//                      grades the same acceptance hermetically and fast, keyed to PB-1060's arm (c)
//                      clause - the served-value frame the door sends as coded - which the wire pin
//                      does not isolate. The refusal door (a handicap sent under no opponent) is
//                      pb312's and is NOT re-graded here.
//   t032_bot_level B6  the spinner's independence from the level.
//   pb894_scenario_options_guard  the door's acceptance/refusal sentences and the static tag spec.
//
// Mutants that must red this file: web/test/mutants/pb1060_no_opponent_handicap_mutants.py
//   M-c  rules.mjs isNoOpponent -> false -> C red: the sentinel is no longer recognised, so the
//        launch is read as a level number, opponentLevelOf(sentinel) is null, and the door refuses
//        it - no room, no frame. Measured shared door: pb312_no_opponent reds under the same lever
//        (isNoOpponent is its whole subject), flagged per PB-1037 / PM ruling #20081.
//
// Pins:   pb1060_no_opponent_handicap.mjs
//   standalone: node web/test/nodes/_only.mjs pb1060_no_opponent_handicap.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1060_no_opponent_handicap.mjs node web/test/run.mjs
//
// HEREMETIC ON PURPOSE, like pb1056: the mutant battery runs this node through _only.mjs with an
// empty ctx, so the node reads no ctx. The lobby is the product's own createLobby over a
// throwaway data directory (clock_gate/pb809's pattern); the sentinel comes from the server's own
// rules(), never typed here.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { rules } from "../../server/rules.mjs";

export const name = "pb1060_no_opponent_handicap";

const LABEL = "remake characterization; opponent money defaults not confirmed from the exe";

const failures = [];
function armFail(arm, message) {
  failures.push(arm + ": " + message + " - " + LABEL);
}
function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}
function eq(arm, what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    armFail(arm, what + ", expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function fakePeer() {
  const box = [];
  return {
    box,
    closed: false,
    send(message) { box.push(message); },
    close() { this.closed = true; },
    onclose: null,
  };
}

function roomFrame(box) {
  const frames = box.filter((message) => message && message.op === "room" && message.room);
  return frames.length ? frames[frames.length - 1].room : null;
}

export async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb1060-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  let gate = null;
  let serial = 0;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    gate = createLobby();

    // The sentinel is the config's own, never typed here: with the config entry removed the lobby
    // offers no such choice and the server refuses the sentinel (app.js:5936-5938's contract).
    const botTable = rules().bot || {};
    const none = botTable.none || {};
    const noneValue = String(none.value || "");
    must("C", noneValue !== "", "the config carries no NO OPPONENT sentinel to grade");

    // One open per request: a fresh account, a fresh peer, the room frame the door sends back.
    function open(request) {
      serial += 1;
      const user = "pb1060_user_" + serial;
      const peer = fakePeer();
      gate.join(user, peer);
      const result = gate.handle(user, { op: "bot", ...request });
      return { user, peer, result, room: roomFrame(peer.box) };
    }

    // ---- C: the NO OPPONENT launch is accepted as coded, with NO handicap ----------------------
    {
      // The exact message app.js:6045-6047 produces under NO OPPONENT: the spinner is disabled and
      // empty, so message.handicap is never set and the level is the sentinel as it stands.
      const opened = open({ era: "1942", side: "blue", level: noneValue });

      // C1 the door accepts it.
      must("C", Boolean(opened.result && opened.result.ok === true),
        "the door accepts the no-handicap NO OPPONENT launch: got " + JSON.stringify(opened.result));

      // C2 the opened frame is of that era.
      eq("C", "the accepted launch opens a room of its era", opened.room && opened.room.era, "1942");

      // C3 the machine is not seated - no seat is ever ordered by it.
      must("C", opened.room && opened.room.bot === null,
        "the machine is seated in a NO OPPONENT game: room.bot="
        + JSON.stringify(opened.room && opened.room.bot));

      // C4 the far seat is the empty seat, named in words, the layout sandbox's own kind.
      const red = (opened.room && opened.room.red) || {};
      eq("C", "the far seat is the empty seat (kind none)", red.kind, "none");
      must("C", /no opponent/i.test(String(red.username || "")),
        "the empty seat is not named in words: " + JSON.stringify(red.username));
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }

  if (failures.length) throw new Error(failures.join(" | "));

  console.log(
    "pb1060_no_opponent_handicap: the lobby door accepts the NO OPPONENT launch as coded - the "
    + "config's own sentinel as the level and no handicap - opens a room of that era, seats no "
    + "machine, and names the far seat as the empty seat in words"
  );
}