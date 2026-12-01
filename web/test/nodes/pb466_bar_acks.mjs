// PB-466 node leg: the ring holds the WAR's messages, not the page's acks.
//
// PM 11872, found in the PB-458 live hand-check: every Message-level click added a line to the ring
// ("Message level 3: ...", count 23 -> 26 -> 27 over four clicks), and "<user> left the match." from
// an earlier session sat in a NEW match's ring. Consequences the PM measured: Prev lands on an ack
// instead of the last warning, and a few level clicks push real warnings out of the 30.
//
// The fix, in two places and pinned here:
//   1. an ack or a notice carries `noRing` at its call site (a level change, a session notice, a
//      presence/room sentence) and msgbar.ringWorthy() refuses it - it still toasts, still reaches
//      the Log, and never becomes a message a step can land on. A page sentence WITHOUT the flag (an
//      order acked, a refusal, a message a seat typed) keeps the ring slot PB-458 accepted, so this
//      card narrows the ring and does not redefine it;
//   2. a new match opens with an EMPTY ring (msgbar.clearBar), and the cursor is live again.
//
// Arms:
//   (a) the refusal is the FLAG, not the wording: the same sentence is kept without `noRing` and
//       refused with it, and a refused line leaves the ring empty and the cursor live;
//   (b) the card's own counting instrument, in node form: four level acks leave the count unchanged
//       and Prev lands on the newest WARNING; and four acks after a full ring evict no warning;
//   (c) a presence sentence ("<name> left the match.") is refused with the flag and kept without it;
//   (d) clearBar empties the ring, drops the review, and a later message still enters;
//   (e) the page wiring: the level ack, the room reason, the session notices carry the flag, a new
//       room calls clearBar(msgBar), and pushBar still TOASTS a refused entry instead of dropping it
//       silently (the early return that would make the ack invisible is gone).
import { readFileSync } from "node:fs";
import {
  MESSAGE_BAR_KEEP,
  barCount,
  clearBar,
  emptyBar,
  isLive,
  pushMessage,
  ringWorthy,
  stepBack,
} from "../../public/msgbar.mjs";

export const name = "pb466_bar_acks";

