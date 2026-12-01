// PB-457: the schematic board paints the hover route and its caption in the full board's order.
//
// `paintMatch` has two paths. The full board paints ground, orders, preview, the hovered route UNDER
// the pieces, then pieces/siteTicks/capitals/labels/selection, and the "Unit Path" caption over that
// stack (PB-443, PB-454). The schematic path — taken when there is no extract, `board.source ===
// "missing"`, or no cells — returned early with a hardcoded six-token layer list and painted neither
// the route nor the caption, so a hovered unit on a missing-cell board had no "Unit Path" label at
// all, and no layer token existed for a test to pin.
//
// Graded here (a recording 2d context, no DOM):
//   1. the schematic frame takes the schematic path and says so (`mode`, `message`);
//   2. it paints the hover route and lists `hoverPath`, and `hoverPath` < `pieces` — the line stays
//      under the badges, the same relation the full board holds;
//   3. it paints the caption and lists `hoverPathCaption`, after `pieces`, `selection` and `capitals`;
//   4. the word actually reached the canvas (the caption text event exists), and the else-branch is
//      still honest: no status means the route draws and the caption does not, and the blink's dark
//      phase means neither does;
//   5. the tokens are the SAME names the full board uses — a rename here would silently unpin the
//      order, so both frames' tokens are compared.
import { BOARD_H, BOARD_W, fitViewport, paintMatch } from "../../public/render.mjs";
import { EXTRACT_MISSING } from "../../public/paint.mjs";
import { themeById } from "../../public/themes.mjs";
import { UNIT_PATH_CAPTION } from "../../public/unitpath.mjs";

export const name = "pb457_schematic_path";

function fail(message) {
  throw new Error(message);
}

function guard(cond, message) {
  if (!cond) fail(message);
}

// A 2d context that records the draws this card is about. measureText returns a width so the caption's
// plate can be drawn without a canvas.
function recorder() {
  const events = [];
  const noop = () => {};
  const ctx = {
    _fill: "", _stroke: "", lineWidth: 1, font: "", globalAlpha: 1, textAlign: "", textBaseline: "",
    set fillStyle(value) { this._fill = value; },
    get fillStyle() { return this._fill; },
    set strokeStyle(value) { this._stroke = value; },
    get strokeStyle() { return this._stroke; },
    measureText(text) { return { width: String(text).length * 8.2 }; },
    fillRect(x, y, w, h) { events.push({ kind: "rect", x, y, w, h, color: this._fill }); },
    fillText(text, x, y) { events.push({ kind: "text", text, x, y, color: this._fill }); },
    strokeText(text, x, y) { events.push({ kind: "halo", text, x, y }); },
    clearRect: noop, beginPath: noop, closePath: noop, arc: noop, rect: noop, moveTo: noop,
    lineTo: noop, stroke: noop, fill: noop, save: noop, restore: noop, setLineDash: noop,
    translate: noop, clip: noop, createLinearGradient: () => ({ addColorStop: noop }),
  };
  return { ctx, events };
}

function tank(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength: 99, maxStrength: 100, transport: false,
    entrenched: false, pinned: false,
  };
}

