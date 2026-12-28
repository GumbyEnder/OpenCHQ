// PB-458: Previous Message (Manual p.19 l.507): "You can review previous messages on this line by
// pressing Previous Message. The buffer stores about 30 messages."
//
// What this pins, without a browser:
//   (a) the ring: exactly 30 kept, a 31st drops the oldest, a message is kept once (a resync replay
//       is not 30 copies);
//   (b) the LEVEL decides what a step can reach: a sighting is unreachable at level 2, a threat and a
//       serious warning survive it, and level 0 leaves only the lines that were never warnings;
//   (c) the step: back walks one message at a time, forward walks back, and past the newest the bar is
//       LIVE again rather than stuck on the last review;
//   (d) a reviewed line is HELD, not toasted: it must not expire on the acknowledgement timer that
//       PB-137 gave the bar, and holding must cancel a timer a previous toast left pending;
//   (e) the page actually carries the control and feeds the ring from the live log frame only;
//   (f) the FOUR kinds Manual p.19 l.502-504 puts on the bar reach it - a crisis warning, an
//       opponent's typed message, a capture announcement and an air-mission result - and the level
//       gates them at ENTRY (a line the level hides is never kept, so a later level cannot surface it).
//
// CAP: the manual's "about 30" is prose, not a recovered constant (UNVERIFIED); the port uses exactly
// 30 and says so in public/msgbar.mjs.
import { readFileSync } from "node:fs";
import { createFlashLine } from "../../public/flash.mjs";
import {
  MESSAGE_BAR_KEEP,
  barCount,
  currentReview,
  emptyBar,
  isLive,
  pushMessage,
  reviewPosition,
  stepBack,
  stepForward,
} from "../../public/msgbar.mjs";
import { showsLineAt } from "../../public/messagelevel.mjs";
// The four producers are the SERVER's own log builder and the page's own chat path: the arm feeds the
// ring the lines the server really emits rather than strings this leg invented.
import { logLines } from "../../server/log.mjs";

export const name = "pb458_previous_message";

