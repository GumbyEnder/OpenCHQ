// PB-875 node leg: the submarine visibility guard - three seams no existing pin covers.
//
// Verify-first survey (PM 17919). The sub rules are already pinned; this leg CITES them and only
// grades what is still unpinned, so a refactor that breaks a cited rule reds the citing node, and
// this node's arms stay about the seams:
//   pb283_sub_hide       a still sub inside radar range is absent from the view (the hide branch).
//   pb302_sub_radar      a moving sub on a lane path is seen within the viewer's radius.
//   pb593_sub_visibility arms (a)-(e): still-absent with the surface control, moved-present,
//                        aircraft/satellite, the reader's own dock, fighting.
//   pb222_satellite_sub  a satellite pass never carries a sub - id, position, word and route.
//   pb208_dock_sub       the dock sub's fight lines for both seats (damage, not visibility).
//   pb413_sub_doors      the four-door fixture (a)-(d) and its battery, one break per door.
//   pb461_sub_engage     "Our sub engaged", the real 1942 contact log line.
//   pb734_sight_memory   the counter arithmetic: sub seed 6, one drawn value (7), re-seed, clears.
//   pb762_perclass_sight the per-class radius table; arm (6) the still/moved sub rule.
//   PB-869's PB869-sub-edge the satellite scan boundary never exposes a sub (branch
//                        pb869-satellite-guard @ 19d61da, a sibling of 1c18bb8, not merged here).
//   docs/re/SUB_VISIBILITY.md rows 1-8; rows 5 and 6 re-marked by this commit.
//
// The three arms here, each failing by its own letter so a mutant can name the rule it broke:
//   (a) CONTACT is the door - manual p.12-13 "or if one of your units runs into it". The product's
//       door is the `fighting` stamp contact writes (view.mjs's own comment: "running into it is
//       the contact that sets `fighting`"). A real tickMatch round with a blue cruiser two cells
//       from a still red sub: combat bookkeeping stamps the sub and the sub appears on blue's
//       wire. The pre-tick control is the same sub absent - id, word and cell. pb593(e) hand-stamps
//       the field; this arm runs the real path that writes it.
//   (b) The observed range for a moved sub is the VIEWER's own class radius, inclusive - manual
//       p.24 "once spotted, they can be seen at normal scan range". Infantry (class 0, radius2 26
//       from the config's class table): a moved sub at dist2 exactly 26 is present, at dist2 29
//       absent, and a STILL sub at the edge cell is absent - the radius alone reveals nothing.
//       pb762(3) grades the metric edge with a tank and pb593(b)/pb762(6) grade moved-presence
//       inside the radius; neither ran a sub through the edge on the wire.
//   (c) A sub sighting persists for exactly one drawn value, AT THE LAST-SEEN CELL - manual p.24
//       and the PB-734 ruling (PM 15272). pb734(b) pins the counter (7, then gone); this arm adds
//       the wire dimension pb734 never asserted: while the memory lives the remembered sub is
//       painted at the snapshot cell, never its live cell, and when the counter wraps to 0 both
//       the id and the word leave the frame. pb740's e2e grades the same snapshot rule for a
//       surface piece; the sub's one-step memory was never graded by coordinates.
//
// What fails if this node is removed: the run-into/contact reveal has no end-to-end pin, the sub
// edge of the per-class radius is unpinned on the wire, and sub memory has no coordinate pin -
// the three places a view refactor silently breaks the p.12-13/p.24 model.
//
// Cadence honesty: the ROUND-level memory figure (how many passes an original round holds) is
// R-02's DOSBox leg, and the radar-radius-vs-fire-range question is R-45's; neither is re-marked
// or re-decided here. The round arithmetic stays pb734 arm (f)'s.

import { openMatch } from "../../server/match.mjs";
import { forSeat, sightCounter, tickSightMemory } from "../../server/view.mjs";
import { seaRangeFor, sightRadius2 } from "../../server/rules.mjs";
import { squaredDistance } from "../../server/move.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb875_sub_visibility_guard";

function seaPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, credit: 0, transport: false, ...extra,
  };
}

function piece(id, side, kind, x, y, extra = {}) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier";
  return {
    id, side, domain: kind === "aircraft" ? "air" : sea ? "sea" : "land", kind, x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, ...extra,
  };
}

