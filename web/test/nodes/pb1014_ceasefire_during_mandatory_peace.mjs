// pb1014_ceasefire_during_mandatory_peace — PB-1014: cease-fire TRAFFIC during an armed
// mandatory-peace window, characterized as the code does it TODAY (PM #19843, card queued
// #19809, source report #19794 — the PM has not verified the source; this pin measures the
// tree, not the report).
//
// REMAKE CHARACTERIZATION, NOT APPROVAL. Every arm below is labelled:
//   "remake characterization; deviates from Manual p.32 if (d) succeeds"
// Manual p.31 (Duration): "Peace lasts for a pre-set amount of time, depending upon the scenario.
// A counter in Monitor One tells you how much time remains in mandatory peace; after that, either
// player can start the war by pressing Begin Hostilities/Cease Fire."
// Manual p.32 (War Status): "Enacting this command during peacetime allows you to begin
// hostilities, but only after the mandatory time has elapsed. Enacting this command during wartime
// allows you to ask for a cease-fire, or to resign. Your opponent must agree to your proposed
// cease-fire, or the war continues."
// The measured behaviour deviates from p.32 in arm D: a cease-fire proposed AND ACCEPTED during
// an armed window destroys the remaining window (enterPeace writes units: 0, peace.mjs:209-219,
// the PB-507 "never re-arm" seed) and resumeWar then succeeds at once — two legal presses open
// the p.32 gate before the mandatory time has elapsed. The product fix stays parked under the
// web freeze (like PB-1001); late.mjs and peace.mjs are NOT touched by this card.
//
// Code read at base 2641689 (AC1 citations):
//   propose:  web/server/late.mjs:778-789  useTool "ceasefire" — a proposal, one at a time, NO
//             peace gate of its own; refusals are only the two pending-offer sentences.
//   accept:   web/server/late.mjs:615-644  answerCeasefire — only the OTHER side, only pending;
//             an accept calls enterPeace(match, by, round) at :632 and returns its peace pair.
//   peace:    web/server/peace.mjs:209-219 enterPeace — units: 0 always (armed once at the deal,
//             never re-armed by traffic); :224-247 resumeWar refuses while units > 0 with
//             "The mandatory peace has not elapsed: <label> left." and the remaining pair.
//   era gate: web/server/late.mjs:37,203-207,651-659 — LATE_ERAS = 1986/2023/9999; 1942 reads
//             "ceasefire is not in this era."; toolsForEra (:210) never lists it for 1942.
//
// NON-DUPLICATION (AC1 census): pb1009 grades traffic INERTNESS on the proposal/decline doors and
// the clock as sole spender, and explicitly reports this accept-side consequence WITHOUT pinning
// it ("a guard that pinned it would bless the bypass" — pb1009 header); pb200 grades wartime
// proposal semantics; pb245/pb245b grade the peace STATE and the counter gate on an elapsed or
// untouched window; pb507 grades the clock mechanics and never-re-arm AFTER an elapsed window;
// unmerged pb871 B3 marks the door difference. What no existing pin grades is the FULL accept
// path on a LIVE window: propose -> accept -> window destroyed -> resume succeeds early. That is
// arms B/C/D here; A is the no-traffic control and E the 1942 era absence.
//
// The mandatory length is never asserted from the manual (its manual length is not established):
// every arm arms its own window from a config it sets explicitly, the pb245b/pb507/pb1009
// pattern, so no arm leans on a default a reviewer would have to bless.
//
// Arms fail collected, not thrown: the battery grades the EXACT arm set each mutant reds through
// BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx), pb416's pattern.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openMatch } from "../../server/match.mjs";
import { answerCeasefire, ceasefireOf, toolsForEra, useTool } from "../../server/late.mjs";
import { peaceOf, resumeWar } from "../../server/peace.mjs";
import { resetRules } from "../../server/rules.mjs";

export const name = "pb1014_ceasefire_during_mandatory_peace";

const here = path.dirname(fileURLToPath(import.meta.url));
const shippedPath = path.resolve(here, "..", "..", "..", "config", "game.json");

const failures = [];

function armFail(arm, message) {
  failures.push(arm + ": " + message);
}

