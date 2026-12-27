// Match drawing. Pure helpers over the /api/board payload and the room view the
// socket sends; no DOM at import time, so the node harness can drive every
// function with a recording 2d context.
//
// Everything drawn here is derived from cell ids and piece positions: no image
// bytes, no original art, no fetch. Colors come from paint.mjs where they exist
// so the grid and the schematic keep one palette.

import { colorForTerrain, paintBoard, PALETTE, SCHEMATIC, EXTRACT_MISSING } from "./paint.mjs";
import { DEFAULT_THEME, terrainInk, themeById } from "./themes.mjs";
import { textBitmap } from "./font.mjs";
import { SCAN, drawnPieces } from "./scan.mjs";
import {
  BADGE_INTERIOR, BADGE_MIN_PX, BADGE_SIDE, BADGE_UNIT, badgeForPiece, badgeGroups,
  badgePx, badgeState, framePolygon, rimPolygon, selectedRing, showsEntrench, strengthBand,
} from "./badges.mjs";

export const BOARD_W = 320;
export const BOARD_H = 136;

// Outlines only: a piece's fill is its side color.
//
// What the original drew for a unit on the map, and what this page draws now, are two different
// answers (T-014):
//
// The original (docs/chq-reference/chq_0021.png, a 640x400 capture of the 320x200 screen) drew every
// unit as the same 6x6 screen-pixel / 3x3 cell block in the side's dark colour with one light centre
// pixel. Types were told apart in its panels, never on the map. That measurement is kept here as the
// record of the fidelity target, not as a fallback: the block is exactly the "dotted clusters at
// full-map zoom" that T-014 exists to remove.
export const PIECE_MARKER = Object.freeze({
  size: 3,
  body: Object.freeze({ blue: "#0000aa", red: "#aa0000" }),
  centre: "#ffffff",
});

// The nine cells of a marker, with the centre one carrying the light pixel. X wraps, so a unit in
// the seam column draws three cells, not two. Nothing paints this any more; it stays because it is
// the measured description of the original's board and the seam rule it proves is still the rule.
export function markerCells(x, y, side, boardW = BOARD_W) {
  const half = (PIECE_MARKER.size - 1) / 2;
  const body = PIECE_MARKER.body[side] || PIECE_MARKER.body.blue;
  const cells = [];
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      const centre = dx === 0 && dy === 0;
      cells.push({
        dx,
        dy,
        x: ((((Number(x) + dx) % boardW) + boardW) % boardW),
        y: Number(y) + dy,
        colour: centre ? PIECE_MARKER.centre : body,
        centre,
      });
    }
  }
  return cells;
}

export const PIECE_INK = Object.freeze({
  own: "#f2f7ff",
  enemy: "#050b14",
});

// The two seats are fixed in the archive. They are also the schematic fallback,
// so a hosted build with no extract still has capitals to label.
const CAPITAL_SEATS = Object.freeze({
  blue: Object.freeze({ name: "Washington", x: 79, y: 44 }),
  red: Object.freeze({ name: "Moscow", x: 183, y: 25 }),
});

// Every terrain a player actually sees, not only the four that carry a marker: green ground used to
// appear on the board with no legend entry at all, which reads as "somebody's territory" when it is
// just plain.
const LEGEND_TERRAIN = Object.freeze([
  "ocean", "shallows", "plain", "forest", "desert", "mountain", "polar", "city", "capital",
]);

// ---- maths -----------------------------------------------------------------

// X wraps, Y does not.
export function wrapX(x, width = BOARD_W) {
  const w = Math.max(1, Math.floor(Number(width) || BOARD_W));
  const n = Math.trunc(Number(x) || 0);
  return ((n % w) + w) % w;
}

// Shortest signed step from one column to another across the seam. 319 -> 0 is
// +1, not -319.
export function wrapDelta(fromX, toX, width = BOARD_W) {
  const w = Math.max(1, Math.floor(Number(width) || BOARD_W));
  const span = w / 2;
  let d = wrapX(Number(toX) - Number(fromX), w);
  if (d > span) d -= w;
  if (d < -span) d += w;
  return d;
}

// Whole cells only: a 320x136 board drawn at scale 2 is exact. A viewport too
// small for one cell still gets scale 1 and stays readable enough to see.
export function fitViewport(availW, availH, boardW = BOARD_W, boardH = BOARD_H, maxScale = 4) {
  const bw = Math.max(1, Math.floor(Number(boardW) || BOARD_W));
  const bh = Math.max(1, Math.floor(Number(boardH) || BOARD_H));
  const aw = Math.max(1, Math.floor(Number(availW) || bw));
  const ah = Math.max(1, Math.floor(Number(availH) || bh));
  const cap = Math.max(1, Math.floor(Number(maxScale) || 1));
  const raw = Math.min(aw / bw, ah / bh);
  const scale = Math.max(1, Math.min(cap, Math.floor(raw) || 1));
  return {
    scale,
    left: Math.floor((aw - bw * scale) / 2),
    top: Math.floor((ah - bh * scale) / 2),
    viewW: aw,
    viewH: ah,
    boardW: bw,
    boardH: bh,
  };
}

// The camera that shows the whole world, exactly as the painter draws it. `Fit` - key 0, the Fit
// button and a viewport the player never touched - all end here, so there is one expression for
// "the whole world at this canvas" instead of three copies that can drift. This is PB-280's Fit
// expression carried into one place: NO floor and NO rounding beyond the MIN_ZOOM clamp, because a
// refactor of three copies must not become a tuning change (PM 9810 §3 on frodo 9808 §6). The
// fractional-dpr case is unreachable today (`fitViewport` already floors at render.mjs:108), but a
// floor here would be a behaviour decision, and that is its own card if anyone wants it.
export function fitCamera(fit) {
  const scale = Math.max(MIN_ZOOM, Number(fit.scale) || MIN_ZOOM);
  return { ...fit, scale, minScale: Math.max(MIN_ZOOM, scale) };
}

// A box of cells drawn as large as a viewport allows, centred on a cell. PB-281's rule, single
// sourced: a stored zoom is honoured unless the box no longer fits the window, in which case it
// drops to the largest zoom that does, and never below the camera's floor (PB-067). Both the macro
// recall (macros.mjs cameraForMacro) and PB-289's kept camera go through here, so "the largest that
// fits" cannot mean two different numbers in two places.
//
// The box was stored rounded to 1/1000 cell (captureMacro's round3), so a window that exactly filled
// the canvas can divide to 17.9997 - 408 / 22.667 at zoom 18 - and floor one step short. Give the
// fit test a hair under one device pixel of slack.
export const FIT_SLACK_PX = 0.75;

export function boxCamera(box, view) {
  const v = view || {};
  if (!box) return null;
  const minScale = clampZoom(Number.isFinite(Number(v.minScale)) ? Number(v.minScale) : 1, 1);
  const viewW = Math.max(1, Number.isFinite(Number(v.viewW)) ? Number(v.viewW) : 1);
  const viewH = Math.max(1, Number.isFinite(Number(v.viewH)) ? Number(v.viewH) : 1);
  const w = Math.max(1, Number.isFinite(Number(box.w)) ? Number(box.w) : 1);
  const h = Math.max(1, Number.isFinite(Number(box.h)) ? Number(box.h) : 1);
  const fits = Math.max(1, Math.floor(Math.min((viewW + FIT_SLACK_PX) / w, (viewH + FIT_SLACK_PX) / h) + 1e-9));
  // A preset carries no zoom of its own: it is a box, so it opens as large as this window can show
  // it. A stored camera keeps the zoom it had unless the box no longer fits.
  const stored = Number(box.scale);
  const want = Number.isFinite(stored) && stored > 0 ? Math.min(Math.max(1, Math.round(stored)), fits) : fits;
  const scale = clampZoom(want, minScale);
  return {
    ...v,
    scale,
    left: Math.round(viewW / 2 - (Number.isFinite(Number(box.cx)) ? Number(box.cx) : (viewW / 2) / scale) * scale),
    top: Math.round(viewH / 2 - (Number.isFinite(Number(box.cy)) ? Number(box.cy) : (viewH / 2) / scale) * scale),
  };
}

// PB-280: a canvas that changes shape keeps the camera the player set up - the centre cell first,
// then the zoom, floored by the new whole-world fit. The centre cell is the INVERSE of cellToPixel
// (pixel = left + cell * scale, so the cell under the middle pixel is (viewW / 2 - left) / scale,
// not (viewW / 2 + left) / scale). This is the sizeCanvas branch that shipped with PB-280 and its
// leg pins it: a band row arriving, or a panel taking height, must not move the camera even when the
// new canvas cannot show the whole span. See keepSpanCamera for the window-resize rule.
export function keepCamera(old, fit) {
  if (!old || !Number.isFinite(Number(old.scale)) || !Number(old.scale)) return fitCamera(fit);
  const scale = Number(old.scale);
  const midX = (old.viewW / 2 - old.left) / scale;
  const midY = (old.viewH / 2 - old.top) / scale;
  const kept = Math.max(fit.scale, MIN_ZOOM, Math.min(KEEP_ZOOM_CEILING, Math.floor(scale)));
  const camera = { ...fit, scale: kept };
  camera.minScale = Math.max(MIN_ZOOM, fit.scale);
  camera.left = Math.round(fit.viewW / 2 - midX * camera.scale);
  camera.top = Math.round(fit.viewH / 2 - midY * camera.scale);
  return camera;
}

// PB-289: a WINDOW resize is the player changing how much world they can see, so it keeps the view
// they had - the centre cell AND the cell span - and that means the zoom can drop to PB-281's "largest
// that fits" when the new window is smaller. It is the same boxCamera a macro recall uses, so a
// resize and a recall cannot disagree about the number. Deliberately NOT wired into sizeCanvas: a
// stage change is the app re-laying out the same window, which is PB-280's crop, and its leg pins it.
export function keepSpanCamera(old, fit) {
  if (!old || !Number.isFinite(Number(old.scale)) || !Number(old.scale)) return fitCamera(fit);
  const scale = Number(old.scale);
  return boxCamera({
    cx: (old.viewW / 2 - old.left) / scale,
    cy: (old.viewH / 2 - old.top) / scale,
    w: old.viewW / scale,
    h: old.viewH / scale,
    scale,
  }, { ...fit, minScale: Math.max(MIN_ZOOM, fit.scale) });
}

// Normalizes a partially built view. Only the fields the painter reads are kept.
export function makeView(partial = {}, board = null) {
  const boardW = Math.max(1, Math.floor(Number(partial.boardW ?? board?.width) || BOARD_W));
  const boardH = Math.max(1, Math.floor(Number(partial.boardH ?? board?.height) || BOARD_H));
  const scale = Math.max(1, Math.floor(Number(partial.scale) || 1));
  const viewW = Math.max(1, Math.floor(Number(partial.viewW) || boardW * scale));
  const viewH = Math.max(1, Math.floor(Number(partial.viewH) || boardH * scale));
  const left = Number.isFinite(Number(partial.left)) ? Math.trunc(Number(partial.left)) : 0;
  const top = Number.isFinite(Number(partial.top)) ? Math.trunc(Number(partial.top)) : 0;
  return { scale, left, top, viewW, viewH, boardW, boardH };
}

// Cell (column, row) -> pixel at the cell's center. The seam is not special:
// callers pass a wrapped column via wrapX.
export function cellToPixel(x, y, view) {
  const v = view || makeView({ scale: 1 });
  return {
    x: v.left + (Number(x) + 0.5) * v.scale,
    y: v.top + (Number(y) + 0.5) * v.scale,
  };
}

// Pixel -> nearest cell, used for hit testing and for framing a piece.
export function pixelToCell(px, py, view) {
  const v = view || makeView({ scale: 1 });
  return {
    x: wrapX(Math.floor((Number(px) - v.left) / v.scale), v.boardW),
    y: Math.max(0, Math.min(v.boardH - 1, Math.floor((Number(py) - v.top) / v.scale))),
  };
}

// Columns of the world that touch the viewport, in world coordinates (may run
// past either edge of the board; wrapX maps them onto real cells).
export function visibleColumns(view) {
  const v = view;
  return {
    first: Math.floor(-v.left / v.scale),
    last: Math.ceil((v.viewW - v.left) / v.scale) - 1,
  };
}

export function visibleRows(view) {
  const v = view;
  return {
    first: Math.max(0, Math.floor(-v.top / v.scale)),
    last: Math.min(v.boardH - 1, Math.ceil((v.viewH - v.top) / v.scale) - 1),
  };
}

// Left edge that centers focusX, wrapped. Can be negative; the painter repeats
// the board at every multiple of its pixel width, so the seam fills in.
export function focusLeft(focusX, view) {
  const v = view;
  return v.viewW / 2 - (wrapX(focusX, v.boardW) + 0.5) * v.scale;
}

// One left edge per copy of the board that overlaps [0, viewW).
export function tileLefts(left, boardPixelWidth, viewWidth) {
  const step = Math.max(1, Math.floor(Number(boardPixelWidth) || 1));
  const width = Math.max(1, Math.floor(Number(viewWidth) || 1));
  const out = [];
  const kMin = Math.ceil((-left - step) / step) - 1;
  const kMax = Math.ceil((width - left) / step) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const tile = left + k * step;
    if (tile >= width || tile + step <= 0) continue;
    out.push(tile);
  }
  return out.sort((a, b) => a - b);
}


// ---- fog and camera ---------------------------------------------------------------------

// What a seat can see, as a cell table: 1 where one of its own pieces has line of sight.
// PB-762: the server ships each own piece its own radius in squared cells (`sightR2`, the exe's
// 0x195b column), so a cell is lit when the wrapped squared distance is <= that radius - a DISC, not
// the old square. A piece with no `sightR2` (an aircraft: the table has no air lane) keeps the
// scalar Chebyshev `sight`, which is exactly the stand-in the server applies for a plane.
export function sightTable(board, pieces, sight) {
  const width = Math.max(1, Number(board && board.width) || BOARD_W);
  const height = Math.max(1, Number(board && board.height) || BOARD_H);
  const table = new Uint8Array(width * height);
  const fallback = Math.max(0, Math.floor(Number(sight) || 0));
  for (const piece of Array.isArray(pieces) ? pieces : []) {
    if (!piece || !Number.isFinite(Number(piece.x)) || !Number.isFinite(Number(piece.y))) continue;
    const px = wrapX(piece.x, width);
    const py = Number(piece.y);
    const r2 = piece.sightR2 === null || piece.sightR2 === undefined ? NaN : Number(piece.sightR2);
    if (Number.isFinite(r2) && r2 >= 0) {
      const reach = Math.floor(Math.sqrt(r2));
      for (let dy = -reach; dy <= reach; dy++) {
        const y = py + dy;
        if (y < 0 || y >= height) continue;
        for (let dx = -reach; dx <= reach; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          const x = wrapX(px + dx, width);
          table[y * width + x] = 1;
        }
      }
      continue;
    }
    for (let dy = -fallback; dy <= fallback; dy++) {
      const y = py + dy;
      if (y < 0 || y >= height) continue;
      for (let dx = -fallback; dx <= fallback; dx++) {
        const x = wrapX(px + dx, width);
        table[y * width + x] = 1;
      }
    }
  }
  return table;
}

// Memory: what has ever been in sight. Unknown ground is drawn darker than ground the seat has
// looked at before and since lost, which is the difference the sight rule is supposed to teach.
export function rememberSeen(seen, lit) {
  const into = seen && seen.length === lit.length ? seen : new Uint8Array(lit.length);
  for (let i = 0; i < lit.length; i++) if (lit[i]) into[i] = 1;
  return into;
}

// Fog is memory, not a shutter: unknown ground keeps the world's silhouette so the player can
// plan toward it, and remembered ground keeps more. At 0.82 the map was a black rectangle.
export const FOG_REMEMBERED = "rgba(6, 12, 22, 0.28)";
export const FOG_UNKNOWN = "rgba(6, 12, 22, 0.55)";

export function paintFog(ctx, view, lit, seen) {
  if (!lit || lit.length === 0) return 0;
  const cols = visibleColumns(view);
  const rows = visibleRows(view);
  if (view.boardW * view.scale <= view.viewW) {
    cols.first = 0;
    cols.last = view.boardW - 1;
  }
  let drawn = 0;
  for (let y = rows.first; y <= rows.last; y++) {
    const row = y * view.boardW;
    for (let sx = cols.first; sx <= cols.last; sx++) {
      const index = row + wrapX(sx, view.boardW);
      if (lit[index]) continue;
      const known = seen && seen[index];
      ctx.fillStyle = known ? FOG_REMEMBERED : FOG_UNKNOWN;
      ctx.fillRect(view.left + sx * view.scale, view.top + y * view.scale, view.scale, view.scale);
      drawn++;
    }
  }
  return drawn;
}

// The sight ring of the selected piece: the shape of the rule, drawn as an outline so it is visible
// rather than implied. PB-762: a piece whose radius is in dist2 (`sightR2`) gets the DISC that
// radius means; a piece with no radius (an aircraft) keeps the old Chebyshev box at `sight`.
export function paintSightRing(ctx, cell, view, sight, color, r2) {
  if (!cell || !view) return null;
  const squared = r2 === null || r2 === undefined ? NaN : Number(r2);
  const scale = view.scale;
  ctx.strokeStyle = color || "rgba(242, 247, 255, 0.28)";
  ctx.lineWidth = 1;
  if (Number.isFinite(squared) && squared > 0) {
    const cx = view.left + (wrapX(cell.x, view.boardW) + 0.5) * scale;
    const cy = view.top + (Number(cell.y) + 0.5) * scale;
    const radius = Math.sqrt(squared) * scale;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    return { left: cx - radius, top: cy - radius, size: radius * 2, radius };
  }
  const reach = Math.max(0, Math.floor(Number(sight) || 0));
  if (reach === 0) return null;
  const left = view.left + (wrapX(cell.x, view.boardW) - reach) * scale;
  const top = view.top + (cell.y - reach) * scale;
  const size = (reach * 2 + 1) * scale;
  ctx.strokeRect(left + 0.5, top + 0.5, size, size);
  return { left, top, size };
}

