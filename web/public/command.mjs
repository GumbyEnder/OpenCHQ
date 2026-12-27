// Click-to-command, the page's half. Pure helpers only: the canvas never guesses a route,
// it asks the server (`op: "route"`) and draws what comes back. Everything here is
// testable without a DOM by passing a stub canvas.
//
// What this node exists for: a player must be able to select one of their own pieces, see
// what an order would cost, send it, and be told plainly when the server refuses it.

import { cellToPixel, pixelToCell, wrapX } from "./render.mjs";
import { BADGE_MIN_PX, badgePx } from "./badges.mjs";
import { articleFor, unitLabel, unitPhrase } from "./units.mjs";

export const PICK_HINT = "Select one of your pieces.";
export const REFUSED = "The order was refused.";

// Money is carried on the wire as integer millions (a city pays 50, an infantry costs 10000).
// The manual prints billions, so the page divides here and nowhere else: 1000 million = 1
// billion. Formatting trims trailing zeros, which is what makes 10 stay "10" and 150 become
// "0.15".
const MILLIONS_PER_BILLION = 1000;

export function formatBillions(millions) {
  const value = Number(millions);
  if (!Number.isFinite(value)) return "";
  const text = (value / MILLIONS_PER_BILLION).toFixed(3).replace(/\.?0+$/, "");
  return text === "" || text === "-0" ? "0" : text;
}

// Cash in whole billions, as Monitor Four shows it (Manual p.27). The original divides the money
// slot by 40 with an integer divide (`3711:16f3`: BALANCE = DS:0x148e / 0x28), so 400 units prints
// `10` and anything short of a whole billion prints the billion below it. Truncate, never round:
// 1,049 million is `1`, not `1` by luck and not `2`. Amounts under one billion print `0`, which is
// what the divide gives - UNVERIFIED against the original until a capture shows a sub-1b balance.
export function formatWholeBillions(millions) {
  const value = Number(millions);
  if (!Number.isFinite(value)) return "";
  return String(Math.trunc(value / MILLIONS_PER_BILLION));
}

// The article and the noun live in units.mjs, so the page and the server write one sentence with
// one rule (T-007 AC7). This module re-exports the article so a caller that only has command.mjs
// keeps working.
export { articleFor } from "./units.mjs";

// The one line a completed purchase shows. The pool is the server's cash in millions; T-001
// prints money in billions, so a raw 300 read as "300" and looked like 300 billion. F3 fixed the
// unit. F4 corrects the form: the original shows cash in whole billions, truncated (`3711:16f3`),
// so this line reads `Pool 10b`, not `Pool 0.3b`. Under one billion it prints `0b`, which matches
// the divide but is UNVERIFIED against a capture.
// PB-044 (T-021 AC8): the line names the SITE the unit was bought into, not its coordinates.
// The server sends the site's own name (or "a base near Kharkov" for an unnamed berth) as
// `at.site`; the coordinate form survives only as the fallback for a reply that carries no site.
// PB-392 (d): a killer's line carries both ends of the flight. The ack already sends `at` - the
// cell the piece was bought onto (the launch capital) - and `to`, the point the player picked. The
// site name comes from the server (`label` on the buyKiller ack); when it sends none, the launch
// cell prints. The page never invents a city name: this ticket exists because player text
// disagreed with the wire.
export function purchaseText(kind, at, cash, to = null) {
  const noun = unitPhrase(kind);
  const site = at && typeof at === "object" && typeof at.site === "string" ? at.site.trim() : "";
  const cellAt = site ? null : cell(at);
  const cellTo = cell(to);
  const value = Number(cash);
  const pool = cash !== null && cash !== undefined && Number.isFinite(value)
    ? " Pool " + formatWholeBillions(value) + "b."
    : "";
  if (cellTo) {
    const launch = site ? "launches from " + site
      : cellAt ? "launches from " + cellAt.x + "," + cellAt.y : "";
    const burst = "bursts at " + cellTo.x + "," + cellTo.y;
    return "Bought " + noun + ": " + (launch ? launch + ", " : "") + burst + "." + pool;
  }
  const where = site ? " at " + site : cellAt ? " at " + cellAt.x + "," + cellAt.y : "";
  return "Bought " + noun + where + "." + pool;
}

// PB-392 (a)(b): the sentence an armed Buy row shows, and the sentence a tool row shows. They live
// here, not inline in app.js's click closures, because the pb240 developer-tag sweep has to be able
// to call them - the e2e leg cannot reach a closure. The rule is the row's own label: the toast
// prints `unitLabel(kind)`, the same string the row shows, so a player can map the sentence back to
// the row they clicked. Never the wire id ("Buy killerSat" was the defect).
export function armPrompt(row) {
  const label = unitLabel(row && row.kind);
  if (row && row.domain === "sat") {
    return row.kind === "killerSat"
      ? label + ": click the point in space where it should explode."
      : label + ": click the point on the map you want the satellite over.";
  }
  return label + (row && row.domain === "sea"
    ? ": click one of the highlighted docks, or a coastal city or base, to place it."
    : ": click one of the highlighted cities or bases you hold to place it.");
}

export function toolUseText(kind) {
  return "Use " + unitLabel(kind) + ".";
}

function cell(value) {
  if (!value || typeof value !== "object") return null;
  const x = Number(value.x);
  const y = Number(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: wrapX(x), y: Math.trunc(y) };
}

// ---- placement click forgiveness (T-017, PB-029) -------------------------------------------
//
// D-019 does not move: land and air go on a friendly city or base cell, ships on a friendly dock
// cell. What moves is the CLICK TARGET. At the whole-world fit a cell is one pixel wide, so a
// player aiming at a city square missed it by one pixel and the server, correctly, refused.
//
// The server sends the mask and the forgiveness it wants in the same placement payload
// (`snap: {px, cells}`, `box: {px}`, from config.placement), so the page carries no copy of those
// numbers. A click inside the radius snaps to the nearest legal cell - ready or unready, in the
// domain the mask was built for, so a hull can still only find a dock and a land unit only a
// city or base. A click outside the radius is NOT swallowed here: it is sent as the cell the
// player actually clicked, and the server refuses it in its own words.

// How far a click may miss and still count, in screen pixels. Two ways to say the same distance:
// a flat pixel budget (what a hand and a mouse actually feel) and a cell count (what survives a
// zoom change), and the wider of the two wins.
export function snapRadiusPx(placement, view, override = null) {
  const snap = override || (placement && placement.snap) || {};
  const px = Number(snap.px);
  const cells = Number(snap.cells);
  const scale = Math.max(1, Number(view && view.scale) || 1);
  const budget = Number.isFinite(px) ? px : 12;
  const byCells = (Number.isFinite(cells) ? cells : 2) * scale;
  return Math.max(budget, byCells);
}

