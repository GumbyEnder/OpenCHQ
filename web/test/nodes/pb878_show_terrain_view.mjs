// PB-878: the view-mode guard - what Show Terrain and Show Ownership each draw, and in which
// order (manual printed p.32 view rows; PB-375 manual L144).
//
// pb375_hover_nations pins the PAINTER: paintSiteOwnerInk's own geometry and owner filter.
// Nothing pinned the GATING - which layer a viewMode actually gets, or that the terrain ink
// lands UNDER the fog. This node pins the gated layers through paintMatch, the ink-under-fog
// order through the recorder's seq, and the page's toggle wiring through app.js' own text
// (camera_pan's idiom).
//
// HEREMETIC ON PURPOSE: the mutant battery runs this node through _only.mjs, which passes an
// empty ctx - no server, no /api/board. The board is synthetic (all-ocean cells as a plain
// Array, one owned region covering it, the 1986 capitals); the real-board path is pinned by
// board_paint (render.mjs node). A skip here would be a skip the gate counts, so there is none.
//
// DIVERGENCE, RECORDED (AC6): the manual's p.32 terrain row reads as a unitless map view; the
// port paints pieces in EVERY view - render.mjs:2658's paintPieces call is ungated, and
// drawnPieces filters by scan/own, never by viewMode. PORT DECISION: the port's terrain view
// IS the default play view - units stay on top of terrain and owner ink - so the guard pins
// that behaviour (arm p878-units) rather than the manual's reading.
// UNVERIFIED (Q57, Q66): whether the ORIGINAL hid the fog over the terrain view, or handled
// unheld ownership differently, was deferred and is unanswered. The fog-order pin below pins
// the PORT's order - ink before fog, T-018 AC4's rule - and claims nothing about the original.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BOARD_W, BOARD_H, makeView, ownershipInk, paintMatch } from "../../public/render.mjs";
import { BADGE_SIDE } from "../../public/badges.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = readFileSync(path.join(here, "..", "..", "public", "app.js"), "utf8");

function fail(message) {
  throw new Error(message);
}

