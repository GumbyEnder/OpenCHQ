// PB-890: the crisis ring - the transient frame state a crisis jump leaves on the board, on the
// ground the manual's Monitor Two crisis animation used to live (p.18: "In addition, it displays
// animations whenever a crisis message appears"; manual L351: "an animation may appear in Monitor
// Two"). The port has no Monitor Two: PB-378 leaves a ring on the cell the crisis message names
// until its timer runs out, and the frame reports the painted ring as lastPaint.crisis (0 or 1).
//
// Verify-first (the card's rule) - what this ground is NOT, cited instead of re-pinned:
//   pb378_crisis_cells            the three crisis classes and the cell each row carries - the
//                                 jump's target (AC1's "message naming a cell" half);
//   pb393_sight_entry             a sighting is one line per piece per ENTRY, cell and all;
//   pb451_msg_level_surfaces      the message level's filter over the strip and the banner;
//   pb884_zoom_guard              p884-crisis-center-no-zoom: the jump CENTRES at the player's
//                                 zoom and records the jump - the camera half of PB-378's ruling;
//   tests/e2e/pb378-crisis-jump.mjs  the served page's AC-f arms: each class's jump centres the
//                                 board within 1 cell, the strip's Zoom does too, a payday gets
//                                 no jump, and no page errors.
// None of them reads the ring's transient state. This node grades exactly that: crisisMark's life
// from jump to expiry, the frame's crisisAt hand-off, the painter's ring, and lastPaint.crisis.
//
// Arms:
//   (p890-ring-appears)        the jump sets the ring on the cell the message names, the frame
//                              reports the ring it painted (lastPaint.crisis), and the painter
//                              rings that cell at the sight ring's own radius 1 (AC1; the jump
//                              itself is the PB-378 arms cited above, not re-graded here).
//   (p890-ring-expires)        the ring is gone once its clock runs: the frame's gate drops the
//                              mark at until <= now, the timer length is the port's 2500 ms, and
//                              the timer clears the mark and repaints (AC2).
//   (p890-ring-follows-newest) a second jump replaces the mark - new cell, new clock, the first
//                              timer cancelled - and the painter rings the cell the frame passes,
//                              so the newest crisis is the one on the board (AC3).
//   (p890-monitor-two-ring)    the cited PB-378 marks are still on the record, and this card's
//                              mark for the Monitor Two stand-in is the one below (AC4).
//
// PB-890 AC4 mark. The existing PB-378 marks are cited, not re-minted: app.js:170-172 fixes the
// jump's centre and the ring's CRISIS_MARK_MS as decisions the manual does not settle, pb884's
// p884-crisis-center-no-zoom arm carries the camera half, and pb378_crisis_cells carries the
// cell-carrying rows. What the original's Monitor Two animation looked like is not in the
// archive's text - the manual only says an animation "may appear" - so the stand-in is a
// decision, not a read:
// PORT DECISION: the crisis ring on the named cell for CRISIS_MARK_MS stands in for the original's Monitor Two crisis animation.
// The manual (p.18) fixes neither the animation's form nor its length; the frame reports the
// painted ring as lastPaint.crisis, and the timer is the port's own 2500 ms.
//
// What breaks if this is removed: the ring can stop being set (the jump moves the camera and the
// board shows nothing), stop expiring (a ring the player earned twenty rounds ago still sits on
// the map), stop following the newest crisis (the first ring survives and the second jump's cell
// goes unmarked), or stop being reported (a leg can no longer say the mark was drawn without
// reading pixels) - and every one of those is a Monitor Two regression the cited legs cannot
// see, because they grade the camera and the log, not the frame's transient state.
//
// Mutants that must red this file: web/test/mutants/pb890_crisis_ring_mutants.py
//
// HEREMETIC ON PURPOSE, like pb878/pb889: the mutant battery runs this node through _only.mjs
// with an empty ctx. The board is synthetic (pb272's fixture); the page's wiring is pinned in
// the source, and the gate arm runs the product's OWN gate expression - extracted after its
// needle verifies it, the way pb299 and pb666 extract their blocks - against a fake clock, so no
// copy of the rule lives in this file.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BOARD_H, BOARD_W, fitViewport, paintMatch } from "../../public/render.mjs";
import { themeById } from "../../public/themes.mjs";

