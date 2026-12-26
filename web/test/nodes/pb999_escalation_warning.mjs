// PB-999: the ESCALATION WARNING rung in web/server/late.mjs - the warning gate's floor, the
// warning note's live text, and the kit briefing's escalation readout.
//
// Manual p.30 (Nuclear Warfare -> Nuclear Winter), verified against the 70-page edition
// (/mnt/nas/Projects/Command HQ/Manual.pdf, pdftotext -f 30 -l 30): "a warning sign appears with
// the dropping of each nuke" - the warning is a FLOOR drawn on every detonation from the
// threshold, not a single rung. The archive agrees: FUN_1eb5_0eae decompiled.c 12198-12199 draws
// the warning sprite when 4 < count - every detonation past the fourth. The port's
// `detonated >= warnFrom()` is that floor (late.mjs, the nuke tool block); the warning note
// carries the live count and the winter rung; and the briefing's countText carries the same state
// to the player before the launch: "Detonations so far: N. From 5 the sky is warned; from 10 each
// launch can end the war for both sides."
//
// Census (AC1, measured - the seam was chosen by grep, not by impression: ZERO test references to
// the warning NOTE's sentence, ZERO to the briefing's countText, and no battery mutates the
// gate's comparison). The nuclear domain is densely pinned: pb156 the lead gate, the 5th-
// detonation warning EVENT (field + log line) and the draw order; pb230/pb376/pb537 the strike
// geometry and effects; pb233_winter_source the config sourcing of warnFrom/winterFrom AT THE
// GATES; pb594/pb618 the winter formula and terminal behaviour; pb514/pb516 the capital shield
// and refusal order; pb555/pb562/pb233_attitude/pb233_switch/pb563/pb384/pb546/pb568 the
// aftermath; late_kit_visible/pb244 the kit prose (disc, shield, limit, wasteland, home country -
// none of them the escalation count). Unmerged domain siblings, cited per #19219(3)/#19544:
//   pb968-nuclear-satellite-warfare-guard @ b1d45ae - owns the WINTER TERMINAL branch (late.mjs
//     `detonated >= winterFrom()` roll/over/event); NOT re-graded here.
//   pb982-nuclear-weapons-killer-satellites-strategic-strikes-escalation-guard @ 5b2bbd4 - owns
//     the satellite over-order doors; out of domain.
//   pb951-air-strategic-weapons-guard @ e3e9b23 - the bomb-unready clamp; adjacent, not nuclear.
//   pb990-air-power... @ 0da8d64 and pb998-air-operations... @ 62b14fb - air/bombing/interception
//     adjacency (PB-998's missionTargetKind seam); no overlap with the warning rung.
// pb916_nuke_guards_mutants.py (merged) M-2 anchors the SAME gate line at a DIFFERENT defect
// (threshold + 1: "the warning waits one detonation longer"); M-1 here changes the comparison to
// a single rung and M-4 opens the floor - three defects on one line, measured disjoint by the
// probe below.
//
// MEASURED DARKNESS (this card's probe, log /mnt/nas/host-ops/openchq/pb999/corroboration.txt):
// six mutants x the 31 runnable pins that import late.mjs and reference nuke or kitBriefing (3
// baseline-red environmental, named in the log: the _nuke_default helper, and pb200/pb235 which
// need the suite ctx that _only.mjs does not pass). M-2 (note count stale), M-3 (note winter
// literal), M-5 (briefing count frozen) and M-6 (briefing thresholds literal) produced ZERO new
// reactions: the note's live text and the briefing's escalation readout are graded nowhere else.
// M-1 (single-rung floor) and M-4 (always-open floor) each produced ONE new reaction,
// pb233_winter_source - corroboration, not darkness: its c(iii) lowered-threshold arm reads the
// warning line as an acceptable emission at the config winter threshold (seed-dependent under
// M-1), and its c(iv) grades the config floor at 6/7, which M-4 reddens. The floor's
// MULTI-detonation repetition and both text surfaces stay dark: pb156 grades the warning EVENT at
// 5, pb233 the gates' config sourcing, and neither reads the note, the repetition, or the
// briefing count. late.mjs md5 02d2e28dcaea0390da63a4eb2ba82ec2 pre==restored on every mutant.
//
// Six arms, each driving real useTool launches off pb156's seeded 1986 fixture (capitals at the
// far corners, target (100,100) foreign ground, no piece or site under the blast so the sweep and
// switch legs stay out of the way; below the winter threshold a launch takes no draw, so every
// arm is deterministic):
//   (pb999-warning-at-the-threshold)        the 5th detonation warns; the note names count and winter rung
//   (pb999-warning-repeats-from-the-floor)  the 6th, 7th and 8th each warn; the 8th note names 8
//   (pb999-below-the-floor-silent)          the 4th detonation is silent - the floor is a floor
//   (pb999-briefing-carries-the-count)      after three launches the kit reads "Detonations so far: 3"
//   (pb999-briefing-thresholds-read-config) warnFrom 7 / winterFrom 12 move the briefing's numbers
//   (pb999-warning-note-reads-config)       winterFrom 12 moves the note's winter rung
//
// What breaks if this node is removed: the warning becomes a single rung nobody sees again, the
// note freezes or hardcodes its numbers, or the briefing stops telling the player how close the
// sky is - and no existing arm would say so.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { kitBriefing, useTool } from "../../server/late.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { detonatedCount } from "../../server/nukes.mjs";

