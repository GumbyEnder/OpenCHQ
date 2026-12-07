// pb640_route — the attack arm's capital choice, graded without a browser (PB-640 D re-cut).
//
// PB-640 shipped a route check in the full-match arm: `orderFirstRouted` walks the red capitals in
// distance order and takes the first the server ROUTES, keeping every refusal as a routing fact.
// Frodo's gate (14213 §5) and the PM's re-cut (14214 §2) killed the old D: the only criterion was
// "the mutant leg reaches no game end", and an UNMUTATED control on the same uncapped settings
// reaches no game end either (r992 vs r993, the same single FAIL row). A red the control shares
// proves nothing, and as written D could never fail.
//
// This node is the discriminating row. On the real 1942 board there are land cells where the
// NEAREST red capital is refused by the server's own planner and a FARTHER one is routable:
//
//   piece at 224,18 (Asia)   Tokyo  d=48   "No route: the ground on that line costs more than a
//                                           march (Manual p.21, path cost 100)."
//                            Berlin d=63   routed
//                            Paris  d=74   routed
//
// The sentence is not typed into this file: every arm asks move.mjs planOrder, which is the exact
// planner behind the page's order preview (lobby.mjs routeFor: `op:"route"` -> planOrder for a
// ground piece). A nearest-capital-only policy (mutant M-1) tries Tokyo and stops: no order, no
// path. The trunk walks on to Berlin, orders the piece there, and keeps Tokyo's refusal with the
// server's sentence - so M-1 reds on exactly this row and the clean tree is green.
//
// The cell is the measured one; if the baked grid ever moves under it, a bounded deterministic scan
// of the same window re-finds a pair rather than the node silently passing on different ground.
//
// Product bytes: none.

import { bundledBoard, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, planOrder } from "../../server/move.mjs";
import { capitalDistance, orderFirstRouted, ROUTE_REFUSAL } from "../../../tests/e2e/lib/route-order.mjs";

export const name = "pb640_route";

const W = 320;
const PREFERRED = { x: 224, y: 18 };
const WINDOW = { x0: 200, x1: 260, y0: 10, y1: 30, step: 2 };

function fail(message) {
  throw new Error(message);
}

