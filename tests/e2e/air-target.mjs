// PB-580: the two air legs (pb157a-air-bomb, pb157-158-handcheck) pick a bombing target the way the
// exe's own resolver measures it, and they name a lost attacker from the wire instead of guessing.
//
// WHY. FUN_1ac5_0dbe @ 1ac5:0dbe (decompiled.c 8679-8823) starts local_e at 0x65 = 101 and lowers it
// to the smallest squared, wrap-aware distance from the TARGET to an enemy aircraft
// (FUN_1ac5_1206 @ 1ac5:1206, :8863-8905; a non-ready aircraft's distance is doubled, :8882-8885).
// Two things follow, and both were measured on the legs:
//   * dist^2 < 9 (:8730) is the dogfight branch - the attacker can be destroyed outright;
//   * 9 <= dist^2 < 101 widens the plain-failure band (local_a = 0x3c + bonus - (local_e >> 1)) and,
//     on a failing roll in its top local_a/3, a shot-down kills the ATTACKER when the roll is even
//     or when there is no interceptor at all (:8732-8754). So a target inside the circle grades the
//     scrambler's roll, not the 125 M the arm is about.
// A target OUTSIDE every enemy air circle (dist^2 >= 101 for every enemy aircraft) is the cold
// target. It removes the interceptor from the resolution entirely.
//
// There is no cold target on every board. And even a cold target keeps the no-interceptor shot-down
// (3% of rolls for a city: local_a 10, shot-down band 3 of 100), so the legs still need a plan for a
// lost attacker - buy one replacement and fly again, and if the replacement is lost too the arm is
// UNPROBED, named from the server's own event, never PASS.
//
// The circle constants are the server's own numbers (config/game.json air.intercept.rangeStart and
// dogfightBelow; web/server/combat.mjs squaredDistance is the wrap-aware metric used here).

export const AIR_CIRCLE_D2 = 101; // FUN_1ac5_1206: local_e starts at 101; dist^2 < 101 qualifies
export const DOGFIGHT_D2 = 9;     // FUN_1ac5_1156: local_e < 9 takes the dogfight branch

// web/server/combat.mjs squaredDistance: |dx| wraps on the board width, dy does not.
export function squaredAway(a, b, width) {
  if (!a || !b) return Number.POSITIVE_INFINITY;
  const w = Number(width) || 320;
  const dx = Math.abs(Number(a.x) - Number(b.x));
  const wx = Math.min(dx, Math.abs(w - dx));
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return wx * wx + dy * dy;
}

// The enemy aircraft that FUN_1ac5_1206 would walk: every piece of the other side on the air layer.
// `pieces` may come from the debug dump (pb157a) or from the other seat's own frame (two-seat leg,
// where the enemy's own page is the only place its aircraft are always visible).
export function enemyAircraft(pieces, side) {
  return (Array.isArray(pieces) ? pieces : []).filter((p) => p
    && p.side !== side
    && (String(p.domain) === "air" || String(p.kind) === "aircraft"));
}

// True when the site sits inside at least one enemy aircraft's 101 circle: the target is HOT and a
// bombing run at it resolves the scrambler's roll before the bomb.
export function insideEnemyAirCircle(site, aircraft, width) {
  return (Array.isArray(aircraft) ? aircraft : []).some((plane) => squaredAway(plane, site, width) < AIR_CIRCLE_D2);
}

// Cold first, then nearest to the aircraft. `plane` may be null (then only the cold/hot split orders
// the list). Returns [{ target, hot, away }] where away is the Euclidean distance the page prints.
export function rankTargets(targets, aircraft, width, plane) {
  return (Array.isArray(targets) ? targets : [])
    .map((target) => ({
      target,
      hot: insideEnemyAirCircle(target, aircraft, width),
      away: plane ? Math.sqrt(squaredAway(plane, target, width)) : null,
    }))
    .sort((a, b) => (Number(a.hot) - Number(b.hot))
      || ((a.away === null || b.away === null) ? 0 : a.away - b.away));
}

// The only thing that may make an air arm UNPROBED: an ATTACKER the server destroyed. Both shapes the
// mission can emit are read, from the ack's own events (`window.__chq.events()`), never inferred from
// a missing piece:
//   * air_mission_failed { killed: "attacker", branch: "dogfight-attacker-lost" | "shot-down", ... }
//   * destroyed { airShootDown: true } - the same kill as a row, pushed after the failed row
// A refusal, an abort, a both-fly dogfight or an interceptor lost all return null: none of them is a
// lost attacker, and none may be laundered into UNPROBED.
export function lostAttacker(events, pieceId) {
  const id = String(pieceId);
  const list = Array.isArray(events) ? events : [];
  const failed = list.find((e) => e && e.type === "air_mission_failed"
    && String(e.pieceId) === id && String(e.killed) === "attacker");
  const dead = list.find((e) => e && e.type === "destroyed"
    && String(e.pieceId) === id && e.airShootDown === true);
  const row = failed || dead;
  if (!row) return null;
  return {
    pieceId: id,
    branch: failed ? String(failed.branch || "air_mission_failed") : "destroyed:airShootDown",
    killed: "attacker",
    mode: failed ? String(failed.mode || "") : "",
    roll: failed ? failed.roll : undefined,
    roll2: failed ? failed.roll2 : undefined,
    localE: failed ? failed.localE : undefined,
    interceptorId: failed && failed.interceptorId !== undefined && failed.interceptorId !== null
      ? String(failed.interceptorId)
      : (dead && dead.by ? String(dead.by) : null),
    round: row.round,
  };
}

// One line for a report row: id, branch, and the roll that chose it.
export function describeLost(lost) {
  if (!lost) return "no lost attacker on the wire";
  const bits = [String(lost.pieceId), "branch=" + lost.branch];
  if (lost.roll2 !== undefined) bits.push("roll2=" + lost.roll2);
  if (lost.roll !== undefined) bits.push("roll=" + lost.roll);
  if (lost.localE !== undefined) bits.push("localE=" + lost.localE);
  bits.push("interceptor=" + (lost.interceptorId || "none"));
  return bits.join(" ");
}

// PB-580 AC1's sentence, in one place: a target outside every enemy air circle, else no target.
export function coldTarget(candidates, aircraft, width, plane) {
  const ranked = rankTargets(candidates, aircraft, width, plane);
  return { ranked, cold: ranked.find((row) => !row.hot) || null };
}
