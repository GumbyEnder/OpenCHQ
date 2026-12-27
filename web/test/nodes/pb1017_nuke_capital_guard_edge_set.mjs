// PB-1017: the nuke capital guard's EDGE SET - the six offsets Q82 measured on DOSBox,
// both owners, and the capitals-only keying. Characterization only; tests-only, zero
// product bytes. Owner: game, 2026-12-27. Base 2641689.
//
// WHAT IS MEASURED AND WHAT IS NOT
//   * the guard: web/server/nukestrike.mjs - CAPITAL_SHIELD_TEXT (:66, the archive's own
//     catalogue line, id 0xDC / DS 0x4C67), CAPITAL_SHIELD_DIST2 = 0x19 (:70), and
//     shieldedCapital() (:306-313) walking resolvedCapitals() (:169) with a STRICT
//     distanceSquared < 0x19. Decoded provenance (PB-514, from the PB-513 ruling):
//     FUN_2dfc_13b4 @ 2dfc:13b4 (decompiled.c 25660-25683) keeps `subtype & 7 != 0 &&
//     subtype < 3` - a capital, either side - and answers hit as soon as
//     FUN_188b_0216(cell, site) < 0x19. There is NO owner test in the archive.
//   * the edge set: Q82 (PB-229, PB-759 update 2026-12-12) measured DOSBox: it ACCEPTS
//     (5,0), (3,4), (4,3) and REFUSES (4,2), (4,1), (2,0) with the ABM line. Manual p.30.
//     This pin measures all six offsets on the port's own 1986 fixture and pins what the
//     port does, offset by offset, with the d^2 literal each offset sits on.
//   * every number below was measured on the clean tree at base 2641689 before the pin
//     was written (probe: /mnt/nas/host-ops/openchq/pb1017/darkness-probe.stdout,
//     nukestrike.mjs md5 7ab209fc588b83155002b7cc864231b5; build measurement: the same
//     fixture, per-offset aim texts quoted verbatim in the arm comments).
//   * Q82 open item (not confirmed from the exe, not this pin's to settle): what the ABM
//     sentence MEANS in DOSBox; whether DOSBox's own home-country rule grades like this
//     port's; and whether DOSBox's six offset cells sat in the same country membership
//     this port's board gives them. The port pins its own board, honestly.
//
// WHAT THIS PIN ADDS (the census gaps, all at 2641689)
//   * (2,0) = d^2 4 had NO literal refusal pin anywhere in the tree, and that seam is dark:
//     the skip-4 mutation reds 0 of 12 nuke-touching nodes at base
//     (frodo-darkness-b16c42a.stdout). (4,1) = d^2 17 also had no literal pin, but it is
//     NOT dark behaviourally - pb242_sea_aim already reds when the shield stops covering
//     d2 17. This pin adds the literal offset pin at 17 on top of that shipped count;
//     arms (a)/(d) pin both offsets, both owners, with the aim-level sentence each reads.
//   * the own-capital aim texts are measured, not assumed: around Washington, (4,2) and
//     (4,1) read the shield sentence (those cells are outside blue's home ground) while
//     (2,0) reads the home sentence first - the PB-516 ordering (home 0xDB before shield
//     0xDC, FUN_2dfc_0d6e) showing through the edge set. The helper-level arms prove the
//     shield covers all three regardless: there is no owner test.
//   * the capitals-only keying, stated directly: the seam is NOT dark - pb230 and pb514
//     both assert Moscow+(5,0) = d^2 25 is fully legal, and the cell (188,25) sits d^2 = 1
//     from Gorkiy (site 5 at (189,25), kind "city" - measured), so a city-widening shield
//     reds both there (frodo-darkness-b16c42a.stdout). Arm (b) is the NAMED statement of
//     the keying, a characterization gain, not new coverage: Smolensk (site 8, kind "city")
//     sits d^2 = 18 from Moscow, so its own cell is shielded like any cell in the band,
//     but the cell four tiles north of it has no capital within d^2 = 58 and is a legal
//     aim. A city is not a shield source; only the resolved capital set is - and the set
//     is not the kind-"capital" set: only Washington (62) and Moscow (63) carry kind
//     "capital", while London (10) and Tokyo (35) are kind "city" and still sit in
//     resolvedCapitals(). The keying is by the era capital set, not by kind.
//   * all three accepted offsets are FULLY legal aims on this fixture (measured: null
//     error), not merely "not shield-refused" - arm (c) says so with the eq.
//
// WHAT THIS PIN DELIBERATELY DOES NOT RE-PIN
//   * the 0x19 constant literal: pb514 (b) and pb230 b(i) own that eq, so threshold
//     mutants red the OFFSET arms here instead of a duplicate constant line. The battery
//     (pb1017_nuke_capital_guard_edge_set_mutants.py) grades arms a/b/c/d against six
//     mutants: no-shield, inclusive-25, threshold-16, threshold-4, Chebyshev, city-widen.
//   * the wrap seam and the resolved-set-read arms: pb514 (c)/(c2) own those.
//
// Arms: (a) the refused edge, both owners - (b) the capitals-only keying -
//       (c) the accepted edge - (d) a refused inner offset spends nothing.
import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { nukeState } from "../../server/nukes.mjs";
import { distanceSquared } from "../../server/worldgen.mjs";
import {
  CAPITAL_SHIELD_TEXT, NUKE_HOME_COUNTRY, nukeTarget, resolvedCapitals, shieldedCapital,
} from "../../server/nukestrike.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb1017_nuke_capital_guard_edge_set";

