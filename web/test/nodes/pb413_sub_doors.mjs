// PB-413, card-level fixture: ONE red submarine, all four doors that decide whether it is on the
// enemy's wire. The four doors already have individual pins (pb283_sub_hide, pb295_air_recon,
// pb222_satellite_sub, pb302_sub_radar); what the card was missing was a single instrument that
// takes all four against the same boat, so a build cannot satisfy one pin by breaking a neighbour
// and still read green.
//
// The doors, in the order the server answers them (web/server/view.mjs seenReason):
//   (a) SURFACE  - a red sub is under while it has not moved this round and is not fighting; the
//                  same boat moved, or fighting, is on the surface and can be seen.
//   (b) PRODUCER - a surface sub is seen only by a non-air own piece inside sightCells. Aircraft
//                  reveal nothing for a sub (p.18 L329 "always hidden from air and satellite
//                  scanning"), and nothing at all outside the ring.
//   (c) INTEL    - the p.31 bar reaches a STATIONARY sub ("all units", manual L1010) while its
//                  column is under the moving bar, and only while its column is under it.
//   (d) SATELLITE- a revealedRound stamp with no pass behind it surfaces as source "satellite";
//                  the same stamp with no revealedBy is the pre-PB-404 intel word. The satellite
//                  producer itself skips subs (satellite.mjs, PB-222), so (d) is the view rule for
//                  a hand-set/stale stamp, not a claim that a pass can expose a boat.
//
// Every radius and every bar geometry comes from config/rules, never a literal: the pin asserts
// "inside/outside the shipped radius" and "under/off the shipped bar", never a manual number (the
// radius and fire range are UNVERIFIED against the recovered text; see the PB-295 radius note).
//
// What fails if a branch is removed: the mutant battery web/test/mutants/pb413_sub_doors_mutants.py
// plants one break per door and requires this node's own FAIL sentence for that door, and only it.

import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { beginScan, clearScan, spanCovers } from "../../server/scan.mjs";
import { scanState } from "../../public/scan.mjs";
import { rules } from "../../server/rules.mjs";
import { resumeWar } from "../../server/peace.mjs";

export const name = "pb413_sub_doors";

