// PB-938: what a satellite pass exposes - and what it never exposes. Card seam (c): the recon
// satellite visibility window / reveal scope (Manual p.29), the one seam of the card's three that
// still carries unguarded product lines on base 212b78d2.
//
// AC1 survey on base 212b78d2 (line numbers from this tree):
//   Seam (a) - enemy units outside friendly sighting range / fog omitted from the room view
//   payload: FULLY PINNED. The wire door itself is pb446_fog (+ battery) and pb857_fog_peace
//   (+ pb924_fog_peace battery); the absence baseline, the hidden count, the show-common mirrors
//   and the capital gates are pb245/245b/246/310/317/319/404 (+ battery)/411/490/637; the
//   pair/era fog is pb632 (+ battery)/pb666 (+ battery)/pb924 (+ battery). No open line.
//   Seam (b) - submarine stealth / detection vs surface ships and adjacent spotting (p.11-12):
//   FULLY PINNED. Every door of the p.12 rule has a node and most have batteries: the stationary
//   rule and the dock/engage doors are pb593_sub_visibility (+ battery), pb875_sub_visibility_guard
//   (+ battery), pb413_sub_doors (+ battery), pb461_sub_engage (+ battery); the per-class radii
//   are pb762_perclass_sight (+ battery); the memory wire is pb734/pb747; the hidden-era reading
//   is pb283/pb302/pb208; the RE document is docs/re/SUB_VISIBILITY.md. No open line.
//   Seam (c) - satellite recon visibility window / reveal scope (p.29): THREE lines still open,
//   and this guard grades them:
//     1. tickSatellites' KILLER branch (satellite.mjs:533-537) `continue`s BEFORE revealFrom -
//        "No scan, no fuel rule: one job, and it is over when it arrives." No arm anywhere proves
//        the killer never scans: pb377 (+ battery) grades the lifecycle (launch, burst, AC5/AC6),
//        pb869 (+ battery) the recon edges, pb404 (+ battery) the attribution word, pb224_ac3*
//        the recon stamp/lifetime/fuel. A mutant that dropped the `continue` would turn the killer
//        into a flying scan bar - a fog-of-war break nothing reddens. Arm 2 pins the absence.
//     2. seenReason's stamp branch (view.mjs:403-407) answers AFTER the peace block, so the
//        satellite reveal crosses the peace gate exactly like the intel bar. pb857 pins only the
//        intel half of the crossing (its own header: "the scan is the one door that crosses the
//        peace gate"); its peacetime-absence arm would stay green if the satellite door closed.
//        Arm 4 pins the crossing on the wire.
//     3. The per-round radius re-read (satellite.mjs:538-540, "a satellite bought under an older
//        number does not keep a stale one forever"): no arm reads sat.radius after a tick, so a
//        mutant that dropped the re-read would keep a stale record's number alive forever - and
//        the ring the page paints is p.29's "its reconnaissance radius". Arm 3 pins the re-read.
//   A resize was considered and rejected: (a) and (b) are fully pinned, but (c) is not, so the
//   card's seam (c) stands as assigned.
//
// WHAT THIS NODE GRADES (each failure names its arm):
//   pb938 arm 1  control: a recon pass stamps the enemy directly under it (revealedRound/
//                revealedBy + one satellite event) - proves the tick and the reveal door work,
//                so arms 2-4 cannot pass vacuously. p.29 L1145-1148.
//   pb938 arm 2  the killer never scans: a killer in flight (path not yet spent) flies its step
//                over an enemy tank - the tank takes no stamp, the tick emits no satellite event,
//                and the killer still moved (proof the tick processed it). Marked at the arm as a
//                port decision: the manual gives the killer one job and never assigns it a scan.
//   pb938 arm 3  the radius is re-read from config every round: a record bought under an older
//                number (radius 0) leaves the tick carrying the current scanRadius, and the
//                reveal still happens. p.29 L1145-1148 + satellite.mjs:538-540.
//   pb938 arm 4  the satellite reveal crosses the peace gate: on pb857's 1986 cold-war fixture,
//                a recon pass over the enemy tank puts that tank on the opponent's wire with
//                source "satellite" while the peace window holds. Marked at the arm as a port
//                decision: the manual's peace sentence is general, p.31's stated exception is the
//                intel scan (pb857), and the satellite sentence states no peace exception.
//
// The fixtures are bare skies (pb869's skyMatch shape) for arms 1-3 and pb857's coldWar1986 for
// arm 4 - no roster, no seedOwners, every count below comes from the fixture's own pieces. The
// two port decisions are marked at the arms with the pb876 banner convention, so the ledger mints
// one row per question (R-103, R-104) instead of joining the document-preamble pile.
import { blastRadius } from "../../server/blast.mjs";
import { openMatch } from "../../server/match.mjs";
import { peaceActive } from "../../server/peace.mjs";
import { forSeat } from "../../server/view.mjs";
import { satelliteRules, tickSatellites } from "../../server/satellite.mjs";

export const name = "pb938_satellite_reveal_scope";

