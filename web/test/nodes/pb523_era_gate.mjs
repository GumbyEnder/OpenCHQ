// Node test: PB-523 - in an era that does not field the nuke (1942), a hand-made tool=nuke POST is
// refused with the archive's own sentence ("A nuke is refused.", NUKE_NOTE), above every aim test,
// and nothing is spent.
//
// The port's only guard on this door was the era sentence ("nuke is not in this era."). That is the
// wrong sentence for a nuke and, worse, it is the wrong rule to lean on: nukes.enabled is a global
// config key, so on a tree where the era gate is short-circuited the same POST walks straight into
// nukeTarget and nukeStrike and fires a 1942 missile. The gate is the rule; the sentence is what the
// player reads.
//
// Arms (each failure names its own letter):
//   (a) 1942, tool=nuke at well-formed and malformed targets alike -> NUKE_NOTE, and the purse, the
//       fired count, the lead and the detonation count are all untouched.
//   (b) 1986, the same call on a legal cell -> it fires (so the sentence is era-scoped, not global,
//       and arm (a) is not passing because the nuke is broken everywhere).
//   (c) 1942, tool=intel -> still "intel is not in this era.": the nuke's sentence is the only one
//       that moved.
//
// Mutant battery: web/test/mutants/pb523_era_gate_mutants.py
//   (M-1 restores the generic era sentence -> reds a; M-2 drops the gate -> reds a with a spent
//   purse, which is the hazard this card exists to close.)
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { NUKE_NOTE, launchEdge, useTool } from "../../server/late.mjs";
import { nukeState } from "../../server/nukes.mjs";
import { nukeTarget, shieldedCapital } from "../../server/nukestrike.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb523_era_gate";

function fail(message) {
  throw new Error("pb523: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) fail("(" + label + ") expected " + e + ", got " + a);
}

function fixture(era) {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  return match;
}

// Everything a refused order must leave untouched, read through the same accessors the product uses.
function snapshot(match) {
  const late = (match.late && match.late.launched) || {};
  return {
    blue: Number(match.sides.blue.cash),
    red: Number(match.sides.red.cash),
    fired: Number((late.blue && late.blue.fired) || 0),
    edge: launchEdge(match, "blue"),
    detonated: Number((nukeState(match) || {}).detonated || 0),
    pieces: (match.pieces || []).length,
    wasteland: Array.isArray(match.wasteland) ? match.wasteland.length : 0,
  };
}

// A cell nukeTarget would accept on 1986, scanned from the same resolved set the rule reads.
function legalCell(match) {
  for (let y = 3; y < 133; y += 1) {
    for (let x = 3; x < 317; x += 1) {
      const cell = { x, y };
      if (shieldedCapital(match, cell)) continue;
      if (nukeTarget(match, "blue", cell).ok) return cell;
    }
  }
  return null;
}

export async function run() {
  // With the config nuke disarmed every arm below would be vacuous: an off nuke refuses for the
  // other reason and the era gate is never what is being graded.
  assertShippedNukesArmed();

  // --- (a) 1942: the era gate refuses with the nuke's own sentence, and costs 0 ------------------
  {
    const match = fixture("1942");
    // The targets a hand-made POST can carry: sane cells, an off-map row, a non-integer, and none.
    const targets = [
      { x: 100, y: 70 }, { x: 3, y: 3 }, { x: 316, y: 135 },
      { x: 5, y: 200 }, { x: "a", y: 4 }, { x: 5.5, y: 9 }, undefined,
    ];
    for (const target of targets) {
      const before = snapshot(match);
      const refused = useTool(match, "blue", "nuke", target);
      eq("a", refused.error, NUKE_NOTE);
      eq("a", snapshot(match), before);
      // The old sentence must not survive anywhere on this path, in the error or as a suffix.
      must("a", !/not in this era/.test(String(refused.error || "")),
        "the generic era sentence came back for a nuke: " + JSON.stringify(refused.error));
    }
  }

  // --- (b) 1986: the same call fires, so (a) is the era gate and not a dead nuke -----------------
  {
    const match = fixture("1986");
    const cell = legalCell(match);
    must("b", Boolean(cell), "no legal aim cell was found on 1986");
    const before = snapshot(match);
    const fired = useTool(match, "blue", "nuke", cell);
    must("b", fired.ok === true, "the 1986 launch did not fire: " + JSON.stringify(fired.error ?? null));
    must("b", fired.error !== NUKE_NOTE, "1986 read the refusal sentence instead of firing");
    const after = snapshot(match);
    eq("b", after.detonated, before.detonated + 1);
    eq("b", after.fired, before.fired + 1);
    must("b", after.blue < before.blue, "the 1986 launch charged nothing");
  }

  // --- (c) 1942, another tool: the era sentence is unchanged ------------------------------------
  {
    const match = fixture("1942");
    const before = snapshot(match);
    const refused = useTool(match, "blue", "intel", { x: 10, y: 10 });
    eq("c", refused.error, "intel is not in this era.");
    eq("c", snapshot(match), before);
  }

  console.log("pb523_era_gate ok: 1942 refuses a hand-made nuke with "
    + JSON.stringify(NUKE_NOTE) + " at every target shape and spends nothing, 1986 still fires, "
    + "and the other late tools keep the era sentence");
}
