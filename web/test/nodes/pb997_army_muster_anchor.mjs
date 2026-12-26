// PB-997: the army pass's MUSTER-SITE ANCHOR - where a bought unit LANDS. Both purchase arms of
// ai_turn_process pick the mask cell nearest the army's focus (wrap-aware Chebyshev, strict < so
// the first minimum in scan order wins), and with no focus they take the first mask cell. This pin
// grades that selection on the shipped contract; the seam is the port's disclosed stand-in for the
// original's mission-queue mustering pick.
//
// MANUAL CHECK, per AC1 against the 70-page edition (/mnt/nas/projects/Command HQ/Manual.pdf,
// per-page pdftotext): the card's premise names "Computer Opponent & Difficulty Levels 1-5".
// Measured: "Computer Opponent" appears on p.16 only (the scenario-setup row: "...or a Computer
// Opponent. 'None' is a special, non-active computer opponent, to be used for practice, or when
// two players want to play at the same computer."), and no difficulty-level text exists anywhere
// in this edition - the same measurement pb983's header records. The difficulty analogue
// (opponentLevel tiers) is pinned at its ENTRY by pb904 + t032_bot_level B2, and its repeat pool
// by t032_bot_level B3; neither is re-armed here. This card's live seam is FORCE PRODUCTION: the
// muster cell of a bought unit.
//
// RE CITES: ai_turn_process @ 107e:3bd0 (decompiled.c 3230-3424) - 3402 finds the cell inside the
// mustering site's ring (calculate_movement_cost(..., kind, 2, 0xc350)) and 3408 creates the unit
// (the pb817 decode). The original's mustering site is select_next_mission's pick over the OWN
// SITES queue; this port does not model that queue and discloses the stand-in twice in its own
// prose: ordersFor's comment (bot.mjs:2801-2802, "the plane lands on the friendly city/base cell
// nearest this army's focus, which is the port's stand-in for the mission queue's mustering-site
// pick") and the infantry loop's comment (bot.mjs:1385-1388). The pin grades the shipped contract
// in prose on the pb904/pb969 convention and adds no ledger marks of either kind.
//
// VERIFY-FIRST CENSUS (house rule #19219 item 3). UNMERGED domain siblings, cited by branch + sha
// per #19544: nas/pb969-ai-turn-strategic-decision-difficulty-guard @
// c2599d9c15627ff7ce823c0d05e4a374038f3d1f grades focusTarget's SELECTION (which enemy cell the
// whole army converges on - 7 arms); it never grades where a purchase lands. nas/pb983-
// ai-opponent-turn-postures-target-selection-difficulty-guard @
// 821021482aea131225b2b961419264817439a721 grades the turn's ENTRY doors on ordersFor.
// nas/pb967-endgame-victory-ceasefire-guard @ 2acd9fc4bc9127cfbd3b8b9a8db8dd5cec0b609f grades
// decisive capture at endgame. Merged coverage cited, not re-armed: pb817 (the kind-0 fallback
// FIRES on an empty concealed board - its three direct calls all pass focus=null and never read
// the landing cell), pb819 (the post-30 witnessed refusal), pb791 (the air gate and that a plane
// is bought - its one non-null-focus call grades the event, never the cell), pb794 (the purchase
// LOOP's budget: charge, floor, cap - its battery anchors the charge block, not the anchor loop),
// pb481/pb797 (the cash floor), pb250 (the cease-fire answer), pb645 (the threat radius),
// t032_bot_combat (the force threshold), pb904 + t032_bot_level (tier entry + repeat pool).
//
// MEASURED DARKNESS, both legs (the probe logs are /mnt/nas/host-ops/openchq/pb997/):
//   (1) zero hits under web/test/mutants/ for the loop's own lines - "const anchor = focus",
//       "gap < best", "CELL_W - dx", "mustering site" - so no battery anchors either copy of the
//       selection (air bot.mjs:1203-1222, infantry bot.mjs:1385-1406);
//   (2) every direct node call to armyInfantryBuy passes focus=null (pb817 :152/:159/:220,
//       pb819 :115/:144/:202), and the only non-null-focus purchase call in the tree (pb791 :184,
//       armyAirBuy) grades bought/event/arm, never the landing cell;
//   (3) the corroboration probe runs the four base pins that touch the purchase arms (pb817,
//       pb819, pb791, pb794) under all five battery mutants: none of them reacts, so the
//       selection rung has no arm anywhere in the tree (log: corroboration.txt).
//
// FIXTURE GEOMETRY (measured, seed 32 deals, synthetic sites are the painter's 3x3 clipped by
// land; the infantry fixture's mask is 22 cells, scan order = id ascending = y-major then x):
//   9999: dealt blue cell (45,51) + S1(10,100)->[10,100] + S2(200,20)->3x3 (199..201,19..21)
//     + S3(1,60)->[1,60] + S4(310,60)->[310,60] + S6(50,30)->3x3 (49..51,29..31).
//     First cell (199,19), last cell (10,100).
//   1986: 30 synthetic land records (the pb791(e) reforce shape) + S5(150,70)->3x3
//     (149..151,69..71); air mask 243 cells, first (132,13).
//
// Arms (the letter is the mutant battery's contract; expected landings are the measured ones):
//   (pb997-anchor-nearest)          A. focus (10,100): the unique d=0 cell wins - the unit lands
//                                     at S1's cell, not at the mask's first cell (199,19)
//   (pb997-anchor-wrap-seam)        B. focus (319,62): (1,60) is 2 cells across the x seam in the
//                                     wrapped metric but 318 in raw |dx|; the unit lands at
//                                     (1,60), where the raw metric would pick (310,60)
//   (pb997-anchor-tie-first-minimum) C. focus (50,28): S6's top row ties at d=1; strict < keeps
//                                     the scan-order first, so the unit lands at (49,29)
//   (pb997-no-anchor-first-cell)    D. focus null: the unit lands at the mask's first cell
//                                     (199,19), the scan-order minimum id
//   (pb997-air-anchor-nearest)      E. the air twin: 1986, focus (150,70) - the aircraft lands at
//                                     S5's own cell, not at the air mask's first cell (132,13)
import { boardPayload, matchSites, CELL_W } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { placementMask } from "../../server/placement.mjs";
import { armyAirBuy, armyInfantryBuy } from "../../server/bot.mjs";

