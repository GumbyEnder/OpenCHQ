// Node pin for PB-394: the intel bar's x, per round, and the seat view it explains.
//
// What breaks if this node is removed: the bar's position becomes something every leg re-derives
// from three constants (320 / 15.85 / 20) and its own clock, so "under the bar that round" is a
// claim about the leg's arithmetic rather than about the payload the server sent. PB-158 already
// pins one instant of the pass (pb158_intel_server); this pin walks the pass round by round through
// the same trace the page's `window.__chq.scan()` reports, and needs both directions to hold at
// every instant:
//
//   - every red piece the bar's span covers at that instant is in blue's seat view, and
//   - no red piece outside the span and outside blue's sight is in it (byte-level: the id is not
//     anywhere in the payload's JSON).
//
// Rule: MANUAL p.31 ("a single bar runs across the screen, beneath which all units are revealed")
// and the Q51 measured geometry in web/public/scan.mjs. The round length is the room's own
// roundSeconds (config, 5 s), which is why the sweep is reported in rounds at all: 15.85 s of bar
// against 5 s rounds means the pass is live across four round edges, and each one answers
// differently.
//
// The expected span is computed HERE as a plain interval (`trail <= x < lead`), never by calling
// the server's spanCovers: a pin that asks the function under test what to expect cannot go red on
// a mutant of it. Parity with spanCovers is asserted separately, as its own arm.

import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { forSeat } from "../../server/view.mjs";
import { rules } from "../../server/rules.mjs";
import { scanRoundTrace, scanState, scanSweep } from "../../public/scan.mjs";
import { spanCovers } from "../../server/scan.mjs";

export const name = "pb394_intel_bar";

function fail(message) {
  throw new Error(message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function close(message, actual, expected, tol = 0.01) {
  if (!(Math.abs(Number(actual) - Number(expected)) <= tol)) {
    fail(message + ": " + actual + " is not " + expected + " (+-" + tol + ")");
  }
}

// The bar's span as the manual describes it: the plain interval under the moving bar. No wrap copy
// (the server's own comment says the pass must not hand the scanner the far edge at t=0).
function underBar(x, state) {
  return Number(x) >= state.trail && Number(x) < state.lead;
}

function tank(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, movedRound: -1, strength: 100,
  };
}

// Blue sits at the west edge, so sight (8 cells) covers a small western band and nothing else. One
// red piece stands inside that band as the sight control; the rest sit at columns the bar reaches
// in different rounds (100 at the round-8 edge, 190 at round 9's, 290 at round 10's, and 40/310
// only part-way through a round), so a per-round answer that is really a per-instant answer still
// gets caught by the samples in between.
const FAR = [
  ["red:far40", 40, 120],
  ["red:far100", 100, 121],
  ["red:far190", 190, 122],
  ["red:far290", 290, 123],
  ["red:far310", 310, 124],
];

function board() {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.round = 7;
  // 1986 OPENS AT PEACE (manual p.31, PB-245), and during peacetime the opponent's troops are
  // invisible to sight - only a scan crosses that. This pin is about the bar against SIGHT, so the
  // board is put at war; the peace gate has its own pin (pb245) and must not be what answers here.
  match.peace = { ...(match.peace || {}), active: false };
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 0, y: 15, kind: "city", type: 4, owner: "blue" },
  ];
  match.pieces = [
    tank("blue:home", "blue", 0, 15),
    tank("red:sight", "red", 2, 15),
    ...FAR.map(([id, x, y]) => tank(id, "red", x, y)),
  ];
  match.capitals = { blue: { x: 0, y: 15 }, red: { x: 310, y: 124 } };
  return match;
}