function eq(fail, label, actual, expected) {
  if (actual !== expected) {
    fail(label + " - expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function ok(fail, label, condition) {
  if (!condition) fail(label);
}

// The render node's recorder, copied: one ordered seq across fillRect and path fills, so the
// ink-before-fog pin can say BEFORE, not merely "both were drawn somewhere".
function recorder() {
  const fills = [];
  const texts = [];
  const ops = [];
  const seq = [];
  const ctx = {
    _fill: "",
    _stroke: "",
    lineWidth: 1,
    font: "",
    textBaseline: "",
    set fillStyle(value) {
      this._fill = value;
    },
    get fillStyle() {
      return this._fill;
    },
    set strokeStyle(value) {
      this._stroke = value;
    },
    get strokeStyle() {
      return this._stroke;
    },
    fillRect(x, y, w, h) {
      fills.push({ x, y, w, h, color: this._fill });
      seq.push({ kind: "rect", x, y, w, h, color: this._fill });
    },
    clearRect() {},
    save() {},
    restore() {},
    strokeRect(x, y, w, h) {
      ops.push({ op: "strokeRect", x, y, w, h, color: this._stroke });
    },
    beginPath() {
      ops.push({ op: "begin" });
    },
    arc(x, y, r) {
      ops.push({ op: "arc", x, y, r, color: this._fill });
    },
    moveTo(x, y) {
      ops.push({ op: "moveTo", x, y });
    },
    lineTo(x, y) {
      ops.push({ op: "lineTo", x, y });
    },
    closePath() {
      ops.push({ op: "close" });
    },
    rect(x, y, w, h) {
      ops.push({ op: "rect", x, y, w, h, color: this._fill });
    },
    fill() {
      ops.push({ op: "fill", color: this._fill });
      seq.push({ kind: "fill", color: this._fill });
    },
    stroke() {
      ops.push({ op: "stroke", color: this._stroke });
    },
    fillText(text, x, y) {
      texts.push({ text, x, y, color: this._fill });
    },
  };
  return { ctx, fills, texts, ops, seq };
}

export const name = "pb878_show_terrain_view";

export async function run() {
  const oneRegion = {
    width: BOARD_W, height: BOARD_H, noRegion: 255,
    regionRuns: [[0, BOARD_W * BOARD_H]],
  };
  const board = {
    width: BOARD_W, height: BOARD_H,
    // All ocean, and a plain Array on purpose: paintMatch's schematic check is Array.isArray
    // (a Uint8Array would drop the frame into the schematic fallback), and paintCells guards a
    // missing cell list anyway. The terrain name table mirrors the real board's ids (0 ocean,
    // 2 shallows, 4 capital, 6 city): without it every cell resolves to no name and the frame
    // falls into the schematic fallback with no layers at all.
    cells: new Array(BOARD_W * BOARD_H).fill(0),
    terrain: ["ocean", "shallows", "ocean", "ocean", "capital", "ocean", "city"],
    territory: oneRegion,
    capitals: { blue: { x: 79, y: 44 }, red: { x: 183, y: 25 } },
  };
  const room = {
    era: "1986", round: 0, clock: "held", you: "blue",
    pieces: [
      { id: "blue:land", side: "blue", domain: "land", kind: null, x: 79, y: 44 },
      { id: "blue:sea", side: "blue", domain: "sea", kind: null, x: 0, y: 15 },
      { id: "red:land", side: "red", domain: "land", kind: null, x: 183, y: 25 },
      { id: "red:sea", side: "red", domain: "sea", kind: null, x: 300, y: 70 },
    ],
    // pb375's fixture shape: four sites, three held. The unheld oil field must draw no bar -
    // "a neutral bar on every neutral city would paint the map white".
    sites: [
      { id: 12, name: "Kiev", kind: "city", siteKind: "city", type: 4, country_id: 1, owner: "red", x: 200, y: 60 },
      { id: 34, name: "Sevastopol", kind: "city", siteKind: "city", type: 4, country_id: 1, owner: "blue", x: 205, y: 65 },
      { id: 56, kind: "oilfield", siteKind: "oilfield", type: 5, country_id: 12, owner: null, x: 100, y: 40 },
      { id: 78, name: "Sevastopol base", kind: "base", siteKind: "base", type: 2, country_id: 1, owner: "blue", x: 80, y: 45 },
    ],
  };
  const ownedRoom = { ...room, ownership: { ready: true, era: "1986", owners: ["blue"], tally: { blue: 1, red: 0, neutral: 0 } } };
  const roomBefore = JSON.stringify(room);
  const view = makeView({ scale: 2, left: 0, top: 0 });
  // ownershipInk's default palette IS OWNERSHIP == themeById("D").ownership, the palette
  // paintMatch's default theme carries, so these are the exact inks the painter produces.
  const inkBlue = ownershipInk("blue");
  const inkRed = ownershipInk("red");

  function frame(roomArg, viewMode, fog) {
    const rec = recorder();
    const result = paintMatch(rec.ctx, board, roomArg, { view, own: "blue", viewMode, fog });
    return { ...result, seq: rec.seq };
  }

  // --- (p878-units): the port's terrain view is the play view; units stay on top -----------
  // The drawing proof is the badge fills, not result.pieces (that is the room's payload count,
  // pinned by board_paint): a frame that drops the pieces draws no badge frames.
  const terrain = frame(room, "terrain");
  const political = frame(ownedRoom, "political");
  const satellites = frame(room, "satellites");
  const badges = (f) => f.seq.filter((op) => op.kind === "fill"
    && (op.color === BADGE_SIDE.blue.frame || op.color === BADGE_SIDE.red.frame)).length;
  ok(fail, "(p878-units) the terrain view draws unit badges", badges(terrain) > 0);
  eq(fail, "(p878-units) the ownership view draws the same badges", badges(political), badges(terrain));
  eq(fail, "(p878-units) the satellites view draws the same badges", badges(satellites), badges(terrain));

  // --- (p878-terrain-ink): the owner ink belongs to the terrain view and only there --------
  ok(fail, "(p878-terrain-ink) the terrain view carries the site-owner ink layer",
    terrain.layers.includes("siteOwnerInk"));
  eq(fail, "(p878-terrain-ink) the three held sites draw three ink bars", terrain.siteInk, 3);
  const terrainInks = terrain.seq
    .filter((op) => op.kind === "rect" && (op.color === inkBlue || op.color === inkRed))
    .map((op) => op.color).sort();
  eq(fail, "(p878-terrain-ink) the bars are the owned sites' inks - two blue, one red",
    JSON.stringify(terrainInks), JSON.stringify([inkBlue, inkBlue, inkRed].sort()));
  ok(fail, "(p878-terrain-ink) the ownership view carries no ink layer",
    !political.layers.includes("siteOwnerInk"));
  eq(fail, "(p878-terrain-ink) the ownership view draws no ink bars", political.siteInk, 0);
  eq(fail, "(p878-terrain-ink) the terrain view draws no ownership fill", terrain.political, 0);
  ok(fail, "(p878-terrain-ink) the ownership view does fill owned ground", political.political > 0);

  // --- (p878-ink-under-fog): the ink is on the ground, the fog is over it ------------------
  // T-018 AC4's rule at the terrain layer: an unseen site must not be given away by its bar.
  const lit = new Uint8Array(BOARD_W * BOARD_H);
  for (let i = 0; i < lit.length; i += 2) lit[i] = 1;
  const fogged = frame(room, "terrain", { lit, seen: null });
  ok(fail, "(p878-ink-under-fog) the fogged terrain frame carries ink and fog",
    fogged.layers.includes("siteOwnerInk") && fogged.layers.includes("fog"));
  ok(fail, "(p878-ink-under-fog) the layer list pushes ink before fog",
    fogged.layers.indexOf("siteOwnerInk") < fogged.layers.indexOf("fog"));
  ok(fail, "(p878-ink-under-fog) the frame is actually fogged", fogged.fogged > 0);
  let lastInk = -1;
  let firstFog = -1;
  fogged.seq.forEach((op, i) => {
    if (op.kind === "rect" && (op.color === inkBlue || op.color === inkRed)) lastInk = i;
    if (op.kind === "rect" && op.color.startsWith("rgba(6, 12, 22") && firstFog < 0) firstFog = i;
  });
  ok(fail, "(p878-ink-under-fog) every ink bar is painted before the first fog rect",
    lastInk >= 0 && firstFog > lastInk);

  // --- (p878-toggle): the page's wiring, pinned in app.js' own text (camera_pan's idiom) ---
  ok(fail, "(p878-toggle) the page cycles exactly three views",
    APP.includes('const VIEW_MODES = ["terrain", "political", "satellites"];'));
  ok(fail, "(p878-toggle) an unknown mode falls back to terrain",
    APP.includes('viewMode = VIEW_MODES.includes(next) ? next : "terrain";'));
  ok(fail, "(p878-toggle) cycleViewMode wraps the list",
    APP.includes("function cycleViewMode() {\n  setViewMode(VIEW_MODES[(VIEW_MODES.indexOf(viewMode) + 1) % VIEW_MODES.length]);\n}"));
  ok(fail, "(p878-toggle) P cycles the view",
    APP.includes('if (event.key === "p" || event.key === "P") return cycleViewMode();'));
  ok(fail, "(p878-toggle) the toggle button cycles the view",
    APP.includes('document.getElementById("viewToggle")?.addEventListener("click", () => cycleViewMode());'));
  ok(fail, "(p878-toggle) S goes straight to satellites and back to terrain",
    APP.includes('return setViewMode(viewMode === "satellites" ? "terrain" : "satellites");'));
  // Leaving a view changes nothing the orders live in: the painter is a VIEW (app.js PB-272's
  // rule, at the painter level) - painting the same room in every view leaves it byte-identical.
  eq(fail, "(p878-toggle) painting every view changes nothing in the room",
    JSON.stringify(room), roomBefore);
}