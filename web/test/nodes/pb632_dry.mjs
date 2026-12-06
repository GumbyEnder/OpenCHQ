// PB-632 dry terminal (PM 13986 §3): a dry meter is a TERMINAL outcome, not a stall.
//
// What fails if this is removed:
//   - the exemption: a side whose oil reserve is at the dry threshold cannot walk a cell
//     (resources.movementBlocked is the engine's own answer), so its stopped scout is a bill, not a
//     stuck path. Without the exemption stallWatches still watches that scout, the harness's
//     "every watched piece is stalled" guard fires, and a leg that already ended "dry" also reports
//     a stall violation - the exact post-dry red the card was filed for.
//   - the side scoping: only the dry side is exempt. A dry RED seat must not excuse Blue standing
//     still, or the war that matters stops being measured.
//
// The harness half (stop = "dry" -> endReason "dry" -> resigned -> SOAK_OK, and the dry side's
// pieces out of the stall pool) is exercised on the 9999 leg, not here; this node pins the policy
// predicate on frames. The mutant battery (web/test/mutants/pb632_dry_mutants.py) takes the
// exemption away and expects the first named line below.

import { stallWatches, stalledFor, STALL_ROUNDS } from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb632 dry terminal: a dry side's idle scout raises no stall violation";

function frame({ round = 0, era = "1986", pieces = [], sites = [], capitals = [], oil = null, you = "blue" } = {}) {
  return { round, era, you, pieces, sites, capitals, oil };
}
// [id, side, domain, kind, x, y, transport, pathLength, fighting, strength]
const piece = (id, x, y, pathLen = 0) => [id, "blue", "land", "infantry", x, y, false, pathLen, false, 100];
// [id, kind, type, owner, name, x, y] — type 1 blue capital, 2 red capital
const site = (id, kind, type, owner, name, x, y) => [id, kind, type, owner, name, x, y];

const BLUE_CAPITAL = site("56", "capital", 1, "blue", "Cam Ranh", 87, 112);
const RED_CAPITAL = site("17", "capital", 2, "red", "Paris", 51, 9);

// A wartime seat with a PAID bill: In 6000 against one land piece, so nothing parks and the only
// reason a piece is out of the watch pool below is the dry meter itself.
const WAR = frame({
  round: 40,
  sites: [BLUE_CAPITAL, RED_CAPITAL],
  capitals: [["56", "Cam Ranh", "blue"], ["17", "Paris", "red"]],
  pieces: [piece("blue:infantry:1", 87, 112, 4)],
  oil: { in: 6000, out: 1000, demand: 1000, held: 9000, wells: 2, short: false, unmet: false },
});
// The scout has carried a path and stood still for STALL_ROUNDS + 2 rounds: without an exemption it
// is exactly the piece the stall clock reds.
const STILL_SINCE = WAR.round - (STALL_ROUNDS + 2);
const seenAt = () => new Map([["blue:infantry:1", { key: "87,112", round: STILL_SINCE }]]);

export async function run(ctx) {
  const { fail } = ctx;

  // ---- control: with no dry meter the scout is watched, and it has stalled ----------------
  const map0 = seenAt();
  const pool0 = stallWatches(WAR, map0, { stallRounds: STALL_ROUNDS });
  if (!pool0.length) {
    fail("PB-632: the stall clock watched no piece on a paid-bill wartime frame, so this node proves nothing");
  }
  const stalled0 = pool0.filter((p) => stalledFor(p, WAR.round, map0) >= STALL_ROUNDS);
  if (!stalled0.length) {
    fail("PB-632: the idle scout was not read as stalled at r" + WAR.round + " after " + (STALL_ROUNDS + 2) + " rounds, so the exemption below is not measurable");
  }

  // ---- a dry side's pieces are out of the watch pool: no stall violation can fire ----------
  const poolDry = stallWatches(WAR, seenAt(), { stallRounds: STALL_ROUNDS, dry: { round: WAR.round, held: 0, side: "blue" } });
  if (poolDry.length) {
    fail("PB-632: a dry side's idle scout stayed in the stall clock's watch pool (" + poolDry.length + " piece(s)), so a dry leg reds as a stall");
  }
  // A dry record with no side is the seat's own meter (the harness writes the side it read).
  const poolDryNoSide = stallWatches(WAR, seenAt(), { stallRounds: STALL_ROUNDS, dry: { round: WAR.round, held: 0 } });
  if (poolDryNoSide.length) {
    fail("PB-632: a dry record with no side did not exempt the seat's own pieces");
  }

  // ---- the exemption is scoped to the dry side ---------------------------------------------
  const poolOther = stallWatches(WAR, seenAt(), { stallRounds: STALL_ROUNDS, dry: { round: WAR.round, held: 0, side: "red" } });
  if (!poolOther.length) {
    fail("PB-632: a dry RED seat exempted Blue's pieces from the stall clock");
  }
}
