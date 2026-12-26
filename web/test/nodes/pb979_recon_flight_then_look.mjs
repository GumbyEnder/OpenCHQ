// pb979_recon_flight_then_look — PB-979: the recon satellite's pass reads the cell it REACHED,
// not the cell it left. tickSatellites' own contract (satellite.mjs:506) is "One running round for
// every satellite in orbit: fly, look, and fall if the last boost is spent" — the look runs AFTER
// the flight loop and must read the satellite's post-flight position, so the manual's circle
// travels with the satellite.
//
// Manual p.29 L1145-1148: "Each satellite has a reconnaissance radius, shown as a circle
// surrounding that satellite on the satellite map. Within this radius, all enemy units are exposed
// except submarines." The circle surrounds the satellite — its current cell, this round. p.12
// L425-429: "Your observation satellite shows you all enemy units within its radius (except
// submarines, which remain hidden). By moving the satellite, you can get very good reconnaissance
// on enemy posi-[tions]" — moving the satellite changes what the window covers, which is only true
// if the window is drawn at the cell it reaches. p.20: "Enemy units are hidden from sight until
// they enter the scanning radius of one of your units." docs/re/SYSTEMS.md §15 (Satellite System,
// 0x107e) is the RE anchor. NOTE on the card's page list: in this 70-page manual p.14-15 and p.26
// carry Foreign Aid, Game Controls and Air Missions — the fog-of-war rules live at p.12/p.20/
// p.29/p.31, and those verified pages (plus SYSTEMS.md, the card's named alternative) are cited.
//
// AC1 census at cut time (base 25b6e1f9) — why this seam is dark:
//   - Flight pins read POSITION, never the reveal: pb224_ac2_fly asserts the flown cell
//     (40+speedCells) and refusals only; pb224_ac5_view orders a move and ticks, then reads the
//     frame's satellite cell — no reveal, no stamp, no event is read by either.
//   - Every reveal pin uses a STATIONARY record (path: []): pb869_satellite_guard's edge arms are
//     hand-built records with empty paths (the radius-edge sweep never flies); pb938's arms 1-3
//     are stationary; pb224_ac3_scan's pass sits under the satellite with no order.
//   - The killer pins fly but never scan: pb377 grades the lifecycle (burst on arrival), pb938
//     arm 2 pins that a flying killer stamps nothing — the one flying pin that reads a reveal
//     grades its ABSENCE, for the one kind that must never produce one.
//   - Fuel/fall: pb224_ac4_fuel spends fuel and grades satellite_down; grep at cut time found
//     zero reveal/forSeat reads in that file. The view guards (pb889, pb224_satellite_room) never
//     call tickSatellites with a path. Attribution and the peace crossing: pb404, pb857 (intel
//     half), pb938 arm 4 (satellite half) — all stationary or wire-side. Submarine stealth:
//     pb222/pb593/pb875/pb224_ac3. Intel-bar scanning: pb158/t022_scan/lobby sampling — a
//     different door (late.mjs), not the satellite tick.
//   - Unmerged branches at cut time: pb976_sub_order_visibility (sub-order wire),
//     pb973_sat_era_buy_doors (buy doors), pb978_round_clock_stamps (clock) — none flies a recon
//     satellite and reads what the pass exposes.
//   So no pin in web/test flies a recon satellite (orderSatellite -> tickSatellites) and reads the
//   stamp or the event it produces. The ordering is ungraded.
//
// Why the battery carries ONE mutant: this rung has exactly one door — the position the look
// reads. Every other single-site mutation inside the loop reddens a rung pinned elsewhere: the
// speed budget -> pb224_ac2_fly; the per-round radius re-read -> pb938 arm 3; the killer's
// continue -> pb938 arm 2; the submarine skip -> pb222/pb869/pb224_ac3; the stamp lifetime ->
// pb224_ac3; the fall -> pb224_ac4_fuel; the scan edges -> pb869; attribution/peace -> pb404 and
// pb938 arm 4. PB-945 shipped a single-mutant battery on the same grounds.
//
// Arms (each failing by its own token, the pb978 shape; the fixture is a bare sky with cash for
// the buy door — pb938's skyMatch shape plus sides cash — and the satellite is bought and ordered
// through the real doors, buySatellite/orderSatellite, so the flight line is the product's own
// flightLine, not a hand-built path):
//   (p979-arrival-reveal)             a tank sits ON the destination cell; one tick flies the
//                                     12-cell order, lands the satellite on the tank, and the pass
//                                     stamps it (revealedRound/revealedBy) with one satellite
//                                     event at reveals=1 naming the cell reached. The landed-cell
//                                     legs prove the tick processed the flight, so the stamp legs
//                                     cannot pass vacuously.
//   (p979-passed-over-stays-hidden)   a tank sits 3 cells east of the LAUNCH cell and the order
//                                     flies 12 further east: the pass exposes nothing — the tank
//                                     is 9 cells from the cell reached, outside the radius-6
//                                     window. No stamp, no satellite event. The pass is a window
//                                     at the cell reached, not a sweep of the route.
//   (p979-event-names-the-cell-reached) a tank sits at radius 6 from BOTH the launch cell and the
//                                     cell reached, so it is stamped under either reading (the
//                                     arm's own control leg); the satellite event must still name
//                                     the cell the satellite REACHED (the destination's x/y), not
//                                     the cell it left. p.29's circle surrounds the satellite.
//
// Fixture preconditions assert the shipped config literals (speedCells 12, scanRadius 6) the
// geometry is built on, pb446's convention: a config move must turn this pin red loudly, not
// silently mis-grade the arms. No new ledger marks of either kind: every arm asserts a stamp, an
// event or a position the shipped code already produces.
//
// What breaks if this node is removed: a refactor that reveals before the flight loop (or reads
// a stale position) exposes the launch cell and hides the destination — the satellite "looks"
// where it was, the manual's circle follows the old cell, and every flight/reveal pin stays green.