export const name = "pb890_crisis_ring_guard";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(path.join(here, "..", "..", "public", "app.js"), "utf8");
const RENDER = readFileSync(path.join(here, "..", "..", "public", "render.mjs"), "utf8");

// The frame's expiry gate, verbatim from app.js: the ring lives only while the mark's clock runs.
const FRAME_GATE = "crisisAt: crisisMark && crisisMark.until > Date.now() ? { x: crisisMark.x, y: crisisMark.y } : null,";
// The painter's crisis-ring call, verbatim from render.mjs: the cell the frame named, radius 1.
const RING_CALL = "paintSightRing(ctx, opts.crisisAt, view, 1, opts.crisisInk || theme.selectionInk);";

function fail(message) {
  throw new Error(message);
}

// The text of a top-level function, comments stripped so prose cannot satisfy a pin (pb884's).
function functionBlock(startPattern) {
  const at = SRC.search(startPattern);
  if (at < 0) fail("(p890-source) the " + startPattern.source + " function is gone from app.js");
  const rest = SRC.slice(at);
  const end = rest.indexOf("\n}");
  if (end < 0) fail("(p890-source) " + startPattern.source + " is not closed");
  return rest.slice(0, end).replace(/\/\/[^\n]*/g, "");
}

function needle(haystack, text, label) {
  if (!haystack.includes(text)) fail(label + ": the source no longer reads `" + text + "`");
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": got " + a + ", wanted " + b);
}

function ok(label, value) {
  if (!value) fail(label);
}

// pb272's recorder, plus the stroke-rect capture the ring arm reads: paintSightRing sets
// strokeStyle and then strokeRects the cell's 3x3 block, so a rect and the style at its call are
// what the pin grades. The crisis ink is passed explicitly, so no other layer can wear it.
const RING_INK = "rgb(255, 42, 42)";

function recorder() {
  const rects = [];
  let style = "";
  const ctx = {
    _stroke: "",
    lineWidth: 1,
    font: "",
    globalAlpha: 1,
    set strokeStyle(value) {
      this._stroke = value;
      style = value;
    },
    get strokeStyle() {
      return this._stroke;
    },
    set fillStyle(value) {
      this._fill = value;
    },
    get fillStyle() {
      return this._fill;
    },
    _fill: "",
    textAlign: "",
    textBaseline: "",
    save() {},
    restore() {},
    setLineDash() {},
    clearRect() {},
    beginPath() {},
    closePath() {},
    rect() {},
    arc() {},
    fill() {},
    fillRect() {},
    strokeRect(x, y, w, h) {
      rects.push({ style, x, y, w, h });
    },
    stroke() {},
    fillText() {},
    measureText() {
      return { width: 10 };
    },
    translate() {},
    scale() {},
    drawImage() {},
    moveTo() {},
    lineTo() {},
  };
  return { ctx, rects };
}

// pb272's fixtures: a synthetic extract board and a seat-shaped room.
function board() {
  return {
    source: "extract",
    width: BOARD_W,
    height: BOARD_H,
    terrain: ["ocean", "plain", "city", "capital"],
    cells: new Array(BOARD_W * BOARD_H).fill(0),
  };
}

function room() {
  return {
    you: "blue",
    round: 7,
    clock: "held",
    sites: [],
    pieces: [
      { id: "blue:land", side: "blue", kind: "infantry", domain: "land", x: 79, y: 44, strength: 20, path: [] },
      { id: "red:land", side: "red", kind: "infantry", domain: "land", x: 163, y: 38, strength: 18, path: [] },
    ],
    routes: {},
  };
}

// The ring paintSightRing draws for a cell at reach 1: the cell and its immediate neighbours, a
// 3x3 block in view pixels (render.mjs's strokeRect(left + 0.5, top + 0.5, size, size)).
function ringRect(view, cell) {
  return {
    x: view.left + (cell.x - 1) * view.scale + 0.5,
    y: view.top + (cell.y - 1) * view.scale + 0.5,
    w: 3 * view.scale,
    h: 3 * view.scale,
  };
}