// ---- camera -----------------------------------------------------------------------------
//
// The board is 320x136; at 2x a piece is four pixels. The camera is whole-cell zoom plus a
// pan, and the pan is unbounded in X because the painter tiles the board across the seam.
// The floor is 1, not 2: the whole earth has to fit on a short canvas, and a 320x136 board in a
// 270-pixel-tall window fits only at 1x. Legibility is what the zoom-in is for.
export const MIN_ZOOM = 1;
// Device pixels, not CSS pixels: the canvas is sized at the device pixel ratio, so a cell is
// crisp only if the zoom is expressed in the same units. 32 device px is 16 CSS px on a retina
// screen and 32 on a plain one.
export const MAX_ZOOM = 32;
// The ceiling a KEPT (PB-280) camera is clamped to when the canvas changes shape: the literal
// sizeCanvas has always used, carried here unchanged so moving that expression is a refactor.
export const KEEP_ZOOM_CEILING = 64;

// `floor` is the lowest zoom this camera may take. The page passes the whole-world fit, because a
// camera that will not go below what fits cannot leave the map small in a field of black (PB-067)
// and cannot strand the '+' key at a floor it is already on (PB-066). Without a floor the camera
// keeps the old one-pixel minimum, which is what the tests of the fit itself measure.
export function clampZoom(scale, floor = MIN_ZOOM) {
  const low = Math.max(MIN_ZOOM, Math.round(Number(floor) || MIN_ZOOM));
  const zoom = Math.round(Number(scale) || low);
  return Math.max(low, Math.min(MAX_ZOOM, zoom));
}

// Centre a cell in the viewport. `left` may be negative: the seam is handled by tiling.
export function centerOn(cell, view) {
  const scale = clampZoom(view.scale);
  const cx = wrapX(cell.x, view.boardW);
  const cy = Math.max(0, Math.min(view.boardH - 1, Number(cell.y)));
  return {
    ...view,
    scale,
    left: Math.round(view.viewW / 2 - (cx + 0.5) * scale),
    top: Math.round(view.viewH / 2 - (cy + 0.5) * scale),
  };
}

export function panBy(view, dx, dy) {
  return { ...view, left: Math.round(Number(view.left || 0) + Number(dx || 0)), top: Math.round(Number(view.top || 0) + Number(dy || 0)) };
}

// Re-anchor a camera at a new scale so the world point under (screenX, screenY) stays there.
function reanchor(view, next, screenX, screenY) {
  const ax = Number(screenX);
  const ay = Number(screenY);
  const worldX = (ax - view.left) / view.scale;
  const worldY = (ay - view.top) / view.scale;
  return {
    ...view,
    scale: next,
    left: Math.round(ax - worldX * next),
    top: Math.round(ay - worldY * next),
  };
}

// A discrete key press is ONE whole cell of zoom, not a factor that may round back onto the scale
// it started from. A 1.4x factor off a one-pixel cell rounds to one pixel, which is how '+' became a
// dead key at the fit (PB-066); a fallback that only fires when the factor happens to round the same
// is still a clamp, not a step. `direction` is +1 for '+' and -1 for '-'; a press at the floor or
// the ceiling is a hold, never a jump. The factor path (zoomAt) stays for the wheel, where a
// proportional step is what the player asked for.
export function zoomStepBy(view, direction, screenX, screenY) {
  const dir = Math.sign(Number(direction) || 0);
  if (!dir) return view;
  const next = clampZoom(view.scale + dir, view.minScale);
  if (next === view.scale) return view;
  return reanchor(view, next, screenX, screenY);
}

// Zoom about a screen point, so the cell under the cursor stays under the cursor.
export function zoomAt(view, factor, screenX, screenY) {
  const f = Number(factor || 1);
  let next = clampZoom(view.scale * f, view.minScale);
  // A 1.4x step off a one-pixel cell rounds back to the same pixel, which is how '+' became a dead
  // key at the minimum zoom (PB-066). A step that would not move the zoom moves one whole cell in
  // the direction asked for; the floor and the ceiling are holds.
  if (next === view.scale && f !== 1) {
    const floor = Math.max(MIN_ZOOM, Math.round(Number(view.minScale) || MIN_ZOOM));
    // Either sign can round back onto the current scale, and the two factors on the same wheel
    // collapse at different scales: 1.25 off 1 px rounds to 1, 0.8 off 2 px rounds to 2. A
    // collapsed proportional step moves one whole cell in the direction asked for, which is the
    // zoomStepBy rule; the floor and the ceiling stay holds.
    const dir = f > 1 ? 1 : -1;
    next = clampZoom(view.scale + dir, floor);
  }
  if (next === view.scale) return view;
  return reanchor(view, next, screenX, screenY);
}

// ---- palette ---------------------------------------------------------------

// Terrain name -> color, exactly the painter's table. Unknown names stay null.
export function paletteFor(name) {
  return colorForTerrain(name);
}

export function sideColor(side) {
  return String(side) === "red" ? SCHEMATIC.red : SCHEMATIC.blue;
}

export function pieceColor(piece) {
  return sideColor(piece && piece.side);
}

// Sea is a disc, aircraft a triangle, everything else a square. A land piece in the water is a
// transport, and it draws as a ring: cargo, not a warship.
export function pieceShape(piece) {
  if (piece && piece.kind === "aircraft") return "triangle";
  if (piece && piece.transport === true) return "ring";
  if (piece && piece.domain === "sea") return "circle";
  return "square";
}

// A capital nobody holds draws in ink, not in a side's colour: the original lets a neutral capital
// block both sides, and painting it blue or red would claim a holder that does not exist.
export const CAPITAL_NEUTRAL = "#cfcfcf";

// The capitals the page must label. The room is the authority: the match's site records carry the
// era's own capital rows (type 1/2, with the owner the win check reads), so 1918 labels London,
// Berlin and Paris - never the two fixed seats. The board payload's capitals are fixed seats with
// no era in them, so they are the fallback for a page with no room yet (PB-022).
export function capitalMarkers(board, room, era) {
  const sites = Array.isArray(room && room.sites) ? room.sites : [];
  const eraRows = sites.filter((site) => site && (Number(site.type) === 1 || Number(site.type) === 2));
  // PB-502: the concealed era's board is generated, so its capitals DO carry type 1/2 on the seat's
  // own rows - and only the rows that seat may see. That makes the rows a worse authority than
  // `room.capitals` there: a found enemy capital is revealed by `capitalVisible` (PB-490) before its
  // site row is swept, so the row set would drop the marker again. In the concealed era the seat's
  // capitals map is the answer; the rows still serve every file era, and the map is the fallback for
  // a page with no room (PB-073/PB-022).
  const seatedMap = room && room.capitals && typeof room.capitals === "object" ? room.capitals : null;
  const concealedSeat = String((room && room.era) || "") === "9999" && Boolean(seatedMap);
  if (eraRows.length && !concealedSeat) {
    return eraRows.map((site) => ({
      side: site.owner === "red" ? "red" : site.owner === "blue" ? "blue" : null,
      name: String(site.name),
      x: Number(site.x),
      y: Number(site.y),
      color: site.owner === "red" || site.owner === "blue" ? sideColor(site.owner) : CAPITAL_NEUTRAL,
    }));
  }
  // Rolled and concealed eras carry no type-1/2 capital rows, so the set falls through to a
  // capitals map. Which map matters: `room.capitals` is what forSeat sent, and it OMITS a
  // capital the seat may not see (era 9999 hides the enemy's until it has been found), while
  // `board.capitals` is the unfiltered board payload every seat gets. Reading the board here
  // drew the enemy capital's ring and name outside sight (PB-073). A view that carries a
  // capitals map is therefore authoritative - an absent side is withheld, not missing - and the
  // board (then the fixed seats) is only for a page that has no view yet.
  const seated = Boolean(room && room.capitals && typeof room.capitals === "object");
  // PB-125: a pre-room frame with an era selected draws THAT era's capitals. The board payload
  // carries them per year (eraCapitals() on the server, the same era table a match uses), so the
  // lobby preview and the in-match frame name the same cells with the same owner ink. The room's
  // own era wins once a match exists; the lobby's selected year reaches us on the payload.
  const year = String(era || (room && room.era) || (board && board.era) || "");
  const byEra = board && board.capitalsByEra && typeof board.capitalsByEra === "object"
    ? board.capitalsByEra[year]
    : null;
  if (!seated && Array.isArray(byEra)) {
    return byEra.map((cap) => ({
      side: cap.side === "red" || cap.side === "blue" ? cap.side : null,
      name: String(cap.name),
      x: Number(cap.x),
      y: Number(cap.y),
      color: cap.side === "red" || cap.side === "blue" ? sideColor(cap.side) : CAPITAL_NEUTRAL,
    }));
  }
  const source = seated ? room.capitals : ((board && board.capitals) || {});
  // PB-120: the name and the cell must come from the same record. A seat view whose site rows
  // arrived without their type join (a resume after a deploy rebuilt them from the board statics)
  // used to take the cell from the era and the NAME from the fixed pair, so 1918 read
  // "Washington@148,30 / Moscow@161,30" over Britain and the Low Countries. The site row on the
  // cell is the authority; a capitals entry that carries its own name is next; the fixed pair's
  // name is only for a page that has neither a room nor a board (PB-073's pre-room frame).
  const nameAt = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return "";
    // PB-503: on the concealed board `board.sites` is the CLASSIC 84 at their real-world cells - a
    // name at a cell the generated board does not own. The seat's own rows are the only names it has.
    const lists = concealedSeat ? [room && room.sites] : [room && room.sites, board && board.sites];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const site of list) {
        if (!site || !site.name) continue;
        if (Number(site.x) === x && Number(site.y) === y) return String(site.name);
      }
    }
    return "";
  };
  const out = [];
  for (const side of ["blue", "red"]) {
    const seat = CAPITAL_SEATS[side];
    const found = source[side] || {};
    const x = Number(found.x);
    const y = Number(found.y);
    const known = Number.isFinite(x) && Number.isFinite(y);
    // A seat view that does not name this capital has withheld it. Do not invent one.
    if (seated && !known) continue;
    const cellX = known ? x : seat.x;
    const cellY = known ? y : seat.y;
    out.push({
      side,
      name: nameAt(cellX, cellY) || (found.name ? String(found.name) : String(seat.name)),
      x: cellX,
      y: cellY,
      // PB-125 AC3: with no era and no view there is no owner byte to read, so the fixed pair keeps
      // its cells and names but paints NEUTRAL. A ring in a side's colour on a capital that side may
      // not own is a false claim of ownership, which is the defect this ticket is about.
      color: seated ? sideColor(side) : CAPITAL_NEUTRAL,
    });
  }
  return out;
}

// The map's key, in the inks that are actually on the board.
//
// PB-063: in Show Ownership the legend went on naming terrain and never said what blue, red and
// white meant, so the one view whose whole subject is ownership had no key for it. The ownership
// rows are appended in that view, from the theme's own fills (no second copy of the colours), and
// the terrain rows stay because terrain is still what the cities sit on.
export function legendEntries(theme, opts = {}) {
  const t = theme || themeById("D");
  const inks = t.schematic || SCHEMATIC;
  const entries = LEGEND_TERRAIN.map((name) => ({ label: name, color: terrainInk(t, name) }))
    .filter((entry) => entry.color);
  if (opts.viewMode === "political") {
    const palette = t.ownership || themeById("D").ownership;
    entries.push({ label: "blue held", color: palette.blue });
    entries.push({ label: "red held", color: palette.red });
    entries.push({ label: "neutral ground", color: palette.neutral });
    entries.push({ label: "national border", color: palette.edge.blue });
  }
  entries.push({ label: "blue piece", color: inks.blue });
  entries.push({ label: "red piece", color: inks.red });
  entries.push({ label: "transport (cargo)", color: inks.blue });
  return entries;
}

// ---- painting --------------------------------------------------------------

// The coloured box the original draws around a city (manual printed p.14: green = ready, yellow =
// soon, red = a long wait). At a 1-pixel-per-cell fit a single tinted cell is not a target a hand
// can hit or an eye can find, so every legal site gets a box of at least PLACEMENT_BOX_PX screen
// pixels around its cell, at every zoom, in both readiness colours. The casing is drawn first and
// wider, so the box reads over a black city square as well as over water (PB-029).
export const PLACEMENT_BOX_PX = 10;
// PB-165: the manual's p.14 three states, in the original's own inks. FUN_2c85_1022 @ 2c85:1022
// (decompiled.c:24259-24267) picks palette 10 / 14 / 12 off the site's readiness timer, and the
// game draws with the default VGA 16 palette (measured on the running 1942 war room), so those are
// #55ff55 green, #ffff55 yellow and #ff5555 red. The casing stays ours: the original boxes a 2 px
// tile, we box a 10 px target.
export const PLACEMENT_BOX = {
  ready: "rgba(85, 255, 85, 0.95)",
  soon: "rgba(255, 255, 85, 0.95)",
  long: "rgba(255, 85, 85, 0.95)",
  casing: "rgba(6, 10, 18, 0.9)",
};
// The cell overlay, one step quieter than the box so the two do not fight.
export const PLACEMENT_FILL = {
  ready: "rgba(85, 255, 85, 0.62)",
  soon: "rgba(255, 255, 85, 0.62)",
  long: "rgba(255, 85, 85, 0.62)",
};

// The cells a purchase may stand on, painted over the board. `placement` is exactly what the server
// sent: {width, height, mask} with the mask a byte per cell. The page never re-derives the rule.
export function paintPlacement(ctx, placement, view, colors = PLACEMENT_FILL) {
  if (!placement || !placement.mask || !view) return 0;
  const bw = Number(placement.width) || 0;
  const bh = Number(placement.height) || 0;
  if (!bw || !bh) return 0;
  const cols = visibleColumns(view);
  const rows = visibleRows(view);
  if (view.boardW * view.scale <= view.viewW) {
    cols.first = 0;
    cols.last = view.boardW - 1;
  }
  let painted = 0;
  const boxes = [];
  for (let y = rows.first; y <= rows.last; y++) {
    if (y < 0 || y >= bh) continue;
    for (let sx = cols.first; sx <= cols.last; sx++) {
      const x = wrapX(sx, view.boardW);
      const value = placement.mask[y * bw + x];
      if (!value) continue;
      // PB-165: the original's three-way readiness box (manual p.14). 1 ready (green), 2 ready
      // soon (yellow), 3 not for a long time (red) - the server's own byte, painted as given.
      ctx.fillStyle = value === 3 ? colors.long : value === 2 ? colors.soon : colors.ready;
      // At the whole-world fit a cell is one pixel. Draw it at least one full pixel and at a
      // strength a player can see; a 30%-alpha single pixel read as "no highlights at all".
      const size = Math.max(1, Math.round(view.scale));
      ctx.fillRect(view.left + sx * view.scale, view.top + y * view.scale, size, size);
      boxes.push({
        cx: view.left + (sx + 0.5) * view.scale,
        cy: view.top + (y + 0.5) * view.scale,
        value,
      });
      painted += 1;
    }
  }
  // The box, in two passes: one dark casing under every box, then one bright outline. Painting
  // casing+bright per site would let a neighbour's casing eat this site's outline where two
  // friendly sites are adjacent.
  // PB-045: the box used to be a fixed 10 px whatever the cell was, so zoomed in it was a small
  // square lost inside a big city cell instead of an outline around the whole site. It is now the
  // larger of the floor, the server's configured size and one whole cell, so the target the player
  // sees is the cell the server will accept.
  const boxPx = Number(placement.box && placement.box.px);
  const side = Math.max(PLACEMENT_BOX_PX, Number.isFinite(boxPx) ? boxPx : 0, Math.round(view.scale));
  if (boxes.length && typeof ctx.strokeRect === "function") {
    ctx.lineWidth = 3;
    ctx.strokeStyle = PLACEMENT_BOX.casing;
    for (const box of boxes) ctx.strokeRect(box.cx - side / 2, box.cy - side / 2, side, side);
    ctx.lineWidth = 1.5;
    for (const box of boxes) {
      ctx.strokeStyle = box.value === 3 ? PLACEMENT_BOX.long
        : box.value === 2 ? PLACEMENT_BOX.soon : PLACEMENT_BOX.ready;
      ctx.strokeRect(box.cx - side / 2, box.cy - side / 2, side, side);
    }
  }
  return painted;
}

// The terrain layer of one theme. `opts.theme` is a table from themes.mjs; without it the painter
// keeps the original's measured hues, which is also what the Classic theme ships.
//
// A theme that sets `coast` gets a bright edge on the land side of every land/water boundary. It is
// drawn per visible cell, after that cell's fill, so it costs nothing on an ocean row and cannot
// move a cell: the edge is painted inside a cell that was already being painted.
// The ground for one era.
//
// The terrain grid is a single map for every year: buildGrid paints a capital-kind site's own cell
// as capital ink once, from world.json, with no era in it. The era table is what says whether that
// site is a capital this year, and capitalMarkers already answers which cells are this era's
// capitals. So a capital cell with no marker standing on it is what the era calls it - a plain
// city - and painting it yellow drew two unlabelled capital squares (Washington and Moscow, 1918)
// with no ring and no name: PB-126.
//
// The reverse case is deliberately not done: London and Tokyo are type-1/2 capitals in 1986 on
// city-kind cells, and repainting a city-kind cell in capital ink would rewrite the original's own
// terrain. This function only ever downgrades a cell whose era capital set excludes it.
//
// Memoised per board object: the page fetches the board once, the era's marker set is stable, and
// copying 43,520 cells on every frame is a per-frame allocation nothing asked for.
const eraGroundCache = new WeakMap();
// PB-503: the concealed board's base grid is the same for every room (the markers are painted by
// paintConcealedSites from the seat's rows), so the overlay is memoised per board object, keyed only
// by the wasteland list.
const concealedGround = new WeakMap();
const CONCEALED_ERA = "9999";

