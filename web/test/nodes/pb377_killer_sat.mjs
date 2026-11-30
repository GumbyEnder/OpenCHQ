// PB-377 - the satellite killer: bought like a unit, aimed at a point in space, fires only on
// arrival, and kills every recon satellite inside its radius, the firer's own included.
//
// The manual (p.29 L1138-1147, p.12 L470-484):
//   "Satellite killers are purchased as any other unit; to place a satellite killer, select a
//    destination on the satellite map. The satellite killer begins over your home capital and moves
//    quickly to the selected destination. Once a satellite killer reaches its selected destination,
//    it explodes, destroying all satellites within its kill radius (about six spaces on the world
//    map). If your opponent moves his satellite, you'll have to give your satellite killer a new
//    destination to avoid detonating in empty space."
//
// What fails if this node is removed, arm by arm:
//   (p1-buy)      the 1986/2023 row goes back to refusing, or a killer is bought anywhere but over
//                 the launch capital (the row must NOT place it at the picked cell - the pick is the
//                 DESTINATION);
//   (p2-launch)   the launch point stops coming from the era's own capital set (the first declared
//                 capital for the side), or a match with no resolved capital invents one;
//   (p3-flight)   the killer detonates at the pick instead of flying there, or an arrival takes no
//                 rounds at all - the manual's "it will go off only when it reaches the designated
//                 destination";
//   (p4-retarget)  a mid-flight destination is ignored, or the SECOND destination does not replace
//                 the first;
//   (p5-burst)    the burst spares its own side's satellites, misses an enemy one inside the radius,
//                 kills one outside it, or leaves the killer in orbit after it fires;
//   (p6-log)      a seat stops reading what it lost (the victim's own line, the firer's own-loss
//                 line, and the public explosion line are three different sentences);
//   (p7-visible)  Show Satellites stops seeing the killer, or the wire flattens its kind back to
//                 reconSat so a kill radius paints as a scan circle.
//
// Every number here is read from config or from the modules under test; the only literals are the
// manual's own words and the point coordinates the fixtures place satellites at.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openMatch } from "../../server/match.mjs";
import { CELL_W, matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { logLines } from "../../server/log.mjs";
import { priceOf, rules } from "../../server/rules.mjs";
import { blastRadius } from "../../server/blast.mjs";
import { shopFor, isSatelliteKind } from "../../server/shop.mjs";
import {
  buyKiller, buySatellite, killerLaunchCell, orderSatellite, planSatellite,
  satelliteById, satelliteRules, satelliteView, tickSatellites, KILLER_AT_LAUNCH,
} from "../../server/satellite.mjs";

export const name = "pb377_killer_sat";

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

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(path.join(here, "..", "..", "..", "config", "game.json"), "utf8"));
const KILL_RADIUS = blastRadius();
const SPEED = Number(config.satellite.killerSpeedCells);

// A real 1986 board: the era's own sites, the era's own capital set (PB-374 H1's declared owners),
// and the opening satellites. No fixture coordinates for the launch point - that is the arm.
function realMatch(era = "1986") {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  match.clock = "running";
  match.sides.blue.cash = 500000;
  match.sides.red.cash = 500000;
  match.round = 5;
  return match;
}

// One recon satellite at a chosen cell, owned by a chosen side.
function recon(side, x, y, id = side + ":reconSat:test") {
  return {
    id, side, domain: "sat", kind: "reconSat", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, radius: 6, fuel: 3, fuelCapacity: 3, orbit: true, boughtRound: 0,
  };
}

function runTicks(match, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(...tickSatellites(match));
  return out;
}

