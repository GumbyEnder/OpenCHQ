// Node test: PB-514 - the missile capital shield is the exe's five-tile squared rule.
//
// THE RULE (PB-513 ruling, PM 12481 §2/§3, frodo D-031): a capital is `subtype & 7` != 0 and < 3 in
// the site table (types 1/2), missiled targets are refused when FUN_188b_0216(cell, capital) is
// < 0x19, and the refusal is catalogue id 0xDC, the archive's own line "Capital protected by abm
// system". There is NO owner test in FUN_2dfc_13b4 (decompiled.c 25660-25683), so a capital shields
// itself and both sides' capitals shield; the compare is strict, so d^2 = 25 exactly is legal.
//
// THE COMMAND (arm a): the port has no site-command dispatcher for the exe's 0xE374 id 8. The same
// command is the `nuke` tool: FUN_2dfc_0d6e's id-8 arm runs the shield test and then the 0x146e
// per-side count compare that PB-156 already ports as the three-nuke lead in late.nukeStatus, which
// is why the shield lives on the nuke path and not somewhere new.
//
// Arms (each failure names its own letter):
//   (a) the command is reachable: nukeStatus allows a launch, and the nuke tool runs its own guards
//       through late.useTool (its first refusal is the missing cell, not the shield).
//   (b) the text and the constant: the sentence is the archive's verbatim line, the threshold is
//       0x19, and the briefing derives five tiles from it.
//   (c) the boundary: d^2 = 24 is inside (proven on the metric - no integer cell pair sums to 24),
//       d^2 = 25 is legal at two lattice offsets, every capital shields its own cell, and the wrap
//       seam is part of the distance (a capital at x=2 shields x=318). PB-516 put the home-country
//       refusal ABOVE the shield, so the firer's own capital is proven on the helper and its aim
//       reads the 0xDB sentence.
//   (d) nothing is spent: a shielded aim through useTool leaves cash, the fired counter and the
//       detonation count untouched.
//
// Mutant battery: web/test/mutants/pb514_shield_mutants.py (M-1 drops the shield -> c, M-2 flips the
// strict compare to `<=` -> c).
import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { kitBriefing, nukeStatus, useTool } from "../../server/late.mjs";
import { nukeState } from "../../server/nukes.mjs";
import { distanceSquared } from "../../server/worldgen.mjs";
import {
  CAPITAL_SHIELD_DIST2, CAPITAL_SHIELD_TEXT, NUKE_HOME_COUNTRY, NUKE_NEEDS_CELL, nukeTarget,
  resolvedCapitals, shieldedCapital,
} from "../../server/nukestrike.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb514_missile_shield";

