// PB-880: the Show Ownership view guard - what the ownership view fills, the border outline it
// traces, and the one reading the manual leaves open (manual printed p.32 Show Ownership row;
// Decision D-021; Q57/Q66).
//
// SIBLING AND SHARED PINS, CITED NOT RE-PINNED:
//   pb878_show_terrain_view (p878-units)        units draw in every view, ownership included (AC2)
//   pb878_show_terrain_view (p878-ink-under-fog)  ground ink lands under the fog (AC4 order)
//   pb878_show_terrain_view (p878-toggle)       the page cycles three views, room unchanged (AC5)
//   territory.mjs                               region fill is the owner's colour, unheld is white
//   t019_themes.mjs (PB-064 / PB-068)           coast is not a border; ownership stamps every site
//   ownership_city_ink.mjs (PB-098)             the site tick reads over the fill it sits on
// This node grades the ground those leave open and gives the ownership view one cohesive pin of
// its own so the mutant battery has arms to bite: the border outline and its SIDE-ABSOLUTE reading
// (AC3), the mechanical no-seat pin that holds the divergence by construction (frodo 17983
// condition 1; PM 17985 criterion 2a), and the ownership view's site-control cue - owner fill
// (cited from pb878) plus the every-site tick, which is the new ground (AC1).
//
// DIVERGENCE, RECORDED (AC3): the manual's p.32 row reads "national boundaries of FRIENDLY
// countries are outlined, to help you ... during peacetime." The port's friendly test is
// SIDE-ABSOLUTE - render.mjs:1574, owner === "blue" || owner === "red" - so the outline traces the
// border of ANY owned region, whichever side holds it, and ownershipRaster takes no seat and no
// round: there is NO peacetime/wartime branch, the outline is always on while the view is up.
// PORT DECISION: the guard pins the port's side-absolute, always-on outline (arm p880-borders).
// UNVERIFIED (Q57, Q66): whether the ORIGINAL limited the outline to the viewer's friendly
// countries, or to peacetime only, is unanswered; this node claims nothing about the original.

import {
  BOARD_W, BOARD_H, OWNERSHIP, makeView, ownershipRaster, paintMatch,
} from "../../public/render.mjs";
import { ownershipPalette, themeById } from "../../public/themes.mjs";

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

// The render node's recorder, copied from pb878: one ordered seq so a pin can hold order, and the
// fill list so a frame's painted ink can be counted without a canvas.
function recorder() {
  const fills = [];
  const seq = [];
  const ctx = {
    _fill: "",
    set fillStyle(value) { this._fill = value; },
    get fillStyle() { return this._fill; },
    fillRect(x, y, w, h) {
      fills.push({ x, y, w, h, color: this._fill });
      seq.push({ kind: "rect", x, y, w, h, color: this._fill });
    },
    clearRect() {}, save() {}, restore() {},
    strokeRect() {}, beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, closePath() {},
    rect() {}, fill() { seq.push({ kind: "fill", color: this._fill }); }, stroke() {}, fillText() {},
  };
  return { ctx, fills, seq };
}

export const name = "pb880_show_ownership_view";