// The nearest legal placement cell to `target`, or null when nothing is in range. Pure: the mask
// comes from the server and the view from the canvas, so the answer is the one the page will use.
export function snapPlacementCell(target, placement, view, override = null) {
  const at = cell(target);
  if (!at || !placement || !placement.mask || !view) return null;
  const width = Number(placement.width) || 0;
  const height = Number(placement.height) || 0;
  if (width <= 0 || height <= 0) return null;
  const scale = Math.max(1, Number(view.scale) || 1);
  const limit = snapRadiusPx(placement, view, override);
  // Only the cells whose centre can be inside the radius need looking at. The radius is in
  // screen pixels, so it is this many cells wide at this zoom, and x wraps across the seam.
  const span = Math.ceil(limit / scale);
  let best = null;
  for (let dy = -span; dy <= span; dy++) {
    const y = at.y + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -span; dx <= span; dx++) {
      const x = wrapX(at.x + dx, width);
      const value = placement.mask[y * width + x];
      if (!value) continue;
      const distance = Math.sqrt(dx * dx + dy * dy) * scale;
      if (distance > limit + 1e-9) continue;
      if (!best || distance < best.distance) {
        best = { x, y, value, ready: value === 1, unready: value === 2, distance };
      }
    }
  }
  return best;
}

export function sameCell(a, b) {
  const one = cell(a);
  const two = cell(b);
  return Boolean(one && two && one.x === two.x && one.y === two.y);
}

// Event -> board cell. The canvas is CSS-scaled, so the pointer offset is mapped back into
// the canvas's own pixel space before the viewport maths.
export function cellAtEvent(event, canvas, view) {
  if (!event || !canvas || !view) return null;
  const rect = typeof canvas.getBoundingClientRect === "function"
    ? canvas.getBoundingClientRect()
    : { left: 0, top: 0, width: canvas.width, height: canvas.height };
  const width = Number(rect.width) || Number(canvas.width) || 1;
  const height = Number(rect.height) || Number(canvas.height) || 1;
  const px = (Number(event.clientX) - Number(rect.left)) * ((Number(canvas.width) || 1) / width);
  const py = (Number(event.clientY) - Number(rect.top)) * ((Number(canvas.height) || 1) / height);
  return pixelToCell(px, py, view);
}

// Only the seat's own pieces can be picked. An enemy piece on the same cell is not this
// player's to order, so selection returns nothing for it.
export function ownPieceAt(pieces, target, side) {
  if (!side) return null;
  const wanted = cell(target);
  if (!wanted) return null;
  for (const piece of Array.isArray(pieces) ? pieces : []) {
    if (!piece || String(piece.side) !== String(side)) continue;
    if (sameCell(piece, wanted)) return piece;
  }
  return null;
}

// ---- selection hit area (T-028, PB-050) ---------------------------------------------------
//
// The click target is the icon the frame DRAWS, not the one map cell under the pointer. At the
// whole-world fit a badge is BADGE_MIN_PX wide - 3.73 cells - so a click squarely on a unit used
// to answer "Select one of your pieces." (PB-050, measured: 184 of 196 positions inside the drawn
// icon). This is the same box the hover uses (render.badgeAt), so the tip and the click agree.
//
// Rules, in this order:
//   * only the seat's own pieces are candidates; an enemy or empty cell selects nothing and the
//     page still says PICK_HINT;
//   * the pointer must be inside the piece's own icon box, half a badge each side of the cell
//     centre, measured in the same device pixels the painter draws in;
//   * of the boxes that contain the pointer, the NEAREST ICON CENTRE wins (Euclidean, in screen
//     pixels), so overlapping badges resolve the way the eye does;
//   * an exact tie means two pieces draw at the same centre: the air/ground stack T-021 made
//     legal. Ties are ordered air, sea, land - the air layer is the one a mission is issued from
//     and the one drawn in front - and a second click on the same footprint selects the NEXT piece
//     in that order, so the ground unit under a plane is still reachable.
const LAYER_ORDER = Object.freeze({ air: 0, sea: 1, land: 2 });

export function layerOfPiece(piece) {
  if (!piece) return "land";
  const domain = String(piece.domain || "").toLowerCase();
  if (domain === "air" || domain === "sea" || domain === "land") return domain;
  if (String(piece.kind) === "aircraft") return "air";
  if (["cruiser", "carrier", "submarine", "transport"].includes(String(piece.kind))) return "sea";
  return "land";
}

function layerRank(piece) {
  const rank = LAYER_ORDER[layerOfPiece(piece)];
  return Number.isFinite(rank) ? rank : LAYER_ORDER.land;
}

function idRank(piece) {
  return piece && piece.id !== undefined && piece.id !== null ? String(piece.id) : "";
}

