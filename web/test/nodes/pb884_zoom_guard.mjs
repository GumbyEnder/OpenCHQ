// PB-884: zoom, resize-zoom-window, scrolling zoom, unzoom and the crisis focus (manual p.18,
// "Looking Around the War Room", and the p.6 tutorial), pinned against the port's camera.
//
// What the port actually is at this sha: ONE map canvas (#board) with a continuous whole-cell
// camera scale (render.mjs MIN_ZOOM..MAX_ZOOM), not the original's cycle of small, larger and
// full-screen zoom windows. The ladder, the floor/ceiling holds and the cursor anchor are already
// pinned by camera_zoom (T-019 follow-up): '+'/'-' are +/-1 whole cells, the ends hold, the cell
// under the anchor screen point stays under it, and the wheel is the proportional entry point that
// anchors at the cursor. The drag pan is pinned by camera_pan (PB-083) and the kept camera on a
// resize by pb289_resize_keep (PB-280/PB-289). This node grades only the ground those do not
// cover, and marks where the port differs from the manual instead of pretending it matches:
//
//   p884-key-zoom-center-anchored  (AC1, DIFFERS)  the keyboard zoom anchors at the VIEWPORT
//     CENTRE (app.js zoomStep passes view.viewW/2, view.viewH/2), not at the cell under the
//     cursor - manual p.18 says the zoom centres on the cursor's cell. The port honours the
//     cursor only through the wheel (camera_zoom's wheel arm); the keyboard path has no cursor.
//   p884-one-map-no-zoom-window    (AC2, DIFFERS)  the port has no separate zoom window to
//     resize: one #board canvas, no zoom-window element, no window-cycling export, no window
//     size key. Manual p.18's small/larger/full-screen zoom windows became one continuous
//     camera; the resize path keeps THAT camera (pb289_resize_keep, PB-289).
//   p884-scroll-zoom-step          (AC3)           the zoomed view scrolls a little at a time:
//     the arrow keys pan exactly 8 cells per press (step = 8 * view.scale device px, applied
//     through panBy at ANY zoom, with no zoom gate), and panBy moves the camera without
//     touching the scale.
//   p884-unzoom-toggle             (AC4)           pressing '-'/'_' steps down one cell (the
//     floor hold is camera_zoom's), and '0' returns to the FULL MAP: refit() is a whole-world
//     reset - fitViewport over the whole board, fitCamera, no keepCamera - so the board is
//     centred and the camera cannot go below the fit.
//   p884-crisis-center-no-zoom     (AC5, DIFFERS)  a crisis message's Zoom control CENTRES the
//     crisis cell at the player's current zoom and records the jump; it does not change the
//     scale. Manual p.18's "Zoom to Monitor Three" focused the map on the crisis area; the port
//     centres instead - PB-378 PORT DECISION (app.js:170, "the manual fixes neither").
//
// The structural needles are the page's own wiring; the behavioural arms run the real render.mjs
// exports on a fake view, the same split camera_zoom and camera_pan use.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { centerOn, fitCamera, fitViewport, panBy, zoomStepBy } from "../../public/render.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(path.join(here, "..", "..", "public", "app.js"), "utf8");
const INDEX = readFileSync(path.join(here, "..", "..", "public", "index.html"), "utf8");
const RENDER = readFileSync(path.join(here, "..", "..", "public", "render.mjs"), "utf8");

export const name = "pb884_zoom_guard";

function fail(message) {
  throw new Error(message);
}

// The text of a top-level function, comments stripped so prose cannot satisfy a pin.
function functionBlock(startPattern) {
  const at = SRC.search(startPattern);
  if (at < 0) fail("(p884-source) the " + startPattern.source + " function is gone from app.js");
  const rest = SRC.slice(at);
  const end = rest.indexOf("\n}");
  if (end < 0) fail("(p884-source) " + startPattern.source + " is not closed");
  return rest.slice(0, end).replace(/\/\/[^\n]*/g, "");
}

function needle(haystack, text, label) {
  if (!haystack.includes(text)) fail(label + ": the source no longer reads `" + text + "`");
}

function base(patch) {
  return Object.assign(
    { scale: 1, minScale: 1, left: 0, top: 0, viewW: 640, viewH: 272, boardW: 320, boardH: 136 },
    patch || {}
  );
}

