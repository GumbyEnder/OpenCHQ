// PB-889: the Satellite Mode (Show Satellites) view guard - which layer the satellites viewMode
// gets, what the orbital picture draws, and how the page's Satellite command enters and leaves it
// (manual printed p.12, p.29, p.32; PB-224 AC5's view).
//
// VERIFY-FIRST SURVEY (what is already pinned, cited not re-armed):
//   pb224_ac5_view   - both sides' satellites on both seats' payloads; one ring per satellite and
//                      one arc each; the insert box lists every satellite with a heading, both
//                      sides and fuel; a moved satellite is at its new cell and the ring follows.
//   pb224_satellite_room / pb224_satellite_start - the ROOM frame on the wire carries the opening
//                      pair (1986/2023) and NOTHING in 1918/1942/9999; setup ids; blue west of red.
//   pb377_killer_sat p1-p7 - the killer is bought, launched, flies, re-aims, bursts, logs, and the
//                      wire keeps its kind, destination and kill radius for BOTH seats (p7-visible).
//   pb222_satellite_sub / pb224_ac3_scan - the scan pass reveals everything but submarines.
//   pb878_show_terrain_view - (p878-units) the satellites view draws the same badges as every
//                      other view; painting every view leaves the room byte-identical.
//                      (p878-toggle) VIEW_MODES is ["terrain","political","satellites"], an
//                      unknown mode falls back to terrain, cycleViewMode wraps, P cycles, the
//                      viewToggle button cycles, and the S key line goes "straight to satellites
//                      and back to terrain".
//   pb272_show_paths - the strip has a Satellite Mode row (id satelliteModeBtn) and the row calls
//                      the existing view switch (the toggle ternary).
//   pb869 SATELLITE GUARD: NOT IN THIS CUT. The pb869-satellite-guard / pb869-fuel-delta branches
//                      diverged from 91b5a64 and were never merged into the tests stack, so its
//                      arms (scan-edge closure, sub-edge, empty-space burst, kill-radius square,
//                      the distance export, the fuel swap) are NOT pinned anywhere in this tree.
//                      Reported to the PM; re-arming is PB-869's card, not this one's.
//
// UNGUARDED GROUND graded here (the card's ACs 1-5, page leg only - zero product bytes):
//   (p889-gate)       paintMatch gives the orbital layers ("satellites", "satelliteInset") to the
//                      satellites viewMode and ONLY there; the rings draw every satellite in the
//                      room frame, the box lists only the ones in orbit. pb878 pinned the
//                      terrain/ownership gating; the satellite gating was never pinned.
//   (p889-ring-radius) the circle is the satellite's OWN radius scaled (p.29: "a circle of its
//                      reconnaissance radius"), per satellite - the killer's circle is its kill
//                      radius. pb224_ac5 pinned the COUNT of rings and arcs, not where the radius
//                      comes from.
//   (p889-killer-row) the insert box names a killer's DESTINATION instead of a fuel line (PB-377's
//                      row shape), and leaves out satellites that are no longer in orbit.
//   (p889-empty-era)  in an era with no satellites (1918/1942 on the wire, pb224_satellite_room)
//                      the view is still reachable and reads "none in orbit"; the status note
//                      counts the satellites still in orbit, per side.
//   (p889-toggle-page) the strip row's wiring and ink: click -> toggleSatelliteMode, the view
//                      switch keeps the row's aria-pressed/armed in step, and where the command
//                      RETURNS to - always terrain, whatever view you came from.
//   (p889-display-only) the satellite view has NO destination door: the only door in the port is
//                      the purchase arm's, on any view. p.32 says destinations may be given "on
//                      this screen (only)"; the port does not implement a screen-only door.
//
// PORT DECISIONS AND UNVERIFIED MARKS (the card's AC4/AC1 differences from the manual):
//   PORT DECISION: the Satellite command returns to TERRAIN, not to the view you came from
//     (S from political lands on terrain after the second press; P is the only route back through
//     political). p.12 only says "Press Satellite again to remove the global picture", which the
//     port honours - the global picture is removed - so the guard pins the port's return and not
//     a "prior view" reading.
//   PORT DECISION: destinations are given through the BUY arm's placement door on any screen, and
//     a killer is re-aimed server-side (pb377 p4); the satellite view itself is display-only. The
//     manual's "given destinations on this screen (only)" is not implemented as a screen-only door.
//   UNVERIFIED: whether the ORIGINAL kept the prior view on the second press (the archive prints
//     only "remove the global picture").
//   UNVERIFIED: whether the ORIGINAL drew the killer's kill radius as a circle on the satellite
//     map; p.29 gives the recon circle, p.32 shows "the location of all satellites and satellite
//     killers", and the port's kind-agnostic painter draws every satellite's radius. The guard
//     pins the port's picture.
//   UNVERIFIED: the original's Satellite command in eras without satellites; the port's era gate
//     is the wire (pb224), and the page leg here pins the port's empty picture.
//
// HEREMETIC ON PURPOSE, like pb878: the mutant battery runs this node through _only.mjs with an
// empty ctx. The board is synthetic (pb878's ocean fixture); the page's wiring is pinned in
// app.js' own text (the camera_pan / pb272 idiom). No server, no canvas, no skips.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BOARD_W, BOARD_H, makeView, paintMatch } from "../../public/render.mjs";
import { satelliteRules } from "../../server/satellite.mjs";
import { blastRadius } from "../../server/blast.mjs";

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

