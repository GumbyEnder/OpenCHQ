// PB-491 (PM 12202 §3, card 0x009): an air mission is REFUSED at peace with the exe's own line.
//
// THE CALLER SCOPE, quoted first because the card asks for it before the build.
// `FUN_1ac5_0390 @ 1ac5:0390` (decompiled.c 8242-8463) is the mission target-click handler: the only
// call site is the click dispatcher at :9848, `FUN_1ac5_0390(*(undefined2 *)0xe97c, x, y)`, where
// `0xe97c` is the piece the seat has selected and `0xc812` is the armed mission aircraft (set from
// the same dispatcher at :9784 through `FUN_188b_07c4(x, y, side, 0x11, 1)`). The function's refusals
// are the bar prints at the end (`FUN_259b_091c(uVar1)`, :8460-8462). Two of them are the peace
// refusal, and BOTH are the same rule:
//   * :8305-8308  `if (*(int *)0x1478 != 0) { uVar1 = 0xba; goto LAB_1ac5_04f7; }`
//                 -> catalogue[0xba] = "air missions during war only" (read below);
//   * :8396-8401  `uVar5 = local_20 & 0xff; uVar4 = local_1a & 0xff; param_1 = 0xc812; uVar1 = 9;`
//                 -> `FUN_1eb5_000c(9, <the armed mission piece>, ...)`, catalogue[0x09] = "Only
//                 during war" (read below). The card names 0x009, so 0x009 is the literal the port
//                 prints; the 0xba half is the same refusal on the bar and is pinned here too so a
//                 later reader cannot think it was missed.
// WHICH MISSIONS: the handler is reached from the mission-target path, so it covers every mission
// the armed aircraft can be given at a cell - a strike/bombing run, a patrol, a paradrop. A TRANSFER
// is not a mission: it is the aircraft's own rebase, and the port already ships the original's
// peacetime transfer (PB-245 AC5, lobby.mjs:2103), so it keeps its door.
// WHICH SEATS: both. The function's only side test is the owner test on the CLICKED piece (:8350);
// the refusal tests only `0x1478`, the mode word (`0xc8cc & 0x7f`: 0 in a running wartime game, 2 in
// the cold war - RE_E4 §2), so neither seat's mission is exempt.
// COST: the refusal sits before the plane, the oil and the target are touched (:8278-8300 only READ
// them), which is what makes "costs nothing" checkable as a byte-identical match.
//
// Arms:
//   (a) a strike at peace is refused with exactly "Only during war" and the match is byte-identical;
//   (b) a patrol at peace is refused the same way; (c) a paradrop too;
//   (d) a transfer at peace still flies (the call this card makes, named);
//   (e) at war nothing changed: a strike still flies, still costs the aircraft its rounds;
//   (f) the literals are the catalogue's own, decoded from CHQ_unpacked.EXE when OPENCHQ_DATA is up:
//       id 0x009 = "Only during war" and id 0x0ba = "air missions during war only" (its sibling).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { sendMission } from "../../server/air.mjs";

export const name = "pb491_peace_air";

const LINE = "Only during war";

function fail(message) {
  throw new Error("pb491: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

const CELL_W = 320;
const HOME = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };
const STRIP = { id: "strip", name: "Strip", kind: "base", owner: "blue", x: 82, y: 42 };
const TARGET = { x: 82, y: 46 };

function plane(id, side, x, y) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, strength: 100 };
}

function infantry(id, side, x, y) {
  return { id, side, domain: "ground", kind: "infantry", x, y, path: [], pace: 1, strength: 100,
    entrenched: true };
}

// A cold war: `peace.active` is the same fact the lobby, the view and (now) the air door read.
// PB-507 replaced the round deadline with a real-time unit count, so the shape here is the one
// peaceOf() returns: a dealt 1986 cold war holds the era's seeded window (`7646` units = 2:00.0 at
// the display rate), a war holds no window at all.
function peace(active) {
  return active
    ? { active: true, coldWar: true, since: 0, units: 7646, seconds: 120, label: "2:00.0", by: null, brokenBy: null }
    : { active: false, coldWar: false, since: 0, units: 0, seconds: 0, label: "0:00.0", by: null, brokenBy: null };
}

