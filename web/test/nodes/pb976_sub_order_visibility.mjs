// PB-976: the submarine ORDER door - a queued order reveals the boat on the enemy's wire with no
// step consumed yet, and the order term is the ONE bit combat.mjs exports (underWay, :328) for a
// card to consume. Manual p.12-13 ("the only way to find an enemy sub is if it moves within radar
// range of one of your units ..."), p.24 ("hidden as long as they do not move"), and the port's
// own order surface, quoted at combat.mjs:320-327: "path is the remaining steps of the order in
// force. A completed order empties it, and a blocked step leaves it full, which is exactly the
// exe's 'the cells differ'" - a wedged, ordered submarine is under way, and the wire must say so.
//
// The verify-first census (PB-976 AC1) measured this door DARK at cut time. The step door -
// "visible for the round it moves" - is pinned four ways, but every one of those pins either
// carries the step stamp alongside the path (conflating the two branches of movedThisRound) or
// runs the real walker, which always stamps:
//   pb283_sub_hide      arm 2 still-absent + arm 1 surface control; arm 4 stamp-present;
//                       arm 3's fixture sets BOTH path and movedRound:0 at round 0, so neither
//                       branch is isolated; its one path-only fixture (a moving sub OUTSIDE the
//                       radar) is a negative arm.
//   pb593_sub_visibility arm (b) "one ordered step: present" - the same conflation: the fixture
//                       sets path AND movedRound:0 at round 0.
//   pb302_sub_radar     the lane-and-step twin: the real walker steps AND stamps, so the arm
//                       grades the step door only ("a change that only works for a fabricated
//                       path array ... reds here" cuts the other way too: nothing reds for a
//                       change that only works for a REAL step).
//   pb875_sub_visibility_guard arm (a) contact-via-real-tickMatch, arm (b) the moved-sub edge
//                       radius (fixture: movedRound set, path empty), arm (c) the one-drawn-value
//                       memory at the last-seen cell.
//   pb206_last_step_idle the state WORD ("moving" vs "idle") for the completed last step - the
//                       unit-list door, not the hide branch.
//   pb734_sight_memory  the counter arithmetic (seed 6, drawn value 7); pb762_perclass_sight the
//                       per-class radius table; pb875/pb593 the air, satellite and dock doors.
// So: branch 1 of movedThisRound (view.mjs:87, `path.length > 0`) - the ORDER door - had no pin
// of its own. A refactor that read movement off the round stamp alone (the pre-PB-206 shape, in
// reverse) would silently hide every queued-order and every wedged submarine, and the agreement
// between the wire's order reading and combat.mjs's exported underWay() - the seam the :328
// comment names ("that card has a seam to consume instead of a fourth spelling of path.length",
// consumed on the report side by pb777_report_gate) - would go unpinned on the visibility side.
//
// Cited, not re-graded (the rest of the naval census): the combat side of a hidden sub being
// shot is pb875(a)'s real-tick contact round (combat bookkeeping stamps the sub and the wire
// follows; combat.mjs carries no visibility gate of its own); the engagement table and damage
// matrix are pb204/measured_combat/combat_vs_doc/pb442's; the flank/shore kind gates pb907's;
// the entrench doors pb906's (tick) and pb974's (order, unmerged branch); the transport family
// transports.mjs/pb625/pb346/pb873/pb202/pb609 (boarding, crossing, assault, cargo loss, kind
// map), pb865's disembark lifecycle (unmerged branch) and pb876's paradrop refusals. The exe's
// sub acquisition radii at :7495/:7503 stay PB-762's open question, and the carrier-sink
// aircraft fate stays a Q50 open item (air.mjs:406) - neither is re-marked here. No new ledger
// marks of either kind: every arm asserts a string or a state the shipped code already produces.
//
// Arms (each failing by its own letter, the pb593/pb974 shape; the tick arms run the real
// issueOrder + tickMatch on warMatch fixtures with the product's own sightMemory:false knob -
// pb875(c)'s surface - so the sighting memory cannot stand in for the order door):
//   (p976-order-door)      a queued order with a stale stamp puts the boat on the wire at its
//                          live cell; the never-ordered still sub at the same cell is absent, and
//                          the completed order (path spent, stamp stale) hides it again
//   (p976-order-persists)  the real walker: a multi-cell order survives its first tick with steps
//                          left and a stale stamp, and the boat is still on the wire the NEXT
//                          round - the order door persists while the step door is one round; the
//                          contrast pair (one-cell order: on the wire at the stamped round, gone
//                          the next) grades the step door's expiry the order door does not share
//   (p976-one-bit)         the product's order writer (issueOrder) queues the path, and combat's
//                          underWay() and the wire's movedThisRound() read the SAME bit on the
//                          same pre-step piece - the :328 seam, consumed on the visibility side
//
// What breaks if this node is removed: the order door of the hide rule has no pin - a stamp-only
// movement reading hides ordered and wedged subs (the exe keeps them under way while the order
// is active), a per-round order reading hides a mid-order sub between steps, and the wire/combat
// order-term agreement that pb777's report gate consumes on its side goes ungraded here.
//
// Radii come from ctx config through rules.sightRadius2(), never from a literal; cells come from
// scanning the served board (the pb906/pb974 discipline); era 1942 for the same reason pb593
// names it: 1986 opens at peace and 9999 withholds the enemy side, and a peace/conceal absence
// would read as hiding.

