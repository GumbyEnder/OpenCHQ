// pb1038_buy_window_capital_loss_timer_truncation — PB-1038: the buy window after a capital loss
// as coded at base 3368367, and the 8-bit timer-truncation question (PB-684(3), PB-589 deviation
// 3), pinned so a later DOSBox answer shows up here as a deliberate red, not a silent drift. The
// port has NO lockout keyed on capital loss: the only doors between a capital falling and the
// next buy are the round's own ordering (the capture is processed inside tickMatch, which also
// advances the round, tick.mjs:163), the match-over guard that the win check trips on the same
// tick when the LAST capital of the era set falls (economy.mjs:328, tick.mjs:311-355), and the
// per-site readiness timer the pool write leaves behind (readiness.mjs:146-184). A capital takes
// no capture timer — that door is type 3/4 only (economy.mjs:626-633, PB-155). The port stores
// the pooled timer as an unbounded integer; the original's store is a byte at 0x10ae that
// truncates above 255 (decompiled.c:25987, FUN_2dfc_1874) and PB-589 left that truncation
// unfixed. This pin characterizes the coded behaviour; PB-684(3) stays open (DOSBox leg owed)
// and the original's behaviour is not confirmed from the exe. No product changes.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-684(3) open, not confirmed from the exe"
//
// AC1 CENSUS — what a capital loss does to buying at base 3368367:
//   WINDOW   economy.mjs:328 buy() refuses once match.over ("The match is over."), before any
//     charge; the win check fires when a capital changes hands (tick.mjs:311-355, decisiveCapture
//     :139, checkWin :116) and sets over=true, so the losing side's buy window closes on the same
//     tick that ended the match — but only when the falling capital COMPLETES the era's set. A
//     non-fatal loss leaves the window open: the next buy succeeds, priced through a divisor that
//     just dropped (readiness.mjs:99-108 capitalDivisor = 1 + owned capitals of type 1/2 among
//     records 0-63; config/game.json readiness.capitalBase 1, rules.mjs:425-441).
//   TIMER    readiness.mjs:146-184 poolReadiness: scaled = floor(billions * 80 / 3)
//     (priceScaleNumerator/Denominator), base = floor(scaled / caps), total = base + the scan's
//     remaining timers, count = the listed sites with the build site counted twice, timer =
//     floor(total / count) with +1 when the remainder exceeds count/2. The store at :182 writes
//     an unbounded integer (entry.readyRound = readyAt) — no byte mask, so no counter wraps at
//     256 as coded. The capture handler writes a timer ONLY for type 3/4 (economy.mjs:626-633,
//     round + captureRounds 15); capitals (1/2) and oil fields (5) take no capture timer
//     (PB-155's door, cited not re-graded).
//   GEOMETRY 1942 capitals: London(10,blue) Berlin(11,red) Paris(17,red) Tokyo(35,red)
//     Washington(62,blue) Moscow(63,blue); capitalSet.list 10,11,17,35,62,63, missing [].
//     d2(Paris,Berlin) = 137 < 401 — Paris sits INSIDE Berlin's pool radius, so a Paris loss
//     moves the divisor AND the pool count at once; d2(Tokyo,Berlin) = 12546 >= 401 — a Tokyo
//     loss moves the divisor alone. The clean single-variable comparison below uses Tokyo.
//     Berlin's pool at the opening: 12 red record sites inside the radius (ids 2,3,7,11,12,14,
//     15,17,19,21,23,26), listed count 13 with the build site twice.
//   MEASURED probe: /mnt/nas/host-ops/openchq/pb1038/probe-nodata.stdout and probe-extract.stdout
//     (both roots, rc=0). Intact: divisor 4, base floor(266/4)=66, timer floor(66/13)=5. After
//     the Tokyo loss: divisor 3, base floor(266/3)=88, timer floor(88/13)=6 remainder 10 > 6.5
//     -> 7. Fatal (all three): over=true on the third capture, buy refused, cash untouched.
//     Capturer at a just-captured capital: no timer written by the capture, buy succeeds at once.
//     8-bit window: caps 1 (zero owned capitals), pool count 2, 20b tank -> timer 266 stored
//     unbounded; the exe's byte store would hold 266 & 0xff = 10.
//   CONFIG readiness block (config/game.json): radiusSq 401, priceScaleNumerator 80,
//     priceScaleDenominator 3, capitalBase 1, captureRounds 15 — exactly the five keys
//     readinessRules() reads (rules.mjs:425-441). No truncation or wrap key exists.
//   PINS    pb155_capture grades the type-3/4 capture timer and its buy gate, and that a capital
//     pays nothing (capture side); pb1023 arm C-iii grades the over-guard refusal text on a
//     hand-set over=true; pb147_buy_over grades the page-side over lock; pb403/pb406/
//     capital_win grade the win chain itself; pb589_readiness_exe grades the divisor arithmetic
//     on a hand-built fixture (cases A/B/C, every timer under 256); pb154_readiness grades the
//     formula and the 20b price scaling (base 266 divided by count 7/8 -> 38, never stored
//     above 255); pb292_readiness grades the divisor direction; pb371_buy_flow grades buy
//     mechanics (charge + piece in one call, a refused buy charges nothing); pb934/pb940/pb902
//     grade the buy gates. DARK SEAMS this pin adds: (i) the divisor drop through a REAL capital
//     capture and the lengthened cooldown it leaves at the next buy; (ii) the buy on the loss
//     round with the capital still intact; (iii) the capturer's immediate buy at a just-captured
//     capital — the capital door writes no lockout; (iv) a pooled timer stored above 255
//     unbounded — the PB-684(3) subject, which no pin reaches.
//   DARKNESS probe: the four candidate levers below were each applied at base and the arm sets
//     measured through both legs before the battery was written (M-1 {A,B}, M-2 {B}, M-3 {C},
//     M-4 {D}); evidence in the battery's log and /mnt/nas/host-ops/openchq/pb1038/.
//
// Arms (the card's, as coded):
//   A: a buy on the round of the capital loss (pre-tick, capital intact): succeeds, charged the
//      row's own price, tired the build site with the INTACT divisor (card arm (a)).
//   B: a buy on the next round (post-tick): B1 after a non-fatal loss — divisor 3, cooldown
//      lengthened 5 -> 7; B2 after the fatal loss — refused "The match is over.", cash and
//      pieces untouched (card arm (b)).
//   C: the capital door writes no lockout: the capture leaves the capital's timer untouched and
//      the capturer buys at the just-captured capital at once (card arm (c) — "if one exists":
//      as coded, no capital-loss lockout exists; the type-3/4 door is pb155's, cited).
//   D: no counter wraps at 256 as coded: the caps=1 / pool-2 / 20b window stores 266 unbounded
//      where the exe's byte store would hold 10 (card arm (d)).
//
// Honest notes: PB-684(3) stays open — whether the ORIGINAL's byte-store truncation is reachable
// in a live match is not confirmed from the exe (DOSBox leg owed). Statically, in 1942 a
// zero-capital side's window closes with the match (the win check fires on the same tick), but
// 2023 opens with BOTH its capitals unheld (site ids 60,39 on the bundled board, 41,53 on the
// extract — the ids differ by root, the fact does not), checkWin blocks, and caps=1 is a
// STARTING state there: the >255 window is reachable in a live 2023 match without ending it.
// Whether the exe's 2023 capital set matches is unconfirmed. PB-589's deviations 4 (subtype<3 vs
// type 1/2) and 5 (era index 0x19e==4 -> era string) stay open and are NOT graded here. Arm B's
// "next round" is graded as the post-tick engine moment: the port advances the round inside
// tickMatch (tick.mjs:163), so the capture tick both loses the capital and moves the round —
// pre-tick/post-tick is the only ordering the port has. Arms A and B1 share the capitalDivisor
// door (measured: M-1 reds {A,B}) — a strict one-mutant-per-arm bijection is not reachable
// because A's only non-vacuous content (the intact-divisor timer) and B1's (the post-loss
// divisor) read the same line; flagged per PB-1037 / PM ruling #20081. Arm C's exact post-buy
// timer (measured 14 = round 1 + 13) is census, not assertion: asserting it would drag C into
// M-1's divisor door and widen M-1 to {A,B,C}; C grades the lockout's absence, not the value.
// The facts are root-invariant for everything asserted here: the bundled board and the extract
// give the same 1942 rows and the same timers (measured both ways, probe logs; the only diff
// between the roots is the 2023 capital ids, which this pin does not grade), so the legs grade
// without OPENCHQ_DATA and the real account database is never opened.
//
// What fails if this node is removed: the buy window after a capital loss is ungraded — a change
// to capitalDivisor, the over-guard's position, the capture timer's type test, or the width of
// the readiness store would all pass silently, and the >255 window (PB-684(3)'s subject) has no
// other pin in the tree.
//
// Mutants: web/test/mutants/pb1038_buy_window_capital_loss_timer_truncation_mutants.py
//   M-1 divisor-blind -> {A, B}; M-2 over-guard-off -> {B}; M-3 capital-capture-timer -> {C};
//   M-4 eight-bit-truncate -> {D}.
//   standalone: node web/test/nodes/_only.mjs pb1038_buy_window_capital_loss_timer_truncation.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1038_buy_window_capital_loss_timer_truncation.mjs node web/test/run.mjs
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { buy } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { capitalDivisor, isSiteReady, readyRoundOf, readinessNeighbours } from "../../server/readiness.mjs";
import { priceOf } from "../../server/rules.mjs";

