// Node test for PB-863: the nuclear launch restrictions, on the ground the existing pins do not
// already cover. Branch pb863-nuclear-launch-restrictions, cut from 91b5a64. Manual p.30 (SDI/ABM
// capital shield, home-country refusal, the three-launch lead, the 10b price, the 1986/2023 eras);
// nukes.mjs launchLead(); late.mjs nuke branch; nukestrike.mjs nukeTarget/shieldedCapital.
//
// VERIFY-FIRST (the card's survey, read before writing; cited rows are NOT re-pinned here):
//   Capital ring ....... pb514_missile_shield (a) the command reachable, (b) the archive's verbatim
//                        line "Capital protected by abm system" plus CAPITAL_SHIELD_DIST2 0x19 and
//                        the briefing's five tiles, (c) the strict boundary (d^2 24 inside, 25
//                        legal at two lattice offsets, wrap seam), (d) nothing spent;
//                        pb516_refusal_order (b) the ENEMY capital reads the shield sentence;
//                        pb230_nuke_strike (b) the ring refusal with its own sentence charging 0,
//                        plus the non-seat capital (London) and the one-past direction.
//                        Ring size: Q82 as updated by PB-759 (answered by code: d^2 < 25 cells,
//                        capitals only, no owner test) plus PB-514's decode of FUN_2dfc_13b4
//                        (decompiled.c 25660-25683). The Q82 DOSBox confirm is cited as the card
//                        directs; nothing here re-decides it.
//   Home country ....... pb230_nuke_strike (b)(ii): the firer's own home country refuses with
//                        NUKE_HOME_COUNTRY through nukeTarget AND useTool, charging 0; the invaded
//                        capital (site.owner = "red") still refuses; the opponent's home country is
//                        NOT refused on this ground. pb516_refusal_order (a): home+shield+lead
//                        reads the 0xDB sentence, nothing spent. The missing mutant bite lives in
//                        web/test/mutants/pb863_nuclear_launch_mutants.py M-2.
//   Three-nuke lead .... pb156_nuke arm 1: three launches, a refused fourth that counts no
//                        detonation, the opponent's answer that re-opens the gate, 9-vs-6 refused;
//                        pb516_refusal_order (c): the lead alone with its own sentence, nothing
//                        spent; pb230_nuke_strike (b): the lead refusal charging 0. The missing
//                        bites are M-3 (loose) and M-4 (tight) of the same battery.
//   Era gate ........... pb523_era_gate (a) 1942 refuses with NUKE_NOTE at every target shape and
//                        spends nothing, (b) 1986 fires, (c) the other tools keep the era sentence.
//                        The 1918 command bar is pinned by late_kit (toolsForEra has no nuke), but
//                        a hand-made 1918 POST at useTool was not pinned: arm (a) below. Arms
//                        (b)/(c) pin the manual's two nuke eras FIRE - the 2023 launch was
//                        unpinned anywhere. Source: docs/POLISH_LOOP.md item 10 ("1918 and 1942
//                        hide nuke ... 1986 and 2023 show them") and item 8 ("1986 adds oil,
//                        nukes, satellites, aid, intel"); Manual p.30.
//   Refusal shape ...... pb230_nuke_strike (a): a launch costs priceOf("nuke"), read from config,
//                        and the event carries it; pb514 (d) / pb516 (a,b,c) / pb523 (a): every
//                        refusal leaves cash, fired, edge and detonated untouched. Arms (b)/(c)
//                        below read the price from config too, never a literal (card AC5).
//
// Arms (each failure names its own letter):
//   (a) 1918, tool=nuke at well-formed and malformed targets alike -> NUKE_NOTE, and the purse,
//       the fired count, the lead and the detonation count are all untouched; the generic era
//       sentence must not survive.
//   (b) 1986, the same call on a legal cell -> it fires and charges priceOf("nuke"), so (a) is the
//       era gate and not a dead nuke.
//   (c) 2023, the same call -> it fires and charges priceOf("nuke") (the manual's second nuke era).
//
// Mutant battery: web/test/mutants/pb863_nuclear_launch_mutants.py
//   (M-1 opens 1918 in LATE_ERAS -> reds a; M-2 drops the home-country refusal -> reds pb516 a;
//    M-3 loosens the lead gate by one -> reds pb156's fourth-launch line; M-4 tightens it by one
//    -> reds pb156's third-launch line.)
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { NUKE_NOTE, launchEdge, useTool } from "../../server/late.mjs";
import { nukeState } from "../../server/nukes.mjs";
import { nukeTarget, shieldedCapital } from "../../server/nukestrike.mjs";
import { priceOf } from "../../server/rules.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

