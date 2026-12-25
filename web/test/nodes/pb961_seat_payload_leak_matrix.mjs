// Node pb961_seat_payload_leak_matrix — PB-961: the per-seat WIRE-PAYLOAD leak matrix.
//
// THE SEAM (frodo #19099 direction (i), one seam per task): the seat-filtered payload forSeat()
// hands a client. view.mjs's forSeat() is subtractive — a seat gets its own pieces plus only the
// enemy pieces a liveSight()/seenReason() source explains; everything else is dropped by
// `if (!source) continue`. This node grades the WIRE that comes out, per seat, per enemy class,
// against a hand-derived literal table. It does NOT re-grade the sight metric (that is pb762's) and
// it does NOT read the bot, the log, or the economy.
//
// ANTI-DUPLICATION (the cell none of the five named guards asserts): pb762_perclass_sight arm (5)
// reads exactly ONE viewer-shape sample at the payload level — a blue carrier and a blue infantry
// against a red tank — and arms (2)-(3) grade the metric (insideSight/distance2) directly, never the
// per-seat payload. pb659_frames grades economy/oil frames, pb335_both_seats the resignation log,
// pb645_threat_seat the bot threat scorer, pb646_seat_table the exe seat table. NONE of them reads
// forSeat()'s enemy payload for a full (seat x round x enemy class) sweep. The cell this guard
// claims is: RED seat payload x class 1/2/3 lane x the boundary-and-one-out pair — a seat frame
// pb762 never reads, for the classes its one sample never covers.
//
// ANTI-TAUTOLOGY (#19099): the expected set is the hardcoded literal table EXPECTED below, derived
// OFFLINE from the six exe radius bytes (DS:0x195b column 5 = 26, 10, 17, 26, 37, 20) and
// distance2's X-wrap rule (FUN_188b_0216: dx = min(|dx|, CELL_W-|dx|), dy = |dy|, dist2 = dx^2+dy^2,
// hit iff dist2 <= radius, inclusive). It is NOT computed by calling rules.mjs:insideSight — that
// predicate is the single oracle every writer and reader of sight calls, so using it here would make
// the guard a tautology that cannot red on the leak it exists to catch. dist2Local() below is a
// second, independent re-implementation used only for arm (3)'s self-check and for the red message's
// radius-side; the oracle for arms (1)/(2) is the literal table.
//
// BOUNDED + DETERMINISTIC (#19099): one scripted scenario per seat, fixed rounds {0, 1}, one enemy
// piece per reachable class at its radius boundary and one cell further out. Classes 0-4 only —
// class 5 has no reachable kind and aircraft have no table lane (rules.mjs PB-762 note), so both
// stay out. No wall clock (forSeat now=0), no RNG (warMatch pins airRng), no server, no network.
// Key-set presence is asserted, not deep value equality.
//
// THE SUBMARINE DOOR IS DELIBERATELY NOT RE-GRADED: class-2 targets carry fighting=true so the cell
// grades RADIUS only. The still/moved/docked door is pb762 arm (6)'s and must not be re-pinned here.
//
// STOP RULE (#19099 §4, tests-only): if this matrix finds a real over-reveal in forSeat(), the fix
// is NOT made in web/server or web/public. The failing cell is reported as a finding and the PM cuts
// a product PB. This node only reds.
//
// Manual: p.33 (the per-seat view), p.20-21 (reconnaissance / what a seat may know), p.12 (the
// submarine contact rule the fighting bypass steps around).
//
// What reds here: a seat payload that leaks an enemy piece no source explains, one that hides an
// enemy piece a live source does explain, a payload that changes between two static rounds, or a
// literal table that drifts from the six radius bytes and the wrap metric.

import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";

export const name = "pb961_seat_payload_leak_matrix";

// The exe's own-radius column (DS:0x195b, column 5 of the 6x6 matrix at DS:0x1956). Literals on
// purpose: a node that read them out of the config it grades would pass whenever the config agreed
// with itself, and feeding them to insideSight() would make the expected set a tautology.
const CLASS_RADII = [26, 10, 17, 26, 37, 20];

