// Node pb881_screen_macro_page: the screen-macro page wiring (PB-881).
//
// The manual, printed p.33: "in IBM systems you would press the ALT key plus a number to define the
// macro. From then on, pressing that number alone would send you to the pre-set window location and
// size." p.33 also directs the definition itself: "To define a macro, zoom to the area you wish to
// program. Center the zoom box in an area you like, size it to your preference, and set up the
// background the way you wish (such as Show Air Units or Show Ownership). Then press Program Screen
// Macro." and the return: "To return to that exact zoom location and window size, simply press the
// Execute Macro key corresponding to the ID of the macro you defined." (quoted by the PM at 17993).
// p.34: "The first four macro IDs are already programmed into the game, but can be overwritten ...
// They zoom to Europe, the Middle East, Japan, and North America." The macros module (macros.mjs)
// owns the four numbers a macro keeps and the four start-up presets; the page (app.js) owns the keys
// and the repaint.
//
// GROUND THIS NODE GRADES - the page wiring only. Everything below is already pinned and is cited,
// not re-pinned:
//   * pb274_macros - the four preset boxes against the served site table, store->recall round-trips
//     of centre/size/mode at the same and a smaller viewport, persistence through the one
//     browser-wide key, an unreadable value opening empty, re-store overwriting a preset, Undo
//     Macro's one remembered view (camera and mode), and the key classifier's claim set.
//   * pb281_macro_fit - recall keeps the stored zoom on the same viewport, caps to the viewport when
//     the box is genuinely bigger, and keeps the centre under the cap.
//   * pb289_resize_keep - "the macro recall and the resize read one zoom for one box".
//   * camera_zoom - the '+'/'-' zoom-step pin; it carries no macro ground (verified: it imports only
//     render.mjs's zoom exports, no macro leg).
//
// What is new here is the wiring between that module and the page, which no leg pins:
//   A1 p881-key-claim      the keydown handler claims the classifier's gesture, swallows it, and
//                          dispatches store/recall ahead of the page's own key branches;
//   A2 p881-mode-rides     the background mode rides the macro both ways - stored with the view on
//                          screen, restored on recall. The manual directs it (p.33): "set up the
//                          background the way you wish (such as Show Air Units or Show Ownership)"
//                          before the macro is programmed. The port's viewMode triad is its
//                          reconstruction of the original's map backgrounds; the macro carries the
//                          mode the way the manual directs, and this is the leg that proves it.
//   A3 p881-browser-wide   the book is a browser-wide localStorage setting rebuilt against the site
//                          list it derives its presets from - the manual's macros are "saved
//                          throughout the game, and between games".
//   A4 p881-empty-slot     an empty slot announces itself instead of moving the camera. The
//                          divergence record: the manual's "pressing that number alone would send
//                          you to the pre-set window" assumes every number has a view; the port
//                          marks the empty case instead (the product's own comment on the macro
//                          section and MACRO_HELP in macros.mjs carry the same note).
//
// The seat-free reading is pinned by construction (pb880's p880-no-seat precedent): a seat-scoped
// book cannot present the browser-wide localStorage strings A3 asserts, and the product comment on
// the macro section already records why - "a client setting, not a seat field".
//
// This is a structural page pin in the in_match_controls convention, read off the file the server
// serves from (web/public/app.js on disk - the static server serves these bytes). The browser leg
// (a real Alt+3 press) is out of scope for this card; the module-level behaviour is pb274's.
import { readFileSync } from "node:fs";

function fail(message) {
  throw new Error(message);
}

export const name = "pb881_screen_macro_page";

const APP = new URL("../../public/app.js", import.meta.url);

// The keydown dispatch block, exact. It sits ahead of the page's own branches because it is the
// only modifier gesture there - the product's own comment says so, and the block's own text carries
// the preventDefault and the return that make the claim exclusive.
const DISPATCH = [
  "  const macroKey = macroKeyAction(event);",
  "  if (macroKey) {",
  "    event.preventDefault();",
  '    if (macroKey.type === "store") storeMacro(macroKey.id);',
  "    else recallMacro(macroKey.id);",
  "    return;",
  "  }",
].join("\n");

export async function run(ctx) {
  const app = readFileSync(APP, "utf8");

  // A1 - the page claims the gesture, swallows it, and dispatches store/recall.
  if (!app.includes(DISPATCH)) {
    fail("(p881-key-claim) the page claims the macro gesture, prevents the browser default, and returns before its own key branches");
  }

  // A2 - the background mode rides the macro both ways.
  if (!app.includes("macroBook().store(id, view, viewMode);")) {
    fail("(p881-mode-rides) a stored macro keeps the background mode on screen, not a fixed one");
  }
  if (!app.includes("if (got.mode !== viewMode) setViewMode(got.mode);")) {
    fail("(p881-mode-rides) recall puts the stored background mode back on the canvas");
  }

  // A3 - a browser-wide setting, rebuilt against the site list it derives its presets from.
  if (!app.includes("get: (key) => localStorage.getItem(key),")
      || !app.includes("set: (key, value) => localStorage.setItem(key, value),")) {
    fail("(p881-browser-wide) the macro book is a browser-wide localStorage setting, not a per-session or per-seat one");
  }
  if (!app.includes("if (macroBookCache && macroBookSites === sites) return macroBookCache;")) {
    fail("(p881-browser-wide) the book rebuilds once against the site list it derives its presets from");
  }

  // A4 - the divergence record: an empty slot says so and moves nothing.
  if (!app.includes('say("Macro " + id + " is empty: hold Alt+" + id + " to store the view you are on.");')) {
    fail("(p881-empty-slot) an empty slot announces itself instead of sending the player to a view that was never stored");
  }

  console.log("pb881 page wiring: keydown claim, mode both ways, browser-wide book, empty-slot record");
}