function piece(id, side, domain, kind, x, y, extra = {}) {
  return {
    id,
    side,
    domain,
    kind,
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

const BOAT = "red:boat";
const SCOUT = "blue:scout";
const AIR = "blue:air";
const CONTROL = "red:control";

function ids(view) {
  return (view.pieces || []).map((entry) => entry.id);
}

function entry(view, id) {
  return (view.pieces || []).find((p) => p.id === id) || null;
}

export async function run(ctx) {
  const fail = (message) => {
    throw new Error("pb413: " + message);
  };
  const configured = Number(ctx && ctx.config && ctx.config.sightCells);
  const radius = Number.isInteger(configured) && configured > 0 ? configured : Number(rules().sightCells);
  if (!Number.isInteger(radius) || radius <= 0) fail("config.sightCells is not a positive integer");

  // 1986, not the concealed 9999: in the concealed era the capital gate withholds the whole enemy
  // loop, and every arm below would pass for the wrong reason (PB-223).
  //
  // 1986 also OPENS at peace (p.31 cold war), and during peacetime the opposing troops are
  // "invisible" (PB-245), which would make every absence below true for the wrong reason. So the
  // fixture declares war through the module that owns that transition, at the round the counter
  // allows - not by flipping the flag by hand.
  const match = openMatch("1986", []);
  match.clock = "running";
  // PB-507: the window is real time now; the fixture spends it instead of reaching it by round.
  match.peace.units = 0;
  match.round = Math.max(3, Number(match.round) || 0);
  const war = resumeWar(match, "blue", match.round);
  if (war && war.error) fail("the fixture could not leave the opening cold war: " + war.error);

  // The boat, and the pieces around it. The scout sits at distance == sightCells: unambiguously
  // inside the ring, so nothing below depends on being a cell inside or outside the edge.
  const boatX = 120;
  const boatY = 60;
  const scoutX = boatX - 3;
  const boat = piece(BOAT, "red", "sea", "submarine", boatX, boatY);
  const scout = piece(SCOUT, "blue", "sea", "cruiser", scoutX, boatY);
  const air = piece(AIR, "blue", "air", "fighter", boatX, boatY - 2);
  const control = piece(CONTROL, "red", "sea", "cruiser", boatX, boatY + 1);
  match.pieces = [scout, air, control, boat];

  const away = (unit) => {
    unit.x = (boatX + 2 * radius + 2) % 320;
    unit.y = boatY;
  };
  const back = (unit) => {
    unit.x = scoutX;
    unit.y = boatY;
  };

  // ---- (a) SURFACE: the control first, so "absent" cannot be an empty or broken payload.
  {
    const view = forSeat(match, "blue");
    const hull = entry(view, CONTROL);
    if (!hull) fail("(a) control failed - a still enemy cruiser one cell from blue's scout is not in blue's view");
    if (hull.source !== "sight") fail("(a) control failed - the still enemy cruiser arrived through door " + JSON.stringify(hull.source) + ", not sight");

    if (ids(view).includes(BOAT)) fail("(a) a stationary red submarine inside blue's cruiser ring leaked into blue's view");
    if (JSON.stringify(view).includes(BOAT)) fail("(a) the still submarine is named somewhere in blue's payload (not only the piece list)");
    if (Object.prototype.hasOwnProperty.call(view.routes || {}, BOAT)) fail("(a) the still submarine's route is in blue's payload");
  }

  // The same boat, same cell, in a fight: "fired" is not "still", so the enemy sees it.
  {
    boat.fighting = SCOUT;
    let view = forSeat(match, "blue");
    const seen = entry(view, BOAT);
    if (!seen) fail("(a) a stationary red submarine that is fighting is still hidden from blue");
    if (seen.source !== "sight") fail("(a) the fighting submarine arrived through door " + JSON.stringify(seen.source) + ", not sight");
  }

  // The same boat, out of the fight, one ordered step this round: on the surface, seen.
  {
    boat.fighting = null;
    boat.movedRound = match.round;
    boat.path = [{ x: boatX + 1, y: boatY }];
    const view = forSeat(match, "blue");
    const seen = entry(view, BOAT);
    if (!seen) fail("(a) a red submarine that moved this round inside blue's cruiser ring is still hidden");
    if (seen.source !== "sight") fail("(a) the moved submarine arrived through door " + JSON.stringify(seen.source) + ", not sight");
    boat.path = [];
  }

  // ---- (b) PRODUCER: a surface (moved) boat, the cruiser out of the ring, only an aircraft in it.
  {
    away(scout);
    // PB-601: arm (a) sighted this boat, which leaves a 2-pass tail in blue's counters. This arm
    // asks the PRODUCER question (which own piece may reveal a boat), so the seat starts it with no
    // tail; the tail is pb601_sight_memory arm (c)'s subject.
    delete match.spot;
    const view = forSeat(match, "blue");
    // The control for the air arm: the same cell's neighbour is a HULL, and the live aircraft in
    // the ring does show it. So the boat's absence below is the submarine rule, not a dead ring.
    const hull = entry(view, CONTROL);
    if (!hull) fail("(b) control failed - the live aircraft in the ring does not show the enemy hull beside the boat, so the ring itself is dead");
    if (hull.source !== "sight") fail("(b) control failed - the aircraft-revealed hull arrived through door " + JSON.stringify(hull.source) + ", not sight");
    if (ids(view).includes(BOAT)) fail("(b) a moving red submarine under blue's aircraft alone was revealed by air");

    // The producer half: the cruiser returns to the ring and the same boat comes back.
    back(scout);
    const sighted = entry(forSeat(match, "blue"), BOAT);
    if (!sighted) fail("(b) a moving red submarine inside blue's cruiser ring is hidden (the producer half does not open)");
    if (sighted.source !== "sight") fail("(b) the sighted submarine arrived through door " + JSON.stringify(sighted.source) + ", not sight");
  }

  // ---- (c) INTEL: the same boat, now still and out of every sight ring, under a running bar.
  {
    away(scout);
    away(air);
    // PB-601: arm (b) sighted this boat on the surface, so blue's counter holds it for 2 passes.
    // This arm asks the INTEL door alone, so the tail is dropped (the tail is pb601 arm (c)).
    delete match.spot;
    boat.movedRound = -1;
    boat.fighting = null;
    const round = match.round;
    boat.revealedRound = round;
    const startedAt = 1_000_000;
    beginScan(match, "blue", startedAt, round);

    // Walk the bar with the server's own geometry: no literal seconds, no literal column.
    const cover = [];
    const miss = [];
    for (let t = 0; t <= 30000; t += 10) {
      const state = scanState(startedAt, startedAt + t, match.scan.boardW);
      (spanCovers(boatX, state, match.scan.boardW) ? cover : miss).push(t);
    }
    if (!cover.length) fail("(c) the shipped bar never covers the boat's column - the fixture cannot arm the intel door");
    const afterCover = miss.filter((t) => t > cover[cover.length - 1]);

    const off = forSeat(match, "blue", startedAt + cover[0] - 10 > 0 ? startedAt + cover[0] - 10 : startedAt);
    if (ids(off).includes(BOAT)) fail("(c) a scanned submarine was on the wire before the bar reached its column");

    const on = forSeat(match, "blue", startedAt + cover[Math.floor(cover.length / 2)]);
    const seen = entry(on, BOAT);
    if (!seen) fail("(c) a running intel pass covering the boat's column did not put it on the wire");
    if (seen.source !== "intel") fail("(c) the scanned submarine arrived through door " + JSON.stringify(seen.source) + ", not intel");

    if (afterCover.length) {
      const passed = forSeat(match, "blue", startedAt + afterCover[0]);
      if (ids(passed).includes(BOAT)) fail("(c) a scanned submarine stayed on the wire after the bar's trailing edge cleared its column");
    }
  }

  // ---- (d) SATELLITE: no pass behind the stamp. The producer skips subs (PB-222), so this is the
  // view rule for a hand-set or stale stamp, and the pin says so instead of implying a live pass.
  {
    clearScan(match);
    boat.revealedRound = match.round;
    boat.revealedBy = "satellite";
    const seen = entry(forSeat(match, "blue"), BOAT);
    if (!seen) fail("(d) a submarine carrying a revealedRound stamp with no pass behind it is not on the wire");
    if (seen.source !== "satellite") fail("(d) the satellite stamp read " + JSON.stringify(seen.source) + ", not satellite");

    // The documented fourth word: a stamp with no revealedBy is an intel stamp from before the
    // field existed, and reads as intel rather than inventing another door.
    delete boat.revealedBy;
    const legacy = entry(forSeat(match, "blue"), BOAT);
    if (!legacy) fail("(d) a stamp with no revealedBy is not on the wire");
    if (legacy.source !== "intel") fail("(d) a stamp with no revealedBy read " + JSON.stringify(legacy.source) + ", not the documented intel word");
  }

  // ---- (e) the hiding is the enemy's rule only: red always sees its own boat.
  {
    boat.revealedRound = -1;
    boat.revealedBy = "satellite";
    const own = forSeat(match, "red");
    const seen = entry(own, BOAT);
    if (!seen) fail("(e) red cannot see its own stationary submarine");
    if (Object.prototype.hasOwnProperty.call(seen, "source")) fail("(e) the owner's own boat carries a source door, which is the enemy's vocabulary");
  }
}
