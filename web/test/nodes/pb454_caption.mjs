// PB-454: the "Unit Path" caption is painted AFTER the badge layer, and on a backing plate, so the
// whole word reads over a stacked or adjacent badge.
//
// The live defect (PM hand-check, room 11755 / 02_crop0_x3.png): the caption is centred on the hovered
// unit's OWN first cell and bottom-anchored just above it, so it is drawn directly under that unit's
// badge. Before this card paintMatch called paintUnitPathCaption at the preview stage - before
// paintPieces - so the badge sat on top of the word and the board read "Unit P...". The call also had
// no layer token, so no test could pin its order at all; this leg pins the token and the order.
//
// Graded here (no DOM, a recording 2d context):
//   1. the frame lists `hoverPathCaption`, and `pieces` comes BEFORE it (the AC's paint order);
//   2. the route LINE stays under the pieces (`hoverPath` < `pieces`), so the fix moved the word and
//      not the line;
//   3. the plate is filled in the theme's label plate ink, after the badges and before the halo/text,
//      and it spans the whole word (a plate narrower than the text would leave the same clipped read);
//   4. with no hover status (or on the blink's dark phase) no caption layer is pushed at all, so the
//      card cannot have made the word permanent;
//   5. paintUnitPathCaption still draws halo+text with no plate and no measureText (a bare caller).
import { BOARD_H, BOARD_W, fitViewport, paintMatch, paintUnitPathCaption } from "../../public/render.mjs";
import { themeById } from "../../public/themes.mjs";
import { UNIT_PATH_CAPTION } from "../../public/unitpath.mjs";

export const name = "pb454_caption";

function fail(message) {
  throw new Error(message);
}

function guard(cond, message) {
  if (!cond) fail(message);
}

function ok(cond, message) {
  if (!cond) fail(message);
}

// A 2d context that records the draw calls this card is about, in order. measureText returns a real
// width so the plate's span is asserted against the text it backs, not against a guess.
function recorder() {
  const events = [];
  const noop = () => {};
  const ctx = {
    _fill: "",
    _stroke: "",
    lineWidth: 1,
    font: "",
    globalAlpha: 1,
    textAlign: "",
    textBaseline: "",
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

function tank(id, side, x, y, path = []) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path, credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, transport: false,
    entrenched: false, pinned: false,
  };
}

