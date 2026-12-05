// PB-601 node leg: sighting memory - the exe's spot byte 0xc46, ported per seat.
//
// The card (PM 13493, NEW PB-601) after the design note (docs/re/SIGHTING_MEMORY.md, PB-596):
//   "A per-seat counter is written in the sight branch and decays in move.advance. A surface piece
//    leaves the drawing exactly 7 passes after sight stops, a sub after 2, each drawn at its live
//    cell with source 'sight'."
// The exe's two numbers are FUN_194c_0832 :7499-7501 (writer: 1, or 6 for a submarine target) and
// FUN_194c_061c :7318-7322 (ticker: `s = s & 7; if (s) s = (s + 1) & 7;`). The dwell is the
// arithmetic, so every arm below counts PASSES and never reads a "dwell" from config.
//
// The arms, each named in its fail line so a mutant can say which rule it broke:
//   (a) CONTROL - memory invents nothing: a piece never sighted is not on the wire and has no counter
//   (b) a surface piece leaves the drawing exactly 7 passes after the last sighting (6 passes still
//       drawn, gone on the 7th) - the 1 that climbs 2..7 then wraps to 0
//   (c) a submarine leaves after exactly 2 (stamped at 6, one pass at 7, gone on the next)
//   (d) the counters are PER SEAT: a piece only one seat ever saw is drawn for that seat and not for
//       the other, and a seat's payload never refreshes the other seat's counters
//   (e) Intel precedence as ruled at 13493: live sight > intel > remembered sighting
//   (f) a remembered piece is drawn at its LIVE cell with source "sight", not at the cell it was
//       seen on - the exe paints the piece (2c85_0144), never a ghost
//
// Era 1942 on purpose: 1986 opens at peace and 9999 withholds the whole enemy side, so an absence
// there would be a peace/conceal absence read as memory. Radii come from ctx.config, never a literal.

import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { advance } from "../../server/move.mjs";

export const name = "pb601_sight_memory";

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

function entry(view, id) {
  return (view.pieces || []).find((p) => p.id === id) || null;
}

function counters(match, side) {
  const box = match.spot && match.spot[side];
  return box && typeof box === "object" ? box : {};
}

