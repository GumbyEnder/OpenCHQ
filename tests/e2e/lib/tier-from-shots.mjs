// PB-726 (PM 15187 REFILL / 15229): the guess tier reads a piece's last shot ROUND, not its
// cumulative shot count.
//
// PB-721's sampler tags every blue death exactly one tier - link / guess / unattributed. Its guess
// arm tested `(p.shots || 0) > 0`: a cumulative counter that never resets, so a piece that fired
// once on round 3 was still a "fired this round" candidate on round 40. The card's AC is exact:
// no guess candidate whose last shot is older than the round before the death, and a tier is never
// promoted (a guess never prints as a link).
//
// The evidence is the server's own /api/debug/room dump, the only place `lastShotRound` is
// projected (lobby.mjs debugRoom; view.mjs never sends it, and main.mjs serves the dump only under
// OPENCHQ_DEBUG=1 for a test-marked account). Same read as the PB-717 contact poller: a poller
// beside the leg sampling the room, not the seat's filtered frame.
//
// What breaks if this module is removed: the guess arm goes back to "has ever shot", which reads a
// tank that fired twenty rounds ago as the killer this round - a fabricated attribution the tier
// system exists to prevent.

// A tank's step budget (PB-721's reach guess). Kept here so the leg and the node share one number.
export const CHEB_REACH = 6;
// A candidate must have fired in the death round or the round before it.
export const SHOT_WINDOW = 1;

const cheb = (a, b) => Math.max(Math.abs(Number(a.x) - Number(b.x)), Math.abs(Number(a.y) - Number(b.y)));

const finite = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));

// decideTier: the whole three-tier decision for ONE death, as a pure function.
//
//   victim   the piece that left the frame (its id, x, y, side, kind are read)
//   before   every piece in the round BEFORE the death (both sides)
//   round    the round the victim died in (the frame that no longer has it)
//   you      the seat being measured
//   lastShot (id) -> lastShotRound | null, read from /api/debug/room. A missing reader means the
//            debug door answered nothing, and then NO guess can be claimed: the row is
//            unattributed, never a link.
//
// Tier rules:
//   link         an enemy whose `fighting` field, read the round BEFORE the death, was the victim's
//                id. Proven by the frame itself; no shot evidence needed.
//   guess        a candidate that fired in round-1 or round (lastShotRound >= round - 1) and is
//                either adjacent (chebyshev <= 1) or the nearest enemy land piece inside a tank's
//                reach (<= 6). `basis` says which, so a reach guess never masquerades as contact.
//   unattributed no candidate with fresh evidence. The row says so instead of inventing a shooter.
export function decideTier({ victim, before, round, you, lastShot = null } = {}) {
  const none = { tier: "unattributed", killer: null, basis: null, byLastShotRound: null, shotAge: null };
  if (!victim || !Array.isArray(before) || !finite(round)) return none;
  const enemies = before.filter((p) => p && p.side !== you && p.id !== victim.id);
  const shotOf = (p) => {
    if (typeof lastShot !== "function") return null;
    const v = lastShot(p.id);
    return finite(v) ? Number(v) : null;
  };

  const exact = before.find((p) => p && p.side !== you && p.fighting === victim.id) || null;
  if (exact) {
    const s = shotOf(exact);
    return {
      tier: "link", killer: exact, basis: "fighting",
      byLastShotRound: s, shotAge: s === null ? null : (Number(round) - SHOT_WINDOW) - s,
    };
  }

  // Fresh evidence: lastShotRound at or after the round before the death. Null is NOT fresh.
  const fresh = enemies
    .map((p) => {
      const s = shotOf(p);
      return { p, d: cheb(p, victim), shot: s, age: s === null ? null : (Number(round) - SHOT_WINDOW) - s };
    })
    .filter((c) => c.age !== null && c.age <= 0);

  const adjacent = fresh
    .filter((c) => c.d <= 1)
    .sort((a, b) => a.d - b.d || String(a.p.id).localeCompare(String(b.p.id)))[0] || null;
  const reach = adjacent ? null : fresh
    .filter((c) => c.p.domain === "land" && c.d <= CHEB_REACH)
    .sort((a, b) => a.d - b.d || String(a.p.id).localeCompare(String(b.p.id)))[0] || null;
  const pick = adjacent || reach;
  if (!pick) return none;
  return {
    tier: "guess", killer: pick.p, basis: adjacent ? "adjacent" : "reach",
    byLastShotRound: pick.shot, shotAge: pick.age,
  };
}

// auditGuessRows: the AC as a check over the finished death table. Returns a list of complaints;
// an empty list is the pass. Used by the leg after the match and by the node on fixtures.
export function auditGuessRows(rows) {
  const bad = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = row && row.id;
    if (!row || !row.tier) { bad.push("row " + id + " carries no tier"); continue; }
    if (!["link", "guess", "unattributed"].includes(row.tier)) {
      bad.push("row " + id + " carries an unknown tier " + row.tier);
      continue;
    }
    const basis = row.basis || null;
    // Never promoted: a candidate found by proximity or adjacency is never a link.
    if (row.tier === "link") {
      if (basis !== "fighting") bad.push("row " + id + " is a link with basis " + basis + " (only a fighting read proves a link)");
      if (row.byLink !== true) bad.push("row " + id + " is a link but byLink is not true");
      if (!row.by) bad.push("row " + id + " is a link with no killer");
      continue;
    }
    if (basis === "fighting" || row.byLink === true) {
      bad.push("row " + id + " is tier " + row.tier + " but carries the link basis (promoted or demoted)");
    }
    if (row.tier === "guess") {
      if (!row.by) bad.push("row " + id + " is a guess with no killer");
      if (basis !== "adjacent" && basis !== "reach") bad.push("row " + id + " is a guess with no basis");
      if (!finite(row.byLastShotRound)) {
        bad.push("row " + id + " is a guess with no lastShotRound evidence");
      } else if (Number(row.byLastShotRound) < Number(row.round) - SHOT_WINDOW) {
        bad.push("row " + id + " guess fired on r" + row.byLastShotRound + ", older than r"
          + (Number(row.round) - SHOT_WINDOW) + " (stale shot)");
      }
      continue;
    }
    // unattributed
    if (row.by) bad.push("row " + id + " is unattributed but names a killer");
  }
  return bad;
}
