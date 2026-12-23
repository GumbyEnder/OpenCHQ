// PB-935 — the measured speed ordering: over the SAME open ground, tracks arrive before foot.
//
// Source: PB-935 card (openchq-pm-bot #18600) + the 2026-12-23 13:10 ET live Movement playtest on
// 91b5a64 (1942 Blue r0-r10: the tank walked 6 cells in 8 rounds, exact to its ETA preview, and
// the infantry covered 5 of 6 cells by r10 on an 11-round preview - tank faster than infantry,
// Manual p.9 / p.21-23) + the config block's own Manual p.9 citation ("tank at most 2x infantry").
//
// VERIFY-FIRST survey on base 0358e820 - what already pins the three seams the card names:
//   (b) ETA preview vs actual arrival: FULLY pinned by move_eta.mjs (PB-096) - every leg issues a
//       real order, walks it with advance() until the unit stands on the destination, and requires
//       the quote to equal that round, with both retired formulas excluded by construction. Not
//       re-pinned here.
//   (c) entrenchment clearing on move: pinned on BOTH paths - pb920_move_refusal_guards grades the
//       issueOrder write order (an accepted move order ends digging, repairing and pinning, Manual
//       p.22) and pb906_entrench_tick_guards grades the tickEntrench stillness reset, each with
//       its own mutant battery (pb920_move_refusal_mutants.py, pb906_entrench_tick_mutants.py).
//       Not re-pinned here.
//   (a) the measured tank-vs-infantry ordering on identical terrain: THE GAP. speeds.mjs grades
//       the config table's orderings only (move.cellsPerRound, source STAND-IN/UNMEASURED);
//       move_eta grades each unit's rate and its own quote==arrival SEPARATELY and never compares
//       the two arrivals; and no mutant battery touches the per-kind meter fill that actually
//       gives tracks their speed (grep across web/test/mutants/: zero ordering hits on
//       kindAllowance / billPieceMeters / walkRounds' fill). The engine's speed fact is the 0x6FE
//       allowance (DS:0x19a6, dumped live 2026-11-12 - decompiled.c 4381-4595: infantry code 1
//       fills 12, tank code 2 fills 24) priced against the terrain step cost (DS:0x1976): on open
//       ground the infantry needs two rounds of fill per step, the tank needs one. This pin
//       measures that fact on the served extract and grades the ordering the manual binds.
//
// Arms (each measurement walks a real order with the real engine; OPENCHQ_WEB_DATA is the
// battery driver's scratch dir):
//   a  the measured ordering: over one 7-cell open-land run, the tank's measured arrival round is
//      strictly earlier than the infantry's, and both units actually arrive. Each unit walks its
//      OWN board - PB-122's column discipline (advance()'s closest-first walk queue) keeps a
//      train on one board, which would confound the measurement.
//   b  the preview ordering: the same run quoted through the real order the player gives
//      (issueOrder's rounds - the "N rounds to walk" the page prints) puts the tank strictly
//      earlier than the infantry, before anything walks.
//   c  the Manual p.9 band: the infantry's arrival is at most 2x the tank's (measured; the
//      config block's own citation "tank at most 2x infantry"). The band is the manual's claim;
//      the ordering alone (arm a) would not catch a tank that merely stopped being fast.
//   d  the accessor ordering through the engine's own doors: cellsPerRound(tank) >
//      cellsPerRound(infantry) AND kindAllowance(kindCodeOf(tank)) >
//      kindAllowance(kindCodeOf(infantry)) - the table ordering speeds.mjs grades is only real
//      through the accessors the walk actually reads.
//
// PORT DECISION, stated so no arm overclaims: the ABSOLUTE round numbers (9 vs 16 on this extract)
// are the port's per-round meter arithmetic - advance() is one pass, and the live server maps
// passes to wall-clock rounds, which is why the live playtest saw 6 cells in 8 rounds for the tank
// and 5-of-6 cells by r10 for the infantry: the same ordering, different absolutes. What is pinned
// here is the ordering and the p.9 band; the absolutes are port arithmetic (PB-610's 0x6FE budget
// read against the served extract), not a manual claim.
//
// The mutation instrument is web/test/mutants/pb935_measured_speed_order_mutants.py.
import { boardPayload, CELL_W } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, advance, wrapX } from "../../server/move.mjs";
import { cellsPerRound, kindAllowance, kindCodeOf, landPace } from "../../server/rules.mjs";
import { upkeepResources } from "../../server/resources.mjs";

export const name = "pb935_measured_speed_order";

function piece(id, kind, domain, x, y) {
  return {
    id, side: "blue", kind, domain,
    x, y, path: [], credit: 0, pace: 1, strength: 100, maxStrength: 100,
    transport: false, entrenched: false, pinned: false, fighting: null,
  };
}