export function concealedRoom(board, room) {
  const era = String((room && room.era) || (room === null || room === undefined ? (board && board.era) : "") || "");
  return era === CONCEALED_ERA;
}

export function eraGround(board, room) {
  if (!board || !Array.isArray(board.cells) || !Array.isArray(board.terrain)) return board;
  const width = Number(board.width) || BOARD_W;
  // PB-503: the concealed era's board is the room's GENERATED 84 sites on the archive's bare
  // terrain, not the classic board's 407 painted city cells. `baseCells` is that bare grid (tmap.bin
  // before buildGrid, baked as world.baseRuns for the public host); with no room yet the payload's
  // own era key decides, so a lobby preview of 9999 cannot show the classic squares either. The
  // site ink is NOT in this grid: paintConcealedSites draws it from the seat's own rows, which is
  // how fog keeps an unknown site off the map (PB-502 h).
  const concealed = concealedRoom(board, room);
  if (concealed && Array.isArray(board.baseCells)) {
    const burned = Array.isArray(room && room.wasteland) ? room.wasteland : [];
    const key = burned.join(",");
    const cached = concealedGround.get(board);
    if (cached && cached.key === key) return cached.value;
    const wastelandId = board.terrain.indexOf("wasteland");
    let cells = board.baseCells;
    let scorched = 0;
    if (wastelandId >= 0 && burned.length) {
      cells = cells.slice();
      const wrapXAt = (x) => ((Number(x) % width) + width) % width;
      for (const entry of burned) {
        const [rawX, rawY] = String(entry).split(",");
        const x = Number(rawX);
        const y = Number(rawY);
        if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
        const at = y * width + wrapXAt(x);
        if (at < 0 || at >= cells.length || cells[at] === wastelandId) continue;
        cells[at] = wastelandId;
        scorched += 1;
      }
    }
    const value = scorched ? { ...board, cells, concealed: true, eraScorched: scorched } : { ...board, cells, concealed: true };
    concealedGround.set(board, { key, value });
    return value;
  }
  const markers = capitalMarkers(board, room);
  // PB-376: a nuke's wasteland is per ROOM, not per board: the grid is static and shared, and the
  // burned cells ride the seat view (view.wastelandList). They belong in this overlay because it is
  // already the one place a room-scoped correction is applied to the ground before paint.
  const burned = Array.isArray(room && room.wasteland) ? room.wasteland : [];
  const key = markers.map((m) => `${m.x}:${m.y}`).join("|") + "|w:" + burned.join(",");
  const cached = eraGroundCache.get(board);
  if (cached && cached.key === key) return cached.board;
  const capitalId = board.terrain.indexOf("capital");
  const cityId = board.terrain.indexOf("city");
  const wastelandId = board.terrain.indexOf("wasteland");
  if ((capitalId < 0 || cityId < 0) && (wastelandId < 0 || burned.length === 0)) return board;
  const wrap = (x) => ((Number(x) % width) + width) % width;
  const keep = new Set(markers.map((m) => Number(m.y) * width + wrap(m.x)));
  const cells = board.cells.slice();
  let corrected = 0;
  if (capitalId >= 0 && cityId >= 0) {
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] !== capitalId || keep.has(i)) continue;
      cells[i] = cityId;
      corrected += 1;
    }
  }
  let scorched = 0;
  if (wastelandId >= 0 && burned.length) {
    for (const entry of burned) {
      const [rawX, rawY] = String(entry).split(",");
      const x = Number(rawX);
      const y = Number(rawY);
      if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
      const at = y * width + wrap(x);
      if (at < 0 || at >= cells.length || cells[at] === wastelandId) continue;
      cells[at] = wastelandId;
      scorched += 1;
    }
  }
  const next = corrected || scorched ? { ...board, cells, eraCorrected: corrected, eraScorched: scorched } : board;
  eraGroundCache.set(board, { key, board: next });
  return next;
}

export function paintCells(ctx, board, view, opts = {}) {
  const cells = board && Array.isArray(board.cells) ? board.cells : null;
  if (!cells) return 0;
  const terrain = Array.isArray(board.terrain) ? board.terrain : [];
  // The painter's own default is the Classic table: a caller that never mentions a theme keeps the
  // measured original hues, which is what every pin written before T-019 reads. The page always
  // passes its theme, and the page's first-load default is the dark one.
  const theme = opts.theme || themeById("D");
  const table = (theme && theme.terrain) || PALETTE;
  const coast = theme && theme.coast ? theme.coast : null;
  const water = WATER_TERRAIN;
  const v = view;
  const cols = visibleColumns(v);
  const rows = visibleRows(v);
  // The board wraps in X, so a view wider than the board used to tile the whole world two or
  // three times across the screen. When the board fits, draw it once and leave the margins empty.
  if (v.boardW * v.scale <= v.viewW) {
    cols.first = 0;
    cols.last = v.boardW - 1;
  }
  const nameAt = (x, y) => {
    if (y < 0 || y >= v.boardH) return null;
    return terrain[cells[y * v.boardW + wrapX(x, v.boardW)]] || null;
  };
  const edge = Math.max(1, Math.round(v.scale * 0.34));
  let painted = 0;
  for (let y = rows.first; y <= rows.last; y++) {
    const row = y * v.boardW;
    for (let sx = cols.first; sx <= cols.last; sx++) {
      const name = terrain[cells[row + wrapX(sx, v.boardW)]];
      const color = terrainInk(theme, name);
      if (!color) continue;
      const px = v.left + sx * v.scale;
      const py = v.top + y * v.scale;
      ctx.fillStyle = color;
      ctx.fillRect(px, py, v.scale, v.scale);
      painted++;
      if (!coast || !name || water.has(String(name).toLowerCase())) continue;
      // One strip per water neighbour, on the cell's own side of the boundary.
      ctx.fillStyle = coast;
      if (water.has(String(nameAt(sx, y - 1)).toLowerCase())) ctx.fillRect(px, py, v.scale, edge);
      if (water.has(String(nameAt(sx, y + 1)).toLowerCase())) ctx.fillRect(px, py + v.scale - edge, v.scale, edge);
      if (water.has(String(nameAt(sx - 1, y)).toLowerCase())) ctx.fillRect(px, py, edge, v.scale);
      if (water.has(String(nameAt(sx + 1, y)).toLowerCase())) ctx.fillRect(px + v.scale - edge, py, edge, v.scale);
    }
  }
  return painted;
}

// ---- unit badges (T-014) --------------------------------------------------------------------
//
// One badge per footprint, drawn from the primitives in badges.mjs. The painter is written against
// the six canvas calls the node harness can record (beginPath, moveTo, lineTo, closePath, rect, arc,
// fill, stroke, fillRect, fillText), so the shape a test sees is the shape the browser draws.

// A polygon in badge units, mapped onto the canvas.
function polygonPath(ctx, points, x0, y0, k) {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x0 + x * k, y0 + y * k);
    else ctx.lineTo(x0 + x * k, y0 + y * k);
  });
  ctx.closePath();
}

// An ellipse as a sixteen-sided polygon: the recording context has no ellipse(), and at 14 px a
// chorded ellipse and a smooth one are the same six pixels.
function ellipsePath(ctx, cx, cy, rx, ry, x0, y0, k) {
  ctx.beginPath();
  const steps = 16;
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const x = x0 + (cx + Math.cos(angle) * rx) * k;
    const y = y0 + (cy + Math.sin(angle) * ry) * k;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function shapePath(ctx, shape, x0, y0, k) {
  if (shape.t === "rect") {
    ctx.beginPath();
    ctx.rect(x0 + shape.x * k, y0 + shape.y * k, shape.w * k, shape.h * k);
    return;
  }
  if (shape.t === "circle") {
    ctx.beginPath();
    ctx.arc(x0 + shape.cx * k, y0 + shape.cy * k, shape.r * k, 0, Math.PI * 2);
    return;
  }
  if (shape.t === "ellipse") {
    ellipsePath(ctx, shape.cx, shape.cy, shape.rx, shape.ry, x0, y0, k);
    return;
  }
  if (shape.t === "poly") {
    polygonPath(ctx, shape.pts, x0, y0, k);
    return;
  }
  // A line: its own path, stroked by the caller's style.
  ctx.beginPath();
  ctx.moveTo(x0 + shape.x1 * k, y0 + shape.y1 * k);
  ctx.lineTo(x0 + shape.x2 * k, y0 + shape.y2 * k);
}

// The static part of a badge: frame, interior, silhouette. This is the expensive half (a polygon
// fill, an inset fill and four to six silhouette marks), and it is the same drawing for every piece
// of a kind at a given pixel size - so the page paints it once per (kind, side, size) into an
// offscreen canvas and blits it. The chrome below (bars, ring, dashes, burst, disc) changes per
// piece and stays per-frame. A caller with no offscreen canvas - the node harness - passes no cache
// and gets this path painter, which is the same geometry the sprite was made from.
function paintBadgeBody(ctx, x0, y0, k, side, spec, face) {
  const palette = BADGE_SIDE[side];
  const rim = rimPolygon(side);
  const frame = framePolygon(side);
  // The thick edge first, then the face on top of it: the band of rim left showing is the coin.
  polygonPath(ctx, rim, x0, y0, k);
  ctx.fillStyle = palette.rim;
  ctx.fill();
  ctx.strokeStyle = palette.ink;
  ctx.lineWidth = Math.max(1, k * 0.9);
  ctx.stroke();

  polygonPath(ctx, frame, x0, y0, k);
  ctx.fillStyle = face;
  ctx.fill();

  for (const shape of spec.silhouette) {
    if (shape.t === "line") {
      ctx.beginPath();
      ctx.moveTo(x0 + shape.x1 * k, y0 + shape.y1 * k);
      ctx.lineTo(x0 + shape.x2 * k, y0 + shape.y2 * k);
      ctx.strokeStyle = palette.silhouette;
      ctx.lineWidth = Math.max(1, shape.w * k);
      ctx.stroke();
      continue;
    }
    shapePath(ctx, shape, x0, y0, k);
    ctx.fillStyle = shape.invert ? face : palette.silhouette;
    if (shape.strokeOnly) {
      ctx.strokeStyle = palette.silhouette;
      ctx.lineWidth = Math.max(1, k * 1.5);
      ctx.stroke();
    } else {
      ctx.fill();
    }
  }
}

/**
 * Paint one badge's static half into its own canvas, for the sprite cache. `size` is the badge's
 * width in the destination's pixels; the sprite is square and the geometry is the badge's own.
 */
export function renderBadgeSprite(ctx, { kind = "infantry", side = "blue", transport = false, size = 14 } = {}) {
  const px = Math.max(1, Number(size) || 14);
  const k = px / BADGE_UNIT;
  const spec = badgeForPiece({ kind, side: side === "red" ? "red" : "blue",
    transport, domain: transport ? "sea" : undefined,
    atSea: transport === true });
  paintBadgeBody(ctx, 0, 0, k, side === "red" ? "red" : "blue", spec,
    BADGE_SIDE[side === "red" ? "red" : "blue"].frame);
  return px;
}

// One badge on the board. `group` is what badgeGroups() returned: a footprint with a face piece and
// however many friendly pieces sit inside it.
//
// The strength bar, the dug-in bar, the selected ring, the movement dashes, the combat burst and the
// stack disc all live here, because they are the badge's chrome: drawing them anywhere else is how
// two parts of the page end up disagreeing about where a unit's bar sits.
export function paintBadge(ctx, group, view, opts = {}) {
  if (!group || !group.top || !view) return null;
  const piece = group.top;
  const scale = Math.max(1, Number(view.scale) || 1);
  const floor = Number(opts.badgeMinPx) || BADGE_MIN_PX;
  const size = badgePx(scale, floor);
  const k = size / BADGE_UNIT;
  const at = cellToPixel(wrapX(group.x, view.boardW || BOARD_W), group.y, view);
  const x0 = at.x - size / 2;
  const y0 = at.y - size / 2;

  const side = group.side === "red" ? "red" : "blue";
  const spec = badgeForPiece(piece);
  // The coin's face is the side's colour (T-020); the white silhouette carries the kind.
  const face = BADGE_SIDE[side].frame;

  // The static half: one blit when the page handed us a sprite cache, the same geometry drawn as
  // paths when it did not (the node harness, and the mockup sheet's own large renders).
  const sprites = opts.badgeSprites;
  const sprite = sprites && typeof sprites.get === "function"
    ? sprites.get(spec.kind, side, size, spec.shapeKind === "transport")
    : null;
  if (sprite) {
    ctx.drawImage(sprite, x0, y0, size, size);
  } else {
    paintBadgeBody(ctx, x0, y0, k, side, spec, face);
  }

  // Dug in: a green bar above the badge, and only on the kinds the runtime can entrench.
  if (showsEntrench(piece)) {
    ctx.fillStyle = "#1f7a3a";
    ctx.fillRect(x0 + 5 * k, y0 + 0.4 * k, 14 * k, 2 * k);
  }

  // The strength bar below: green, amber, red as it recedes, exactly the fraction the server sent.
  const band = strengthBand(piece.strength, piece.maxStrength);
  if (band) {
    const barY = y0 + (showsEntrench(piece) ? 24.4 : 22.4) * k;
    ctx.fillStyle = "#2a2f3a";
    ctx.fillRect(x0 + 5 * k, barY, 14 * k, 2.2 * k);
    ctx.fillStyle = band.colour;
    ctx.fillRect(x0 + 5 * k, barY, 14 * k * band.fraction, 2.2 * k);
  }

  // The states, drawn around the silhouette and never over it.
  const state = badgeState(piece, opts);
  if (state === "moving") {
    // T-021: the movement dashes are a state tick, not a frame. At 1.4 units of badge geometry
    // they read as a second outline and, at big tiles, swallowed the silhouette they annotate.
    ctx.strokeStyle = "#8fd3ff";
    ctx.lineWidth = Math.max(1, k * 0.8);
    const dash = [[20.6, 4.6, 23.2, 2.0], [20.6, 9.2, 23.8, 6.0], [15.8, 1.8, 18.8, 1.8]];
    for (const [x1, y1, x2, y2] of dash) {
      ctx.beginPath();
      ctx.moveTo(x0 + x1 * k, y0 + y1 * k);
      ctx.lineTo(x0 + x2 * k, y0 + y2 * k);
      ctx.stroke();
    }
  }
  if (state === "combat") {
    polygonPath(ctx, [[18.4, 1.0], [20.2, 4.6], [23.8, 6.4], [20.2, 8.2], [18.4, 11.8],
      [16.6, 8.2], [13.0, 6.4], [16.6, 4.6]], x0, y0, k);
    ctx.fillStyle = "#ffd43b";
    ctx.fill();
    ctx.strokeStyle = "#7a4d00";
    ctx.lineWidth = Math.max(1, k * 0.6);
    ctx.stroke();
  }
  if (state === "selected") {
    polygonPath(ctx, selectedRing(side), x0, y0, k);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1, k * 1.6);
    ctx.stroke();
  }

  // Pinned and repairing (T-003's states, kept): an orange tick and a pale cross beside the bar.
  const barY = y0 + (showsEntrench(piece) ? 24.4 : 22.4) * k;
  if (piece.pinned === true) {
    ctx.fillStyle = "#ff9d4c";
    ctx.fillRect(x0 + 19.4 * k, barY - 1.4 * k, Math.max(2, 3 * k), Math.max(1, 1.6 * k));
  }
  if (piece.repairing === true) {
    ctx.strokeStyle = "#e8f0d0";
    ctx.lineWidth = Math.max(1, k * 0.8);
    ctx.beginPath();
    ctx.moveTo(x0 + 20.4 * k, barY - k);
    ctx.lineTo(x0 + 20.4 * k, barY + 3.2 * k);
    ctx.moveTo(x0 + 19.2 * k, barY + 1.1 * k);
    ctx.lineTo(x0 + 21.6 * k, barY + 1.1 * k);
    ctx.stroke();
  }
  // Facing: a one-unit notch on the side the piece last stepped.
  if (piece.facing) {
    const nx = piece.facing === "e" ? 21.6 : piece.facing === "w" ? 2.4 : 12;
    const ny = piece.facing === "s" ? 21.6 : piece.facing === "n" ? 2.4 : 12;
    ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
    ctx.fillRect(x0 + nx * k, y0 + ny * k, Math.max(1, 1.6 * k), Math.max(1, 1.6 * k));
  }

  // A stack: one disc, bottom-right, with the count. Above nine it says 9+, because a legible number
  // matters more than the exact one, and the whole stack is named on hover.
  if (Number(group.count) > 1) {
    const cx = x0 + 19.4 * k;
    const cy = y0 + 19.4 * k;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.3 * k, 0, Math.PI * 2);
    ctx.fillStyle = "#101623";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1, k * 0.8);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = Math.max(7, Math.round(6.2 * k)) + "px ui-monospace,monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(Number(group.count) > 9 ? "9+" : String(Number(group.count)), cx, cy + 0.3 * k);
  }

  return { x: x0, y: y0, size, side, kind: spec.kind, count: Number(group.count) || 1 };
}

// One piece's badge, for callers that have a single piece and no grouping to do.
export function paintPiece(ctx, piece, view, opts = {}) {
  if (!piece || !Number.isFinite(Number(piece.x)) || !Number.isFinite(Number(piece.y))) return null;
  const groups = badgeGroups([piece], Math.max(1, Number(view && view.scale) || 1),
    Number(opts.badgeMinPx) || BADGE_MIN_PX);
  return paintBadge(ctx, groups[0], view, opts);
}

// Every piece the view sent, one badge per footprint. Returns the groups, so the caller can report
// how many pieces it drew without re-grouping.
export function paintPieces(ctx, pieces, view, opts = {}) {
  if (!Array.isArray(pieces) || !view) return [];
  // One size floor, from the page's device pixel ratio: the PM's 14 px is a screen size, and the
  // canvas draws in device pixels.
  const floor = Number(opts.badgeMinPx) || BADGE_MIN_PX;
  const groups = opts.groups || badgeGroups(pieces, Math.max(1, Number(view.scale) || 1), floor);
  for (const group of groups) paintBadge(ctx, group, view, opts);
  return groups;
}

