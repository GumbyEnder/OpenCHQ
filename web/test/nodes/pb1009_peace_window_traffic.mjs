// pb1009_peace_window_traffic — PB-1009: the mandatory window moves only with the clock.
//
// Manual p.31 (Duration): "Peace lasts for a pre-set amount of time, depending upon the scenario.
// A counter in Monitor One tells you how much time remains in mandatory peace; after that, either
// player can start the war by pressing Begin Hostilities/Cease Fire."
// Manual p.32 (War Status): "Enacting this command during peacetime allows you to begin hostilities,
// but only after the mandatory time has elapsed. Enacting this command during wartime allows you to
// ask for a cease-fire, or to resign. Your opponent must agree to your proposed cease-fire, or the
// war continues."
//
// THE SEAM (PB-1009 AC1 census). The gate itself is pinned twice over: pb245b AC2 (refused while
// the counter runs, the label, a refused press changes nothing) and unmerged pb871 A1 (the same
// gate at the function, arms its own window). The wartime proposal semantics are pinned by pb200
// and unmerged pb871 B1/B2 (a proposal or a decline ends nothing; an acceptance enters a peace
// with no winner and units 0). The clock mechanics are pb507's (seeds, rate at every speed, the
// display divisor, the held clock, the no-backlog beat, never re-arm). The cold-war door is marked
// by unmerged pb871 B3 as a difference, product unchanged. What NO existing pin grades is the
// window's fate under cease-fire TRAFFIC — the remaining dark seam of the peacetime-to-war
// transition, with zero duplication:
//   A  a proposal during an armed window leaves the window byte-identical, and the board, the
//      match and the counter's readout unmoved (the one-sided traffic announces itself, ends
//      nothing, and spends nothing)
//   B  a decline during an armed window leaves the window byte-identical to what the proposal
//      left (p.32: the war - here the cold war - continues)
//   C  the clock is the ONLY spender: traffic spends nothing, not even the stamp; each running
//      beat spends exactly rate*gap; canResume flips only at zero; the spent window releases
//      the press
//
// MEASURED DEVIATION, reported and deliberately NOT pinned (verify-first; product unchanged):
// p.32 ties the cease-fire ask to wartime, but the tool carries no peace gate (pb871 B3, marked):
// during an armed cold-war window a proposal is legal, and the ACCEPTANCE re-enters peace through
// enterPeace with units: 0 — the remaining mandatory window is destroyed and the p.32 gate opens
// early (two legal presses bypass the mandatory time). Measured at 3ed46f7; the probe and its
// cross-pin darkness measurement are on disk under /mnt/nas/host-ops/openchq/pb1009/. The
// consequence is reported, not asserted here: a guard that pinned it would bless the bypass.
//
// The mandatory length itself is not asserted from the manual - its manual length is not
// established; every arm arms its own window from a config it sets explicitly, the pb245b/pb507
// pattern, so no arm leans on a default a reviewer would have to bless.
//
// Arms fail collected, not thrown: the battery grades the EXACT arm set each mutant reds through
// BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx), pb416's pattern.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openMatch } from "../../server/match.mjs";
import { answerCeasefire, ceasefireOf, useTool } from "../../server/late.mjs";
import { peaceOf, resumeWar, stepPeace } from "../../server/peace.mjs";
import { resultOf } from "../../server/view.mjs";
import { resetRules } from "../../server/rules.mjs";

export const name = "pb1009_peace_window_traffic";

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