function match(extra = {}) {
  return {
    round: 1,
    pieces: [plane("p1", "blue", 80, 44), infantry("i1", "blue", 80, 45)],
    sites: [HOME, STRIP, { id: "foe", name: "Foe", kind: "city", owner: "red", x: (3 * CELL_W) + TARGET.x, y: TARGET.y }],
    capitals: {},
    sides: {},
    era: "1986",
    peace: peace(true),
    ...extra,
  };
}

// "Costs nothing" is checked as the whole match, not as one field: a refusal that spent oil, moved a
// readiness word, advanced the air stream or queued an event would all show up here.
function snapshot(m) {
  return JSON.stringify(m);
}

export async function run() {
  // --- (a) a strike at peace: the exe's line, and nothing moves ---------------------------------
  {
    const m = match();
    const before = snapshot(m);
    const result = sendMission(m, "blue", "p1", "strike", TARGET);
    must(Boolean(result && result.error), "(a) a peacetime strike was accepted");
    eq("(a) the refusal is the exe's own line", result.error, LINE);
    eq("(a) a refused mission costs nothing and moves nothing", snapshot(m), before);
    must(!m.pieces.some((piece) => piece.activeMission), "(a) the aircraft was armed");
    eq("(a) the aircraft is still ready", m.pieces[0].inactiveUntil, undefined);
  }

  // --- (b) a patrol at peace ---------------------------------------------------------------------
  {
    const m = match();
    const before = snapshot(m);
    const result = sendMission(m, "blue", "p1", "patrol", TARGET);
    eq("(b) a peacetime patrol is refused with the same line", result && result.error, LINE);
    eq("(b) and costs nothing", snapshot(m), before);
  }

  // --- (c) a paradrop at peace -------------------------------------------------------------------
  {
    const m = match();
    const before = snapshot(m);
    const result = sendMission(m, "blue", "p1", "drop", { x: 84, y: 47, load: "i1" });
    eq("(c) a peacetime paradrop is refused with the same line", result && result.error, LINE);
    eq("(c) and costs nothing", snapshot(m), before);
  }

  // --- (d) a transfer is NOT a mission: it keeps its door ----------------------------------------
  {
    const m = match();
    const result = sendMission(m, "blue", "p1", "transfer", { x: STRIP.x, y: STRIP.y });
    must(Boolean(result && result.ok), "(d) a peacetime transfer was refused: " + JSON.stringify(result));
    eq("(d) the aircraft rebased", [m.pieces[0].x, m.pieces[0].y], [STRIP.x, STRIP.y]);
  }

  // --- (e) at war, unchanged ---------------------------------------------------------------------
  {
    const m = match({ peace: peace(false) });
    const result = sendMission(m, "blue", "p1", "strike", TARGET);
    must(Boolean(result && result.ok), "(e) a wartime strike was refused: " + JSON.stringify(result));
    must(Array.isArray(result.events) && result.events.length > 0, "(e) the strike produced no event");
    // The mission's own answer carries the cost; the aircraft may also have been shot down, which
    // removes it from `pieces` and is not this card's business (PB-468 owns that branch).
    must(Number(result.piece.inactiveUntil) > Number(m.round),
      "(e) the wartime strike did not cost the aircraft its rounds");
  }
  // and a match with no peace word at all is a war, not a cold war.
  {
    const m = match({ peace: undefined });
    const result = sendMission(m, "blue", "p1", "strike", TARGET);
    must(Boolean(result && result.ok), "(e) a match with no peace word was refused a strike");
  }

  // --- (f) the literals, read from the exe's own catalogue --------------------------------------
  {
    const root = process.env.OPENCHQ_DATA;
    const exe = root ? path.join(root, "exe", "CHQ_unpacked.EXE") : "";
    if (exe && existsSync(exe)) {
      const bytes = readFileSync(exe);
      const SEG_BASE = 0x328b0; // segment 3f2b's base in CHQ_unpacked.EXE
      const CATALOGUE = 0x5052;
      const word = (token) => bytes.readUInt16LE(SEG_BASE + CATALOGUE + token * 2);
      const stringAt = (token) => {
        const start = SEG_BASE + word(token);
        return bytes.toString("latin1", start, bytes.indexOf(0, start));
      };
      eq("(f) catalogue[0x009] is the line the port prints", stringAt(0x009), LINE);
      eq("(f) catalogue[0x0ba] is the bar's half of the same refusal",
        stringAt(0x0ba), "air missions during war only");
      must(stringAt(0x009) === LINE, "(f) the port's literal is not the catalogue's");
    }
  }
}
