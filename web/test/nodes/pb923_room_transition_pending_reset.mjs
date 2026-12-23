// PB-923 - the command doors are match-scoped: the room handler's transition branch must disarm
// pendingTool, pendingLoad and pendingMission inside its own braces.
//
// The defect (PB-919's third open disclosure, verified by this card): the room handler's
// match-transition branch resets the log, the bar, the economy view, the build cursor (PB-919) and
// re-points the selection (PB-170) - but nothing took the three command doors. `pendingTool` (the
// aid/nuke picker, PB-226), `pendingMission` (the strike/transfer/bomb/drop door, PB-193) and
// `pendingLoad` (the armed loader pick, PB-296a) all survive a Quit or a room-switch, and the new
// match's FIRST board click spends the old match's command: the click path takes an armed tool
// before anything else and is spent either way (app.js, the PB-226 block), and an armed mission
// door owns the first air click the same way. clearCommand - the disarm an Escape or an accepted
// order performs in-match - takes all three; a transition ends the match, so it must take them too.
//
// This pin grades the fix at the source: the transition branch of the room handler must contain
// `pendingTool = null;`, `pendingLoad = null;` and `pendingMission = nextDoorMode(pendingMission,
// "cleared");` INSIDE its own braces - not after the branch (an unconditional disarm would clear a
// door the player armed mid-match on a same-match resync frame), and not in another handler. The
// live leg (tests/e2e/pb923-pending-command-reset-live.mjs) walks the Quit -> New path and grades
// the state the page holds plus the wire; this pin keeps the branch itself honest for the node suite.
//
// Failure arms, named for the mutant battery (web/test/mutants/pb923_room_transition_pending_reset_mutants.py):
//   (pb923-transition-branch-missing)          the branch condition is not found verbatim in the room handler
//   (pb923-pending-tool-not-reset)             the branch does not disarm `pendingTool`, and no disarm exists in the handler
//   (pb923-pending-tool-reset-outside-branch)  the handler disarms `pendingTool` but outside the transition branch
//   (pb923-pending-load-not-reset)             same pair for `pendingLoad`
//   (pb923-pending-load-reset-outside-branch)
//   (pb923-pending-mission-not-reset)          same pair for `pendingMission` (the door's own producer)
//   (pb923-pending-mission-reset-outside-branch)
import { readFileSync } from "node:fs";

export const name = "pb923-room-transition-pending-reset";

const APP = new URL("../../public/app.js", import.meta.url);

// The transition branch, stated exactly as the room handler carries it: no room (a quit's room:null
// answer), no room in the frame, or a different room id (a new match or a switch) all transition.
const BRANCH = 'if (!room || !message.room || room.id !== message.room.id) {';

// The three doors, each with the pattern that marks its disarm. pendingTool and pendingLoad are
// cleared to null; pendingMission returns to its declared default through the door's own producer
// (nextDoorMode with the "cleared" outcome), never by a bare assignment - the same shape
// clearCommand carries.
const SLOTS = [
  { slot: "pendingTool", pattern: () => /\bpendingTool = null\s*;/ },
  { slot: "pendingLoad", pattern: () => /\bpendingLoad = null\s*;/ },
  { slot: "pendingMission", pattern: () => /nextDoorMode\(pendingMission, "cleared"\)/ },
];

function kebab(slot) {
  return slot.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
}

function indexOfOnce(haystack, needle) {
  const first = haystack.indexOf(needle);
  if (first === -1 || haystack.indexOf(needle, first + needle.length) !== -1) return -1;
  return first;
}

// The branch body: from the opening brace to its match, skipping `//` line comments (the body's own
// comments carry no braces, and the counter below must not read a comment as code).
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

export async function run() {
  const src = readFileSync(APP, "utf8");
  const fails = [];

  const handlerAt = indexOfOnce(src, '} else if (message.op === "room") {');
  if (handlerAt === -1) {
    throw new Error("PB923_PIN FAIL: (pb923-transition-branch-missing) the room handler is not found verbatim in app.js");
  }
  const nextHandlerAt = src.indexOf('} else if (', handlerAt + '} else if (message.op === "room") {'.length);
  const handler = src.slice(handlerAt, nextHandlerAt === -1 ? src.length : nextHandlerAt);

  const branchAt = indexOfOnce(handler, BRANCH);
  if (branchAt === -1) {
    throw new Error("PB923_PIN FAIL: (pb923-transition-branch-missing) the room handler's transition branch is not the verbatim quit/new/switch condition");
  }
  const openBrace = handler.indexOf("{", branchAt + BRANCH.length - 1);
  const body = branchBody(handler, openBrace);
  if (body === null) {
    throw new Error("PB923_PIN FAIL: (pb923-transition-branch-missing) the transition branch's braces do not close");
  }

  for (const entry of SLOTS) {
    const tag = kebab(entry.slot);
    const pattern = entry.pattern();
    const inBody = pattern.test(body);
    const countInBody = (body.match(new RegExp(pattern.source, "g")) || []).length;
    if (inBody && countInBody !== 1) {
      fails.push("(pb923-" + tag + "-not-reset) the transition branch carries the disarm of " +
        entry.slot + " " + countInBody + " times, expected exactly 1");
      continue;
    }
    if (inBody) continue;
    if (pattern.test(handler)) {
      fails.push("(pb923-" + tag + "-reset-outside-branch) the room handler disarms " + entry.slot +
        " but NOT inside the transition branch - an unconditional disarm would clear a door the " +
        "player armed mid-match on a same-match resync frame");
    } else {
      fails.push("(pb923-" + tag + "-not-reset) the transition branch does not disarm " + entry.slot +
        " - the door would ride Quit -> New match and the new map's first click would spend it");
    }
  }

  if (fails.length) throw new Error("PB923_PIN FAIL: " + fails.join("; "));
}