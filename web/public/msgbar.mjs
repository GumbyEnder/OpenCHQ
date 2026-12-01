// PB-458: Previous Message (Manual p.19 l.507): "You can review previous messages on this line by
// pressing Previous Message. The buffer stores about 30 messages."
//
// CAP: "about 30" is prose in the manual, not a recovered constant, so it stays UNVERIFIED. The port
// keeps EXACTLY 30 lines and a 31st drops the oldest; this header is where that decision lives (no
// port note ever goes on a player-facing surface - PB-456).
//
// What the ring holds is what the bar carries: the page's own sentences (an order acked, a refusal,
// a chat line) AND the warnings the server tags (spotted / engaged / threat / serious). Stepping back
// shows only what the CURRENT message level admits, because a level-0 player must not be handed a
// warning the level silenced - messagelevel.mjs owns that rule and this module calls it rather than
// keeping a second copy.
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

// Keep one message. Returns 0 when it was already in the ring (a resync replay) or empty, 1 when it
// was kept. Keeping a message always cancels a review: the bar goes back to live.
export function pushMessage(state, entry, keep = MESSAGE_BAR_KEEP) {
  const text = String((entry && entry.text) || "").trim();
  if (!text) return 0;
  const line = { text, round: Number(entry.round) || 0 };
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
  if (entry.tag) line.tag = String(entry.tag);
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