import { openMatch } from "../../server/match.mjs";
import { boardPayload, matchSites, CELL_W } from "../../server/board.mjs";
import { forSeat } from "../../server/view.mjs";
import { sightRadius2 } from "../../server/rules.mjs";
import { issueOrder, isWater, squaredDistance } from "../../server/move.mjs";
import { underWay } from "../../server/combat.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { warMatch } from "../wartime.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb976_sub_order_visibility";

const SUB_ID = "red:sub-976";
const CR_ID = "blue:cr-976";

function piece(id, side, kind, x, y, extra = {}) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier";
  return {
    id, side,
    domain: kind === "aircraft" ? "air" : sea ? "sea" : "land",
    kind, x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0,
    strength: 100, maxStrength: 100, credit: 0, transport: false,
    ...extra,
  };
}

function ids(view) {
  return (view.pieces || []).map((p) => p.id);
}

// A horizontal run of 10 consecutive water cells with no site within six, so no militia and no
// capture can colour a tick (pb875's openRun fairness, water-checked the way pb442's waterRun
// checks it: terrain ids <= 2 are ocean/docks/shallows, move.mjs/placement.mjs).
function waterRun() {
  const board = boardPayload();
  const cells = board && board.cells;
  if (!cells || !Array.isArray(cells)) return null;
  const sites = (board.sites || []);
  for (let y = 5; y < 70; y += 1) {
    for (let x = 5; x < CELL_W - 14; x += 1) {
      let ok = true;
      for (let i = 0; i < 10 && ok; i += 1) {
        const raw = Number(cells[y * CELL_W + (x + i)]);
        if (!(raw <= 2)) { ok = false; break; }
        for (const site of sites) {
          const dx = Math.abs(Number(site.x) - (x + i));
          const dy = Math.abs(Number(site.y) - y);
          if (Math.max(dx, dy) <= 6) { ok = false; break; }
        }
      }
      if (ok) return { x, y };
    }
  }
  return null;
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // The ring the fixture arms measure against: a cruiser viewer, class 3 of the config class
  // table, and the pair one cell inside it (pb283's geometry, radius read not literal).
  const radius = Number(sightRadius2({ kind: "cruiser" }));
  if (!Number.isInteger(radius) || radius <= 0) {
    throw new Error("(p976-board) a cruiser viewer has no sight radius: " + JSON.stringify(radius));
  }

  // ---- (p976-order-door) the fixture arm: a queued order reveals, a still sub does not --------
  {
    const scoutX = 100;
    const scoutY = 60;
    const subX = scoutX + 5; // dist2 25, inside the ring by 1 (pb283's fairness note)
    const build = (subExtra = {}) => {
      const match = openMatch("1942");
      match.pieces = [
        piece(CR_ID, "blue", "cruiser", scoutX, scoutY),
        piece(SUB_ID, "red", "submarine", subX, scoutY, subExtra),
      ];
      match.round = 5;
      return match;
    };
    want(25 <= radius, "p976-order-door",
      "the fixture pair is at dist2 25 but the cruiser ring is " + radius + "; the controls would be vacuous");

    // the rule: the order is queued (path full), the step stamp is stale (-1, never this round)
    const ordered = build({ path: [{ x: subX + 1, y: scoutY }], movedRound: -1 });
    const view = forSeat(ordered, "blue");
    const entry = (view.pieces || []).find((p) => p.id === SUB_ID);
    want(entry !== undefined, "p976-order-door",
      "a submarine with a queued order and a stale step stamp is hidden; the order door of the hide rule (p.12-13, combat.mjs:320-327) is gone");
    want(entry && Number(entry.x) === subX && Number(entry.y) === scoutY, "p976-order-door",
      "the ordered sub is not painted at its live cell: " + JSON.stringify(entry && [entry.x, entry.y]));

    // control (i): the same cell, never ordered, no stamp key at all - absent (pb283 arm 2's shape)
    const still = forSeat(build(), "blue");
    want(!ids(still).includes(SUB_ID), "p976-order-door",
      "a still, never-ordered submarine at the same cell leaked into blue's view");
    want(!JSON.stringify(still).includes(SUB_ID), "p976-order-door",
      "the still sub is named somewhere in blue's payload, not only in the piece list");

    // control (ii): the order completed (path spent) and the stamp is stale - hidden again; the
    // order door reveals while the order is ACTIVE, it is not a one-way reveal
    const spent = forSeat(build({ movedRound: -1 }), "blue");
    want(!ids(spent).includes(SUB_ID), "p976-order-door",
      "a submarine whose order completed (path empty, stamp stale) is still on the wire; the reveal must end with the order");
  }

  // ---- the real-path arms need a served water run ---------------------------------------------
  const run0 = waterRun();
  if (!run0) {
    throw new Error("(p976-board) the 1942 board carries no run of 10 site-free water cells");
  }

  // ---- (p976-order-persists) the real walker: the order door outlives the step stamp ----------
  {
    const match = warMatch("1942", matchSites("1942"));
    seedOwners(match);
    match.clock = "running";
    match.sightMemory = false; // the product's own no-memory knob (pb875(c)'s surface): the
    // sighting memory must not stand in for the order door on the round-after read
    const sub = piece(SUB_ID, "red", "submarine", run0.x, run0.y);
    const cr = piece(CR_ID, "blue", "cruiser", run0.x + 6, run0.y);
    match.pieces = [sub, cr];

    const ord = issueOrder(match, "red", SUB_ID, run0.x + 3, run0.y);
    want(ord && ord.ok === true, "p976-order-persists",
      "the three-cell water order was refused: " + JSON.stringify(ord && ord.error));
    want(sub.path.length === 3, "p976-order-persists",
      "the order did not queue three steps: " + JSON.stringify(sub.path.length));

    // geometry fairness: pre-tick the boat is OUTSIDE the ring (dist2 36), so its round-after
    // presence below is the door at work, not a leak that was always in range
    want(squaredDistance(cr, sub) === 36, "p976-order-persists",
      "the pair is at squared distance " + squaredDistance(cr, sub) + ", want 36");
    want(!ids(forSeat(match, "blue")).includes(SUB_ID), "p976-order-persists",
      "an ordered sub OUTSIDE the ring is on the wire before the tick; the range gate is gone");

    tickMatch(match);

    // fairness: the walker stepped, the order is still active, the stamp is THIS round's, and no
    // combat coloured the round (the cruiser stays beyond both sea ranges the whole tick)
    want(sub.x > run0.x, "p976-order-persists",
      "the walker did not step the sub: offset " + (sub.x - run0.x));
    want(sub.path.length >= 1, "p976-order-persists",
      "the three-cell order completed inside one tick (path " + JSON.stringify(sub.path.length)
      + "); the persistence arm needs steps left after the tick");
    want(Number(sub.movedRound) === Number(match.round), "p976-order-persists",
      "the walker did not stamp movedRound: " + JSON.stringify(sub.movedRound) + " at round " + match.round);
    want(sub.fighting === null, "p976-order-persists",
      "combat coloured the round (fighting " + JSON.stringify(sub.fighting) + "); the geometry should keep both hulls beyond sea range");
    want(Number(sub.strength) > 0, "p976-order-persists",
      "fixture-fairness: the sub died in the tick; the arm needs it alive");

    // the next round: the step stamp is stale and the path still has steps - the order door alone
    match.round = Number(match.round) + 1;
    const after = forSeat(match, "blue");
    const entry = (after.pieces || []).find((p) => p.id === SUB_ID);
    want(entry !== undefined, "p976-order-persists",
      "a submarine mid-order (steps left, stamp stale) vanished on the round after its last step; the order door is read as a one-round window");
    want(entry && Number(entry.x) === Number(sub.x) && Number(entry.y) === Number(sub.y), "p976-order-persists",
      "the mid-order sub is not painted at its live cell: " + JSON.stringify(entry && [entry.x, entry.y]));

    // the contrast pair: a ONE-cell order - on the wire at the stamped round (the step door,
    // pb302(b)/pb283 arm 4's window), gone the next (its expiry; the order door does not share it)
    const m2 = warMatch("1942", matchSites("1942"));
    seedOwners(m2);
    m2.clock = "running";
    m2.sightMemory = false;
    const sub2 = piece(SUB_ID, "red", "submarine", run0.x, run0.y);
    const cr2 = piece(CR_ID, "blue", "cruiser", run0.x + 6, run0.y);
    m2.pieces = [sub2, cr2];
    const ord2 = issueOrder(m2, "red", SUB_ID, run0.x + 1, run0.y);
    want(ord2 && ord2.ok === true, "p976-order-persists",
      "the one-cell contrast order was refused: " + JSON.stringify(ord2 && ord2.error));
    tickMatch(m2);
    want(sub2.path.length === 0, "p976-order-persists",
      "the contrast order did not complete in one tick: path " + JSON.stringify(sub2.path.length));
    want(ids(forSeat(m2, "blue")).includes(SUB_ID), "p976-order-persists",
      "the completed sub is not on the wire at the stamped round; the step door's first half is gone (pb283 arm 4's pin)");
    m2.round = Number(m2.round) + 1;
    want(!ids(forSeat(m2, "blue")).includes(SUB_ID), "p976-order-persists",
      "a completed one-cell order keeps the sub on the wire the next round; the step door must expire when the order door is spent");
  }

  // ---- (p976-one-bit) the product's writer, combat's reading, the wire's reading -------------
  {
    const match = warMatch("1942", matchSites("1942"));
    seedOwners(match);
    match.clock = "running";
    const sub = piece(SUB_ID, "red", "submarine", run0.x, run0.y);
    const cr = piece(CR_ID, "blue", "cruiser", run0.x + 5, run0.y); // dist2 25, inside the ring
    match.pieces = [sub, cr];
    want(squaredDistance(cr, sub) === 25, "p976-one-bit",
      "the pair is at squared distance " + squaredDistance(cr, sub) + ", want 25");
    want(25 <= radius, "p976-one-bit",
      "the pair is inside neither the cruiser ring (" + radius + "); presence would prove nothing");

    const ord = issueOrder(match, "red", SUB_ID, run0.x + 1, run0.y);
    want(ord && ord.ok === true, "p976-one-bit",
      "the one-cell order was refused: " + JSON.stringify(ord && ord.error));
    want(sub.path.length === 1, "p976-one-bit",
      "the product's order writer did not queue exactly one step: " + JSON.stringify(sub.path.length));
    want(sub.movedRound === undefined, "p976-one-bit",
      "a pre-step order carries a step stamp: " + JSON.stringify(sub.movedRound));
    want(underWay(sub) === true, "p976-one-bit",
      "combat's order reading (underWay, combat.mjs:328) says a piece the product just ordered is NOT under way");
    const entry = (forSeat(match, "blue").pieces || []).find((p) => p.id === SUB_ID);
    want(entry !== undefined, "p976-one-bit",
      "the wire hides a piece combat's underWay() calls under way - the two order readings have split (the :328 seam)");
    want(entry && Number(entry.x) === run0.x && Number(entry.y) === run0.y, "p976-one-bit",
      "the ordered pre-step sub is not painted at its live cell: " + JSON.stringify(entry && [entry.x, entry.y]));

    // control: the same geometry, no order - the still sub is absent (pb283 arm 2's shape), so
    // the presence above is the order term and not the range
    const m2 = warMatch("1942", matchSites("1942"));
    seedOwners(m2);
    m2.clock = "running";
    const sub2 = piece(SUB_ID, "red", "submarine", run0.x, run0.y);
    const cr2 = piece(CR_ID, "blue", "cruiser", run0.x + 5, run0.y);
    m2.pieces = [sub2, cr2];
    const still = forSeat(m2, "blue");
    want(!ids(still).includes(SUB_ID), "p976-one-bit",
      "control: a still, never-ordered sub at the same cell is on the wire; the presence above would prove nothing");
    want(!JSON.stringify(still).includes(SUB_ID), "p976-one-bit",
      "control: the still sub is named in blue's payload beyond the piece list");
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb976 ok: a queued order reveals the sub with no step consumed (stale stamp, live cell), "
    + "the real walker's multi-cell order persists to the next round while the one-cell order's step "
    + "door expires, the still and order-spent controls stay hidden, and underWay() and the wire "
    + "read the same order bit on the product's own pre-step piece");
}