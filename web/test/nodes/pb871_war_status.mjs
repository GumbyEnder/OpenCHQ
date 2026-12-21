// pb871_war_status — PB-871: the war-status rules of Manual p.31/p.32.
//
// What fails if this node is removed:
//   - the mandatory window stops refusing the press, or the refusal sentence/label drifts
//                                                                  -> A1 red (p.32 War Status)
//   - the press stops ending the peace, or brokenBy/the note drift -> A2 red
//   - a seat stops being able to start the war - including the seat that proposed the
//     peace it would leave (p.31 "either player can start the war") -> A3 red
//   - a proposal or a decline ends the match or enters peace WITHOUT the opponent's
//     consent                                                      -> B1 red (p.32)
//   - an acceptance stops entering the peace, or a truce names a winner
//                                                                  -> B2 red (p.31: a truce is a state)
//   - the server stops carrying the cease-fire tool during the cold war - the seam the
//     page routes around                                            -> B3 red (difference, marked)
//   - the bot's answer flips on a tie, or it starts answering its own offer
//                                                                  -> C2 red (p.32; the bot's answer rule)
//   - a resignation stops ending the match, or credits the resigning side
//                                                                  -> D1/D2 red (p.32)
//
// Sources (manual printed p.31/p.32, verbatim):
//   p.31: "At the start of the 1986 and 2023 scenarios, and at any time during those scenarios
//   that both players agree, peacetime conditions prevail. At the start of the game, this is
//   called the cold war. During a war, it is called a cease-fire." / "Duration: Peace lasts for
//   a pre-set amount of time, depending upon the scenario. A counter in Monitor One tells you
//   how much time remains in mandatory peace; after that, either player can start the war by
//   pressing Begin Hostilities/Cease Fire."
//   p.32: "Enacting this command during peacetime allows you to begin hostilities, but only
//   after the mandatory time has elapsed. Enacting this command during wartime allows you to
//   ask for a cease-fire, or to resign. Your opponent must agree to your proposed cease-fire,
//   or the war continues."
//
// Verify-first (the ticket's survey list, graded before writing):
//   - pb200_ceasefire pins the proposal semantics in full: the per-seat views (yours/canAnswer),
//     one offer at a time, the proposer cannot answer its own offer, the declined offer is off
//     the table, an accepted cease fire ends nothing and names no winner, the peace names the
//     offerer, the re-answer is refused, and the per-seat log sentences. CITED for B's
//     sentence-level rows; B1/B2 below are the consent gate itself - the arms the
//     proposal-ends-the-war and accept-never-enters-peace mutants bite.
//   - pb250_bot_ceasefire pins the bot answering BOTH ways on the real 1986 board (blue 38 /
//     red 17): accept behind, decline ahead, the room loop, the frozen round, the bot keeping
//     its own truce. CITED for C1; C2 below adds the one row pb250 does not reach - the tie.
//   - pb245_peace / pb245_peace_control / pb245b_coldwar pin peace as a state: the cold-war
//     opening, the counter refusing the press and naming the rounds left, the legal press at
//     the counter, the War-panel button gated on canResume and sending resume_war, and the
//     two-human offer/accept/press over real sockets. CITED for A0/A1's control surface and
//     A3's single-press rows; A1 pins the same gate at the function with the label
//     arithmetic, A3 pins the either-side property.
//   - pb507_peaceclock pins the clock: the 7646/19115 seeds, 59.17 units/s at EVERY speed
//     including speed 0, the 63.717 display divisor (2:00.0 / 5:00.0), the held-clock pause,
//     the no-backlog beat, and "never re-arm" after a wartime truce. CITED for A1's numbers
//     and B2's units 0.
//   - pb642_peace_deadline pins the harness deadline arithmetic off the same clock. CITED.
//   - pb199_endgame pins the resignation result: reason "resignation" carries the resigning
//     side, the note sentence, the held clock, ONE log line on both seats, the result surviving
//     a reload, and the "already over" refusal. CITED for D1's sentence/log/persistence rows.
//   - pb414-resign-live (e2e) pins the live resignation in both eras that open differently,
//     the end dead to orders, clock and purse. CITED for D's live rows.
//   - pb416-ceasefire-live (e2e) pins the wartime offer/decline/acceptance from two real
//     seats with a real exchange of fire after the decline. CITED for B's live rows.
//   - pb386-peace-names-firer (e2e) + its battery pin the peace log names. CITED.
//   - pb521_coldwar_bot pins PB-521(a): the bot never presses Begin Hostilities - the cold war
//     ends only on a human press. CITED as context for A3 (a human press is the only start
//     path a bot room has).
//   - pb857 (mandatory peace) and pb860 (capital victory): named in the ticket's survey list,
//     but NO node by either name exists in this tree at 91b5a64e. The work sits on the
//     unmerged pb857-fog-intel-peace (fog/intel under mandatory peace) and
//     pb860-victory-capital-lock (capital-capture victory + match-over lock) branches.
//     Surveyed as absent; there is nothing to cite and nothing to re-pin.
//
// UNVERIFIED against the original, inherited from pb250 and kept marked:
//   - the original AI's cease-fire trigger: the accept rule (the bot accepts only when it
//     holds FEWER cities than the proposer) is a PORT DECISION (bot.mjs botCeasefireAnswer);
//     the original's trigger is UNVERIFIED (AI.md:441). This node pins the port rule as
//     observed - tie included - and does not claim the original answered the same way.
//
// Product behaviour where it differs from the manual - graded here, product unchanged:
//   - p.32 ties the cease-fire ask to WARTIME ("Enacting this command during wartime allows
//     you to ask for a cease-fire"), but the ceasefire tool carries no peace gate: a proposal
//     is legal during the cold war and the acceptance re-enters peace (B3). The page routes
//     peacetime to Begin Hostilities instead (pb245_control arm 5); the server seam is what
//     B3 grades.
//   - p.32 ties resigning to WARTIME, but resignOp carries no peace gate: the cold war can be
//     resigned and the opponent wins (D2). Graded as observed, not changed.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { seedOwners } from "../../server/economy.mjs";
import { openMatch } from "../../server/match.mjs";
import { botCeasefireAnswer, citiesHeld } from "../../server/bot.mjs";
import {
  answerCeasefire, ceasefireOf, useTool,
} from "../../server/late.mjs";
import {
  COLD_WAR_ERAS, NOT_AT_PEACE, PEACE_NOT_ELAPSED, enterPeace, openingPeace,
  peaceBrokenNote, peaceLabel, peaceOf, resumeWar,
} from "../../server/peace.mjs";
import { peaceRules } from "../../server/rules.mjs";