// Every own piece whose drawn icon box contains the pointer, nearest centre first. Pure: the view
// is the canvas's own camera, so the box is the box the frame painted.
export function piecesAtPoint(pieces, view, px, py, opts = {}) {
  const side = opts.side;
  if (!side || !view) return [];
  const scale = Math.max(1, Number(view.scale) || 1);
  const half = badgePx(scale, Number(opts.badgeMinPx) || BADGE_MIN_PX) / 2;
  const width = Number(view.boardW) || 320;
  const hits = [];
  for (const piece of Array.isArray(pieces) ? pieces : []) {
    if (!piece || String(piece.side) !== String(side)) continue;
    const x = Number(piece.x);
    const y = Number(piece.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const centre = cellToPixel(wrapX(x, width), y, view);
    const dx = Number(px) - centre.x;
    const dy = Number(py) - centre.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
    if (Math.abs(dx) > half || Math.abs(dy) > half) continue;
    hits.push({ piece, distance: Math.sqrt(dx * dx + dy * dy), centre });
  }
  hits.sort((a, b) => (a.distance - b.distance) || (layerRank(a.piece) - layerRank(b.piece))
    || idRank(a.piece).localeCompare(idRank(b.piece)));
  return hits;
}

// The piece a click on the board selects, or null when nothing of the seat's is under it.
export function pickPieceAt(pieces, view, px, py, opts = {}) {
  return pieceFromHits(piecesAtPoint(pieces, view, px, py, opts), opts.selectedId);
}

// Nearest icon centre wins; equal distances cycle, starting after the piece already selected.
// Shared by pickPieceAt and clickIntent so the tie order cannot drift between the two readers.
function pieceFromHits(hits, selectedId) {
  if (!hits.length) return null;
  const nearest = hits[0].distance;
  const tied = hits.filter((hit) => Math.abs(hit.distance - nearest) < 1e-6);
  if (tied.length === 1) return tied[0].piece;
  const at = tied.findIndex((hit) => selectedId !== undefined && selectedId !== null
    && String(hit.piece.id) === String(selectedId));
  return tied[(at + 1) % tied.length].piece;
}

// A board click has two meanings and the order between them is the rule (T-028 + PB-050): a piece
// under the icon is SELECTED, and any other cell under the already-selected piece's icon is a
// DESTINATION. Selecting first is right, but the selected piece's own badge box covers its
// neighbours, so it must not be a candidate for its own cell's neighbours: a selected unit would
// have no one-cell move anywhere (the badge is ~1.5 cells wide at every zoom past the world fit).
// The exception is the pointer's own cell being the selected piece's cell - there the click can
// only mean "this piece again" (or the next piece of a same-cell stack), and an order to a cell the
// unit already stands on is nothing.
//   -> {kind: "piece", piece}   select that piece
//   -> {kind: "cell", piece, cell}  the selected piece is ordered to `cell`
//   -> null                      nothing of the seat's under the pointer and nothing selected
export function clickIntent(pieces, view, px, py, opts = {}) {
  const side = opts.side;
  if (!side || !view) return null;
  const selectedId = opts.selectedId;
  const hasSelection = selectedId !== undefined && selectedId !== null;
  const cell = opts.cell || pixelToCell(px, py, view);
  const boardW = Number(view.boardW) || 320;
  let hits = piecesAtPoint(pieces, view, px, py, opts);
  // The selected piece's own cell is a selection surface, not a destination map (T-030 AC8 item 1).
  // The exception is the pointer's own cell being the selected piece's cell - there the click can
  // only mean "this piece again" (or the next piece of a same-cell stack), and an order to a cell
  // the unit already stands on is nothing.
  //
  // Two rules decide that cell and both are needed:
  //   * the pointer's own cell must be the piece's cell - a pointer on another cell is a
  //     destination, whatever its distance to the icon (PB-146: a surface that crosses the cell
  //     edge leaves a selected unit with no one-cell move anywhere);
  //   * the cell is measured in the pointer's OWN units, with the one whole CSS pixel a mouse event
  //     can lose counted inside the surface (PB-191). `ownCellSlop` is that pixel converted to
  //     canvas pixels by the caller. Measured on c1233c1 at 1280x800, dpr 1, world fit: a click 2
  //     CSS px off the icon centre is 1.78 canvas px off a 3 px cell's centre, the cell edge is at
  //     1.50, and the integer client coordinate the browser reports put the click on the cell
  //     above-left - so the page answered "Order sent. 1 round to walk. Selection cleared." for a
  //     cell the piece was standing on. The reserved radius (0.6 of a cell) never covered the
  //     cell's corner either, so the distance clause cannot be the whole decision.
  //
  // The reach is capped strictly below one whole cell, so absorbing the pointer's own pixel error
  // can never make a neighbouring cell unreachable: at scale 1 the neighbour's centre is still a
  // move. Another own piece's badge still wins - clicking a friend selects that friend (T-030 AC2,
  // PB-052) - because the stack partner is the nearest hit.
  if (hasSelection) {
    const scale = Math.max(1, Number(view.scale) || 1);
    const slop = Math.max(0, Number(opts.ownCellSlop) || 0);
    const own = (Array.isArray(pieces) ? pieces : [])
      .find((piece) => piece && String(piece.id) === String(selectedId));
    if (own) {
      const centre = cellToPixel(wrapX(Number(own.x), boardW), Number(own.y), view);
      const reach = Math.min(scale / 2 + slop, scale - 1e-6);
      const ownCell = wrapX(Number(own.x), boardW) === cell.x && Number(own.y) === Number(cell.y);
      const withinReach = Math.abs(Number(px) - centre.x) <= reach
        && Math.abs(Number(py) - centre.y) <= reach;
      // With no tolerance expressed, the pointer's own cell decides and nothing else: that is the
      // PB-146 pin, and it is what the node suite measures without passing `ownCellSlop`. The page
      // always passes one CSS pixel, and then a click that is inside the own cell's rectangle plus
      // that pixel is the piece even when the floored cell fell over the edge (PB-191).
      if (ownCell || (slop > 0 && withinReach)) {
        return { kind: "piece", piece: pieceFromHits(hits, selectedId) || own };
      }
    }
  }

  if (hasSelection) {
    hits = hits.filter((hit) => String(hit.piece.id) !== String(selectedId)
      || (wrapX(Number(hit.piece.x), boardW) === cell.x && Number(hit.piece.y) === cell.y));
  }
  const picked = pieceFromHits(hits, selectedId);
  if (picked) return { kind: "piece", piece: picked };
  if (!hasSelection) return null;
  const selected = (Array.isArray(pieces) ? pieces : [])
    .find((piece) => piece && String(piece.id) === String(selectedId));
  return selected ? { kind: "cell", piece: selected, cell } : null;
}

export function orderMessage(piece, target) {
  const to = cell(target);
  if (!piece || !to) return null;
  return { op: "order", piece: piece.id, to };
}

// PB-245 AC5: at peace a click on a destination is a TRANSFER, not a walk (manual printed p.31:
// "units may be transferred from one location in the world to another, instantly ... Simply select
// the unit once, then select its new location"). It is its own op because the server's answer is
// its own: no rounds to quote, and nothing became unready. The refusals (the war is on, the ground
// is neutral or enemy) are the server's sentences, so the page does not pre-judge them.
export function transferMessage(piece, target) {
  const to = cell(target);
  if (!piece || !to) return null;
  return { op: "transfer", kind: "transfer", piece: piece.id, to };
}

// PB-848: transferText() is gone. The transfer sentence has ONE producer - the server's
// TRANSFER_NOTE (web/server/move.mjs) - and it rides the ack's `note`. The bar and the Log row
// both read it off the wire; a client-side copy of the wording is how the two surfaces drifted.

// PB-245b (manual printed p.31): "A unit can be given a destination to which it will start to move
// the moment war begins. To give a unit a destination, select it twice, then select its
// destination. Destinations do not have to be within friendly territory. Air missions cannot be
// predetermined." The op queues nothing - the server stores the cell on the piece - so `rounds` in
// the ack is the walk's PREVIEW, the number the player is being promised, not a cost paid now.
export function destinationMessage(piece, target) {
  const to = cell(target);
  if (!piece || !to) return null;
  return { op: "destination", kind: "destination", piece: piece.id, to };
}

export function destinationText(rounds) {
  const count = Math.max(0, Math.trunc(Number(rounds) || 0));
  const walk = count === 0 ? "that piece is already there"
    : count === 1 ? "1 round of walking" : count + " rounds of walking";
  return "Starting destination set: " + walk + ". It moves the moment war begins.";
}

// An aircraft does not walk, so a click on a cell is not an order to move there: it is the target
// of the mission (Manual p.25, "an air strike on a land unit"). The plane's own cell is the base it
// flies from, never the cell it hits — a strike aimed at its own base would find nothing.
export function missionMessage(piece, mode, target) {
  const to = cell(target);
  if (!piece || !to || !mode) return null;
  // PB-172: `kind` names the order in the page's own late-answer sentence ("No answer yet for your
  // mission"), and the id is stamped by sendOrder.
  return { op: "mission", kind: "mission", piece: piece.id, mode: String(mode), to };
}

export function routeRequest(piece, target) {
  const to = cell(target);
  if (!piece || !to) return null;
  return { op: "route", piece: piece.id, to };
}

// PB-178: the manual's two air circles (p.25). A mission target must lie inside the RESTRICTED
// radius; only an unloaded transfer may use the MAXIMUM one. This is the page's half of the rule:
// it refuses a far click with a sentence BEFORE anything goes on the wire, so "no order went out"
// is a fact of the click and not a promise about the server. The server refuses it again on its
// own - the page is never the only guard. Both numbers arrive in the plane's briefing, so the page
// cannot disagree with the config the server charged. PB-188 (room 8383 §4): the circle is the air
// layer's rule, so `mode` picks the noun a strike and a bombing run each read in their own words.
export function restrictedTargetRefusal(piece, target, restricted, max, boardW, mode = "bomb") {
  const cells = Math.floor(Number(restricted));
  if (!piece || !target || !Number.isFinite(cells) || cells <= 0) return null;
  const width = Number(boardW) > 0 ? Number(boardW) : 320;
  // PB-540 commit 2: the exe's circle test is SQUARED Euclidean with x-wrap (FUN_188b_0216), so the
  // page must not round a diagonal corner into the circle with chebyshev. Compare dist^2 to cells^2.
  const dx = Math.abs(Number(piece.x) - Number(target.x));
  const wrap = Math.min(dx, Math.abs(width - dx));
  const dy = Math.abs(Number(piece.y) - Number(target.y));
  const square = wrap * wrap + dy * dy;
  if (!Number.isFinite(square) || square <= cells * cells) return null;
  const away = Math.sqrt(square);
  const shown = Number.isInteger(away) ? String(away) : away.toFixed(1);
  const far = Math.floor(Number(max));
  const what = String(mode) === "strike" ? "an air strike" : "a bombing run";
  return "That target is " + shown + " cells from the aircraft; " + what
    + " must be inside the restricted air radius ("
    + cells + " cells). Only a transfer may use the maximum radius ("
    + (Number.isFinite(far) && far > 0 ? far + " cells" : "a longer one") + ").";
}

// PB-193: what a click on the map does to the armed door. A refusal must not spend the intent it
// refused - a bombing run and an air strike are separate orders on the Air panel, so a far bomb
// click leaves the door armed for a bomb, and only the Strike door (or a clear) arms a strike.
// A send and an Escape both return to the everyday meaning of a click on an aircraft's map. This
// lives here as one pure function so the node suite can pin the transition the DOM cannot see.
export function nextDoorMode(pending, outcome) {
  if (outcome === "refused") {
    return pending === "bomb" || pending === "transfer" ? pending : "strike";
  }
  return "strike";
}

export function roundsText(rounds) {
  const value = Math.max(0, Math.trunc(Number(rounds) || 0));
  return value + (value === 1 ? " round" : " rounds");
}

// What the page says when its own order comes back acknowledged.
// PB-240(a): a satellite FLIES. The verb comes from the ack's own domain (the server sends "sat"
// for a satellite and the piece's ground domain otherwise), so this file keeps no list of kinds and
// a unit added later cannot silently inherit "walk".
export function ackText(message) {
  const rounds = Math.max(0, Math.trunc(Number(message && message.rounds) || 0));
  if (rounds === 0) return "Order sent. That piece is already on that cell.";
  // PB-346: a plan that crosses water is not a march, and the ack said "5 rounds to walk" for an
  // infantry that spent most of the order as cargo (PB-342 Arm A). The server counts the water
  // cells in the stored path; the page only says what that count means: the sea leg, and the one
  // fact that kills the piece - it is a transport while it is out there.
  const seaSteps = Math.max(0, Math.trunc(Number(message && message.seaSteps) || 0));
  if (message && message.crossing === true && seaSteps > 0 && !flies(message)) {
    return "Order sent. " + roundsText(rounds) + " to cross - " +
      seaSteps + (seaSteps === 1 ? " step is" : " steps are") + " by sea. " +
      "At sea that unit is cargo: one hit sinks it.";
  }
  return "Order sent. " + roundsText(rounds) + (flies(message) ? " to fly." : " to walk.");
}

function flies(message) {
  if (!message) return false;
  if (String(message.domain || "").toLowerCase() === "sat") return true;
  return /sat/i.test(String(message.kind || ""));
}

// A refusal is the server's sentence, verbatim. An empty error is never swallowed into
// silence: the page still says the order was refused.
export function refusalText(message) {
  const text = message && typeof message.error === "string" ? message.error.trim() : "";
  return text || REFUSED;
}

// PB-242 AC2: the ground an aim read, printed as its own line beside the refusal.
//
// The sentence itself may not name the terrain yet — PM 9011 §1(b) keeps that wording in PB-240 —
// so the page prints the field the server sent instead of rewording the server's sentence. Empty
// when a frame names no ground (an order refusal, a capital-ring refusal, a mapping gap), so
// nothing is invented for those.
export function refusalGround(message) {
  const terrain = message && typeof message.terrain === "string" ? message.terrain.trim() : "";
  return terrain ? "Ground: " + terrain + "." : "";
}

// The line the player actually reads when an order is refused: the server's sentence untouched,
// with the ground the aim read appended as its own clause. Two functions, not one, because the
// sentence is PB-240's wording and must stay byte-identical on its own — this one only decides how
// the flash is assembled. A frame that names no ground returns the sentence exactly.
export function refusalLine(message) {
  const sentence = refusalText(message);
  const ground = refusalGround(message);
  return ground ? sentence + " " + ground : sentence;
}

// ---- the shop's half ---------------------------------------------------------------------
// The panel draws only what the server sent: prices and the refusal sentence come from the
// shop payload, and the player's own pool comes from the seat. No figure is invented here and
// none is formatted as money - the archive's currency was never recovered.

// The oil budget in the original's own words: "In" is what the wells produce, "Out" what the
// cities and bases consume, and the reserve is what is left (Manual p.27). `foe` labels the row
// the Alternate Function shows, so two rows on screen can never be mistaken for each other.
export function oilText(oil, foe = false) {
  if (!oil || !Number.isFinite(oil.held)) return "";
  const label = foe ? "foe oil" : "oil";
  // PB-368: the small bar above the Out column (manual_pages.txt l.171, p.27). The demand leg sits
  // between In and Out because the original draws it above Out, and it is printed only in the state
  // the server calls `unmet` — a reserve too small to pay the round's bill. The figure is the
  // server's `demand`; nothing here recomputes it from In and Out.
  const need = oil.unmet === true && Number.isFinite(Number(oil.demand)) ? " / need " + oil.demand : "";
  const parts = [label + " in " + (Number.isFinite(oil.in) ? oil.in : "?") + need +
    " / out " + (Number.isFinite(oil.out) ? oil.out : "?") +
    " / reserve " + oil.held];
  if (oil.cap !== null && Number.isFinite(oil.cap)) parts.push("of " + oil.cap);
  if (oil.short === true) parts.push("OIL SHORT");
  return parts.join(" ");
}

// The one sentence the red warning is allowed to say. It names the three effects in the order
// the original applies them (income first, then movement, then aircraft).
// PB-239: the condition is In < Out (production below consumption), not "reserve plus production",
// so the sentence names the flow and not the stock - a side with a full reserve is still short the
// moment its wells stop keeping up.
export const OIL_WARNING = "OIL: consumption is more than production - cities stop paying income and units stop moving.";

export function oilWarning(oil) {
  return oil && oil.short === true ? OIL_WARNING : "";
}

// PB-268: the peacetime rate in the page's own money unit (millions). The cold war pays
// `cashPerTick x ticksPerSecond` a second - the shipped pair reads 500M/s - and a bigger rate reads
// in billions, the same unit the per-round leg uses ("1.5b"). No number of the rule lives here: the
// server's `peaceIncome` carries it, so a retune moves the label with the credit. The cashPerTick
// value itself must not appear in any client module; the node greps for it.
export function formatRate(millionsPerSecond) {
  const value = Number(millionsPerSecond);
  if (!Number.isFinite(value) || value < 0) return "";
  if (value >= MILLIONS_PER_BILLION) return formatBillions(value) + "b";
  return (Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "")) + "M";
}

