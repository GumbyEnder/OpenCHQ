// Node test for PB-968: the nuclear-winter TERMINAL branch - the lines late.mjs owns once the
// detonation count reaches the winter threshold, which no battery has ever mutated.
//
// Ghidra: FUN_1eb5_0eae decompiled.c 12193-12197 - `9 < count && rnd < 100 / (20 - count)` sets the
// winter flag; the roll at 12193 is the port's nukeRoll (nukes.mjs:75-80, one rnd(100) off the
// match's own domain-prefixed stream, PB-486), the threshold and divisor are nukes.mjs's config
// (PB-156/PB-233), and the ending is a loss for BOTH sides - no winner - because neither side
// survives the sky (docs/re/ENDGAME.md section 2, which cites late.mjs:904-918 as the port's
// write). Manual p.29-30 names the surface: the strike costs 10, the sky turns, the war ends.
//
// What the census (AC1, at base 25b6e1f9) found dark: pb594 pins the chance formula and the 19/20
// behaviour, pb618 arm f pins kind + winner-null at n = 19, pb156 pins the winter being recorded,
// pb233 pins the config sourcing and the draw boundary - but NO battery anchors the terminal
// branch itself (late.mjs:908-920: the gate, the roll draw, the comparison, over/clock/winner,
// the reason payload, the event). pb916's M-2 anchors the warning line ABOVE the branch; pb594's
// M-2 anchors the formula in nukes.mjs. This pin plus its battery own the branch.
//
// The fixture moves the threshold (config winterFrom 19) so the launch lands ON the threshold with
// chance 100 (100/(20-19)): the branch runs deterministically, and a gate that waits one
// detonation longer is red instead of hidden behind a 10-percent draw. The threshold VALUE stays
// pb233's pin; this node pins what the branch DOES at it.
//
// The event's note is half archive, half port: SYSTEMS.md section 15 (string evidence, HIGH) lists
// the original's `Nuclear winter` string and the both-sides-lose ending is decoded (ENDGAME.md
// section 2), but the sentence `Neither side goes on.` is a PORT DECISION - the original names the
// ending, not the prose. The pin holds the shipped sentence as it stands.
//
// What breaks if this node is removed: the winter branch can be re-ordered, renamed or half-
// deleted - a later card can drop the held clock, crown the launcher, rename the reason or shorten
// the sentence - and every existing pin stays green, because they all read the formula or the
// count, not the branch.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { useTool } from "../../server/late.mjs";
import { nukeState } from "../../server/nukes.mjs";
import { cellCountry, homeCountriesOf, resolvedCapitals } from "../../server/nukestrike.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb968_nuclear_winter_end";

const WATER = new Set(["ocean", "docks", "shallows"]);
const WINTER_NOTE = "Nuclear winter. Neither side goes on.";

function withNukes(on, patch = {}) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: on };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete custom.nukes[key];
    else custom.nukes[key] = value;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "pb968w-"));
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

function terrainAt(grid, x, y) {
  const id = grid[Number(y) * 320 + ((Number(x) % 320) + 320) % 320];
  return id === undefined || id === null ? null : TERRAIN[Number(id)] || null;
}

function fixture({ detonated = 0, seed = 4242 } = {}) {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  match.capitalSeed = seed;
  if (detonated > 0) match.nukes = { detonated };
  seedOwners(match);
  return { match, payload };
}

function pickTarget(match, payload) {
  const home = homeCountriesOf(match, "blue") || new Set();
  const capitals = resolvedCapitals(match).list;
  for (let y = 4; y < 132; y += 1) {
    for (let x = 4; x < 316; x += 1) {
      const t = terrainAt(payload.cells, x, y);
      if (!t || WATER.has(t)) continue;
      let near = false;
      for (const cap of capitals) {
        if (Math.abs(cap.x - x) <= 3 && Math.abs(cap.y - y) <= 3) near = true;
      }
      if (near) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null) continue;
      if (home.has(here.country)) continue;
      return { x, y };
    }
  }
  return null;
}