// The pb878 recorder, copied: one ordered op list with the arc's radius and centre, and every
// fillText, so the ring arm can say WHICH circle each satellite drew and the box arm can read the
// rows - not merely "something was drawn somewhere".
function recorder() {
  const ops = [];
  const texts = [];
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
    _dash: [],
    fillRect(x, y, w, h) {
      ops.push({ op: "rect", x, y, w, h, color: this._fill });
    },
    clearRect() {},
    save() {
      this._stack.push({
        fill: this._fill, stroke: this._stroke, dash: this._dash, lineWidth: this.lineWidth,
      });
    },
    restore() {
      const prev = this._stack.pop();
      if (prev) {
        this._fill = prev.fill;
        this._stroke = prev.stroke;
        this._dash = prev.dash;
        this.lineWidth = prev.lineWidth;
      }
    },
    _stack: [],
    setLineDash(dashes) {
      this._dash = Array.isArray(dashes) && dashes.length ? dashes : [];
    },
    getLineDash() {
      return this._dash;
    },
    strokeRect(x, y, w, h) {
      ops.push({ op: "strokeRect", x, y, w, h, color: this._stroke });
    },
    beginPath() {
      ops.push({ op: "begin" });
    },
    arc(x, y, r) {
      ops.push({ op: "arc", x, y, r, color: this._fill, dashed: this._dash.length > 0 });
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
    },
    stroke() {
      ops.push({ op: "stroke", color: this._stroke });
    },
    fillText(text, x, y) {
      texts.push({ text: String(text), x, y, color: this._fill });
    },
  };
  return { ctx, ops, texts };
}

export const name = "pb889_satellite_view_guard";

