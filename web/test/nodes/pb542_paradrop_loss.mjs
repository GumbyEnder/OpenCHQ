// PB-542 node: a paradrop's strength cost is the EXE's arithmetic, not the manual's percentage.
//
// Ruling (PM, (a)): decompiled.c:8655 in FUN_1ac5_0afc is strength = S - trunc(S/5) - 20 per cent of
// the CURRENT strength, rounded DOWN, with no era branch. Manual p.50 l.1453 prints 25 per cent "when
// an airdrop is made in WWII or later scenarios"; the exe beats the page, the port follows the exe,
// and that gap is a recorded known difference in combat.paradropLoss.source rather than a number the
// code quietly follows.
//
// The ladder is the card's own acceptance list: 100 -> 80, 50 -> 40, 24 -> 20, 9 -> 8, 4 -> 4. The
// last two are why "20 per cent" alone is not the rule - trunc(24/5) = 4 and trunc(9/5) = 1 are only
// true if the step is integer division; a float product rounded half up gives 19 and 7 instead.
//
// What breaks if this node is deleted: the lever drifts back to 0.25, or the application drifts to a
// rounded float, and no fixture notices because the printed rule only ever grades a full 100 bar.
//
// Mutants that must red this file: web/test/mutants/pb542_paradrop_loss_mutants.py
import { warMatch } from "../wartime.mjs";
import { paradrop } from "../../server/air.mjs";
import { combatRules } from "../../server/rules.mjs";
import { terrainNameAt } from "../../server/move.mjs";

export const name = "pb542_paradrop_loss";

const ROUND = 10;
const PLANE = "blue:air:542";

function board(era = "1986") {
  const match = warMatch(era, []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 92, y: 60 } };
  match.pieces = [{
    id: PLANE, side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: 0,
  }];
  return match;
}

function infantry(id, strength) {
  return {
    id, side: "blue", domain: "land", kind: "infantry", x: 80, y: 40, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength, maxStrength: 100, entrenched: true,
  };
}

// A land cell near the plane that is not a site, so every arm is a legal drop and only the LOSS is
// under test.
function landCell(match) {
  for (const [x, y] of [[81, 44], [83, 44], [81, 43], [80, 42], [82, 43], [80, 44]]) {
    if (terrainNameAt(x, y) === "ocean") continue;
    if ((match.sites || []).some((site) => Number(site.x) === x && Number(site.y) === y)) continue;
    return { x, y };
  }
  return null;
}

export async function run(ctx) {
  const { fail } = ctx;
  const combat = combatRules();
  const lever = Number(combat.paradropLoss);

  // ---- the lever itself -----------------------------------------------------------------------
  if (lever !== 0.2) {
    fail("combat.paradropLoss is " + JSON.stringify(lever) + ", not the exe's 0.2 (one fifth)");
  }
  const source = String((ctx.config && ctx.config.combat && ctx.config.combat.paradropLoss
    && ctx.config.combat.paradropLoss.source) || "");
  // PB-550: the address pin is structural. Exactly one decompiled.c:<n> token, digits 8655. Two
  // tokens or any other address fails, so a source that keeps the old address AND adds the right
  // one is red, and no stale address has to be spelled in this file to say so.
  const cited = [...source.matchAll(/decompiled\.c:(\d+)/g)].map((m) => m[1]);
  if (cited.length !== 1 || cited[0] !== "8655") {
    fail("combat.paradropLoss.source must carry exactly one decompiled.c:<n> token and its digits must be 8655: found "
      + JSON.stringify(cited));
  }
  for (const [name, pattern] of [
    ["DECODED", /DECODED/],
    ["decompiled.c:8655", /8655/],
    ["FUN_1ac5_0afc", /FUN_1ac5_0afc/],
    ["S - trunc(S/5)", /trunc\(S\/5\)/],
    ["manual p.50", /p\.50/],
    ["the manual's 25% as a known difference", /KNOWN DIFFERENCE/i],
    ["the qualitative pages p.22 / p.25", /p\.22/],
    ["no era branch", /NO era branch|no era branch/],
  ]) {
    if (!pattern.test(source)) {
      fail("combat.paradropLoss.source does not name " + name + ": " + JSON.stringify(source.slice(0, 240)));
    }
  }

  // ---- the ladder, one live drop per rung ------------------------------------------------------
  const ladder = [100, 50, 24, 9, 4];
  for (const before of ladder) {
    const match = board();
    const rider = infantry("blue:inf:542:" + before, before);
    match.pieces.push(rider);
    const cell = landCell(match);
    if (!cell) {
      ctx.skip("no extracted terrain on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
      return;
    }
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (order.error) fail("a legal drop from strength " + before + " was refused: " + order.error);
    const expectedLoss = Math.trunc(before / 5);
    const expected = before - expectedLoss;
    if (Number(rider.strength) !== expected) {
      fail("a " + before + "-strength drop landed at " + rider.strength + ", not S - trunc(S/5) = "
        + expected);
    }
    const event = (order.events || []).find((entry) => entry.type === "paradrop");
    if (!event) fail("the " + before + "-strength drop emitted no paradrop event");
    if (Number(event.loss) !== expectedLoss) {
      fail("the " + before + "-strength drop carries loss " + event.loss + ", not trunc(" + before
        + "/5) = " + expectedLoss);
    }
    if (Number(event.before) !== before) {
      fail("the event's `before` is " + event.before + ", not the " + before + " the bar held");
    }
    if (Number(event.strength) !== expected) {
      fail("the event's `strength` is " + event.strength + ", not the " + expected + " the bar holds");
    }
  }

  // ---- no era branch: 1918 pays the same fifth, as the exe does -------------------------------
  // p.50 scoped its 25% to WWII+, and the port does not fill that silence with a second number: the
  // exe has one rule and the port has one lever.
  for (const era of ["1918", "1942"]) {
    const match = board(era);
    const rider = infantry("blue:inf:542:era:" + era, 24);
    match.pieces.push(rider);
    const cell = landCell(match);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (order.error) fail("a legal " + era + " drop was refused: " + order.error);
    if (Number(rider.strength) !== 20) {
      fail("a 24-strength drop in " + era + " landed at " + rider.strength
        + "; the exe has no era branch and 24 - trunc(24/5) = 20");
    }
  }

  console.log("pb542: a paradrop costs S - trunc(S/5) at every rung (100->80, 50->40, 24->20, 9->8, 4->4), in every era, and the manual's 25% is recorded as a known difference");
}