export async function run() {
  // A board with MISSING cells: this is the branch the card names, and the one the page takes when
  // the extract is absent. `source: "missing"` is the page's own signal (render.mjs).
  const schematicBoard = { source: "missing", width: BOARD_W, height: BOARD_H };
  // The same room on a real grid, so the two frames can be compared token for token.
  const realBoard = {
    source: "extract", width: BOARD_W, height: BOARD_H,
    terrain: ["ocean", "plain", "city", "capital"],
    cells: new Array(BOARD_W * BOARD_H).fill(0),
  };
  const mover = tank("blue:tank:457", "blue", 176, 53);
  const room = { you: "blue", round: 7, clock: "playing", pieces: [mover], sites: [], routes: {}, satellites: [] };
  const view = fitViewport(1200, 720, BOARD_W, BOARD_H);
  const hoverPath = { from: { x: 176, y: 53 }, path: [{ x: 177, y: 53 }, { x: 178, y: 53 }], to: { x: 178, y: 53 } };
  const hoverPathStatus = { caption: UNIT_PATH_CAPTION, moving: "Moving", visible: true };
  const opts = { view, own: "blue", hoverPath, hoverPathStatus, themeId: "D" };

  // ---- 1: the branch is the schematic one -------------------------------------------------------
  const rec = recorder();
  const frame = paintMatch(rec.ctx, schematicBoard, room, opts);
  guard(frame.mode === "schematic", "pb457 (1): a board with missing cells painted mode " + JSON.stringify(frame.mode));
  guard(frame.message === EXTRACT_MISSING, "pb457 (1): the schematic frame does not carry its message");
  guard(Array.isArray(frame.layers), "pb457 (1): the schematic frame lists no layers");

  // ---- 2: the route, under the pieces -----------------------------------------------------------
  if (!frame.layers.includes("hoverPath")) {
    guard(false, "pb457 (2): the schematic path paints no hover route - the layer list is " +
      JSON.stringify(frame.layers));
  }
  guard(Number(frame.hoverPath) > 0, "pb457 (2): the frame does not report the route it painted (" + frame.hoverPath + ")");
  guard(frame.layers.includes("pieces"), "pb457 (2): the schematic frame lists no pieces layer");
  const iPieces = frame.layers.indexOf("pieces");
  const iRoute = frame.layers.indexOf("hoverPath");
  if (!(iRoute < iPieces)) {
    guard(false, "pb457 (2): the hover route is painted ON TOP of the pieces (" + iRoute + " vs " + iPieces + ")");
  }

  // ---- 3: the caption, over the badge/label stack -----------------------------------------------
  if (!frame.layers.includes("hoverPathCaption")) {
    guard(false, "pb457 (3): the schematic path paints no hover caption - the layer list is " +
      JSON.stringify(frame.layers));
  }
  const iCaption = frame.layers.indexOf("hoverPathCaption");
  if (!(iPieces < iCaption)) {
    guard(false, "pb457 (3): the caption is painted BEFORE the badges (" + iPieces + " vs " + iCaption + ")");
  }
  for (const under of ["selection", "capitals"]) {
    const at = frame.layers.indexOf(under);
    if (at >= 0 && !(at < iCaption)) {
      guard(false, "pb457 (3): " + under + " is painted after the caption (" + at + " vs " + iCaption + ")");
    }
  }
  guard(frame.hoverCaption === 1, "pb457 (3): the frame does not report the caption it painted (" + frame.hoverCaption + ")");

  // ---- 4: the word reached the canvas, and the else-branch is honest -----------------------------
  guard(rec.events.some((e) => e.kind === "text" && e.text === UNIT_PATH_CAPTION),
    "pb457 (4): the caption token is listed but the word was never filled");
  guard(rec.events.some((e) => e.kind === "halo" && e.text === UNIT_PATH_CAPTION),
    "pb457 (4): the caption word was filled with no halo");

  const noStatus = paintMatch(recorder().ctx, schematicBoard, room, { view, own: "blue", hoverPath, themeId: "D" });
  guard(noStatus.layers.includes("hoverPath"), "pb457 (4): the route does not draw on a schematic board with no hover status");
  guard(!noStatus.layers.includes("hoverPathCaption"), "pb457 (4): a caption was pushed with no hover status");

  const dark = paintMatch(recorder().ctx, schematicBoard, room, {
    view, own: "blue", hoverPath, hoverPathStatus: { caption: UNIT_PATH_CAPTION, moving: "Moving", visible: false }, themeId: "D",
  });
  guard(!dark.layers.includes("hoverPath"), "pb457 (4): the route draws on the blink's dark phase");
  guard(!dark.layers.includes("hoverPathCaption"), "pb457 (4): the caption draws on the blink's dark phase");

  // ---- 5: the same tokens as the full board -----------------------------------------------------
  const full = paintMatch(recorder().ctx, realBoard, room, opts);
  guard(full.mode !== "schematic", "pb457 (5): a real grid painted the schematic path");
  for (const token of ["hoverPath", "pieces", "hoverPathCaption", "selection", "capitals"]) {
    guard(full.layers.includes(token), "pb457 (5): the full board no longer lists " + token);
    guard(frame.layers.includes(token), "pb457 (5): the schematic board does not list " + token +
      " - the two paths must carry the same tokens or the order cannot be compared");
  }
  // The relations, not the absolute indices: the schematic path has fewer layers (no terrain cells,
  // no site ticks, no labels), so only the order of the shared tokens can match.
  const relation = (layers) => layers.indexOf("hoverPath") + ":" + layers.indexOf("pieces") + ":" + layers.indexOf("hoverPathCaption");
  const shape = (layers) => [
    layers.indexOf("hoverPath") < layers.indexOf("pieces"),
    layers.indexOf("pieces") < layers.indexOf("hoverPathCaption"),
    layers.indexOf("selection") < layers.indexOf("hoverPathCaption"),
  ].join(",");
  guard(shape(full.layers) === "true,true,true", "pb457 (5): the full board's own order changed (" + relation(full.layers) + ")");
  guard(shape(frame.layers) === shape(full.layers), "pb457 (5): the schematic order " + relation(frame.layers) +
    " does not hold the same relations as the full board " + relation(full.layers));
}
