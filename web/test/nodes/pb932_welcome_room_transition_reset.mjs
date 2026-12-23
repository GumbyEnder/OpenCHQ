// PB-932 - the reconnect's room delivery is match-scoped too: when the welcome frame carries a
// different room than the page holds, the welcome handler must end the old match's page state
// INSIDE its own transition branch - the log ring (PB-466), the intel pass (PB-400) and the
// selection, the cursors and all four command doors through clearCommand (PB-170/923).
//
// The verify-first verdict (this card, AC1). `welcome` is the only room delivery a reconnect
// receives, and it is never preceded by `{op:"room", room:null}` on the same socket: join()
// (lobby.mjs) sends the seat's view straight away, and the room handler's transition branch -
// the branch PB-919 and PB-923 grade - never sees the frame. On a single page the seat model
// bounds what the welcome can carry: during an absence the lobby can only RELEASE a seat
// (endRoom / the forfeit leave), never re-point it, every re-seating op needs a live socket,
// and room ids are randomBytes(8) with no reuse - so a lone reconnect lands in the same room
// (doors surviving is the designed PB-134 resume) or in null (the next room frame's transition
// branch takes the state). The exception is the account's own second endpoint: it can re-seat
// the shared seat into a new room while the first page is absent, and the first page's
// reconnect then receives a welcome for a DIFFERENT room with no null frame in between. The
// page would keep the old match's doors, cursors, log ring and selection - and the piece ids
// are per-domain (`blue:infantry`), so the inherited selection would re-point onto the new
// match's same-domain piece on the next frame instead of dying. The room-op path never lets a
// transition happen without the null frame because endRoom/leave/newGameOp always answer a
// connected seat with room:null first (PB-927's graded invariant); the welcome path has no
// such answer, so this branch IS the room-op transition's welcome equivalent.
//
// This pin grades the branch at the source, the way PB-923 grades the room handler's branch:
// each reset must sit INSIDE the branch's own braces - an unconditional reset in the handler
// would also take a door, the log ring or an in-progress pass on a same-room reconnect, which
// the PB-134 resume and PB-135's log merge are meant to keep.
//
// Failure arms, named for the mutant battery
// (web/test/mutants/pb932_welcome_room_transition_reset_mutants.py):
//   (pb932-welcome-branch-missing)               the welcome handler or its room-change branch
//     condition is not found verbatim (or its braces do not close)
//   (pb932-welcome-command-not-disarmed)         the branch does not disarm through clearCommand
//   (pb932-welcome-command-disarm-outside-branch)  the handler disarms through clearCommand but
//     outside the branch - a same-room reconnect would disarm a door the player armed mid-match
//   (pb932-welcome-log-not-reset)                the branch does not reset the log ring
//   (pb932-welcome-log-reset-outside-branch)     same pair for the log ring
//   (pb932-welcome-scan-not-ended)               the branch does not end the intel pass
//   (pb932-welcome-scan-end-outside-branch)      same pair for the intel pass
import { readFileSync } from "node:fs";

export const name = "pb932-welcome-room-transition-reset";

const APP = new URL("../../public/app.js", import.meta.url);

// The welcome handler and its room-change condition, stated exactly as app.js carries them.
const HANDLER = 'if (message.op === "welcome") {';
const CONDITION = "if (message.room && room && message.room.id !== room.id) {";

// The three graded seams, each with the patterns that mark its reset. clearCommand is the one
// producer Escape and an accepted order disarm through (it takes the selection, the cursors and
// all four doors in one call); the log ring resets through emptyLog(); the intel pass ends
// through stopIntelScan() plus the scan null-out.
const SLOTS = [
  {
    slot: "command",
    notReset: "pb932-welcome-command-not-disarmed",
    outsideBranch: "pb932-welcome-command-disarm-outside-branch",
    patterns: [/\bclearCommand\(\);/g],
  },
  {
    slot: "log",
    notReset: "pb932-welcome-log-not-reset",
    outsideBranch: "pb932-welcome-log-reset-outside-branch",
    patterns: [/\blog = emptyLog\(\);/g],
  },
  {
    slot: "scan",
    notReset: "pb932-welcome-scan-not-ended",
    outsideBranch: "pb932-welcome-scan-end-outside-branch",
    patterns: [/stopIntelScan\(\);/g, /\bscan = null;/g],
  },
];

function indexOfOnce(haystack, needle) {
  const first = haystack.indexOf(needle);
  if (first === -1 || haystack.indexOf(needle, first + needle.length) !== -1) return -1;
  return first;
}

// The branch body: from the opening brace to its match, skipping `//` line comments (the body's
// own comments carry no braces, and the counter below must not read a comment as code).
function branchBody(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(openIdx + 1, i);
    }
  }
  return null;
}

function countsIn(haystack, patterns) {
  return patterns.map((p) => (haystack.match(new RegExp(p.source, "g")) || []).length);
}

export async function run() {
  const src = readFileSync(APP, "utf8");
  const fails = [];

  const handlerAt = indexOfOnce(src, HANDLER);
  if (handlerAt === -1) {
    throw new Error("PB932_PIN FAIL: (pb932-welcome-branch-missing) the welcome handler is not found verbatim in app.js");
  }
  const nextHandlerAt = src.indexOf("} else if (", handlerAt + HANDLER.length);
  const handler = src.slice(handlerAt, nextHandlerAt === -1 ? src.length : nextHandlerAt);

  const branchAt = indexOfOnce(handler, CONDITION);
  if (branchAt === -1) {
    throw new Error("PB932_PIN FAIL: (pb932-welcome-branch-missing) the welcome handler's room-change branch is not the verbatim different-room condition");
  }
  const openBrace = handler.indexOf("{", branchAt + CONDITION.length - 1);
  const body = branchBody(handler, openBrace);
  if (body === null) {
    throw new Error("PB932_PIN FAIL: (pb932-welcome-branch-missing) the room-change branch's braces do not close");
  }

  for (const entry of SLOTS) {
    const bodyCounts = countsIn(body, entry.patterns);
    if (bodyCounts.every((count) => count === 1)) continue;
    if (bodyCounts.some((count) => count > 0)) {
      fails.push("(" + entry.notReset + ") the transition branch carries the " + entry.slot +
        " reset " + bodyCounts.join("/") + " times, expected exactly 1 each");
      continue;
    }
    const handlerCounts = countsIn(handler, entry.patterns);
    if (handlerCounts.some((count) => count > 0)) {
      fails.push("(" + entry.outsideBranch + ") the welcome handler carries the " + entry.slot +
        " reset but NOT inside the transition branch - an unconditional reset would also take a " +
        "door, the log ring or an in-progress pass on a same-room reconnect, which the PB-134 " +
        "resume and the PB-135 log merge are meant to keep");
    } else {
      fails.push("(" + entry.notReset + ") the transition branch does not carry the " + entry.slot +
        " reset - the old match's " + entry.slot + " would ride a welcome-delivered room change " +
        "into the re-seated room, where the first click could spend it");
    }
  }

  if (fails.length) throw new Error("PB932_PIN FAIL: " + fails.join("; "));
}