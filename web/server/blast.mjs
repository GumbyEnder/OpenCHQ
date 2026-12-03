// Radius blast geometry, shared by the killer satellite (PB-231) and the nuke's damage arm
// (PB-230). Owner: game, 2026-11-24.
//
// The archive's rule, in the card's own words (Manual L343-345 + p.29): a killer satellite picks a
// destination, starts over its home capital, travels fast, detonates on arrival, and kills every
// satellite of BOTH sides within about six cells; if the target moves, it retargets. The booklet
// never printed the count, so the radius lives in config (`blast.radius`) and every event says
// STAND-IN out loud rather than hiding an invented number in a comment.
//
// Nothing here decides WHEN a blast happens, WHO may fire, or what a launch costs. This module is
// geometry plus removal, so one primitive serves a satellite detonation and any later radius damage
// without a second copy of the same loop.

import { CELL_W } from "./board.mjs";
import { rules } from "./rules.mjs";

export const STAND_IN = "STAND-IN";

// The map's own vertical limit, as the nuke path already enforces it.
const MAX_Y = 135;

// PB-391: the board is a cylinder in X. board.mjs header: "Cell grid. X wraps, Y does not." A
// radius is therefore a square ON the cylinder: the horizontal delta is the shorter way round the
// seam, the vertical one stays linear. Without this, a burst at x=2 called a unit at x=318 sixteen
// cells away while movement calls it four, so the two halves of the port disagreed about distance.
// The dx maths is move.mjs's wrapDelta, inlined: blast.mjs must stay import-light (move imports
// nukestrike, which imports this module), and CELL_W is imported rather than re-typed.
const wrapX = (x) => ((Number(x) % CELL_W) + CELL_W) % CELL_W;
function wrapDx(from, to) {
  let d = wrapX(to) - wrapX(from);
  if (d > CELL_W / 2) d -= CELL_W;
  else if (d < -CELL_W / 2) d += CELL_W;
  return d;
}

// The archived radius, or null when config does not set a usable one. A caller that cannot read a
// radius refuses rather than inventing one.
export function blastRadius() {
  const cfg = rules().blast || {};
  const radius = Number(cfg.radius);
  if (!Number.isInteger(radius) || radius < 1) return null;
  return radius;
}

// A square radius: the archive's own blast art is drawn around a cell, and every tool that reads a
// radius in this build (the kill zone, the satellite pass) counts cells in both axes. The capital
// shield is the exception: FUN_2dfc_13b4 reads a squared tile distance, not a box (PB-514). The X axis
// follows the port's cylinder (PB-391), the Y axis does not.
export function inSquare(at, cell, radius) {
  if (!at || !cell) return false;
  const ax = Number(at.x);
  const ay = Number(at.y);
  const cx = Number(cell.x);
  const cy = Number(cell.y);
  if (![ax, ay, cx, cy].every(Number.isFinite)) return false;
  return Math.abs(wrapDx(ax, cx)) <= radius && Math.abs(cy - ay) <= radius;
}

// PB-537: the nuke's OWN shape, decoded at decompiled.c 12053. FUN_1eb5_0eae walks a fixed +-2 box
// around the aim (12044-12050) and keeps the cells where FUN_188b_0216(cell, aim) < 8 (12051-12053).
// 8 is a SQUARED, wrapped tile distance - the same metric as the capital shield and PB-511's
// worldgen.distanceSquared - so the zone is a DISC of 21 cells, not the 7x7 square the port shipped.
// `dist2` is the threshold itself (config nukes.blastDist2), and the bounding span the exe loops is
// floor(sqrt(dist2)): 2 at the decoded 8.
export function inDisc(at, cell, dist2) {
  if (!at || !cell) return false;
  const ax = Number(at.x);
  const ay = Number(at.y);
  const cx = Number(cell.x);
  const cy = Number(cell.y);
  if (![ax, ay, cx, cy].every(Number.isFinite)) return false;
  const dx = wrapDx(ax, cx);
  const dy = cy - ay;
  return dx * dx + dy * dy < Number(dist2);
}

// The box a disc threshold is scanned in, as the exe's own +-2 loop at the decoded 8.
export function discSpan(dist2) {
  const value = Number(dist2);
  if (!Number.isFinite(value) || value < 1) return 0;
  return Math.floor(Math.sqrt(value));
}