export const name = "pb999_escalation_warning";

const TARGET = { x: 100, y: 100 };

function fail(message) {
  throw new Error(message);
}

function eq(what, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(what + ": " + a + " !== " + b);
}

function must(ok, what) {
  if (!ok) fail(what);
}

// pb156's fixture: 1986, both capitals parked at the far corners in fake countries, so a launch
// at (100,100) is never "home ground" and the exclusion guard does not decide this test.
function match(extra = {}) {
  const sites = [
    { id: 1, kind: "capital", name: "Corner Blue", x: 0, y: 0, owner: "blue", country_id: 900 },
    { id: 2, kind: "capital", name: "Corner Red", x: 300, y: 135, owner: "red", country_id: 901 },
  ];
  return {
    era: "1986",
    round: 6,
    capitalSeed: 11,
    sides: { blue: { cash: 50000 }, red: { cash: 50000 } },
    pieces: [],
    sites,
    capitalSet: {
      era: "1986",
      source: "fixture",
      list: [
        { siteId: 1, name: "Corner Blue", x: 0, y: 0, owner: "blue" },
        { siteId: 2, name: "Corner Red", x: 300, y: 135, owner: "red" },
      ],
      missing: [],
    },
    capitals: { blue: { x: 0, y: 0 }, red: { x: 300, y: 135 } },
    ...extra,
  };
}

function withNukes(patch = {}) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: true, ...patch };
  const dir = mkdtempSync(path.join(tmpdir(), "pb999-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(custom, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  return () => {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
    rmSync(dir, { recursive: true, force: true });
  };
}

function fire(m, side) {
  return useTool(m, side, "nuke", TARGET);
}

function fireOk(m, side, what) {
  const result = fire(m, side);
  if (result.error) fail(what + " was refused: " + result.error);
  return result;
}

function warningsOf(result) {
  return (result.events || []).filter((event) => event && event.type === "nuke_warning");
}

function nukeRow(m, side) {
  const kit = kitBriefing(m, side);
  const nuke = kit.find((entry) => entry && entry.name === "nuke");
  must(nuke, "the kit has no nuke row");
  return nuke;
}