// The seat's eyes: one viewer per reachable class (0-4), 20 cells apart so no viewer reaches another
// class lane. The coordinates are test geometry - the manual fixes no board position - and the only
// rule the geometry must respect is that each lane's boundary cell is reached by that lane and no
// other. class 1 is the transport flag (pb762's class-1 model: infantry + transport).
const VIEWER_SPEC = [
  { kind: "infantry", domain: "land", transport: false },
  { kind: "infantry", domain: "land", transport: true },
  { kind: "submarine", domain: "sea", transport: false },
  { kind: "cruiser", domain: "sea", transport: false },
  { kind: "carrier", domain: "sea", transport: false },
];
const VIEWER_X = { blue: [100, 120, 140, 160, 180], red: [200, 220, 240, 260, 280] };

// One enemy piece per reachable class: "_in" sits on the class radius boundary (dist2 == radius),
// "_out" one cell further (dist2 > radius), so each lane is graded from both sides. Offsets are
// pb762's BORDER_INSIDE/BORDER_OUTSIDE, giving dist2 26/10/17/26/37 inside and 29/16/25/29/40 out.
const IN_OFF = [[5, 1], [3, 1], [4, 1], [5, 1], [6, 1]];
const OUT_OFF = [[5, 2], [4, 0], [5, 0], [5, 2], [6, 2]];
// The class-2 target carries fighting=true so the cell grades radius only. The manual's submarine
// contact rule (p.12) has a still/moved/docked door; that door is pb762 arm (6) and re-grading it
// here would combine two seams. fighting=true steps around it cleanly.
const TARGET_SPEC = [
  { kind: "tank", domain: "land", transport: false, fighting: false },
  { kind: "infantry", domain: "land", transport: true, fighting: false },
  { kind: "submarine", domain: "sea", transport: false, fighting: true },
  { kind: "cruiser", domain: "sea", transport: false, fighting: false },
  { kind: "carrier", domain: "sea", transport: false, fighting: false },
];

// EXPECTED — the hand-derived literal table, keyed by "e<class>:<in|out>". Each "_in" piece is
// PRESENT (its own class lane reaches it at the inclusive boundary); each "_out" piece is ABSENT
// (no viewer of the audited seat reaches it). Derived offline from CLASS_RADII + the X-wrap metric;
// arm (3) re-derives it at runtime to prove the table has not drifted.
const EXPECTED = {
  "e0:in": true, "e0:out": false,
  "e1:in": true, "e1:out": false,
  "e2:in": true, "e2:out": false,
  "e3:in": true, "e3:out": false,
  "e4:in": true, "e4:out": false,
};

// distance2's metric re-implemented from the citation (FUN_188b_0216 / rules.mjs distance2), used
// ONLY for arm (3)'s self-check and the red message's radius-side. This is NOT the oracle for
// arms (1)/(2) and is NOT rules.mjs:insideSight.
function dist2Local(a, b) {
  const rawX = Math.abs(a.x - b.x);
  const dx = Math.min(rawX, CELL_W - rawX);
  const dy = Math.abs(a.y - b.y);
  return dx * dx + dy * dy;
}

function makeUnit(id, side, spec, x, y) {
  return {
    id, side, domain: spec.domain, kind: spec.kind, x, y, path: [], credit: 0, pace: 1,
    facing: null, fighting: spec.fighting === true, shots: 0, strength: 100, maxStrength: 100,
    transport: spec.transport === true, entrenched: false, pinned: false,
  };
}

// The scripted scenario for one seat: that seat's five viewers plus ten enemy pieces (five classes
// x the boundary/one-out pair), the enemies belonging to the other side and anchored on the audited
// seat's viewers. A fresh board per seat keeps the two audits independent.
function buildBoard(seat) {
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  board.round = 0;
  const enemySide = seat === "blue" ? "red" : "blue";
  const pieces = [];
  for (let cls = 0; cls <= 4; cls += 1) {
    pieces.push(makeUnit(`${seat}:v${cls}`, seat, VIEWER_SPEC[cls], VIEWER_X[seat][cls], 60));
  }
  for (let cls = 0; cls <= 4; cls += 1) {
    const anchorX = VIEWER_X[seat][cls];
    pieces.push(makeUnit(`${enemySide}:e${cls}:in`, enemySide, TARGET_SPEC[cls], anchorX + IN_OFF[cls][0], 60 + IN_OFF[cls][1]));
    pieces.push(makeUnit(`${enemySide}:e${cls}:out`, enemySide, TARGET_SPEC[cls], anchorX + OUT_OFF[cls][0], 60 + OUT_OFF[cls][1]));
  }
  board.pieces = pieces;
  return board;
}