// A horizontal run of cells with no site within six cells, so no militia and no capture can colour
// the round: the only thing happening is the piece pair under test. (pb461's helper, unchanged.)
function openRun(match, width) {
  const sites = match.sites || [];
  for (let y = 5; y < 70; y += 1) {
    for (let x = 5; x < CELL_W - 20; x += 1) {
      let clear = true;
      for (let i = 0; i < width && clear; i += 1) {
        for (const site of sites) {
          const dx = Math.abs(Number(site.x) - (x + i));
          const dy = Math.abs(Number(site.y) - y);
          if (Math.max(dx, dy) <= 6) { clear = false; break; }
        }
      }
      if (clear) return { x, y };
    }
  }
  return null;
}

function wireOf(match, id) {
  return (forSeat(match, "blue").pieces || []).find((unit) => unit.id === id) || null;
}

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };

  // ---- (a) contact is the door: the stamp a run-in writes, on the real path -------------------
  {
    const board = warMatch("1942", matchSites("1942"));
    seedOwners(board);
    board.clock = "running";
    const at = openRun(board, 24);
    if (!at) fail("pb875: (a) the 1942 board carries no open run of 24 site-free cells");
    const cruiser = seaPiece("blue:cr-875", "blue", "cruiser", at.x, at.y);
    const sub = seaPiece("red:sub-875", "red", "submarine", at.x + 2, at.y);
    board.pieces = [cruiser, sub];

    // fixture fairness: the pair sits inside BOTH sea ranges (config T-009: sub 2, cruiser 3)
    if (squaredDistance(cruiser, sub) !== 4) {
      fail("pb875: (a) the pair is at squared distance " + squaredDistance(cruiser, sub) + ", want 4");
    }
    if (seaRangeFor("submarine") !== 2 || seaRangeFor("cruiser") !== 3) {
      fail("pb875: (a) sea ranges moved: sub " + seaRangeFor("submarine") +
        ", cruiser " + seaRangeFor("cruiser") + ", want 2 and 3");
    }

    // pre-tick: the still sub is absent - id, word and cell
    const before = forSeat(board, "blue");
    const beforeIds = (before.pieces || []).map((entry) => entry.id);
    if (beforeIds.includes("red:sub-875")) {
      fail("pb875: (a) a STILL submarine two cells from an enemy cruiser is on the wire before any contact");
    }
    const beforeText = JSON.stringify(before);
    if (beforeText.includes("red:sub-875")) {
      fail("pb875: (a) the still sub's id is in the wire frame before contact");
    }
    if (beforeText.includes('"submarine"')) {
      fail("pb875: (a) the word submarine is in the wire frame before contact");
    }
    if ((before.pieces || []).some((entry) => Number(entry.x) === at.x + 2 && Number(entry.y) === at.y)) {
      fail("pb875: (a) a piece sits on the still sub's cell before contact");
    }

    // the real round: combat bookkeeping writes the contact stamp, and the wire follows
    tickMatch(board);
    if (!(Number(sub.strength) > 0)) {
      fail("pb875: (a) fixture-fairness: the submarine died in the contact round; the arm needs it alive");
    }
    if (sub.fighting !== cruiser.id) {
      fail("pb875: (a) the contact did not stamp the submarine's fighting with the cruiser's id: " +
        JSON.stringify(sub.fighting));
    }
    const after = forSeat(board, "blue");
    const afterIds = (after.pieces || []).map((entry) => entry.id);
    if (!afterIds.includes("red:sub-875")) {
      fail("pb875: (a) the contacted submarine is not on blue's wire: " + afterIds.join(","));
    }
    const shown = wireOf(board, "red:sub-875");
    if (!shown || Number(shown.x) !== at.x + 2 || Number(shown.y) !== at.y) {
      fail("pb875: (a) the contacted submarine is not painted at its own cell");
    }
    if (!JSON.stringify(after).includes("red:sub-875")) {
      fail("pb875: (a) the contacted submarine's id is not in the wire frame text");
    }
  }

  // ---- (b) the observed range for a moved sub is the viewer's class radius, inclusive ----------
  {
    const mk = (subX, subY, moved) => {
      const match = openMatch("1942");
      match.round = 10;
      match.clock = "running";
      const viewer = piece("blue:foot", "blue", "infantry", 100, 60);
      const sub = piece("red:sub", "red", "submarine", subX, subY, moved ? { movedRound: 10 } : {});
      match.pieces = [viewer, sub];
      return { match, viewer, sub };
    };

    // fairness: the infantry radius is the config class table's class-0 figure
    const probe = piece("probe:foot", "blue", "infantry", 0, 0);
    const radius2 = sightRadius2(probe);
    if (radius2 !== 26) {
      fail("pb875: (b) the infantry radius2 is " + radius2 + ", the config class table carries 26");
    }

    // edge, inside: dist2 exactly 26 (5,1) - a moved sub is present
    const edge = mk(105, 61, true);
    if (squaredDistance(edge.viewer, edge.sub) !== 26) {
      fail("pb875: (b) the edge fixture is at squared distance " +
        squaredDistance(edge.viewer, edge.sub) + ", want 26");
    }
    if (!wireOf(edge.match, "red:sub")) {
      fail("pb875: (b) a MOVED submarine at dist2 exactly 26 - the infantry radius - is absent: the edge is inclusive");
    }

    // outside: dist2 29 (5,2) - a moved sub is absent
    const out = mk(105, 62, true);
    if (squaredDistance(out.viewer, out.sub) !== 29) {
      fail("pb875: (b) the outside fixture is at squared distance " +
        squaredDistance(out.viewer, out.sub) + ", want 29");
    }
    if (wireOf(out.match, "red:sub")) {
      fail("pb875: (b) a moved submarine at dist2 29, beyond the radius 26, is on the wire");
    }

    // control: the STILL sub at the edge cell is absent - the radius alone reveals nothing
    const still = mk(105, 61, false);
    if (wireOf(still.match, "red:sub")) {
      fail("pb875: (b) a STILL submarine at the edge cell is on the wire; only a moved sub is seen at range");
    }
  }

  // ---- (c) the sub's one drawn value, at the last-seen cell ------------------------------------
  {
    const match = openMatch("1942");
    match.round = 10;
    match.clock = "running";
    const scout = piece("blue:scout", "blue", "cruiser", 100, 60);
    const sub = piece("red:sub", "red", "submarine", 105, 60, { movedRound: 10 });
    match.pieces = [scout, sub];

    // pre-tick: the moving sub is on the wire at its live cell
    const live = wireOf(match, "red:sub");
    if (!live) fail("pb875: (c) control: the moved sub is not on blue's wire before the tick");
    if (live && (Number(live.x) !== 105 || Number(live.y) !== 60)) {
      fail("pb875: (c) the moved sub is not painted at its live cell (105,60)");
    }

    // tick 1: seed 6, same-pass age to 7 - pb734(b)'s arithmetic
    tickSightMemory(match);
    if (sightCounter(match, "blue", sub) !== 7) {
      fail("pb875: (c) a sighted sub seeded to " + sightCounter(match, "blue", sub) +
        ", expected 7 (seed 6 + same-pass tick)");
    }

    // the sub slips away: out of range, moved stamp stale - the memory must still paint it
    sub.x = 160;
    sub.movedRound = null;
    const remembered = wireOf(match, "red:sub");
    if (!remembered) {
      fail("pb875: (c) the sub's one drawn value vanished with the sub; the memory must paint it at the last-seen cell");
    }
    if (remembered && (Number(remembered.x) !== 105 || Number(remembered.y) !== 60)) {
      fail("pb875: (c) the remembered sub is painted at its LIVE cell (" + remembered.x + "," +
        remembered.y + "), want the last-seen cell (105,60)");
    }
    const frame = forSeat(match, "blue");
    if ((frame.pieces || []).some((entry) => Number(entry.x) === 160 && Number(entry.y) === 60)) {
      fail("pb875: (c) a piece sits on the sub's live cell while the memory should hide it");
    }

    // tick 2: the counter wraps to 0 and both the id and the word leave the frame
    tickSightMemory(match);
    if (sightCounter(match, "blue", sub) !== 0) {
      fail("pb875: (c) the tick after value 7 left the counter at " +
        sightCounter(match, "blue", sub) + ", expected 0");
    }
    if (wireOf(match, "red:sub")) {
      fail("pb875: (c) the sub survived the tick after value 7; a sub is drawn for one tick step, not two");
    }
    if (JSON.stringify(forSeat(match, "blue")).includes("red:sub")) {
      fail("pb875: (c) the sub's id is in the wire frame after the counter wrapped to 0");
    }
  }
}