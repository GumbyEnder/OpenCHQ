// pb869_satellite_guard - the satellite rows of Manual p.29 the existing pins do NOT cover: the
// EDGES of the two radii (scan and kill), the empty-space detonation, and the cylindrical distance
// the radii are measured with. PB-869, tests-only, zero product bytes.
//
// ALREADY PINNED, cited not re-armed:
//   * a recon satellite never exposes a submarine, on the wire: pb222_satellite_sub (p.29 L326/
//     L329/L936). The ledger row R-44 (docs/re/SUB_VISIBILITY.md:92) carries the value's open
//     status; this node arms only the EDGE of that rule, at exactly scanRadius, against a tank at
//     the same distance in the same tick.
//   * the killer's whole life cycle: pb377_killer_sat - (p1-buy) the era roster, (p2-launch) the
//     launch cell is the side's first declared capital, (p3-flight) no burst before arrival and a
//     multi-round flight, (p4-retarget) a second destination replaces the first, (p5-burst) the
//     burst kills both sides' recon satellites inside the radius and spares a far one, (p6-log)
//     the three log sentences, (p7-visible) Show Satellites sees the killer as its own kind.
//   * booster fuel: pb224_ac4_fuel - each move spends fuelPerMove, the last move is still flown,
//     the satellite falls with a satellite_down(reason fuel) once the tank is empty, a dry satellite
//     refuses to move, and the fall count is ceil(fuelCapacity / fuelPerMove). The fuel numbers'
//     open status is PB-241's (no mapped byte for satellite fuel); the config note carries the
//     disclosure and pb244_plain_text grades that text.
//   * satellites move faster than land and sea, from config.move.cellsPerRound, not absolute rates:
//     pb224_ac2_fly. The killer's own rate is config.satellite.killerSpeedCells, open RE Q53,
//     ledger row R-89 (the satelliteRules family, status OPEN in the ledger).
//   * the opening satellites and the room frame: pb224_satellite_start, pb224_satellite_room.
//   * the config's own disclosures (scanRadius / speedCells / fuelCapacity / fuelPerMove are
//     stand-ins; blast.radius is the manual's "about six spaces", NOT recovered): config.satellite
//     .note and config.blast.source; pb240_shop_text and pb244_plain_text grade that text; ledger
//     rows R-89 (speed family, OPEN) and R-94 (blast.source STAND-IN, satellite.note) own them.
//     Every value this node reads comes from satelliteRules() or blastRadius(), so a config edit
//     moves the pin with it - nothing here hard-codes a number the manual never printed.
//
// WHAT THIS NODE GRADES (unguarded ground):
//   (a) PB869-scan-edge - the scan radius is a CLOSED radius, measured Chebyshev with the board's
//       cylindrical X: an enemy unit at exactly scanRadius from a recon satellite is exposed, the
//       same unit one cell further out is not; the Y band behaves the same (Y does not wrap). The
//       event names the radius it used. p.29 L936: the radius "exposes every enemy unit except
//       submarines". The value itself is a stand-in (config note, ledger R-89 family); the EDGE is
//       the product's, and the edge is what is pinned here.
//   (b) PB869-sub-edge - the submarine clause's edge: at exactly scanRadius a submarine is still
//       never exposed while a tank at the same distance IS, in the same tick from the same
//       satellite. The wire-level rule is pb222's; the boundary pair is this node's.
//   (c) PB869-empty-burst - the manual's warning made concrete (p.29 L1145-1147: "to avoid
//       detonating in empty space, you must give your satellite killer a new destination"): a
//       killer that arrives where no satellite is within the kill radius still detonates there -
//       one killer_exploded at the destination cell, killed empty, no satellite_down, the killer
//       itself off the roster - and it does NOT detonate on any earlier round of the flight.
//   (d) PB869-kill-edge - the kill radius is blast.mjs's SQUARE (PB-537: inSquare, `blast.radius`,
//       shared with the nuke's primitive so the two cannot drift): a recon satellite at exactly
//       killRadius from the burst dies, the square CORNER at (r, r) dies (a disc of the same
//       radius would spare it), the firer's own satellite at (r, 0) dies, and the one at
//       killRadius + 1 survives. pb377 p5 pins inside-and-far; the exact edge and the square shape
//       are not pinned anywhere. The radius value is the manual's "about six spaces" carried as
//       config.blast.radius (NOT recovered; STAND_IN rides in every event and in ledger R-94);
//       this node reads blastRadius() and pins the product's edge against whatever that number is.
//   (e) PB869-distance - the exported satelliteDistance is the geometry both radii are measured
//       with ("exported so a test can pin the radius edge without re-implementing it", and no pin
//       used it before this node): cylindrical Chebyshev - X wraps the short way across the seam,
//       Y never wraps, the result is max(dx, dy).
import { CELL_H, CELL_W, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { STAND_IN, blastRadius } from "../../server/blast.mjs";
import {
  buyKiller, killerLaunchCell, satelliteById, satelliteDistance, satelliteRules, tickSatellites,
} from "../../server/satellite.mjs";

export const name = "pb869_satellite_guard";

function fail(message) {
  throw new Error(message);
}
function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": expected " + b + ", got " + a);
}
function must(ok, message) {
  if (!ok) fail(message);
}