// The seat's peacetime rate, as the server sent it (view.mjs `seatStatus` -> peaceRules()). Absent at
// war, which is what makes the war shapes below unreachable while a peace is on.
export function peaceIncomeOf(seat) {
  const tick = seat && seat.peaceIncome;
  if (!tick || typeof tick !== "object") return null;
  const perSecond = Number(tick.perSecond);
  // 0 is a RATE, not an absence: a peace that pays nothing says 0M/s rather than falling back to the
  // war payday (frodo 9569 section 3f: "row disappears" is indistinguishable from "peace is off").
  if (!Number.isFinite(perSecond) || perSecond < 0) return null;
  // PB-655 (RE-E4 FUN_15f4_0cdc): the original pays the flat tick only while money is under 20000
  // units, and the server stops crediting at `cashPerTickCap`. A seat at or above that cap earns
  // nothing, so the purse must not quote a rate it cannot pay: the readout is a paused state, and
  // no caller may print it as income. The cap rides the seat (view.mjs peaceIncome), so a retune
  // moves the pause with the credit - no number of the rule lives here.
  const cap = Number(tick.cap);
  const cash = Number(seat.cash);
  if (Number.isFinite(cap) && cap > 0 && Number.isFinite(cash) && cash >= cap) {
    return { paused: true, cap };
  }
  const perTick = Number(tick.perTick);
  const rate = Number(tick.ticksPerSecond);
  return {
    perSecond,
    perTick: Number.isFinite(perTick) && perTick >= 0 ? perTick : null,
    ticksPerSecond: Number.isFinite(rate) && rate > 0 ? rate : null,
  };
}