function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}

function eq(arm, what, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) armFail(arm, what + ": " + a + " !== " + b);
}

// The pb245b/pb1009 pattern: a config the arm sets explicitly, in a throwaway directory,
// restored after. No arm reads a shipped default it would have to bless.
function withPeaceConfig(fn, peace) {
  const shipped = JSON.parse(readFileSync(shippedPath, "utf8"));
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb1014-"));
  const file = path.join(dir, "game.json");
  shipped.peace = { ...(shipped.peace || {}), ...peace };
  writeFileSync(file, JSON.stringify(shipped, null, 2));
  const before = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = before;
    resetRules();
  }
}

export async function run() {
  const WINDOW = { mandatoryUnits: { "1986": 5000 }, unitsPerSecond: 50, displayUnitsPerSecond: 50 };

  // ---- A: control — during mandatory peace with NO cease-fire traffic, resuming war is refused.
  // Label: remake characterization; deviates from Manual p.32 if (d) succeeds.
  withPeaceConfig(() => {
    const m = openMatch("1986", []);
    m.clock = "running";
    m.round = 2;
    must("A", m.peace && m.peace.active === true, "A the armed scenario must open at peace");
    eq("A", "the window opens at the config's seed", m.peace.units, 5000);

    const press = resumeWar(m, "blue", 2);
    must("A", press && press.error, "A the refused press must carry the counter's sentence: " + JSON.stringify(press));
    eq("A", "the refusal names the gate and the time left", press && press.error, "The mandatory peace has not elapsed: 1:40.0 left.");
    eq("A", "the refusal carries the remaining pair", [press && press.remainingUnits, press && press.remaining], [5000, "1:40.0"]);
    eq("A", "a refused press changes nothing", [m.peace.active, m.peace.units, m.peace.brokenBy ?? null], [true, 5000, null]);
    const read = peaceOf(m);
    eq("A", "the counter still holds the gate", [read.canResume, read.units], [false, 5000]);
  }, WINDOW);

  // ---- B: the propose result during peace. The proposal is legal, announces itself, and leaves
  // the armed window byte-identical. Label: remake characterization; deviates from Manual p.32
  // if (d) succeeds.
  withPeaceConfig(() => {
    const m = openMatch("1986", []);
    m.clock = "running";
    m.round = 3;
    const peace0 = JSON.stringify(m.peace);

    const prop = useTool(m, "blue", "ceasefire");
    must("B", prop && !prop.error, "B the proposal was refused: " + JSON.stringify(prop && prop.error));
    eq("B", "the proposal announces itself", (prop && prop.events || []).map((e) => e.type), ["ceasefire_proposed"]);
    eq("B", "the proposal's note is the code's own sentence", (prop && prop.events || [])[0] && prop.events[0].note,
      "Cease fire proposed. Your opponent must agree; until they do, the war continues.");
    eq("B", "the proposal's round is the match's round", (prop && prop.events || [])[0] && prop.events[0].round, 3);
    eq("B", "the proposal left the armed window byte-identical", JSON.stringify(m.peace), peace0);

    const mine = ceasefireOf(m, "blue");
    const theirs = ceasefireOf(m, "red");
    // Null-safe reads: if the proposal door is gated (a mutant, or a future product fix), the
    // must above already collected B and these must collect, not crash - a crash carries no arm
    // prefix, so the battery's exact arm set would come back empty (measured: M-1 on first cut).
    eq("B", "the proposer waits", [mine && mine.status, mine && mine.yours, mine && mine.canAnswer], ["pending", true, false]);
    eq("B", "the other side answers", [theirs && theirs.status, theirs && theirs.yours, theirs && theirs.canAnswer], ["pending", false, true]);
  }, WINDOW);

  // ---- C: the accept result and the remaining window afterwards. The acceptance ENTERS PEACE
  // with units: 0 — the armed 5000-unit window is destroyed by the traffic, not by the clock.
  // Label: remake characterization; deviates from Manual p.32 if (d) succeeds.
  withPeaceConfig(() => {
    const m = openMatch("1986", []);
    m.clock = "running";
    m.round = 4;
    eq("C", "the precondition window is armed", m.peace.units, 5000);

    const prop = useTool(m, "blue", "ceasefire");
    must("C", prop && !prop.error, "C the precondition proposal was refused: " + JSON.stringify(prop && prop.error));

    const acc = answerCeasefire(m, "red", true);
    must("C", acc && !acc.error, "C the acceptance was refused: " + JSON.stringify(acc && acc.error));
    eq("C", "the acceptance's verdict", [acc && acc.accepted, (acc && acc.events || []).map((e) => e.type)], [true, ["ceasefire_accepted"]]);
    eq("C", "the acceptance's note is the code's own sentence", (acc && acc.events || [])[0] && acc.events[0].note,
      "Cease fire accepted. The war is at peace.");
    // The measured consequence: the returned peace pair carries the acceptance round and ZERO
    // units — the remaining mandatory window (5000, 1:40.0) is gone the moment the offer is
    // accepted. p.31 puts the pre-set length on the peace; this is what the tree does to it.
    eq("C", "the acceptance returns the peace pair", acc && acc.peace, { active: true, since: 4, units: 0 });
    eq("C", "the window after the acceptance", m.peace.units, 0);
    const read = peaceOf(m);
    // enterPeace REPLACES the match.peace object, so the coldWar flag the scenario opened with is
    // gone: the counter now reads a cease-fire (by: blue), not the cold war. Measured, labelled.
    eq("C", "the counter now reads as releasable", [read.canResume, read.units, read.coldWar, read.by], [true, 0, false, "blue"]);
    eq("C", "the acceptance did not end the match", [m.over, m.winner ?? null], [false, null]);
  }, WINDOW);

  // ---- D: resumeWar after the accept. It SUCCEEDS at once, before the mandatory time has
  // elapsed — the p.32 deviation, labelled, not blessed. Label: remake characterization;
  // deviates from Manual p.32 if (d) succeeds.
  withPeaceConfig(() => {
    const m = openMatch("1986", []);
    m.clock = "running";
    m.round = 5;
    const prop = useTool(m, "blue", "ceasefire");
    must("D", prop && !prop.error, "D the precondition proposal was refused: " + JSON.stringify(prop && prop.error));
    const acc = answerCeasefire(m, "red", true);
    must("D", acc && !acc.error, "D the precondition acceptance was refused: " + JSON.stringify(acc && acc.error));

    const press = resumeWar(m, "red", 5);
    must("D", press && press.ok === true, "D the press after the accept was refused: " + JSON.stringify(press && press.error));
    if (press && press.ok === true) {
      eq("D", "the press breaks the peace at the accepting seat's turn", [press.peace.active, press.peace.brokenBy], [false, "red"]);
      eq("D", "the broken round is the press's round", m.peace.brokenRound, 5);
      eq("D", "the break carries the code's own sentence", (press.events || []).map((e) => [e.type, e.note]),
        [["peace_broken", "Red has broken the peace: the war is on again."]]);
    }
  }, WINDOW);

  // ---- E: 1942 has no cease-fire tool. The era gate refuses the hand-made POST and the bar
  // never shows the button. Label: remake characterization; deviates from Manual p.32 if (d)
  // succeeds.
  {
    const m = openMatch("1942", []);
    m.clock = "running";
    m.round = 1;
    eq("E", "1942 opens at war, no window", m.peace, null);
    eq("E", "the 1942 bar never lists the tool", toolsForEra("1942").includes("ceasefire"), false);
    eq("E", "the 1986 bar does list it", toolsForEra("1986").includes("ceasefire"), true);

    const prop = useTool(m, "blue", "ceasefire");
    must("E", prop && prop.error, "E the hand-made proposal must be refused by the era gate: " + JSON.stringify(prop));
    eq("E", "the era gate's own sentence", prop && prop.error, "ceasefire is not in this era.");
    eq("E", "the refusal proposed nothing", m.ceasefire ?? null, null);

    const acc = answerCeasefire(m, "red", true);
    must("E", acc && acc.error, "E an answer with nothing on the table must be refused: " + JSON.stringify(acc));
    eq("E", "the empty-table sentence", acc && acc.error, "There is no cease fire on the table.");
  }

  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
}