// Launch once at the threshold and hand back the pieces the arms read: the stream state before and
// after (a moved state is exactly "the branch drew", the reading pb233 established), the match and
// the event list the handler returned.
function winterShot() {
  const { match, payload } = fixture({ detonated: 18, seed: 4242 });
  const at = pickTarget(match, payload);
  if (!at) throw new Error("the fixture found no legal launch target");
  const before = nukeState(match).rngState;
  const result = useTool(match, "blue", "nuke", at);
  if (result.error) throw new Error("the fixture's launch was refused: " + result.error);
  return { match, result, before, after: nukeState(match).rngState };
}

export async function run() {
  // The shipped default is ARMED; the fixture below moves only the threshold.
  assertShippedNukesArmed();

  const fails = [];
  const arm = (token, body) => {
    try {
      body();
    } catch (e) {
      fails.push("(" + token + ") " + e.message);
    }
  };
  const must = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const eq = (message, actual, expected) => {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) throw new Error(message + ": " + a + " !== " + b);
  };

  const restore = withNukes(true, { winterFrom: 19 });
  try {
    // (1) The branch draws off the match's own stream and stops the war's clock at the threshold.
    arm("pb968-the-winter-holds-the-clock", () => {
      const shot = winterShot();
      must(shot.after !== shot.before,
        "the winter branch took no draw off the match's stream at the threshold");
      must(shot.match.over === true,
        "the 19th detonation at chance 100 does not end the war");
      eq("the war's clock stops", shot.match.clock, "held");
    });

    // (2) The ending names no winner and no side - the loss is both sides' (ENDGAME.md section 2).
    arm("pb968-winter-crowns-no-one", () => {
      const shot = winterShot();
      must(shot.match.over === true, "the war did not end, so the crown question is moot");
      must(shot.match.winner === null,
        "winter crowned a winner: " + JSON.stringify(shot.match.winner));
      must(shot.match.winReason && shot.match.winReason.side === null,
        "the reason carries a side: " + JSON.stringify(shot.match.winReason && shot.match.winReason.side));
    });

    // (3) The reason carries the whole draw: kind, side, count, round, chance and the roll itself.
    arm("pb968-the-reason-carries-the-draw", () => {
      const shot = winterShot();
      const reason = shot.match.winReason;
      must(reason, "the match carries no winReason after the 19th detonation");
      eq("the reason's kind", reason.kind, "nuclear_winter");
      eq("the reason's side", reason.side, null);
      eq("the reason's detonation count", reason.detonated, 19);
      eq("the reason's round", reason.round, 4);
      eq("the reason's chance at 19", reason.chance, 100);
      must(Number.isInteger(reason.roll) && reason.roll >= 0 && reason.roll < 100,
        "the reason's roll is not one rnd(100): " + JSON.stringify(reason.roll));
      must(reason.roll < reason.chance,
        "the reason's roll did not beat its chance: " + reason.roll + " !< " + reason.chance);
    });

    // (4) The wire carries the same story in the same words, down to the note and the roll.
    arm("pb968-the-sky-is-told-in-the-same-words", () => {
      const shot = winterShot();
      const event = (shot.result.events || []).find((e) => e && e.type === "nuclear_winter");
      must(event, "no nuclear_winter event is on the wire");
      eq("the event's side", event.side, null);
      eq("the event's detonation count", event.detonated, 19);
      eq("the event's round", event.round, 4);
      eq("the event's chance at 19", event.chance, 100);
      must(Number.isInteger(event.roll) && event.roll >= 0 && event.roll < 100,
        "the event's roll is not one rnd(100): " + JSON.stringify(event.roll));
      eq("the event's note", event.note, WINTER_NOTE);
      eq("the event and the reason tell the same roll", event.roll, shot.match.winReason.roll);
    });
  } finally {
    restore();
  }

  if (fails.length) throw new Error(fails.join("\n"));
}