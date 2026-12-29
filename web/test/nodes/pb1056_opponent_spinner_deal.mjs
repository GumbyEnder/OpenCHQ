// PB-1056 node leg: the opponent-money spinner's DEAL at a served value the era's default does
// not carry (card arm (c), under frodo's #20230 ruling).
//
// The card asked for a served-path arm that shows "an opponent start pool that reflects 123" in
// room state. Frodo's ruling (#20230, AC2 (c)): the room frame publishes NO opponent cash -
// roomView carries era/bot/round/pieces/sites/shop and nothing monetary for the other seat, and
// seatStatus is built only for the viewer's own side (view.mjs:494-541, :741) - so the arm grades
// the surfaces that EXIST and carries the label: "the browser is not shown the opponent's pool;
// the server publishes no such field". Not a Playwright arm; no frame field is invented to make
// one (adding one would be product bytes, and this card is tests-only).
//
// Arms (the pin collects failures, so the red set is exact):
//   C  the spinner deal at 123 (card arm (c)):
//      C1 the door accepts 123 (pb894's shape: createLobby over a throwaway data dir, one open
//         per request) and the opened frame seats the default opponent - the spinner is not a
//         level (T-032 B6);
//      C2 the opened frame names NO cash for the opponent's seat - the label above, as a tested
//         fact on the one frame surface the door actually sends;
//      C3 openMatch at 123 deals the spinner to the OPPONENT's side only:
//         sides.red.cash === 123 * millionsPerBillion(), sides.blue.cash === startPool("1942")
//         (the player's pool unmoved), match.handicap === {side, billions: 123, unit};
//      C4 the same deal at 2023 - the era whose 600 default the 2023 question turned on - with
//         123 again landing on the opponent and the record carrying 123, not the default;
//      C5 the contrast: with no value named the deal falls back to the era's default spinner
//         (1942 -> its served default), so C3/C4's numbers are the spinner's, not the
//         fallback path's. C5 is unchanged by M-c BECAUSE it IS the fallback path.
//
// Labels. The card's label for the defaults arms (which live in the browser leg):
//   "remake characterization; opponent money defaults not confirmed from the exe"
// Manual p.17 says only that the opponent's money can be adjusted and gives no default; the
// per-era defaults are remake values (config/game.json sources carry the PB-265 captures for
// 1918/1986/2023 and a labelled stand-in for 9999, so this arm grades agreement, not
// correctness). The 123 graded here is a value the card names, not a default. This leg's own
// label, frodo's #20230 ruling for (c):
//   "the browser is not shown the opponent's pool; the server publishes no such field"
//
// Verify-first (cited, not re-pinned):
//   start_money              the pool VALUES and the spinner wiring at 10/30/0/5 (this node
//                            grades the door-to-deal path at a non-default served value);
//   pb894_scenario_options_guard  the door's acceptance/refusal sentences and the static tag's
//                            spec (this node grades what the door's acceptance DEALS);
//   t032_bot_level B6        the spinner's independence from the level;
//   pb312_no_opponent        the no-opponent disable of the control;
//   pb_era_key_throw         the era clamp.
//
// Mutants that must red this file: web/test/mutants/pb1056_opponent_spinner_deal_mutants.py
//   M-c  match.mjs ignores options.opponentPool -> C red (the 123 deals fall back to the era
//        default; C5's contrast is unchanged - it IS the fallback path). Measured shared doors:
//        start_money's spinner-0 deal and t032's 2023-300 deal red under the same lever (the
//        deal seam is already pinned there; frodo #20230's census cites both) - flagged per
//        PB-1037 / PM ruling #20081, carried as measured.
//
// Pins:   pb1056_opponent_spinner_deal.mjs
//   standalone: node web/test/nodes/_only.mjs pb1056_opponent_spinner_deal.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1056_opponent_spinner_deal.mjs node web/test/run.mjs
//
// HEREMETIC ON PURPOSE, like pb894: the mutant battery runs this node through _only.mjs with an
// empty ctx, so the node reads no ctx. The lobby is the product's own createLobby over a
// throwaway data directory (clock_gate/pb809's pattern); the expected numbers come from the
// server's own rules.mjs exports, never typed here.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import {
  defaultOpponentLevel,
  handicapDefault,
  handicapSpec,
  millionsPerBillion,
  startPool,
} from "../../server/rules.mjs";

export const name = "pb1056_opponent_spinner_deal";

