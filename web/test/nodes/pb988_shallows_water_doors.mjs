// PB-988: the shallows (terrain id 2) - the dark rungs of the water-door family.
//
// Verify-first census (#19026, #19219 item 3 - unmerged sibling pb* branches on both remotes
// included). The naval movement family is heavily pinned; the id-2 water-door rungs were not:
//
//   Covered families, zero duplication:
//     - transports.mjs (PB-621/664/666 + the AC4 lane census): boarding on OCEAN coasts, cargo
//       no-shoot-back, escort, hull-not-cargo - every rung grades id-0 cells, never id 2.
//     - walker.mjs AC1: the restored walk-class table pins walkClassAllows(1,2) = false (class 1
//       refuses shallows) - but that table is the LAND walker's; the ship ORDER door routes via
//       waterStepRoute/seaRoute and never applies class 1, so the table pin says nothing about
//       what a hull order admits.
//     - pb920 (write-claim ordering): "A ship cannot end on land." on generic land cells and the
//       refusal-before-write ordering - not the water family's id boundary (id 2 in / id 3 out).
//     - pb480_lake_pace: lake movement pace (PB-480 dropped "lake" from crawlPace.transport) -
//       pace, not admission.
//     - ship_routes / lanes pins (151 waypoints, the water-pocket comment): the lane GRAPH's
//       placement set - not the order-door id boundary, not cargo boarding.
//     - pb976 naval stealth transport (UNMERGED sibling, both remotes): submarine visibility and
//       docking - not shallows admission.
//     - pb202 (sea combat), pb117 (sub merge), pb674 (carrier air group): combat and air, not
//       movement admission.
//     - move_eta / pb133 / pb355: lane ETA and span-bound timing, not admission.
//     - the oil family (pb659/pb792/pb939, t033 ECONOMY "Ships"): the sea-lane SUPPLY side.
//       Manual p.27 ("Ships use no oil ... many of the ships represented are nuclear-powered")
//       against the per-piece oil billing is that family's measured tension; this pin cites it
//       and does not re-pin it.
//
//   Dark until this pin (measured by probe on the supplied extract before authoring):
//     - the ORDER door admits shallows: move.mjs isWater is id <= WATER_MAX_ID (2), so a hull
//       ordered onto a shallows cell is accepted, walks in and arrives with transport=false -
//       the class-1 table refusal never reaches this door.
//     - CARGO boards on shallows: a land unit ordered onto an adjacent shallows cell walks in,
//       syncTransport flags transport=true with exactly one "embarked" event naming its kind
//       (PB-346) - the Manual p.21 boarding sentence, graded off an id-2 cell instead of an
//       ocean coast.
//     - the PLACEMENT set agrees with the door: every shallows cell on the supplied extract is
//       in sailableWater - no shallows pocket is excluded from the water flood.
//     - the OUTER boundary holds at id 3: a lake cell is refused to a hull with "A ship cannot
//       end on land." - the Manual's terrain table (p.21) calls Lake "Full Sea", but the port's
//       water door stops at id 2 (PB-536's measured verdict: the table loses to the exe).
//
// Manual (this 70-page edition, printed pages, verified directly against the extract):
//   p.21 - the "board transports" boarding sentence; "Naval units cannot cross land."; "All sea
//          units (except transports, which are slightly slower) move at the same rate of speed.";
//          the terrain table (Dock / Lake / Ocean = Full Sea).
//   p.22 - Sea Routes: land units board transports and become sea units; lanes are the standard
//          paths, "sometimes tortuous-looking but are usually faster".
//   p.27 - Economics and Oil (cited for the supply family above).
// Door-string lineage: pb920 cites "A ship cannot end on land." to Manual p.21.
//
// Arms (real board extract via openMatch("1986", []); each leg finds its own geometry by a
// deterministic y-then-x scan of the supplied cells):
//   (pb988-hull-shallows-door)    A. hull on ocean adjacent to shallows -> the order is ADMITTED,
//                                  it walks in and arrives transport=false, kind/domain intact,
//                                  no embarked event (the hull is not cargo on id 2)
//   (pb988-cargo-shallows-boards) B. tank on plain adjacent to shallows -> the order is ADMITTED,
//                                  it walks in, transport=true, exactly one "embarked" event
//                                  naming its kind, kind preserved (cargo keeps its land kind)
//   (pb988-sailable-shallows)     C. the placement set agrees with the door: the fixture shallows
//                                  cells are in sailableWater, and every shallows cell on the
//                                  board is (no excluded pocket)
//   (pb988-lake-refused)          D. hull -> lake cell (id 3) refused with the p.21 sentence;
//                                  the refused order leaves the hull in place