export async function run() {
  // --- AC1: the keyboard zoom is one step, anchored at the viewport centre (DIFFERS: not the cursor)
  {
    const block = functionBlock(/function zoomStep\(direction\)/);
    needle(block, "camera = zoomStepBy(view, direction, view.viewW / 2, view.viewH / 2);",
      "(p884-key-zoom-center-anchored) the keyboard zoom anchors at the viewport centre");
    needle(SRC, 'if (event.key === "+" || event.key === "=") return zoomStep(1);',
      "(p884-key-zoom-center-anchored) the '+' key steps the zoom up");
    needle(SRC, 'if (event.key === "-" || event.key === "_") return zoomStep(-1);',
      "(p884-key-zoom-center-anchored) the '-' key steps the zoom down");

    // Behaviour: the world point at the screen centre stays there across a '+'.
    const view = base({ scale: 4, minScale: 2 });
    const worldX = (view.viewW / 2 - view.left) / view.scale;
    const worldY = (view.viewH / 2 - view.top) / view.scale;
    const after = zoomStepBy(view, 1, view.viewW / 2, view.viewH / 2);
    if (after.scale !== 5) {
      fail("(p884-key-zoom-center-anchored) a '+' press from scale 4 landed on scale " + after.scale + ", wanted 5 - the keyboard zoom is not a whole-cell step");
    }
    const movedX = (view.viewW / 2 - after.left) / after.scale;
    const movedY = (view.viewH / 2 - after.top) / after.scale;
    if (Math.abs(movedX - worldX) > 0.51 || Math.abs(movedY - worldY) > 0.51) {
      fail("(p884-key-zoom-center-anchored) the press moved the world point at the screen centre: (" +
        worldX.toFixed(2) + ", " + worldY.toFixed(2) + ") -> (" + movedX.toFixed(2) + ", " + movedY.toFixed(2) + ")");
    }
  }

  // --- AC2: one map canvas, no zoom window to resize (DIFFERS: the original cycled zoom windows)
  {
    const boardCanvases = INDEX.match(/<canvas id="board"/g) || [];
    if (boardCanvases.length !== 1) {
      fail("(p884-one-map-no-zoom-window) index.html carries " + boardCanvases.length + ' canvases with id="board", wanted exactly 1 - the map is one canvas');
    }
    const allCanvases = INDEX.match(/<canvas\b/g) || [];
    const otherCanvases = allCanvases.length - boardCanvases.length;
    if (otherCanvases > 1 || !INDEX.includes('id="timeLabelArt"')) {
      fail("(p884-one-map-no-zoom-window) index.html carries " + otherCanvases + " canvases besides #board; the only allowed other canvas is the hidden timeLabelArt label art");
    }
    if (/id="[^"]*(zoom|window)[^"]*"/i.test(INDEX)) {
      fail("(p884-one-map-no-zoom-window) index.html carries an element whose id names a zoom window - the port has no separate zoom window");
    }
    if (/export function \w*[Ww]indow\w*/.test(RENDER) || /zoomWindow/i.test(SRC)) {
      fail("(p884-one-map-no-zoom-window) render.mjs or app.js names a zoom-window cycle - the port has one continuous camera, not small/larger/full-screen windows");
    }
  }

  // --- AC3: the zoomed view scrolls a little at a time - 8 cells per arrow press at any zoom
  {
    needle(SRC, "const step = 8 * view.scale;",
      "(p884-scroll-zoom-step) one arrow press is 8 cells at the current zoom");
    needle(SRC, "const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };",
      "(p884-scroll-zoom-step) the four arrow keys carry the scroll step");
    const at = SRC.indexOf("const move = moves[event.key];");
    if (at < 0) fail("(p884-scroll-zoom-step) the keydown handler no longer looks the arrow up in moves");
    const panAt = SRC.indexOf("camera = panBy(view, move[0], move[1]);", at);
    if (panAt < 0) fail("(p884-scroll-zoom-step) the arrow pan no longer goes through panBy");
    const between = SRC.slice(at, panAt);
    if (!between.includes("if (!move) return;") || /scale|zoom/i.test(between.replace(/\/\/[^\n]*/g, ""))) {
      fail("(p884-scroll-zoom-step) the arrow pan is gated on something other than the key - scrolling must work at any zoom");
    }

    // Behaviour: panBy moves the camera by the delta and keeps the scale.
    const view = base({ scale: 8, minScale: 2, left: -13, top: 40 });
    const moved = panBy(view, 64, -32);
    if (moved.scale !== 8) {
      fail("(p884-scroll-zoom-step) a pan at scale 8 came back at scale " + moved.scale + " - scrolling must not zoom");
    }
    if (moved.left !== -13 + 64 || moved.top !== 40 - 32) {
      fail("(p884-scroll-zoom-step) a pan moved the camera to (" + moved.left + ", " + moved.top + "), wanted (" + (-13 + 64) + ", " + (40 - 32) + ")");
    }
  }

  // --- AC4: '-' steps down and '0' returns to the full map (refit is a whole-world reset)
  {
    const block = functionBlock(/function refit\(\)/);
    needle(block, "const fit = fitViewport(board.width, board.height, boardPayload.width || 320, boardPayload.height || 136, 64);",
      "(p884-unzoom-toggle) refit fits the WHOLE board into the canvas");
    needle(block, "camera = fitCamera(fit);",
      "(p884-unzoom-toggle) refit assigns the whole-world camera");
    if (/keepCamera/.test(block)) {
      fail("(p884-unzoom-toggle) refit keeps the old camera - '0' must return to the FULL MAP, not keep the zoomed view (PB-280's keep path belongs to the resize, not to '0')");
    }
    needle(SRC, 'if (event.key === "0") return refit();',
      "(p884-unzoom-toggle) the '0' key returns to the full map");

    // Behaviour: the fit camera shows the whole world, centred, and cannot go below the fit.
    const fit = fitViewport(960, 600, 320, 136, 64);
    const cam = fitCamera(fit);
    if (cam.scale !== 3) {
      fail("(p884-unzoom-toggle) a 960x600 canvas fits a 320x136 board at scale " + cam.scale + ", wanted 3 - the full map is not the whole world");
    }
    if (cam.left !== Math.floor((960 - 320 * 3) / 2) || cam.top !== Math.floor((600 - 136 * 3) / 2)) {
      fail("(p884-unzoom-toggle) the fit camera is not centred on the world: (" + cam.left + ", " + cam.top + ")");
    }
    if (cam.minScale !== cam.scale) {
      fail("(p884-unzoom-toggle) the fit camera's floor is " + cam.minScale + ", wanted the fit itself - '0' must not leave a zoom below the full map reachable");
    }
  }

  // --- AC5: a crisis jump CENTRES the crisis cell at the current zoom (DIFFERS: PB-378, no zoom-in)
  {
    const block = functionBlock(/function jumpToCrisis\(line\)/);
    needle(block, "camera = centerOn({ x, y }, viewForCanvas());",
      "(p884-crisis-center-no-zoom) the crisis jump centres the named cell");
    needle(block, "lastCrisisJump = { x, y, round: Number(line.round) || 0, text: String(line.text) };",
      "(p884-crisis-center-no-zoom) the crisis jump records what it jumped to");
    if (/scale\s*[:=]/.test(block)) {
      fail("(p884-crisis-center-no-zoom) the crisis jump changes the zoom - the port CENTRES at the player's zoom (PB-378 PORT DECISION, app.js:170), the manual's Monitor Three focus is not the port's behaviour");
    }

    // Behaviour: centerOn keeps the scale and centres the cell, seam handled.
    const view = base({ scale: 6, minScale: 2, left: -50, top: 10 });
    const centred = centerOn({ x: 100, y: 50 }, view);
    if (centred.scale !== 6) {
      fail("(p884-crisis-center-no-zoom) centering a cell came back at scale " + centred.scale + ", wanted 6 - the jump must not zoom");
    }
    if (centred.left !== Math.round(640 / 2 - 100.5 * 6) || centred.top !== Math.round(272 / 2 - 50.5 * 6)) {
      fail("(p884-crisis-center-no-zoom) the cell is not centred: (" + centred.left + ", " + centred.top + ")");
    }
    const seamed = centerOn({ x: 350, y: 50 }, view);
    const wrapped = centerOn({ x: 30, y: 50 }, view);
    if (seamed.left !== wrapped.left || seamed.top !== wrapped.top) {
      fail("(p884-crisis-center-no-zoom) x=350 and x=30 did not centre on the same wrapped cell - the seam was not handled");
    }
  }
}