function paintWith(crisisAt) {
  const view = fitViewport(960, 600, BOARD_W, BOARD_H, 4);
  const rec = recorder();
  const painted = paintMatch(rec.ctx, board(), room(), {
    view, own: "blue", theme: themeById("C"), crisisAt, crisisInk: RING_INK,
  });
  return { view, painted, rings: rec.rects.filter((rect) => rect.style === RING_INK) };
}

export async function run() {
  // --- AC1: the jump sets the ring on the cell the message names, and the frame reports it ------
  {
    // The jump arm itself is PB-378's (pb378_crisis_cells' cell-carrying rows, pb884's
    // crisis-centre arm, the e2e leg's AC-f centre checks); what this arm adds is the ring's
    // transient state: the mark, the hand-off, the report, and the painter's ring.
    const block = functionBlock(/function jumpToCrisis\(line\)/);
    needle(block, "crisisMark = { x, y, until: Date.now() + CRISIS_MARK_MS };",
      "(p890-ring-appears) the crisis jump sets the ring on the cell the message names");
    needle(SRC, "crisis: result.crisis || 0,",
      "(p890-ring-appears) the frame reports the ring it painted as lastPaint.crisis");
    needle(RENDER, RING_CALL,
      "(p890-ring-appears) the painter rings the cell the frame named, at the sight ring's own radius 1");

    // Behaviour: the frame with a mark rings exactly the named cell; without one, nothing.
    const at = { x: 100, y: 50 };
    const withRing = paintWith(at);
    eq("(p890-ring-appears) the frame reports the painted ring", withRing.painted.crisis, 1);
    ok("(p890-ring-appears) the painted ring is a layer of its own", withRing.painted.layers.includes("crisis"));
    eq("(p890-ring-appears) the ring is drawn on the cell the frame named, and nowhere else",
      withRing.rings, [(() => { const r = ringRect(withRing.view, at); return { style: RING_INK, ...r }; })()]);
    const without = paintWith(null);
    eq("(p890-ring-appears) no mark paints no ring", without.painted.crisis, 0);
    ok("(p890-ring-appears) no mark adds no crisis layer", !without.painted.layers.includes("crisis"));
    eq("(p890-ring-appears) no mark draws no ring rect", without.rings, []);
  }

  // --- AC2: the ring expires with its clock, and the timer length is the port's ------------------
  {
    needle(SRC, FRAME_GATE,
      "(p890-ring-expires) the frame's expiry gate: the ring lives only while the mark's clock runs");
    needle(SRC, "const CRISIS_MARK_MS = 2500;",
      "(p890-ring-expires) the timer length the port uses: 2500 ms");
    const block = functionBlock(/function jumpToCrisis\(line\)/);
    needle(block, "crisisTimer = setTimeout(() => {",
      "(p890-ring-expires) the jump arms the timer that ends the ring");
    needle(block, "crisisMark = null;",
      "(p890-ring-expires) the timer clears the mark when the clock runs out");
    needle(block, "}, CRISIS_MARK_MS);",
      "(p890-ring-expires) the timer runs for the port's own length, not a hardcoded one");
    needle(block, "drawMatch();",
      "(p890-ring-expires) the timer's clearing repaints, so the ring disappears without a click");

    // Behaviour: the product's OWN gate expression, extracted after the needle verified it
    // (pb299/pb666's extract-and-run pattern), run against a fake clock. No copy of the rule
    // lives in this file.
    const at = SRC.indexOf(FRAME_GATE);
    if (at < 0) fail("(p890-ring-expires) the frame's gate line is gone");
    const expr = SRC.slice(at + "crisisAt: ".length, at + FRAME_GATE.length - 1);
    const evalGate = new Function("crisisMark", "Date", "return (" + expr + ");");
    const clock = (now) => ({ now: () => now });
    const markAt = (until) => ({ x: 12, y: 34, until });
    eq("(p890-ring-expires) the gate keeps the mark while its clock runs",
      evalGate(markAt(1000), clock(999)), { x: 12, y: 34 });
    eq("(p890-ring-expires) the gate drops the mark at until <= now",
      evalGate(markAt(500), clock(500)), null);
    eq("(p890-ring-expires) the gate drops a mark whose clock already ran out",
      evalGate(markAt(499), clock(500)), null);
    eq("(p890-ring-expires) no mark draws no ring",
      evalGate(null, clock(500)), null);
  }

  // --- AC3: the ring follows the newest crisis ---------------------------------------------------
  {
    const block = functionBlock(/function jumpToCrisis\(line\)/);
    needle(block, "if (crisisTimer) clearTimeout(crisisTimer);",
      "(p890-ring-follows-newest) a second jump cancels the first ring's timer before it sets its own");
    if (/crisisMark\s*=\s*crisisMark/.test(block)) {
      fail("(p890-ring-follows-newest) the jump merges with the old mark - the newest crisis must REPLACE the ring, not queue behind it");
    }
    needle(SRC, "mark: crisisMark && crisisMark.until > Date.now() ? { x: crisisMark.x, y: crisisMark.y } : null,",
      "(p890-ring-follows-newest) the page's crisis probe reports the ring cell the frame would draw");

    // Behaviour: the painter is a single slot - it rings the cell the frame passes, so the newest
    // jump's cell is the one on the board and the previous ring is gone with the replaced mark.
    const first = { x: 100, y: 50 };
    const second = { x: 200, y: 80 };
    const a = paintWith(first);
    const b = paintWith(second);
    eq("(p890-ring-follows-newest) the newest crisis is the ring on the board",
      b.rings, [(() => { const r = ringRect(b.view, second); return { style: RING_INK, ...r }; })()]);
    const stale = b.rings.some((rect) => rect.x === a.rings[0].x && rect.y === a.rings[0].y);
    ok("(p890-ring-follows-newest) the previous ring is not still drawn", !stale);
    eq("(p890-ring-follows-newest) the newest ring still reports itself", b.painted.crisis, 1);
  }

  // --- AC4: the Monitor Two stand-in is marked, and the cited PB-378 marks are still alive --------
  {
    // The card's own mark is the marked line in this file's header; what this arm grades
    // is that the citations it leans on cannot rot away (pb886's survey-arm lesson).
    needle(SRC, "a jump CENTRES the board at the zoom the player",
      "(p890-monitor-two-ring) app.js's PB-378 centre mark is still on the record");
    needle(SRC, "cell lasts CRISIS_MARK_MS.",
      "(p890-monitor-two-ring) app.js's PB-378 ring-length mark is still on the record");
    needle(SRC, "Monitor Three shows the area",
      "(p890-monitor-two-ring) app.js's PB-378 strip mark is still on the record");
    needle(RENDER, "the crisis jump rings the cell the message names",
      "(p890-monitor-two-ring) the painter's crisis-ring comment is still on the record");
    const cited = [
      ["web/test/nodes/pb884_zoom_guard.mjs", "p884-crisis-center-no-zoom"],
      ["web/test/nodes/pb378_crisis_cells.mjs", "pb378-crisis-cells"],
      ["web/test/nodes/pb393_sight_entry.mjs", "pb393-sight-entry"],
      ["web/test/nodes/pb451_msg_level_surfaces.mjs", "pb451_msg_level_surfaces"],
      ["tests/e2e/pb378-crisis-jump.mjs", "pb378"],
    ];
    for (const [rel, token] of cited) {
      const full = path.join(here, "..", "..", "..", rel);
      ok("(p890-monitor-two-ring) the cited leg " + rel + " is still in the tree", existsSync(full));
      needle(readFileSync(full, "utf8"), token,
        "(p890-monitor-two-ring) the cited leg " + rel + " still carries its name");
    }
  }

  console.log(
    "pb890_crisis_ring_guard: ring set on the named cell and reported (lastPaint.crisis), " +
    "expires at until <= now on the port's 2500 ms timer, newest jump replaces the mark, " +
    "Monitor Two stand-in marked; cited PB-378 legs alive"
  );
}