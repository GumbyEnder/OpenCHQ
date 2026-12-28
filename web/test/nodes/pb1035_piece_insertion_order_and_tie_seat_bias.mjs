// pb1035_piece_insertion_order_and_tie_seat_bias — PB-1035: the match.pieces INSERTION ORDER as
// coded at base 3368367, pinned so a later DOSBox answer (PB-256 lane: whether the original's
// piece table is seat-ordered, and which seat wins an equal-length contested-cell tie) shows up
// here as a deliberate red, not a silent drift. The insertion order is what the equal-length
// contested-cell tie rides on: the walk queue (move.mjs:1352-1354) sorts by path length and the
// sort is stable, so among equal lengths the ARRAY ORDER walks first, the first walker occupies
// the contested cell and the other engages from its own cell (PB-1031 arm C, 081458e lane).
// This pin grades the order the engine produces; it does not re-grade the tie resolution itself.
// No product code changes.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-256 open, not confirmed from the exe"
//
// AC1 CENSUS — the piece-insertion sites at base 3368367:
//   DEAL    match.mjs:412 `pieces: openingPiecesOnBoard` — the match is born with the array
//     openingPieces() builds; match.mjs:93-137 is the whole builder:
//       :95   the 2023 guard returns the empty array (the year deals SITES, deal.mjs, not pieces)
//       :99   the concealed-9999 guard returns the empty array (PB-502: both sides buy their
//             army out of the generator's 10000)
//       :100  openingForce(year) — dispositions.json's captured round-0 army, or null
//       :103  `for (const side of ["blue", "red"])` — the side loop: BLUE BLOCK FIRST, then red;
//             within a side the dispositions row order, one push per row (:118), id
//             `<side>:open:<kind>:<serial>` with one serial per side (:113-114, :123)
//       :128-136 the no-capture fallback: the fixed four-piece opening, blue land, blue sea,
//             red land, red sea (no shipped year reaches it: the three file years are captured,
//             2023/9999 guard out above)
//     The builder takes NO seed: the initial array is seed-invariant by construction (the
//     match seed rides capitals and the 2023 site deal, never the piece order).
//   BUYS    economy.mjs:418 `match.pieces.push(piece)` — the ONLY later append in the engine:
//     a bought unit lands at the END of the array, id `<side>:<kind>:<serial>` from seat.bought
//     (:387-394). Filing order decides the tail: the T-032 harness files blue first
//     (FILE_SEQUENCE base), so a same-round blue buy appends before a red buy.
//   SANDBOX layouts.mjs:198 `.concat(built)` — a saved-layout load rebuilds one side's pieces;
//     not a match path, cited so the census is complete.
//   NO APPEND, order-preserving replacements: deaths filter the array and keep the survivors'
//     relative order (combat.mjs:1037, air.mjs:1080/1207, move.mjs:1110/1747, economy.mjs:710);
//     blasts/nuke strikes replace with `hits.survivors` (blast.mjs:171, nukestrike.mjs:442).
//     There is NO piece-split path in the engine (the card's "splits" has no counterpart), and
//     a capture adds no piece — ownership moves via owners.mjs setOwner, the army does not.
//   TIE     move.mjs:1352-1354 walkQueue = pieces with paths, sorted by path length; the sort
//     is stable, so equal lengths keep match.pieces order. The occupant is the earlier array
//     slot — positional, not a seat (PB-1031 arm C swapped the array and the outcome swapped
//     with it). What makes it a SEAT question is the insertion order above: the deal emits the
//     blue block first, so between two deal-time pieces of equal path length blue is always the
//     earlier slot.
//
//   WHAT THE EXISTING PINS ALREADY COVER (citations; this pin does not re-grade them):
//     (a) the tie resolution itself: pb1031 arm C (081458e lane) — equal 1-step paths, the
//         earlier array slot occupies, swapping the array swaps the occupant, "no side bias as
//         coded" AT FIXTURE LEVEL. This pin owns the ORDER the resolution reads, not the walk.
//     (b) the deal armies' CONTENT: pb633/pb646/pb788/pb792 lanes (layout decode, seat table,
//         aircraft rows, entrenched flags). This pin grades the ARRAY ORDER, not the rows.
//     (c) purchase ids and the bought namespace: the economy pins on `<side>:<kind>:<serial>`
//         (T-013b collision note at match.mjs:111-112). This pin grades WHERE the bought piece
//         lands in the array, not its id.
//   DARK RUNGS THIS PIN ADDS:
//     A. the deal-time array order per era: blue block strictly before red block, no
//        interleaving, the exact id sequence rebuilt from the dispositions rows, seed-invariant.
//        No lane pin grades the ORDER; pb1031 arm C grades the resolution on a hand-built array.
//     B. the empty-deal eras: 2023 and 9999 open with a zero-length array.
//     C. the buy append: a bought unit lands at the END, the deal block behind it untouched,
//         in filing order. No lane pin grades the append POSITION.
//
//   AC2 MEASUREMENT (the card's bot-vs-bot leg; instrument, not a pin arm):
//     tools/pb1035_tie_seat_probe.mjs — the T-032 harness loop (PB-257a plan-clone, FILE_SEQUENCE
//     filing, tickMatch) replicated verbatim with a per-round equal-length contested-cell scan;
//     the harness itself is a run-on-load script and carries no such observation. Scan shape
//     control: /mnt/nas/host-ops/openchq/pb1035/pb1035_scan_control.mjs — the arm-C fixture reds
//     one tie group, a friendly stack reds zero, unequal paths red zero (PB1035_SCAN_CONTROL OK).
//     Window: 5 eras x {3:3, 5:5, 5:2} x seeds 1942/1943/1944 x both seat assignments (mirror),
//     50 rounds, file-order base; JSON per combination under /mnt/nas/host-ops/openchq/pb1035/.
//     RESULT: 90 matches (5 eras x {3:3, 5:5, 5:2} x seeds 1942/1943/1944 x both seat
//     assignments, 50 rounds, file-order base) -> 18 tie groups, ALL of them 1918 and ALL the
//     same single event: round 5, empty cell (150,25), blue:open:cruiser:18 (array index 18) vs
//     red:open:submarine:14 (index 35), both 1-step paths. Blue occupied 18/18, red 0/18,
//     neither 0; held-cell shape 0. 1942/1986/2023/9999: zero ties inside 50 rounds (1942's
//     30-round diagnostic: 201 multi-piece destination groups, all same-side, zero opposing).
//     Read: the bias is POSITIONAL and systematic for deal-time pieces - the deal emits the blue
//     block first, the walk queue sorts stably, so the earlier array slot (always blue among
//     deal-time pieces) takes the cell. Not a seat rule in the tie code (pb1031 arm C swapped the
//     array and the winner swapped with it); it rides the insertion order pinned below. No
//     bought-piece tie was observed inside the window, so the buy-append arm grades at the door.
//
//   Honest notes: whether the ORIGINAL's piece table is seat-ordered, and which seat the original
//   gives an equal-length contested-cell tie to, is not confirmed from the exe (PB-256/DOSBox
//   lane) — recorded, not fixed here (tests-only card). The measurement's ties are all deal-time
//   piece pairs; no bought-piece tie was observed inside the window, so the buy-append arm is
//   graded at the engine door, not from live play. The walk queue's stable sort is a JS
//   guarantee the engine leans on; the pin grades the order the sort reads, not the sort itself.
//
// Arms (A/C open real matches on the bundled board; B needs no board):
//   A: 1918/1942/1986 — openingPieces(era) equals the id sequence rebuilt from the dispositions
//      rows (blue rows in order, then red rows in order, `<side>:open:<kind>:<serial>`); no side
//      interleaving; openMatch("1942") gives the same id sequence at seeds 1942/1943/1944.
//   B: 2023 and 9999 — openingPieces is the empty array and openMatch opens zero pieces at
//      three seeds each.
//   C: 1942 — a funded buy at an empty own site appends `<side>:infantry:1` at the END of the
//      array with the whole deal block behind it unchanged; the second seat's buy appends after
//      the first (filing order), everything before it unchanged.
//
// Mutants: web/test/mutants/pb1035_piece_insertion_order_and_tie_seat_bias_mutants.py
//   M-1 deal-side-loop-reversed -> {A}; M-2 2023-guard-removed -> {B}; M-3 buy-unshift -> {C}.
//   standalone: node web/test/nodes/_only.mjs pb1035_piece_insertion_order_and_tie_seat_bias.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1035_piece_insertion_order_and_tie_seat_bias.mjs node web/test/run.mjs
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch, openingPieces, ERAS } from "../../server/match.mjs";
import { openingForce } from "../../server/dispositions.mjs";
import { buy } from "../../server/economy.mjs";
import { wrapX } from "../../server/move.mjs";