const T = 1000000; // pb857's deterministic epoch for the no-bar reads
const SEED_1986 = 7646; // DS:0x1DDE, config peace.mandatoryUnits["1986"] (PB-507); pb857's fixture arms it
const BLUE_ID = "blue:home-tank";
const RED_ID = "red:hidden-tank";

// A satellite record in the shape tickSatellites consumes - pb869's recon() fixture shape, with
// the fuel read from the rules the tick itself reads. radius 0 is the "bought under an older
// number" stale record arm 3 grades; the tick re-reads it either way.
function recon(side, x, y, id, fuel) {
  return {
    id, side, domain: "sat", kind: "reconSat", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, radius: 0, fuel, fuelCapacity: fuel, orbit: true, boughtRound: 0,
  };
}

// A killer record in the shape buyKiller writes (satellite.mjs): one shot, no booster fuel (the
// fuel keys are present but zero so nothing can read a fuel count that does not exist), the kill
// radius as blast.mjs's one number, and the flight line it is currently consuming.
function killer(side, x, y, id, path) {
  return {
    id, side, domain: "sat", kind: "killerSat", x, y, launch: { x, y }, path, pace: 1,
    facing: null, fighting: null, shots: 0, fuel: 0, fuelCapacity: 0,
    radius: blastRadius(), orbit: true,
    target: path.length ? path[path.length - 1] : { x, y },
    boughtRound: 0,
  };
}

function piece(id, side, kind, x, y) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, movedRound: -1, meter: 80, strength: 100, maxStrength: 100,
    revealedRound: 0, revealedBy: null,
  };
}

// A bare sky: the satellites and the pieces, and nothing else - the opening board's satellites and
// units stay out of the scan arms so the reveals counted are the fixture's own (pb869's skyMatch).
function skyMatch(satellites, pieces) {
  return {
    era: "1986", round: 5, clock: "running", over: false, winner: null,
    pieces, satellites, sites: [], capitals: {}, sides: { blue: {}, red: {} },
  };
}