export const name = "pb997_army_muster_anchor";

const LEVEL = 3;
const CASH = 100000;

function infantryFixture() {
  const sites = JSON.parse(JSON.stringify(matchSites("9999")));
  const match = openMatch("9999", sites, { seed: 32 });
  match.opponentLevel = LEVEL;
  seedOwners(match);
  match.sites.push(
    { id: "synth-s1", name: "S1", kind: "city", owner: "blue", x: 10, y: 100 },
    { id: "synth-s2", name: "S2", kind: "city", owner: "blue", x: 200, y: 20 },
    { id: "synth-s3", name: "S3", kind: "city", owner: "blue", x: 1, y: 60 },
    { id: "synth-s4", name: "S4", kind: "city", owner: "blue", x: 310, y: 60 },
    { id: "synth-s6", name: "S6", kind: "city", owner: "blue", x: 50, y: 30 },
  );
  match.sides.blue.cash = CASH;
  return match;
}

function airFixture() {
  const sites = JSON.parse(JSON.stringify(matchSites("1986")));
  const match = openMatch("1986", sites, { seed: 32 });
  seedOwners(match);
  // The pb791(e) reforce shape: 30 land records, no planes, so the air gate's share limb passes.
  match.pieces = [];
  let n = 0;
  for (let i = 0; i < 30; i += 1) {
    n += 1;
    match.pieces.push({
      id: `blue:synth:${n}`, side: "blue", kind: "infantry", domain: "land",
      x: 40 + (n % 20), y: 20 + (n % 10), path: [], pace: 1, strength: 100, maxStrength: 100,
    });
  }
  match.sides.blue.cash = CASH;
  match.sites.push({ id: "synth-s5", name: "S5", kind: "city", owner: "blue", x: 150, y: 70 });
  return match;
}