// The pb245b pattern: a config the arm sets explicitly, in a throwaway directory, restored after.
function withPeaceConfig(fn, peace) {
  const shipped = JSON.parse(readFileSync(shippedPath, "utf8"));
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb1009-"));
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
  // ---- A: a proposal during an armed window is inert ------------------------------------------
  withPeaceConfig(() => {
    const m = openMatch("1986", []);
    m.clock = "running";
    m.round = 2;
    must("A", m.peace && m.peace.active === true, "A the armed scenario must open at peace");
    eq("A", "the window opens at the config's seed", m.peace.units, 5000);
    const peace0 = JSON.stringify(m.peace);
    const board0 = JSON.stringify(m.sites) + JSON.stringify(m.pieces);

    const prop = useTool(m, "blue", "ceasefire");
    must("A", prop && !prop.error, "A the proposal was refused: " + JSON.stringify(prop && prop.error));
    eq("A", "the proposal announces itself", (prop && prop.events || []).map((e) => e.type), ["ceasefire_proposed"]);
    eq("A", "the proposal's round is the match's round", (prop && prop.events || [])[0] && prop.events[0].round, 2);

    eq("A", "the proposal left the window byte-identical", JSON.stringify(m.peace), peace0);
    eq("A", "the proposal changed the board", JSON.stringify(m.sites) + JSON.stringify(m.pieces), board0);
    eq("A", "the proposal did not end the match", [m.over, m.winner ?? null], [false, null]);

    const read = peaceOf(m);
    eq("A", "the counter still reads as holding the gate", [read.canResume, read.coldWar, read.by, read.brokenBy], [false, true, null, null]);
    eq("A", "the counter still reads the seed", read.units, 5000);
    eq("A", "the counter's readout is unchanged", read.label, "1:40.0");
  }, { mandatoryUnits: { "1986": 5000 }, unitsPerSecond: 50, displayUnitsPerSecond: 50 });

  // ---- B: a decline during an armed window is inert --------------------------------------------
  withPeaceConfig(() => {
    const m = openMatch("1986", []);
    m.clock = "running";
    m.round = 3;
    const prop = useTool(m, "blue", "ceasefire");
    must("B", prop && !prop.error, "B the precondition proposal was refused: " + JSON.stringify(prop && prop.error));
    // The snapshot is taken AFTER the proposal: B grades the DECLINE's effect, whatever the
    // proposal door did on the way in.
    const afterProposal = JSON.stringify(m.peace);

    const decl = answerCeasefire(m, "red", false);
    must("B", decl && !decl.error, "B the decline was refused: " + JSON.stringify(decl && decl.error));
    eq("B", "the decline's verdict", [decl && decl.accepted, (decl && decl.events || []).map((e) => e.type)], [false, ["ceasefire_declined"]]);

    const read = ceasefireOf(m, "red");
    eq("B", "the declined offer is off the table", [read.status, read.answeredRound, read.yours, read.canAnswer], ["declined", 3, false, false]);

    eq("B", "the decline left the window byte-identical", JSON.stringify(m.peace), afterProposal);
    eq("B", "the decline did not end the match", [m.over, resultOf(m)], [false, null]);
  }, { mandatoryUnits: { "1986": 5000 }, unitsPerSecond: 50, displayUnitsPerSecond: 50 });

  // ---- C: the clock is the only spender ---------------------------------------------------------
  withPeaceConfig(() => {
    const m = openMatch("1986", []);
    m.clock = "running";
    m.round = 1;
    eq("C", "the window opens at the config's seed", m.peace.units, 1000);

    // Traffic: a proposal and a decline spend nothing — not a unit, not even the stamp.
    const prop = useTool(m, "blue", "ceasefire");
    must("C", prop && !prop.error, "C the traffic proposal was refused: " + JSON.stringify(prop && prop.error));
    const decl = answerCeasefire(m, "red", false);
    must("C", decl && !decl.error, "C the traffic decline was refused: " + JSON.stringify(decl && decl.error));
    eq("C", "traffic spent no window and not the stamp", [m.peace.units, m.peace.tickedAt], [1000, 0]);

    // The first beat stamps the clock and spends nothing: a window must not lose time to the
    // process that loaded it.
    eq("C", "the first beat spends nothing", stepPeace(m, 1000, true), 0);
    eq("C", "the first beat stamps the clock", m.peace.tickedAt, 1000);

    // Each running beat spends exactly rate*gap: 100 units per 1000 ms, to the unit.
    eq("C", "the second beat spends exactly the rate", stepPeace(m, 2000, true), 100);
    eq("C", "the window tracks the beats", m.peace.units, 900);
    eq("C", "the counter still holds the gate at 900", peaceOf(m).canResume, false);

    let spent = 100;
    for (let t = 3000; t <= 11000; t += 1000) {
      spent += stepPeace(m, t, true);
      if (m.peace.units < 0) {
        armFail("C", "the window went negative at t=" + t);
        break;
      }
    }
    eq("C", "the beats spent the window to the unit", [m.peace.units, spent], [0, 1000]);
    eq("C", "the counter releases the gate only at zero", peaceOf(m).canResume, true);

    // And the press is legal once the CLOCK - never the traffic - spent the window. A mutant
    // that spends at the wrong rate leaves the window unspent here, and the refusal is itself
    // the red: collect it, never deref a refusal.
    const press = resumeWar(m, "blue", 11);
    must("C", press && press.ok === true, "C the spent window must release the press: " + JSON.stringify(press && press.error));
    if (press && press.ok === true) {
      eq("C", "the press breaks the peace", [press.peace.active, press.peace.brokenBy, m.peace.brokenRound], [false, "blue", 11]);
    }
  }, { mandatoryUnits: { "1986": 1000 }, unitsPerSecond: 100, displayUnitsPerSecond: 63.717 });

  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
}