export async function run(ctx) {
  const { fail, base } = ctx;
  // The arm label rides on every failure so the mutant battery can name the arm a mutant broke.
  let arm = "a";
  const expect = (condition, message) => {
    if (!condition) fail("pb458: (" + arm + ") " + message);
  };

  // ---- (a) the ring: 30 kept, oldest dropped, one copy per message, a push goes live -----------
  expect(MESSAGE_BAR_KEEP === 30, "the ring should keep 30 messages, got " + MESSAGE_BAR_KEEP);
  const ring = emptyBar();
  for (let i = 1; i <= 31; i++) pushMessage(ring, { round: 1, text: "line " + i });
  expect(ring.lines.length === 30, "31 pushes should keep 30, got " + ring.lines.length);
  expect(ring.lines[0].text === "line 2", "the oldest should have been dropped, head is " + ring.lines[0].text);
  expect(ring.lines[29].text === "line 31", "the newest should be last, tail is " + ring.lines[29].text);
  expect(isLive(ring), "a push should land the bar back on live");

  const dup = emptyBar();
  expect(pushMessage(dup, { round: 2, text: "captured Tobruk", key: "k1" }) === 1, "a keyed line should be kept once");
  expect(pushMessage(dup, { round: 2, text: "captured Tobruk", key: "k1" }) === 0, "the same key should not be kept twice");
  expect(pushMessage(dup, { round: 2, text: "an untagged line" }) === 1, "an unkeyed line should be kept");
  expect(pushMessage(dup, { round: 2, text: "an untagged line" }) === 0, "the same round+text should not be kept twice");
  expect(pushMessage(dup, { round: 2, text: "   " }) === 0, "an empty line should not be kept");
  expect(dup.lines.length === 2, "the ring should hold 2 lines, got " + dup.lines.length);

  arm = "b";
  // ---- (b) the level decides what a step can reach ---------------------------------------------
  // One of each kind the bar can carry, oldest first: an ack, a sighting, a city threat, a capital
  // threat, another ack. The tags are the server's own vocabulary (messagelevel.mjs).
  const bar = emptyBar();
  pushMessage(bar, { round: 3, text: "order sent" });                                  // 0 untagged
  pushMessage(bar, { round: 3, text: "Enemy sub spotted in the North Atlantic", tag: "spotted" }); // 1
  pushMessage(bar, { round: 4, text: "enemy troops 6 cells from Tobruk", tag: "threat" });         // 2
  pushMessage(bar, { round: 4, text: "enemy troops 3 cells from Paris", tag: "serious" });         // 3
  pushMessage(bar, { round: 5, text: "paid 0.6b from 5 cities" });                     // 4 untagged

  const reach = (level, index) => showsLineAt(level, bar.lines[index].tag);
  expect(reach(3, 1) && !reach(2, 1) && !reach(1, 1) && !reach(0, 1), "a sighting should be level-3 only");
  expect(barCount(bar, 3) === 5, "level 3 should reach all five, got " + barCount(bar, 3));
  expect(barCount(bar, 2) === 4, "level 2 should reach four (no sighting), got " + barCount(bar, 2));
  expect(barCount(bar, 1) === 3, "level 1 should reach three, got " + barCount(bar, 1));
  expect(barCount(bar, 0) === 2, "level 0 should reach the two acks, got " + barCount(bar, 0));

  arm = "c";
  // ---- (c) the step: back, back, forward, and forward past the newest is live --------------------
  const seen = [];
  seen.push((stepBack(bar, 2) || {}).text);
  expect(seen[0] === "paid 0.6b from 5 cities", "the first step back should be the newest, got " + seen[0]);
  expect(reviewPosition(bar, 2).index === 4 && reviewPosition(bar, 2).total === 4,
    "at level 2 the newest is 4 of 4, got " + JSON.stringify(reviewPosition(bar, 2)));
  seen.push((stepBack(bar, 2) || {}).text);
  seen.push((stepBack(bar, 2) || {}).text);
  expect(seen[1] === "enemy troops 3 cells from Paris", "second step should be the capital warning, got " + seen[1]);
  expect(seen[2] === "enemy troops 6 cells from Tobruk", "third step should be the city threat, got " + seen[2]);
  seen.push((stepBack(bar, 2) || {}).text);
  expect(seen[3] === "order sent", "the fourth step should skip the hidden sighting and land on the ack, got " + seen[3]);
  const clamped = stepBack(bar, 2);
  expect(clamped && clamped.text === "order sent", "stepping back at the oldest should stay on the oldest, got " + (clamped && clamped.text));
  expect((currentReview(bar, 2) || {}).text === "order sent", "the review should be the oldest line");

  const fwd = stepForward(bar, 2);
  expect(fwd && fwd.text === "enemy troops 6 cells from Tobruk", "forward should walk back up, got " + (fwd && fwd.text));
  // 0 -> 2 -> 3 -> 4 -> live: four steps, one per line the level still shows above the review.
  let hops = 1;
  while (!isLive(bar) && hops < 10) {
    stepForward(bar, 2);
    hops += 1;
  }
  expect(isLive(bar), "forward past the newest should go live, at=" + bar.at);
  expect(hops === 4, "walking from the oldest to live should take 4 steps, took " + hops);
  expect(stepForward(bar, 2) === null, "forward while live should return nothing");

  // A new message while reviewing: the bar is live again and the new text is the newest line.
  stepBack(bar, 3);
  expect(!isLive(bar), "a step back should leave a review on");
  pushMessage(bar, { round: 6, text: "a new sentence" });
  expect(isLive(bar), "a new message should land the bar back on live");
  expect(bar.lines[bar.lines.length - 1].text === "a new sentence", "the new sentence should be newest");

  // A level change under a review must not leave a hidden line on the bar.
  stepBack(bar, 3);
  const under = stepBack(bar, 3);   // now standing on a line
  expect(under !== null, "the review should stand on a line");
  bar.at = 1;                        // the sighting
  expect(currentReview(bar, 2) === null, "a level-2 review must not show a sighting");
  expect((currentReview(bar, 3) || {}).text === "Enemy sub spotted in the North Atlantic",
    "level 3 should show the same line");

  arm = "d";
  // ---- (d) a reviewed line is held, not toasted -------------------------------------------------
  const timers = [];
  const element = { textContent: "" };
  const line = createFlashLine({
    element,
    ms: 50,
    setTimer: (fn, delay) => {
      const id = { fn, delay, live: true };
      timers.push(id);
      return id;
    },
    clearTimer: (id) => {
      if (id) id.live = false;
    },
  });
  line.say("order sent");
  expect(line.pending(), "say() should arm the acknowledgement timer");
  expect(timers.length === 1 && timers[0].live, "say() should schedule exactly one timer");
  line.hold("Enemy sub spotted in the North Atlantic");
  expect(!line.pending(), "hold() must not leave a timer armed");
  expect(!timers[0].live, "hold() must cancel the timer a toast left pending");
  expect(element.textContent === "Enemy sub spotted in the North Atlantic", "hold() should write the line");
  expect(line.text() === "Enemy sub spotted in the North Atlantic", "text() should read the held line");
  // And a later say() still behaves like a toast: it arms its own timer again after the hold.
  line.say("order sent");
  expect(line.pending(), "say() after a hold should arm the timer again");
  expect(timers.length === 2 && timers[1].live, "say() after a hold should schedule one fresh timer");

  arm = "e";
  // ---- (e) the page carries the control, and only the live frame feeds the ring -----------------
  // Served bytes when the suite has a server; the file itself under run-one-node, which has none.
  const app = base
    ? await (await fetch(base + "/app.js")).text()
    : readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
  for (const call of [
    'prevMsg.id = "prevMsgBtn"',
    'nextMsg.id = "nextMsgBtn"',
    'prevMsg.addEventListener("click", () => stepMessageBar(-1))',
    'nextMsg.addEventListener("click", () => stepMessageBar(1))',
    "stepForward(msgBar, messageLevel)",
    "stepBack(msgBar, messageLevel)",
    "flashLine.hold(line.text)",
    "const msgBar = emptyBar()",
    "const kept = pushMessage(msgBar, entry, MESSAGE_BAR_KEEP, messageLevel)",
    "line.tag || line.bar === true",
  ]) {
    expect(app.includes(call), "app.js does not use " + call);
  }
  // The live log frame feeds the ring; the room-sync replay must not (it would refill 240 lines).
  expect(/message\.op === "log"[\s\S]{0,900}?pushBar\(\{ text: line\.text/.test(app),
    "the live log frame does not feed the message bar");
  expect(!/noteLog\(room\.log\)[\s\S]{0,400}?pushBar\(/.test(app),
    "a room sync must not push into the message bar");

  arm = "f";
  // ---- (f) the four kinds reach the bar; the level gates them at ENTRY --------------------------
  // Manual p.19 l.502-504: the line carries crisis messages, messages typed by the opponent, capture
  // announcements and air-mission results. Three of the four are the SERVER's lines, so the fixture
  // runs the server's own builder and then feeds its output through the page's own predicate
  // (`line.tag || line.bar`). The fourth - a typed message - is the page's `chat` op.
  const match = {
    round: 4,
    era: "1986",
    pieces: [
      { id: "b1", side: "blue", kind: "infantry", x: 10, y: 20 },
      { id: "b2", side: "blue", kind: "aircraft", x: 12, y: 20 },
    ],
    sites: [{ id: "s1", name: "Tobruk", kind: "city", owner: "blue", x: 12, y: 20 }],
  };
  const events = [
    { type: "threat", side: "blue", name: "Tobruk", distance: 3, serious: false, round: 4 },
    { type: "capture", side: "blue", site: "s1", name: "Tobruk", round: 4 },
    { type: "strike", side: "blue", x: 12, y: 20, round: 4 },
    { type: "scramble", side: "blue", x: 12, y: 20, round: 4 },
  ];
  const served = logLines(match, "blue", events, 4);
  const byText = (wanted) => served.find((line) => line.text === wanted) || null;
  const crisis = byText("enemy troops 3 cells from Tobruk");
  const capture = byText("We liberated Tobruk");
  const strike = byText("an aircraft flew a strike");
  const scramble = byText("an aircraft scrambled to intercept");
  expect(crisis && crisis.tag === "threat", "the server should tag the city threat: " + JSON.stringify(served));
  expect(capture && capture.bar === true, "the server should mark the capture announcement for the bar");
  expect(strike && strike.bar === true, "the server should mark the air strike for the bar");
  expect(scramble && scramble.bar === true, "the server should mark the scramble for the bar");

  const fed = emptyBar();
  for (const line of served) {
    if (line.tag || line.bar === true) pushMessage(fed, line, MESSAGE_BAR_KEEP, 3);
  }
  const texts = fed.lines.map((line) => line.text);
  for (const wanted of [
    "enemy troops 3 cells from Tobruk",
    "We liberated Tobruk",
    "an aircraft flew a strike",
    "an aircraft scrambled to intercept",
  ]) {
    expect(texts.includes(wanted), "the bar did not keep the producer's line " + JSON.stringify(wanted) +
      "; ring is " + JSON.stringify(texts));
  }
  // The typed message: the page's chat op hands the entry to sayChat, which speaks through say() -
  // the same pushBar() every page sentence goes through. Both halves are page source, so the arm
  // pins the wiring rather than re-driving a socket it cannot open here.
  // PB-466 moved these two pins' TEXT, not their intent: pushBar now reads pushMessage's verdict into
  // `kept` so a refused ack is still toasted, and say() takes the `noRing` option. Both halves of the
  // wiring this arm grades - sayChat speaks through say(), and say() feeds the bar - are unchanged.
  expect(app.includes('say(side + ": " + entry.text)'), "sayChat does not speak through say()");
  expect(/function say\(text, options\)[\s\S]{0,400}?pushBar\(\{\s*\n?\s*text: String\(text/.test(app),
    "say() does not feed the message bar");

  // The ENTRY gate (PORT DECISION, room 11845): the level decides what may enter the ring, not only
  // what a step may reach. One line per vocabulary, oldest first: untagged, spotted, threat, serious,
  // engaged.
  const kinds = [null, "spotted", "threat", "serious", "engaged"];
  const table = [
    [3, [true, true, true, true, true]],
    [2, [true, false, true, true, false]],
    [1, [true, false, false, true, false]],
    [0, [true, false, false, false, false]],
  ];
  for (const [level, want] of table) {
    const ringLevel = emptyBar();
    const got = kinds.map((tag, index) =>
      pushMessage(ringLevel, { round: 9, text: "k" + index, tag }, MESSAGE_BAR_KEEP, level) === 1);
    expect(JSON.stringify(got) === JSON.stringify(want),
      "level " + level + " should keep " + JSON.stringify(want) + ", kept " + JSON.stringify(got));
  }
  // And it is ENTRY, not review: a warning the level dropped is not in the ring, so raising the
  // level afterwards cannot resurrect it.
  const entry = emptyBar();
  expect(pushMessage(entry, { round: 9, text: "Enemy sub spotted in the North Atlantic", tag: "spotted" },
    MESSAGE_BAR_KEEP, 2) === 0, "a sighting should not enter the ring at level 2");
  expect(entry.lines.length === 0, "the dropped line should not be in the ring, got " + JSON.stringify(entry.lines));
  expect(barCount(entry, 3) === 0, "level 3 must not resurrect a line that never entered");

  console.log(
    "pb458_previous_message: ring 30 (31st drops the oldest), one copy per message, push goes live; " +
      "level 3/2/1/0 reach 5/4/3/2 of five lines; steps " + seen.join(" <- ") +
      "; forward past the newest goes live; a reviewed line is held, not toasted; " +
      "the four producers reach the bar and the level gates them at entry"
  );
}

// PB-1025: wire-class node (census #19953, re-measured at base 3368367). First wire reach
// pb458_previous_message.mjs:41 (base); standalone under _only.mjs at base: ONE_OK at base only because the wire arm is conditional; the declaration pins the standalone verdict to the in-suite one. Class: server-wire.
// Declared at END-OF-FILE on purpose: a line inserted above any checked-in ledger anchor in
// this file would shift the anchor and stale the ledger (the PB-1020 EOF rule). The export is
// inert in-suite - runNodeTests never reads it - so in-suite counts cannot move; standalone,
// _only.mjs routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam) instead
// of the raw wire error.
export const requiresWire = true;