// How many cells a disc threshold covers, counted the way the exe's loop counts them (the same
// span, the same strict compare). 21 at the decoded 8 - the sentence in nukeNote prints this rather
// than a number typed into prose that a config change would strand.
export function discCells(dist2) {
  const span = discSpan(dist2);
  let total = 0;
  for (let dy = -span; dy <= span; dy += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      if (dx * dx + dy * dy < Number(dist2)) total += 1;
    }
  }
  return total;
}

function cellOf(at) {
  if (!at) return null;
  const x = Number(at.x);
  const y = Number(at.y);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (y < 0 || y > MAX_Y) return null;
  return { x, y };
}

function order(a, b) {
  const ida = Number(a && a.id);
  const idb = Number(b && b.id);
  const na = Number.isFinite(ida) ? ida : Number.MAX_SAFE_INTEGER;
  const nb = Number.isFinite(idb) ? idb : Number.MAX_SAFE_INTEGER;
  if (na !== nb) return na - nb;
  return String((a && a.kind) || "").localeCompare(String((b && b.kind) || ""));
}

// Which pieces a blast catches, and which survive. Pure: it reads the array, never writes it, so a
// caller can grade the geometry (or dry-run it) without touching the board.
//
// options:
//   radius  - integer cells; defaults to config `blast.radius`
//   sides   - sides caught, both by default. A killer satellite kills its OWN side's satellites too.
//   kinds   - kinds caught, every kind when null/absent.
export function blastHits(pieces, at, options = {}) {
  const cell = cellOf(at);
  if (!cell) return { ok: false, error: "A blast needs a target cell on the map." };
  // PB-537: the killer satellite keeps the square (`blast.radius`); the nuke asks for its own
  // decoded disc (`nukes.blastDist2`). One primitive, two shapes, so neither caller can drift.
  const shape = options.shape === "disc" ? "disc" : "square";
  const dist2 = Number(options.dist2);
  let radius = null;
  if (shape === "disc") {
    if (!Number.isInteger(dist2) || dist2 < 1) {
      return { ok: false, error: "No blast distance is set in config." };
    }
  } else {
    radius = options.radius === undefined ? blastRadius() : Number(options.radius);
    if (!Number.isInteger(radius) || radius < 1) {
      return { ok: false, error: "No blast radius is set in config." };
    }
  }
  const sides = Array.isArray(options.sides) && options.sides.length
    ? options.sides.slice()
    : ["blue", "red"];
  const kinds = Array.isArray(options.kinds) && options.kinds.length ? new Set(options.kinds) : null;

  const caught = (piece) => (shape === "disc"
    ? inDisc(cell, piece, dist2)
    : inSquare(cell, piece, radius));

  const killed = [];
  const survivors = [];
  for (const piece of Array.isArray(pieces) ? pieces : []) {
    if (!piece) continue;
    const hit = sides.includes(piece.side)
      && (!kinds || kinds.has(piece.kind))
      && caught(piece);
    if (hit) killed.push(piece);
    else survivors.push(piece);
  }
  killed.sort(order);
  return { ok: true, cell, radius, shape, dist2: shape === "disc" ? dist2 : null, killed, survivors };
}

// The mutating form: remove what the blast caught from the match and hand back one event that
// names the radius as a stand-in. `by` is the side that fired; the killed list keeps every side.
export function radiusKill(match, at, options = {}) {
  if (!match) return { error: "There is no match." };
  if (match.over) return { error: "The match is over." };
  const hits = blastHits(match.pieces, at, options);
  if (!hits.ok) return { error: hits.error };
  match.pieces = hits.survivors;
  const killed = hits.killed.map((piece) => ({
    id: piece.id,
    side: piece.side,
    kind: piece.kind,
    x: piece.x,
    y: piece.y,
    strength: piece.strength,
  }));
  const radius = hits.radius;
  const event = {
    type: "blast",
    side: options.by || null,
    x: hits.cell.x,
    y: hits.cell.y,
    radius,
    killed,
    note: `Blast of ${radius} cells.`,
  };
  return { ok: true, radius, killed, events: [event] };
}