import { boardPayload, CELL_W, CELL_H, resolveDataRoot } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, advance } from "../../server/move.mjs";
import { sailableWater } from "../../server/lanes.mjs";

export const name = "pb988_shallows_water_doors";

const SHALLOWS = 2;
const OCEAN = 0;
const PLAIN = 8;
const LAKE = 3;
const LAND_REFUSED = "A ship cannot end on land.";

function mkPiece(id, domain, kind, x, y) {
  return { id, side: "blue", domain, kind, x, y, path: [], strength: 60, fighting: null, meter: 40 };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const root = resolveDataRoot();
  const board = boardPayload();
  if (!root || !board || !Array.isArray(board.cells)) {
    throw new Error("(pb988-board) the data root / board extract is unavailable - this guard grades the supplied board");
  }
  const at = (x, y) => board.cells[y * CELL_W + ((x % CELL_W) + CELL_W) % CELL_W];

  // Deterministic seam scans (y then x): a shallows cell with an OCEAN neighbour for the hull
  // leg, a shallows cell with a PLAIN neighbour for the cargo leg, the first LAKE cell for the
  // refusal leg. Neighbour order is fixed (right, left, below, above) so the fixture geometry is
  // the same on every run of the same extract.
  const NBR = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let hullSea = null, hullShallows = null, cargoLand = null, cargoShallows = null, lake = null;
  for (let y = 0; y < CELL_H && !(hullSea && cargoLand && lake); y++) {
    for (let x = 0; x < CELL_W && !(hullSea && cargoLand && lake); x++) {
      if (at(x, y) !== SHALLOWS) continue;
      for (const [dx, dy] of NBR) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= CELL_W || ny >= CELL_H) continue;
        const id = at(nx, ny);
        if (!hullSea && id === OCEAN) { hullShallows = { x, y }; hullSea = { x: nx, y: ny }; }
        if (!cargoLand && id === PLAIN) { cargoShallows = { x, y }; cargoLand = { x: nx, y: ny }; }
      }
    }
    if (!lake) {
      for (let lx = 0; lx < CELL_W && !lake; lx++) if (at(lx, y) === LAKE) lake = { x: lx, y };
    }
  }
  want(hullSea && hullShallows, "pb988-hull-shallows-door",
    "the supplied extract must carry a shallows cell adjacent to ocean for the hull leg");
  want(cargoLand && cargoShallows, "pb988-cargo-shallows-boards",
    "the supplied extract must carry a shallows cell adjacent to plain for the cargo leg");
  want(lake, "pb988-lake-refused", "the supplied extract must carry at least one lake cell (id 3)");
  if (fails.length) throw new Error(fails.join("\n"));

  // ---- A. the order door admits a hull onto shallows ------------------------------------------
  const aMatch = openMatch("1986", []);
  const hull = mkPiece("blue:cruiser:988a", "sea", "cruiser", hullSea.x, hullSea.y);
  aMatch.pieces.push(hull);
  const aOrder = issueOrder(aMatch, "blue", hull.id, hullShallows.x, hullShallows.y);
  want(aOrder && aOrder.ok === true && !aOrder.error, "pb988-hull-shallows-door",
    "a hull ordered onto an adjacent shallows cell must be admitted, got: " + JSON.stringify(aOrder && aOrder.error));
  const aWalk = [];
  let aHops = 0;
  while (hull.path.length && aHops++ < 4) aWalk.push(...advance(aMatch));
  want(hull.x === hullShallows.x && hull.y === hullShallows.y, "pb988-hull-shallows-door",
    "the hull must arrive ON the shallows cell, at " + hull.x + "," + hull.y);
  want(hull.transport === false, "pb988-hull-shallows-door",
    "a hull on shallows is not cargo (the domain guard), transport must be false, got: " + JSON.stringify(hull.transport));
  want(hull.kind === "cruiser" && hull.domain === "sea", "pb988-hull-shallows-door",
    "the hull must keep its kind and domain on shallows");
  want(!aWalk.some((e) => e.type === "embarked"), "pb988-hull-shallows-door",
    "the hull's arrival must emit no embarked event: " + JSON.stringify(aWalk.map((e) => e.type)));

  // ---- B. cargo boards on shallows (the p.21 sentence off an id-2 cell) -----------------------
  const bMatch = openMatch("1986", []);
  const cargo = mkPiece("blue:tank:988b", "land", "tank", cargoLand.x, cargoLand.y);
  bMatch.pieces.push(cargo);
  const bOrder = issueOrder(bMatch, "blue", cargo.id, cargoShallows.x, cargoShallows.y);
  want(bOrder && bOrder.ok === true && !bOrder.error, "pb988-cargo-shallows-boards",
    "a land unit ordered onto an adjacent shallows cell must be admitted, got: " + JSON.stringify(bOrder && bOrder.error));
  const bWalk = [];
  let bHops = 0;
  while (cargo.path.length && bHops++ < 4) bWalk.push(...advance(bMatch));
  want(cargo.x === cargoShallows.x && cargo.y === cargoShallows.y, "pb988-cargo-shallows-boards",
    "the cargo must arrive ON the shallows cell, at " + cargo.x + "," + cargo.y);
  want(cargo.transport === true, "pb988-cargo-shallows-boards",
    "a land unit on shallows is cargo (transport), got: " + JSON.stringify(cargo.transport));
  want(cargo.kind === "tank", "pb988-cargo-shallows-boards",
    "cargo keeps its land kind, got: " + JSON.stringify(cargo.kind));
  const boarded = bWalk.filter((e) => e.type === "embarked");
  want(boarded.length === 1, "pb988-cargo-shallows-boards",
    "exactly one embarked event must fire, got: " + JSON.stringify(bWalk.map((e) => e.type)));
  want(boarded.length === 1 && boarded[0].kind === "tank" && boarded[0].pieceId === cargo.id,
    "pb988-cargo-shallows-boards",
    "the embarked event must name the kind and piece (PB-346): " + JSON.stringify(boarded[0]));

  // ---- C. the placement set agrees with the door ----------------------------------------------
  const sailable = sailableWater(root);
  want(sailable instanceof Set && sailable.has(hullShallows.x + "," + hullShallows.y)
    && sailable.has(cargoShallows.x + "," + cargoShallows.y), "pb988-sailable-shallows",
    "the fixture shallows cells must be in sailableWater (the placement set)");
  let shallowTotal = 0, sailableShallow = 0;
  for (let y = 0; y < CELL_H; y++) {
    for (let x = 0; x < CELL_W; x++) if (at(x, y) === SHALLOWS) shallowTotal++;
  }
  for (const key of sailable) {
    const comma = String(key).indexOf(",");
    if (comma < 0) continue;
    const sx = Number(String(key).slice(0, comma)), sy = Number(String(key).slice(comma + 1));
    if (at(sx, sy) === SHALLOWS) sailableShallow++;
  }
  want(shallowTotal > 0 && sailableShallow === shallowTotal, "pb988-sailable-shallows",
    "every shallows cell on the board must be sailable (no excluded pocket), counted "
    + sailableShallow + " of " + shallowTotal);

  // ---- D. the outer boundary holds at id 3: a lake is land to the water door ------------------
  const dMatch = openMatch("1986", []);
  const dHull = mkPiece("blue:cruiser:988d", "sea", "cruiser", hullSea.x, hullSea.y);
  dMatch.pieces.push(dHull);
  const dOrder = issueOrder(dMatch, "blue", dHull.id, lake.x, lake.y);
  want(dOrder && dOrder.error === LAND_REFUSED, "pb988-lake-refused",
    "a hull ordered onto a lake cell must be refused with the p.21 sentence, got: " + JSON.stringify(dOrder && dOrder.error));
  want(dHull.x === hullSea.x && dHull.y === hullSea.y, "pb988-lake-refused",
    "the refused lake order must leave the hull in place");

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb988 ok: the water-door family admits shallows (id 2) and refuses lakes (id 3) - "
    + "a hull sails onto " + hullShallows.x + "," + hullShallows.y + " as transport=false, a tank boards there with one "
    + "embarked event, all " + shallowTotal + " shallows cells are sailable, and " + JSON.stringify(LAND_REFUSED)
    + " holds at the lake boundary");
}