// The mask's ready cells in the product's own scan order (id ascending). The pin's guards read the
// fixture geometry off this enumeration; the EXPECTED landings are the measured literals above,
// never recomputed with a second copy of the selection loop.
function maskCells(match, side, kind) {
  const board = boardPayload();
  const mask = placementMask(match, side, kind, board);
  if (mask.error || !mask.mask) return null;
  const cells = [];
  for (let id = 0; id < mask.mask.length; id++) {
    if (mask.mask[id] !== 1) continue;
    const x = id % CELL_W;
    const y = (id - x) / CELL_W;
    cells.push({ id, x, y });
  }
  return cells;
}

const wrapD = (ax, ay, bx, by) => {
  const dx = Math.abs(ax - bx);
  return Math.max(Math.min(dx, CELL_W - dx), Math.abs(ay - by));
};
const rawD = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

function drive(match, side, kind, focus, label) {
  const events = [];
  const fired = kind === "infantry"
    ? armyInfantryBuy(match, side, events, LEVEL, focus)
    : armyAirBuy(match, side, events, LEVEL, focus);
  return { fired, events, label };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- the fixture contracts: the geometry the expected landings rest on ------------------------
  const cells = maskCells(infantryFixture(), "blue", "infantry");
  want(Array.isArray(cells) && cells.length === 22, "pb997-anchor-nearest",
    "the infantry fixture's mask must measure 22 ready cells, got " + (cells ? cells.length : "an error"));
  const first = cells && cells[0];
  const last = cells && cells[cells.length - 1];
  want(first && first.x === 199 && first.y === 19, "pb997-anchor-nearest",
    "the fixture's first scan-order cell must be (199,19), got " + (first ? first.x + "," + first.y : "-"));
  want(last && last.x === 10 && last.y === 100, "pb997-no-anchor-first-cell",
    "the fixture's last scan-order cell must be (10,100), got " + (last ? last.x + "," + last.y : "-"));

  // ---- A. the unique nearest cell wins, and it is NOT the first cell ---------------------------
  {
    const arm = "pb997-anchor-nearest";
    const m = infantryFixture();
    const { fired, events, label } = drive(m, "blue", "infantry", { x: 10, y: 100 }, label0("A"));
    want(fired === true, arm, label + ": the kind-0 buy must fire on a funded fixture");
    const row = events.find((e) => e.type === "bot_buy");
    want(Boolean(row), arm, label + ": no bot_buy event was filed: " + JSON.stringify(events));
    if (row) {
      want(row.kind === "infantry" && row.arm === "army-pass-kind0", arm,
        label + ": the event must be the army pass's kind-0 infantry, got " + row.kind + "/" + row.arm);
      want(row.at && row.at.x === 10 && row.at.y === 100, arm,
        label + ": focus (10,100) has a unique d=0 cell; the unit must land at (10,100), got "
          + JSON.stringify(row.at || null));
      const piece = m.pieces.find((p) => p.id === row.pieceId);
      want(piece && piece.x === 10 && piece.y === 100 && piece.kind === "infantry", arm,
        label + ": the created piece must be the infantry at (10,100), got "
          + (piece ? piece.kind + " at " + piece.x + "," + piece.y : "no piece"));
    }
    want(events.filter((e) => e.type === "bot_skip").length === 0, arm,
      label + ": the arm must not skip on a fixture the bytes fund: "
        + JSON.stringify(events.filter((e) => e.type === "bot_skip")));
  }

  // ---- B. the wrapped metric beats the raw one across the x seam -------------------------------
  {
    const arm = "pb997-anchor-wrap-seam";
    // The guard first: the fixture must actually separate the two metrics, or the arm is vacuous.
    const seamCells = cells.filter((c) => wrapD(319, 62, c.x, c.y) === 2);
    want(seamCells.length === 1 && seamCells[0].x === 1 && seamCells[0].y === 60, arm,
      "the guard needs (1,60) to be the unique wrapped d=2 cell of focus (319,62), got "
        + JSON.stringify(seamCells.map((c) => c.x + "," + c.y)));
    want(rawD(319, 62, 1, 60) === 318 && rawD(319, 62, 310, 60) === 9, arm,
      "the guard needs the raw metric to read (1,60) at 318 and (310,60) at 9");
    const m = infantryFixture();
    const { fired, events, label } = drive(m, "blue", "infantry", { x: 319, y: 62 }, label0("B"));
    want(fired === true, arm, label + ": the kind-0 buy must fire");
    const row = events.find((e) => e.type === "bot_buy");
    want(Boolean(row) && row.at && row.at.x === 1 && row.at.y === 60, arm,
      label + ": the unit must land at (1,60), two cells across the seam - the raw metric would "
        + "have picked (310,60) - got " + JSON.stringify((row && row.at) || null));
  }

  // ---- C. a tie at the minimum keeps the scan-order first ---------------------------------------
  {
    const arm = "pb997-anchor-tie-first-minimum";
    const tied = cells.filter((c) => wrapD(50, 28, c.x, c.y) === 1);
    want(tied.length === 3 && tied[0].x === 49 && tied[0].y === 29
      && tied[1].x === 50 && tied[2].x === 51, arm,
      "the guard needs S6's top row (49..51,29) to tie at wrapped d=1 of focus (50,28) in scan "
        + "order, got " + JSON.stringify(tied.map((c) => c.x + "," + c.y)));
    const m = infantryFixture();
    const { fired, events, label } = drive(m, "blue", "infantry", { x: 50, y: 28 }, label0("C"));
    want(fired === true, arm, label + ": the kind-0 buy must fire");
    const row = events.find((e) => e.type === "bot_buy");
    want(Boolean(row) && row.at && row.at.x === 49 && row.at.y === 29, arm,
      label + ": strict < must keep the scan-order first of the tie, so the unit lands at "
        + "(49,29) - a <= mutant lands at (51,29) - got " + JSON.stringify((row && row.at) || null));
  }

  // ---- D. no focus: the scan-order first cell ----------------------------------------------------------------
  {
    const arm = "pb997-no-anchor-first-cell";
    const m = infantryFixture();
    const { fired, events, label } = drive(m, "blue", "infantry", null, label0("D"));
    want(fired === true, arm, label + ": the kind-0 buy must fire");
    const row = events.find((e) => e.type === "bot_buy");
    want(Boolean(row) && row.at && row.at.x === 199 && row.at.y === 19, arm,
      label + ": with no focus the unit must land at the mask's first scan-order cell (199,19) - "
        + "a last-cell mutant lands at (10,100) - got " + JSON.stringify((row && row.at) || null));
  }

  // ---- E. the air twin selects the same way -------------------------------------------------------
  {
    const arm = "pb997-air-anchor-nearest";
    const m = airFixture();
    const airCells = maskCells(m, "blue", "aircraft");
    want(Array.isArray(airCells) && airCells.length === 243, arm,
      "the air fixture's mask must measure 243 ready cells, got " + (airCells ? airCells.length : "an error"));
    want(airCells && airCells[0].x === 132 && airCells[0].y === 13, arm,
      "the air fixture's first scan-order cell must be (132,13), got "
        + (airCells && airCells[0] ? airCells[0].x + "," + airCells[0].y : "-"));
    const { fired, events, label } = drive(m, "blue", "aircraft", { x: 150, y: 70 }, label0("E"));
    want(fired === true, arm, label + ": the air arm must fire on a funded 30-land fixture");
    const row = events.find((e) => e.type === "bot_buy");
    want(Boolean(row), arm, label + ": no bot_buy event was filed: " + JSON.stringify(events));
    if (row) {
      want(row.kind === "aircraft" && row.arm === "army-pass", arm,
        label + ": the event must be the air arm's aircraft, got " + row.kind + "/" + row.arm);
      want(row.at && row.at.x === 150 && row.at.y === 70, arm,
        label + ": focus (150,70) is S5's own cell at d=0; the aircraft must land there, not at "
          + "the air mask's first cell (132,13) - got " + JSON.stringify(row.at || null));
      const piece = m.pieces.find((p) => p.id === row.pieceId);
      want(piece && piece.x === 150 && piece.y === 70 && piece.kind === "aircraft", arm,
        label + ": the created piece must be the aircraft at (150,70), got "
          + (piece ? piece.kind + " at " + piece.x + "," + piece.y : "no piece"));
    }
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb997 ok: the army pass's muster anchor selects the wrap-nearest mask cell of the "
    + "army's focus (first minimum in scan order, the scan-order first cell with no focus), on "
    + "both the infantry kind-0 arm and the air twin");
}

function label0(letter) {
  return "(" + letter + ")";
}