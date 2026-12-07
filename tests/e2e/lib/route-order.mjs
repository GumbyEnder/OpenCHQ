// PB-640 (D re-cut): the attack arm's capital-choice kernel, in one place so that a node fixture
// can grade it without a browser.
//
// The arm used to point every idle land piece at the NEAREST red capital whether or not the server
// would plan the march. Once Berlin and Paris had fallen, every European piece was ordered at
// Tokyo, the order preview refused the line (Manual p.21, path cost 100) and the piece stood idle
// again next round - the 638 leg's 981-round stall, with the refusal written down nowhere.
//
// The kernel walks the red capitals in distance order and takes the FIRST one the server ROUTES:
// every candidate is put to the server's own planner (the page's op:"route" preview, lobby.mjs
// routeFor -> move.mjs planOrder), a refusal is a routing fact, and the first routed capital is
// the order. Non-routing failures (piece not selected, the page swallowed the click) stop the walk
// instead of burning the remaining capitals on the same failure.
//
// Product bytes: none. This is harness code, and full-match.mjs drives it unchanged.
export const ROUTE_REFUSAL = /No route|path cost|No sea lane|Wasteland is refused|already on that cell|Another piece holds|off the map/i;

// The distance the arm sorts candidates by: Chebyshev on the wrapped map (the seam's 319 and 0 are
// one column), the same metric the harness uses for its standoff buys.
export function capitalDistance(a, b) {
  const raw = Math.abs(Number(a.x) - Number(b.x));
  const dx = Math.min(raw, 320 - raw);
  return Math.max(dx, Math.abs(Number(a.y) - Number(b.y)));
}

// ask(capital) -> { ok, path?, why?, refused? }. `refused` defaults to what the sentence says, so a
// caller that only has the server's text cannot silently drop the distinction.
export async function orderFirstRouted(caps, { from, ask, log = null } = {}) {
  if (typeof ask !== "function") throw new Error("orderFirstRouted needs an ask(capital) function");
  const tried = [];
  const sorted = [...caps].sort((a, b) => capitalDistance(from, a) - capitalDistance(from, b));
  for (const cap of sorted) {
    const res = (await ask(cap)) || {};
    const why = String(res.why || "");
    const entry = {
      capital: cap.name,
      ok: Boolean(res.ok),
      path: Number(res.path) || 0,
      why,
      refused: !res.ok && (res.refused === undefined ? ROUTE_REFUSAL.test(why) : Boolean(res.refused)),
    };
    tried.push(entry);
    if (log) log(cap, entry);
    if (entry.ok) return { ok: true, capital: cap.name, tried };
    // A piece that is not selected, or a click the page swallowed, is not a routing answer: stop
    // instead of burning the other capitals on the same failure.
    if (!entry.refused) break;
  }
  return { ok: false, tried, why: tried.length ? tried[tried.length - 1].why : "no capital to try" };
}