export async function run(ctx) {
  const bail = (message) => fail(message);

  const board = bundledBoard();
  if (!board || !Array.isArray(board.cells)) bail("no terrain grid is available, so routing cannot be read");
  const water = (x, y) => {
    const id = Number(board.cells[Number(y) * W + Number(x)]);
    return Number.isFinite(id) && id <= 2;
  };

  // --- the deal: the shipped 1942 site table, war clock, one blue land piece we can place --------
  const match = openMatch("1942", matchSites("1942"));
  match.clock = "running";
  const redCaps = match.sites.filter((s) => (Number(s.type) === 1 || Number(s.type) === 2) && s.owner !== "blue");
  const names = redCaps.map((c) => c.name).sort().join(",");
  if (names !== "Berlin,Paris,Tokyo") bail("the 1942 red capitals are not the shipped set: " + names);
  const piece = match.pieces.find((p) => p.side === "blue" && p.domain === "land");
  if (!piece) bail("the 1942 deal has no blue land piece to order");

  // The order preview the page shows IS this planner. Ask it exactly as lobby.mjs routeFor does.
  const ask = (cap) => {
    const plan = planOrder(match, "blue", piece.id, cap.x, cap.y);
    return {
      ok: !plan.error,
      path: plan.path ? plan.path.length : 0,
      why: plan.error || "",
      refused: Boolean(plan.error) && ROUTE_REFUSAL.test(plan.error),
    };
  };
  const occupies = (x, y) => match.pieces.some((p) => p.id !== piece.id && Number(p.x) === x && Number(p.y) === y);
  const place = (x, y) => {
    piece.x = x;
    piece.y = y;
    piece.path = [];
    piece.transport = false;
  };
  // Nearest red capital refused, a farther one routed - measured, not assumed.
  const discriminating = (x, y) => {
    if (water(x, y) || occupies(x, y)) return null;
    place(x, y);
    const rows = redCaps
      .map((cap) => ({ cap, d: capitalDistance(piece, cap), res: ask(cap) }))
      .sort((a, b) => a.d - b.d);
    if (!rows.length || rows[0].res.ok) return null;
    const routed = rows.find((row) => row.res.ok);
    return routed ? { rows, nearest: rows[0], routed } : null;
  };

  let spot = discriminating(PREFERRED.x, PREFERRED.y);
  if (!spot) {
    for (let y = WINDOW.y0; y <= WINDOW.y1 && !spot; y += WINDOW.step) {
      for (let x = WINDOW.x0; x <= WINDOW.x1 && !spot; x += WINDOW.step) spot = discriminating(x, y);
    }
  }
  if (!spot) bail("no land cell in the measured window has a refused nearest capital and a routable farther one");
  // `discriminating` left the piece standing on the cell it graded; that is the piece's position now.
  const at = { x: piece.x, y: piece.y };

  // --- arm a: the geometry the row depends on ------------------------------------------------
  // Nearest refused (and it is a ROUTING refusal, not "not selected"), farther routed.
  if (spot.nearest.res.ok) bail("the nearest red capital is routable at " + at.x + "," + at.y + ", so this row cannot discriminate");
  if (!spot.nearest.res.refused) {
    bail("the nearest capital was refused without a routing sentence: " + JSON.stringify(spot.nearest.res.why));
  }
  if (spot.routed.d <= spot.nearest.d) bail("the routable capital is not farther than the refused one");
  if (!/^No route: the ground on that line costs more than a march \(Manual p\.21, path cost 100\)\.$/.test(spot.nearest.res.why)) {
    bail("the near capital's refusal is not the server's p.21 sentence quoted whole: " + JSON.stringify(spot.nearest.res.why));
  }

  // --- arm b: the trunk orders the routable capital and keeps the refusal ---------------------
  const chosen = await orderFirstRouted(redCaps, { from: piece, ask });
  if (!chosen.ok) bail("the route check found no routable red capital: " + JSON.stringify(chosen.tried));
  if (chosen.capital !== spot.routed.cap.name) {
    bail("the arm ordered " + chosen.capital + " but the nearest ROUTABLE capital is " + spot.routed.cap.name);
  }
  const first = chosen.tried[0];
  if (!first || first.capital !== spot.nearest.cap.name) {
    bail("the arm did not try the nearest capital first: " + JSON.stringify(chosen.tried));
  }
  if (first.ok) bail("the nearest capital was recorded as routed: " + first.capital);
  if (first.why !== spot.nearest.res.why) {
    bail("the recorded refusal is not the server's sentence: " + JSON.stringify(first.why));
  }
  const ordered = chosen.tried.find((t) => t.capital === chosen.capital);
  if (!ordered || ordered.path <= 0) bail("the chosen capital carries no path: " + JSON.stringify(ordered));

  // The order itself, written the way the page's click writes it.
  const target = redCaps.find((c) => c.name === chosen.capital);
  const issued = issueOrder(match, "blue", piece.id, target.x, target.y);
  if (issued.error) bail("the server refused the order the arm chose: " + issued.error);
  const stored = match.pieces.find((p) => p.id === piece.id);
  if (!Array.isArray(stored.path) || stored.path.length <= 0) bail("the chosen order stored no path");
  const end = stored.path[stored.path.length - 1];
  if (Number(end.x) !== Number(target.x) || Number(end.y) !== Number(target.y)) {
    bail("the stored path does not end on " + target.name + ": " + JSON.stringify(end));
  }

  // --- arm c: what the mutant does, computed here so the row's non-vacuity is on the record ----
  // A nearest-only policy (M-1) asks one capital and stops. It must come out with NO order and the
  // refusal in hand: if this arm could succeed, the row above would not be able to fail.
  const nearestOnly = async (caps, opts) => {
    const nearest = [...caps].sort((a, b) => capitalDistance(opts.from, a) - capitalDistance(opts.from, b))[0];
    const res = await opts.ask(nearest);
    return { ok: Boolean(res.ok), capital: res.ok ? nearest.name : null, why: res.why || "", tried: [{ capital: nearest.name, ...res }] };
  };
  const mutant = await nearestOnly(redCaps, { from: piece, ask });
  if (mutant.ok) bail("M-1 (nearest-only) still finds an order on this row, so the row is vacuous");
  if (mutant.capital !== null) bail("M-1 (nearest-only) named a capital it never routed");

  // --- arm d: a non-routing failure stops the walk instead of burning the other capitals -------
  let asked = 0;
  const notSelected = await orderFirstRouted(redCaps, {
    from: piece,
    ask: (cap) => {
      asked += 1;
      if (cap.name === spot.nearest.cap.name) return { ok: false, why: "not selected", refused: false };
      return ask(cap);
    },
  });
  if (notSelected.ok) bail("a non-routing failure was papered over by the next capital");
  if (asked !== 1) bail("the walk kept trying capitals after a non-routing failure: asked " + asked);
}