export const name = "pb1035_piece_insertion_order_and_tie_seat_bias";

const LABEL = "remake characterization; PB-256 open, not confirmed from the exe";

const failures = [];
function armFail(arm, message) {
  failures.push(arm + ": " + message + " - " + LABEL);
}
function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}
function eq(arm, what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    armFail(arm, what + ", expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

const SEEDS = [1942, 1943, 1944];
const CAPTURE_ERAS = ["1918", "1942", "1986"];
const EMPTY_ERAS = ["2023", "9999"];

// The id sequence the deal loop produces, rebuilt from the same rows it reads: one serial per
// side, incremented per row, id `<side>:open:<kind>:<serial>` (match.mjs:113/123). The collision
// while-loop at :114 never fires on this data — the serial is unique per row — so the rebuild is
// exact; if a data change ever made it fire, this arm reds by name, which is the point.
function expectedDealIds(era) {
  const force = openingForce(era);
  if (!force) return null;
  const ids = [];
  for (const side of ["blue", "red"]) {
    let serial = 0;
    for (const row of force.sides[side]) {
      ids.push(`${side}:open:${row.kind}:${serial}`);
      serial += 1;
    }
  }
  return ids;
}

export async function run() {
  const board = boardPayload();

  // ---- arm A: the deal-time order — blue block, then red block, seed-invariant ----------------
  {
    const arm = "A";
    for (const era of CAPTURE_ERAS) {
      const expected = expectedDealIds(era);
      must(arm, expected !== null, era + ": the census assumes a captured force for this era");
      if (!expected) continue;
      const ids = openingPieces(era).map((p) => p.id);
      eq(arm, era + ": the deal array is exactly the dispositions rows, blue block then red block",
        ids, expected);
      const sides = openingPieces(era).map((p) => p.side);
      const firstRed = sides.indexOf("red");
      const lastBlue = sides.lastIndexOf("blue");
      must(arm, firstRed === -1 || lastBlue === -1 || lastBlue < firstRed,
        era + ": the array interleaves sides (a red piece before the last blue piece)");
      // the open-match path carries the same order, and the seed moves nothing
      const sites = matchSites(era, board);
      const perSeed = SEEDS.map((seed) =>
        openMatch(era, sites, { seed }).pieces.map((p) => p.id));
      eq(arm, era + ": openMatch is seed-invariant (the builder takes no seed)",
        perSeed.map((seq) => seq.length === expected.length), [true, true, true]);
      eq(arm, era + ": all three seeds give the same id sequence",
        [JSON.stringify(perSeed[0]) === JSON.stringify(perSeed[1]),
         JSON.stringify(perSeed[1]) === JSON.stringify(perSeed[2])], [true, true]);
      eq(arm, era + ": the openMatch order equals the rebuilt deal order", perSeed[0], expected);
    }
  }

  // ---- arm B: the empty-deal eras — 2023 and 9999 open with nothing ----------------------------
  {
    const arm = "B";
    for (const era of EMPTY_ERAS) {
      eq(arm, era + ": openingPieces is the empty array", openingPieces(era), []);
      const sites = matchSites(era, board);
      for (const seed of SEEDS) {
        eq(arm, era + " seed " + seed + ": openMatch opens zero pieces",
          openMatch(era, sites, { seed }).pieces.length, 0);
      }
    }
  }

  // ---- arm C: the buy append — the END of the array, the deal block behind it untouched --------
  {
    const arm = "C";
    const sites = matchSites("1942", board);
    const match = openMatch("1942", sites, { seed: 1942 });
    const dealIds = match.pieces.map((p) => p.id);
    const dealLen = dealIds.length;
    must(arm, dealLen > 0, "1942 must open with pieces for the append arm to mean anything");
    if (!dealLen) return;
    match.sides.blue.cash = 100000;
    match.sides.red.cash = 100000;
    // an own site whose cell no opening piece stands on: the buy has somewhere to place
    const occupied = new Set(match.pieces.map((p) => wrapX(p.x) + "," + Number(p.y)));
    const blueHome = match.sites.find((s) => s && s.owner === "blue"
      && !occupied.has(wrapX(s.x) + "," + Number(s.y)));
    const redHome = match.sites.find((s) => s && s.owner === "red"
      && !occupied.has(wrapX(s.x) + "," + Number(s.y)));
    must(arm, Boolean(blueHome) && Boolean(redHome), "no empty own-site cell found for the fixture buys");
    if (!blueHome || !redHome) return;
    const b1 = buy(match, "blue", "infantry", blueHome.x, blueHome.y, board, 3, { allowUnreadySite: true });
    must(arm, b1 && b1.ok === true, "the blue buy was refused: " + JSON.stringify(b1 && b1.error));
    if (!b1 || !b1.ok) return;
    eq(arm, "the bought piece carries the purchase namespace id", b1.piece.id, "blue:infantry:1");
    eq(arm, "the buy appends: the array grew by one", match.pieces.length, dealLen + 1);
    eq(arm, "the bought piece is the LAST slot", match.pieces[match.pieces.length - 1].id, "blue:infantry:1");
    eq(arm, "the deal block behind the buy is untouched",
      match.pieces.slice(0, dealLen).map((p) => p.id), dealIds);
    const r1 = buy(match, "red", "infantry", redHome.x, redHome.y, board, 3, { allowUnreadySite: true });
    must(arm, r1 && r1.ok === true, "the red buy was refused: " + JSON.stringify(r1 && r1.error));
    if (!r1 || !r1.ok) return;
    eq(arm, "the second seat's buy appends after the first (filing order)",
      match.pieces.slice(dealLen).map((p) => p.id), ["blue:infantry:1", "red:infantry:1"]);
    eq(arm, "everything before the two buys is still the deal block",
      match.pieces.slice(0, dealLen).map((p) => p.id), dealIds);
  }

  if (failures.length) throw new Error(failures.join(" | "));
}