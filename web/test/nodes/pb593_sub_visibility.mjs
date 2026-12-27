// PB-593 node leg: one arm per submarine-visibility rule, each with the control that keeps it honest.
//
// The manual (printed p.12-13, one sentence across the page break):
//   "Submarines are always hidden from air and satellite scanning, and stationary subs can't be
//    spotted on radar. The only way to find an enemy sub is if it moves within radar range of one of
//    your units, enters one of your cities' dock areas, or if one of your units runs into it."
// and p.24 ("hidden as long as they do not move ... Once spotted, they can be seen at normal scan
// range", air recon exposes everything "except submarines") and p.29 (the satellite's radius exposes
// "all enemy units ... except submarines").
//
// Every arm names its letter in the fail line, so a mutant can say which rule it broke:
//   (a) a still boat inside radar is absent, and a still surface hull at the SAME cell is present
//   (b) the same boat, one ordered step: present
//   (c) a ready aircraft and a satellite pass: the hull comes through, the boat does not
//   (d) a boat standing in the READER's dock area is present; neutral and enemy docks are not doors
//       (manual p.12 l.329: "one of YOUR cities' dock areas" - the reader's harbor, not the boat's).
//       The last block is the PM's live repro built from the real 1942 rows: a bought blue submarine
//       at blue's own Dock 146,30, read from red with red infantry one cell away, stays HIDDEN, with
//       a cruiser at the same cell and witness as the control. PM 13798: PB-593b withdrawn, the
//       own-dock half of the 13783 condition had the side backwards.
//   (e) a boat that fired (fighting) is present
//
// Radii come from ctx.config, never from a literal; no arm asserts a radius the manual does not
// state. Era 1942 is used because 1986 opens at peace and 9999 withholds the whole enemy side - a
// peace/conceal absence would read as hiding and is not what these arms measure.

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { forSeat } from "../../server/view.mjs";
import { sightRadius2 } from "../../server/rules.mjs";
import { tickSatellites, satelliteRules } from "../../server/satellite.mjs";

export const name = "pb593_sub_visibility";
// PB-1008: the radius arms read ctx.config and report through ctx.fail in-process; the bare {}
// census ctx cannot grade it - the pin's own missing-config guard calls the undefined fail.
// Declaring requiresCtx makes _only.mjs hand the pin run.mjs's makeContext: the suite's own
// ctx shape (fail/config), no server, because nothing here touches the wire.
export const requiresCtx = true;

