// pb969_concentration_aim_guard — PB-969: the AI's strategic decision - WHERE the whole army
// converges. focusTarget (bot.mjs:226) is the one aim every march and every purchase muster cell
// consumes (bot.mjs:2785 -> marchOne :2882, armyAirBuy/armyInfantryBuy): get the pick wrong and
// the AI still buys, still marches, still fights - it just fights everywhere at once, which is the
// measured no-winner shape (bot.mjs:220-222: "1200 rounds, 27 kills, no winner, because overrun
// needs surplus and an even front has none").
//
// VERIFY-FIRST (PB-969 AC1) - the census this pin rests on:
//   * the pb904 census map (measured at 480fd30) lists "focusTarget aim -> bot.mjs node (used
//     there, and disclosed in the product itself as behaviour not a rule)". That node (web/test/
//     nodes/bot.mjs:50) uses focusTarget only as a path REFERENCE - "the path has to end next to
//     the thing it was aimed at" - and never grades the SELECTION: the support weight, the
//     centroid-mean distance, the wrap-aware metric, the tie-break, or the empty-army branch.
//   * ring_assault grades a DIFFERENT rung - the capital-ring assault sort (defenders ascending,
//     then gap, :86-101) - and the army-wide aim is not its subject.
//   * no mutant battery exists for focusTarget: web/test/mutants/ carries no pb969 row and none
//     of the AI batteries mutates bot.mjs:226-243.
//   So the selection contract is dark: zero pins on the contract itself, zero mutants.
//
// CITATION RE-CHECK (the card cites Manual p.7 and p.33-34): p.7 is terrain attrition (graded by
// pb877_terrain_guard) and p.33-34 are the screen macros (pb274_macros / pb881_screen_macro_page).
// Neither page carries the march aim, and docs/re/AI.md carries no concentration / weak-point /
// focusTarget rule (grep over the page is empty). The rung's own cites are therefore the
// product's disclosure (bot.mjs:220-225: "That is behaviour, not a rule, so it costs no fidelity"),
// the measured grind that motivates it, and the pb904 census line above.
//
// PORT-ONLY MARKING (PB-969 AC2): every graded limb is port-only - the *1000 support weight, the
// centre-of-mass mean, the strict-< first-minimum tie-break and the wrap-aware Chebyshev metric
// are the port's own concentration heuristic; the original's march aim is not codified anywhere
// in the RE record. This pin marks them port-only IN PROSE and adds no new ledger marks
// (pb904 convention, stated in its own header: a pin that grades what the shipped code already
// produces adds no new ledger marks - the sweep counts tokens, and this file carries none). The
// arms assert the shipped contract, read off bot.mjs:226-243.
//
// The arms (the letter is the mutant battery's contract):
//   (a) p969-no-foe-capital     no enemy on the board: the aim IS the enemy capital.
//   (b) p969-support-dominates  a supported enemy NEARER the army still loses to a farther
//                               isolated one: the support weight outranks distance.
//   (c) p969-centroid-mean      equal support: the enemy nearer the army's CENTRE OF MASS wins
//                               (the mean over the whole army, not the nearest piece, not a max).
//   (d) p969-wrap-seam          the x seam: an enemy two cells across the seam beats one 99
//                               cells away - the metric wraps, raw |dx| would not.
//   (e) p969-tie-first-minimum  two enemies at identical cost: the FIRST in scan order wins
//                               (strict <, so the tie never re-aims on a later equal).
//   (f) p969-empty-army         no own pieces: the aim is still the least-supported enemy, not
//                               the capital - the empty-roster branch costs support*1000 + 0 and
//                               never divides by zero.
//   (g) p969-friend-radius-wrap the friend radius wraps too: an enemy whose only friend sits
//                               across the seam IS supported (wrap delta 1), and loses the aim
//                               to an isolated farther enemy - raw |dx| would call it isolated.
//
// What breaks if this node is removed: a "simplification" of the aim - nearest enemy, strongest
// point, raw distance, last-minimum tie, or a capital fallback with pieces on the board - turns
// the bot back into the even front that grinds 1200 rounds without a winner, and nothing reds.
//
// Mutation: web/test/mutants/pb969_concentration_aim_mutants.py restores one defect at a time
// (the inverted weight, the dropped weight, the raw distance, the last-minimum tie, the dropped
// empty-army guard, the ignored distance, the raw friend radius) and each named arm must red
// BY NAME on its own restored defect. An eighth mutation - dropping the no-enemy early return -
// was probed and is a NO-OP (the empty loop falls through to the same capital), the PB-967
// note (a) defense-in-depth shape: it is recorded in the battery header, not run as a row.

import { focusTarget } from "../../server/bot.mjs";

export const name = "pb969_concentration_aim_guard";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const show = (value) => (value === undefined ? "undefined" : JSON.stringify(value));
const cell = (x, y) => ({ x, y });
const same = (a, b) => Number(a && a.x) === Number(b.x) && Number(a && a.y) === Number(b.y);

// focusTarget reads only id/side/x/y off a piece and nothing off match but pieces; the capital is
// an argument. Every fixture below is hand-built, so the pin runs anywhere the suite runs and
// depends on no board data.
function piece(id, side, x, y) {
  return { id, side, x, y };
}
function room(pieces) {
  return { pieces };
}