export async function run(ctx) {
  // The runner's ctx.fail throws as well; either way a red is a thrown Error with the message.
  void ctx;

  // A real terrain grid, so paintMatch takes the cells path (the schematic early return paints no
  // hover layer at all - see the note at the end of this leg).
  const board = {
    source: "extract", width: BOARD_W, height: BOARD_H,
    terrain: ["ocean", "plain", "city", "capital"],
    cells: new Array(BOARD_W * BOARD_H).fill(0),
  };
  // Two blue tanks side by side: the hovered one (with a route) and a neighbour one cell east, which is
  // the "adjacent badge" in the card's AC. The caption sits over the hovered unit's own first cell.
  const mover = tank("blue:tank:454", "blue", 176, 53);
  const neighbour = tank("blue:tank:454n", "blue", 177, 53);
  const room = { you: "blue", round: 7, clock: "playing", pieces: [mover, neighbour], sites: [], routes: {}, satellites: [] };
  const view = fitViewport(1200, 720, BOARD_W, BOARD_H);
  const theme = themeById("D");

  // The hovered unit's remaining route, exactly the shape app.js hands the painter (unitpath.mjs).
  const hoverPath = { from: { x: 176, y: 53 }, path: [{ x: 177, y: 53 }, { x: 178, y: 53 }], to: { x: 178, y: 53 } };
  const hoverPathStatus = { caption: UNIT_PATH_CAPTION, moving: "Moving", visible: true };

  // ---- 1/2/3: the order, and the plate -------------------------------------------------------
  const rec = recorder();
  const frame = paintMatch(rec.ctx, board, room, {
    view, own: "blue", hoverPath, hoverPathStatus, themeId: "D",
  });

  guard(typeof frame.layers === "object" && Array.isArray(frame.layers), "pb454: the frame lists no layers");
  if (!frame.layers.includes("hoverPathCaption")) {
    guard(false, "pb454 (1): the caption is not in the layer list at all, so its paint order cannot be pinned");
  }
  guard(frame.layers.includes("pieces"), "pb454 (1): the frame lists no pieces layer");
  const iPieces = frame.layers.indexOf("pieces");
  const iCaption = frame.layers.indexOf("hoverPathCaption");
  if (!(iPieces < iCaption)) {
    guard(false, "pb454 (1): the caption is painted BEFORE the badges (" + iPieces + " vs " + iCaption + "), which is the live \"Unit P...\" defect");
  }
  // The word must clear the whole badge/label stack, not just the pieces pass.
  for (const under of ["siteTicks", "capitals", "labels", "selection"]) {
    const at = frame.layers.indexOf(under);
    if (at >= 0 && !(at < iCaption)) {
      guard(false, "pb454 (1): " + under + " is painted after the caption (" + at + " vs " + iCaption + ")");
    }
  }
  guard(frame.hoverCaption === 1, "pb454: the frame does not report the caption it painted (" + frame.hoverCaption + ")");

  // 2: the route line is still under the pieces - this card moved the word, never the line.
  guard(frame.layers.includes("hoverPath"), "pb454 (2): the route line is no longer a layer");
  if (!(frame.layers.indexOf("hoverPath") < iPieces)) {
    guard(false, "pb454 (2): the route line moved above the pieces");
  }

  // 3: one plate for the word, in the theme's label plate ink, after every badge rect and just before
  // the halo/text. City names use the same ink, so the plate under test is the LAST one before the
  // caption's own text.
  const textAt = rec.events.findIndex((e) => e.kind === "text" && e.text === UNIT_PATH_CAPTION);
  const haloAt = rec.events.findIndex((e) => e.kind === "halo" && e.text === UNIT_PATH_CAPTION);
  guard(textAt > 0, "pb454 (3): the caption text was never filled");
  let plateAt = -1;
  for (let i = textAt - 1; i >= 0; i -= 1) {
    const e = rec.events[i];
    if (e.kind === "rect" && e.color === theme.labelPlate) { plateAt = i; break; }
  }
  guard(plateAt >= 0, "pb454 (3): no label plate is painted behind the caption word");
  guard(plateAt < haloAt && plateAt < textAt, "pb454 (3): the plate is painted after the word it backs");
  // The plate must clear the pieces pass: the frame's own order already proves it, and here we pin that
  // nothing rect-shaped lands between the plate and its word, so the plate is not overwritten.
  const between = rec.events.slice(plateAt + 1, textAt).filter((e) => e.kind === "rect");
  guard(between.length === 0, "pb454 (3): " + between.length + " rect(s) painted between the plate and the word");
  // The plate spans the word: monospace 8.2 px per glyph here, plus padding, centred on the text.
  const textEvent = rec.events[textAt];
  const plate = rec.events[plateAt];
  const textWidth = UNIT_PATH_CAPTION.length * 8.2;
  guard(plate.w >= textWidth, "pb454 (3): the plate is " + plate.w.toFixed(1) + " px wide for a " + textWidth.toFixed(1) + " px word");
  const centre = plate.x + plate.w / 2;
  if (!(Math.abs(centre - textEvent.x) <= 0.51)) {
    guard(false, "pb454 (3): the plate is not centred on the word (" + centre + " vs " + textEvent.x + ")");
  }

  // ---- 4: no status, or the blink's dark phase, means no caption ------------------------------
  const plain = paintMatch(recorder().ctx, board, room, { view, own: "blue", hoverPath, themeId: "D" });
  guard(!plain.layers.includes("hoverPathCaption"), "pb454 (4): a caption was pushed without a hover status");
  guard(plain.layers.includes("hoverPath"), "pb454 (4): the route line still draws with no status");
  const dark = paintMatch(recorder().ctx, board, room, {
    view, own: "blue", hoverPath, hoverPathStatus: { caption: UNIT_PATH_CAPTION, moving: "Moving", visible: false }, themeId: "D",
  });
  guard(!dark.layers.includes("hoverPathCaption"), "pb454 (4): the caption draws on the blink's dark phase");
  guard(!dark.layers.includes("hoverPath"), "pb454 (4): the route line draws on the blink's dark phase");

  // ---- 5: a bare caller still gets halo + word, with no plate and no measureText ---------------
  const bare = recorder();
  delete bare.ctx.measureText;
  const drew = paintUnitPathCaption(bare.ctx, hoverPath, view, { caption: UNIT_PATH_CAPTION });
  guard(drew === 1, "pb454 (5): paintUnitPathCaption reported " + drew);
  guard(!bare.events.some((e) => e.kind === "rect"), "pb454 (5): a plate was drawn with no theme passed");
  guard(bare.events.some((e) => e.kind === "halo") && bare.events.some((e) => e.kind === "text"),
    "pb454 (5): no halo+text without a measureText");
}