function piece(id, side, kind, x, y, extra = {}) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier";
  return {
    id,
    side,
    domain: kind === "aircraft" ? "air" : sea ? "sea" : "land",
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

function ids(view) {
  return (view.pieces || []).map((p) => p.id);
}

function dock(id, owner, x, y) {
  return { id, name: "Dock " + x + "," + y, x, y, kind: "dock", siteKind: "", owner, country_id: null };
}

export async function run(ctx) {
  const { fail, config } = ctx;
  if (!config || typeof config !== "object") fail("pb593: (a) ctx.config is missing; the radius cannot be read");
  // PB-762: the scout is a cruiser (class 3, 26 dist2 in the exe's 0x195b column), so the boat sits
  // at dx 5 - dist2 25, one inside the scout's own range.
  const radius = Number(sightRadius2({ kind: "cruiser" }));
  if (!Number.isInteger(radius) || radius <= 0) fail("pb593: (a) a cruiser viewer has no sight radius");

  const blueX = 100;
  const blueY = 60;
  const subX = blueX + 5;
  const subY = blueY;

  const build = (subExtra = {}, enemyKind = "submarine", extra = {}) => {
    const match = openMatch("1942");
    const own = extra.withoutScout ? [] : [piece("blue:scout", "blue", "cruiser", blueX, blueY)];
    match.pieces = [
      ...own,
      piece("red:boat", "red", enemyKind, subX, subY, subExtra),
      ...(extra.pieces || []),
    ];
    if (extra.sites) match.sites = extra.sites;
    if (extra.round !== undefined) match.round = extra.round;
    return match;
  };

  // ---- (a) still boat at the radar edge is hidden; a surface hull at the same cell is not -------
  {
    const control = forSeat(build({}, "cruiser"), "blue");
    if (!ids(control).includes("red:boat")) {
      fail("pb593: (a) control failed - a still enemy cruiser at the radar edge is not in blue's view, so 'the sub is absent' would prove nothing");
    }
    const view = forSeat(build(), "blue");
    if (ids(view).includes("red:boat")) {
      fail("pb593: (a) a stationary submarine inside blue's radar leaked into blue's view (p.12: stationary subs can't be spotted on radar)");
    }
    if (JSON.stringify(view).includes("red:boat")) {
      fail("pb593: (a) the hidden submarine is named somewhere in blue's payload, not only in the piece list");
    }
    const routes = view.routes || {};
    if (Object.prototype.hasOwnProperty.call(routes, "red:boat")) {
      fail("pb593: (a) the hidden submarine's route rode along in blue's payload");
    }
  }

  // ---- (b) the same boat, same cell, one ordered step: it moved, so blue sees it ----------------
  {
    const match = build({ path: [{ x: subX + 1, y: subY }], movedRound: 0 });
    match.round = 0;
    if (!ids(forSeat(match, "blue")).includes("red:boat")) {
      fail("pb593: (b) a red submarine that moved one cell inside blue's radar is still hidden (p.12: the sub is found if it moves within radar range of one of your units)");
    }
  }

  // ---- (c) air and satellite: the hull in the same cell comes through, the boat does not -------
  {
    // A ready aircraft one cell away from BOTH. The boat is MOVING (arm (b) already shows that a
    // surface hull would see it), so the only thing that can keep it out is the aircraft exception:
    // manual p.24 - active air recon exposes all enemy units "except submarines".
    const plane = () => piece("blue:air:593", "blue", "aircraft", subX - 1, subY);
    const step = () => ({ path: [{ x: subX + 1, y: subY }] });
    const hull = build(step(), "cruiser", { pieces: [plane()], withoutScout: true });
    hull.round = 0;
    if (!ids(forSeat(hull, "blue")).includes("red:boat")) {
      fail("pb593: (c) control failed - a ready aircraft one cell from a MOVING red cruiser did not reveal it, so the air arm would pass by hiding everything");
    }
    const boat = build(step(), "submarine", { pieces: [plane()], withoutScout: true });
    boat.round = 0;
    if (ids(forSeat(boat, "blue")).includes("red:boat")) {
      fail("pb593: (c) a ready aircraft revealed a submarine (p.12/p.24: always hidden from air scanning)");
    }

    // The satellite is the PRODUCER's rule (satellite.mjs revealFrom), so drive a real pass: one
    // blue recon satellite over both pieces, one round. The hull is stamped; the boat is not.
    const sat = openMatch("1942");
    sat.round = 1;
    sat.pieces = [
      piece("blue:scout", "blue", "cruiser", blueX, blueY),
      piece("red:boat", "red", "submarine", 200, 60),
      piece("red:hull", "red", "cruiser", 201, 60),
    ];
    sat.satellites = [{
      id: "blue:sat:593", side: "blue", kind: "reconSat", x: 200, y: 60, path: [],
      pace: 1, fuel: 10, fuelCapacity: 10, orbit: true, radius: Number(satelliteRules().scanRadius) || 0,
    }];
    tickSatellites(sat);
    const sub = sat.pieces.find((p) => p.id === "red:boat");
    const surf = sat.pieces.find((p) => p.id === "red:hull");
    if (Number(surf.revealedRound) !== 1) {
      fail("pb593: (c) control failed - the satellite pass did not stamp a red cruiser inside its radius, so the satellite arm would pass by doing nothing");
    }
    if (sub.revealedRound !== undefined && sub.revealedRound !== null) {
      fail("pb593: (c) a satellite pass stamped a submarine (p.29: all enemy units are exposed except submarines)");
    }
    if (ids(forSeat(sat, "blue")).includes("red:boat")) {
      fail("pb593: (c) a submarine appeared in blue's view after a satellite pass over it");
    }
  }

  // ---- (d) the reader's dock area is the third door -------------------------------------------
  {
    const inDock = (owner) => build({}, "submarine", {
      sites: [dock("dock:" + subX + ":" + subY, owner, subX, subY)],
    });
    if (!ids(forSeat(inDock("blue"), "blue")).includes("red:boat")) {
      fail("pb593: (d) a still submarine standing in one of blue's own dock areas is hidden (p.12: 'enters one of your cities' dock areas')");
    }
    if (ids(forSeat(inDock(null), "blue")).includes("red:boat")) {
      fail("pb593: (d) a submarine on a NEUTRAL dock is in blue's view; only one of blue's own cities' dock areas is a door");
    }
    if (ids(forSeat(inDock("red"), "blue")).includes("red:boat")) {
      fail("pb593: (d) a submarine on red's own dock is in blue's view; the door is the reader's city, not the boat's");
    }
    // The dock is one CELL, not an area of effect: a blue dock next door is not the boat's cell.
    const beside = build({}, "submarine", { sites: [dock("dock:" + (subX + 1) + ":" + subY, "blue", subX + 1, subY)] });
    if (ids(forSeat(beside, "blue")).includes("red:boat")) {
      fail("pb593: (d) a blue dock one cell away revealed the submarine; the rule is the cell the boat is standing on");
    }
    // And the door is sight's, not a paid reveal: the concealed era still withholds the enemy.
    const concealed = build({}, "submarine", {
      sites: [dock("dock:" + subX + ":" + subY, "blue", subX, subY)],
    });
    concealed.era = "9999";
    if (ids(forSeat(concealed, "blue")).includes("red:boat")) {
      fail("pb593: (d) a dock-area sighting crossed the concealed era's gate; the dock is ordinary sight, not a paid reveal");
    }

    // ---- the live shape: the PM's own repro, which is a HIDDEN case (PB-593b, PM 13798) --------
    // Manual p.12 l.329: "The only way to find an enemy sub is if it moves within radar range of one
    // of your units, enters one of YOUR cities' dock areas, or if one of your units runs into it."
    // "Your" is the reader, so a still boat in its OWN harbor is not on the enemy's screen. The
    // 13792 hand-check read this backwards; the ship of 205b2f8 is right and this arm keeps the live
    // case from being "fixed" into a deviation later.
    const blueDock = (match) => (match.sites || []).find((s) => s.id === "dock:146:30");
    const build1942 = (kind) => {
      const match = openMatch("1942", matchSites("1942"));
      match.round = 0; // the hand-check ran at round 0 with the clock held
      match.clock = "held";
      match.pieces = [
        piece("blue:live:1", "blue", kind, 146, 30),
        piece("red:infantry:19", "red", "infantry", 147, 30),
      ];
      return match;
    };
    const live = build1942("submarine");
    const pmDock = blueDock(live);
    if (!pmDock) fail("pb593: (d) the 1942 board no longer carries Dock 146,30, the cell the PM's hand-check used");
    if (pmDock.kind !== "dock" || pmDock.owner !== "blue") {
      fail("pb593: (d) Dock 146,30 is not a blue dock any more: " + JSON.stringify(pmDock));
    }
    if (ids(forSeat(live, "red")).includes("blue:live:1")) {
      fail("pb593: (d) a still blue submarine tied up in its OWN Dock 146,30 is in red's view; p.12 l.329 makes the reader's harbor the door, not the boat's (the live result at 205b2f8 is correct)");
    }
    // Control: the SAME cell, the SAME witness, a surface hull instead of a boat. Without this the
    // arm above would also pass if the cell were simply out of red's sight.
    if (!ids(forSeat(build1942("cruiser"), "red")).includes("blue:live:1")) {
      fail("pb593: (d) control failed - a still blue CRUISER at Dock 146,30 with red infantry one cell away is not in red's view, so 'the submarine is absent' proves nothing");
    }
  }

  // ---- (e) a boat that fired is not 'still' ---------------------------------------------------
  {
    const view = forSeat(build({ fighting: "blue:scout" }), "blue");
    if (!ids(view).includes("red:boat")) {
      fail("pb593: (e) a stationary submarine that is fighting is hidden from the enemy (p.20: subs are revealed when they attack)");
    }
  }
}