// PB-595 node leg: the distance at which a SUBMARINE target is spotted, one arm per viewer class,
// each with a control just outside its bound.
//
// The source is the original's own spot pass, FUN_194c_0832 (194c:0832; the pair loop runs at file
// 0x0d533-0x0d5f5 of CHQ_unpacked.EXE). It builds one bound in a local and compares it with
// FUN_188b_0216's SQUARED distance:
//
//   0x0d586-0x0d59b   class = DS:0x194c[viewer kind]; bx = class*6; al = DS:0x195b[bx]
//                     -> column 5 of the class row, the piece's own contact range. The 36 bytes
//                        start at file 0x34206 (DS base 0x328b0 + 0x1956); column 5 is
//                        class 0..5 = [26, 10, 17, 26, 37, 20]. Read from the exe, not retyped.
//   0x0d59e-0x0d5ae   viewer kind 7 and the target's 0xc46 bit 0x40 clear -> 10
//   0x0d5db-0x0d5f5   viewer's 0xc46 bit 0x40 clear and the target's set -> 10 if viewer kind >= 7,
//                     0 if kind < 7
//   0x0d436-0x0d43c   viewer kind >= 7 keeps the table bound; kind < 7 -> 2
//
// Arm map, each letter named in its own fail line so a mutant can say what it broke:
//   (a) land viewer (kind 1): a fighting boat at d2 = 2 is visible; the same boat one ring further
//       (d2 = 4, the first reachable distance above 2) is not
//   (b) sea viewer (cruiser, class 3, own 26): the boat at d2 = 26 is visible; at d2 = 29 it is not
//   (c) submarine viewer against a target with no orders: 10, not the class-2 17 - visible at
//       d2 = 10, absent at d2 = 13
//   (d) aircraft: PB-295 keeps the manual's door shut (p.18 "always hidden from air"), so a ready
//       aircraft does NOT reveal the boat at d2 = 2; the control is the same aircraft seeing a
//       surface hull at the same cell
//   (e) queued but not stepped, viewer standing still: 0 for a land viewer (the boat is not spotted
//       at d2 = 1), while the same land viewer does see a boat that has actually moved
//   (f) the same queued case for a sea viewer: 10 (visible at d2 = 10, absent at d2 = 13)
//   (g) non-sub control: a cruiser target at d2 = 64 (8 cells, config.sightCells) is still visible,
//       so only submarine targets changed
//
// The port's two accepted doors stay in front of this distance and are not re-tested here:
// PB-283/PB-593 keep a boat that neither moved nor was run into off the board entirely, and
// PB-295 keeps aircraft from revealing any submarine.

import { openMatch } from "../../server/match.mjs";
import { forSeat, subSpotBound2 } from "../../server/view.mjs";
import { squaredDistance } from "../../server/combat.mjs";

export const name = "pb595_sub_spot";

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