export const name = "pb1038_buy_window_capital_loss_timer_truncation";

const LABEL = "remake characterization; PB-684(3) open, not confirmed from the exe";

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

// The 1942 rows this pin grades (census above): Berlin is the build site, Tokyo the capital that
// falls in the clean comparison (outside Berlin's pool radius in both worlds), Paris the capital
// the capturer buys at in arm C, Leningrad a red non-capital city for the fatal-loss refusal.
const BERLIN = 11;
const TOKYO = 35;
const PARIS = 17;
const LENINGRAD = 3;
const RED_CAPITALS = [BERLIN, PARIS, TOKYO];
const TIMER_INTACT = 5; // divisor 4: base floor(266/4)=66 over count 13 -> floor(66/13)=5
const TIMER_LOST = 7; // divisor 3: base floor(266/3)=88 over count 13 -> 6, remainder 10 > 6.5 -> 7
const STORED_266 = 266; // caps 1, count 2, 20b tank: floor(floor(533/1)/2) = 266

const siteOf = (match, id) => match.sites.find((s) => s && Number(s.id) === Number(id));

// pb403's take(): one land piece stands on the site, one tick, the capture event out, pieces back.
function take(match, side, id) {
  const site = siteOf(match, id);
  const piece = { id: side + ":probe:" + id, side, domain: "land", kind: null, x: site.x, y: site.y, path: [] };
  const kept = match.pieces;
  match.pieces = [piece];
  const { events } = tickMatch(match);
  match.pieces = kept;
  const capture = (events || []).find((e) => e.type === "capture" && Number(e.site) === Number(id));
  if (!capture) armFail("?", "no capture event at site " + id + ": " + JSON.stringify((events || []).map((e) => e.type)));
  return capture;
}