export const name = "pb871_war_status";

const must = (ok, message) => {
  if (!ok) throw new Error(message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(message + ": " + a + " !== " + b);
};

// A 1986 match left at war: the cold war is left the way the page leaves it - the counter spent,
// the press legal (p.31 Duration). Cease fire is a LATE-era tool (late.mjs LATE_ERAS = 1986/2023/
// 9999), so every ceasefire arm below opens in 1986, not 1942.
function atWar1986() {
  const match = openMatch("1986", []);
  seedOwners(match);
  match.peace.units = 0;
  const press = resumeWar(match, "blue", 1);
  must(press && press.ok === true, "fixture: the 1986 cold war could not be left: " + JSON.stringify(press));
  return match;
}

// A minimal hold board for the bot's answer rule: botCeasefireAnswer reads only match.ceasefire
// and citiesHeld(match.sites). The real 1986 board (38/17) is pb250's fixture; the tie below has
// no real-board equivalent (55 cities is odd), so the boundary is graded on counted ground.
function holdBoard(blueHeld, redHeld, by) {
  const sites = [];
  for (let i = 0; i < blueHeld; i += 1) sites.push({ owner: "blue", kind: "city" });
  for (let i = 0; i < redHeld; i += 1) sites.push({ owner: "red", kind: "city" });
  return {
    ceasefire: by ? { by, round: 1, status: "pending", answeredRound: null } : null,
    sites,
  };
}

export async function run(ctx) {
  const { displayUnitsPerSecond } = peaceRules();

  // ---- A — the war-status gate (p.31 Duration, p.32 War Status) --------------------------------
  // A0 — the fixtures: 1986 opens in the cold war nobody proposed; 1942 opens at war. The era
  // list itself is pb245b's (COLD_WAR_ERAS = 1986/2023, p.31 "At the start of the game").
  eq(COLD_WAR_ERAS, ["1986", "2023"], "A0 only 1986 and 2023 open at peace (p.31)");
  const cold = openMatch("1986", []);
  seedOwners(cold);
  must(cold.peace && cold.peace.active === true && cold.peace.coldWar === true && cold.peace.by === null,
    "A0 the 1986 opening is a cold war no seat proposed");
  const atWar = openMatch("1942", []);
  seedOwners(atWar);
  must(!atWar.peace || atWar.peace.active !== true, "A0 the 1942 opening is at war");

  // A1 — refused while the window still holds units, with the counter's own sentence:
  // "The mandatory peace has not elapsed: <M:SS.d> left." (pb245_control arms 1-2 pin the
  // refused press at the control surface; this is the function gate and the label
  // arithmetic, the arm the window mutant bites). The arm ARMS ITS OWN WINDOW: the suite's
  // config deliberately clears mandatoryUnits (run.mjs: rooms deal at war; the window itself
  // is graded against the SHIPPED config by pb507_peaceclock), so the gate is pinned on a
  // match that holds units, not on a config's seed. 7646 is the shipped 1986 seed (PB-507);
  // the label is the product's own arithmetic read back (pb507's numbers: 63.717 -> 2:00.0).
  const gated = openMatch("1986", []);
  seedOwners(gated);
  gated.peace.units = 7646;
  const refused = resumeWar(gated, "blue", 3);
  const left = Number(gated.peace.units);
  const label = peaceLabel(displayUnitsPerSecond > 0 ? left / displayUnitsPerSecond : 0);
  must(refused && typeof refused.error === "string" && refused.error.startsWith(PEACE_NOT_ELAPSED),
    "A1 begin hostilities must be refused while the mandatory window holds units");
  eq(refused.error, PEACE_NOT_ELAPSED + ": " + label + " left.",
    "A1 the refusal is the counter's own sentence");
  eq(refused.remainingUnits, left, "A1 the refusal names the units left");
  eq(refused.remaining, label, "A1 the refusal names the counter");
  must(gated.peace.active === true && gated.peace.brokenBy === null && gated.peace.brokenRound === undefined,
    "A1 a refused press changes nothing");

  // A2 — allowed once it has elapsed: the press ends the peace, brokenBy names the acting side,
  // and the peace_broken event carries the note the other seat reads.
  const spent = openMatch("1986", []);
  seedOwners(spent);
  spent.peace.units = 0;
  const press = resumeWar(spent, "red", 7);
  must(press && press.ok === true, "A2 the spent window must allow the press: " + JSON.stringify(press));
  eq(press.peace.active, false, "A2 the press ends the peace");
  eq(press.peace.brokenBy, "red", "A2 brokenBy names the acting side");
  eq(spent.peace.brokenRound, 7, "A2 the broken round is the press's round");
  eq(press.events.length, 1, "A2 the press emits exactly one event");
  eq(press.events[0].type, "peace_broken", "A2 the event is the peace breaking");
  eq(press.events[0].note, peaceBrokenNote("red"), "A2 the event carries the breaking sentence");

  // A3 — EITHER player can start the war (p.31 "either player can start the war"): the peace
  // names no protector, so the seat that proposed the peace can break it too, and so can the
  // other. pb245_control arm 6 pins one human press over sockets; pb521 pins that the bot
  // never presses - a human press is the only start path. These two arms pin the either-side
  // property at the function.
  for (const [by, breaker] of [["red", "red"], ["red", "blue"]]) {
    const truce = openMatch("1986", []);
    seedOwners(truce);
    enterPeace(truce, by, 4);
    const again = resumeWar(truce, breaker, 9);
    must(again && again.ok === true,
      "A3 the seat that " + (breaker === by ? "proposed the peace" : "did not propose it") +
      " must also be able to start the war: " + JSON.stringify(again));
    eq(again.peace.brokenBy, breaker, "A3 brokenBy names whoever pressed");
  }

  // A4 — the press outside peace, and on a finished match.
  eq(resumeWar(atWar, "blue", 1).error, NOT_AT_PEACE,
    "A4 begin hostilities outside the peace is refused with the war sentence");
  atWar.over = true;
  eq(resumeWar(atWar, "blue", 1).error, "The match is over.",
    "A4 an over match refuses the press");

  // ---- B — the cease fire is a PROPOSAL (p.32) --------------------------------------------------
  // pb200 pins the sentence-level semantics (views, one offer at a time, the self-answer
  // refusal, the declined board, the per-seat log lines, the re-answer refusal). These arms
  // pin the consent gate itself: neither proposal nor decline may end the match or enter the
  // peace, and the acceptance enters a peace with no winner.
  // B1 — a wartime proposal is a proposal: the match stands, the war is on, the decline leaves
  // both seats at war (p.32 "or the war continues").
  const war = atWar1986();
  const offer = useTool(war, "blue", "ceasefire");
  must(offer && offer.ok === true, "B1 the wartime proposal was refused: " + JSON.stringify(offer));
  must(war.over !== true, "B1 the proposal ended the match without an answer: p.32 makes it a proposal");
  must(!war.peace || war.peace.active !== true, "B1 the proposal entered the peace without the opponent's consent");
  const declined = answerCeasefire(war, "red", false);
  must(declined && declined.ok === true, "B1 the decline was refused: " + JSON.stringify(declined));
  eq(ceasefireOf(war, "red").status, "declined", "B1 the declined offer is off the table");
  must(war.over !== true, "B1 a declined cease fire ended the match");
  must(!war.peace || war.peace.active !== true, "B1 the decline entered the peace: the war continues");

  // B2 — the acceptance enters a PEACE with no winner (p.31 "peacetime conditions prevail";
  // a truce is not a victory). pb200 pins resultOf === null; the units-0 window is pb507's
  // "never re-arm".
  const second = useTool(war, "red", "ceasefire");
  must(second && second.ok === true, "B2 the fresh offer after a decline was refused: " + JSON.stringify(second));
  const agreed = answerCeasefire(war, "blue", true);
  must(agreed && agreed.ok === true, "B2 the acceptance was refused: " + JSON.stringify(agreed));
  const view = peaceOf(war);
  must(view && view.active === true, "B2 the acceptance did not enter the peace");
  eq(view.by, "red", "B2 the peace names the offerer, not the answerer");
  eq(view.units, 0, "B2 a wartime truce arms no mandatory window (PB-507 never re-arm)");
  eq(war.over, false, "B2 an accepted cease fire ended the match; p.31 makes it a state");
  eq(war.winner ?? null, null, "B2 a truce named a winner; a truce is not a victory");
  must(answerCeasefire(war, "blue", true).error,
    "B2 the finished offer was answered again");

  // B3 — the seam the page routes around: the ceasefire tool carries NO peace gate, so the
  // proposal is legal during the cold war too, and the acceptance re-enters the peace with no
  // winner. p.32 ties the ask to wartime; the page answers peacetime with Begin Hostilities
  // (pb245_control arm 5). Observed product behaviour, marked - not changed.
  const coldOffer = useTool(cold, "blue", "ceasefire");
  must(coldOffer && coldOffer.ok === true,
    "B3 the cease-fire tool must carry the cold war as well (no peace gate): " + JSON.stringify(coldOffer));
  const coldAgree = answerCeasefire(cold, "red", true);
  must(coldAgree && coldAgree.ok === true, "B3 the cold-war acceptance was refused: " + JSON.stringify(coldAgree));
  const coldView = peaceOf(cold);
  must(coldView && coldView.active === true, "B3 the acceptance did not re-enter the peace");
  eq(coldView.by, "blue", "B3 the re-entered peace names the offerer");
  eq(cold.over, false, "B3 the cold-war acceptance ended the match");

  // ---- C — the computer's answer (p.32; the bot's answer rule is a port decision, marked in the header) ---
  // pb250 pins the room-level loop on the real 1986 board (38/17): accept behind, decline
  // ahead. The function's rule is pinned here, tie included - the strict "fewer" is the row
  // pb250 does not reach, and the one the tie mutant bites.
  const behind = holdBoard(3, 1, "blue");
  eq(citiesHeld(behind, "red") < citiesHeld(behind, "blue"), true, "C1 fixture: red holds fewer");
  eq(botCeasefireAnswer(behind, "red"), true,
    "C1 the bot behind (1 < 3) accepts: pb250's accept direction, pinned at the function");
  const ahead = holdBoard(3, 1, "red");
  eq(citiesHeld(ahead, "blue") > citiesHeld(ahead, "red"), true, "C1 fixture: blue holds more");
  eq(botCeasefireAnswer(ahead, "blue"), false,
    "C1 the bot ahead (3 > 1) declines: pb250's decline direction");
  const tied = holdBoard(2, 2, "blue");
  eq(botCeasefireAnswer(tied, "red"), false,
    "C2 on a tie the bot declines: the rule is strict fewer, not fewer-or-equal");
  eq(botCeasefireAnswer(holdBoard(2, 2, "red"), "red"), false,
    "C2 the bot never answers its own offer");
  eq(botCeasefireAnswer(holdBoard(2, 2, null), "red"), false,
    "C2 the bot answers nothing with no offer on the table");

  // ---- D — resignation ends the war with the OPPONENT as winner (p.32) --------------------------
  // pb199 pins the result sentence, the author, the log line on both seats, the reload
  // persistence and the "already over" refusal; pb414 pins the live leg in both eras. These
  // arms pin the winner attribution through the room itself (the in-process gate, pb250's
  // pattern), which is the row the wrong-side mutant bites.
  const saved = process.env.OPENCHQ_WEB_DATA;
  const dir = mkdtempSync(path.join(tmpdir(), "pb871-war-"));
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();

    const sent = [];
    gate.join("pb871_resign", { send: (message) => sent.push(message), onclose: null });
    const started = gate.handle("pb871_resign", { op: "bot", era: "1942", side: "blue" });
    must(started && !started.error, "D1 fixture: the 1942 bot room was refused: " + JSON.stringify(started));
    const frame = sent.filter((m) => m.op === "room").pop();
    const id = frame && frame.room ? frame.room.id : null;
    must(id, "D1 fixture: the bot room never sent a room frame");
    const res = gate.handle("pb871_resign", { op: "resign" });
    must(res && res.ok === true, "D1 the resignation was refused: " + JSON.stringify(res));
    const room = gate.debugRoom(id);
    eq(room.over, true, "D1 the resignation ended the match");
    eq(room.winner, "red", "D1 the resignation credits the OPPONENT: red wins when blue resigns");
    eq(room.clock, "held", "D1 the clock stops with the result");
    must(/resigned/.test(room.note), "D1 the end sentence names the resignation: " + room.note);
    const again = gate.handle("pb871_resign", { op: "resign" });
    must(again && again.error && /already over/.test(again.error),
      "D1 a second resignation must be refused: " + JSON.stringify(again));

    // D2 — the seam: resignOp carries no peace gate, so the cold war can be resigned too.
    // p.32 ties the command to wartime; observed product behaviour, marked - not changed.
    const coldSent = [];
    gate.join("pb871_coldresign", { send: (message) => coldSent.push(message), onclose: null });
    const coldStart = gate.handle("pb871_coldresign", { op: "bot", era: "1986", side: "red" });
    must(coldStart && !coldStart.error, "D2 fixture: the 1986 bot room was refused: " + JSON.stringify(coldStart));
    const coldFrame = coldSent.filter((m) => m.op === "room").pop();
    const coldId = coldFrame && coldFrame.room ? coldFrame.room.id : null;
    must(coldId, "D2 fixture: the cold-war room never sent a room frame");
    const coldRes = gate.handle("pb871_coldresign", { op: "resign" });
    must(coldRes && coldRes.ok === true, "D2 the cold-war resignation was refused: " + JSON.stringify(coldRes));
    const coldRoom = gate.debugRoom(coldId);
    eq(coldRoom.over, true, "D2 the cold war ends when it is resigned");
    eq(coldRoom.winner, "blue", "D2 the resignation credits the opponent there too");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}