export async function run(ctx) {
  const { fail, config } = ctx;
  const radius = Number(config && config.sightCells);
  if (!Number.isInteger(radius) || radius <= 0) fail("pb595: (g) config.sightCells is not a positive integer");

  const BX = 100;
  const BY = 60;

  const build = (viewer, target) => {
    const match = openMatch("1942");
    match.round = 4;
    match.clock = "running";
    match.pieces = [viewer, target];
    return match;
  };

  const visible = (viewer, target) => {
    const match = build(viewer, target);
    return ids(forSeat(match, "blue")).includes(target.id);
  };

  // (a) land viewer, bound 2. The boat is fighting, so PB-283's surface door is open and only the
  // distance decides.
  {
    const land = (x, y) => piece("blue:inf", "blue", "infantry", x, y);
    const near = piece("red:boat", "red", "submarine", BX + 1, BY + 1, { fighting: "blue:inf" });
    if (!visible(land(BX, BY), near)) fail("pb595: (a) a fighting submarine at d2 = 2 is hidden from a land viewer (bound 2)");
    const far = piece("red:boat", "red", "submarine", BX, BY + 2, { fighting: "blue:inf" });
    if (visible(land(BX, BY), far)) fail("pb595: (a) a fighting submarine at d2 = 4 is visible to a land viewer (bound 2)");
    const bound = subSpotBound2(land(BX, BY), near, build(land(BX, BY), near));
    if (bound !== 2) fail("pb595: (a) land viewer bound is " + bound + ", the exe writes 2");
  }

  // (b) sea viewer (cruiser, class 3): the row's own column 5 = 26. 26 = (5,1); 29 = (5,2).
  {
    const hull = (x, y) => piece("blue:hull", "blue", "cruiser", x, y);
    const inside = piece("red:boat", "red", "submarine", BX + 5, BY + 1, { movedRound: 4 });
    if (squaredDistance(hull(BX, BY), inside) !== 26) fail("pb595: (b) the fixture at (5,1) is not d2 = 26");
    if (!visible(hull(BX, BY), inside)) fail("pb595: (b) a moved submarine at d2 = 26 is hidden from a cruiser (own 26)");
    const outside = piece("red:boat", "red", "submarine", BX + 5, BY + 2, { movedRound: 4 });
    if (visible(hull(BX, BY), outside)) fail("pb595: (b) a moved submarine at d2 = 29 is visible to a cruiser (own 26)");
    const bound = subSpotBound2(hull(BX, BY), inside, build(hull(BX, BY), inside));
    if (bound !== 26) fail("pb595: (b) cruiser bound is " + bound + ", DS:0x1956 row 3 column 5 is 26");
  }

  // (c) submarine viewer, target with no orders: 10, not class 2's own 17.
  {
    const boat = (x, y) => piece("blue:boat", "blue", "submarine", x, y);
    const target = (x, y) => piece("red:boat", "red", "submarine", x, y, { fighting: "blue:boat" });
    const inside = target(BX + 3, BY + 1);
    if (squaredDistance(boat(BX, BY), inside) !== 10) fail("pb595: (c) the fixture at (3,1) is not d2 = 10");
    if (!visible(boat(BX, BY), inside)) fail("pb595: (c) a submarine viewer hides an unordered target at d2 = 10 (bound 10)");
    const outside = target(BX + 3, BY + 2);
    if (visible(boat(BX, BY), outside)) fail("pb595: (c) a submarine viewer sees an unordered target at d2 = 13 (bound 10)");
    const bound = subSpotBound2(boat(BX, BY), inside, build(boat(BX, BY), inside));
    if (bound !== 10) fail("pb595: (c) submarine-viewer bound is " + bound + ", the exe writes 10 for this case");
  }

  // (d) aircraft: PB-295's door, not a distance. The control is the same plane on a surface hull.
  // The 20 below is the exe's own bound for a kind-10/11 viewer - class 5, column 5 of the same 36
  // bytes - read through subSpotBound2() and asserted, so the decoded value is pinned even though
  // the door keeps it from ever deciding a submarine's visibility (PM 13480 ruling (1)).
  {
    const plane = (x, y) => piece("blue:air", "blue", "aircraft", x, y);
    const boat = piece("red:boat", "red", "submarine", BX + 1, BY + 1, { fighting: "blue:inf" });
    if (visible(plane(BX, BY), boat)) fail("pb595: (d) a ready aircraft is revealing a submarine (PB-295 / manual p.18)");
    const hull = piece("red:hull", "red", "cruiser", BX + 1, BY + 1);
    if (!visible(plane(BX, BY), hull)) fail("pb595: (d) control failed - a ready aircraft does not see a surface hull at d2 = 2");
    const bound = subSpotBound2(plane(BX, BY), boat, build(plane(BX, BY), boat));
    if (bound !== 20) fail("pb595: (d) aircraft bound is " + bound + ", DS:0x1956 row 5 column 5 is 20");
  }

  // (e) queued but not stepped, viewer standing still: 0 for a land viewer.
  {
    const land = piece("blue:inf", "blue", "infantry", BX, BY);
    const queued = piece("red:boat", "red", "submarine", BX + 1, BY, { path: [{ x: BX + 1, y: BY }] });
    if (visible(land, queued)) fail("pb595: (e) a boat queued but not stepped is spotted by a still land viewer (bound 0)");
    const moved = piece("red:boat", "red", "submarine", BX + 1, BY, { movedRound: 4 });
    if (!visible(land, moved)) fail("pb595: (e) control failed - a land viewer does not see a boat that actually moved at d2 = 1");
    const bound = subSpotBound2(land, queued, build(land, queued));
    if (bound !== 0) fail("pb595: (e) land-viewer queued bound is " + bound + ", the exe writes 0");
  }

  // (f) the same queued case for a sea viewer: 10.
  {
    const hull = piece("blue:hull", "blue", "cruiser", BX, BY);
    const queued = piece("red:boat", "red", "submarine", BX + 3, BY + 1, { path: [{ x: BX + 3, y: BY + 1 }] });
    if (!visible(hull, queued)) fail("pb595: (f) a queued boat at d2 = 10 is hidden from a still cruiser (bound 10)");
    const far = piece("red:boat", "red", "submarine", BX + 3, BY + 2, { path: [{ x: BX + 3, y: BY + 2 }] });
    if (visible(hull, far)) fail("pb595: (f) a queued boat at d2 = 13 is visible to a still cruiser (bound 10)");
    const bound = subSpotBound2(hull, queued, build(hull, queued));
    if (bound !== 10) fail("pb595: (f) sea-viewer queued bound is " + bound + ", the exe writes 10");
  }

  // (g) non-sub control: the general sight radius is untouched at 8 cells.
  {
    const hull = piece("blue:hull", "blue", "cruiser", BX, BY);
    const surface = piece("red:hull", "red", "cruiser", BX + radius, BY);
    if (!visible(hull, surface)) fail("pb595: (g) a surface hull at d2 = sightCells^2 is hidden - the general radius moved");
  }
}
