// PB-648: the soak's movement floor. A leg is not evidence of a war if the war never moved.
//
// The soak already watches targeted pieces for STALL_ROUNDS (5) rounds. That guard is deliberately
// narrow: it only counts pieces the policy says are NOT parked, so a room that parks every piece
// every round raises nothing - the a935afb 52663281 deal ran 900 rounds with 1 order, 0 re-orders
// and 0 fuelShort parks and read SOAK_OK. This module is the leg-level floor the card asks for:
//
//   1. PARK   no ground piece of either side changes cell for N consecutive war-on samples. This is
//             the shape a bill-short seat produces, and it is not a war. At least one piece must
//             move within every N-round window while the war is on.
//   2. PIECE  a piece that HAS moved (an order actually moved it, so it is marching) must change
//             cell again within N rounds. A garrison that never received an order is exempt: it is
//             not marching, and the original parks garrisons on purpose.
//
// N defaults to 20. The floor is computed from the per-round samples the soak already keeps, so a
// violation is attributed to a round and the report names the window, not a vague "stuck".
//
// A leg that never had a running war (peace only, or a clock that never advanced) has nothing to
// grade: `war: false` samples are skipped rather than counted as a park.

export const DEFAULT_FLOOR_ROUNDS = 20;

function cellOf(piece) {
  return [Number(piece[2]), Number(piece[3])];
}

// samples: [{ round, war?: boolean, ground: [[id, side, x, y], ...] }]
export function floorViolations(samples, options = {}) {
  const rounds = Number(options.rounds) > 0 ? Number(options.rounds) : DEFAULT_FLOOR_ROUNDS;
  const list = (samples || [])
    .filter((sample) => sample && Number.isFinite(Number(sample.round)))
    .filter((sample) => sample.war !== false)
    .map((sample) => ({
      round: Number(sample.round),
      cells: new Map(
        (Array.isArray(sample.ground) ? sample.ground : [])
          .filter((piece) => piece && piece.length >= 4)
          .map((piece) => [String(piece[0]), { side: String(piece[1]), at: cellOf(piece) }]),
      ),
    }));
  const violations = [];
  if (list.length < rounds) return { ok: true, rounds, samples: list.length, violations };

  // 1. PARK: every ground piece is on the same cell across a whole window.
  let lastChange = 0;
  let previous = null;
  for (let i = 0; i < list.length; i += 1) {
    const cells = list[i].cells;
    let changed = false;
    if (previous) {
      for (const [id, now] of cells) {
        const before = previous.get(id);
        if (before && (before.at[0] !== now.at[0] || before.at[1] !== now.at[1])) {
          changed = true;
          break;
        }
      }
    }
    if (changed) lastChange = i;
    previous = cells;
    if (i - lastChange + 1 >= rounds) {
      violations.push({
        round: list[i].round,
        rule: "floor",
        detail: "no ground piece has moved a cell in " + rounds + " rounds (window r" +
          list[lastChange].round + "..r" + list[i].round + ") - a parked war is not evidence",
      });
      break;
    }
  }

  // 2. PIECE: anything that has moved keeps moving within the same window.
  const firstSeen = new Map();
  const lastCell = new Map();
  const lastMove = new Map();
  const flagged = new Set();
  for (let i = 0; i < list.length; i += 1) {
    for (const [id, now] of list[i].cells) {
      if (!firstSeen.has(id)) {
        firstSeen.set(id, i);
        lastCell.set(id, now.at);
        continue;
      }
      const before = lastCell.get(id);
      if (before[0] !== now.at[0] || before[1] !== now.at[1]) {
        lastCell.set(id, now.at);
        lastMove.set(id, i);
        continue;
      }
      const moved = lastMove.has(id);
      const since = moved ? lastMove.get(id) : firstSeen.get(id);
      if (!moved || flagged.has(id)) continue;
      if (i - since >= rounds) {
        flagged.add(id);
        violations.push({
          round: list[i].round,
          rule: "floor",
          detail: now.side + " " + id + " has not moved a cell in " + rounds + " rounds (last move r" +
            list[since].round + ")" + (violations.some((v) => v.rule === "floor" && v.detail.startsWith("no ground")) ? " [park already named]" : ""),
        });
      }
    }
  }
  return { ok: violations.length === 0, rounds, samples: list.length, violations };
}