// pb857's coldWar1986, verbatim in shape: the 1986 cold war armed with its own window, blue's
// tank at (0,15) and red's tank three cells away at (3,15) - inside the tank viewer's sight
// radius, so any absence or presence on the wire comes from the peace gate and the reveal doors,
// never from distance.
function coldWar1986() {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.round = 5;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.seen = {};
  match.capitals = { blue: { x: 0, y: 15 }, red: { x: 260, y: 123 } };
  match.sites = [{ id: 10, name: "Home", kind: "city", owner: "blue", x: 0, y: 15 }];
  match.pieces = [piece(BLUE_ID, "blue", "tank", 0, 15), piece(RED_ID, "red", "tank", 3, 15)];
  match.peace = {
    active: true, since: 0, units: SEED_1986, tickedAt: 0, by: null, brokenBy: null, coldWar: true,
  };
  return match;
}

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = satelliteRules();
  const R = Number(cfg.scanRadius);
  const FUEL = Number.isFinite(Number(cfg.fuelCapacity)) ? Number(cfg.fuelCapacity) : 3;
  let arm = "1";
  const expect = (condition, message) => {
    if (!condition) fail("pb938 arm " + arm + ": " + message);
  };

  // ---- arm 1: control - a recon pass stamps the enemy directly under it ------------------------
  // p.29 L1145-1148: "Within this radius, all enemy units are exposed except submarines." The
  // tank sits at dx=0/dy=0 under the pass, so the stamp and the event are the door working; arms
  // 2-4 grade what the door does NOT do, and they are only meaningful because this arm proves the
  // tick ran and the stamp lands.
  {
    const tank = piece("red:tank", "red", "tank", 60, 60);
    const match = skyMatch([recon("blue", 60, 60, "blue:reconSat:ctl", FUEL)], [tank]);
    const events = tickSatellites(match);
    expect(tank.revealedRound === 5 && tank.revealedBy === "satellite",
      "the tank under the pass must be stamped: got [" + tank.revealedRound + ", "
        + JSON.stringify(tank.revealedBy) + "]");
    const scans = events.filter((event) => event.type === "satellite");
    expect(scans.length === 1, "exactly one satellite event from the one pass: got " + scans.length);
    expect(scans[0] && scans[0].reveals === 1 && scans[0].radius === R,
      "the event must count the one unit at the configured radius: " + JSON.stringify(scans[0]));
  }

  // ---- arm 2: the killer never scans -----------------------------------------------------------
  /* ==== PB-938 open question: does the original's satellite killer scan in flight ==== */
  // PORT DECISION (manual p.29 L1137-1148, PB-938): the manual gives the killer exactly one job -
  // "it explodes, destroying all satellites within its kill radius" - and never assigns it a scan;
  // the port keeps it a pure weapon (satellite.mjs:533-537 continues before revealFrom), and this
  // arm pins the absence of a scan as the port's reading of the manual's silence. PB-938
  {
    arm = "2";
    // The killer starts at (60,60) on a 20-cell flight line east; at killerSpeedCells it consumes
    // min(speed, 20) cells this tick and lands exactly on the tank at (60+step, 60), so the tank
    // is inside the scan radius at the tick's end - the only way a scan could happen is if the
    // killer fell through to revealFrom. The path stays unspent, so the killer neither bursts nor
    // falls: the tick's only legal act on it is the move.
    const path = [];
    for (let i = 1; i <= 20; i += 1) path.push({ x: 60 + i, y: 60 });
    const step = Math.min(Number(cfg.killerSpeedCells) || 0, 20);
    const killerUnit = killer("blue", 60, 60, "blue:killerSat:fly", path);
    const tank = piece("red:tank", "red", "tank", 60 + step, 60);
    const match = skyMatch([killerUnit], [tank]);
    const events = tickSatellites(match);
    expect(killerUnit.movedRound === 5 && killerUnit.x === 60 + step,
      "the killer must have flown its step (proof the tick processed it): got ["
        + killerUnit.movedRound + ", " + killerUnit.x + "]");
    expect(tank.revealedRound === 0 && tank.revealedBy === null,
      "a flying killer must not stamp the tank under it: got [" + tank.revealedRound + ", "
        + JSON.stringify(tank.revealedBy) + "]");
    const scans = events.filter((event) => event.type === "satellite");
    expect(scans.length === 0,
      "a flying killer must emit no satellite event: got " + JSON.stringify(scans));
    const bursts = events.filter((event) => event.type === "killer_exploded");
    expect(bursts.length === 0,
      "an unspent killer must not burst: got " + JSON.stringify(bursts));
  }

  // ---- arm 3: the radius is re-read from config every round ------------------------------------
  // satellite.mjs:538-540: "The radius is carried per piece and re-read from config each round,
  // so a config edit moves the runtime and a satellite bought under an older number does not keep
  // a stale one forever." The record here carries radius 0 - the stale number - and the tick must
  // hand it the configured scanRadius while the reveal still lands (the reveal itself reads the
  // config directly, so a stale record cannot shrink the ring it paints).
  {
    arm = "3";
    const stale = recon("blue", 60, 60, "blue:reconSat:stale", FUEL);
    const tank = piece("red:tank", "red", "tank", 60, 60);
    const match = skyMatch([stale], [tank]);
    const events = tickSatellites(match);
    expect(stale.radius === R,
      "the tick must re-read the radius from config: got " + stale.radius + ", wanted " + R);
    expect(tank.revealedRound === 5 && tank.revealedBy === "satellite",
      "the stale record must still reveal: got [" + tank.revealedRound + ", "
        + JSON.stringify(tank.revealedBy) + "]");
    const scans = events.filter((event) => event.type === "satellite");
    expect(scans.length === 1 && scans[0].reveals === 1,
      "the stale record must emit one satellite event: " + JSON.stringify(scans));
  }

  // ---- arm 4: the satellite reveal crosses the peace gate --------------------------------------
  /* ==== PB-938 open question: the satellite reveal crossing the peace gate ==== */
  // PORT DECISION (manual p.29 L1145-1148 read against p.31, PB-938): the manual's peace sentence
  // ("during peacetime, the opposing player's troops are 'invisible'") is general and p.31's stated
  // exception is the intel scan - pinned by pb857 - while the manual's satellite sentence states no
  // peace exception; the port lets the satellite stamp cross the same gate (view.mjs:381-384), and
  // this arm pins the crossing on the wire as the port's reading. PB-938
  {
    arm = "4";
    const match = coldWar1986();
    expect(peaceActive(match),
      "the 1986 fixture must open at peace (the cold war), as pb857 arms it");
    // The opening board's own satellites stay out of this arm; the fixture's single pass sits
    // directly over the enemy tank, so the only reveal possible is the fixture's own.
    match.satellites = [recon("blue", 3, 15, "blue:reconSat:peace", FUEL)];
    const events = tickSatellites(match);
    const red = match.pieces.find((unit) => unit.id === RED_ID);
    expect(red.revealedRound === 5 && red.revealedBy === "satellite",
      "the pass must stamp the enemy tank across the peace window: got [" + red.revealedRound
        + ", " + JSON.stringify(red.revealedBy) + "]");
    const scans = events.filter((event) => event.type === "satellite");
    expect(scans.length === 1 && scans[0].reveals === 1,
      "the pass must emit one satellite event under peace: " + JSON.stringify(scans));
    const view = forSeat(match, "blue", T);
    const redEntry = (view.pieces || []).find((entry) => entry.id === RED_ID);
    expect(Boolean(redEntry) && redEntry.source === "satellite",
      "peace must not hide a satellite-revealed enemy: the wire entry must be the pass, source "
        + "satellite: " + JSON.stringify(redEntry));
    expect((view.pieces || []).some((entry) => entry.id === BLUE_ID),
      "own units must stay visible in peacetime (pb857 arm 1's baseline)");
  }

  console.log(
    "pb938_satellite_reveal_scope: the reveal scope of a satellite pass - the recon stamp lands, "
      + "the flying killer scans nothing, the radius is re-read every round, and the satellite "
      + "reveal crosses the peace gate onto the wire"
  );
}