// A satellite record in the shape tickSatellites consumes - the same shape pb377's recon()
// fixture carries, with the fuel read from the rules the tick itself reads.
function recon(side, x, y, id, fuel) {
  return {
    id, side, domain: "sat", kind: "reconSat", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, radius: 0, fuel, fuelCapacity: fuel, orbit: true, boughtRound: 0,
  };
}

function piece(id, side, kind, x, y) {
  return { id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, meter: 80, strength: 100, maxStrength: 100, revealedRound: 0, revealedBy: null };
}

// A bare sky: one satellite, the pieces, and nothing else - the opening board's satellites and
// units stay out of a scan arm so the reveals counted are the fixture's own.
function skyMatch(satellites, pieces) {
  return {
    era: "1986", round: 5, clock: "running", over: false, winner: null,
    pieces, satellites, sites: [], capitals: {}, sides: { blue: {}, red: {} },
  };
}

// A real 1986 board, the same fixture pb377 builds: the era's own sites, the declared capital
// set (seedOwners), a full pool, a running clock.
function realMatch() {
  const match = openMatch("1986", matchSites("1986"));
  seedOwners(match);
  match.clock = "running";
  match.sides.blue.cash = 500000;
  match.sides.red.cash = 500000;
  match.round = 5;
  return match;
}