export async function run() {
  // ---- (p880-borders): the outline is SIDE-ABSOLUTE - every owned region is traced, AC3 --------
  // A 5x3 board, t019's own fixture shape: blue ground with a lake and a red neighbour. The blue
  // cell beside the red land takes blue's dark edge; the RED cell beside the blue land takes red's
  // dark edge IN THE SAME FRAME. That is the pin t019 leaves open - it grades the blue edge only -
  // and it is what makes the outline side-absolute: it follows the owning region, not the seat.
  // ownershipRaster carries no seat and no round argument, so the outline is also always-on: there
  // is no peacetime input to switch it - the divergence and its open question ride in the header.
  const geo = { width: 5, height: 3, noRegion: 255, regionRuns: [[0, 6], [1, 1], [0, 2], [2, 1], [0, 5]] };
  const owners = ["blue", "blue", "red"];
  const cells = new Array(15).fill(0);
  cells[6] = 1; // terrain index 1 = lake, at (1,1)
  const palette = ownershipPalette(themeById("D"));
  const raster = ownershipRaster(geo, owners, { cells, terrain: ["plain", "lake"] }, palette);
  ok(fail, "(p880-borders) the ownership raster was built", Boolean(raster));
  const at = (x, y) => raster.ink[y * geo.width + x];
  // interior blue ground is the owner's fill, not an edge (PB-064: the lake beside it is not a border)
  eq(fail, "(p880-borders) the cell beside the lake is interior blue, not a border", at(2, 1), palette.blue);
  // the blue cell whose land neighbour is red is traced in blue's edge ...
  eq(fail, "(p880-borders) a blue border cell takes blue's edge", at(3, 1), palette.edge.blue);
  // ... and the red cell whose land neighbour is blue is traced in RED's edge, same frame: side-absolute
  eq(fail, "(p880-borders) a red border cell takes red's edge - the outline is side-absolute", at(4, 1), palette.edge.red);

  // ---- (p880-no-seat): pin the ABSENCE mechanically, not only behaviourally ------------------
  // frodo's condition 1 (17983), adopted as PM criterion 2a (17985). The behavioural arm above
  // stays GREEN if someone later adds a seat parameter whose default reproduces today's output -
  // a behavioural-only guard cannot see that regression, so the absence is pinned by construction:
  // the function's own signature text carries no seat and no round token, .length is 3 (the palette
  // default does not count), and the parameter NAMES are pinned too - the PM's caution: a fifth
  // parameter cannot arrive hiding behind "palette = OWNERSHIP" unnoticed (17985 2a).
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../public/render.mjs", import.meta.url), "utf8");
  const start = src.indexOf("function ownershipRaster(");
  ok(fail, "(p880-no-seat) ownershipRaster is found in render.mjs", start >= 0);
  const sig = src.slice(start, src.indexOf(")", start) + 1);
  ok(fail, "(p880-no-seat) the signature carries no seat and no round token", !/seat|round/i.test(sig));
  eq(fail, "(p880-no-seat) ownershipRaster takes three parameters", ownershipRaster.length, 3);
  const names = sig.slice(sig.indexOf("(") + 1, -1).split(",").map((p) => p.split("=")[0].trim());
  eq(fail, "(p880-no-seat) the signature's parameter names are pinned",
    names.join(","), "geometry,owners,board,palette");

  // ---- (p880-fill) and (p880-ticks): the ownership view's site-control cue, AC1 ----------------
  // pb878's hermetic fixture: all-ocean board, one owned region, the 1986 capitals, four sites.
  // The ownership view's cue for a site is the GROUND FILL under it plus the TICK stamped over it -
  // not a per-site owner badge (the reading frodo handed at 8202aadd). territory.mjs pins the
  // fill's colours and t019/ownership_city_ink pin the tick; this arm pins that the ownership view
  // carries BOTH halves of the cue in one frame, which is what the battery's two cues drop.
  const oneRegion = { width: BOARD_W, height: BOARD_H, noRegion: 255, regionRuns: [[0, BOARD_W * BOARD_H]] };
  const board = {
    width: BOARD_W, height: BOARD_H,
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

  function frame(roomArg, viewMode) {
    const rec = recorder();
    const result = paintMatch(rec.ctx, board, roomArg, { view, own: "blue", viewMode });
    return { ...result, seq: rec.seq };
  }

  const ownership = frame(ownedRoom, "political");
  // (p880-fill): the ownership view fills owned ground. CITED HALF, NOT NEW GROUND (frodo
  // condition 2, 17983; PM criterion 2b, 17985): pb878's p878-terrain-ink already pins
  // "the ownership view does fill owned ground" from the terrain side. This arm re-reads it from
  // the ownership view only so the battery has an arm to bite (M-2); a reviewer must be able to
  // see that the NEW ground in this cue is the every-site tick below, not the fill.
  ok(fail, "(p880-fill) the ownership view fills owned ground", ownership.political > 0);
  ok(fail, "(p880-fill) the ownership view carries the ownership layer",
    ownership.layers.includes("ownership"));
  // (p880-ticks): THE NEW ASSERTION of the site-control cue (frodo condition 2): the ownership
  // view stamps a mark on every site over the fill (PB-068 wiring: render.mjs:2667 passes
  // everyVisible only in the political view). The terrain view does not. Nothing else pins this.
  const terrain = frame(room, "terrain");
  ok(fail, "(p880-ticks) the ownership view stamps a site tick over the fill", ownership.siteTicks > 0);
  // The terrain view stamps only the sites a badge covers (PB-029); the ownership view's everyVisible
  // wiring (render.mjs:2667) stamps every site, so it stamps STRICTLY more. M-3 flattens that wiring
  // and the two counts meet.
  ok(fail, "(p880-ticks) the ownership view stamps more sites than the terrain view (everyVisible wiring)",
    ownership.siteTicks > terrain.siteTicks);
  // Leaving the view changes nothing the orders live in (pb878's rule, at the ownership frame).
  eq(fail, "(p880-ticks) painting the ownership view changes nothing in the room",
    JSON.stringify(room), roomBefore);
}