const LABEL = "the browser is not shown the opponent's pool; the server publishes no such field";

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

// Seed 1 is the census seed (pb1051's): every graded fact below is id- and root-invariant - the
// deal is arithmetic on the era's served numbers, not a draw.
const SEED = 1;
const SPINNER = 123; // the card's value: in range, and no era's default carries it.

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
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb1056-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  let gate = null;
  let serial = 0;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    gate = createLobby();

    // One open per request: a fresh account, a fresh peer, the room frame the door sends back.
    function open(request) {
      serial += 1;
      const user = "pb1056_user_" + serial;
      const peer = fakePeer();
      gate.join(user, peer);
      const result = gate.handle(user, { op: "bot", ...request });
      return { user, peer, result, room: roomFrame(peer.box) };
    }

    const spec = handicapSpec();
    const perBillion = millionsPerBillion();
    const defaultLevel = defaultOpponentLevel();

    // ---- C1: the door accepts the card's spinner (pb894's shape) --------------------------------
    {
      const opened = open({ era: "1942", side: "blue", handicap: SPINNER });
      must("C", Boolean(opened.result && opened.result.ok === true),
        "the door accepts a spinner inside the served range: got "
        + JSON.stringify(opened.result));
      eq("C", "the accepted spinner opens a room of its era", opened.room && opened.room.era, "1942");
      eq("C", "the accepted spinner still seats the default opponent (the spinner is not a level)",
        opened.room && opened.room.bot && opened.room.bot.level, defaultLevel);
      eq("C", "the accepted spinner seats the machine on the other side",
        opened.room && opened.room.red && opened.room.red.kind, "bot");

      // ---- C2: the opened frame names no pool for the opponent's seat ----------------------------
      // The label as a tested fact: the frame the door sends carries the seat's kind and name and
      // nothing monetary. (The viewer's own seatStatus is a different surface, built for the
      // viewer's own side only - view.mjs:741 - and is not what this arm grades.)
      must("C", !("cash" in (opened.room && opened.room.red ? opened.room.red : {})),
        "the opened frame names cash on the opponent's seat");
      must("C", !("reserves" in (opened.room && opened.room.red ? opened.room.red : {})),
        "the opened frame names reserves on the opponent's seat");
    }

    // ---- C3: the deal at 123 lands on the opponent's side only (1942) ----------------------------
    {
      const match = openMatch("1942", matchSites("1942"), {
        handicapSide: "red", opponentPool: SPINNER, seed: SEED,
      });
      eq("C", "the opponent's cash is the spinner times the served factor",
        match.sides.red.cash, SPINNER * perBillion);
      eq("C", "the player's pool is the era's own, unmoved",
        match.sides.blue.cash, startPool("1942"));
      eq("C", "the match records the spinner it was dealt",
        match.handicap, { side: "red", billions: SPINNER, unit: spec.unit });
    }

    // ---- C4: the same deal at 2023 - the era the 2023 question turned on -------------------------
    {
      const match = openMatch("2023", matchSites("2023"), {
        handicapSide: "red", opponentPool: SPINNER, seed: SEED,
      });
      eq("C", "2023's opponent cash is the spinner times the served factor, not the default",
        match.sides.red.cash, SPINNER * perBillion);
      eq("C", "2023's player pool is the era's own, unmoved",
        match.sides.blue.cash, startPool("2023"));
      eq("C", "2023's match records the spinner, not the era default",
        match.handicap && match.handicap.billions, SPINNER);
    }

    // ---- C5: the contrast - no value named, the deal falls back to the era default ---------------
    {
      const fallback = handicapDefault("1942");
      const match = openMatch("1942", matchSites("1942"), { handicapSide: "red", seed: SEED });
      eq("C", "with no value named the opponent opens on the era's served default",
        match.sides.red.cash, fallback * perBillion);
      eq("C", "the fallback record carries the era default, not the card's spinner",
        match.handicap && match.handicap.billions, fallback);
      eq("C", "the player's pool is still the era's own",
        match.sides.blue.cash, startPool("1942"));
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }

  if (failures.length) throw new Error(failures.join(" | "));

  console.log(
    "pb1056_opponent_spinner_deal: the door accepts a spinner inside the served range and seats "
    + "the default opponent; the opened frame names no pool for the opponent's seat; openMatch "
    + "deals the spinner to the opponent's side only at 123 in 1942 and 2023, records it on the "
    + "match, and falls back to the era default when no value is named"
  );
}