export async function run(ctx) {
  const { fail, config } = ctx;
  const radius = Number(config && config.sightCells);
  if (!Number.isInteger(radius) || radius <= 0) fail("pb601: (a) config.sightCells is not a positive integer");

  const bx = 100;
  const by = 60;
  const near = bx + 3;
  const far = bx + 100;

  // Blue eyes on the board; `redAt` decides what blue is looking at.
  const build = (enemy, blueExtra = {}) => {
    const match = openMatch("1942");
    match.pieces = [
      piece("blue:scout", "blue", "cruiser", bx, by, blueExtra),
      ...(Array.isArray(enemy) ? enemy : [enemy]),
    ];
    return match;
  };

  // ---------------------------------------------------------------- (a) control
  {
    const idle = piece("red:idle", "red", "infantry", far, by);
    const match = build(idle);
    const view = forSeat(match, "blue");
    if (entry(view, "red:idle")) fail("pb601: (a) CONTROL a piece never in sight is on the wire; memory invented a sighting");
    if (Object.prototype.hasOwnProperty.call(counters(match, "blue"), "red:idle")) {
      fail("pb601: (a) CONTROL a piece never in sight has a counter; the writer runs outside the sight branch");
    }
    // and it stays absent as passes go by
    advance(match);
    if (entry(forSeat(match, "blue"), "red:idle")) fail("pb601: (a) CONTROL a never-seen piece appeared after a pass");
  }

  // ---------------------------------------------------------------- (b) surface, 7 passes
  {
    const match = build(piece("red:inf", "red", "infantry", near, by));
    if (!entry(forSeat(match, "blue"), "red:inf")) fail("pb601: (b) CONTROL a piece inside sight is not on the wire");
    // read the stamp now: the ticker deletes the entry when it wraps, so the counter is only
    // observable on the sighting pass.
    const stamped = Number(counters(match, "blue")["red:inf"]);
    // the observer leaves; nothing re-stamps from here on
    match.pieces = match.pieces.filter((p) => p.side !== "blue");
    const drawn = [];
    for (let pass = 1; pass <= 8; pass++) {
      advance(match);
      drawn.push(Boolean(entry(forSeat(match, "blue"), "red:inf")));
    }
    // drawn[i] is the (i+2)th pass; the sighting pass itself is pass 1
    const lost = drawn.indexOf(false);
    if (lost < 0) fail("pb601: (b) a surface piece is still drawn 8 passes after its last sighting; the exe draws 7");
    const passesDrawn = lost + 1;
    if (passesDrawn !== 7) {
      fail("pb601: (b) a surface piece was drawn " + passesDrawn + " passes after its last sighting, not the exe's 7");
    }
    if (stamped !== 1) {
      fail("pb601: (b) the surface counter was " + stamped + ", not the exe's 1");
    }
  }

  // ---------------------------------------------------------------- (c) submarine, 2 passes
  {
    // a boat is only on the surface here because it fired (PB-593): the target rule is what this
    // arm needs, not a movement arm.
    const sub = piece("red:boat", "red", "submarine", near, by, { fighting: "blue:scout" });
    const match = build(sub);
    if (!entry(forSeat(match, "blue"), "red:boat")) fail("pb601: (c) CONTROL the fighting boat is not on the wire at all");
    const stamped = Number(counters(match, "blue")["red:boat"]);
    match.pieces = match.pieces.filter((p) => p.side !== "blue");
    const drawn = [];
    for (let pass = 1; pass <= 4; pass++) {
      advance(match);
      drawn.push(Boolean(entry(forSeat(match, "blue"), "red:boat")));
    }
    const lost = drawn.indexOf(false);
    if (lost < 0) fail("pb601: (c) a submarine is still drawn 4 passes after its last sighting; the exe draws 2");
    const passesDrawn = lost + 1;
    if (passesDrawn !== 2) {
      fail("pb601: (c) a submarine was drawn " + passesDrawn + " passes after its last sighting, not the exe's 2");
    }
    if (stamped !== 6) fail("pb601: (c) the submarine counter was " + stamped + ", not the exe's 6");
  }

  // ---------------------------------------------------------------- (d) per-seat counters
  {
    // The asymmetry that makes a split observable: a still, un-fighting submarine is a legal VIEWER
    // (its own eyes work) while it is not on the surface to be SEEN by the other seat (PB-283/593).
    // Red's eyes here are a cruiser: PB-595 measures a submarine TARGET on the exe's own bound, so a
    // land viewer still and an ordered boat reads 0 squared and would see nothing in any phase.
    const hull = piece("red:inf", "red", "cruiser", near, by);
    const watch = piece("red:far", "red", "infantry", 200, 120);
    const match = build([hull, watch], { kind: "submarine" });
    const blueView = forSeat(match, "blue");
    if (!entry(blueView, "red:inf")) fail("pb601: (d) CONTROL blue's still submarine did not see the hull beside it");
    if (entry(forSeat(match, "red"), "blue:scout")) fail("pb601: (d) CONTROL red sees a still, un-fighting submarine (PB-593 regressed)");
    if (Number(counters(match, "blue")["red:inf"]) !== 1) fail("pb601: (d) blue's counter was not written by blue's own payload");
    if (Object.keys(counters(match, "red")).length !== 0) {
      fail("pb601: (d) red's counters are not empty; one seat's payload wrote the other seat's memory");
    }
    // the observer leaves the hull behind: blue keeps it by memory, red still cannot see blue's boat
    const boat = match.pieces.find((p) => p.id === "blue:scout");
    boat.x = 250;
    boat.y = 120;
    advance(match);
    if (!entry(forSeat(match, "blue"), "red:inf")) fail("pb601: (d) blue's remembered hull vanished although the counter is blue's own");
    if (entry(forSeat(match, "red"), "blue:scout")) {
      fail("pb601: (d) a counter written for blue put blue's piece on red's wire; the store is not per seat");
    }
    if (Object.keys(counters(match, "red")).length !== 0) fail("pb601: (d) red's counters were written by blue's payload");
    // CONTROL the other way: once the boat moves it is visible to red, red's own counter records it,
    // and blue's map is not touched by red's sighting.
    const blueBefore = JSON.stringify(counters(match, "blue"));
    boat.x = bx;
    boat.y = by;
    boat.path = [{ x: bx + 1, y: by, pace: 1 }];
    if (!entry(forSeat(match, "red"), "blue:scout")) fail("pb601: (d) CONTROL a moving submarine is still hidden from red");
    if (Number(counters(match, "red")["blue:scout"]) !== 6) {
      fail("pb601: (d) red's counter for the boat is not the exe's 6");
    }
    if (JSON.stringify(counters(match, "blue")) !== blueBefore) {
      fail("pb601: (d) red's sighting wrote blue's counters");
    }
  }

  // ---------------------------------------------------------------- (e) Intel precedence
  {
    const match = build(piece("red:inf", "red", "infantry", near, by));
    const first = entry(forSeat(match, "blue"), "red:inf");
    if (!first || first.source !== "sight") fail("pb601: (e) CONTROL a live sighting is not source \"sight\"");
    // (e1) the piece is remembered, out of range, and its row is under a paid reveal this round:
    // intel outranks a remembered sighting (13493).
    const unit = match.pieces.find((p) => p.id === "red:inf");
    unit.revealedRound = match.round;
    unit.x = far;
    advance(match);
    const scanned = entry(forSeat(match, "blue"), "red:inf");
    if (!scanned) fail("pb601: (e) the remembered piece is off the wire although a paid reveal also covers it");
    if (scanned.source !== "intel") {
      fail("pb601: (e) a remembered piece under a paid reveal reads \"" + scanned.source + "\"; Intel outranks a remembered sighting");
    }
    // (e2) live sight outranks intel: the same stamp, but back in range.
    unit.x = near;
    const live = entry(forSeat(match, "blue"), "red:inf");
    if (!live || live.source !== "sight") {
      fail("pb601: (e) a live sighting under a paid reveal reads \"" + (live && live.source) + "\"; live sight outranks intel");
    }
    // (e3) CONTROL memory alone still reads "sight": the arm above must not pass by never memorising.
    delete unit.revealedRound;
    unit.x = far;
    advance(match);
    const remembered = entry(forSeat(match, "blue"), "red:inf");
    if (!remembered) fail("pb601: (e) CONTROL the remembered piece is off the wire with no reveal at all");
    if (remembered.source !== "sight") {
      fail("pb601: (e) a remembered sighting reads \"" + remembered.source + "\", not \"sight\"");
    }
  }

  // ---------------------------------------------------------------- (f) live cell, never a ghost
  {
    const match = build(piece("red:inf", "red", "infantry", near, by));
    const unit = match.pieces.find((p) => p.id === "red:inf");
    if (!entry(forSeat(match, "blue"), "red:inf")) fail("pb601: (f) CONTROL the piece in range is not on the wire");
    // it walks out of range: the payload must carry where it IS, not where it was seen
    unit.x = bx + radius + 3;
    unit.y = by + 4;
    advance(match);
    const ghosted = entry(forSeat(match, "blue"), "red:inf");
    if (!ghosted) fail("pb601: (f) the remembered piece is off the wire");
    if (Number(ghosted.x) !== Number(unit.x) || Number(ghosted.y) !== Number(unit.y)) {
      fail("pb601: (f) the remembered piece is drawn at " + ghosted.x + "," + ghosted.y
        + " instead of its live cell " + unit.x + "," + unit.y + " - that is a ghost");
    }
    if (ghosted.source !== "sight") fail("pb601: (f) a remembered piece does not carry source \"sight\"");
  }
}
