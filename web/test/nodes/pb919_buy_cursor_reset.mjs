// PB-919 - the build cursor is match-scoped: the room handler's transition branch must clear it.
//
// The defect (live playtest 91b5a64, 2026-12-22 23:35 ET): the Buy build cursor was left armed in a
// 1942 match, the player clicked Quit, launched a new 1986 match - and the new map opened with the
// OLD match's green legal-cell placement highlights painted before any unit was selected.
//
// Why it happened: `buying` (which unit is on the cursor) and `placement` (the server's legal-cell
// mask) are page state in app.js. The room handler's match-transition branch resets the log, the bar
// and the economy view, and the handler body re-points the selection by id (PB-170) and clears the
// intel pass (PB-400) - but nothing took the build cursor. The quit button only sends {op:"quit"};
// the clearing had to ride the room:null answer, and that branch did not carry it. So the cursor
// survived Quit -> New match, and paintPlacement (render.mjs) painted the stale mask over the new
// board byte for byte.
//
// This pin grades the fix at the source: the transition branch of the room handler must contain
// `buying = null;` and `placement = null;` INSIDE its own braces - not after the branch (an
// unconditional reset would clear a cursor the player armed mid-match on a same-match resync
// frame), and not in another handler. The live leg
// (tests/e2e/pb919-buy-cursor-reset-live.mjs) walks the playtest's exact path and grades the state
// the page holds; this pin keeps the branch itself honest for the node suite.
//
// Failure arms, named for the mutant battery (web/test/mutants/pb919_buy_cursor_reset_mutants.py):
//   (pb919-transition-branch-missing)   the branch condition is not found verbatim in the room handler
//   (pb919-buying-not-reset)            the branch does not clear `buying`, and no reset exists in the handler
//   (pb919-placement-not-reset)         same for `placement`
//   (pb919-buying-reset-outside-branch) the handler clears `buying` but outside the transition branch
//   (pb919-placement-reset-outside-branch) same for `placement`
import { readFileSync } from "node:fs";

export const name = "pb919-buy-cursor-reset";

const APP = new URL("../../public/app.js", import.meta.url);

// The transition branch, stated exactly as the room handler carries it: no room (a quit's room:null
// answer), no room in the frame, or a different room id (a new match or a switch) all transition.
const BRANCH = 'if (!room || !message.room || room.id !== message.room.id) {';

function indexOfOnce(haystack, needle) {
  const first = haystack.indexOf(needle);
  if (first === -1 || haystack.indexOf(needle, first + needle.length) !== -1) return -1;
  return first;
}

// The branch body: from the opening brace to its match, skipping `//` line comments (the body's own
// PB-919 comment carries no braces, and the counter below must not read a comment as code).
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
    throw new Error("PB919_PIN FAIL: (pb919-transition-branch-missing) the room handler is not found verbatim in app.js");
  }
  const nextHandlerAt = src.indexOf('} else if (', handlerAt + '} else if (message.op === "room") {'.length);
  const handler = src.slice(handlerAt, nextHandlerAt === -1 ? src.length : nextHandlerAt);

  const branchAt = indexOfOnce(handler, BRANCH);
  if (branchAt === -1) {
    throw new Error("PB919_PIN FAIL: (pb919-transition-branch-missing) the room handler's transition branch is not the verbatim quit/new/switch condition");
  }
  const openBrace = handler.indexOf("{", branchAt + BRANCH.length - 1);
  const body = branchBody(handler, openBrace);
  if (body === null) {
    throw new Error("PB919_PIN FAIL: (pb919-transition-branch-missing) the transition branch's braces do not close");
  }

  const clears = (needle) => new RegExp("\\b" + needle + " = null\\s*;").test(body);
  const clearsInHandler = (needle) => new RegExp("\\b" + needle + " = null\\s*;").test(handler);
  const countInBody = (needle) => (body.match(new RegExp("\\b" + needle + " = null\\s*;", "g")) || []).length;

  for (const needle of ["buying", "placement"]) {
    const inBody = clears(needle);
    if (inBody && countInBody(needle) !== 1) {
      fails.push("(pb919-" + needle + "-not-reset) the transition branch carries " + needle +
        " = null; " + countInBody(needle) + " times, expected exactly 1");
      continue;
    }
    if (inBody) continue;
    if (clearsInHandler(needle)) {
      fails.push("(pb919-" + needle + "-reset-outside-branch) the room handler clears " + needle +
        " but NOT inside the transition branch - an unconditional reset would clear a cursor the " +
        "player armed mid-match on a same-match resync frame");
    } else {
      fails.push("(pb919-" + needle + "-not-reset) the transition branch does not clear " +
        needle + " - the build cursor would ride Quit -> New match into the next map");
    }
  }

  if (fails.length) throw new Error("PB919_PIN FAIL: " + fails.join("; "));
}