// Walk the order with the real engine and return the round the unit stands on the destination
// (the same measurement move_eta runs - PB-096's discipline). 0 means it never arrived.
function measureArrival(match, id, tx, ty) {
  const walker = match.pieces.find((p) => p.id === id);
  for (let round = 1; round <= 400; round++) {
    match.round = round;
    advance(match);
    if (wrapX(walker.x) === wrapX(tx) && walker.y === ty) return round;
    // PB-670: one pass = advance, then the round bill fills the piece's meter.
    upkeepResources(match);
  }
  return 0;
}

// One unit, one board, one 7-cell order: quote (what the player sees) + arrival (what happens).
function measure(kind, run_) {
  const match = openMatch("1986");
  match.clock = "running";
  const p = piece("blue:" + kind, kind, "land", run_.x, run_.y);
  match.pieces = [p];
  const ordered = issueOrder(match, "blue", "blue:" + kind, run_.x + 7, run_.y);
  if (!ordered.ok) return { quote: 0, arrived: 0, refused: true };
  return { quote: Number(ordered.rounds) || 0, arrived: measureArrival(match, "blue:" + kind, run_.x + 7, run_.y), refused: false };
}

export async function run(ctx) {
  const { fail } = ctx;
  let arm = "a";
  const expect = (condition, message) => {
    if (!condition) fail("pb935 arm " + arm + ": " + message);
  };

  const board = boardPayload();
  if (!board || !Array.isArray(board.cells)) {
    fail("pb935 arm a: the board cells are missing - the test cannot run");
    return;
  }
  const terrain = (x, y) => board.cells[y * CELL_W + wrapX(x)];
  const open = (x, y) => landPace(terrain(x, y)) === 1;

  // The same geometry move_eta scans for: a straight run of ten open land cells, ordered over the
  // first seven. Found on the served extract, never remembered as a coordinate.
  let run_ = null;
  for (let y = 2; y < 134 && !run_; y++) {
    for (let x = 2; x < 306 && !run_; x++) {
      let ok = true;
      for (let k = 0; k < 10; k++) if (!open(x + k, y)) { ok = false; break; }
      if (ok) run_ = { x, y };
    }
  }
  if (!run_) {
    fail("pb935 arm a: no open land run of ten cells on the board - the test cannot run");
    return;
  }

  const tank = measure("tank", run_);
  const infantry = measure("infantry", run_);

  // ---- arm a: the measured ordering ------------------------------------------------------------
  arm = "a";
  expect(!tank.refused && !infantry.refused,
    "the order must be accepted for both units - " + JSON.stringify({ tank, infantry }));
  expect(tank.arrived > 0 && infantry.arrived > 0,
    "both units must actually arrive (tank=" + tank.arrived + ", infantry=" + infantry.arrived + ")");
  expect(tank.arrived < infantry.arrived,
    "over the same open ground the tank must arrive strictly earlier than the infantry (tank r" +
    tank.arrived + " vs infantry r" + infantry.arrived + ") - Manual p.9");

  // ---- arm b: the preview ordering ---------------------------------------------------------------
  arm = "b";
  expect(tank.quote > 0 && infantry.quote > 0,
    "the preview must quote both walks (tank=" + tank.quote + ", infantry=" + infantry.quote + ")");
  expect(tank.quote < infantry.quote,
    "the quoted ETA the player sees must put the tank strictly earlier than the infantry over the " +
    "same run (tank " + tank.quote + " vs infantry " + infantry.quote + ")");

  // ---- arm c: the Manual p.9 band ----------------------------------------------------------------
  arm = "c";
  expect(tank.arrived > 0 && infantry.arrived > 0,
    "both units must actually arrive for the band to mean anything (tank=" + tank.arrived +
    ", infantry=" + infantry.arrived + ")");
  expect(infantry.arrived <= 2 * tank.arrived,
    "the infantry's walk is at most 2x the tank's (Manual p.9, via the config block's own " +
    "citation): infantry r" + infantry.arrived + " vs tank r" + tank.arrived);

  // ---- arm d: the ordering through the engine's own accessors -------------------------------------
  arm = "d";
  const tankPiece = piece("blue:t", "tank", "land", run_.x, run_.y);
  const footPiece = piece("blue:i", "infantry", "land", run_.x, run_.y);
  expect(cellsPerRound(tankPiece) > cellsPerRound(footPiece),
    "cellsPerRound must order tracks above foot (tank " + cellsPerRound(tankPiece) +
    " vs infantry " + cellsPerRound(footPiece) + ")");
  const tankAllow = kindAllowance(kindCodeOf(tankPiece));
  const footAllow = kindAllowance(kindCodeOf(footPiece));
  expect(tankAllow > footAllow,
    "the 0x6FE allowance must order tracks above foot (tank code " + kindCodeOf(tankPiece) +
    " fills " + tankAllow + " vs infantry code " + kindCodeOf(footPiece) + " fills " + footAllow +
    ", DS:0x19a6)");
}