// The cell a badge covers, as a footprint: the badge's own width in cells, centred.
export function badgeFootprint(group, view, opts = {}) {
  if (!group) return null;
  const scale = Math.max(1, Number(view.scale) || 1);
  const cells = badgePx(scale, Number(opts.badgeMinPx) || BADGE_MIN_PX) / scale;
  const half = cells / 2;
  return {
    x0: Number(group.x) - half, x1: Number(group.x) + half,
    y0: Number(group.y) - half, y1: Number(group.y) + half,
  };
}

// The site a player can still see under a badge. A badge is at least 14 px, so a garrison standing
// on a city paints over the city's cell; the city has to stay visible on the board anyway (PB-029,
// T-014 AC7). Only the sites a badge actually covers are re-stamped, and only at the one cell the
// terrain gave them, so nothing is added to a city nobody is standing on.
//
// A filled cell in the city's own ink does not do that job: the ink is #000000 and the badge face is
// a dark silhouette on a light interior, so a full-cell black square reads as part of the icon and the
// city disappears into the badge it was supposed to stay visible under (measured: 59 black pixels in
// a 14x14 box on a garrisoned city against 28 on open ground, centre pixel black vs the strength
// bar's green). The site is therefore a corner notch with a light rim: the city keeps its ink at the
// badge's lower-left, where the stack disc (lower-right) and the strength bar (below the silhouette)
// never sit, and the silhouette keeps the centre.
export function paintSiteTicks(ctx, sites, groups, view, opts = {}) {
  const list = Array.isArray(sites) ? sites : [];
  const covered = Array.isArray(groups) ? groups.map((group) => badgeFootprint(group, view)) : [];
  const scale = Math.max(1, Number(view.scale) || 1);
  const everyVisible = opts.everyVisible === true;
  if (!covered.length && !everyVisible) return 0;
  let drawn = 0;
  for (const site of list) {
    const x = Number(site && site.x);
    const y = Number(site && site.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    // Two different grounds, two different inks.
    //  - Over a badge the mark is a corner notch on a LIGHT rim (BADGE_INTERIOR), and the measured
    //    solution is Classic's black with that rim (PB-029/T-014 AC7). Keep it: C's white city ink
    //    on a #f2f5fb rim would be the same defect mirrored.
    //  - Over the Show Ownership fill the mark sits on the owner's colour, and the module constant
    //    PALETTE put Classic's black city on C's #2a2f36 / #1b3f66 ground, where it vanished from the
    //    one view whose objective it is (PB-098, PM hand-check at 0764ff9). There the ink comes from
    //    the theme's own terrain table (terrainInk); PALETTE stays only the no-theme fallback.
    const theme = opts.theme || null;
    const cityInk = (theme && terrainInk(theme, "city")) || PALETTE.city;
    const capitalInk = (theme && terrainInk(theme, "capital")) || PALETTE.capital;
    // The casing under the mark is the theme's own plate ink; #0b0f14 stays the no-theme fallback
    // web/test/nodes/unit_icons.mjs already depends on.
    const casing = (theme && theme.labelPlate) || "#0b0f14";
    const isCapital = Number(site.type) === 1 || Number(site.type) === 2;
    const fillInk = isCapital ? capitalInk : cityInk;
    const notchInk = isCapital ? PALETTE.capital : PALETTE.city;
    if (!fillInk || !notchInk) continue;
    const box = covered.find((b) => x >= b.x0 - 0.5 && x <= b.x1 + 0.5 && y >= b.y0 - 0.5 && y <= b.y1 + 0.5);
    if (box) {
      const topLeft = cellToPixel(wrapX(box.x0, view.boardW || BOARD_W), box.y0, view);
      const bottomRight = cellToPixel(wrapX(box.x1, view.boardW || BOARD_W), box.y1, view);
      // The span is measured before wrapping. A badge straddling the x seam has x0 near the right edge
      // and x1 past it, so wrapping both ends made the subtraction negative and the notch collapsed to
      // its 3 px floor (PB-035). Only the anchor column wraps.
      const span = Math.max(3, Math.round((box.x1 - box.x0) * scale));
      const side = Math.max(2, Math.round(span * 0.34));
      const nx = Math.round(topLeft.x) + 1;
      const ny = Math.round(bottomRight.y) - side - 1;
      ctx.fillStyle = BADGE_INTERIOR.land;
      ctx.fillRect(nx - 1, ny - 1, side + 2, side + 2);
      ctx.fillStyle = notchInk;
      ctx.fillRect(nx, ny, side, side);
      drawn++;
      continue;
    }
    if (!everyVisible) continue;
    // Show Ownership fills the ground the terrain view drew cities on, so a city was only findable
    // through the small tick a badge happened to leave (PB-068). Every site still on the board gets
    // its own square over the fill: one cell at the fit, and a dot with a dark casing once a cell is
    // wider than a pixel, so it reads on any owner's colour.
    const at = cellToPixel(wrapX(x, view.boardW || BOARD_W), y, view);
    if (at.x < -scale || at.x > view.viewW + scale || at.y < -scale || at.y > view.viewH + scale) continue;
    const size = Math.max(2, Math.round(scale * 0.8));
    ctx.fillStyle = casing;
    ctx.fillRect(Math.round(at.x - size / 2) - 1, Math.round(at.y - size / 2) - 1, size + 2, size + 2);
    ctx.fillStyle = fillInk;
    ctx.fillRect(Math.round(at.x - size / 2), Math.round(at.y - size / 2), size, size);
    drawn++;
  }
  return drawn;
}

// ---- PB-375: owner ink for the terrain view (manual L144) ------------------------------------
// "press Show Terrain ... also shows which side owns the cities and which side owns the oil
// fields." The terrain view used to carry no ownership cue for a site at all: a city was a name
// plate and the owner only appeared in Show Ownership. This paints a short bar in the owner's
// ink under every OWNED site cell - the same palette the ownership fill uses, so the two views
// cannot disagree about who holds a city. Unheld sites get no bar: absence reads as nobody, and
// a neutral bar on every neutral city would paint the map white.
//
// It is drawn on the ground and before the fog, so a site the seat cannot see is not given away
// by its bar (PB-375 AC4: site facts the seat already has, never more).
const SITE_INK_KINDS = new Set(["city", "capital", "base", "facility", "oilfield", "well", "dock", "docks"]);

export function paintSiteOwnerInk(ctx, sites, view, opts = {}) {
  const list = Array.isArray(sites) ? sites : [];
  const palette = opts.palette || OWNERSHIP;
  const casing = opts.casing || "rgba(0, 0, 0, 0.72)";
  const scale = Math.max(1, Number(view && view.scale) || 1);
  const boardW = Number(view && view.boardW) || BOARD_W;
  const span = Math.max(3, Math.round(scale));
  const bar = Math.max(2, Math.round(scale * 0.34));
  let drawn = 0;
  for (const site of list) {
    if (!site) continue;
    // PB-546: a levelled site keeps its row; the cleared type is what stops its owner ink.
    if (site.type === 0) continue;
    const kind = String(site.siteKind || site.kind || "").toLowerCase();
    if (!SITE_INK_KINDS.has(kind)) continue;
    const owner = String(site.owner || "").toLowerCase();
    if (owner !== "blue" && owner !== "red") continue;
    const x = Number(site.x);
    const y = Number(site.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const at = cellToPixel(wrapX(x, boardW), y, view);
    if (at.x < -span || at.x > view.viewW + span || at.y < -span || at.y > view.viewH + span) continue;
    const left = Math.round(at.x);
    const bottom = Math.round(at.y + span);
    ctx.fillStyle = casing;
    ctx.fillRect(left, bottom - bar - 1, span, bar + 2);
    ctx.fillStyle = ownershipInk(owner, palette);
    ctx.fillRect(left, bottom - bar, span, bar);
    drawn += 1;
  }
  return drawn;
}

// ---- PB-503: the concealed board's own site markers -------------------------------------------
// The original's generated board is the archive's terrain with one marker per generated site, and
// the port used to show the CLASSIC board's 407 painted city cells instead (about 80 squares at
// real-world spots that are not this launch's sites). Two measured facts decide this painter:
//   * the marker is a square in the exe's neutral grey - the blobs in the 9999 capture are exact
//     (85,85,85) / (170,170,170) (frodo 12368 s3); a side that OWNS a site gets the exe's own marker
//     colours (0,0,170) blue / (170,0,0) red, the same pair PIECE_MARKER kept;
//   * at round 0 the capture carries NO blue/red marker ink and only the seat's own capital glyph,
//     because a seat sees only the sites it knows (PB-502 h) - so this paints the rows the seat was
//     sent, never the whole generated set.
export const SITE_MARKER_GREY = "#555555"; // (85,85,85)
const SITE_MARKER_INK = Object.freeze({ neutral: SITE_MARKER_GREY, blue: "#0000aa", red: "#aa0000" });

export function paintConcealedSites(ctx, sites, view, opts = {}) {
  const list = Array.isArray(sites) ? sites : [];
  if (!view) return 0;
  const theme = opts.theme || themeById("D");
  const capitalInk = (theme && theme.terrain && theme.terrain.capital) || PALETTE.capital;
  const scale = Math.max(1, Number(view.scale) || 1);
  const boardW = Number(view.boardW) || BOARD_W;
  const side = Math.max(1, Math.round(scale));
  let drawn = 0;
  for (const site of list) {
    if (!site) continue;
    const x = Number(site.x);
    const y = Number(site.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const at = cellToPixel(wrapX(x, boardW), y, view);
    if (at.x < -side || at.x > view.viewW + side || at.y < -side || at.y > view.viewH + side) continue;
    const type = Number(site.type);
    const owner = String(site.owner || "").toLowerCase();
    ctx.fillStyle = type === 1 || type === 2 ? capitalInk : (SITE_MARKER_INK[owner] || SITE_MARKER_INK.neutral);
    ctx.fillRect(Math.round(at.x), Math.round(at.y), side, side);
    drawn += 1;
  }
  return drawn;
}

// Which badge is under a pointer, for hover: type and strength have to be readable without a click.
// The groups are the same ones the frame drew, so what the tooltip names is what the player sees.
export function badgeAt(pieces, view, px, py, opts = {}) {
  const groups = opts.groups || badgeGroups(pieces, Math.max(1, Number(view.scale) || 1),
    Number(opts.badgeMinPx) || BADGE_MIN_PX);
  let hit = null;
  let best = Infinity;
  for (const group of groups) {
    const at = cellToPixel(wrapX(group.x, view.boardW || BOARD_W), group.y, view);
    const half = badgePx(Math.max(1, Number(view.scale) || 1), Number(opts.badgeMinPx) || BADGE_MIN_PX) / 2;
    const dx = Math.abs(Number(px) - at.x);
    const dy = Math.abs(Number(py) - at.y);
    if (dx > half || dy > half) continue;
    // Euclidean, the same metric piecesAtPoint ranks by: a Manhattan sum can name one piece in a
    // tooltip while the click under it selects another (T-028 nit).
    const distance = Math.hypot(dx, dy);
    if (distance < best) {
      best = distance;
      hit = group;
    }
  }
  return hit;
}

// City names on the board, once the camera is close enough to read them.
//
// The original kept place names in its panels, not on the map. These labels are this page's
// addition, drawn with the game's own lettering (FONTS.CHQ) so they belong to the picture, and only
// past LABEL_ZOOM pixels per cell, where a name is not clutter. A label is dropped when its city is
// off screen and clamped when it would run off an edge.
// Names are clutter at the whole-world fit: at four pixels a cell every city label overlaps its
// neighbour. Eight pixels per cell is the first scale at which a name is readable on its own.
export const LABEL_ZOOM = 8;

function labelBox(text, labelScale, at, view) {
  const width = String(text).length * 8 * labelScale;
  const height = 6 * labelScale;
  let x = at.x + Math.max(2, view.scale * 0.6);
  let y = at.y - height / 2;
  if (x + width > view.viewW - 2) x = at.x - width - 2;
  if (x < 2) x = 2;
  if (y < 2) y = 2;
  if (y + height > view.viewH - 2) y = view.viewH - height - 2;
  return { x, y, width, height };
}

// Two boxes collide when they share a pixel. Labels are drawn as text, not as cells, so a shared
// pixel is unreadable overlap and the only honest answer is to move the label or drop it.
function collides(a, b) {
  return a.x < b.x + b.width + 1 && b.x < a.x + a.width + 1
    && a.y < b.y + b.height + 1 && b.y < a.y + a.height + 1;
}

// Where a label may sit, tried in a fixed order: right of the cell (the original's own habit),
// left, above, below. The first free one wins; with none free the label is dropped rather than
// drawn over a name, a badge or a capital ring (PB-026: London, Berlin and Paris).
export function placeLabel(text, labelScale, at, view, occupied = []) {
  const width = String(text).length * 8 * labelScale;
  const height = 6 * labelScale;
  if (width + 4 > view.viewW) return null;
  const gap = Math.max(2, Math.round(view.scale * 0.5));
  const candidates = [
    { x: at.x + gap, y: at.y - height / 2 },
    { x: at.x - width - gap, y: at.y - height / 2 },
    { x: at.x - width / 2, y: at.y - height - gap },
    { x: at.x - width / 2, y: at.y + gap },
  ];
  for (const spot of candidates) {
    const box = { x: Math.round(spot.x), y: Math.round(spot.y), width, height };
    if (box.x < 2) box.x = 2;
    if (box.y < 2) box.y = 2;
    if (box.x + box.width > view.viewW - 2) box.x = view.viewW - box.width - 2;
    if (box.y + box.height > view.viewH - 2) box.y = view.viewH - box.height - 2;
    if (box.x < 2 || box.y < 2) continue;
    if (occupied.some((other) => collides(box, other))) continue;
    return box;
  }
  return null;
}

export function visibleLabels(sites, view, opts = {}) {
  const list = Array.isArray(sites) ? sites : [];
  const out = [];
  if (!view || Number(view.scale) < LABEL_ZOOM) return out;
  const labelScale = Math.max(1, Math.floor(Number(view.scale) / LABEL_ZOOM));
  // Boxes that are already spoken for: the badges on the board (a name over a unit's face is the
  // PB-069 report, and it is just as bad over somebody else's city) and the capital rings.
  const occupied = Array.isArray(opts.occupied) ? opts.occupied.slice() : [];
  if (Array.isArray(opts.groups)) {
    for (const group of opts.groups) {
      const box = badgeFootprint(group, view, opts);
      if (!box) continue;
      const a = cellToPixel(wrapX(box.x0, view.boardW || BOARD_W), box.y0, view);
      const b = cellToPixel(wrapX(box.x1, view.boardW || BOARD_W), box.y1, view);
      occupied.push({ x: a.x, y: a.y, width: Math.max(2, b.x - a.x), height: Math.max(2, b.y - a.y) });
    }
  }
  const seen = new Set();
  for (const site of list) {
    if (!site || !site.name) continue;
    const x = Number(site.x);
    const y = Number(site.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const key = x + ":" + y;
    if (seen.has(key)) continue;
    const at = cellToPixel(x, y, view);
    // Off screen: a label for a city the player cannot see is noise.
    if (at.x < -8 || at.x > view.viewW + 8 || at.y < -8 || at.y > view.viewH + 8) continue;
    seen.add(key);
    const box = placeLabel(site.name, labelScale, at, view, occupied);
    if (!box) continue;
    occupied.push(box);
    out.push({ text: String(site.name), x: box.x, y: box.y, width: box.width, height: box.height,
      scale: labelScale, cell: { x, y }, owner: site.owner || null });
  }
  return out;
}

// Draw the labels from the decoded FONTS.CHQ atlas. Nothing is drawn without an atlas: the page
// keeps the text in its board note instead of inventing a font.
//
// Each name sits on a plate. Without one, white lettering over pale desert, white polar ground or
// the Classic ownership view's white neutral land vanished; the plate is the theme's own dark ink,
// so the lettering belongs to the picture in both themes.
export function paintLabels(ctx, atlas, labels, opts = {}) {
  if (!atlas || !Array.isArray(labels) || !labels.length) return 0;
  const ink = opts.ink || "#ffffff";
  const shadow = opts.shadow || "#000000";
  const plate = opts.plate || null;
  let drawn = 0;
  for (const label of labels) {
    const bitmap = textBitmap(atlas, label.text, label.scale);
    if (!bitmap.width || !bitmap.height) continue;
    if (plate) {
      ctx.fillStyle = plate;
      ctx.fillRect(label.x - 1, label.y - 1, bitmap.width + 2, bitmap.height + 2);
    }
    for (let y = 0; y < bitmap.height; y++) {
      const row = bitmap.rows[y];
      for (let x = 0; x < bitmap.width; x++) {
        if (row[x] !== "1") continue;
        ctx.fillStyle = shadow;
        ctx.fillRect(label.x + x + 1, label.y + y + 1, 1, 1);
        ctx.fillStyle = ink;
        ctx.fillRect(label.x + x, label.y + y, 1, 1);
      }
    }
    drawn += 1;
  }
  return drawn;
}

// The other way the original showed the same earth: who holds what.
//
// OMAP.PIC is the political picture. Its fills, counted over the whole image: #5555ff (1742 px) and
// #aa0000 (1678 px) over a #55ffff sea, with #aaaaaa for ground nobody holds and black for the
// cities themselves. Those four are the measured colours; nothing here is picked.
//
// The regions the picture is drawn from are the weak link: CBR-REGN.DT0..DT4 are 184 integers per
// era and what a slot means is still undocumented (docs/re/TODO.md), so there is no honest way to
// colour a piece of ground by region. What the game does tell the seat is who owns each city, so the
// political view colours cities, not borders — the node's own fallback.
export const POLITICAL = Object.freeze({
  blue: "#5555ff",
  red: "#aa0000",
  neutral: "#aaaaaa",
  city: "#000000",
});

export function politicalInk(owner) {
  if (owner === "blue" || owner === "Blue") return POLITICAL.blue;
  if (owner === "red" || owner === "Red") return POLITICAL.red;
  return POLITICAL.neutral;
}

// One patch per city, at its own cell, in the colour of whoever holds it, with the city itself as a
// black dot in the middle the way the original drew towns on its map.
export function politicalSites(sites, view) {
  const list = Array.isArray(sites) ? sites : [];
  const out = [];
  for (const site of list) {
    const x = Number(site && site.x);
    const y = Number(site && site.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const at = cellToPixel(x, y, view);
    if (at.x < -view.scale || at.x > view.viewW + view.scale) continue;
    if (at.y < -view.scale || at.y > view.viewH + view.scale) continue;
    out.push({ x, y, ink: politicalInk(site.owner), at, name: site.name || null });
  }
  return out;
}

// ---- Show Ownership (T-018) -----------------------------------------------------------------
//
// The original's second view (manual printed p.32): countries filled in the owner's colour, units
// still shown, friendly national borders outlined, toggled on and off. The geometry comes from the
// 184 region quads in web/data/territory.json (docs/re/REGIONS.md); the owner per region comes from
// the server, which reads it off the live site records. Nothing is coloured by guess.
//
// Colours measured off docs/captures/era-1942-blue-ownership.png (1942, blue side), counted over
// the map viewport: fills #5555ff and #ff5555, sea #55ffff, and the outlined edge a dark shade of
// the owner (#0000aa inside blue, #aa0000 inside red). The two unheld regions in that capture -
// Spain and Greenland - are painted WHITE, not the #aaaaaa OMAP.PIC uses on the briefing picture.
// A capture is a measurement of the live view, so white is what this palette carries.
//
// These are the Classic theme's fills now (T-019). The table lives in themes.mjs with the rest of
// the theme data and is re-exported here, where the painter and its pins already look for it: one
// copy of the measured colours, and the dark theme cannot drift from them by accident.
export const OWNERSHIP = themeById("D").ownership;

const WATER_TERRAIN = new Set(["ocean", "lake"]);

// cell -> region id, built once from the run-encoded grid the bake wrote. Cached on the geometry
// object itself so a redraw does not rebuild 43520 entries.
export function ownershipGrid(geometry) {
  if (!geometry || !Array.isArray(geometry.regionRuns)) return null;
  if (geometry.ownershipGrid && geometry.ownershipGrid.length === geometry.width * geometry.height) {
    return geometry.ownershipGrid;
  }
  const grid = new Uint8Array(geometry.width * geometry.height).fill(geometry.noRegion ?? 255);
  let at = 0;
  for (const [id, count] of geometry.regionRuns) {
    grid.fill(id, at, at + count);
    at += count;
  }
  if (at !== grid.length) return null;
  geometry.ownershipGrid = grid;
  return grid;
}

export function ownershipInk(owner, palette = OWNERSHIP) {
  if (owner === "blue") return palette.blue;
  if (owner === "red") return palette.red;
  return palette.neutral;
}

// The per-cell ink for a whole board: sea and ice from the terrain, land from the region's owner,
// and the region's own edge shade on the cells that touch a different owner. Pure, so a node test
// reads exactly what the page draws.
export function ownershipRaster(geometry, owners, board, palette = OWNERSHIP) {
  const grid = ownershipGrid(geometry);
  if (!grid || !Array.isArray(owners) || !geometry) return null;
  const width = geometry.width;
  const height = geometry.height;
  const cells = board && Array.isArray(board.cells) ? board.cells : null;
  const terrain = board && Array.isArray(board.terrain) ? board.terrain : [];
  const ink = new Array(width * height).fill(null);
  const terrainOf = (x, y) => {
    if (y < 0 || y >= height) return null;
    const cx = ((x % width) + width) % width;
    if (!cells) return null;
    return terrain[cells[y * width + cx]] || null;
  };
  // A coast is not a national border. Counting water, no-region and off-board neighbours as a
  // "different owner" shaded every cell that touched a lake, an inlet or the map edge, and the
  // interior of a big country came out speckled with dark single cells (PB-064: Canada, Russia).
  // A border cell is one whose LAND neighbour belongs to somebody else.
  const landOwnerAt = (x, y, owner) => {
    const name = terrainOf(x, y);
    if (name && WATER_TERRAIN.has(String(name).toLowerCase())) return owner;
    return at(x, y);
  };
  const at = (x, y) => {
    if (y < 0 || y >= height) return null;
    const cx = ((x % width) + width) % width;
    const rid = grid[y * width + cx];
    if (rid === (geometry.noRegion ?? 255)) return null;
    return owners[rid] || null;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const name = cells ? terrain[cells[index]] : null;
      if (name && WATER_TERRAIN.has(name)) {
        ink[index] = palette.sea;
        continue;
      }
      const owner = at(x, y);
      if (owner === null) {
        ink[index] = name ? palette.neutral : null;
        continue;
      }
      const friendly = owner === "blue" || owner === "red";
      const border = landOwnerAt(x - 1, y, owner) !== owner || landOwnerAt(x + 1, y, owner) !== owner
        || landOwnerAt(x, y - 1, owner) !== owner || landOwnerAt(x, y + 1, owner) !== owner;
      ink[index] = border ? (friendly ? palette.edge[owner] : palette.neutral) : ownershipInk(owner, palette);
    }
  }
  return { width, height, ink };
}

// Draw it. Cells, not polygons: the board is a cell grid and a border follows the cells, which is
// what the original's outline does too. Only the visible window is walked.
export function paintOwnership(ctx, geometry, owners, board, view, opts = {}) {
  const palette = opts.palette || OWNERSHIP;
  const raster = ownershipRaster(geometry, owners, board, palette);
  if (!raster) return 0;
  const cols = visibleColumns(view);
  const rows = visibleRows(view);
  if (view.boardW * view.scale <= view.viewW) {
    cols.first = 0;
    cols.last = view.boardW - 1;
  }
  let painted = 0;
  for (let y = rows.first; y <= rows.last; y++) {
    const row = y * view.boardW;
    for (let sx = cols.first; sx <= cols.last; sx++) {
      const color = raster.ink[row + wrapX(sx, view.boardW)];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(view.left + sx * view.scale, view.top + y * view.scale, view.scale, view.scale);
      painted += 1;
    }
  }
  return painted;
}

// Region counts for the legend. Regions, not cells: a zoom must not change the tally.
export function ownershipTally(owners) {
  const tally = { blue: 0, red: 0, neutral: 0 };
  for (const owner of Array.isArray(owners) ? owners : []) {
    if (owner === "blue") tally.blue += 1;
    else if (owner === "red") tally.red += 1;
    else tally.neutral += 1;
  }
  return tally;
}

export function paintPolitical(ctx, patches, view) {
  const list = Array.isArray(patches) ? patches : [];
  const size = Math.max(1, Math.ceil(view.scale));
  for (const patch of list) {
    ctx.fillStyle = patch.ink;
    ctx.fillRect(Math.floor(patch.at.x - view.scale / 2), Math.floor(patch.at.y - view.scale / 2), size, size);
    if (view.scale >= 3) {
      ctx.fillStyle = POLITICAL.city;
      ctx.fillRect(Math.floor(patch.at.x), Math.floor(patch.at.y), Math.max(1, Math.floor(size / 3)),
        Math.max(1, Math.floor(size / 3)));
    }
  }
  return list.length;
}

// What the legend says, counted from the same patches the board draws.
export function politicalTally(patches) {
  const tally = { blue: 0, red: 0, neutral: 0 };
  for (const patch of Array.isArray(patches) ? patches : []) {
    if (patch.ink === POLITICAL.blue) tally.blue += 1;
    else if (patch.ink === POLITICAL.red) tally.red += 1;
    else tally.neutral += 1;
  }
  return tally;
}

// The capital ring, and the capital's name once the camera is close enough to read a name.
//
// The name used to be drawn at every zoom with the system font, anchored just off the ring: at the
// whole-world fit that put "Washington" and "Moscow" straight across the opening pieces, the route
// lines and the site markers (PB-069), and at label zoom the two words were wider than the ground
// they named (PB-026). A capital is found by its ring; its name is a label like every other place
// name, so it starts at LABEL_ZOOM, is placed by the same collision test, and sits on a plate in the
// theme's ink.
// A capital's ring is ink on the ground, not decoration: a neighbouring capital's name plate used
// to paint straight over it, because the label placer only ever reserved other labels' boxes and
// never a ring (PB-138 - London's plate covered Berlin's ring at the lobby fit). Reserved before any
// name is placed, so the rule is general: every capital reserves its own ring for everyone.
//
// The box is the ring's bounding box grown by half the stroke width on each side (the stroke is
// centred on the arc), plus the plate's bleed, because a plate is filled at (x-2, y-1, w+4, h+2) -
// a text box one pixel clear of the ring can still leave plate ink inside the band.
const PLATE_BLEED_X = 2;
const PLATE_BLEED_Y = 1;

export function capitalRingBoxes(markers, view, lineWidth) {
  const out = [];
  if (!view) return out;
  const list = Array.isArray(markers) ? markers : [];
  const r = Math.max(3, view.scale * 2.4);
  const lw = Number.isFinite(Number(lineWidth)) ? Number(lineWidth) : Math.max(1, view.scale);
  const growX = r + lw / 2 + PLATE_BLEED_X;
  const growY = r + lw / 2 + PLATE_BLEED_Y;
  for (const marker of list) {
    const at = cellToPixel(marker.x, marker.y, view);
    // A ring partly off the canvas still owns the ink that is on it: the box is not clipped.
    out.push({
      x: at.x - growX, y: at.y - growY, width: growX * 2, height: growY * 2,
      ring: true, ringX: at.x, ringY: at.y, ringR: r,
    });
  }
  return out;
}

// PB-144: the square an ordinary city paints on the board, as a screen rect. The terrain view fills
// exactly one cell for a city, and Show Ownership draws `max(2, 0.8 * scale)` inside it, so the cell
// rect is the square in both views - reserving more than that pushes a capital's name off its own
// ring for a square the player cannot see under the plate. A site that is ALSO one of this era's
// capitals is skipped: its own ring box already owns that cell, and reserving it a second time would
// push the capital's own name away from its own ring.
export function citySquareBoxes(sites, view, markers) {
  const out = [];
  if (!view) return out;
  const list = Array.isArray(sites) ? sites : [];
  const own = new Set((Array.isArray(markers) ? markers : [])
    .filter((marker) => marker && Number.isFinite(Number(marker.x)) && Number.isFinite(Number(marker.y)))
    .map((marker) => Number(marker.x) + ":" + Number(marker.y)));
  const scale = Math.max(1, Number(view.scale) || 1);
  const side = Math.max(2, Math.round(scale));
  for (const site of list) {
    // PB-546: a levelled site keeps its row; subtype 0 is the exe's cleared type byte, no tick.
    if (!site || site.type === 0 || site.kind !== "city") continue;
    const x = Number(site.x);
    const y = Number(site.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (own.has(x + ":" + y)) continue;
    const at = cellToPixel(wrapX(x, view.boardW || BOARD_W), y, view);
    out.push({ x: at.x - side / 2, y: at.y - side / 2, width: side, height: side, city: true });
  }
  return out;
}

// PB-643: the rect the page actually paints for a name - the text box plus the plate's bleed.
export function plateBox(box) {
  return { ...box, x: box.x - 2, y: box.y - 1, width: box.width + 4, height: box.height + 2 };
}

// PB-765: the box a placed capital label leaves behind for the next capital: the drawn plate plus a
// 3 px clear band. The finer search samples plates a couple of pixels apart, and two plates whose
// ink touches read as one name (pb138 caught Rome/Paris sharing ink at 1918 @2). `collides` allows a
// one-pixel touch, so plate + 3 px is the smallest reservation that keeps two plates' ink apart.
const LABEL_CLEARANCE = 3;
export function labelReserve(box) {
  return {
    x: box.x - (PLATE_BLEED_X + LABEL_CLEARANCE),
    y: box.y - (PLATE_BLEED_Y + LABEL_CLEARANCE),
    width: box.width + (PLATE_BLEED_X + LABEL_CLEARANCE) * 2,
    height: box.height + (PLATE_BLEED_Y + LABEL_CLEARANCE) * 2,
  };
}

export function capitalLabels(markers, view, opts = {}) {
  const out = [];
  if (!view) return out;
  const list = Array.isArray(markers) ? markers : [];
  const occupied = Array.isArray(opts.occupied) ? opts.occupied.slice() : [];
  // Every ring in the set is reserved before the first name is tried (PB-138), so a plate never
  // lands on a capital ring - this one's or a neighbour's.
  // PB-643: the reservation is the PLATE the page draws, not the text box inside it. A plate paints
  // a 2 px x-bleed and a 1 px y-bleed around the text (`plateRect` in the pb641 row), and on the
  // 1280x800 fit that bleed is what covered 1942 Moscow's and Washington's city squares: the text
  // box cleared the square by one pixel, the background did not. Rings and city squares are
  // therefore reserved bled; badges keep the plain box, which is the rule that was measured.
  occupied.push(...capitalRingBoxes(list, view).map(plateBox));
  // PB-144: ordinary city squares are reserved too. Before this the capital name pass knew nothing
  // about city markers, so a plate sat on a city's square and read as a renamed city.
  occupied.push(...citySquareBoxes(opts.sites, view, list).map(plateBox));
  const fontPx = Math.max(9, Math.round(view.scale * 0.75));
  // A badge standing on the capital covers its ring and several cells around it, so the name is
  // tried close to the ring first and then further out, past the badge (PB-069). Without this the
  // only free spot on an opening capital - the one with a garrison on it - is nowhere near the city.
  // PB-641: the badge floor is a SCREEN size (`BADGE_MIN_PX * dpr`) and the page passes it as
  // `badgeMinPx`; this pass read a `badgePx` key nothing set, so on a 2x canvas the rungs stayed
  // 14 px apart while the badges the caller reserved were 28 px wide - the search stepped over the
  // gaps it needed. Read either key, and fall back to the constant.
  const badge = Number(opts.badgeMinPx) || Number(opts.badgePx) || BADGE_MIN_PX;
  const perChar = Math.max(6, Math.round(fontPx * 0.62));
  // Every capital's ring centre, so a candidate can be scored against the whole set (PB-144).
  const rings = list.map((marker) => cellToPixel(marker.x, marker.y, view));
  const r = Math.max(3, view.scale * 2.4);
  const spread = [r + 3, r + 3 + badge * 0.7, r + 3 + badge * 1.4];
  // PB-144: the most constrained capital is placed first. Order in the payload is not a plan - 1942
  // Berlin has Warsaw's square east of it, Bonn's and Birmingham's west, and Moscow's ring close
  // enough that its only near-side cardinal spot is spoken for, while London three cells away had
  // three free spots; placing London first took the one plate Berlin could reach and pushed Berlin's
  // name 27 px down its own ring. Counting each capital's free candidates against the bare
  // reservation and placing the fewest first lets the crowded capital keep its near spot and makes
  // the roomier neighbour move instead.
  const pending = [];
  for (const marker of list) {
    const name = String(marker.name || "");
    if (!name) continue;
    const at = cellToPixel(marker.x, marker.y, view);
    if (at.x < -8 || at.x > view.viewW + 8 || at.y < -8 || at.y > view.viewH + 8) continue;
    const candidates = labelCandidates(name, perChar, fontPx, at.x, at.y, r, spread);
    const free = candidates.filter((box) => !outside(box, view) && !occupied.some((other) => collides(box, other)));
    pending.push({ marker, name, at, free: free.length });
  }
  pending.sort((a, b) => a.free - b.free);
  for (const entry of pending) {
    let box = placeTextLabel(entry.name, perChar, fontPx, { x: entry.at.x, y: entry.at.y, r, spread, badge }, view, occupied, rings);
    // PB-641: a plate further from its ring than five ring radii is not an adjacent label any
    // more; the dense fan is asked for a nearer free plate and wins only if it finds one. This is
    // what keeps a 2x canvas (28 px badges, so the three fixed rungs step over the gaps between
    // them) from parking a capital's name sixteen cells away with nothing tying it to the ring.
    // The bar is five ring radii (36 px at the fit, where r is 7.2) because the shipped placements
    // sit 19.5-29.5 px from their rings; a tighter bar would re-place labels that were never the
    // complaint, a looser one leaves the 49.5 px plate this rule exists to catch.
    if (box && box.ownGap > r * 5) {
      const near = rescueTextLabel(entry.name, perChar, fontPx, { x: entry.at.x, y: entry.at.y, r },
        view, occupied, rings, badge);
      if (near && near.ownGap < box.ownGap) box = near;
    }
    if (!box) continue;
    // PB-765: the reservation left for the next capital is the PLATE the page draws plus a small
    // clear band, not the text box. With the fine sweep two plates can be sampled a couple of pixels
    // apart, and two plates whose ink touches read as one name (pb138 caught Rome/Paris sharing ink
    // at 1918 @2). PB-643 already made rings and city squares reserve their plate; labels do the
    // same now, and `collides`' one-pixel slack is why the band is 3 px: the drawn plate is the text
    // box bled by (2,1), so plate + 3 px is the smallest box that keeps two plates' ink apart.
    occupied.push(labelReserve(box));
    entry.placed = true;
    out.push({ ...box, name: entry.name, x: box.x, y: box.y, fontPx, at: entry.at, ring: r, marker: entry.marker });
  }
  // PB-641: a capital whose every anchor is spoken for is DROPPED by the loop above - measured live
  // at 5969c48, Fit 1280x800, 1918 r0 blue: London and Paris were labelled and Berlin was not,
  // because seven red badges and Warsaw's city square ring its ring and the eight anchors the placer
  // tries all land on one of them. The nearest free plate is 11 px above Berlin's ring, but it sits
  // 16 px right of the "above" anchor, so the fixed eight never looked there. A starved capital is
  // now rescued by a denser fan - every 15 degrees round the ring, at growing radii - and the free
  // plate nearest its own ring wins, with the PB-144 leader line when that plate is still nearer a
  // neighbour's ring. A name on the map is the ticket's promise: a capital is found by its ring, the
  // name says which capital it is.
  for (const entry of pending) {
    if (entry.placed) continue;
    const box = rescueTextLabel(entry.name, perChar, fontPx, { x: entry.at.x, y: entry.at.y, r },
      view, occupied, rings, badge);
    if (!box) continue;
    occupied.push(labelReserve(box));
    out.push({ ...box, name: entry.name, x: box.x, y: box.y, fontPx, at: entry.at, ring: r, marker: entry.marker });
  }
  return out;
}

// Every spot the placer will try for a name, in preference order, as screen rects. Each distance is
// tried right, left, above, below, then the four diagonals, before the next distance: of two spots
// the same distance from the city the first is kept, so the layout stays stable and keeps as much of
// the original's "name to the right" habit as the free space allows.
function labelCandidates(text, perChar, height, x, y, r, spread = []) {
  const width = String(text).length * perChar;
  const boxH = Math.round(height * 1.15);
  const candidates = [];
  for (const d of (spread.length ? spread : [r + 3])) {
    candidates.push(
      { x: x + d, y: y - boxH / 2 },
      { x: x - d - width, y: y - boxH / 2 },
      { x: x - width / 2, y: y - d - boxH },
      { x: x - width / 2, y: y + d },
      // PB-144: the four diagonals come after the cardinals at the same distance. A capital packed
      // between two city squares (1942 Berlin: Warsaw east, Bonn and Birmingham west) had no free
      // cardinal spot nearer than the farthest rung, so its name drifted 27 px down its ring; the
      // diagonals are the same distance from the city and keep a plate on the near side of it.
      { x: x + d, y: y - d - boxH },
      { x: x + d, y: y + d },
      { x: x - d - width, y: y - d - boxH },
      { x: x - d - width, y: y + d },
    );
  }
  return candidates.map((spot) => ({
    x: Math.round(spot.x), y: Math.round(spot.y), width, height: boxH,
  }));
}

// A plate that leaves the canvas is not a plate: the page never clips a name, so the candidate is
// rejected and the next one tried (PB-138's AC3 ruling: no clamp path).
// PB-765: the eight anchors are a COARSE lattice. Berlin's nearest free plate on the 1918 round-0
// frame is 12.5 px from its ring at 17 px above it, but that spot sits 16 px right of the "above"
// anchor, so the fixed eight never sampled it and the placer took the second rung (19.5 px) - which
// is what forced pb641's slack to 3r. "Beside the ring" means the free slot nearest the ring, so
// this sweep samples the ring finely - every 10 degrees, every pixel of radius out to the farthest
// rung - and the scorer below picks the least gap among the free boxes, which is the closest free
// slot by construction. The eight anchors keep their order, so an exact tie still resolves to the
// shipped habit (right, left, above, below, then the diagonals); the sweep only ever wins with a
// strictly smaller gap. The sweep is bounded by the same outer rung, so it cannot park a name
// further out than the fixed lattice already could.
function closestSlotCandidates(text, perChar, height, x, y, r, outer) {
  const width = String(text).length * perChar;
  const boxH = Math.round(height * 1.15);
  const out = [];
  for (let radius = r + 3; radius <= outer; radius += 1) {
    for (let deg = 0; deg < 360; deg += 10) {
      const a = (deg * Math.PI) / 180;
      out.push({
        x: Math.round(x + Math.cos(a) * radius - width / 2),
        y: Math.round(y + Math.sin(a) * radius - boxH / 2),
        width, height: boxH,
      });
    }
  }
  return out;
}

function outside(box, view) {
  return box.x < 2 || box.y < 2
    || box.x + box.width > view.viewW - 2 || box.y + box.height > view.viewH - 2;
}

// Distance from a rect to a point, the same metric the ticket's measurement uses: zero when the
// point is inside the rect, otherwise the straight-line gap to the nearest edge or corner.
function rectPointGap(box, px, py) {
  const dx = Math.max(box.x - px, 0, px - (box.x + box.width));
  const dy = Math.max(box.y - py, 0, py - (box.y + box.height));
  return Math.hypot(dx, dy);
}

// PB-144: order-first placement picked the first free spot and never asked how far the chosen spot
// was from the city it names, so in 1942 "Berlin" sat 18 px from Berlin's ring and 10.8 px from
// Paris's - the nearest ring on screen to the word was the wrong capital's. Free candidates are now
// SCORED: one whose gap to its own ring is no larger than its gap to any other capital's ring wins
// the nearest of those; when no free spot can meet that (a dense neighbour set), the free spot
// nearest its own ring is used and carries a leader line back to it.
function placeTextLabel(text, perChar, height, { x, y, r, spread = [], badge = BADGE_MIN_PX }, view, occupied, rings = []) {
  const width = String(text).length * perChar;
  if (width + 4 > view.viewW) return null;
  const candidates = labelCandidates(text, perChar, height, x, y, r, spread);
  // PB-765: the fine sweep is appended after the eight anchors, so scoring can pick the same slot
  // the anchors pick (equal gap, anchors first by order) or a nearer one the anchors never sample.
  candidates.push(...closestSlotCandidates(text, perChar, height, x, y, r,
    spread.length ? spread[spread.length - 1] : r + 3 + badge * 1.4));
  const free = [];
  candidates.forEach((box, order) => {
    if (outside(box, view)) return;
    if (occupied.some((other) => collides(box, other))) return;
    free.push({ box, order });
  });
  if (!free.length) return null;
  const scored = free.map((entry) => {
    const own = rectPointGap(entry.box, x, y);
    let other = Infinity;
    for (const ring of rings) {
      // The city's own ring is not "another capital": compare cells, not distance, or a neighbour
      // whose centre somehow fell inside the box would be filtered out of the guard below.
      if (ring.x === x && ring.y === y) continue;
      const d = rectPointGap(entry.box, ring.x, ring.y);
      if (d < other) other = d;
    }
    return { ...entry, own, other };
  });
  const nearestOwnFirst = (a, b) => a.own - b.own || a.order - b.order;
  const qualifying = scored.filter((entry) => entry.own <= entry.other);
  const pick = (qualifying.length ? qualifying : scored).slice().sort(nearestOwnFirst)[0];
  return {
    ...pick.box,
    // PB-641: a plate that is not adjacent to its own ring gets the line too, even when it is still
    // the nearest ring to the word: a plate across open sea from "Berlin" reads as
    // a label for the sea. `r * 5` (36 px at the fit) is the same "adjacent" bar the caller uses
    // to ask the fan for a nearer plate.
    leader: qualifying.length === 0 || pick.own > r * 5,
    ownGap: Math.round(pick.own * 100) / 100,
    otherGap: Number.isFinite(pick.other) ? Math.round(pick.other * 100) / 100 : null,
  };
}

// PB-641: the rescue fan for a capital the eight fixed anchors could not place. Every 15 degrees
// round the ring at a growing radius, the box centred on that radius; the first radius with any
// free box supplies the candidates, and the one nearest its own ring wins (PB-144's scoring). The
// leader line is drawn when the plate is still nearer a neighbour's ring than its own, so a rescued
// name can never read as another capital's.
function rescueTextLabel(text, perChar, height, { x, y, r }, view, occupied, rings = [], badge = BADGE_MIN_PX) {
  const width = String(text).length * perChar;
  if (width + 4 > view.viewW) return null;
  const boxH = Math.round(height * 1.15);
  const step = Math.max(4, Math.round(r * 0.5));
  const maxRadius = r + Math.max(badge * 8, 40);
  const free = [];
  let order = 0;
  for (let radius = r + 3; radius <= maxRadius; radius += step) {
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg * Math.PI) / 180;
      const box = {
        x: Math.round(x + Math.cos(a) * radius - width / 2),
        y: Math.round(y + Math.sin(a) * radius - boxH / 2),
        width, height: boxH,
      };
      order += 1;
      if (outside(box, view)) continue;
      if (occupied.some((other) => collides(box, other))) continue;
      free.push({ box, order });
    }
    if (free.length) break;
  }
  if (!free.length) return null;
  const scored = free.map((entry) => {
    const own = rectPointGap(entry.box, x, y);
    let other = Infinity;
    for (const ring of rings) {
      if (ring.x === x && ring.y === y) continue;
      const d = rectPointGap(entry.box, ring.x, ring.y);
      if (d < other) other = d;
    }
    return { ...entry, own, other };
  });
  const nearestOwnFirst = (a, b) => a.own - b.own || a.order - b.order;
  const qualifying = scored.filter((entry) => entry.own <= entry.other);
  const pick = (qualifying.length ? qualifying : scored).slice().sort(nearestOwnFirst)[0];
  return {
    ...pick.box,
    leader: qualifying.length === 0 || pick.own > r * 5,
    ownGap: Math.round(pick.own * 100) / 100,
    otherGap: Number.isFinite(pick.other) ? Math.round(pick.other * 100) / 100 : null,
    rescued: true,
  };
}

// Closest point on a rect to a point, for a leader line's plate-side end.
function nearestPointOnRect(box, px, py) {
  return {
    x: Math.min(Math.max(px, box.x), box.x + box.width),
    y: Math.min(Math.max(py, box.y), box.y + box.height),
  };
}

export function paintCapitals(ctx, markers, view, opts = {}) {
  const list = Array.isArray(markers) ? markers : [];
  const r = Math.max(3, view.scale * 2.4);
  const labels = Array.isArray(opts.labels) ? opts.labels : capitalLabels(list, view, opts);
  // No plate unless the caller asks for one: the schematic fallback is pinned to the palette's own
  // colours, and a plate would be a colour the palette never emits.
  const plate = opts.plate || null;
  const ink = opts.ink || PIECE_INK.own;
  for (const marker of list) {
    const at = cellToPixel(marker.x, marker.y, view);
    ctx.strokeStyle = marker.color;
    ctx.lineWidth = Math.max(1, view.scale);
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (!labels.length) return list.length;
  // PB-144: a plate that could not sit nearer its own ring than any other capital's carries a
  // leader line back to that ring, stroked in the capital's own ink, so the association is on
  // screen instead of inferred from proximity. Drawn before the plates so plate ink covers its end.
  const leaders = labels.filter((label) => label && label.leader && label.at && label.marker);
  if (leaders.length && typeof ctx.beginPath === "function") {
    ctx.lineWidth = Math.max(1, Math.round(view.scale * 0.5));
    for (const label of leaders) {
      const at = label.at;
      const from = nearestPointOnRect(label, at.x, at.y);
      const dx = from.x - at.x;
      const dy = from.y - at.y;
      const d = Math.hypot(dx, dy) || 1;
      ctx.strokeStyle = label.marker.color || ink;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(at.x + (dx / d) * r, at.y + (dy / d) * r);
      ctx.stroke();
    }
  }
  for (const label of labels) {
    ctx.font = label.fontPx + "px Palatino, Georgia, serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    if (plate && typeof ctx.fillRect === "function") {
      ctx.fillStyle = plate;
      ctx.fillRect(label.x - 2, label.y - 1, label.width + 4, label.height + 2);
    }
    ctx.fillStyle = ink;
    if (typeof ctx.fillText === "function") ctx.fillText(label.name, label.x, label.y);
  }
  return list.length;
}

// The route a hovered order would take, drawn from the server's plan. `preview` is
// {from:{x,y}, to:{x,y}, path:[{x,y,pace}], rounds, error?}. A refusal draws the marker in
// the dark ink and no line; the sentence itself goes on the board note.
export const ROUTE_INK = "#ffd166";

// The route's cells with x UNWRAPPED across the seam. The server plans in wrapped columns (319 ->
// 0 is one step east); drawing each point at its own wrapped pixel made that step a line from one
// edge of the map to the other, so a 94-round sea route zig-zagged the whole board (PB-053, T-030).
// Unwrapping keeps the path one continuous line: `x` runs past 0 or past boardW and the painter
// blits the run at -boardW, 0 and +boardW so both edges of the seam show the part that belongs to
// them. Pure, so a test measures the drawn span without a canvas.
export function routePolyline(preview, view) {
  if (!preview) return [];
  const boardW = Math.max(1, Math.floor(Number(view && view.boardW) || BOARD_W));
  const cells = [];
  const from = preview.from;
  if (from && Number.isFinite(Number(from.x)) && Number.isFinite(Number(from.y))) {
    cells.push({ x: Number(from.x), y: Number(from.y) });
  }
  for (const step of Array.isArray(preview.path) ? preview.path : []) {
    if (!step || !Number.isFinite(Number(step.x)) || !Number.isFinite(Number(step.y))) continue;
    cells.push({ x: Number(step.x), y: Number(step.y) });
  }
  const to = preview.to;
  if (to && Number.isFinite(Number(to.x)) && Number.isFinite(Number(to.y))) {
    const last = cells[cells.length - 1];
    if (!last || wrapX(last.x, boardW) !== wrapX(Number(to.x), boardW) || last.y !== Number(to.y)) {
      cells.push({ x: Number(to.x), y: Number(to.y) });
    }
  }
  const points = [];
  let raw = null;
  let x = 0;
  for (const cell of cells) {
    if (raw === null) x = wrapX(cell.x, boardW);
    else x += wrapDelta(raw, cell.x, boardW);
    raw = cell.x;
    points.push({ x, y: cell.y, cellX: wrapX(cell.x, boardW), cellY: cell.y });
  }
  return points;
}

// The longest hop a route draws, in cells. A seam crossing is one cell (319 -> 0 is +1); before the
// unwrap it measured the whole board width. AC5 of T-030 asserts this stays under half the map.
export function routeSpan(preview, view) {
  const points = routePolyline(preview, view);
  let maxCells = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    const len = Math.hypot(dx, dy);
    if (len > maxCells) maxCells = len;
  }
  return { points: points.length, maxCells };
}

export const SELECT_MARK_INK = "#ffe066";

// Where the selected piece's mark goes, and how big. Exported so a test can assert the mark exists
// at the world fit and both zooms WITHOUT reading pixels back off a canvas.
export function selectionMarkFor(groups, view, opts = {}) {
  const selectedId = opts.selectedId;
  if (selectedId === undefined || selectedId === null) return null;
  const id = String(selectedId);
  const group = (Array.isArray(groups) ? groups : []).find((entry) => {
    if (!entry) return false;
    if (Array.isArray(entry.pieces) && entry.pieces.some((piece) => piece && String(piece.id) === id)) return true;
    return entry.top && String(entry.top.id) === id;
  });
  if (!group || !view) return null;
  const scale = Math.max(1, Number(view.scale) || 1);
  const badge = badgePx(scale, Number(opts.badgeMinPx) || BADGE_MIN_PX);
  const at = cellToPixel(wrapX(group.x, view.boardW || BOARD_W), group.y, view);
  // The mark's floor is a SCREEN size that scales with the cell: about three cells across, or the
  // badge plus a 4 px margin, whichever is bigger (T-030 AC8 item 3). A fixed few pixels read as a
  // flicker at the world fit and vanished beside a zoomed badge.
  const size = Math.max(scale * 3, badge + 8);
  // The pulse phase grows the ring by up to 3 px; the ring itself is always drawn, so the mark is
  // visible in a still screenshot at any phase and only breathes on screen.
  const pulse = Math.max(0, Math.min(1, Number(opts.pulse ?? opts.selectedPulse) || 0));
  return {
    x: at.x, y: at.y, size, half: size / 2 + 2 + 3 * pulse, pulse,
    ink: opts.ink || SELECT_MARK_INK, casing: "#0b0f14",
  };
}

// The selected piece's mark: a dark casing under a bright ring, plus a faint ring that expands with
// the pulse. The old white-only ring sat on the badge's own pale face and read as nothing (PB-051);
// casing + accent is legible on both map themes and at the world fit, where the badge is smallest.
export function paintSelectionMark(ctx, groups, view, opts = {}) {
  const mark = selectionMarkFor(groups, view, opts);
  if (!mark) return null;
  const { x, y, half } = mark;
  const ring = () => {
    ctx.beginPath();
    ctx.rect(Math.round(x - half) + 0.5, Math.round(y - half) + 0.5,
      Math.round(half * 2), Math.round(half * 2));
  };
  // PB-060: in a dense stack the old 1.8 px accent over a 4 px casing still read as a thin
  // flicker against the badges. Both strokes are wider now, and the casing stays under the accent
  // so the mark holds on light terrain and on the dark theme's ground alike.
  ring();
  ctx.strokeStyle = mark.casing;
  ctx.lineWidth = 5;
  ctx.stroke();
  ring();
  ctx.strokeStyle = mark.ink;
  ctx.lineWidth = 2.6;
  ctx.stroke();
  // The breathing half: a wider ring fading out as it grows, so the mark moves without the still
  // frame depending on where the pulse happens to be.
  const outer = half + 5 + 5 * mark.pulse;
  ctx.beginPath();
  ctx.rect(Math.round(x - outer) + 0.5, Math.round(y - outer) + 0.5,
    Math.round(outer * 2), Math.round(outer * 2));
  ctx.globalAlpha = 0.45 * (1 - mark.pulse);
  ctx.strokeStyle = mark.ink;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.globalAlpha = 1;
  return mark;
}

// An order that is on the wire but has not arrived yet stays on the map (T-030 AC8 item 2). The
// room frame carries the plan as `piece.path` (move.mjs writes it when the order lands), so the page
// draws the same path the server will walk: a thin line from the piece through every step, and a
// small hollow square on the destination. Without it an accepted order left the board unchanged and
// the player sent the same order again believing nothing had happened.
export function paintPendingOrders(ctx, room, view, opts = {}) {
  if (!room || !view) return 0;
  const you = room.you ? String(room.you) : "";
  const pieces = Array.isArray(room.pieces) ? room.pieces : [];
  const scale = Math.max(1, Number(view.scale) || 1);
  const widthCells = Math.max(1, Math.floor(Number(view.boardW) || BOARD_W));
  // The seam copies exist to put a run that leaves one edge back on the other. When the whole board
  // is on screen they are pure margin: they were the route lines drawn in the empty space beside a
  // zoomed-out map (PB-067), so they are skipped entirely.
  const offsets = widthCells * scale <= view.viewW ? [0] : [-widthCells * scale, 0, widthCells * scale];
  // PB-042 / PB-060: an order already on the wire is a reminder, not the news. Its line is thinner
  // than a hovered route's and is stroked under a half-opaque casing, so a fresh preview reads as
  // the bright line and the old paths stay legible without covering it.
  const width = Math.max(1.2, scale * 0.34);
  // PB-846: the layer answers two toggles now. Show Paths (PB-272) draws the wire's own `path`;
  // Show Destinations draws that AND the peacetime intent — `piece.destination`, the owner-only
  // slice view.mjs:451 sends for a unit holding a starting destination — as one segment from the
  // unit to the cell it was sent to. A unit with neither shows no line under either toggle. The
  // war path wins when a piece carries both (launchStartingDestinations clears the intent before
  // it issues the order, so the wire never carries both at once).
  const wantPaths = opts.showPaths === true;
  const wantDestinations = opts.showDestinations === true;
  let drawn = 0;
  for (const piece of pieces) {
    if (!you || !piece || String(piece.side) !== you) continue;
    const path = Array.isArray(piece.path) ? piece.path : [];
    let points = null;
    if (path.length && (wantPaths || wantDestinations)) {
      points = [{ x: piece.x, y: piece.y }, ...path];
    } else if (wantDestinations && piece.destination) {
      const dx = Number(piece.destination.x);
      const dy = Number(piece.destination.y);
      if (Number.isFinite(dx) && Number.isFinite(dy)) {
        points = [{ x: piece.x, y: piece.y }, { x: dx, y: dy }];
      }
    }
    if (!points) continue;
    // Only paths that reach the visible board are traced; the seam offsets put a wrapped run back
    // on screen instead of streaking it across the middle.
    for (const shift of offsets) {
      ctx.beginPath();
      points.forEach((step, i) => {
        const at = cellToPixel(wrapX(step.x, widthCells), Number(step.y), view);
        if (i === 0) ctx.moveTo(at.x + shift, at.y);
        else ctx.lineTo(at.x + shift, at.y);
      });
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
      ctx.lineWidth = width + 1;
      ctx.stroke();
      ctx.globalAlpha = 0.72;
      ctx.strokeStyle = opts.ink || ROUTE_INK;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const last = points[points.length - 1];
    const end = cellToPixel(wrapX(last.x, widthCells), Number(last.y), view);
    const half = Math.max(1.5, scale * 0.55);
    for (const shift of offsets) {
      const at = { x: end.x + shift, y: end.y };
      if (at.x < -half - 4 || at.x > view.viewW + half + 4) continue;
      ctx.beginPath();
      ctx.rect(Math.round(at.x - half) + 0.5, Math.round(at.y - half) + 0.5,
        Math.round(half * 2), Math.round(half * 2));
      ctx.fillStyle = opts.ink || ROUTE_INK;
      ctx.fill();
      ctx.strokeStyle = "#0b0f14";
      ctx.lineWidth = Math.max(1, scale * 0.28);
      ctx.stroke();
    }
    drawn += 1;
  }
  return drawn;
}

export function paintPreview(ctx, preview, view, opts = {}) {
  if (!preview) return 0;
  const v = view;
  const points = routePolyline(preview, v);
  const path = Array.isArray(preview.path) ? preview.path : [];
  const to = preview.to || (path.length ? path[path.length - 1] : null);
  const ink = preview.error ? PIECE_INK.enemy : (opts.ink || ROUTE_INK);
  const casing = opts.casing || "rgba(0, 0, 0, 0.65)";
  // Two passes: a dark casing under a bright line. At the whole-world fit a one-pixel hairline in
  // gold over pale terrain read as nothing at all (T-007 AC10), and the route a player is about to
  // send is the one thing on the map that must be legible. T-021 thinned it: the old 2 px floor
  // plus a 2 px casing read as a rope at fit and as a slab when zoomed in. The floor is still above
  // one pixel and the casing still carries it, at every zoom.
  const width = Math.max(1.25, v.scale * 0.5);

  // The unwrapped run is drawn at three offsets: the one the camera shows, and one map-width to
  // either side, so a route that leaves the east edge reappears at the west edge instead of
  // streaking across the board. The canvas clips the rest.
  const widthCells = Math.max(1, Math.floor(Number(v.boardW) || BOARD_W));
  // Same rule as the pending paths: with the whole board visible there is no seam to wrap, and a
  // shifted copy would only paint in the margins (PB-067).
  const offsets = widthCells * v.scale <= v.viewW ? [0] : [-widthCells * v.scale, 0, widthCells * v.scale];
  const trace = (shift) => {
    if (!points.length) return false;
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const at = cellToPixel(points[i].x, points[i].y, v);
      if (i === 0) ctx.moveTo(at.x + shift, at.y);
      else ctx.lineTo(at.x + shift, at.y);
    }
    return true;
  };

  for (const shift of offsets) {
    if (!trace(shift)) break;
    ctx.strokeStyle = casing;
    ctx.lineWidth = width + 1.5;
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  if (to && Number.isFinite(Number(to.x)) && Number.isFinite(Number(to.y))) {
    // The end marker: a filled diamond on a dark ring, so "this is where the order lands" is not a
    // hairline square nobody can see. T-021 thinned it with the line it ends. Drawn at every copy of
    // the seam the run occupies, so the marker is on screen when the route crosses.
    const base = cellToPixel(wrapX(to.x, v.boardW || BOARD_W), Number(to.y), v);
    const r = Math.max(2.5, v.scale * 1.2);
    for (const shift of offsets) {
      const at = { x: base.x + shift, y: base.y };
      if (at.x < -r || at.x > v.viewW + r) continue;
      ctx.beginPath();
      ctx.moveTo(at.x, at.y - r);
      ctx.lineTo(at.x + r, at.y);
      ctx.lineTo(at.x, at.y + r);
      ctx.lineTo(at.x - r, at.y);
      ctx.closePath();
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.lineWidth = Math.max(0.75, width * 0.45);
      ctx.strokeStyle = "#0b0f14";
      ctx.stroke();
    }
  }
  return path.length;
}

// One line under the canvas. Says plainly when the extract is absent.
//
// The count is what the seat can see, split into its own and the other side's (PM, room 3946: the
// footer used to say "43 pieces" on a board holding 60, because the view sends the seat's own units
// plus the enemy units in sight and nothing else). A "60 on board" figure is not in the payload on
// purpose - the server does not send a count of pieces a seat cannot see - so the line names the
// two numbers it honestly has instead of inventing the third.
export function pieceCounts(room) {
  const pieces = Array.isArray(room && room.pieces) ? room.pieces : [];
  const you = room && room.you ? String(room.you) : "";
  let own = 0;
  for (const piece of pieces) if (you && String(piece && piece.side) === you) own += 1;
  return { inSight: pieces.length, own, enemy: pieces.length - own };
}

// One line under the canvas. Says plainly when the map is incomplete. PB-427: the wording is the
// player's, not the pipeline's - no "extract", no cell/grid jargon; it counts what is in sight.
export function statusLine(board, room, result = {}) {
  if (result.mode === "schematic" || !result.mode) return EXTRACT_MISSING;
  const counts = pieceCounts(room);
  const round = Number(room && room.round);
  const clock = room && room.clock ? String(room.clock) : "held";
  const era = room && room.era ? String(room.era) : "";
  const tail = Number.isFinite(round) ? `round ${round} · clock ${clock}` : `clock ${clock}`;
  const seen = counts.inSight === 1 ? "1 piece in sight" : `${counts.inSight} pieces in sight`;
  return `Map · ${seen} · ${counts.own} yours · ${counts.enemy} the other side · ${era ? era + " · " : ""}${tail}`;
}

// ---- intel scan (T-022, Q51) -----------------------------------------------------------
//
// The measured pass (scan.mjs): the ground greys out, one bar sweeps left to right in 15.85 s,
// and an enemy unit is on screen only while the bar covers its column. `opts.scan` carries the
// state computed from the wall clock plus the ids that are on the board *because of the scan* --
// units the seat can already see by sight are left alone, or the sweep would hide its own army.

// The board as a rect in view pixels, clamped to the viewport: shade and bar are drawn over the
// ground that is actually on screen, not over the whole canvas.
function boardRect(view) {
  const a = cellToPixel(0, 0, view);
  const b = cellToPixel(view.boardW || BOARD_W, view.boardH || BOARD_H, view);
  const x0 = Math.max(0, Math.min(a.x, b.x));
  const x1 = Math.min(view.viewW, Math.max(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const y1 = Math.min(view.viewH, Math.max(a.y, b.y));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

export function paintScanShade(ctx, view) {
  const rect = boardRect(view);
  if (rect.width <= 0 || rect.height <= 0) return 0;
  ctx.save();
  ctx.fillStyle = SCAN.shade;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
  return 1;
}

// The bar is not clamped to the board: it enters from off the left edge and leaves past the right,
// so the first and last columns get the same dwell as the middle. It is painted ONCE and clipped to
// the board rect (PB-159, Q51). An earlier version also blitted copies at -width and +width, as the
// route polyline does: near trail 0 the +width copy landed on the right edge and near the seam the
// -width copy landed on the left, which is the edge pair the original never shows. Klondike does not
// wrap a pass; the seam is a map edge, not a doorway.
export function paintScanBar(ctx, state, view) {
  if (!state || !state.spec) return 0;
  const rect = boardRect(view);
  if (rect.width <= 0 || rect.height <= 0) return 0;
  const scale = Math.max(1, Number(view.scale) || 1);
  const barPx = state.spec.barCells * scale;
  const originX = cellToPixel(0, 0, view).x;
  const x = originX + state.trail * scale;
  // The bar body is what decides whether the frame has a bar. At lead 0 the body is still fully off
  // the left edge, as the capture shows; the soft edge is only drawn as part of a visible bar.
  const edge = Math.max(1, scale);
  const left = Math.max(0, rect.x);
  const right = left + rect.width;
  if (x + barPx <= left || x >= right) return 0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, rect.y, rect.width, rect.height);
  ctx.clip();
  ctx.fillStyle = SCAN.barInk;
  ctx.fillRect(x, rect.y, barPx, rect.height);
  // A soft edge each side, so the bar reads as light on the map rather than a pasted rectangle.
  ctx.fillStyle = SCAN.barEdge;
  ctx.fillRect(x - edge, rect.y, edge, rect.height);
  ctx.fillRect(x + barPx, rect.y, edge, rect.height);
  ctx.restore();
  return 1;
}

// Which pieces the board draws while a scan is armed: the gate itself lives in scan.mjs (PB-394
// re-cut) so the E2E hook and this painter read ONE producer. Re-exported here because the painter's
// callers and T-022's pin import it from this module.
export { scanVisiblePieces } from "./scan.mjs";

// PB-443: the "Unit Path" caption over a hovered unit's remaining route (manual Monitor Four). It
// sits above the route's first point, in the theme's route ink with a dark halo so it reads on any
// terrain, and it is drawn only on the blink's visible phase (paintMatch gates the call).
//
// PB-454: the caption is a LABEL over the board, not part of the route, so paintMatch calls it after
// the badge/label stack (`pieces`, `siteTicks`, `capitals`, `labels`, `selection`) and lists it in
// `layers`. Two reasons, measured on live: (a) the caption is centred on the hovered unit's OWN first
// cell and bottom-anchored just above it, so it sits directly under that unit's badge - before this
// card the badge itself truncated it to "Unit P...", not only a neighbouring one; (b) a plate in the
// theme's label plate ink behind the word keeps it readable where the halo alone is not enough over a
// stacked badge or terrain. The plate is drawn only when the caller passes one, so a caller with no
// theme (a node leg) still gets the halo'd text.
export function paintUnitPathCaption(ctx, preview, view, opts = {}) {
  if (!preview || !ctx) return 0;
  const steps = Array.isArray(preview.path) ? preview.path : [];
  const first = preview.from || steps[0] || preview.to || null;
  if (!first || !Number.isFinite(Number(first.x)) || !Number.isFinite(Number(first.y))) return 0;
  const caption = String(opts.caption || "Unit Path");
  const at = cellToPixel(wrapX(Number(first.x), Number(view.boardW) || BOARD_W), Number(first.y), view);
  const scale = Math.max(1, Number(view.scale) || 1);
  const size = Math.max(9, Math.min(16, Math.round(scale * 0.55)));
  ctx.save();
  ctx.font = "600 " + size + "px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const x = at.x;
  const y = Math.max(size + 3, at.y - scale * 0.55);
  // PB-454: the backing plate, in the same ink the city names use for theirs (theme.labelPlate).
  const plate = opts.plate || null;
  if (plate) {
    let half = size * 0.62 * caption.length / 2; // monospace fallback: ~0.62em per glyph
    if (typeof ctx.measureText === "function") {
      const measured = ctx.measureText(caption);
      if (measured && Number.isFinite(Number(measured.width))) half = Number(measured.width) / 2;
    }
    const padX = Math.max(2, size * 0.3);
    const padY = Math.max(1.5, size * 0.2);
    ctx.fillStyle = plate;
    ctx.fillRect(x - half - padX, y - size - padY, (half + padX) * 2, size + padY * 2);
  }
  ctx.lineWidth = Math.max(2, size / 4);
  ctx.strokeStyle = "rgba(4, 10, 18, 0.85)";
  ctx.strokeText(caption, x, y);
  ctx.fillStyle = (opts.theme && opts.theme.routeInk) || "#ffd43b";
  ctx.fillText(caption, x, y);
  ctx.restore();
  return 1;
}

// Draws the whole match onto a 2d context: grid (or schematic), capitals, then
// the pieces the room view sent. Returns what it did so the page and the test
// can tell a real grid from the fallback.
export function paintMatch(ctx, board, room, opts = {}) {
  const view = opts.view || fitViewport(opts.availW, opts.availH, opts.boardW, opts.boardH);
  ctx.clearRect(0, 0, view.viewW, view.viewH);

  // The theme is a table of inks, never a rule: the grid, the cell ids, the sites, the pieces and
  // the camera are the caller's, so switching theme cannot move anything (T-019 AC1).
  const theme = opts.theme || themeById(opts.themeId || "D");
  const schematic = !board || board.source === "missing" || !Array.isArray(board.cells);
  let mode = "cells";
  let painted = 0;

  let fogged = 0;
  let political = 0;
  let tally = null;
  let siteInk = 0;
  // PB-503: the concealed board's site markers, painted from the seat's own rows after the terrain.
  let siteCells = 0;
  // The scan bar's rect count, reported in the frame (painted under the pieces, above the shade).
  let scanBar = 0;
  // The layer list records the painter's own order, so a pin can hold the order rather than the
  // presence of a call. `cells` and `fog` are in it: terrain and fog are layers a player can see,
  // and leaving them out let a re-order of the fill pass every pin (see the T-018 AC4 follow-up).
  const layers = [];
  if (!schematic) {
    painted = paintCells(ctx, eraGround(board, room), view, { theme });
    if (painted === 0) mode = "schematic";
    else {
      layers.push("cells");
      // PB-503: the concealed era's squares come from the seat's site rows, not from the grid - the
      // grid is the archive's bare terrain. Painted here so site ink sits under the fog (a site the
      // seat cannot see must not be given away by its marker) and under every piece.
      if (concealedRoom(board, room)) {
        siteCells = paintConcealedSites(ctx, room && room.sites, view, { theme });
        if (siteCells) layers.push("siteCells");
      }
      // PB-375: the terrain view carries the site owners too (manual L144). Painted on the ground
      // and before the fog, and only where that view is what the player is looking at.
      if (opts.viewMode === "terrain") {
        siteInk = paintSiteOwnerInk(ctx, room && room.sites, view,
          { palette: theme.ownership, casing: theme.labelPlate });
        if (siteInk) layers.push("siteOwnerInk");
      }
      // Show Ownership goes down on the ground and UNDER the fog: the fill is a base layer, but a
      // cell the seat cannot see has to stay unreadable. Painted after the fog, the fill covered
      // every unknown cell and the ownership view showed a fully lit world.
      if (opts.viewMode === "political") {
        const ownership = room && room.ownership;
        if (ownership && ownership.ready && board && board.territory && Array.isArray(ownership.owners)) {
          political = paintOwnership(ctx, board.territory, ownership.owners, board, view,
            { ...opts, palette: theme.ownership });
          tally = ownershipTally(ownership.owners);
        } else {
          const patches = politicalSites(room && room.sites, view);
          political = paintPolitical(ctx, patches, view);
          tally = politicalTally(patches);
        }
        layers.push("ownership");
      }
      if (opts.fog) {
        fogged = paintFog(ctx, view, opts.fog.lit, opts.fog.seen);
        layers.push("fog");
      }
      // The scan's shade goes over ground and fog and under every piece, so a unit the bar is
      // revealing reads as light on a grey map (Q51: the original greys the whole viewport).
      if (opts.scan && opts.scan.state && opts.scan.active !== false) {
        paintScanShade(ctx, view);
        layers.push("scanShade");
        // The bar is light on the grey ground, UNDER the pieces: a unit the scan reveals has to be
        // visible inside the band, and an opaque bar painted last hid exactly that (T-022, 7650).
        scanBar = paintScanBar(ctx, opts.scan.state, view);
        layers.push("scanBar");
      }
    }
  } else {
    mode = "schematic";
  }

  if (mode === "schematic") {
    // The schematic painter draws at the origin, so this path stays unpanned.
    const flat = { ...view, left: 0, top: 0 };
    paintBoard(ctx, board || { width: view.boardW, height: view.boardH }, { scale: view.scale, theme });
    const flatLayers = ["board"];
    // PB-457: this early return used to hardcode a six-token layer list and paint neither the hover
    // route nor its caption, so on a board with missing cells the "Unit Path" label did not exist at
    // all. It now paints the same stack in the same order as the full board: ground, the orders
    // already on the wire, the preview, the route the player is hovering UNDER the pieces, then the
    // badges, the selection and the capital marks, and last of the map layers the caption over them.
    // PB-846: Show Destinations opens the same layer — the war arm draws the paths, the peace arm
    // draws the intent segments — so the gate opens on either toggle.
    const pending = (opts.showPaths || opts.showDestinations)
      ? paintPendingOrders(ctx, room, flat, opts) : 0;
    flatLayers.push("pending");
    const preview = paintPreview(ctx, opts.preview, flat, opts);
    flatLayers.push("preview");
    const hoverStatus = opts.hoverPathStatus || null;
    const hoverVisible = !hoverStatus || hoverStatus.visible !== false;
    const hoverPath = hoverVisible
      ? paintPreview(ctx, opts.hoverPath || null, flat, { ...opts, ink: theme.routeInk, casing: theme.routeCasing })
      : 0;
    if (hoverPath) flatLayers.push("hoverPath");
    const groups = paintPieces(ctx, room && room.pieces, flat, opts);
    const selection = paintSelectionMark(ctx, groups, flat, opts);
    const pieces = Array.isArray(room && room.pieces) ? room.pieces.length : 0;
    const capitals = paintCapitals(ctx, capitalMarkers(board, room), flat, capitalOpts(flat, theme, opts));
    flatLayers.push("pieces");
    flatLayers.push("selection");
    flatLayers.push("capitals");
    let hoverCaption = 0;
    if (hoverPath && hoverStatus) {
      hoverCaption = paintUnitPathCaption(ctx, opts.hoverPath, flat, {
        caption: hoverStatus.caption || "Unit Path", theme, plate: theme.labelPlate,
      });
      if (hoverCaption) flatLayers.push("hoverPathCaption");
    }
    return { mode, painted: 0, pieces, groups: groups.length, capitals, preview, pending, hoverPath,
      hoverCaption, selection, theme: theme.id, layers: flatLayers,
      message: EXTRACT_MISSING, view: flat };
  }

  if (opts.sightAt && Number(opts.sight) > 0) {
    paintSightRing(ctx, opts.sightAt, view, opts.sight, opts.ringColor || theme.selectionInk, opts.sightR2);
  }
  // PB-378: the crisis jump rings the cell the message names, for as long as the page says. It is
  // the same ring the sight view draws, at radius 1 - the cell and its immediate neighbours - and it
  // is drawn on the cell the seat's own log already reported, so it cannot reveal anything the
  // message did not (AC d).
  let crisis = 0;
  if (opts.crisisAt && Number.isFinite(Number(opts.crisisAt.x)) && Number.isFinite(Number(opts.crisisAt.y))) {
    paintSightRing(ctx, opts.crisisAt, view, 1, opts.crisisInk || theme.selectionInk);
    crisis = 1;
    layers.push("crisis");
  }
  // PB-774: the round-end dispatch pick's marker. One cell, ringed the way the crisis jump rings one
  // (the same painter, radius 1), for the computer side's pick and only at message level 3 - the page
  // has already applied both gates (web/public/dispatch.mjs) and hands this a cell or null. The exe's
  // own draw is `FUN_3711_0fb2(x, y, 7, side)` plus the `0xfb` printer at decompiled.c 9534-9541;
  // what it draws is a mark on one cell, which is what this is.
  let dispatch = 0;
  if (opts.dispatch && Number.isFinite(Number(opts.dispatch.x)) && Number.isFinite(Number(opts.dispatch.y))) {
    dispatch = paintSightRing(ctx, opts.dispatch, view, 1, opts.dispatchInk || DISPATCH_INK) ? 1 : 0;
    if (dispatch) layers.push("dispatch");
  }
  // PB-537 R2: the blast flash, drawn from the nuke event's own list for one frame (the page clears
  // it on the next repaint). Under the paths and the badges, over the ground.
  let blastFlash = 0;
  if (opts.blastFlash) {
    blastFlash = paintBlastFlash(ctx, opts.blastFlash, view, { ink: opts.blastFlashInk });
    if (blastFlash) layers.push("blastFlash");
  }
  // Old orders first and on the ground (PB-060): a path already on the wire belongs under the
  // pieces and under the route the player is hovering now, or the newest line is the one that
  // disappears into the clutter.
  // PB-272: Show Paths is the manual's own display command (p.32, "each unit's path is shown as a
  // line on the screen (this works in zoom as well)"), and it is a display toggle — off by default
  // is this port's choice (PB-456: the note lives here, not in the button's tooltip). It gates the
  // own-unit order lines that were painted unconditionally before; nothing about the order changes,
  // only whether the line is drawn.
  // PB-846: the manual's OTHER display command (p.21) opens the same gate: Show Destinations draws
  // the war paths and the peacetime intent segments alike, so the layer is reached by either key.
  const pending = (opts.showPaths || opts.showDestinations)
    ? paintPendingOrders(ctx, room, view, { ...opts, ink: theme.routeInk }) : 0;
  layers.push("pending");
  const preview = paintPreview(ctx, opts.preview, view, { ...opts, ink: theme.routeInk, casing: theme.routeCasing });
  layers.push("preview");
  // PB-272: the hovered unit's route, both sides, read from `room.routes`. An enemy's entry is
  // already the server's `enemyRouteSteps` slice (web/server/view.mjs:105, config/game.json:436 = 3), so the page
  // draws what it is given and holds no cap of its own.
  // PB-443: the hovered unit's own "Unit Path". `hoverPathStatus` is the page's blink phase for the
  // caption and the line (unitpath.mjs); when the phase is dark neither is drawn, so the route reads
  // as blinking rather than as two independent animations.
  const hoverStatus = opts.hoverPathStatus || null;
  const hoverVisible = !hoverStatus || hoverStatus.visible !== false;
  const hoverPath = hoverVisible
    ? paintPreview(ctx, opts.hoverPath || null, view, { ...opts, ink: theme.routeInk, casing: theme.routeCasing })
    : 0;
  if (hoverPath) layers.push("hoverPath");
  // PB-454: the caption is DEFERRED to after the badge/label stack (see the paint order below). The
  // route line stays here, under the pieces, where a path belongs; only the word moves up.
  const hoverCaptionWanted = hoverPath && hoverStatus ? { caption: hoverStatus.caption || "Unit Path", preview: opts.hoverPath } : null;
  // PB-224: the satellite picture is a layer under the badges, and it is only drawn in the Show
  // Satellites view. The badges themselves are in `room.pieces` because the page merges the orbital
  // list into it before painting (app.js piecesOnScreen).
  let satelliteRings = 0;
  if (opts.viewMode === "satellites") {
    satelliteRings = paintSatelliteRings(ctx, opts.satellites || (room && room.satellites) || [], view, opts);
    layers.push("satellites");
  }
  const groups = paintPieces(ctx, drawnPieces(room && room.pieces, opts.scan, opts.own), view, opts);
  const pieces = Array.isArray(room && room.pieces) ? room.pieces.length : 0;
  // A badge is never smaller than its floor, so one can cover the city square it stands on. The
  // sites under badges get their own cell tick back after the pieces are painted: the city has to
  // stay visible on the board even when a garrison is standing on it (PB-029, T-014 AC7).
  layers.push("pieces");
  // In Show Ownership the fill has taken the ground the terrain view drew its cities on, so every
  // site gets a mark of its own and not only the ones a badge happens to sit on (PB-068).
  const siteTicks = paintSiteTicks(ctx, room && room.sites, groups, view, {
    everyVisible: opts.viewMode === "political",
    theme,
  });
  layers.push("siteTicks");
  // Names are placed, not stamped: a capital's name starts at the readable zoom and takes a free
  // spot around its ring (PB-026, PB-069), and city names then avoid both the badges and the
  // capital names.
  const occupied = badgeBoxes(groups, view, opts);
  const capitalMarks = capitalMarkers(board, room);
  // PB-144: the capital name pass reserves ordinary city squares as well as the rings, so a plate
  // cannot read as a renamed city. `board.sites` is the payload's own site list (kind: "city").
  const capLabels = capitalLabels(capitalMarks, view,
    { occupied, sites: board && board.sites, badgeMinPx: opts.badgeMinPx });
  const capitals = paintCapitals(ctx, capitalMarks, view,
    { labels: capLabels, plate: theme.labelPlate, ink: theme.labelInk });
  layers.push("capitals");
  // City names avoid the badges, the capital names and every capital ring (PB-138): a ring is the
  // only ownership cue a capital has at the fit zoom, so no plate may cover one.
  const labels = visibleLabels(room && room.sites, view, {
    groups,
    occupied: [
      ...occupied,
      ...capitalRingBoxes(capitalMarks, view),
      ...capLabels.map((label) => ({ x: label.x, y: label.y, width: label.width, height: label.height })),
    ],
  });
  const labelled = paintLabels(ctx, opts.atlas, labels,
    { ink: theme.labelInk, plate: theme.labelPlate });
  layers.push("labels");
  const selection = paintSelectionMark(ctx, groups, view, { ...opts, ink: theme.selectionInk });
  layers.push("selection");
  // PB-454: the "Unit Path" caption goes here, AFTER the badges and their labels, so the full word
  // reads over a stacked or adjacent badge instead of being clipped to "Unit P..." - the caption is
  // centred over the hovered unit's own first cell, which is exactly where its badge is. The plate is
  // the theme's label plate ink, the same backing a city name gets. One layer token, so a pin can
  // hold the ORDER (`pieces` before `hoverPathCaption`) and not just the call.
  let hoverCaption = 0;
  if (hoverCaptionWanted) {
    hoverCaption = paintUnitPathCaption(ctx, hoverCaptionWanted.preview, view, {
      caption: hoverCaptionWanted.caption, theme, plate: theme.labelPlate,
    });
    if (hoverCaption) layers.push("hoverPathCaption");
  }
  // The insert box goes last: it is a panel over the map, not part of the ground.
  let satellites = 0;
  if (opts.viewMode === "satellites") {
    satellites = paintSatelliteInset(ctx, opts.satellites || (room && room.satellites) || [], view, opts);
    layers.push("satelliteInset");
  }
  return { mode, painted, fogged, pieces, groups: groups.length, scanBar,
    siteTicks, siteInk, siteCells, capitals, labels: labelled,
    // PB-641: the capital names this frame put on the map, so a leg or a test can read the drawn
    // set instead of a pixel (the canvas cannot be read back).
    capitalNames: capLabels.map((label) => label.name),
    political, tally, preview, pending, hoverPath, hoverCaption, selection, crisis, dispatch, layers, theme: theme.id, message: "", view,
    satelliteRings, satellites, blastFlash };
}

// --- Show Satellites (PB-224 AC5, manual p.29 L924) -------------------------------------------
//
// The original's "Show Satellites" command draws the orbital picture: the insert box, and each
// satellite with the circle it scans. This build keeps the satellites in `room.satellites` (they fly
// above the board, so they never enter the ground piece list), and this layer draws the rings under
// the badges plus one list box over everything. It is a VIEW: nothing here changes a rule, and the
// page still paints terrain/ownership exactly as before underneath.
const SAT_INK = Object.freeze({ blue: "#6bd0ff", red: "#ff6b6b", box: "rgba(6,12,20,0.82)", edge: "#cfe8ff", text: "#eaf4ff" });

export function paintSatelliteRings(ctx, sats, view, opts = {}) {
  if (!Array.isArray(sats) || !view) return 0;
  const scale = Math.max(1, Number(view.scale) || 1);
  const width = Math.max(1, scale * 0.14);
  let drawn = 0;
  for (const sat of sats) {
    if (!sat || !Number.isFinite(Number(sat.x)) || !Number.isFinite(Number(sat.y))) continue;
    const radius = Math.max(1, Number(sat.radius) || 0);
    const at = cellToPixel(wrapX(sat.x, view.boardW || BOARD_W), sat.y, view);
    const ink = SAT_INK[sat.side === "red" ? "red" : "blue"];
    ctx.save();
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = width;
    ctx.setLineDash([Math.max(2, scale * 0.6), Math.max(2, scale * 0.5)]);
    ctx.beginPath();
    // A circle of `radius` CELLS: centre on the cell, not the pixel corner.
    ctx.arc(at.x + scale / 2, at.y + scale / 2, (radius + 0.5) * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    drawn += 1;
  }
  return drawn;
}

// PB-537 R2: the exe's cosmetic blast flash. decompiled.c 12212-12224 gives every SURVIVING unit
// inside FUN_188b_0216(aim, piece) < 0x1E one animation frame; the nuke event carries that list and
// the page paints it, then takes it away on the next repaint. Nothing here reads or writes a rule:
// the cells come from the event, and the burst sits on ground zero. It is painted under the paths so
// a route or a badge is never buried by decoration.
export const BLAST_FLASH_INK = "#ffd27a";

// PB-774: the round-end dispatch pick's marker ink. Amber, so it reads as a dispatch note rather
// than as the crisis ring's selection ink or the blast flash's paler gold.
export const DISPATCH_INK = "#ffb454";

export function paintBlastFlash(ctx, flash, view, opts = {}) {
  if (!flash || !view) return 0;
  const scale = Math.max(1, Number(view.scale) || 1);
  const ink = opts.ink || BLAST_FLASH_INK;
  const cells = Array.isArray(flash.cells) ? flash.cells : [];
  let drawn = 0;
  ctx.save();
  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.5;
  for (const cell of cells) {
    if (!cell || !Number.isFinite(Number(cell.x)) || !Number.isFinite(Number(cell.y))) continue;
    const at = cellToPixel(wrapX(Number(cell.x), view.boardW || BOARD_W), Number(cell.y), view);
    ctx.fillRect(at.x, at.y, Math.max(1, scale), Math.max(1, scale));
    drawn += 1;
  }
  const x = Number(flash.x);
  const y = Number(flash.y);
  if (Number.isFinite(x) && Number.isFinite(y)) {
    const at = cellToPixel(wrapX(x, view.boardW || BOARD_W), y, view);
    const mx = at.x + scale / 2;
    const my = at.y + scale / 2;
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(1, scale * 0.2);
    ctx.beginPath();
    ctx.arc(mx, my, scale * 2.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(mx - scale * 3.2, my);
    ctx.lineTo(mx + scale * 3.2, my);
    ctx.moveTo(mx, my - scale * 3.2);
    ctx.lineTo(mx, my + scale * 3.2);
    ctx.stroke();
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    ctx.arc(mx, my, scale * 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  return drawn;
}

// The insert box: who has a satellite up, where, and how much fuel is left. A player who can see a
// radius on the map but not the fuel cannot tell which sweep is the last one.
export function paintSatelliteInset(ctx, sats, view, opts = {}) {
  const list = Array.isArray(sats) ? sats.filter((sat) => sat && sat.orbit !== false) : [];
  const scale = Math.max(1, Number(view.scale) || 1);
  const line = Math.max(9, Math.round(scale * 1.4));
  const pad = Math.round(line * 0.6);
  const rows = list.length ? list.length : 1;
  const width = Math.round(Math.max(120, line * 15));
  const height = Math.round(pad * 2 + line * (rows + 1));
  const x = 6;
  const y = Math.max(6, view.viewH - height - 6);
  ctx.save();
  ctx.fillStyle = SAT_INK.box;
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = SAT_INK.edge;
  ctx.lineWidth = Math.max(1, scale * 0.1);
  ctx.strokeRect(x, y, width, height);
  ctx.fillStyle = SAT_INK.text;
  ctx.font = line + "px monospace";
  ctx.textBaseline = "top";
  ctx.fillText("SATELLITES", x + pad, y + pad);
  let row = 1;
  if (!list.length) {
    ctx.fillText("none in orbit", x + pad, y + pad + line * row);
  } else {
    for (const sat of list) {
      ctx.fillStyle = SAT_INK[sat.side === "red" ? "red" : "blue"];
      const where = Number(sat.x) + "," + Number(sat.y);
      // PB-377: a killer has no booster fuel to report - it has a DESTINATION, and the point it will
      // go off at is the one fact the player needs while it is in flight.
      const killer = String(sat.kind) === "killerSat";
      const to = sat.target && Number.isFinite(Number(sat.target.x))
        ? Number(sat.target.x) + "," + Number(sat.target.y)
        : "?";
      ctx.fillText(killer
        ? sat.side + " " + where + " killer -> " + to
        : sat.side + " " + where + " fuel " + (Number(sat.fuel) || 0) + "/" + (Number(sat.fuelCapacity) || 0),
        x + pad, y + pad + line * row);
      row += 1;
    }
  }
  ctx.restore();
  return list.length;
}

// The badge boxes as screen rects: what a name must not be drawn over.
// Exported for PB-641's node test: it must reserve exactly what the frame reserves, or it grades a
// different board than the one the player sees.
export function badgeBoxes(groups, view, opts = {}) {
  const out = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    const box = badgeFootprint(group, view, opts);
    if (!box) continue;
    const a = cellToPixel(wrapX(box.x0, view.boardW || BOARD_W), box.y0, view);
    const b = cellToPixel(wrapX(box.x1, view.boardW || BOARD_W), box.y1, view);
    out.push({ x: a.x, y: a.y, width: Math.max(2, b.x - a.x), height: Math.max(2, b.y - a.y) });
  }
  return out;
}

// The schematic fallback keeps the palette's own colours only (its pin refuses an invented one), so
// it takes the names but no plate and no theme label ink.
function capitalOpts(view, theme, opts = {}) {
  return { ...opts, plate: null, ink: PIECE_INK.own };
}

// Re-exported so the page and the test read one name for the live table.
export { PALETTE, SCHEMATIC };