function fail(message) {
  throw new Error("pb863: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

function eq(label, actual, expected) {
  if (actual !== expected) fail("(" + label + ") expected " + expected + ", got " + actual);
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

function snapshot(match) {
  const state = nukeState(match) || {};
  return JSON.stringify({
    blue: match.sides.blue.cash,
    red: match.sides.red.cash,
    fired: (((match.late || {}).launched || {}).blue || {}).fired || 0,
    edge: launchEdge(match, "blue"),
    detonated: Number(state.detonated || 0),
    pieces: match.pieces.length,
    wasteland: Array.isArray(match.wasteland) ? match.wasteland.length : 0,
  });
}

// A cell the shield and the home test both leave alone: the first one the scan finds.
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

export const name = "pb863_nuclear_launch_restrictions";

export async function run() {
  assertShippedNukesArmed();

// (a) 1918 is a nuke era in name only: a hand-made tool=nuke POST is refused with the same
// sentence a malformed target gets, at every target shape, and spends nothing.
{
  const match = fixture("1918");
  const targets = [
    { x: 100, y: 70 },
    { x: 3, y: 3 },
    { x: 316, y: 135 },
    { x: 5, y: 200 },
    { x: "a", y: 4 },
    { x: 5.5, y: 9 },
    undefined,
  ];
  for (const target of targets) {
    const before = snapshot(match);
    const refused = useTool(match, "blue", "nuke", target);
    eq("a", refused.error, NUKE_NOTE);
    must("a", !/not in this era/.test(refused.error ?? ""),
      "the nuke must carry the refusal the manual grades, not the generic era sentence");
    eq("a", snapshot(match), before);
  }
}

// (b) 1986 fires, and charges priceOf("nuke") read from config - so arm (a) is the era gate and
// not a dead nuke, and the price is never a literal here either (card AC5).
{
  const match = fixture("1986");
  const cell = legalCell(match);
  must("b", cell !== null, "no legal launch cell found on the 1986 board");
  const price = priceOf("nuke");
  const before = snapshot(match);
  const fired = useTool(match, "blue", "nuke", cell);
  must("b", fired.ok && !fired.error, "the 1986 launch was refused: " + (fired.error ?? ""));
  eq("b", Number(nukeState(match).detonated) - Number((JSON.parse(before).detonated)), 1);
  eq("b", JSON.parse(snapshot(match)).fired - JSON.parse(before).fired, 1);
  eq("b", JSON.parse(before).blue - match.sides.blue.cash, price);
  eq("b", (fired.events || []).find((event) => event.type === "nuke").cost, price);
}

// (c) 2023 is the manual's second nuke era: the same launch fires there, same configured price.
{
  const match = fixture("2023");
  const cell = legalCell(match);
  must("c", cell !== null, "no legal launch cell found on the 2023 board");
  const price = priceOf("nuke");
  const before = snapshot(match);
  const fired = useTool(match, "blue", "nuke", cell);
  must("c", fired.ok && !fired.error, "the 2023 launch was refused: " + (fired.error ?? ""));
  eq("c", Number(nukeState(match).detonated) - Number((JSON.parse(before).detonated)), 1);
  eq("c", JSON.parse(snapshot(match)).fired - JSON.parse(before).fired, 1);
  eq("c", JSON.parse(before).blue - match.sides.blue.cash, price);
}

console.log(name + " ok: 1918 refuses at every target shape and spends nothing, 1986 and 2023 fire at the configured price");
}