// PB-458: Previous Message (Manual p.19 l.507): "You can review previous messages on this line by
// pressing Previous Message. The buffer stores about 30 messages."
//
// CAP: "about 30" is prose in the manual, not a recovered constant, so it stays UNVERIFIED. The port
// keeps EXACTLY 30 lines and a 31st drops the oldest; this header is where that decision lives (no
// port note ever goes on a player-facing surface - PB-456).
//
// What the ring holds is what the bar carries (Manual p.19 l.502-504): the messages typed by either
// seat, the warnings the server tags (spotted / engaged / threat / serious) and the server's marked
// capture and air-mission lines (web/server/log.mjs sets `bar` on those two, the two kinds the tag
// vocabulary cannot express because no message level hides them).
//
// PB-466: the page's own ACKS AND NOTICES are not messages the line carried. A level ack ("Message
// level 3: ..."), a session notice, a room's "<name> left the match." still toast and still reach the
// Log, but they never enter the ring - PM 11872 measured four level clicks adding three lines,
// pushing real warnings out of the 30, and Prev landing on an ack instead of the last warning.
// They say so at the call site with `noRing`; everything else the page says (an order acked, a
// refusal) keeps the ring slot PB-458 accepted.ringWorthy() is the only place the refusal lives.
//
// THE LEVEL FILTERS AT ENTRY (PORT DECISION, room 11845): pushMessage drops a line the CURRENT level
// would hide, so a silenced warning never enters the ring and a later level change cannot surface it.
// Whether the original filters at entry or at review is UNVERIFIED - Open RE Q: in DOSBox set level
// 0, let a sub be spotted, set level 3, press Previous Message. If the original surfaces it, move the
// gate from pushMessage into shownIndices; the ring keeps every kept line's tag either way.
//
// Review still re-reads showsLineAt, because the level can change between entry and a step: a line
// kept at 3 must not be handed to a player who has since chosen 0.
//
// The cursor is an index into the ring; -1 means LIVE (the bar shows whatever arrives next). A new
// message always lands the bar back on live, which is the original's own behaviour: the line is a
// live surface and reviewing it does not freeze it.
import { showsLineAt } from "./messagelevel.mjs";

export const MESSAGE_BAR_KEEP = 30; // manual "about 30" (UNVERIFIED); the port uses 30

function signature(line) {
  return (Number(line.round) || 0) + "\u0000" + String(line.text);
}

function rebuild(state) {
  state.keys = new Set();
  state.sigs = new Set();
  for (const line of state.lines) {
    if (line.key) state.keys.add(line.key);
    else state.sigs.add(signature(line));
  }
}

export function emptyBar() {
  return { lines: [], keys: new Set(), sigs: new Set(), at: -1 };
}

// PB-466: a new match opens with an empty ring, and a review is live again. The previous war's
// end sentence and its warnings are not this game's messages (PM 11872: "left the match." from an
// earlier session sat in a fresh match's ring).
export function clearBar(state) {
  state.lines = [];
  state.keys = new Set();
  state.sigs = new Set();
  state.at = -1;
  return state;
}

// Keep one message. Returns 0 when the entry is the page's own ack (PB-466: `noRing`), when the
// current message level hides it (entry gate), when it was already in the ring (a resync replay), or
// when it is empty; 1 when it was kept. Keeping a message always cancels a review: the bar goes back
// to live.
// PB-466: one refusal, one place. An entry that carries `noRing` is the page's own ack or notice and
// never becomes a message a step can land on. It is still toasted by the caller.
export function ringWorthy(entry) {
  return !(entry && entry.noRing);
}

export function pushMessage(state, entry, keep = MESSAGE_BAR_KEEP, level = null) {
  const text = String((entry && entry.text) || "").trim();
  if (!text) return 0;
  if (!ringWorthy(entry)) return 0; // PB-466: a level ack or a presence/session notice never enters
  const line = { text, round: Number(entry.round) || 0 };
  if (entry.tag) line.tag = String(entry.tag);
  // The level decides what may ENTER, not only what a step may reach (PORT DECISION, room 11845).
  if (!showsLineAt(level, line.tag)) return 0;
  if (entry.key) {
    const key = String(entry.key);
    if (state.keys.has(key)) return 0;
    line.key = key;
    state.keys.add(key);
  } else {
    const sig = signature(line);
    if (state.sigs.has(sig)) return 0;
    state.sigs.add(sig);
  }
  state.lines.push(line);
  if (state.lines.length > keep) {
    state.lines = state.lines.slice(-keep);
    rebuild(state);
  }
  state.at = -1;
  return 1;
}

// The ring indices the message level shows, oldest first.
export function shownIndices(state, level = null) {
  const out = [];
  for (let i = 0; i < state.lines.length; i++) {
    if (showsLineAt(level, state.lines[i].tag)) out.push(i);
  }
  return out;
}

export function barCount(state, level = null) {
  return shownIndices(state, level).length;
}

export function isLive(state) {
  return state.at === -1;
}

// The line under review, or null when live or when the level no longer shows it.
export function currentReview(state, level = null) {
  if (state.at === -1 || state.at >= state.lines.length) return null;
  const line = state.lines[state.at];
  if (!line || !showsLineAt(level, line.tag)) return null;
  return line;
}

// Where the review stands, 1-based over the lines the level shows, or null when live.
export function reviewPosition(state, level = null) {
  const shown = shownIndices(state, level);
  const at = shown.indexOf(state.at);
  if (at === -1) return null;
  return { index: at + 1, total: shown.length };
}

// Step back one message the level shows. From live that is the newest shown line; at the oldest it
// stays there (PORT DECISION: no wrap - the manual describes a buffer to review, not a carousel).
export function stepBack(state, level = null) {
  const shown = shownIndices(state, level);
  if (!shown.length) return null;
  if (state.at === -1) {
    state.at = shown[shown.length - 1];
    return state.lines[state.at];
  }
  const before = shown.filter((i) => i < state.at);
  if (!before.length) {
    // The reviewed line was dropped from the ring, or this is already the oldest: clamp.
    if (!shown.includes(state.at)) state.at = shown[0];
    return state.lines[state.at];
  }
  state.at = before[before.length - 1];
  return state.lines[state.at];
}

// Step forward one message the level shows; past the newest the bar goes LIVE and this returns null.
export function stepForward(state, level = null) {
  if (state.at === -1) return null;
  const shown = shownIndices(state, level);
  const after = shown.filter((i) => i > state.at);
  if (!after.length) {
    state.at = -1;
    return null;
  }
  state.at = after[0];
  return state.lines[state.at];
}