function fail(message) {
  throw new Error("pb1017: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) fail("(" + label + ") expected " + e + ", got " + a);
}

// pb514's fixture shape, byte for byte: the 1986 board, round 4, both sides funded,
// no pieces. Every sentence below was measured on exactly this shape.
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

// Q82's six offsets, as [dx, dy] with the d^2 each sits on. (4,2) = 20, (4,1) = 17,
// (2,0) = 4 refuse; (5,0), (3,4), (4,3) = 25 accept.
const REFUSED = [[4, 2], [4, 1], [2, 0]];
const ACCEPTED = [[5, 0], [3, 4], [4, 3]];

export async function run() {
  // The shipped config arms the nuke; a suite that turned it off would make every arm vacuous.
  assertShippedNukesArmed();

  // --- (a) the refused edge, both owners, offset by offset ------------------------------------
  {
    const { match } = fixture();
    const enemy = match.capitals.red; // Moscow, (183,25) - the red seat
    const own = match.capitals.blue; // Washington, (79,44) - the blue seat
    eq("a", resolvedCapitals(match).list.map((c) => c.siteId).sort((x, y) => x - y), [10, 35, 62, 63]);

    for (const [dx, dy] of REFUSED) {
      const d2 = dx * dx + dy * dy;
      // The d^2 literal each offset sits on - the edge-set arithmetic itself.
      eq("a", distanceSquared(enemy, { x: enemy.x + dx, y: enemy.y + dy }), d2);
      eq("a", distanceSquared(own, { x: own.x + dx, y: own.y + dy }), d2);
      // No owner test: the shield covers the band around BOTH capitals, identically.
      must("a", shieldedCapital(match, { x: enemy.x + dx, y: enemy.y + dy }) !== null,
        "the shield lost the enemy-capital band at (" + dx + "," + dy + ")");
      must("a", shieldedCapital(match, { x: own.x + dx, y: own.y + dy }) !== null,
        "the shield lost the own-capital band at (" + dx + "," + dy + ") - there is no owner test");
    }

    // Enemy-capital aims: all three refusals read the archive's line, verbatim.
    // Measured at base: (4,2), (4,1) and (2,0) all answer CAPITAL_SHIELD_TEXT.
    for (const [dx, dy] of REFUSED) {
      eq("a", nukeTarget(match, "blue", { x: enemy.x + dx, y: enemy.y + dy }).error, CAPITAL_SHIELD_TEXT);
    }

    // Own-capital aims, measured at base: Washington+(4,2) and +(4,1) sit OUTSIDE blue's
    // home ground, so the shield sentence reads - the same sentence the enemy side reads.
    // Washington+(2,0) = (81,44) IS home ground, so the home sentence reads FIRST: the
    // PB-516 ordering (home 0xDB before shield 0xDC, FUN_2dfc_0d6e) showing through the
    // edge set. The helper arm above proves the shield covers (2,0) anyway - the ordering,
    // not the shield, is what changes the sentence. pb516 owns the ordering itself.
    eq("a", nukeTarget(match, "blue", { x: own.x + 4, y: own.y + 2 }).error, CAPITAL_SHIELD_TEXT);
    eq("a", nukeTarget(match, "blue", { x: own.x + 4, y: own.y + 1 }).error, CAPITAL_SHIELD_TEXT);
    eq("a", nukeTarget(match, "blue", { x: own.x + 2, y: own.y }).error, NUKE_HOME_COUNTRY);
  }

  // --- (b) the capitals-only keying: a city is not a shield source ------------------------------
  {
    const { match } = fixture();
    const smolensk = (match.sites || []).find((s) => s && s.id === 8);
    must("b", Boolean(smolensk), "the 1986 board lost Smolensk (site 8)");
    eq("b", smolensk.name, "Smolensk");
    // The keying fact: Smolensk is a city, not in the era capital set - and the capital set
    // is not the kind-"capital" set: London (10) and Tokyo (35) are kind "city" and still
    // sit in resolvedCapitals().
    eq("b", smolensk.kind, "city");

    // Smolensk itself sits d^2 = 18 from Moscow (measured), so its own cell is shielded
    // like ANY cell in the band: the shield keys on distance to the capital set, not on
    // what the aimed cell is.
    must("b", shieldedCapital(match, { x: smolensk.x, y: smolensk.y }) !== null,
      "a non-capital city cell inside the band is not shielded - the keying reads distance, not kind");

    // The cell four tiles north of Smolensk: d^2 = 16 from the CITY (inside the band the
    // shield would cover if cities were sources) but no capital within d^2 = 58 (measured;
    // the arm needs only >= 25). It is a legal aim - the capital-only case Q82's board
    // implies and no in-tree pin used to prove.
    const x = { x: smolensk.x, y: smolensk.y + 4 };
    eq("b", distanceSquared(smolensk, x), 16);
    const minCap = Math.min(...resolvedCapitals(match).list.map((c) => distanceSquared(c, x)));
    must("b", minCap >= 25, "the capital-only cell is no longer clear of every capital: " + minCap);
    eq("b", shieldedCapital(match, x), null);
    eq("b", nukeTarget(match, "blue", x).error ?? null, null);

    // And the same from the west: d^2 = 16 from the city, d^2 = 58 from the nearest
    // capital (measured), legal aim. Two directions, one keying.
    const x2 = { x: smolensk.x - 4, y: smolensk.y };
    eq("b", distanceSquared(smolensk, x2), 16);
    eq("b", shieldedCapital(match, x2), null);
    eq("b", nukeTarget(match, "blue", x2).error ?? null, null);
  }

  // --- (c) the accepted edge: five tiles exactly is a legal aim ----------------------------------
  {
    const { match } = fixture();
    const enemy = match.capitals.red;
    for (const [dx, dy] of ACCEPTED) {
      const d2 = dx * dx + dy * dy;
      eq("c", d2, 25);
      eq("c", distanceSquared(enemy, { x: enemy.x + dx, y: enemy.y + dy }), 25);
      // FUN_2dfc_13b4's compare is strict: 25 exactly is NOT shielded.
      eq("c", shieldedCapital(match, { x: enemy.x + dx, y: enemy.y + dy }), null);
      // Measured at base: all three are FULLY legal aims (null error), not merely
      // shield-surviving. DOSBox accepted the same three (Q82).
      eq("c", nukeTarget(match, "blue", { x: enemy.x + dx, y: enemy.y + dy }).error ?? null, null);
    }
  }

  // --- (d) the innermost refused offset spends nothing ------------------------------------------
  {
    const { match } = fixture();
    const enemy = match.capitals.red;
    const before = { cash: match.sides.blue.cash, fired: firedCount(match), detonated: nukeState(match).detonated };
    // (2,0) = d^2 4, two tiles from Moscow: refused with the archive's line, and a refused
    // launch costs 0 - the charge sits below every refusal (nukestrike.mjs's aim check).
    const refused = useTool(match, "blue", "nuke", { x: enemy.x + 2, y: enemy.y });
    eq("d", refused.error, CAPITAL_SHIELD_TEXT);
    eq("d", match.sides.blue.cash, before.cash);
    eq("d", firedCount(match), before.fired);
    eq("d", nukeState(match).detonated, before.detonated);
  }
}