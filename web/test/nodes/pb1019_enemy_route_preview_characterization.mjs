// pb1019_enemy_route_preview_characterization — PB-1019: what each seat's payload
// carries for ROUTES today (enemyRouteSteps 3), characterized as the code does them.
// Card queued 2026-12-27 07:20 ET, assigned #19917, base 2641689. Source: vault
// Open RE Questions Q81 (fog play-test fog_live_0db24d1 found the enemy path capped
// at 3 cells, matching Manual p.12; whether the original SENDS the next 3 route
// cells is unread). Tests-only, branch-only, zero product bytes: view.mjs is READ
// here, never changed.
//
// REMAKE CHARACTERIZATION, NOT EXE CONFIRMATION. Every arm below carries the label
//   "remake characterization; Q81 open (Manual p.12), not confirmed from the exe"
// The manual read and the DOSBox watch are both owed for Q81, so nothing here
// claims the exe sends what the port sends. When the Q81 answers land, a
// disagreement shows up here as a deliberate, visible change: the pin reds on its
// named arm, and the card says which read moved.
//
// Code read at base 2641689 (AC1 citations):
//   cap:       web/server/rules.mjs:614-616 enemyRouteSteps() reads
//              rules().enemyRouteSteps; the config value is 3
//              (config/game.json:436). The accessor is the ONLY reader of the key.
//   cut:       web/server/view.mjs:104-106 enemyRoutes(piece) =
//              cloneSteps(piece.path).slice(0, enemyRouteSteps()) — the first cap
//              steps, in order, a copy (the match is never shortened).
//   applied:   view.mjs:697 the enemy loop grades each piece
//              `const steps = memory ? [] : enemyRoutes(unit)` and :699 files
//              `if (steps.length) routes[unit.id] = cloneSteps(steps)`. A piece the
//              seat cannot see never reaches the cut: :664 `if (!source) continue;`
//              skips it whole — absent from pieces AND from the route table. A
//              remembered piece (PB-734) ships from the snapshot with path [] and no
//              route (:697's memory branch), so a remembered contact carries zero
//              route cells too.
//   own:       view.mjs:100-102 ownRoutes(piece) = cloneSteps(piece.path), UNCAPPED,
//              applied at :652 with the same :653 route-table filing.
//   wire:      the seat payload's `routes` table is keyed by piece id; a piece with
//              an empty path files no key (sight.mjs's `!("red:still" in ...)` idiom).
//   reconnect: lobby.mjs:1016-1021 — a returning socket lands back on the SAME
//              forSeat view, so a reconnect cannot be a second, looser route view.
//   client:    render.mjs:2636 already draws the slice the server sent; pb272
//              :261 pins that the page never calls the server's cap accessor itself.
//
// CENSUS (AC1) — what already grades this domain, and what is dark:
//   sight.mjs (order 160): the routes section pins the MECHANISM — a visible enemy
//     route is cut to min(len, cap), the first cap cells verbatim, the piece's own
//     wire path cut with it, the own route uncapped, the match unshortened, a hidden
//     SUBMARINE leaves no route behind. PB-1008 made it standalone-runnable
//     (requiresCtx). Its hidden-route case is the sub rule's, on a piece with NO
//     queued route; its route lengths are 5 and 1 against a cap of 3.
//   pb272_show_paths.mjs:261: the client never calls enemyRouteSteps() itself — the
//     page draws what the wire carries. Not a wire-content pin.
//   PB-961 pb961-seat-payload-leak-matrix @ 0e401d53 (UNMERGED, branch-only): the
//     seat-payload presence/absence matrix for both seats, classes 0-4 in/out. It
//     grades WHO is on the wire, never what a route carries.
//   PB-1004 pb1004-...-rules-guard @ 9af19f50 (UNMERGED, branch-only): the owner-only
//     wire gate on the sightR2 field (view.mjs:460-463). A different field of the
//     same payload.
//   pb593/pb413/pb283/pb302/pb222/pb734/pb762/pb393/pb452a/pb152: the sub, memory,
//     radius, aircraft and opponent-view doors — presence and reason pins, never
//     route CONTENT. pb962-sight-source, pb446_fog, pb666_fog_pair, pb857_fog_peace,
//     pb900/pb924/pb938/pb979/pb989/pb996 (fog/recon siblings on the remotes): the
//     discovery and reveal lanes.
//   Siblings checked on both remotes (ls-remote refs/heads/pb*, 974 on nas / 937 on
//   origin; the ten domain siblings below diffed for the enemyRouteSteps/enemyRoutes
//   token): pb961 0e401d53, pb1004 9af19f50, pb989 cab509ef, pb996 1150ef81, pb1013
//   69e00d74, pb1014 5489f022, pb1015 334d7524, pb1016 5a57fb7c, pb1017 b16c42ae,
//   pb1018 abb90d27 — every one carries the token ONLY through the two in-tree files
//   (pb272, sight); no sibling adds its own route-preview pin. The seam is dark of
//   characterization.
//   DARK RUNGS this pin adds (darkness probe at base 2641689, mutants D-1 send-4-
//   steps and D-2 send-full-route over the 11-file route-table census; results on
//   file at /mnt/nas/host-ops/openchq/pb1019/darkness-probe.stdout):
//     (1) the Q81 LABELED characterization itself: sight.mjs grades the cut as
//         mechanics with no label naming the open question; nothing in the tree says
//         "this is what the remake sends TODAY, Q81 open".
//     (2) the out-of-sight rung WITH a queued route: no in-tree fixture ever puts a
//         route on a piece the seat cannot see and grades the payload for it —
//         sight.mjs's hidden case is a submarine with an EMPTY path (the sub rule),
//         and its reach arms' unseen pieces carry no route. "0 route cells AND the
//         piece absent" for an ordinary land piece with a queued order is dark.
//     (3) the own-route boundary beyond the cap: sight.mjs's own route is 5 steps
//         (cap+2); a 9-step own route (cap x 3) with the explicit "not the cap's
//         slice" check is dark.
//
// Arm failures are COLLECTED, not thrown first-fail: the battery grades the EXACT
// arm set each mutant reds through BOTH legs (standalone _only.mjs and the in-suite
// OPENCHQ_NODES_ONLY ctx), pb416's pattern. The cap value is read from ctx.config —
// the file the server reads — never through rules().enemyRouteSteps(), so a mutant
// that moves the accessor cannot move the expectation with it.
//
// Mutants: web/test/mutants/pb1019_enemy_route_preview_characterization_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1019_enemy_route_preview_characterization.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1019_enemy_route_preview_characterization.mjs node web/test/run.mjs