export async function run() {
  const cfg = satelliteRules();
  const killRadius = blastRadius();

  // pb878's ocean fixture, plus the orbital picture: one blue recon satellite, one red killer in
  // flight, and one blue satellite that is no longer in orbit. Every radius and fuel number comes
  // from the modules under test, never from a literal.
  const oneRegion = {
    width: BOARD_W, height: BOARD_H, noRegion: 255,
    regionRuns: [[0, BOARD_W * BOARD_H]],
  };
  const board = {
    width: BOARD_W, height: BOARD_H,
    cells: new Array(BOARD_W * BOARD_H).fill(0),
    terrain: ["ocean", "shallows", "ocean", "ocean", "capital", "ocean", "city"],
    territory: oneRegion,
    capitals: { blue: { x: 79, y: 44 }, red: { x: 183, y: 25 } },
  };
  const recon = {
    id: "blue:reconSat:1", side: "blue", domain: "sat", kind: "reconSat",
    x: 60, y: 30, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    radius: cfg.scanRadius, fuel: cfg.fuelCapacity, fuelCapacity: cfg.fuelCapacity, orbit: true,
  };
  const killer = {
    id: "red:killerSat:1", side: "red", domain: "sat", kind: "killerSat",
    x: 180, y: 90, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    radius: killRadius, target: { x: 190, y: 95 }, orbit: true,
  };
  const swept = {
    id: "blue:reconSat:swept", side: "blue", domain: "sat", kind: "reconSat",
    x: 10, y: 10, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    // The wire never emits this radius (satelliteView sets scanRadius for a recon sat and
    // KILL_RADIUS for a killer, and the config currently makes them EQUAL: scanRadius ===
    // blastRadius() === 6, pinned by pb377 p7 on the wire). The fixture uses a distinct radius
    // to prove the ring's circle is DERIVED FROM sat.radius per satellite, not from a config
    // constant - the painter is radius-agnostic by design.
    radius: cfg.scanRadius + 3, fuel: 0, fuelCapacity: cfg.fuelCapacity, orbit: false,
  };
  const room = {
    era: "1986", round: 0, clock: "held", you: "blue",
    pieces: [
      { id: "blue:land", side: "blue", domain: "land", kind: null, x: 79, y: 44 },
    ],
    sites: [],
    satellites: [recon, killer, swept],
  };
  const emptyRoom = { ...room, satellites: [] };
  const roomBefore = JSON.stringify(room);
  const view = makeView({ scale: 4, left: 0, top: 0 });

  function frame(roomArg, viewMode) {
    const rec = recorder();
    const result = paintMatch(rec.ctx, board, roomArg, { view, own: "blue", viewMode });
    return { ...result, ops: rec.ops, texts: rec.texts };
  }

  // --- (p889-gate): the orbital layers belong to the satellites view and only there ----------
  const satFrame = frame(room, "satellites");
  const terrainFrame = frame(room, "terrain");
  const politicalFrame = frame(room, "political");
  ok(fail, "(p889-gate) the satellites view carries the orbital layers",
    satFrame.layers.includes("satellites") && satFrame.layers.includes("satelliteInset"));
  ok(fail, "(p889-gate) the terrain view carries no orbital layers",
    !terrainFrame.layers.includes("satellites") && !terrainFrame.layers.includes("satelliteInset"));
  ok(fail, "(p889-gate) the ownership view carries no orbital layers",
    !politicalFrame.layers.includes("satellites") && !politicalFrame.layers.includes("satelliteInset"));
  eq(fail, "(p889-gate) the rings draw every satellite in the room frame, both sides",
    satFrame.satelliteRings, 3);
  eq(fail, "(p889-gate) the other views draw no rings and no box",
    JSON.stringify([terrainFrame.satelliteRings, terrainFrame.satellites,
      politicalFrame.satelliteRings, politicalFrame.satellites]), "[0,0,0,0]");
  // pb878's rule, on this fixture too: the picture is a VIEW, the room is untouched by it.
  eq(fail, "(p889-gate) painting the orbital view changes nothing in the room",
    JSON.stringify(room), roomBefore);

  // --- (p889-ring-radius): the circle is the satellite's own radius, per satellite ------------
  // The rings are the DASHED arcs (paintSatelliteRings sets a dash inside save/restore); the
  // capital markers are solid circles on the same recorder, so the dash flag separates them.
  const arcs = satFrame.ops.filter((op) => op.op === "arc" && op.dashed);
  eq(fail, "(p889-ring-radius) one circle per satellite in the frame", arcs.length, 3);
  const expectedRadii = [
    (cfg.scanRadius + 0.5) * 4,
    (killRadius + 0.5) * 4,
    (cfg.scanRadius + 3 + 0.5) * 4,
  ].sort((a, b) => a - b);
  eq(fail, "(p889-ring-radius) every ring's circle is the satellite's own radius, scaled",
    JSON.stringify(arcs.map((op) => op.r).sort((a, b) => a - b)), JSON.stringify(expectedRadii));
  // The config currently makes scanRadius === blastRadius() === 6, so a kill-radius circle and a
  // scan-radius circle are the same size today; the wire pin for the killer's radius is pb377 p7,
  // and the derivation pin above is the swept satellite's distinct radius.
  const centres = new Set(arcs.map((op) => op.x + "," + op.y));
  eq(fail, "(p889-ring-radius) each circle is centred on its own satellite's cell",
    centres.size, 3);

  // --- (p889-killer-row): the box names the killer's destination, and only orbits -------------
  const rows = satFrame.texts.map((entry) => entry.text);
  const killerRow = killer.side + " " + killer.x + "," + killer.y + " killer -> "
    + killer.target.x + "," + killer.target.y;
  const reconRow = recon.side + " " + recon.x + "," + recon.y + " fuel "
    + recon.fuel + "/" + recon.fuelCapacity;
  ok(fail, "(p889-killer-row) the insert box names the killer's destination, not a fuel line",
    rows.includes(killerRow) && !rows.some((row) => row.includes("killerSat") && row.includes("fuel")));
  eq(fail, "(p889-killer-row) the insert box lists exactly the satellites still in orbit",
    satFrame.satellites, 2);
  eq(fail, "(p889-killer-row) the insert box lists only the satellites still in orbit",
    rows.filter((row) => row.includes(swept.x + "," + swept.y)).length, 0);
  ok(fail, "(p889-killer-row) the recon satellite's row carries its fuel", rows.includes(reconRow));

  // --- (p889-empty-era): the era the wire leaves empty still gets a picture -------------------
  const emptyFrame = frame(emptyRoom, "satellites");
  eq(fail, "(p889-empty-era) an empty orbit draws no rings", emptyFrame.satelliteRings, 0);
  ok(fail, "(p889-empty-era) the insert box reads \"none in orbit\" for an empty orbit",
    emptyFrame.texts.some((entry) => entry.text === "none in orbit"));
  eq(fail, "(p889-empty-era) the empty box lists nothing", emptyFrame.satellites, 0);
  ok(fail, "(p889-empty-era) the orbital layers are still the satellites view's alone",
    emptyFrame.layers.includes("satellites") && emptyFrame.layers.includes("satelliteInset")
    && !frame(emptyRoom, "terrain").layers.includes("satellites"));
  // The status note (app.js) counts the orbital picture per side, from the in-orbit list only.
  ok(fail, "(p889-empty-era) the status note counts the satellites still in orbit, per side",
    /viewMode === "satellites"\s*\n\s*\? "Satellites: blue " \+ satellites\.filter\(\(sat\) => sat\.side === "blue" && sat\.orbit !== false\)\.length/.test(APP)
    && /", red " \+ satellites\.filter\(\(sat\) => sat\.side === "red" && sat\.orbit !== false\)\.length/.test(APP));

  // --- (p889-toggle-page): the strip row's wiring, its ink, and where it returns to -----------
  ok(fail, "(p889-toggle-page) the strip row leaves the satellites view again",
    APP.includes("function toggleSatelliteMode() {\n"
      + "  setViewMode(viewMode === \"satellites\" ? \"terrain\" : \"satellites\");\n"
      + "}"));
  ok(fail, "(p889-toggle-page) the satellite row is wired to the same view switch the key reaches",
    APP.includes("sats.addEventListener(\"click\", toggleSatelliteMode);"));
  ok(fail, "(p889-toggle-page) the view switch keeps the satellite row's ink in step",
    APP.includes("  syncSatelliteMode();\n  drawMatch();"));
  ok(fail, "(p889-toggle-page) the satellite row's pressed state mirrors the view mode",
    APP.includes("button.setAttribute(\"aria-pressed\", viewMode === \"satellites\" ? \"true\" : \"false\");")
    && APP.includes("button.classList.toggle(\"armed\", viewMode === \"satellites\");"));
  // PORT DECISION (AC1): the second press returns to TERRAIN whatever view you came from - the
  // prior view is not kept. p.12's "remove the global picture" is honoured; the reading below is
  // the port's, and the original's is UNVERIFIED (header).
  ok(fail, "(p889-toggle-page) pressing again returns to terrain - the prior view is not kept",
    APP.includes("function toggleSatelliteMode() {\n"
      + "  setViewMode(viewMode === \"satellites\" ? \"terrain\" : \"satellites\");\n"
      + "}"));

  // --- (p889-display-only): no destination door on the satellite screen (PORT DECISION) -------
  // The port's only door is the purchase arm's, on any view: the buy row aims a satellite or a
  // killer at any point on the map, and a killer is re-aimed server-side (pb377 p4). The satellite
  // view itself sends nothing - p.32's "given destinations on this screen (only)" is not
  // implemented as a screen-only door. Marked PORT DECISION; the original's behaviour is
  // UNVERIFIED (header).
  ok(fail, "(p889-display-only) the destination door is the purchase arm's, on any view",
    APP.includes("Arm this, then click any point on the map to put the satellite over it.")
    && APP.includes("Arm this, then click the point in space where the killer should explode."));
  ok(fail, "(p889-display-only) the page never sends a satellite move or re-aim",
    !/op:\s*"satellite/.test(APP) && !/orderSatellite/.test(APP) && !/retarget/i.test(APP));

  console.log("pb889_satellite_view_guard: " + name + " arms p889-gate/-ring-radius/-killer-row/"
    + "-empty-era/-toggle-page/-display-only green");
}