// The paused line, in the same money unit as the strip's cash leg ("paused at the 500b cap").
export function peacePausedText(income) {
  const cap = Number(income && income.cap);
  return "paused at the " + (Number.isFinite(cap) && cap > 0 ? formatWholeBillions(cap) + "b" : "peace") + " cap";
}

// purseText draws the seat's own budget; when the Alternate Function is on, the same chip draws
// the OPPONENT's numbers instead (Manual p.27), because the original's monitor swaps sides.
export function purseText(seat, showFoe = false) {
  if (!seat || (seat.cash === null && seat.fuel === null && seat.payIn === null)) return "";
  const parts = [];
  if (Number.isFinite(seat.cash)) parts.push("pool " + formatBillions(seat.cash) + "b");
  const budget = showFoe ? seat.foeOil : seat.oil;
  // PB-812: the fuel leg is the SEAT's oil stock, so it is printed only where the scenario spends
  // that stock - the same `uses` field the oil readout below is gated on. 1918 and 1942 rewrite the
  // reserve every round (config `resources.fuel.freeEras`), the Economy panel already reads "oil: no
  // oil use in this scenario" for them (dialogs.mjs oilLine, PB-162), and the original's monitor
  // draws no In/Out columns at all for scenario index < 2 (R-15, FUN_3711_031a :30855) - so a lone
  // "fuel 3000" with no Out beside it was the one surface still implying an oil budget there, and it
  // read as a missing figure (PB-792 hand-check, LIVE c95c2e3, 1942 Blue r1 Out=1808).
  // `budget === null` keeps the leg for a seat frame that carries no oil readout at all.
  const spendsOil = !budget || budget.uses !== false;
  if (spendsOil && Number.isFinite(seat.fuel)) parts.push("fuel " + seat.fuel);
  // PB-365: the eras whose reserve is REWRITTEN (config `resources.fuel.freeEras`: 1918 and 1942,
  // read by oilSpec() -> resourceSpec("fuel")) still ship an oil readout - the payload carries it
  // so the warning can name the flow - but the purse must not print in/out/reserve figures for a
  // stock nothing spends. The flag is the server's own oilReadout field (`uses`,
  // resources.mjs:389), never an era name in this file, and `uses === undefined` keeps the figures
  // for a host older than the field.
  if (budget && budget.uses !== false) parts.push(oilText(budget, showFoe === true));
  // Every other resource kind the scenario carries, drawn from the same list the server builds.
  // Fuel is above already; a kind with no held number is left out rather than shown as zero.
  for (const meter of Array.isArray(seat.reserves) ? seat.reserves : []) {
    if (!meter || meter.kind === "fuel") continue;
    if (Number.isFinite(meter.held)) parts.push(meter.kind + " " + meter.held);
  }
  // PB-268: while the peace is on there is no countdown to print — the round is frozen, so
  // "payment in N rounds" would be a counter that can never move. The rate is the truth there.
  const peace = peaceIncomeOf(seat);
  if (peace && peace.paused === true) {
    // PB-655: at the cap the peace pays nothing, so the chip names the pause and no rate.
    parts.push("peace income " + peacePausedText(peace));
  } else if (peace) {
    parts.push(
      "peace income " + formatRate(peace.perSecond) + " a second"
        + (peace.perTick !== null && peace.ticksPerSecond !== null
          ? " (" + peace.perTick + "M a tick, " + peace.ticksPerSecond + " ticks a second)"
          : "")
    );
  } else if (Number.isFinite(seat.payIn)) {
    parts.push("payment in " + seat.payIn + (seat.payIn === 1 ? " round" : " rounds"));
  }
  return parts.join(" · ");
}