import { openMatch } from "../../server/match.mjs";
import { forSeat, withinSight } from "../../server/view.mjs";

export const name = "pb1019_enemy_route_preview_characterization";
// PB-1008: the arms read ctx.config.enemyRouteSteps (the cap the server ships), so
// the bare {} census ctx cannot grade it. requiresCtx hands _only.mjs's pin run.mjs's
// makeContext: config, no server — nothing here touches the wire.
export const requiresCtx = true;

const failures = [];

function armFail(arm, message) {
  failures.push(arm + ": " + message);
}

function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}

function eq(arm, what, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) armFail(arm, what + ": " + a + " !== " + b);
}

// The sight.mjs unit idiom: a plain piece with the fields viewPiece reads.
function unit(id, side, x, y, extra = {}) {
  return {
    id,
    side,
    domain: "land",
    kind: "infantry",
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    ...extra,
  };
}

function steps(n, x0, y) {
  const out = [];
  for (let i = 0; i < n; i += 1) out.push({ x: x0 + i, y, pace: 1 });
  return out;
}

export async function run(ctx) {
  const routeSteps = Number(ctx && ctx.config ? ctx.config.enemyRouteSteps : undefined);
  // The cap sanity rides arm A: it is the arm whose expected value IS the cap.
  must("A", Number.isInteger(routeSteps) && routeSteps > 0,
    "config.enemyRouteSteps is not a positive integer");

  // ---- A: a visible enemy with a route longer than the cap carries exactly the cap,
  // the next cells in order. Label: remake characterization; Q81 open (Manual p.12),
  // not confirmed from the exe. The fixture's route is 9 cells (cap x 3); the wire
  // must carry cells 0..2 verbatim and cell 3 must NOT be there.
  {
    const march = openMatch("1942");
    const nine = steps(9, 5, 60);
    march.pieces = [
      unit("blue:scout", "blue", 2, 60),
      unit("red:marcher", "red", 4, 60, { kind: "tank", path: steps(9, 5, 60).map((s) => ({ ...s })) }),
    ];
    must("A", nine.length > routeSteps,
      "the fixture route is no longer longer than the cap; arm A grades nothing");
    const view = forSeat(march, "blue");
    const enemyRoute = view.routes["red:marcher"];
    must("A", Array.isArray(enemyRoute),
      "a visible enemy with a queued route has no route in the view");
    if (Array.isArray(enemyRoute)) {
      eq("A", "the enemy route carries exactly the cap - not one more, not one less",
        enemyRoute.length, routeSteps);
      eq("A", "the enemy route is the first cap cells, in order",
        enemyRoute, nine.slice(0, routeSteps));
      must("A", enemyRoute[routeSteps] === undefined,
        "the cell one past the cap rode along");
    }
    const piece = view.pieces.find((p) => p.id === "red:marcher");
    must("A", Boolean(piece), "the visible enemy piece is absent from the view");
    if (piece) {
      eq("A", "the piece's own wire path carries the cap, not the stored route",
        piece.path.length, routeSteps);
      eq("A", "the piece's wire path is the first cap cells, in order",
        piece.path, nine.slice(0, routeSteps));
    }
    eq("A", "the route table carries exactly the routed visible enemy",
      Object.keys(view.routes).sort(), ["red:marcher"]);
    const stored = march.pieces.find((p) => p.id === "red:marcher");
    eq("A", "forSeat did not shorten the route stored in the match", stored.path.length, 9);
  }

  // ---- B: an enemy piece out of sight carries 0 route cells and the piece is absent
  // from the payload. Label: remake characterization; Q81 open (Manual p.12), not
  // confirmed from the exe. The fixture queues a 5-cell route on the out-of-sight
  // piece — the dark rung: no other in-tree fixture pairs an unseen piece with a
  // queued route. The distance fact is graded with the product's own predicate so a
  // future sight widening reddens the PRECONDITION (a deliberate change) instead of
  // silently moving the rung; the wire fact below is graded against the payload.
  {
    const far = openMatch("1942");
    far.pieces = [
      unit("blue:scout", "blue", 2, 60),
      unit("red:far", "red", 40, 60, { kind: "tank", path: steps(5, 41, 60).map((s) => ({ ...s })) }),
    ];
    const scout = far.pieces.find((p) => p.id === "blue:scout");
    const foe = far.pieces.find((p) => p.id === "red:far");
    must("B", foe.path.length === 5,
      "the fixture's out-of-sight enemy no longer carries a queued route; the rung grades nothing");
    must("B", !withinSight(scout, foe),
      "the fixture's enemy is no longer out of sight by distance; arm B grades the wrong rung");
    const view = forSeat(far, "blue");
    must("B", !view.pieces.some((p) => p.id === "red:far"),
      "an enemy out of sight leaked into the view");
    must("B", !("red:far" in view.routes),
      "an enemy out of sight left a route behind");
    eq("B", "the route table is empty for a seat whose only enemy is out of sight",
      Object.keys(view.routes), []);
    must("B", view.pieces.some((p) => p.id === "blue:scout"),
      "the seat's own scout is absent; the absence above proves nothing");
  }

  // ---- C: an own piece carries the FULL route, uncapped. Label: remake
  // characterization; Q81 open (Manual p.12), not confirmed from the exe. The own
  // route is 9 cells (cap x 3): the whole thing rides, in order, and the arm says
  // explicitly that it is NOT the cap's slice.
  {
    const own = openMatch("1942");
    const nine = steps(9, 3, 70);
    own.pieces = [
      unit("blue:scout", "blue", 2, 60),
      unit("blue:marcher", "blue", 2, 70, { path: steps(9, 3, 70).map((s) => ({ ...s })) }),
    ];
    must("C", nine.length > routeSteps,
      "the fixture own route is no longer longer than the cap; arm C grades nothing");
    const view = forSeat(own, "blue");
    const ownRoute = view.routes["blue:marcher"];
    must("C", Array.isArray(ownRoute),
      "the seat's own routed piece has no route in the view");
    if (Array.isArray(ownRoute)) {
      eq("C", "the own route rides whole - all nine cells", ownRoute.length, 9);
      eq("C", "the own route is the full route, in order", ownRoute, nine);
      must("C", JSON.stringify(ownRoute) !== JSON.stringify(nine.slice(0, routeSteps)),
        "the own route was cut to the enemy cap");
    }
    const piece = view.pieces.find((p) => p.id === "blue:marcher");
    must("C", Boolean(piece), "the seat's own routed piece is absent from the view");
    if (piece) {
      eq("C", "the own piece's wire path carries all nine cells", piece.path.length, 9);
    }
    eq("C", "the route table carries exactly the own marcher",
      Object.keys(view.routes).sort(), ["blue:marcher"]);
    const stored = own.pieces.find((p) => p.id === "blue:marcher");
    eq("C", "forSeat did not touch the route stored in the match", stored.path.length, 9);
  }

  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
}