function fail(message) {
  throw new Error("pb514: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) fail("(" + label + ") expected " + e + ", got " + a);
}

function fixture() {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  return { match, payload };
}

function firedCount(match) {
  const late = match && match.late && match.late.launched;
  return Number(late && late.blue && late.blue.fired) || 0;
}

const LATTICE_25 = [[5, 0], [-5, 0], [0, 5], [0, -5], [4, 3], [3, 4], [-4, -3], [-3, -4]];

export async function run() {
  // The shipped config arms the nuke; a suite that turned it off would make every arm below vacuous.
  assertShippedNukesArmed();

  // --- (a) the command the rule belongs to -----------------------------------------------------
  {
    const { match } = fixture();
    eq("a", nukeStatus(match, "blue").allowed, true);
    // The command runs: the nuke tool answers its own first guard through useTool, which is what
    // proves the shield was put on the live command and not on a helper nobody calls. The shield's
    // own sentence through useTool is arm (d), deliberately BELOW the boundary, so a mutant that
    // drops the shield reds (c) - the arm the card asks for - instead of stopping at (a).
    eq("a", useTool(match, "blue", "nuke", {}).error, NUKE_NEEDS_CELL);
  }

  // --- (b) the archive's text, the archive's constant, the briefing's derivation ----------------
  {
    eq("b", CAPITAL_SHIELD_TEXT, "Capital protected by abm system");
    eq("b", CAPITAL_SHIELD_DIST2, 0x19);
    eq("b", Math.floor(Math.sqrt(CAPITAL_SHIELD_DIST2)), 5);
    const { match } = fixture();
    const nuke = kitBriefing(match, "blue").find((entry) => entry.name === "nuke");
    must("b", Boolean(nuke), "the kit no longer describes the nuke");
    must("b", nuke.text.includes("5 tiles of a capital"), "the briefing does not name the 5-tile shield: " + nuke.text);
    must("b", !/2 cells|STAND-IN|UNVERIFIED/.test(nuke.text), "the briefing still prints the retired stand-in: " + nuke.text);
  }

  // --- (c) the boundary, both owners, and the wrap --------------------------------------------
  {
    const { match } = fixture();
    const origin = { x: 100, y: 100 };
    // d^2 = 24 cannot be produced by two integer cells (24 is not a sum of two squares), so the raw
    // boundary is proven on the metric PB-511 ports and the board is proven on the lattice pairs.
    must("c", distanceSquared(origin, { x: 100 + Math.sqrt(24), y: 100 }) < CAPITAL_SHIELD_DIST2,
      "d^2 = 24 must sit inside the shield");
    eq("c", distanceSquared(origin, { x: 105, y: 100 }), 25);
    must("c", !(distanceSquared(origin, { x: 105, y: 100 }) < CAPITAL_SHIELD_DIST2),
      "d^2 = 25 must be legal: FUN_2dfc_13b4's compare is strict");

    const enemy = match.capitals.red;
    const own = match.capitals.blue;
    eq("c", nukeTarget(match, "blue", { x: enemy.x, y: enemy.y }).error, CAPITAL_SHIELD_TEXT);
    // PB-516: the own capital shields its own cell, but an AIM on that cell reads the home sentence
    // first - the exe's id-8 arm grades 0xDB before 0xDC (FUN_2dfc_0d6e). Coverage proven on the
    // helper; the sentence proven through the aim.
    must("c", shieldedCapital(match, { x: own.x, y: own.y }) !== null,
      "the own capital is not shielded at its own cell");
    eq("c", nukeTarget(match, "blue", { x: own.x, y: own.y }).error, NUKE_HOME_COUNTRY);
    must("c", shieldedCapital(match, { x: enemy.x + 4, y: enemy.y + 2 }) !== null,
      "a d^2 = 20 cell (4,2) is outside the shield");
    eq("c", nukeTarget(match, "blue", { x: enemy.x + 4, y: enemy.y + 2 }).error, CAPITAL_SHIELD_TEXT);
    eq("c", shieldedCapital(match, { x: enemy.x + 5, y: enemy.y }), null);
    eq("c", shieldedCapital(match, { x: enemy.x + 4, y: enemy.y + 3 }), null);

    // A real aim at 25 is not refused by the shield. An edge cell can still be refused by home
    // ground, so the offsets are scanned: "allowed" is measured, not implied.
    let allowed = null;
    for (const [dx, dy] of LATTICE_25) {
      const aim = nukeTarget(match, "blue", { x: enemy.x + dx, y: enemy.y + dy });
      if (!aim.error) { allowed = [dx, dy]; break; }
      must("c", aim.error !== CAPITAL_SHIELD_TEXT, "a d^2 = 25 aim was refused by the shield: " + dx + "," + dy);
    }
    must("c", Boolean(allowed), "no d^2 = 25 offset was a legal aim, so the boundary is not measurable");

    // The wrap is part of the metric (PB-511's distanceSquared): a capital at x = 2 covers x = 318,
    // four tiles across the seam, and stops six tiles short on the near side.
    const seam = fixture().match;
    seam.capitalSet = { list: [{ siteId: 900, x: 2, y: 50, owner: "blue" }], missing: [] };
    must("c", shieldedCapital(seam, { x: 318, y: 50 }) !== null, "the shield lost the wrap seam (x=2 vs x=318)");
    eq("c", shieldedCapital(seam, { x: 316, y: 50 }), null);
  }

  // --- (c2) the shield reads the resolved set, not just the seat pair --------------------------
  // The arm PB-233's retired ring node used to carry: 1986 Blue holds London, Tokyo and Washington,
  // and only Washington is the seat pair, so London is what proves the set is read.
  {
    const { match } = fixture();
    const capitals = resolvedCapitals(match);
    eq("c", capitals.list.map((c) => c.siteId).sort((a, b) => a - b), [10, 35, 62, 63]);
    const london = capitals.list.find((c) => c.siteId === 10);
    must("c", Boolean(london), "the 1986 capital set lost London");
    must("c", shieldedCapital(match, { x: london.x + 4, y: london.y + 2 }) !== null,
      "a non-seat capital does not shield");
  }

  // --- (d) a shielded aim spends nothing ------------------------------------------------------
  {
    const { match } = fixture();
    const enemy = match.capitals.red;
    const before = { cash: match.sides.blue.cash, fired: firedCount(match), detonated: nukeState(match).detonated };
    const refused = useTool(match, "blue", "nuke", { x: enemy.x + 4, y: enemy.y + 2 });
    eq("d", refused.error, CAPITAL_SHIELD_TEXT);
    eq("d", match.sides.blue.cash, before.cash);
    eq("d", firedCount(match), before.fired);
    eq("d", nukeState(match).detonated, before.detonated);
  }
}