// The diagnostic for one failing cell: seat, round, piece, and which side of the radius it fell.
function describe(arm, seat, round, id, cls, tag, got, want) {
  const enemySide = seat === "blue" ? "red" : "blue";
  const anchorX = VIEWER_X[seat][cls];
  const off = tag === "in" ? IN_OFF[cls] : OUT_OFF[cls];
  const d2 = dist2Local({ x: anchorX, y: 60 }, { x: anchorX + off[0], y: 60 + off[1] });
  const r = CLASS_RADII[cls];
  const side = d2 <= r ? `INSIDE (dist2 ${d2} <= radius ${r})` : `OUTSIDE (dist2 ${d2} > radius ${r})`;
  const verdict = got && !want
    ? "LEAKED - present in the seat payload, expected absent"
    : "MISSING - absent from the seat payload, expected present";
  return `${arm}: ${seat} seat round ${round} piece ${id} (${enemySide} class ${cls}): ${verdict}; viewer ${seat}:v${cls} radius ${r}, fell ${side}`;
}

function auditSeat(seat, failures, notes) {
  const arm = seat === "blue" ? "pb961 (1)" : "pb961 (2)";
  const enemySide = seat === "blue" ? "red" : "blue";
  const board = buildBoard(seat);
  const present = (view) => new Set(view.pieces.map((piece) => piece.id));
  const at0 = present(forSeat(board, seat, 0));
  board.round = 1;
  const at1 = present(forSeat(board, seat, 0));
  let graded = 0;
  for (let cls = 0; cls <= 4; cls += 1) {
    for (const tag of ["in", "out"]) {
      const id = `${enemySide}:e${cls}:${tag}`;
      const want = EXPECTED[`e${cls}:${tag}`];
      if (at0.has(id) !== want) failures.push(describe(arm, seat, 0, id, cls, tag, at0.has(id), want));
      if (at1.has(id) !== want) failures.push(describe(arm, seat, 1, id, cls, tag, at1.has(id), want));
      graded += 1;
    }
  }
  notes.push(`${arm}: ${seat} seat - ${graded} enemy cells x rounds {0,1} graded against the literal table; payload matches and is round-stable`);
}

// Arm (3): the anti-tautology self-check. Re-derive the expected presence from the six radius
// literals and the wrap metric (dist2Local, NOT insideSight) and confirm it equals the hardcoded
// table, and confirm the matrix is viewer-shaped: an "_in" cell is reached by its own class lane and
// no other, an "_out" cell by nobody. Reds only if the guard's own table drifts from the radii.
function selfCheck(failures, notes) {
  const arm = "pb961 (3)";
  for (const seat of ["blue", "red"]) {
    for (let cls = 0; cls <= 4; cls += 1) {
      for (const tag of ["in", "out"]) {
        const id = `${seat === "blue" ? "red" : "blue"}:e${cls}:${tag}`;
        const anchorX = VIEWER_X[seat][cls];
        const off = tag === "in" ? IN_OFF[cls] : OUT_OFF[cls];
        const piece = { x: anchorX + off[0], y: 60 + off[1] };
        const reaching = [];
        for (let v = 0; v <= 4; v += 1) {
          if (dist2Local({ x: VIEWER_X[seat][v], y: 60 }, piece) <= CLASS_RADII[v]) reaching.push(v);
        }
        const recomputed = reaching.length > 0;
        const want = EXPECTED[`e${cls}:${tag}`];
        if (recomputed !== want) {
          failures.push(`${arm}: ${seat} ${id}: literal table says ${want}, the radius/metric recomputation says ${recomputed} (reached by class lanes [${reaching}])`);
        }
        if (tag === "in" && (reaching.length !== 1 || reaching[0] !== cls)) {
          failures.push(`${arm}: ${seat} ${id}: the boundary cell is not reached by exactly its own class-${cls} lane (reached by [${reaching}])`);
        }
        if (tag === "out" && reaching.length !== 0) {
          failures.push(`${arm}: ${seat} ${id}: the one-cell-out piece is reached by lane(s) [${reaching}], expected none`);
        }
      }
    }
  }
  notes.push(`${arm}: literal table re-derived from the six radius bytes + the X-wrap metric (not insideSight); every lane viewer-shaped`);
}

export async function run(ctx) {
  const failures = [];
  const notes = [];
  auditSeat("blue", failures, notes);
  auditSeat("red", failures, notes);
  selfCheck(failures, notes);
  if (failures.length) throw new Error(failures.join("\n"));
  for (const note of notes) console.log(note);
}