export async function run() {
  const failures = [];
  function arm(id, fn) {
    try {
      fn();
    } catch (err) {
      failures.push("(" + id + ") " + (err && err.message ? err.message : String(err)));
    }
  }

  // (a) the threshold rung: the 5th detonation warns, and the note carries the live count and the
  // winter rung - the manual's "a warning sign appears with the dropping of each nuke" (p.30).
  arm("pb999-warning-at-the-threshold", () => {
    const restore = withNukes();
    try {
      const m = match();
      fireOk(m, "blue", "blue's first");
      fireOk(m, "blue", "blue's second");
      fireOk(m, "blue", "blue's third");
      fireOk(m, "red", "red's answer");
      const fifth = fireOk(m, "blue", "blue's fourth (the fifth detonation)");
      eq("five launches are five detonations", detonatedCount(m), 5);
      const warned = warningsOf(fifth);
      must(warned.length === 1, "the fifth detonation raised no warning: " + JSON.stringify(fifth.events));
      eq("the note names the count and the winter rung", warned[0].note,
        "5 detonations. Nuclear winter can end the war from 10.");
    } finally {
      restore();
    }
  });

  // (b) the FLOOR: the warning is not a single rung. Every detonation from warnFrom warns, and
  // the note rides the live count (exe: the sprite is drawn when 4 < count, 12198-12199).
  arm("pb999-warning-repeats-from-the-floor", () => {
    const restore = withNukes();
    try {
      const m = match();
      const results = [];
      for (const side of ["blue", "blue", "blue", "red", "blue", "red", "blue", "red"]) {
        results.push(fireOk(m, side, side + " launch"));
      }
      eq("eight launches are eight detonations", detonatedCount(m), 8);
      for (const [index, result] of results.slice(5).entries()) {
        const warned = warningsOf(result);
        must(warned.length === 1,
          "detonation " + (index + 6) + " raised no warning: " + JSON.stringify(result.events));
      }
      eq("the eighth note names eight", warningsOf(results[7])[0].note,
        "8 detonations. Nuclear winter can end the war from 10.");
    } finally {
      restore();
    }
  });

  // (c) below the floor the sky is quiet: the 4th detonation raises nothing.
  arm("pb999-below-the-floor-silent", () => {
    const restore = withNukes();
    try {
      const m = match();
      fireOk(m, "blue", "blue's first");
      fireOk(m, "blue", "blue's second");
      fireOk(m, "blue", "blue's third");
      const fourth = fireOk(m, "red", "red's answer");
      eq("four detonations are four detonations", detonatedCount(m), 4);
      eq("the fourth detonation raises no warning", warningsOf(fourth).length, 0);
    } finally {
      restore();
    }
  });

  // (d) the briefing carries the live count: after three launches the kit says so.
  arm("pb999-briefing-carries-the-count", () => {
    const restore = withNukes();
    try {
      const m = match();
      fireOk(m, "blue", "blue's first");
      fireOk(m, "blue", "blue's second");
      fireOk(m, "blue", "blue's third");
      const nuke = nukeRow(m, "blue");
      must(nuke.text.includes(
        "Detonations so far: 3. From 5 the sky is warned; from 10 each launch can end the war for both sides."),
        "the briefing does not carry the live count: " + nuke.text);
    } finally {
      restore();
    }
  });

  // (e) the briefing's thresholds read config, not literals.
  arm("pb999-briefing-thresholds-read-config", () => {
    const restore = withNukes({ warnFrom: 7, winterFrom: 12 });
    try {
      eq("the config under test is the patched one", rules().nukes.warnFrom, 7);
      const m = match({ nukes: { detonated: 3 } });
      const nuke = nukeRow(m, "blue");
      must(nuke.text.includes(
        "From 7 the sky is warned; from 12 each launch can end the war for both sides"),
        "the briefing's thresholds do not read config: " + nuke.text);
    } finally {
      restore();
    }
  });

  // (f) the note's winter rung reads config: at warnFrom 7 / winterFrom 12 the seventh detonation
  // warns, and the note names 12.
  arm("pb999-warning-note-reads-config", () => {
    const restore = withNukes({ warnFrom: 7, winterFrom: 12 });
    try {
      const m = match();
      let seventh = null;
      for (const [index, side] of ["blue", "blue", "blue", "red", "red", "red", "blue"].entries()) {
        const result = fireOk(m, side, side + " launch");
        if (index === 6) seventh = result;
      }
      eq("seven launches are seven detonations", detonatedCount(m), 7);
      const warned = warningsOf(seventh);
      must(warned.length === 1, "the seventh detonation raised no warning: " + JSON.stringify(seventh.events));
      must(warned[0].note.includes("Nuclear winter can end the war from 12."),
        "the note's winter rung is not the config's: " + warned[0].note);
    } finally {
      restore();
    }
  });

  if (failures.length) {
    throw new Error("pb999 red arms: " + failures.join(" | "));
  }
}