import { buySatellite, orderSatellite, satelliteRules, tickSatellites } from "../../server/satellite.mjs";

export const name = "pb979_recon_flight_then_look";

const LAUNCH_X = 100;
const LAUNCH_Y = 40;

// pb938's bare sky, plus the cash the buy door reads: the satellites and the pieces, and nothing
// else, so every stamp and event below comes from the fixture's own flight.
function skyMatch(satellites, pieces) {
  return {
    era: "1986", round: 5, clock: "running", over: false, winner: null,
    pieces, satellites, sites: [], capitals: {},
    sides: { blue: { cash: 50000 }, red: { cash: 50000 } },
  };
}

function piece(id, side, kind, x, y) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, movedRound: -1, meter: 80, strength: 100, maxStrength: 100,
    revealedRound: 0, revealedBy: null,
  };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const cfg = satelliteRules();
  const SPEED = Number(cfg.speedCells);
  const R = Number(cfg.scanRadius);
  // The geometry is built on the shipped numbers: the passed-over tank must sit outside the window
  // at the cell reached (SPEED - 3 > R) and the both-cells tank exactly on its edge (SPEED - 6 = R).
  want(SPEED === 12 && R === 6, "p979-arrival-reveal",
    "the fixture's geometry needs the shipped config (speedCells 12, scanRadius 6), got ["
      + SPEED + ", " + R + "] - the arms would mis-grade silently");
  if (fails.length) throw new Error(fails.join("\n"));

  const DEST_X = LAUNCH_X + SPEED; // one tick flies the whole order: 12 steps at speed 12

  // ---- arm 1: the pass reveals at the cell the satellite reached --------------------------------
  {
    const tank = piece("red:tank:arrival", "red", "tank", DEST_X, LAUNCH_Y);
    const match = skyMatch([], [tank]);
    const bought = buySatellite(match, "blue", LAUNCH_X, LAUNCH_Y);
    want(bought.ok === true, "p979-arrival-reveal", "the buy door refused: " + JSON.stringify(bought));
    const order = orderSatellite(match, "blue", bought.satellite.id, DEST_X, LAUNCH_Y);
    want(order.ok === true, "p979-arrival-reveal", "the order door refused: " + JSON.stringify(order));
    const events = tickSatellites(match);
    const sat = match.satellites[0];
    want(sat && sat.x === DEST_X && sat.movedRound === 5, "p979-arrival-reveal",
      "the satellite must land on the ordered cell in one tick (proof the tick flew it): got ["
        + (sat && sat.x) + ", " + (sat && sat.movedRound) + "]");
    want(tank.revealedRound === 5 && tank.revealedBy === "satellite", "p979-arrival-reveal",
      "the tank on the cell reached must be stamped by the pass: got [" + tank.revealedRound
        + ", " + JSON.stringify(tank.revealedBy) + "]");
    const scans = events.filter((event) => event.type === "satellite");
    want(scans.length === 1 && scans[0].reveals === 1 && scans[0].radius === R,
      "p979-arrival-reveal", "the pass must emit one satellite event at reveals=1, radius " + R
        + ": " + JSON.stringify(scans));
    want(scans[0] && scans[0].x === DEST_X && scans[0].y === LAUNCH_Y, "p979-arrival-reveal",
      "the event must name the cell the satellite reached: " + JSON.stringify(scans[0]));
  }

  // ---- arm 2: the tank the route passed over stays hidden ---------------------------------------
  {
    const tank = piece("red:tank:passed", "red", "tank", LAUNCH_X + 3, LAUNCH_Y);
    const match = skyMatch([], [tank]);
    const bought = buySatellite(match, "blue", LAUNCH_X, LAUNCH_Y);
    want(bought.ok === true, "p979-passed-over-stays-hidden", "the buy door refused: " + JSON.stringify(bought));
    const order = orderSatellite(match, "blue", bought.satellite.id, DEST_X, LAUNCH_Y);
    want(order.ok === true, "p979-passed-over-stays-hidden", "the order door refused: " + JSON.stringify(order));
    const events = tickSatellites(match);
    const sat = match.satellites[0];
    want(sat && sat.x === DEST_X && sat.movedRound === 5, "p979-passed-over-stays-hidden",
      "the satellite must land on the ordered cell in one tick (proof the tick flew it): got ["
        + (sat && sat.x) + ", " + (sat && sat.movedRound) + "]");
    want(tank.revealedRound === 0 && tank.revealedBy === null, "p979-passed-over-stays-hidden",
      "the tank 3 cells from the LAUNCH cell must stay hidden once the satellite is 9 cells away: got ["
        + tank.revealedRound + ", " + JSON.stringify(tank.revealedBy) + "]");
    const scans = events.filter((event) => event.type === "satellite");
    want(scans.length === 0, "p979-passed-over-stays-hidden",
      "a pass that reveals nothing must emit no satellite event: " + JSON.stringify(scans));
  }

  // ---- arm 3: the event names the cell reached, not the cell left -------------------------------
  {
    // Radius 6 from BOTH cells: stamped under either reading, so the stamp leg is this arm's
    // control and only the event's coordinates carry the ordering fact.
    const tank = piece("red:tank:edge", "red", "tank", LAUNCH_X + R, LAUNCH_Y);
    const match = skyMatch([], [tank]);
    const bought = buySatellite(match, "blue", LAUNCH_X, LAUNCH_Y);
    want(bought.ok === true, "p979-event-names-the-cell-reached", "the buy door refused: " + JSON.stringify(bought));
    const order = orderSatellite(match, "blue", bought.satellite.id, DEST_X, LAUNCH_Y);
    want(order.ok === true, "p979-event-names-the-cell-reached", "the order door refused: " + JSON.stringify(order));
    const events = tickSatellites(match);
    want(tank.revealedRound === 5 && tank.revealedBy === "satellite", "p979-event-names-the-cell-reached",
      "the tank on the window's edge must be stamped from either cell: got [" + tank.revealedRound
        + ", " + JSON.stringify(tank.revealedBy) + "]");
    const scans = events.filter((event) => event.type === "satellite");
    want(scans.length === 1 && scans[0].reveals === 1, "p979-event-names-the-cell-reached",
      "the pass must emit one satellite event: " + JSON.stringify(scans));
    want(scans[0] && scans[0].x === DEST_X && scans[0].y === LAUNCH_Y, "p979-event-names-the-cell-reached",
      "the event must name the cell the satellite REACHED, not the cell it left: got ["
        + (scans[0] && scans[0].x) + ", " + (scans[0] && scans[0].y) + "], wanted [" + DEST_X + ", " + LAUNCH_Y + "]");
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log(
    "pb979_recon_flight_then_look: the recon pass reads the cell the satellite reached - arrival "
      + "reveals, the passed-over tank stays hidden, and the event names the reached cell"
  );
}