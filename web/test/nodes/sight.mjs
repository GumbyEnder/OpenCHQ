// Node test: sight (order 160). Owner: A5.
//
// Pure module test - no server, no sockets. Each match is built directly from openMatch so a
// failure names the exact rule that broke. Radii come from ctx.config, never from a literal.

import { CELL_W, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";

export const name = "sight";
// PB-1008: the sight arms read ctx.config.enemyRouteSteps and report through ctx.fail; the bare
// {} census ctx cannot grade it - config is undefined before fail is ever needed. Declaring
// requiresCtx makes _only.mjs hand the pin run.mjs's makeContext: the suite's own ctx shape
// (fail/config), no server, because nothing here touches the wire.
export const requiresCtx = true;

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

function ids(view) {
  return view.pieces.map((piece) => piece.id).sort();
}

function expect(fail, condition, message) {
  if (!condition) fail("sight: " + message);
}

function expectAbsent(fail, view, id, why) {
  expect(fail, !ids(view).includes(id), why + " - " + id + " leaked into the view");
}

function expectPresent(fail, view, id, why) {
  expect(fail, ids(view).includes(id), why + " - " + id + " is missing from the view");
}

// X wraps for the seat's sight, so "radius cells away" means this many steps across the seam.
function acrossSeam(x, steps) {
  return (((x - steps) % CELL_W) + CELL_W) % CELL_W;
}

export async function run(ctx) {
  const { fail, config } = ctx;
  const routeSteps = Number(config.enemyRouteSteps);
  // PB-762: the seat's sight radius is no longer one scalar. Every viewer carries its own class's
  // radius in SQUARED cells - the exe's column 5 (DS:0x195b, 194c:7463/194c:7494) read through
  // `rules.sightRadius2` - and the compare is FUN_188b_0216's wrapped dx^2 + dy^2 with `<=`. These
  // scouts are infantry, class 0, radius 26 (5 cells and a corner: 5^2 + 1^2). `config.sightCells`
  // survives only as the aircraft stand-in, so this node no longer builds its border from it.
  const RADIUS2 = 26;
  expect(fail, Number.isInteger(routeSteps) && routeSteps > 0, "config.enemyRouteSteps is not a positive integer");
  expect(fail, Number.isInteger(Number(config.sightCells)), "config lost the aircraft stand-in sightCells");

  // ---- radius: exactly the class radius is seen, one further is not, and X wraps ----------
  const reach = openMatch("1942");
  reach.pieces = [
    unit("blue:scout", "blue", 2, 60),
    unit("blue:second", "blue", 150, 100),
    unit("red:edge", "red", acrossSeam(2, 5), 61), // dist2 25 + 1 = 26 exactly, across the seam
    unit("red:diagonal", "red", 2 + 5, 60 + 1), // the disc's corner: 25 + 1 = 26
    unit("red:beyond", "red", acrossSeam(2, 5), 62), // 25 + 4 = 29, one row too far
    unit("red:beyondDiagonal", "red", 2 + 6, 60), // 36 > 26, outside the disc
  ];
  const reachView = forSeat(reach, "blue");
  expectPresent(fail, reachView, "blue:scout", "own piece at 2,60");
  expectPresent(fail, reachView, "blue:second", "own piece far from everything");
  expectPresent(fail, reachView, "red:edge", "enemy at exactly the class-0 radius across the X seam");
  expectPresent(fail, reachView, "red:diagonal", "enemy at exactly the class-0 radius on the corner");
  expectAbsent(fail, reachView, "red:beyond", "enemy one row past the radius across the X seam");
  expectAbsent(fail, reachView, "red:beyondDiagonal", "enemy past the radius in dx");
  expect(
    fail,
    ids(reachView).join(",") === ["blue:scout", "blue:second", "red:diagonal", "red:edge"].sort().join(","),
    "the view carries pieces a seat may not see: " + ids(reachView).join(",")
  );

  // the same geometry must hide when the seat is red and the scouts swap sides
  const mirrored = forSeat(reach, "red");
  expectPresent(fail, mirrored, "red:edge", "an enemy of red at exactly the class-0 radius across the seam");
  expectAbsent(fail, mirrored, "blue:second", "a blue piece far from every red piece");

  // ---- routes: an enemy route is cut to its first enemyRouteSteps steps -------------------
  const fiveSteps = [
    { x: 5, y: 60, pace: 1 },
    { x: 6, y: 60, pace: 1 },
    { x: 7, y: 60, pace: 1 },
    { x: 8, y: 60, pace: 1 },
    { x: 9, y: 60, pace: 1 },
  ];
  const routed = openMatch("1942");
  routed.pieces = [
    unit("blue:scout", "blue", 2, 60),
    unit("blue:marcher", "blue", 2, 70, { path: fiveSteps.map((step) => ({ ...step })) }),
    unit("red:marcher", "red", 4, 60, { kind: "tank", path: fiveSteps.map((step) => ({ ...step })) }),
  ];
  const routedView = forSeat(routed, "blue");
  const enemyRoute = routedView.routes["red:marcher"];
  const seenSteps = Math.min(fiveSteps.length, routeSteps);
  expect(fail, Array.isArray(enemyRoute), "a visible enemy with an order has no route in the view");
  expect(
    fail,
    enemyRoute.length === seenSteps,
    "an enemy route of " + fiveSteps.length + " steps reached the seat with " + otherLength(enemyRoute) +
      " steps, expected " + seenSteps
  );
  expect(
    fail,
    JSON.stringify(enemyRoute) === JSON.stringify(fiveSteps.slice(0, routeSteps)),
    "the enemy route is not the first " + routeSteps + " steps: " + JSON.stringify(enemyRoute)
  );
  const enemyPiece = routedView.pieces.find((piece) => piece.id === "red:marcher");
  expect(
    fail,
    Array.isArray(enemyPiece.path) && enemyPiece.path.length === seenSteps,
    "the enemy piece carries a longer path than its route: " + JSON.stringify(enemyPiece.path)
  );
  const ownRoute = routedView.routes["blue:marcher"];
  expect(
    fail,
    Array.isArray(ownRoute) && ownRoute.length === fiveSteps.length,
    "a seat's own route was cut: " + JSON.stringify(ownRoute)
  );
  // filtering is a copy, not an edit of the match
  const redInMatch = routed.pieces.find((piece) => piece.id === "red:marcher");
  expect(fail, redInMatch.path.length === fiveSteps.length, "forSeat shortened the enemy path stored in the match");

  // ---- submarines: still is absent, moving is present, fighting is present ---------------
  const boats = openMatch("1942");
  boats.pieces = [
    unit("blue:scout", "blue", 2, 60),
    unit("blue:ownSub", "blue", 2, 61, { domain: "sea", kind: "submarine" }),
    unit("red:still", "red", 3, 60, { domain: "sea", kind: "submarine" }),
    unit("red:moving", "red", 3, 61, { domain: "sea", kind: "submarine", path: [{ x: 4, y: 61, pace: 1 }] }),
    unit("red:fighting", "red", 3, 62, { domain: "sea", kind: "submarine", fighting: "blue:scout" }),
  ];
  const boatView = forSeat(boats, "blue");
  expectAbsent(fail, boatView, "red:still", "a submarine that did not move this round");
  expectPresent(fail, boatView, "red:moving", "a submarine that moved this round");
  expectPresent(fail, boatView, "red:fighting", "a submarine in a fight");
  expectPresent(fail, boatView, "blue:ownSub", "own submarine, even while still");
  expect(fail, !("red:still" in boatView.routes), "a hidden submarine left a route behind");

  // ---- hidden pieces are absent, never flagged ------------------------------------------
  const topKeys = Object.keys(reachView).sort().join(",");
  // Sorted, so roundSeconds sits before routes ("roundS" < "route").
  // result (who won, why, the decisive capital) and capitalList (the era's capitals with their
  // holders) are T-012: the end screen and the War panel draw the server's own answer, so both ride
  // every seat view. A seat that could not see them would have to rebuild them from its own pieces.
  // ownership (T-018) is the per-region owner list the Show Ownership view fills from. It is
  // public by design - both seats see the same ground - and it is a view of the site table, so it
  // leaks nothing the sites do not already carry. opponent (PB-152) is the other side's payday
  // only - the manual's Alternate Function shows income and prints ??? for the balance - and it
  // carries no purse, so it is public in the same way.
  // chat (PB-273) is the two-human message, passed in by the lobby and carried by the seat branch
  // only: it is null here because this arm calls forSeat without a room, and the key is present so a
  // field that stops riding the seat fails this pin rather than silently disappearing. The list stays
  // exhaustive and sorted so an ACCIDENTAL field is still a red.
  // countries (PB-375) is the nation-name table, indexed by country_id, and it names only what the
  // site table already carries: a site's country_id is public on both sides, so the name of that
  // country leaks nothing a seat could not read off the site row. It is one table per snapshot, not
  // a per-site copy, and it carries no position, count or flag.
  // wasteland (PB-376) is the public burned-ground list; it names cells, not hidden units.
  // end (PB-465, PM 11913) is this SEAT's own end sentences - the exe literals "We resigned" /
  // "Opponent resigned" then "We triumphed over villainy!" / "Our noble quest was lost!". It is empty
  // while the war runs, it never carries the other seat's line, and the non-seat branch has no such
  // key at all (pb465_end_sentences arm (e) pins that half).
  // dispatch (PB-774) is the round-end dispatch pick for the side the COMPUTER plays: one object
  // {side, x, y, round}, or null when the far seat is a human's. It is the exe's own marker draw
  // (FUN_1c0d_0c40, decompiled.c 9534-9541), gated to message level 3 by the page and never shown for
  // the page's own side; it names one cell of a computer unit, never a human opponent's.
  expect(fail, topKeys === "alarm,capitalList,capitals,chat,countries,dispatch,end,notes,opponent,over,ownership,peace,pieces,result,roundSeconds,routes,satellites,seat,sites,unscreened,wasteland,winner", "the view shape changed: " + topKeys);
  for (const piece of reachView.pieces) {
    for (const key of ["hidden", "visible", "concealed", "seen"]) {
      expect(fail, !(key in piece), "a piece carries a '" + key + "' flag: " + JSON.stringify(piece));
    }
  }
  for (const key of ["hidden", "hiddenCount", "hiddenPieces", "omitted"]) {
    expect(fail, !(key in reachView), "the view carries a hidden-piece count or list: " + key);
  }
  expect(
    fail,
    JSON.stringify(reachView).indexOf("red:beyond") === -1,
    "a hidden piece's id appears somewhere in the serialized view"
  );

  // ---- concealed era: the other side stays out until its capital is seen ------------------
  // PB-502: a concealed match now OPENS on a generated board, so this fixture replaces the sites AND
  // the two capital points it means to test. The archive pair (SEATS) is not on a generated board.
  const BLUE_CAPITAL = { x: 30, y: 30 };
  const RED_CAPITAL = { x: 200, y: 100 };
  const hiddenMatch = openMatch("9999");
  hiddenMatch.capitals = { blue: { ...BLUE_CAPITAL }, red: { ...RED_CAPITAL } };
  hiddenMatch.sites = [
    { id: "blueCity", name: "Blue City", x: 30, y: 30, kind: "city", owner: "blue" },
    { id: "redWell", name: "Red Well", x: 200, y: 100, kind: "oilfield", owner: "red" },
    { id: "noMans", name: "No Man's Land", x: 120, y: 70, kind: "city", owner: null },
  ];
  hiddenMatch.pieces = [
    unit("blue:scout", "blue", 10, 10),
    unit("red:army", "red", 260, 120),
    unit("red:patrol", "red", RED_CAPITAL.x - 3, RED_CAPITAL.y),
  ];
  const blind = forSeat(hiddenMatch, "blue");
  expect(fail, !ids(blind).some((id) => id.startsWith("red:")), "concealed era leaked an enemy piece before the capital was seen");
  expect(fail, blind.capitals.blue && blind.capitals.blue.x === BLUE_CAPITAL.x, "the seat lost its own capital");
  expect(fail, blind.capitals.red === undefined || blind.capitals.red === null, "concealed era sent the enemy capital before it was seen");
  expect(fail, !blind.sites.some((site) => site.id === "redWell"), "concealed era leaked an enemy-owned site");
  // PB-502 (frodo 12314 §3): a NEUTRAL row is off the seat's list too until its own sweep marks it.
  // 054c:16895 leaves every neutral at 0x00, so at round 0 the exe's list has the seat's capital only.
  expect(fail, !blind.sites.some((site) => site.id === "noMans"),
    "concealed era shipped a neutral row the seat has not marked");
  expect(fail, blind.sites.some((site) => site.id === "blueCity"), "concealed era dropped the seat's own sites");
  expect(fail, blind.notes.some((note) => String(note).includes("Moscow")), "concealed era gave no note: " + JSON.stringify(blind.notes));

  // walk a scout up to the enemy capital: the other side appears
  // PB-762: five cells off (dist2 25) is inside the infantry scout's own class-0 radius of 26; the
  // old `- radius` was an 8-cell Chebyshev reach that no piece has any more.
  hiddenMatch.pieces[0].x = RED_CAPITAL.x - 5;
  hiddenMatch.pieces[0].y = RED_CAPITAL.y;
  const found = forSeat(hiddenMatch, "blue");
  expect(fail, found.capitals.red && found.capitals.red.x === RED_CAPITAL.x, "seeing the capital did not reveal it");
  expectPresent(fail, found, "red:patrol", "an enemy next to the revealed capital");
  expect(fail, found.notes.length === 0, "the concealment note outlived the sighting: " + JSON.stringify(found.notes));
  // PB-484b (PM 12214 §3): the reveal is PER SITE. Seeing the capital stops hiding the capital and
  // its pieces, but an enemy site this seat's own sweep has not marked stays out - the exe gates each
  // row on `site[0x1102] & (side*8 + 8)` (decompiled.c:31820-31828 in the painter, :8409 in the site
  // list), never on "the capital has been seen". This line used to assert the wholesale rule.
  expect(fail, !found.sites.some((site) => site.id === "redWell"),
    "PB-484b: the reveal restored an enemy site the seat never discovered");
  // ...and the seat's own known bit is what puts that row on the map.
  hiddenMatch.sites.find((site) => site.id === "redWell").known = 0x08;
  const swept = forSeat(hiddenMatch, "blue");
  expect(fail, swept.sites.some((site) => site.id === "redWell"),
    "PB-484b: a site carrying the seat's own known bit is still missing from the map");
  hiddenMatch.sites.find((site) => site.id === "redWell").known = 0;
  expectAbsent(fail, found, "red:army", "an enemy army still out of sight after the reveal");

  // the sighting is remembered: the scout walks away and the side stays known
  hiddenMatch.pieces[0].x = 10;
  hiddenMatch.pieces[0].y = 10;
  const remembered = forSeat(hiddenMatch, "blue");
  expect(fail, remembered.capitals.red && remembered.capitals.red.x === RED_CAPITAL.x, "the capital was forgotten after the scout left");

  // red is still blind: concealment is per seat, not shared
  const redBlind = forSeat(hiddenMatch, "red");
  expectAbsent(fail, redBlind, "blue:scout", "blue's scout is out of red's sight");
  expect(fail, redBlind.capitals.blue === undefined || redBlind.capitals.blue === null, "red saw blue's capital without finding it");

  // a normal era never conceals a side
  // PB-646 re-based this arm: 1918's seats come from the original's DS:0x1bbe table (blue 17 Paris,
  // red 11 Berlin), and a site-less openMatch has no cells to join those ids to. Pass the era's own
  // board, and assert the table's pair rather than the archive's Moscow.
  const openEra = openMatch("1918", matchSites("1918"));
  openEra.pieces = [unit("blue:scout", "blue", 2, 60), unit("red:army", "red", 200, 100)];
  const openView = forSeat(openEra, "blue");
  expect(fail, openView.capitals.red && openView.capitals.red.x === 161 && openView.capitals.red.y === 30,
    "the 1918 view concealed the enemy capital (Berlin 161,30)");
  expectAbsent(fail, openView, "red:army", "an enemy far from every blue piece in 1918");
}

function otherLength(value) {
  return Array.isArray(value) ? value.length : JSON.stringify(value);

  // --- the seat view carries what the seat can spend, and when it is next paid ---------
  // Without this the page cannot draw a payment countdown and the clock is dead time.
  const purse = openMatch("1986", []);
  purse.clock = "running";
  purse.round = 22;
  purse.sides = { blue: { cash: 7, fuel: 100 }, red: { cash: 3, fuel: 100 } };
  const mineView = forSeat(purse, "blue");
  expect(fail, mineView.seat && mineView.seat.cash === 7, "the seat view lost its cash");
  expect(fail, mineView.seat && mineView.seat.fuel === 100, "the seat view lost its fuel");
  expect(fail, mineView.seat && Number.isFinite(mineView.seat.payIn), "the seat view has no payment countdown");
  expect(fail, mineView.seat.payIn > 0 && mineView.seat.payIn <= mineView.seat.payEvery, "the countdown is outside one payment");
  // The other side's purse must not travel: a seat knows only its own.
  expect(fail, !JSON.stringify(mineView).includes('"cash":3'), "the enemy purse leaked into the seat view");
}