export async function run() {
  // --- the sweep in rounds, from the same pure geometry the page draws with -----------------
  const roundSeconds = Number(rules().roundSeconds);
  eq("the room's round length is config's roundSeconds", roundSeconds, 5);
  const sweep = scanSweep(320, roundSeconds);
  eq("the bar is 20 of 320 columns", sweep.barCells, 20);
  close("the leading edge crosses in 15.85 s", sweep.leadSeconds, 15.85);
  close("so the crossing is 3.17 rounds", sweep.leadRounds, 15.85 / 5);
  close("the trailing edge clears the right 20 columns later", sweep.passSeconds,
    15.85 + (20 * 15.85) / 320);
  close("so the whole pass is 3.37 rounds", sweep.passRounds, (15.85 + (20 * 15.85) / 320) / 5);

  // --- intel arms the pass in the round it was bought --------------------------------------
  const match = board();
  const used = useTool(match, "blue", "intel");
  if (used.error) fail("intel was refused in 1986: " + used.error);
  if (!match.scan || match.scan.side !== "blue") fail("the intel use did not arm a pass");
  eq("the pass is stamped with the round it was bought in", match.scan.round, 7);

  const trace = scanRoundTrace(match.scan.startedAt, match.scan.round, roundSeconds, 320);
  eq("the pass reports one row per round edge plus its end instant",
    trace.rows.map((row) => row.round), [7, 8, 9, 10, 11]);
  eq("only the last row is the pass's end", trace.rows.map((row) => Boolean(row.passEnd)),
    [false, false, false, false, true]);
  close("row 0 is the purchase instant: the bar is still off the left edge", trace.rows[0].lead, 0);
  close("row 0's trailing edge is one bar-width off the left", trace.rows[0].trail, -20);
  for (const [k, row] of trace.rows.slice(0, -1).entries()) {
    close("round " + row.round + " reports the bar where the clock puts it",
      row.lead, (k * roundSeconds) * sweep.cellsPerSecond, 1);
    const state = scanState(match.scan.startedAt, row.atMs, 320);
    close("round " + row.round + ": the row's x is the painter's own x", row.lead, state.lead, 1e-9);
    close("round " + row.round + ": its trail is one bar width behind", row.trail, row.lead - sweep.barCells, 1e-9);
  }

  // --- the pin's interval and the server's span agree on every column ----------------------
  for (let x = 0; x < 320; x += 1) {
    for (const row of trace.rows) {
      const state = scanState(match.scan.startedAt, row.atMs, 320);
      if (spanCovers(x, state, 320) !== underBar(x, state)) {
        fail("round " + row.round + ": the server's span disagrees with the pinned interval at column " + x);
      }
    }
  }

  // --- at every instant of every round, the seat view is exactly the bar plus sight ----------
  // Each round is sampled at its edge and at three quarters of the way through it: a per-round
  // answer that only held at the boundary would be a clock artefact, not a rule.
  const times = [];
  for (const row of trace.rows) {
    if (row.passEnd) {
      times.push({ label: "the pass's end instant (round " + row.round + ")", atMs: row.atMs, passEnd: true });
      continue;
    }
    for (const frac of [0, 0.25, 0.5, 0.75]) {
      times.push({
        label: "round " + row.round + " at +" + Math.round(frac * 100) + "%",
        atMs: row.atMs + Math.round(frac * roundSeconds * 1000),
      });
    }
  }
  let underSeen = 0;
  const underByPiece = new Map(FAR.map(([id]) => [id, 0]));
  for (const instant of times) {
    const state = scanState(match.scan.startedAt, instant.atMs, 320);
    const view = forSeat(match, "blue", instant.atMs);
    const seen = new Set(view.pieces.map((piece) => piece.id));
    const payload = JSON.stringify(view);
    for (const [id, x] of FAR) {
      const under = !instant.passEnd && underBar(x, state);
      if (under) {
        underSeen += 1;
        underByPiece.set(id, (underByPiece.get(id) || 0) + 1);
      }
      if (under && !seen.has(id)) {
        fail(instant.label + ": " + id + " sits under the bar at column " + x +
          " (span " + state.trail.toFixed(1) + ".." + state.lead.toFixed(1) + ") but is not in blue's seat view");
      }
      if (!under && seen.has(id)) {
        fail(instant.label + ": " + id + " is outside the bar and outside blue's sight (column " + x +
          ", span " + state.trail.toFixed(1) + ".." + state.lead.toFixed(1) + ") yet it is in blue's seat view");
      }
      if (!under && payload.includes('"' + id + '"')) {
        fail(instant.label + ": " + id + " leaked into the payload's bytes outside the bar");
      }
    }
    // Sight is not the scan's business: the western control is visible at every instant, before,
    // during and after the pass.
    if (!seen.has("red:sight")) fail(instant.label + ": the enemy unit inside blue's sight disappeared");
    if (!seen.has("blue:home")) fail(instant.label + ": blue's own piece disappeared");
  }
  const never = [...underByPiece].filter(([, count]) => count === 0).map(([id]) => id);
  if (never.length) fail("no sampled instant put these red pieces under the bar: " + never.join(", "));
  if (underSeen < 5) fail("the sampled instants barely cover the bar: only " + underSeen + " under-bar observations");

  // --- the sweep really does reveal a different set at each round edge ----------------------
  const perRound = trace.rows.slice(0, -1).map((row) => {
    const state = scanState(match.scan.startedAt, row.atMs, 320);
    return {
      round: row.round,
      under: FAR.filter(([, x]) => underBar(x, state)).map(([id]) => id),
    };
  });
  eq("round 7 (the purchase) reveals nothing yet, the bar is off the left edge", perRound[0].under, []);
  eq("round 8's bar covers the far-100 column", perRound[1].under, ["red:far100"]);
  eq("round 9's bar covers the far-190 column", perRound[2].under, ["red:far190"]);
  eq("round 10's bar covers the far-290 column", perRound[3].under, ["red:far290"]);
  if (new Set(perRound.map((row) => row.under.join(","))).size < 4) {
    fail("the per-round rows do not differ: the trace is not describing a moving bar");
  }

  // --- the opposite direction: with no pass armed, nothing far is sent ----------------------
  const quiet = board();
  eq("without a scan only sight is sent",
    forSeat(quiet, "blue", Date.now()).pieces.map((piece) => piece.id).sort(),
    ["blue:home", "red:sight"]);
}