// PB-369: the chip's hint names WHICH readout the Alternate Function swaps in, not merely whose
// side it is (Manual p.27). Where the era rewrites the reserve (config `resources.fuel.freeEras`,
// read by oilSpec() -> resourceSpec("fuel")) the purse prints no oil rows at all, so the one thing
// the click can show is the opponent's INCOME - a hint promising "the opponent's oil" there names a
// number that is not on the chip. The decision rides the server's own readout flag, exactly like
// PB-365's figure guard, so a host older than the field (`uses === undefined`) keeps the oil wording.
export function purseHint(budget, showFoe = false) {
  const oil = !(budget && budget.uses === false);
  if (showFoe) {
    return oil
      ? "Alternate Function: the opponent's oil. Click or Ctrl+V to show your own."
      : "Alternate Function: the opponent's income. Click or Ctrl+V to show your own income.";
  }
  return oil
    ? "Click, or press Ctrl+V, for the opponent's oil (Alternate Function)."
    : "Click, or press Ctrl+V, for the opponent's income (Alternate Function).";
}

// PB-180 (PM 8316 §1, option (a)): the strip is the original's main display, not its ledger. It
// carries a summary — your cash in whole billions and income per round, e.g. "116b +1.45b/rd" — and
// the long economy string above (oil in/out, reserves, the payday countdown) belongs in the chip's
// title and the Economy dialogue.
//
// Two rules this function exists to keep:
//   - the balance is always the PLAYER's own cash field. There is no code path here that can print
//     the opponent's balance, which is the one number the original keeps secret (Manual p.27).
//   - the Alternate Function swaps the INCOME leg to the other side's payday, because that is
//     public arithmetic off the board the player can already see; it never swaps the balance.
export function purseSummaryParts(seat, foeIncome = null) {
  const cash = seat ? Number(seat.cash) : NaN;
  // PB-268: at peace the income leg is the TICK, not the round payday. The two are different shapes
  // on purpose - "/rd" would claim a round the cold war never runs - and the rate is the server's
  // `peaceIncome` (peaceRules()), never a number this module owns. The Alternate Function still
  // marks whose leg it is; both seats are paid the same flat tick, so the figure is the same one.
  const peace = peaceIncomeOf(seat);
  if (peace && peace.paused === true) {
    // PB-655: the pool is at the cap, so the income leg carries no rate at all (the cash leg stays).
    return {
      cash: Number.isFinite(cash) ? formatWholeBillions(cash) + "b" : "",
      income: "",
    };
  }
  if (peace) {
    const rate = formatRate(peace.perSecond);
    return {
      cash: Number.isFinite(cash) ? formatWholeBillions(cash) + "b" : "",
      income: rate ? (foeIncome ? " +foe " : " +") + rate + "/s" : "",
    };
  }
  const own = seat && seat.income ? Number(seat.income.amount) : NaN;
  const foe = foeIncome ? Number(foeIncome.amount) : NaN;
  const useFoe = Number.isFinite(foe) && foe > 0;
  const amount = useFoe ? foe : own;
  const income = Number.isFinite(amount) && amount > 0
    ? (useFoe ? " +foe " : " +") + formatBillions(amount) + "b/rd"
    : "";
  return { cash: Number.isFinite(cash) ? formatWholeBillions(cash) + "b" : "", income };
}

export function purseSummary(seat, foeIncome = null) {
  const parts = purseSummaryParts(seat, foeIncome);
  return (parts.cash + parts.income).trim();
}

// A piece at sea is cargo: it cannot fight back, and the first enemy ship that catches it sinks it.
// That is the whole reason an escort matters, and the page should say it out loud.
export function cargoNote(piece) {
  if (!piece || piece.transport !== true) return "";
  return "At sea as a transport: it cannot fight back, and an enemy ship that catches it sinks it.";
}

// PB-170: the page holds the selected piece as an OBJECT taken from the room frame the click
// landed on. A later frame replaces `room.pieces`, so that object stops moving: the board note went
// on saying "Away on a mission: 8 rounds" after the plane was ready again. Re-point the selection at
// the piece of the CURRENT frame by id; no piece under that id means nothing is selected any more.
export function refreshSelection(pieces, selected) {
  if (!selected || selected.id === undefined || selected.id === null) return null;
  const id = String(selected.id);
  const fresh = (Array.isArray(pieces) ? pieces : []).find((piece) => piece && String(piece.id) === id);
  return fresh || null;
}

// An aircraft on a mission is absent for a known number of rounds. Say the number: "inactive" as a
// word costs the player nothing to read and tells them nothing.
export function airNote(piece) {
  if (!piece || piece.kind !== "aircraft") return "";
  const left = Number(piece.inactive);
  if (Number.isFinite(left) && left > 0) {
    return "Away on a mission: " + left + (left === 1 ? " round" : " rounds") + " until it can fly again.";
  }
  // No number here: the mission lengths live in config/game.json's air block, and a page that
  // prints its own copy of them is a second source of truth for a tunable.
  return "Ready to fly. A mission keeps it away for a while — longer for a strike than a patrol.";
}

// The alarm strip: the one sentence a player needs when the enemy is closing on a capital. The
// server sends {name, distance}; nothing here invents a number.
export function alarmText(alarm) {
  if (!alarm) return "";
  const distance = Number(alarm.distance);
  if (!Number.isFinite(distance)) return "";
  const name = alarm.name || "your capital";
  if (distance === 0) return "Enemy troops are on " + name + ".";
  return "Enemy troops " + distance + (distance === 1 ? " cell" : " cells") + " from " + name + ".";
}

// A shop row names the unit and, when the server priced it, the price. A refused row says
// why instead of pretending it can be bought.
export function shopLabel(entry) {
  if (!entry || !entry.kind) return "";
  const label = unitLabel(entry.kind);
  if (entry.refused) return label + " - " + entry.refused;
  return Number.isFinite(entry.price) ? label + " " + formatBillions(entry.price) + "b" : label;
}

