// PB-944: the view-toggle copy cluster - one HUD button, four copy sources, zero drift.
//
// Verify-first at 98694f29 (PB-942 tip): the #viewToggle button's user-visible copy is written in
// FOUR places that must agree, and not one of them was pinned by any test under web/test/ before
// this card - grep web/test/ for VIEW_LABEL, for any of the three tooltip strings, for ">Terrain<",
// for "Ownership": zero hits. What IS pinned is the structure around the copy: pb878 pins the
// VIEW_MODES array, the cycleViewMode wrap, the P-key handler and the click listener; pb889 pins
// the satellites readout; in_match_controls pins the button's id. The copy itself - what the player
// reads on the HUD button, its tooltip, and the macro page - was free to drift from the labels the
// manual names. That is card slice (c): help/tooltip/panel terminology consistency without stale
// placeholder or contradictory strings, plus slice (a)'s HUD label.
//
// The four sources:
//   1. web/public/index.html   - the static first-paint button (text + title attribute);
//   2. app.js VIEW_LABEL       - the label map setViewMode writes on every cycle;
//   3. app.js setViewMode      - the three button.title tooltips, each naming the NEXT mode;
//   4. app.js macro page       - the "Ownership: on/off" row and its "Who holds what (P)" title.
//
// Citations: Manual p.32 "Show Ownership" (the ownership view's command name - VIEW_LABEL's
// political value); Manual p.29 L924 "Show Satellites" (PB-224 AC5); Manual p.12 key rows (the (P)
// binding every tooltip promises and the P-key handler honors); Manual p.33 screen macros (PB-274
// panel). app.js carries the PB-063 rule at the write site: "the label names the view that is ON."
//
// app.js is DOM-bound (300+ document/window references) and cannot be imported headlessly, so -
// the pattern 31 existing guards use (camera_pan.mjs, pb878_show_terrain_view.mjs) - this pin reads
// both product files as source text. Deterministic, no disk, no OPENCHQ_WEB_DATA needed.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = readFileSync(path.join(here, "..", "..", "public", "app.js"), "utf8");
const HTML = readFileSync(path.join(here, "..", "..", "public", "index.html"), "utf8");

export const name = "pb944_view_toggle_copy";

const countOf = (hay, needle) => hay.split(needle).length - 1;

const TIP_TERRAIN = '"Showing terrain; click for who holds what (P)"';
const TIP_POLITICAL = '"Showing who holds what; click for satellites (P)"';
const TIP_SATELLITES = '"Showing satellites of both sides; click for terrain (P)"';
const MACRO_RUN = '() => setViewMode(viewMode === "political" ? "terrain" : "political")),';
const P_HANDLER = 'if (event.key === "p" || event.key === "P") return cycleViewMode();';
const LABEL_WRITE = "button.textContent = VIEW_LABEL[viewMode];";