export async function run(ctx) {
  const { fail: ctxFail } = ctx || {};
  const boom = typeof ctxFail === "function" ? ctxFail : fail;

  // ---- (p1-buy): the row is a satellite unit, in the two eras the manual names, and nowhere else ----
  for (const era of ["1986", "2023"]) {
    const row = Object.fromEntries(shopFor(era).map((entry) => [entry.kind, entry])).killerSat;
    must(row, "(p1-buy) " + era + " does not sell a satellite killer at all");
    must(!row.refused, "(p1-buy) " + era + " still refuses the killer: " + row.refused);
    eq("(p1-buy) " + era + " routes the killer as a satellite unit", row.domain, "sat");
    must(isSatelliteKind("killerSat"), "(p1-buy) killerSat is not a satellite kind, so the aim door is the ground one");
    eq("(p1-buy) " + era + " killer price", row.price, priceOf("killerSat"));
  }
  for (const era of ["1918", "1942"]) {
    const row = Object.fromEntries(shopFor(era).map((entry) => [entry.kind, entry])).killerSat;
    must(!row, "(p1-buy) " + era + " sells a satellite killer it cannot have");
  }
  const early = openMatch("1942", matchSites("1942"));
  seedOwners(early);
  early.clock = "running";
  early.sides.blue.cash = 500000;
  const earlyBuy = buyKiller(early, "blue", 100, 40);
  must(earlyBuy.error, "(p1-buy) a 1942 match bought a satellite killer: " + JSON.stringify(earlyBuy));

  const match = realMatch("1986");
  const seatCash = Number(match.sides.blue.cash);
  // PB-377 AC3: a destination FAR from the launch capital, so the flight is more than one round and
  // "it goes off only when it reaches the destination" can actually be observed.
  const pick = { x: 40, y: 110 };
  const bought = buyKiller(match, "blue", pick.x, pick.y);
  must(!bought.error, "(p1-buy) a 1986 killer was refused: " + bought.error);
  eq("(p1-buy) the price is charged", Number(match.sides.blue.cash), seatCash - priceOf("killerSat"));
  const killer = satelliteById(match, bought.piece.id);
  must(killer, "(p1-buy) the bought killer is not in match.satellites");
  eq("(p1-buy) the record kind", killer.kind, "killerSat");
  eq("(p1-buy) the killer's domain", killer.domain, "sat");
  eq("(p1-buy) the pick is the DESTINATION, not the cell the piece sits on", killer.target, { x: pick.x, y: pick.y });
  must(!(Number(killer.x) === pick.x && Number(killer.y) === pick.y),
    "(p1-buy) the killer was placed at the picked cell instead of over its launch capital");

  // A second purchase is a second killer, not a replacement of the first.
  const second = buyKiller(match, "blue", 40, 80);
  must(!second.error, "(p1-buy) a second killer was refused: " + second.error);
  must(second.piece.id !== bought.piece.id, "(p1-buy) the second killer reused the first id");
  eq("(p1-buy) two killers in the roster", match.satellites.filter((sat) => sat.kind === "killerSat").length, 2);
  // Clean up the second one so the flight arms below grade one piece.
  match.satellites = match.satellites.filter((sat) => sat.id !== second.piece.id);

  // Aiming at the launch cell is refused, not silently turned into an instant burst.
  const atLaunch = buyKiller(match, "blue", killer.launch.x, killer.launch.y);
  eq("(p1-buy) a destination on the launch cell", atLaunch.error, KILLER_AT_LAUNCH);

  // ---- (p2-launch): the launch point is the side's HOME capital, from data (PM 11006) --------------
  const blueLaunch = killerLaunchCell(match, "blue");
  const redLaunch = killerLaunchCell(match, "red");
  must(blueLaunch && redLaunch, "(p2-launch) the 1986 board has no declared capital for a side");
  // The home capital is the row the asset list calls `kind: "capital"` - 1986's Washington (62) and
  // Moscow (63). London and Tokyo are capitals by the era file's subtype but `kind: "city"` in the
  // asset list, and the tutorial puts the blue killer over the central U.S., not over an ally.
  const homeOf = (side) => (match.sites || []).find((site) => String(site.kind) === "capital" && site.owner === side) || null;
  const blueHome = homeOf("blue");
  const redHome = homeOf("red");
  must(blueHome && redHome, "(p2-launch) the 1986 board carries no kind-capital site for a side");
  eq("(p2-launch) blue launches from Washington, its home capital",
    { siteId: blueLaunch.siteId, x: blueLaunch.x, y: blueLaunch.y, name: blueLaunch.name },
    { siteId: Number(blueHome.id), x: Number(blueHome.x), y: Number(blueHome.y), name: blueHome.name });
  eq("(p2-launch) red launches from Moscow, its home capital",
    { siteId: redLaunch.siteId, x: redLaunch.x, y: redLaunch.y, name: redLaunch.name },
    { siteId: Number(redHome.id), x: Number(redHome.x), y: Number(redHome.y), name: redHome.name });
  eq("(p2-launch) the two home capitals are Washington and Moscow",
    [blueLaunch.name, redLaunch.name], ["Washington", "Moscow"]);
  eq("(p2-launch) the bought killer starts there", { x: killer.x, y: killer.y }, { x: blueLaunch.x, y: blueLaunch.y });
  // PB-392 (d): the ack names the launch capital next to the two points, because the page cannot
  // reach the capital set and must never invent a city name (PM 11032).
  eq("(p1-buy) the buy ack names the launch capital", bought.label, blueLaunch.name);
  eq("(p1-buy) the buy ack carries the explosion point", bought.satellite.target, { x: pick.x, y: pick.y });
  must(!(blueLaunch.x === redLaunch.x && blueLaunch.y === redLaunch.y),
    "(p2-launch) both sides launch from one cell");
  const redBuy = buyKiller(match, "red", 20, 90);
  must(!redBuy.error, "(p2-launch) red's killer was refused: " + redBuy.error);
  eq("(p2-launch) red starts at red's own capital", { x: redBuy.piece.x, y: redBuy.piece.y },
    { x: redLaunch.x, y: redLaunch.y });
  match.satellites = match.satellites.filter((sat) => sat.id !== redBuy.piece.id);
  eq("(p2-launch) red's ack names red's capital", redBuy.label, redLaunch.name);
  // An unnamed capital sends an empty label, not a guess: the page then prints the launch cell.
  const homeName = blueHome.name;
  blueHome.name = "";
  const unnamed = buyKiller(match, "blue", pick.y, pick.x);
  must(!unnamed.error, "(p1-buy) a killer over an unnamed capital was refused: " + unnamed.error);
  eq("(p1-buy) an unnamed capital sends no label", unnamed.label, "");
  blueHome.name = homeName;
  match.satellites = match.satellites.filter((sat) => sat.id !== unnamed.piece.id);
  // No resolved capital set at all: the purchase refuses above the charge rather than inventing a cell.
  const orphan = realMatch("1986");
  const orphanCash = Number(orphan.sides.blue.cash);
  orphan.capitalSet = { era: "1986", source: "fixture", list: [], missing: [] };
  const orphanBuy = buyKiller(orphan, "blue", 60, 60);
  must(orphanBuy.error, "(p2-launch) a match with no capital set bought a killer");
  eq("(p2-launch) a refused killer costs nothing", Number(orphan.sides.blue.cash), orphanCash);

  // ---- (p3-flight): it FLIES - no burst on the purchase round, and it reaches the pick -------------
  // Derived from the board's own geometry, not from the module's answer: the flight line wraps in X.
  const wrap = (dx) => Math.min(Math.abs(dx), CELL_W - Math.abs(dx));
  const distance = Math.max(wrap(pick.x - killer.launch.x), Math.abs(pick.y - killer.launch.y));
  const expectRounds = Math.max(1, Math.ceil(distance / SPEED));
  eq("(p3-flight) a 1986 killer is in orbit after the purchase", killer.orbit, true);
  must(killer.path.length > 0, "(p3-flight) the bought killer carries no flight line");
  const first = runTicks(match, 1);
  must(!first.some((event) => event.type === "killer_exploded"),
    "(p3-flight) the killer exploded on its first round: " + JSON.stringify(first));
  must(satelliteById(match, killer.id), "(p3-flight) the killer left the roster before it arrived");
  must(killer.x !== pick.x || killer.y !== pick.y,
    "(p3-flight) the killer is already at its destination after one round");
  eq("(p3-flight) the round budget the buy reported", Number(bought.rounds), expectRounds);
  if (expectRounds > 1) {
    must(killer.x !== killer.launch.x || killer.y !== killer.launch.y,
      "(p3-flight) the killer did not move at all in its first round");
  }

  // ---- (p5-burst)/(p3-flight): the burst happens AT the destination, after the whole flight --------
  // One enemy recon satellite inside the kill radius of the pick, one outside it, and one of the
  // firer's own also inside it (p.12 L476-478: your own satellite dies too).
  match.satellites = match.satellites.filter((sat) => sat.kind !== "reconSat");
  const insideEnemy = recon("red", pick.x + 1, pick.y + 1, "red:reconSat:inside");
  const outsideEnemy = recon("red", pick.x + KILL_RADIUS + 3, pick.y, "red:reconSat:outside");
  const ownInside = recon("blue", pick.x - 1, pick.y, "blue:reconSat:inside");
  match.satellites.push(insideEnemy, outsideEnemy, ownInside);

  const events = [];
  let guard = 0;
  while (!events.some((event) => event.type === "killer_exploded") && guard < 40) {
    events.push(...tickSatellites(match));
    guard += 1;
  }
  const burst = events.find((event) => event.type === "killer_exploded");
  must(burst, "(p3-flight) the killer never exploded: " + JSON.stringify(events.map((e) => e.type)));
  // One tick was already spent proving the first round does not burst, so the total is 1 + guard.
  eq("(p3-flight) rounds flown", 1 + guard, expectRounds);
  eq("(p3-flight) the burst is at the destination, not on the way",
    { x: burst.x, y: burst.y }, { x: pick.x, y: pick.y });
  eq("(p3-flight) the burst radius is blast.radius", burst.radius, KILL_RADIUS);

  // ---- (p5-burst): every recon satellite inside the radius dies, both sides; outside survives ------
  must(!satelliteById(match, killer.id), "(p5-burst) the killer is still in the roster after it fired");
  must(!satelliteById(match, insideEnemy.id), "(p5-burst) an enemy recon satellite inside the radius survived");
  must(!satelliteById(match, ownInside.id), "(p5-burst) the firer's OWN satellite inside the radius survived");
  must(satelliteById(match, outsideEnemy.id), "(p5-burst) a recon satellite outside the radius was destroyed");
  const killedIds = (burst.killed || []).map((sat) => sat.id).sort();
  eq("(p5-burst) the event names what it killed", killedIds, [insideEnemy.id, ownInside.id].sort());
  eq("(p5-burst) every killed row is a recon satellite", [...new Set((burst.killed || []).map((sat) => sat.kind))], ["reconSat"]);

  // ---- (seam) PB-391: the burst square is on the same cylinder the flight line uses --------------
  // A killer aimed at x=2 kills a recon satellite at x=318 (4 cells the short way, inside the
  // about-six radius) and spares one at x=310 (8). board.mjs: "Cell grid. X wraps, Y does not."
  {
    const seam = realMatch("1986");
    const aim = { x: 2, y: 60 };
    const seamKiller = buyKiller(seam, "blue", aim.x, aim.y);
    must(!seamKiller.error, "(seam) the seam killer was refused: " + seamKiller.error);
    const acrossSeam = recon("red", 318, 60, "red:reconSat:seam-in");
    const pastSeam = recon("red", 310, 60, "red:reconSat:seam-out");
    seam.satellites.push(acrossSeam, pastSeam);
    const seen = runTicks(seam, 60);
    must(seen.some((event) => event.type === "killer_exploded"), "(seam) the seam killer never burst");
    must(!satelliteById(seam, acrossSeam.id),
      "(seam) a satellite 4 cells across the seam survived the burst");
    must(satelliteById(seam, pastSeam.id),
      "(seam) a satellite 8 cells across the seam was destroyed");
  }

  // ---- (p6-log): each seat reads its own news ------------------------------------------------------
  const downKiller = events.filter((event) => event.type === "satellite_down" && event.reason === "killer");
  eq("(p6-log) one per-satellite loss event for each kill", downKiller.length, 2);
  const blueLog = logLines(match, "blue", events, match.round).map((line) => line.text).join(" | ");
  const redLog = logLines(match, "red", events, match.round).map((line) => line.text).join(" | ");
  must(/destroyed by a killer satellite/.test(blueLog),
    "(p6-log) blue does not read its own satellite's death: " + blueLog);
  must(/destroyed by a killer satellite/.test(redLog),
    "(p6-log) red does not read its own satellite's death: " + redLog);
  must(/killer satellite exploded/.test(blueLog) && /killer satellite exploded/.test(redLog),
    "(p6-log) the explosion itself is not on both logs: " + blueLog + " /// " + redLog);
  must(/you lost 1/.test(blueLog),
    "(p6-log) the firer is not told it lost its own satellite: " + blueLog);

  // ---- (p4-retarget): a new destination replaces the old one, mid-flight ---------------------------
  const re = realMatch("1986");
  const firstAim = { x: 30, y: 100 };
  const retargetAim = { x: 60, y: 70 };
  const flying = buyKiller(re, "blue", firstAim.x, firstAim.y);
  must(!flying.error, "(p4-retarget) the killer was refused: " + flying.error);
  const before = satelliteById(re, flying.piece.id).x + "," + satelliteById(re, flying.piece.id).y;
  runTicks(re, 1);
  const midCell = satelliteById(re, flying.piece.id);
  must(midCell, "(p4-retarget) the killer arrived before it could be re-aimed (fixture too short)");
  const plugged = recon("red", retargetAim.x + 1, retargetAim.y, "red:reconSat:retarget");
  re.satellites.push(plugged);
  const reaim = orderSatellite(re, "blue", flying.piece.id, retargetAim.x, retargetAim.y);
  must(!reaim.error, "(p4-retarget) re-aiming an in-flight killer was refused: " + reaim.error);
  eq("(p4-retarget) the killer's target is the NEW point", satelliteById(re, flying.piece.id).target,
    { x: retargetAim.x, y: retargetAim.y });
  eq("(p4-retarget) the flight line is rebuilt from where it is now",
    planSatellite(re, "blue", flying.piece.id, retargetAim.x, retargetAim.y).path.length > 0, true);
  const reEvents = [];
  let reGuard = 0;
  while (!reEvents.some((event) => event.type === "killer_exploded") && reGuard < 40) {
    reEvents.push(...tickSatellites(re));
    reGuard += 1;
  }
  const reBurst = reEvents.find((event) => event.type === "killer_exploded");
  must(reBurst, "(p4-retarget) the re-aimed killer never exploded");
  eq("(p4-retarget) it exploded at the SECOND destination",
    { x: reBurst.x, y: reBurst.y }, { x: retargetAim.x, y: retargetAim.y });
  must(!satelliteById(re, plugged.id),
    "(p4-retarget) the satellite at the new destination survived - the old target was still flown to");

  // ---- (p7-visible): Show Satellites sees the killer, and the wire keeps its kind -------------------
  const shown = realMatch("1986");
  const aim = { x: 90, y: 60 };
  const shownBuy = buyKiller(shown, "blue", aim.x, aim.y);
  must(!shownBuy.error, "(p7-visible) the killer was refused: " + shownBuy.error);
  const wire = satelliteView(shown).filter((sat) => sat.kind === "killerSat");
  eq("(p7-visible) one killer on the wire", wire.length, 1);
  eq("(p7-visible) the wire keeps the kind", wire[0].kind, "killerSat");
  eq("(p7-visible) the wire carries the destination", wire[0].target, { x: aim.x, y: aim.y });
  eq("(p7-visible) the wire carries the kill radius", wire[0].radius, KILL_RADIUS);
  // The seat view sends it too: it is public like every satellite (p.12 shows both sides).
  const seatView = forSeat(shown, "red").satellites.filter((sat) => sat.kind === "killerSat");
  eq("(p7-visible) the other seat also sees it in flight", seatView.length, 1);
  // And a killer never "falls out of orbit for fuel" however long it is left flying.
  const long = realMatch("1986");
  const far = buyKiller(long, "blue", 5, 5);
  must(!far.error, "(p7-visible) the killer was refused: " + far.error);
  const longEvents = runTicks(long, 40);
  must(!longEvents.some((event) => event.type === "satellite_down" && event.reason === "fuel"),
    "(p7-visible) a killer was reported as falling for fuel: " + JSON.stringify(longEvents));
  must(!satelliteById(long, far.piece.id), "(p7-visible) a killer stayed in orbit for 40 rounds without firing");

  console.log("pb377_killer_sat: " + name + " arms p1-p7 green (radius " + KILL_RADIUS + ", speed " +
    SPEED + " cells a round)");
}