export function shopDisabled(entry, cash) {
  if (!entry) return true;
  if (entry.refused) return true;
  if (!Number.isFinite(cash) || !Number.isFinite(entry.price)) return false;
  return cash < entry.price;
}

// The order the page sends for a purchase. The server re-checks the site and the pool; this
// only carries the player's intent.
export function buyMessage(kind, target) {
  const at = cell(target);
  if (!kind || !at) return null;
  return { op: "buy", kind: String(kind), x: at.x, y: at.y };
}

// The one line the board note carries while a destination is hovered.
export function previewLine(preview) {
  if (!preview) return "";
  if (preview.error) return refusalText({ error: preview.error });
  const rounds = Math.max(0, Math.trunc(Number(preview.rounds) || 0));
  if (rounds === 0) return "Already on that cell.";
  return "Route: " + roundsText(rounds) + ". Click to send the order.";
}

// PB-177: the one sentence both doors hand the player when a bombing run is armed. The radius is the
// briefing's own number, read here so the Kit door and the Air panel cannot print two different
// circles (the Air panel carried it and the Kit door did not, which is how the two doors drifted).
export function bombArmText(radius) {
  const cells = Number(radius) > 0 ? Math.trunc(Number(radius)) : "?";
  return "Bomb: pick an empty enemy city, base, oil field or capital inside the restricted air radius ("
    + cells + " cells).";
}

// PB-177: the identity of one hovered destination. A route reply only speaks for the cell it was
// asked about, and never for a cell that has since been refused - the page keys both the offer and
// the refusal off this one string so a late reply cannot put "Click to send the order." back over an
// order the server has already answered.
export function hoverOfferKey(pieceId, cell) {
  if (pieceId === undefined || pieceId === null || !cell) return "";
  return String(pieceId) + ":" + Number(cell.x) + "," + Number(cell.y);
}

export function hoverOffersOrder(key, refusedKey) {
  return Boolean(key) && key !== refusedKey;
}

// PB-272: the route a hover draws, from the room's own `routes` map. Own units carry their full path
// there and a visible enemy carries the server's slice (`web/server/view.mjs:105`, `config/game.json:436` = 3), so
// this helper never caps anything — there is no cap in the client to remove, and that is the property
// the card preserves. An empty array is the tombstone `web/server/lobby.mjs:270` writes for a vanished piece, so
// `[]` draws nothing, exactly like a key that was never there.
export function hoverRoute(piece, routes) {
  if (!piece || !routes || typeof routes !== "object") return null;
  const steps = routes[String(piece.id)];
  if (!Array.isArray(steps) || !steps.length) return null;
  const from = { x: Number(piece.x), y: Number(piece.y) };
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y)) return null;
  const path = [];
  for (const step of steps) {
    if (!step) continue;
    const x = Number(step.x);
    const y = Number(step.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    path.push({ x, y });
  }
  if (!path.length) return null;
  return { from, to: path[path.length - 1], path };
}

// PB-846: the destination a hover draws when the piece carries NO route on the wire — the peacetime
// arm of Show Destinations (manual p.21: "press Show Destinations or hold the cursor over the unit
// in question"). `destination` is the owner-only starting-destination slice (view.mjs:451, set by
// move.mjs's setStartingDestination), so this can only answer for one of your OWN units, and the
// line it draws is the intent: one segment from the unit to the cell it was sent to. At war the
// same unit's walked `path` rides `room.routes` and hoverRoute answers first; this is the fallback,
// never a second line on the same unit. Same {from, to, path} shape hoverRoute returns, so
// paintPreview draws it unchanged. A cleared destination, a foreign piece, or a unit with neither
// gets null — every reader sees the same owner-only gate the wire already enforces.
export function hoverDestination(piece) {
  if (!piece || !piece.destination) return null;
  const from = { x: Number(piece.x), y: Number(piece.y) };
  const to = { x: Number(piece.destination.x), y: Number(piece.destination.y) };
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y)) return null;
  if (!Number.isFinite(to.x) || !Number.isFinite(to.y)) return null;
  return { from, to, path: [to] };
}

// The two sentences that say a piece is selected. They live here, next to PICK_HINT, because the
// toast and the board note used to disagree: after a selection the toast still read "Select one of
// your pieces" while the note named a route (PB-053). One helper per surface, one phrase naming the
// unit, and a test reads both after select, reselect, clear and order.
export function selectionToast(piece) {
  if (!piece) return "";
  return unitLabel(piece.kind) + " selected. Pick a destination.";
}

export function selectionNote(piece) {
  if (!piece) return "";
  return unitLabel(piece.kind) + " selected — hover a destination to see the route.";
}

// PB-163: clicking a city outside Buy mode names it and says whether it can produce yet. The note
// lives here - beside the other one-line board sentences - so the wording is a pure function the
// suite can read, not a string buried in a click handler.
//
// Readiness is the server's own field: `site.readyRound` is the first round the site may produce
// again (readiness.mjs), so a site with no field, or one whose round has passed, is ready. The page
// never recomputes the pooled arithmetic; it only reads the round the server wrote.
const SITE_KINDS = Object.freeze({
  capital: "capital",
  city: "city",
  base: "base",
  facility: "oil field",
  oilfield: "oil field",
  well: "oil field",
  dock: "dock",
  docks: "dock",
});
// Cities, capitals and bases produce; an oil field and a dock take no readiness timer.
const PRODUCING = new Set(["city", "capital", "base"]);

// The manual's word for a site (PB-364). The server sends it on every site record (`siteKind`,
// resolved in server/sitetype.mjs from the era table's subtype), and that field is what the page
// reads: the asset list's `kind` disagrees with the subtype on 14 of 84 sites at 1986, so a type-3
// base drawn as a `city` read "city" to the player while it paid nothing (Sevastopol, PB-360).
//
// The subtype fallback below is for fixtures that predate the field (and for a client older than
// the host it talks to); it is the same mapping the server applies, and the node test pins both
// paths so a fixture cannot smuggle the old word back in.
const SITE_SUBTYPE_KINDS = Object.freeze({ 1: "capital", 2: "capital", 3: "base", 4: "city", 5: "oil field" });

function siteKindLabel(site) {
  // PB-546: a levelled site is `siteKind: ""` AND `type: 0` - the cleared byte. The empty label
  // alone is not a marker: world.json's drawn wells carry "" honestly (PB-385) and keep their kind
  // word. Falling through on the ruin would print "City" over ground the player just nuked.
  if (site && site.siteKind === "" && site.type === 0) return "site";
  const served = String((site && site.siteKind) || "").toLowerCase();
  if (served === "oil") return "oil field";
  if (SITE_KINDS[served]) return SITE_KINDS[served];
  const type = Number(site && site.type);
  if (Number.isInteger(type) && SITE_SUBTYPE_KINDS[type]) return SITE_SUBTYPE_KINDS[type];
  const kind = String((site && site.kind) || "").toLowerCase();
  return SITE_KINDS[kind] || "site";
}