export async function run() {
  const failed = [];
  const fail = (arm, why) => failed.push("(" + arm + ") " + why);

  // ---- parse the two source lines the other arms cross-check against -------------------------
  const modesSrc = (APP.match(/const VIEW_MODES = \[([^\]]*)\];/) || [, ""])[1];
  const modes = modesSrc.split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
  const labelSrc = (APP.match(/const VIEW_LABEL = \{([^}]*)\};/) || [, ""])[1];
  const labels = {};
  for (const m of labelSrc.matchAll(/(\w+):\s*"([^"]*)"/g)) labels[m[1]] = m[2];

  // ---- arm 1: the label map carries the manual's terms, written from one place ---------------
  // Manual p.32 "Show Ownership", p.29 "Show Satellites": the map's values are the manual's terms,
  // each mode has exactly one label, no label is its own wire id, and PB-063's single writer
  // (the map, never a hardcoded string at the write site) is the only textContent write.
  if (!modes.length) fail("pb944-label-map", "VIEW_MODES could not be parsed from app.js");
  const labelKeys = Object.keys(labels).sort();
  const modeKeys = modes.slice().sort();
  if (labelKeys.join(",") !== modeKeys.join(",")) {
    fail("pb944-label-map", "VIEW_LABEL keys [" + labelKeys.join(",") + "] do not cover VIEW_MODES [" + modeKeys.join(",") + "]");
  }
  if (labels.terrain !== "Terrain") fail("pb944-label-map", 'terrain label is "' + labels.terrain + '", expected "Terrain"');
  if (labels.political !== "Ownership") fail("pb944-label-map", 'political label is "' + labels.political + '", expected "Ownership" (manual p.32 "Show Ownership")');
  if (labels.satellites !== "Satellites") fail("pb944-label-map", 'satellites label is "' + labels.satellites + '", expected "Satellites" (manual p.29 "Show Satellites")');
  const values = Object.values(labels);
  if (new Set(values).size !== values.length) fail("pb944-label-map", "two modes share one label");
  for (const k of labelKeys) {
    if (labels[k] === k) fail("pb944-label-map", "label for " + k + " is the raw wire id");
  }
  if (countOf(APP, LABEL_WRITE) !== 1) {
    fail("pb944-label-map", 'the map write "' + LABEL_WRITE + '" appears ' + countOf(APP, LABEL_WRITE) + " times, expected exactly 1 (PB-063: one writer)");
  }

  // ---- arm 2: the first paint equals the first label the script writes (PB-063) ---------------
  // index.html ships the button before any script runs; its text must be VIEW_LABEL.terrain or the
  // first click repaints a label the first paint never showed. Its title names the current mode,
  // the next mode's vocabulary, and the (P) binding.
  const btn = HTML.match(/<button[^>]*id="viewToggle"[^>]*>([^<]*)<\/button>/);
  if (!btn) {
    fail("pb944-initial-markup", "no #viewToggle button found in index.html");
  } else {
    if (countOf(HTML, 'id="viewToggle"') !== 1) {
      fail("pb944-initial-markup", 'id="viewToggle" appears ' + countOf(HTML, 'id="viewToggle"') + " times in index.html, expected 1");
    }
    const firstPaint = btn[1];
    if (firstPaint !== labels.terrain) {
      fail("pb944-initial-markup", "first-paint text \"" + firstPaint + "\" does not equal the terrain label \"" + labels.terrain + "\" (PB-063)");
    }
    const title = (btn[0].match(/title="([^"]*)"/) || [, ""])[1];
    for (const want of ["Terrain", "who holds what", "(P)"]) {
      if (!title.includes(want)) {
        fail("pb944-initial-markup", 'first-paint title "' + title + '" does not name "' + want + '"');
      }
    }
  }

  // ---- arm 3: every tooltip names the NEXT mode in the cycle, and the key it promises works ---
  // PORT DECISION: the tooltip wording, the macro-page on/off row and the first-paint title are
  // port-side copy - the 1990 exe ships no mouse tooltip on the view control and no macro panel;
  // the mode names they wrap are the manual's (p.29 Show Satellites, p.32 Show Ownership).
  // Each tooltip sits at a cycle position and points at the next mode using the copy's own
  // vocabulary (terrain -> "who holds what" -> satellites -> terrain), and every one of them
  // promises the (P) binding the key handler actually honors, case-folded.
  for (const [tip, nextWord, pos] of [
    [TIP_TERRAIN, "who holds what", "terrain"],
    [TIP_POLITICAL, "satellites", "political"],
    [TIP_SATELLITES, "terrain", "satellites"],
  ]) {
    const n = countOf(APP, tip);
    if (n !== 1) {
      fail("pb944-tooltip-cycle", "tooltip for " + pos + ' appears ' + n + ' times, expected exactly 1: ' + tip);
    } else if (!tip.includes(nextWord)) {
      fail("pb944-tooltip-cycle", "tooltip for " + pos + " does not name the next mode's vocabulary: " + tip);
    }
  }
  if (countOf(APP, P_HANDLER) !== 1) {
    fail("pb944-tooltip-cycle", 'the (P) handler "' + P_HANDLER + '" appears ' + countOf(APP, P_HANDLER) + " times, expected exactly 1 - the binding every tooltip promises");
  }

  // ---- arm 4: the macro page row uses the HUD's word, and toggles ownership <-> terrain -------
  // PB-274 (manual p.33 screen macros): the panel row is the same feature the HUD button drives,
  // so its label word must equal VIEW_LABEL.political and its key hint must be the (P) the
  // handler honors. The row and its run clause each appear exactly once.
  const rowRe = /act\(viewMode === "political" \? "(\w+): on" : "\1: off", "([^"]*)"/;
  const rows = [...APP.matchAll(new RegExp(rowRe.source, "g"))];
  if (rows.length !== 1) {
    fail("pb944-macro-panel-line", "the ownership macro row appears " + rows.length + " times, expected exactly 1");
  } else {
    const rowWord = rows[0][1];
    const rowTitle = rows[0][2];
    if (rowWord !== labels.political) {
      fail("pb944-macro-panel-line", 'the panel row says "' + rowWord + '" but the HUD label says "' + labels.political + '" - terminology drift');
    }
    if (rowTitle !== "Who holds what (P)") {
      fail("pb944-macro-panel-line", 'the panel row title is "' + rowTitle + '", expected "Who holds what (P)"');
    }
  }
  if (countOf(APP, MACRO_RUN) !== 1) {
    fail("pb944-macro-panel-line", 'the row run clause "' + MACRO_RUN + '" appears ' + countOf(APP, MACRO_RUN) + " times, expected exactly 1");
  }

  // ---- arm 5: no stale placeholder or contradictory token in any of the four copy sources -----
  // The copy sources as the product actually carries them: the label map's contents, the three
  // tooltips, the macro row's source text, and the first-paint button markup.
  const tipMatches = APP.match(/"Showing [^"]*"/g) || [];
  const sources = [
    ["VIEW_LABEL", labelSrc],
    ["tooltips", tipMatches.join(" | ")],
    ["macro row", rows.length ? rows[0][0] : ""],
    ["first paint", btn ? btn[0] : ""],
  ];
  for (const [where, src] of sources) {
    if (!src) continue;
    for (const token of ["undefined", "TODO", "FIXME", "lorem", "site_", "City ", "Oil ", "  "]) {
      if (src.includes(token)) {
        fail("pb944-no-stale-copy", "stale token \"" + token + "\" in the " + where + " copy: " + src.slice(0, 80));
      }
    }
  }

  if (failed.length) {
    throw new Error("PB944_VIEW_TOGGLE_COPY FAIL:\n" + failed.join("\n"));
  }
}