export async function run() {
  // ---- (a) p969-no-foe-capital: no enemy pieces at all, the aim is the enemy capital itself.
  {
    const match = room([piece("p969-a", "blue", 50, 50)]);
    const capital = cell(120, 80);
    const focus = focusTarget(match, "blue", "red", capital);
    must(same(focus, capital),
      `(p969-no-foe-capital) with no enemy pieces the aim must be the enemy capital ${show(capital)}, got ${show(focus)}`);
  }

  // ---- (b) p969-support-dominates: E2 is NEARER the army (mean 20 vs 50) but carries two
  // friends; E1 is isolated. The weight must make support outrank the 30-cell distance edge:
  // E1 costs 0*1000+50 = 50, E2 costs 2*1000+20 = 2020.
  {
    const match = room([
      piece("p969-b1", "blue", 10, 50),
      piece("p969-b2", "blue", 10, 52),
      piece("p969-e1", "red", 60, 50),            // isolated
      piece("p969-e2", "red", 30, 50),            // supported, nearer
      piece("p969-f1", "red", 29, 49),            // friend of e2 (chebyshev 1)
      piece("p969-f2", "red", 31, 51),            // friend of e2 (chebyshev 1)
    ]);
    const focus = focusTarget(match, "blue", "red", cell(200, 100));
    must(same(focus, cell(60, 50)),
      `(p969-support-dominates) the isolated farther enemy (60,50) must win over the supported nearer (30,50), got ${show(focus)}`);
    must(!same(focus, cell(30, 50)),
      `(p969-support-dominates) the supported enemy must not be the aim, got ${show(focus)}`);
  }

  // ---- (c) p969-centroid-mean: both enemies isolated; the army sits at x=10..12, e2 at x=25
  // (mean 14) beats e1 at x=40 (mean 29). With the distance term dropped both cost 0 and the
  // scan-order first (e1) would win - this arm reds.
  {
    const match = room([
      piece("p969-c1", "blue", 10, 50),
      piece("p969-c2", "blue", 12, 50),
      piece("p969-e1", "red", 40, 50),            // mean 29, first in scan order
      piece("p969-e2", "red", 25, 50),            // mean 14
    ]);
    const focus = focusTarget(match, "blue", "red", cell(200, 100));
    must(same(focus, cell(25, 50)),
      `(p969-centroid-mean) the enemy nearer the army's centre of mass (25,50) must win, got ${show(focus)}`);
  }

  // ---- (d) p969-wrap-seam: the army at x=1, e1 at x=319 is TWO cells across the seam
  // (wrapDelta 2), e2 at x=100 is 99. Raw |dx| ranks e1 at 318 and e2 wins; the wrapped metric
  // ranks e1 at 2 and it wins.
  {
    const match = room([
      piece("p969-d1", "blue", 1, 50),
      piece("p969-e1", "red", 319, 50),           // across the seam, wrap distance 2
      piece("p969-e2", "red", 100, 50),           // raw and wrap distance 99
    ]);
    const focus = focusTarget(match, "blue", "red", cell(200, 100));
    must(same(focus, cell(319, 50)),
      `(p969-wrap-seam) the enemy two cells across the seam (319,50) must beat the one 99 cells away (100,50), got ${show(focus)}`);
  }

  // ---- (e) p969-tie-first-minimum: one blue piece at (10,50); e1 (40,40) and e2 (40,60)
  // both cost max(30,10) = 30 with zero friends. Strict < keeps the FIRST scanned (e1); a
  // last-minimum tie re-aims at e2.
  {
    const match = room([
      piece("p969-e1", "blue", 10, 50),
      piece("p969-e1r", "red", 40, 40),           // first in scan order
      piece("p969-e2r", "red", 40, 60),           // equal cost, later in scan order
    ]);
    const focus = focusTarget(match, "blue", "red", cell(200, 100));
    must(same(focus, cell(40, 40)),
      `(p969-tie-first-minimum) the first-scanned equal-cost enemy (40,40) must hold the aim, got ${show(focus)}`);
  }

  // ---- (f) p969-empty-army: no blue pieces at all. The roster branch costs support*1000 + 0,
  // so the isolated e1 (60,50) still wins over the supported e2; a division by zero would make
  // every cost NaN and the aim fall through to the capital (200,100).
  {
    const match = room([
      piece("p969-e1", "red", 60, 50),            // isolated
      piece("p969-e2", "red", 30, 50),            // supported
      piece("p969-f1", "red", 29, 49),
      piece("p969-f2", "red", 31, 51),
    ]);
    const capital = cell(200, 100);
    const focus = focusTarget(match, "blue", "red", capital); // a side with no pieces at all
    must(same(focus, cell(60, 50)),
      `(p969-empty-army) with no own pieces the least-supported enemy (60,50) must still be the aim, got ${show(focus)}`);
    must(!same(focus, capital),
      `(p969-empty-army) the aim must not fall through to the capital on an empty roster, got ${show(focus)}`);
  }

  // ---- (g) p969-friend-radius-wrap: the army at x=315; e1 at x=319 whose only friend f1 sits
  // at x=0 IS supported (wrap delta 1), e2 at x=100 is isolated. Wrapped: e1 costs 1000+4,
  // e2 costs 105 -> e2 wins. Raw |dx| calls e1 isolated (|319-0| = 319) and it wins at cost 4.
  {
    const match = room([
      piece("p969-g1", "blue", 315, 50),
      piece("p969-e1", "red", 319, 50),           // wrap-friend at x=0
      piece("p969-f1", "red", 0, 50),             // across the seam from e1
      piece("p969-e2", "red", 100, 50),           // isolated
    ]);
    const focus = focusTarget(match, "blue", "red", cell(200, 100));
    must(same(focus, cell(100, 50)),
      `(p969-friend-radius-wrap) the enemy whose only friend is across the seam IS supported, so the isolated (100,50) must win, got ${show(focus)}`);
  }

  console.log("PB969_OK concentration aim pinned");
}