function fresh() {
  const match = openMatch("1942", matchSites("1942"));
  match.clock = "running";
  match.pieces = [];
  match.sides.blue.cash = 100000;
  match.sides.red.cash = 100000;
  return match;
}

export async function run() {
  const board = boardPayload(process.env, "1942");

  // ---- A: a buy on the round of the capital loss (pre-tick, capital intact) ----
  {
    const match = fresh();
    eq("A", "round at the opening", match.round, 0);
    eq("A", "red capitalDivisor with all three capitals intact", capitalDivisor(match, "red"), 4);
    const berlin = siteOf(match, BERLIN);
    const before = match.sides.red.cash;
    const result = buy(match, "red", "infantry", berlin.x, berlin.y, board);
    must("A", result && result.ok, "the buy on the loss round was refused: " + JSON.stringify(result && result.error));
    if (result && result.ok) {
      eq("A", "cash charged the row's own price", before - match.sides.red.cash, priceOf("infantry"));
      eq("A", "infantry filed", match.pieces.filter((p) => p.side === "red" && p.kind === "infantry").length, 1);
      // The capital has not fallen in engine time yet: the intact divisor prices the cooldown.
      eq("A", "Berlin tired with the intact divisor (timer " + TIMER_INTACT + ")", readyRoundOf(berlin), match.round + TIMER_INTACT);
    }
  }

  // ---- B: a buy on the next round (post-tick) ----
  {
    // B1: non-fatal loss — Tokyo falls, the match continues, the divisor drops 4 -> 3.
    const match = fresh();
    take(match, "blue", TOKYO);
    eq("B", "round after the capture tick", match.round, 1);
    must("B", match.over === false && match.winner === null,
      "a non-fatal capital loss ended the match: over=" + JSON.stringify(match.over) + " winner=" + JSON.stringify(match.winner));
    eq("B", "red capitalDivisor after the loss", capitalDivisor(match, "red"), 3);
    const berlin = siteOf(match, BERLIN);
    const before = match.sides.red.cash;
    const result = buy(match, "red", "infantry", berlin.x, berlin.y, board);
    must("B", result && result.ok, "the buy on the next round was refused: " + JSON.stringify(result && result.error));
    if (result && result.ok) {
      eq("B", "cash charged the row's own price", before - match.sides.red.cash, priceOf("infantry"));
      eq("B", "Berlin tired with the dropped divisor (timer " + TIMER_LOST + ")", readyRoundOf(berlin), match.round + TIMER_LOST);
      // The characterization itself: the loss lengthened the cooldown, 5 -> 7.
      must("B", TIMER_LOST > TIMER_INTACT,
        "the capital loss did not lengthen the cooldown: intact " + TIMER_INTACT + " vs lost " + TIMER_LOST);
    }
    // The capital takes no capture timer (pb155's capture-side door, measured here for the census:
    // readyRoundOf(Tokyo) stays 0 after the capture; the buy-side consequence is arm C's).
  }
  {
    // B2: fatal loss — all three red capitals fall; the win check ends the match on the third.
    const match = fresh();
    for (const id of RED_CAPITALS) take(match, "blue", id);
    must("B", match.over === true, "the fatal capital loss did not end the match");
    eq("B", "winner", match.winner, "blue");
    const leningrad = siteOf(match, LENINGRAD);
    match.sides.red.cash = 50000; // a known purse; the refusal must not touch it
    const piecesBefore = match.pieces.length;
    const result = buy(match, "red", "infantry", leningrad.x, leningrad.y, board);
    eq("B", "the buy on the next round after the fatal loss is refused", result && result.error, "The match is over.");
    eq("B", "the refusal charged nothing", match.sides.red.cash, 50000);
    eq("B", "the refusal filed nothing", match.pieces.length, piecesBefore);
  }

  // ---- C: the capital door writes no lockout; the capturer buys at once ----
  {
    const match = fresh();
    const paris = siteOf(match, PARIS);
    const beforeCapture = paris.readyRound;
    take(match, "blue", PARIS);
    eq("C", "the capture wrote no timer on the capital", paris.readyRound, beforeCapture);
    const before = match.sides.blue.cash;
    const result = buy(match, "blue", "infantry", paris.x, paris.y, board);
    must("C", result && result.ok,
      "the capturer could not buy at the just-captured capital: " + JSON.stringify(result && result.error));
    if (result && result.ok) {
      eq("C", "cash charged the row's own price", before - match.sides.blue.cash, priceOf("infantry"));
      // The buy went through the pool path and tired the site; the capture had left it ready.
      // (The exact value, 14 = round 1 + 13, is census — see the honest notes; blue's divisor
      // after the capture is 5, also census, so M-1's lever cannot redden this arm.)
      must("C", readyRoundOf(paris) > match.round,
        "the capturer's buy left the capital untired: readyRound " + readyRoundOf(paris) + " at round " + match.round);
    }
  }

  // ---- D: no counter wraps at 256 as coded ----
  {
    // The pb589 fixture shape, one production site and nothing else: caps 1 (zero owned
    // capitals), pool count 2 (the build site listed twice), a 20b unit — the window PB-589's
    // note #3 names. Depot sits on London's real cell (148,30) so the bundled board's terrain
    // mask offers the placement in both roots.
    const match = openMatch("1942", []);
    match.sites = [
      { id: 10, name: "Depot", kind: "city", type: 4, x: 148, y: 30, owner: "blue" },
      { id: 20, name: "RedCity", kind: "city", type: 4, x: 149, y: 70, owner: "red" },
    ];
    match.pieces = [];
    match.round = 0;
    match.sides.blue.cash = 100000;
    match.sides.blue.bought = 0;
    eq("D", "caps at the floor with zero owned capitals", capitalDivisor(match, "blue"), 1);
    const depot = siteOf(match, 10);
    eq("D", "the pool is the build site alone", readinessNeighbours(match, "blue", depot).map((s) => s.id), [10]);
    const before = match.sides.blue.cash;
    const result = buy(match, "blue", "tank", depot.x, depot.y, board);
    must("D", result && result.ok, "the 8-bit-window buy was refused: " + JSON.stringify(result && result.error));
    if (result && result.ok) {
      eq("D", "cash charged the 20b price", before - match.sides.blue.cash, priceOf("tank"));
      eq("D", "the pooled timer stores 266 unbounded", readyRoundOf(depot), match.round + STORED_266);
      must("D", STORED_266 > 255, "the window no longer exceeds a byte: " + STORED_266);
      // The exe's byte store at 0x10ae would hold 266 & 0xff = 10 (decompiled.c:25987); the
      // port does not, and the site is unready until the FULL timer has run.
      must("D", readyRoundOf(depot) !== (STORED_266 & 0xff),
        "the port truncated the timer to the exe's byte: " + (STORED_266 & 0xff));
      eq("D", "the site is still unready at 265", isSiteReady(depot, 265), false);
      eq("D", "the site is ready at 266", isSiteReady(depot, 266), true);
      eq("D", "the buy serial counter does not wrap either", match.sides.blue.bought, 1);
    }
  }

  if (failures.length) throw new Error(failures.join(" | "));
}