// The production timer belongs to the site's SUBTYPE, the same reader the label uses: a type-3 base
// carries one and a type-5 oil field does not, whatever the asset list called them.
function siteProduces(site) {
  // PB-546: the same rule as the label - a cleared ruin (siteKind "" AND type 0) has no production
  // timer; an honest empty label on a drawn well keeps the old fallback.
  if (site && site.siteKind === "" && site.type === 0) return false;
  const served = String((site && site.siteKind) || "").toLowerCase();
  if (served) return PRODUCING.has(served);
  const type = Number(site && site.type);
  if (Number.isInteger(type)) return type === 1 || type === 2 || type === 3 || type === 4;
  const kind = String((site && site.kind) || "").toLowerCase();
  return PRODUCING.has(kind);
}

function siteOwnerLabel(site) {
  const owner = String((site && site.owner) || "").toLowerCase();
  if (owner === "blue") return "blue";
  if (owner === "red") return "red";
  return "unheld";
}

// The site whose cell the click landed on. A city is one map cell in the site table; the drawn blob
// around it belongs to the same site, so the record's own (x,y) is the match the page can trust.
export function siteAtCell(sites, cell) {
  if (!Array.isArray(sites) || !cell) return null;
  const x = Number(cell.x);
  const y = Number(cell.y);
  return sites.find((site) => site && Number(site.x) === x && Number(site.y) === y) || null;
}

// PB-175: the site a click on a PIECE's own cell is standing on. At the world fit a badge is wider
// than its cell, so a garrisoned city could never be inspected: every click on it resolved to the
// piece (PB-163's site line only ran when nothing was selected). The page cycles instead - the first
// click selects the unit, a second click on the same cell asks this function what the piece stands
// on. The cell test is the piece's own cell (wrapped, so a world seam is not a miss), never the
// badge box: a click a cell away is still a move order (PB-146).
export function siteUnderPiece(sites, piece, cell, boardW) {
  if (!piece || !cell) return null;
  const width = Number(boardW) || 320;
  if (wrapX(Number(piece.x), width) !== Number(cell.x)) return null;
  if (Number(piece.y) !== Number(cell.y)) return null;
  return siteAtCell(sites, cell);
}

export function siteInspectText(site, round) {
  if (!site) return "";
  const name = String(site.name || "A site");
  // PB-515: the inspect line takes the same fold as the hover (PB-510). The archive's own oil
  // sentence already says the kind - "An oilfield in S Africa" - so printing "— oil field" after it
  // says the noun twice. Only a LEADING match counts, so "Mexico City" keeps its city tag and a
  // placeholder ("Site") keeps the kind. This is the same predicate, not a second one: the two
  // surfaces cannot drift apart again.
  const kind = siteKindLabel(site);
  const head = name + (labelSaysKind(name, kind) ? "" : " — " + kind) + ", " + siteOwnerLabel(site) + ".";
  if (!siteProduces(site)) {
    return head + " No production timer.";
  }
  const now = Number.isFinite(Number(round)) ? Math.floor(Number(round)) : 0;
  const at = Number(site.readyRound);
  if (!(Number.isFinite(at) && at > now)) {
    return head + " Ready.";
  }
  const rounds = Math.floor(at) - now;
  return head + " Unready — ready at round " + Math.floor(at) + " (" + roundsText(rounds) + ").";
}

// PB-375 (manual L485: "Monitor Two automatically displays the national flag for any city, base or
// oil field over which the cursor is held"). A flag is art this port does not have, so the line is
// TEXT instead - a PORT DECISION, and the one place the name can come from is the server's own
// country table (`room.countries`, indexed by country_id), never a page-side guess.
//
// The holder is said from the seat's chair - you / enemy / neutral - because that is the question
// a player holding a pointer is asking. A cell with no site, a water or wasteland site, and a unit
// standing alone all answer "" : the unit hover has its own line and must not be shadowed.
const HOVER_SITE_KINDS = new Set(["city", "capital", "base", "oil field", "dock"]);

// PB-510: does the label already say the kind? "Oil field" says "oil field"; the exe's own oil
// sentence, "An oilfield in S Africa", says it too - the article and the space are typography,
// not a second noun. Only a LEADING match counts, so "Mexico City" keeps its city tag.
function kindWords(text) {
  return String(text || "").toLowerCase().replace(/[^a-z]/g, "");
}

function labelSaysKind(label, kind) {
  const want = kindWords(kind);
  if (!want) return false;
  const said = kindWords(label);
  return said === want || said.startsWith(want) || said.startsWith("a" + want) || said.startsWith("an" + want);
}

export function siteHoverLine(site, seat, names) {
  if (!site) return "";
  const kind = siteKindLabel(site);
  if (!HOVER_SITE_KINDS.has(kind)) return "";
  const name = String(site.name || "").trim();
  // A facility has no printed name in the archive's own table; the bake writes `site_64` there as an
  // id, not a name. Reading that out to a player would be the port inventing a label, so a
  // placeholder falls back to the kind's word - "Oil field" is what manual L485 calls the cell.
  const placeholder = /^site_?\d+$/i.test(name);
  const label = (name && !placeholder) ? name : (kind === "oil field" ? "Oil field" : "Site");
  const id = Number(site.country_id);
  const named = names && Number.isInteger(id)
    ? (Array.isArray(names) ? names[id] : names[String(id)])
    : null;
  const nation = typeof named === "string" && named ? named : null;
  const owner = String(site.owner || "").toLowerCase();
  const mine = String(seat || "").toLowerCase();
  const held = owner === "blue" || owner === "red";
  const who = !held ? "neutral" : (mine === "blue" || mine === "red") ? (owner === mine ? "you" : "enemy") : owner;
  // The kind is dropped when the label ALREADY SAYS the kind ("Oil field — China — neutral"), so
  // one site cannot say the same word twice on a line the player has to read at a glance. PB-510:
  // since PB-503 an oil field's label is the exe's own sentence, "An oilfield in S Africa", which
  // is not literally "oil field" and so used to append the tag and repeat the noun. Compare the
  // words, not the spacing: a label that contains the kind's letters in order is the kind's word.
  const parts = [label];
  if (!labelSaysKind(label, kind)) parts.push(kind);
  if (nation) parts.push(nation);
  parts.push(who);
  return parts.join(" — ");
}