export async function run(ctx) {
  const cfg = satelliteRules();
  const R = Number(cfg.scanRadius);
  const KILL_R = blastRadius();
  const FUEL = Number.isFinite(Number(cfg.fuelCapacity)) ? Number(cfg.fuelCapacity) : 3;

  // --- (a) PB869-scan-edge: the CLOSED edge of the scan radius, on both axes ------------------
  {
    const near = piece("red:near", "red", "tank", 60 + R, 60);          // exactly R on X -> exposed
    const far = piece("red:far", "red", "tank", 60 + R + 1, 60);        // R + 1 on X -> NOT exposed
    const nearY = piece("red:near-y", "red", "tank", 60, 60 + R);       // exactly R on Y -> exposed
    const farY = piece("red:far-y", "red", "tank", 60, 60 + R + 1);     // R + 1 on Y -> NOT exposed
    const match = skyMatch([recon("blue", 60, 60, "blue:reconSat:scan", FUEL)], [near, far, nearY, farY]);
    const events = tickSatellites(match);
    const scans = events.filter((e) => e.type === "satellite");
    eq("PB869-scan-edge: one scan event from the one satellite", scans.length, 1);
    eq("PB869-scan-edge: the event names the radius it used", scans[0].radius, R);
    eq("PB869-scan-edge: the event counts the two inside units", scans[0].reveals, 2);
    eq("PB869-scan-edge: the unit at exactly scanRadius on X is exposed", [near.revealedRound, near.revealedBy], [5, "satellite"]);
    eq("PB869-scan-edge: the unit at exactly scanRadius on Y is exposed", [nearY.revealedRound, nearY.revealedBy], [5, "satellite"]);
    eq("PB869-scan-edge: the unit one cell past scanRadius on X is NOT exposed", [far.revealedRound, far.revealedBy], [0, null]);
    eq("PB869-scan-edge: the unit one cell past scanRadius on Y is NOT exposed", [farY.revealedRound, farY.revealedBy], [0, null]);
  }

  // --- (b) PB869-sub-edge: the submarine clause at the same boundary --------------------------
  {
    const sub = piece("red:sub", "red", "submarine", 60 + R, 60);       // exactly R, but a submarine
    const tank = piece("red:tank", "red", "tank", 60, 60 + R);          // exactly R, same tick
    const match = skyMatch([recon("blue", 60, 60, "blue:reconSat:sub", FUEL)], [sub, tank]);
    const events = tickSatellites(match);
    const scans = events.filter((e) => e.type === "satellite");
    eq("PB869-sub-edge: only the tank is revealed at the boundary", scans.length === 1 ? scans[0].reveals : scans.length, 1);
    eq("PB869-sub-edge: the submarine at exactly scanRadius is never exposed", [sub.revealedRound, sub.revealedBy], [0, null]);
    eq("PB869-sub-edge: the tank at the same distance IS exposed", [tank.revealedRound, tank.revealedBy], [5, "satellite"]);
  }

  // --- (c) PB869-empty-burst: detonation in empty space kills nothing -------------------------
  {
    const match = realMatch();
    const opening = match.satellites.map((sat) => sat.id);
    must(opening.length > 0, "PB869-empty-burst: the era opens with no satellites to spare");
    const launch = killerLaunchCell(match, "blue");
    must(launch, "PB869-empty-burst: the fixture has no launch capital");
    const dest = { x: 140, y: 20 };
    const bought = buyKiller(match, "blue", dest.x, dest.y);
    must(bought && bought.ok, "PB869-empty-burst: the killer would not buy: " + JSON.stringify(bought && bought.error));
    const killer = satelliteById(match, bought.satellite.id);
    must(killer, "PB869-empty-burst: the killer is not in orbit after the buy");
    const total = killer.path.length;
    must(total > 12, "PB869-empty-burst: the flight is too short to grade mid-flight (" + total + ")");

    // No burst before arrival: the first round of the flight leaves it flying.
    const first = tickSatellites(match);
    must(!first.some((e) => e.type === "killer_exploded"),
      "PB869-empty-burst: the killer exploded on its first round: " + JSON.stringify(first));
    must(satelliteById(match, killer.id), "PB869-empty-burst: the killer left the roster before it arrived");

    // Fly to the end; the burst happens AT the destination and kills nothing.
    const events = [...first];
    let ticks = 0;
    let guard = 0;
    while (satelliteById(match, killer.id) && guard++ < 100) {
      events.push(...tickSatellites(match));
      ticks += 1;
    }
    const blasts = events.filter((e) => e.type === "killer_exploded");
    eq("PB869-empty-burst: exactly one detonation for the whole flight", blasts.length, 1);
    eq("PB869-empty-burst: the burst is AT the destination", [blasts[0].x, blasts[0].y], [dest.x, dest.y]);
    eq("PB869-empty-burst: nothing was killed in empty space", blasts[0].killed, []);
    eq("PB869-empty-burst: the event names the radius it used", blasts[0].radius, KILL_R);
    eq("PB869-empty-burst: the event carries the radius's stand-in marker", blasts[0].radiusSource, STAND_IN);
    must(!events.some((e) => e.type === "satellite_down"),
      "PB869-empty-burst: a satellite fell with no satellite in the radius");
    must(!satelliteById(match, killer.id), "PB869-empty-burst: the killer is still in orbit after it fired");
    eq("PB869-empty-burst: the flight took the rounds the buy reported", ticks + 1, Math.max(1, Number(bought.rounds)));
    // The opening satellites are untouched by a burst far from both of them.
    for (const id of opening) {
      must(satelliteById(match, id), "PB869-empty-burst: the burst took an opening satellite: " + id);
    }
  }

  // --- (d) PB869-kill-edge: the SQUARE kill radius, at its exact edge --------------------------
  {
    const match = realMatch();
    const launch = killerLaunchCell(match, "blue");
    must(launch, "PB869-kill-edge: the fixture has no launch capital");
    const dest = { x: 140, y: 20 };
    const bought = buyKiller(match, "blue", dest.x, dest.y);
    must(bought && bought.ok, "PB869-kill-edge: the killer would not buy: " + JSON.stringify(bought && bought.error));
    const killerId = bought.satellite.id;

    const edgeX = recon("red", dest.x + KILL_R, dest.y, "red:reconSat:edge", FUEL);       // (r, 0): dies
    const corner = recon("red", dest.x + KILL_R, dest.y + KILL_R, "red:reconSat:corner", FUEL); // (r, r): dies
    const ownEdge = recon("blue", dest.x - KILL_R, dest.y, "blue:reconSat:own", FUEL);    // (-r, 0): dies
    const justOut = recon("red", dest.x + KILL_R + 1, dest.y, "red:reconSat:out", FUEL);  // (r+1, 0): lives
    match.satellites.push(edgeX, corner, ownEdge, justOut);

    let guard = 0;
    const events = [];
    while (satelliteById(match, killerId) && guard++ < 100) events.push(...tickSatellites(match));
    const blasts = events.filter((e) => e.type === "killer_exploded");
    eq("PB869-kill-edge: exactly one detonation", blasts.length, 1);
    const killedIds = blasts[0].killed.map((k) => k.id).sort();
    eq("PB869-kill-edge: the edge, the corner and the firer's own satellite die",
      killedIds, ["blue:reconSat:own", "red:reconSat:corner", "red:reconSat:edge"]);
    must(satelliteById(match, justOut.id),
      "PB869-kill-edge: the satellite one cell past the kill radius died");
    eq("PB869-kill-edge: three satellite_down events name the three victims",
      events.filter((e) => e.type === "satellite_down" && e.reason === "killer").length, 3);
    eq("PB869-kill-edge: the burst is AT the destination", [blasts[0].x, blasts[0].y], [dest.x, dest.y]);
  }

  // --- (e) PB869-distance: the exported geometry both radii are measured with ------------------
  {
    eq("PB869-distance: X wraps the short way across the seam",
      satelliteDistance({ x: 2, y: 10 }, { x: CELL_W - 2, y: 10 }), 4);
    eq("PB869-distance: Y never wraps",
      satelliteDistance({ x: 10, y: 2 }, { x: 10, y: CELL_H - 2 }), CELL_H - 4);
    eq("PB869-distance: the result is Chebyshev - max(dx, dy)",
      satelliteDistance({ x: 60, y: 60 }, { x: 63, y: 61 }), 3);
    eq("PB869-distance: a satellite is zero away from itself",
      satelliteDistance({ x: 100, y: 50 }, { x: 100, y: 50 }), 0);
  }
}