export async function run(ctx) {
  const { fail } = ctx;
  const arm = (tag) => (condition, message) => {
    if (!condition) fail("pb466: (" + tag + ") " + message);
  };
  const a = arm("a");
  const b = arm("b");
  const c = arm("c");
  const d = arm("d");
  const e = arm("e");
  const app = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");

  // ---- (a) the flag is the refusal -------------------------------------------------------------
  {
    a(ringWorthy({ text: "order sent" }) === true, "a plain page sentence must still be ring-worthy");
    a(ringWorthy({ text: "Message level 2: threats only.", noRing: true }) === false,
      "an ack marked noRing must not be ring-worthy");
    a(ringWorthy({ text: "enemy troops 3 cells from Tobruk", tag: "threat" }) === true,
      "a tagged warning must be ring-worthy");
    a(ringWorthy({ text: "We liberated Tobruk", bar: true }) === true,
      "a marked capture must be ring-worthy");

    const ring = emptyBar();
    a(pushMessage(ring, { round: 4, text: "Message level 2: threats only.", noRing: true }) === 0,
      "pushMessage kept an ack");
    a(ring.lines.length === 0, "the ring took an ack: " + JSON.stringify(ring.lines.map((l) => l.text)));
    a(isLive(ring), "a refused ack moved the cursor");
    a(pushMessage(ring, { round: 4, text: "Message level 2: threats only." }) === 1,
      "the same sentence without the flag must be kept - the flag is the gate, not the wording");
    a(ring.lines.length === 1, "the control sentence did not enter the ring");
  }

  // ---- (b) four level clicks, then Prev ---------------------------------------------------------
  {
    const ring = emptyBar();
    // The live board once held 26 lines; start from a real-sized ring so eviction is observable.
    for (let i = 0; i < 26; i += 1) {
      pushMessage(ring, { round: 20, text: "warning " + i, tag: "threat" });
    }
    b(barCount(ring, 3) === 26, "precondition: the ring should open with 26 lines, got " + barCount(ring, 3));
    for (let level = 3; level >= 0; level -= 1) {
      pushMessage(ring, { round: 20, text: "Message level " + level + ": ack", noRing: true });
    }
    b(ring.lines.length === 26, "four level clicks changed the count: " + ring.lines.length);
    const back = stepBack(ring, 3);
    b(back && /^warning /.test(back.text), "Prev landed on " + JSON.stringify(back && back.text) +
      " - the newest message must be the last real warning");

    // A full ring plus acks: nothing a warning needs is evicted.
    const full = emptyBar();
    for (let i = 0; i < MESSAGE_BAR_KEEP; i += 1) pushMessage(full, { round: 30, text: "line " + i, tag: "threat" });
    for (let i = 0; i < 5; i += 1) pushMessage(full, { round: 30, text: "Message level 0: ack", noRing: true });
    b(full.lines.length === MESSAGE_BAR_KEEP, "the ring lost its shape: " + full.lines.length);
    b(full.lines[0].text === "line 0", "an ack evicted the oldest warning: " + full.lines[0].text);
  }

  // ---- (c) presence / room sentences ------------------------------------------------------------
  {
    const ring = emptyBar();
    c(pushMessage(ring, { round: 0, text: "Shane left the match.", noRing: true }) === 0,
      "a presence sentence entered the ring");
    c(ring.lines.length === 0, "presence reached the ring: " + JSON.stringify(ring.lines.map((l) => l.text)));
    c(pushMessage(ring, { round: 0, text: "Shane left the match." }) === 1,
      "control: an unmarked page sentence must still be kept (PB-458 semantics are not redefined here)");
  }

  // ---- (d) a new match opens empty --------------------------------------------------------------
  {
    const ring = emptyBar();
    pushMessage(ring, { round: 40, text: "the last war ended.", noRing: true });
    pushMessage(ring, { round: 40, text: "enemy troops 2 cells from Tobruk", tag: "serious" });
    pushMessage(ring, { round: 40, text: "We liberated Tobruk", bar: true });
    stepBack(ring, 3);
    d(!isLive(ring), "precondition: the ring should be under review");
    clearBar(ring);
    d(ring.lines.length === 0, "clearBar kept " + ring.lines.length + " line(s)");
    d(isLive(ring), "clearBar left the cursor on a review");
    d(stepBack(ring, 3) === null, "a step in an emptied ring returned a line");
    d(pushMessage(ring, { round: 1, text: "enemy troops 4 cells from Paris", tag: "threat" }) === 1,
      "the ring stopped taking messages after a clear");
    d(ring.lines.length === 1 && isLive(ring), "the first message of the new match did not land live");
  }

  // ---- (e) the page wiring ----------------------------------------------------------------------
  {
    e(/say\("Message level " \+ messageLevel[\s\S]{0,200}?\{ noRing: true \}/.test(app),
      "the level ack in cycleMessageLevel does not carry noRing");
    e(/if \(message\.reason\) say\(message\.reason, \{ noRing: true \}\)/.test(app),
      "a room reason (a presence sentence) reaches the ring");
    e(/The server is restarting[\s\S]{0,200}?\{ noRing: true \}/.test(app),
      "the session notices do not carry noRing");
    e(/clearBar\(msgBar\)/.test(app), "a new room does not clear the ring");
    e(/room\.id !== message\.room\.id[\s\S]{0,400}?clearBar\(msgBar\)/.test(app),
      "the clear is not on the new-room branch");
    // A refused ack must still be SEEN: pushBar keeps the toast and no longer returns early.
    e(/function pushBar\(entry\)[\s\S]{0,600}?const kept = pushMessage\(msgBar, entry, MESSAGE_BAR_KEEP, messageLevel\);\n[\s\S]{0,240}?flashLine\.say\(entry\.text\)/.test(app),
      "pushBar no longer keeps the toast when the ring refuses an entry");
    e(!/if \(!pushMessage\(msgBar, entry, MESSAGE_BAR_KEEP, messageLevel\)\) return 0/.test(app),
      "pushBar still returns before the toast when the ring refuses an entry");
    // The same regression spelled with the local: whatever pushMessage returned, nothing between it
    // and the toast may return. A refused ack that is dropped in silence is the bug PB-466 fixes.
    const gap = /const kept = pushMessage\(msgBar, entry, MESSAGE_BAR_KEEP, messageLevel\);([\s\S]{0,300}?)flashLine\.say\(entry\.text\)/.exec(app);
    e(Boolean(gap), "pushBar's toast is not reachable after the ring decides");
    e(gap && !/\breturn\b/.test(gap[1]), "pushBar returns before toasting when the ring refuses the entry");
  }
}
