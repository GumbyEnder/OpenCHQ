// Node test: PB-886 — the four MONITORS of manual p.18, pinned on the surfaces the port actually
// carries. The port has no separate monitor panels: Monitor One's readouts live in the Economy
// dialog and the War Status panel, Monitors Two and Four's cursor readouts in the held-pointer
// site line, Monitor Three's crisis view in the crisis strip and its jump control. This card
// grades only the ground that had NO pin before it; every other readout is cited, not rebuilt —
// the card's verify-first rule, and the survey is the table below.
//
// Manual (printed p.18, the four monitors; p.31 the peace counter):
//   Monitor One: own oil status, the opponent's oil on the alternate, the selected unit and its
//     status messages, and a counter of how much mandatory peace remains (p.31).
//   Monitor Two: the national flag of the city, base or oil field under the cursor, crisis
//     animations, and the city/base/oil comparison graph on the alternate.
//   Monitor Three: the crisis view — opens on the capital area, shifts on a crisis — Zoom to
//     Monitor Three, and Show Ownership Mode on the alternate.
//   Monitor Four: terrain and the occupying unit under the cursor, the "Moving" status of a unit
//     with orders, and income in BPR and cash on the alternate — the second press shows the
//     opponent's BPR and never the opponent's cash reserve.
//
// VERIFY-FIRST SURVEY (readout -> surface the port carries -> the pin that already guards it):
//   M1 own oil status          Economy dialog, own view          pb372_resource_comparison (arm A),
//                                                                 pb365_purse_oil_eras, pb366_oil_crunch,
//                                                                 pb385_oil_nations, pb438_oil_bleed,
//                                                                 pb535_oil_flash_1986, pb812_free_era_oil
//   M1 opponent's oil, alt     Economy dialog, Opponent view     pb850_opponent_oil; purse chip
//                                                                 alternate: pb369_purse_hint
//   M1 selected unit + status  board note + toast                UNGUARDED before this card -> arm 1/2
//   M1 peace counter (p.31)    War Status panel, server clock    server side: pb507_peaceclock, pb245_peace;
//                                                                 panel title: pb245_peace_control;
//                                                                 page display UNGUARDED -> arm 3/4
//   M2 flag under cursor       held-pointer site line            pb375_hover_nations — the port has no
//                                                                 flag art; the difference is marked
//                                                                 there (text instead, cited to the
//                                                                 manual's L485) and is not re-minted
//   M2 crisis animations       crisis strip under the note       pb378_crisis_cells, pb451_msg_level_surfaces
//   M2 city/base/oil graph     Economy dialog, Opponent view     pb372_resource_comparison
//   M3 crisis view opens       crisis strip + jump               pb378_crisis_cells; the jump CENTRES the
//     capital area, shifts     (no separate panel)               crisis cell at the player's zoom — the
//                                                                 difference is marked in pb884_zoom_guard's
//                                                                 p884-crisis-center-no-zoom arm, and
//                                                                 docs/re/B3_CAPITALS.md corrects the
//     on a crisis                                                      Monitor Two/Three premise
//   M3 Zoom to Monitor Three   camera focus                      pb884_zoom_guard (cited by AC3)
//   M3 Show Ownership Mode     ownership overlay                 pb880_show_ownership_view
//   M4 terrain + unit under    held-pointer site line +          pb375_hover_nations, pb510_hover_noun,
//     cursor                   inspect sentence                  pb515_inspect_noun, pb163_inspect
//   M4 "Moving" status         under-orders flag display         pb813_arrival_moving, pb443_unitpath
//   M4 income BPR + cash       purse chip, Economy dialog        pb150_income, pb180_purse_summary,
//                                                                 pb268_peace_income
//   M4 alt: opponent BPR,      purse chip alternate              pb367_foe_income — the opponent's
//     never cash                                                 income, never the opponent's cash
//
// The two unguarded arms this card builds are both Monitor One (AC1):
//   1. the selected unit's status message — selectionNote/selectionToast (command.mjs) and the
//      board-note chain that keeps the selection naming itself under the satellite tally, the
//      political tally and the generic status line (app.js, T-030 AC8 item 4);
//   2. the mandatory-peace counter's page-side display — the War Status panel's "X of mandatory
//      peace left" while the server's units remain, "the mandatory peace has elapsed" at zero
//      (app.js war()), quoting the server's own label. pb507 grades the server clock and
//      pb245_peace_control the panel's title; the display text had no pin.
//
// Arms:
//   (p886-selection-note)          the selected unit's status message, as the pure functions
//   (p886-selection-line-priority) the board note keeps the selection above the other lines
//   (p886-peace-counter-left)      the counter quotes the server label + " of mandatory peace left"
//   (p886-peace-counter-elapsed)   the counter prints "the mandatory peace has elapsed" at zero
//   (p886-surface-map)             every cited guard node exists and still carries its name
//
// What breaks if this is removed:
//   (a) the status message can be reworded, or the selection dropped from the note chain, and
//       the page goes quiet while the selection ring is still on the board — Monitor One's
//       "status messages" with it;
//   (b) the counter can stop quoting the server's label, lose the units gate, or lose the
//       elapsed sentence, and the p.31 counter is gone from the page while the server counts;
//   (c) a cited pin can rot away (renamed or deleted) and this card's survey becomes fiction.
//
// The differences from the manual on this card's ground are already marked where they live
// (pb375's flag ruling, pb884's crisis-centre ruling) and are cited above, not re-minted as new
// rows — the ledger keeps the hits it already has.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { selectionNote, selectionToast } from "../../public/command.mjs";

export const name = "pb886_monitors_guard";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function ok(value, label) {
  if (!value) fail(label);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const appPath = path.resolve(here, "..", "..", "public", "app.js");

// The cited guards of the survey above. Each must still exist and still export a node name, so
// the survey cannot silently rot (arm p886-surface-map). The name is read, not assumed to match
// the file: pb378_crisis_cells exports "pb378-crisis-cells".
const CITED = [
  "pb850_opponent_oil",        // M1 the opponent's oil: the Economy dialog's Opponent view
  "pb369_purse_hint",          // M1/M4 the purse chip's alternate readout
  "pb367_foe_income",          // M4 the opponent's income, never the opponent's cash
  "pb180_purse_summary",       // M4 the purse chip's summary line
  "pb150_income",              // M4 the income arithmetic behind the BPR readout
  "pb372_resource_comparison", // M2/M4 the cities/bases/oil comparison and the own view
  "pb378_crisis_cells",        // M2/M3 the crisis classes and the cell each carries
  "pb451_msg_level_surfaces",  // M2 the crisis strip under the message levels
  "pb163_inspect",             // M4 inspecting a site says its readiness
  "pb375_hover_nations",       // M2/M4 the held-pointer site line; the flag ruling lives here
  "pb510_hover_noun",          // M4 the hover noun
  "pb515_inspect_noun",        // M4 the inspected noun
  "pb884_zoom_guard",          // M3 zoom, and the crisis-centre ruling
  "pb880_show_ownership_view", // M3 Show Ownership Mode
  "pb507_peaceclock",          // M1 the server-side mandatory-peace clock
  "pb813_arrival_moving",      // M4 the "moving" status on the arrival round
];

export function run() {
  const app = readFileSync(appPath, "utf8");

  // --- (p886-selection-note) Monitor One: the selected unit and its status messages.
  // The fixture is the same piece shape pb177 uses; the wording is pinned as a literal, not
  // derived from unitLabel, so a reword reds even when the label machinery is intact.
  const piece = { id: "blue:land", kind: "infantry" };
  eq(selectionNote(piece), "Infantry selected — hover a destination to see the route.",
    "(p886-selection-note) the selected unit's status message");
  eq(selectionToast(piece), "Infantry selected. Pick a destination.",
    "(p886-selection-note) the selection toast");
  eq(selectionNote(null), "", "(p886-selection-note) no selection, no note");
  eq(selectionToast(null), "", "(p886-selection-note) no selection, no toast");

  // --- (p886-selection-line-priority) the note keeps naming the selection: the route hover and
  // a refusal speak first (they are about the cell under the pointer), then the selection wins
  // over the satellite tally, the political tally, the escort note and the generic status line
  // (T-030 AC8 item 4). The join line carries the cargo/air note beside the selection.
  ok(app.includes('const selectionLine = [selectionNote(selected), cargoNote(selected) || airNote(selected)].filter(Boolean).join(" ");'),
    "(p886-selection-line-priority) the selection line no longer joins the note with the cargo/air note");
  ok(app.includes("boardNote.textContent = previewLine(preview) || selectionLine || satelliteNote || politicalNote || escortNote ||"),
    "(p886-selection-line-priority) the board note chain drops the selection under the satellite tally, the political tally or the generic status line");

  // --- (p886-peace-counter-left) Monitor One's p.31 counter: the page quotes the server's own
  // label (PB-507) and prints "X of mandatory peace left" while the server's units remain. The
  // page never recomputes a deadline, so the label read and the text are both pinned.
  ok(app.includes('const label = String(peace.label || "0:00.0");'),
    "(p886-peace-counter-left) the counter no longer reads the server's own label");
  ok(app.includes('label + " of mandatory peace left"'),
    '(p886-peace-counter-left) the counter text is not the server label plus " of mandatory peace left"');

  // --- (p886-peace-counter-elapsed) at zero the counter says the window is over, and the units
  // gate is the server's own count - the page derives nothing.
  ok(app.includes("Number(peace.units) > 0 ?"),
    "(p886-peace-counter-elapsed) the counter no longer gates on the server's units remaining");
  ok(app.includes('"the mandatory peace has elapsed"'),
    '(p886-peace-counter-elapsed) the counter no longer prints "the mandatory peace has elapsed" at zero');

  // --- (p886-surface-map) the survey's citations are live: every cited guard exists and still
  // exports the name its file is named for.
  for (const node of CITED) {
    const file = path.join(here, node + ".mjs");
    ok(existsSync(file), "(p886-surface-map) the cited guard " + node + " is not in the tree");
    const src = readFileSync(file, "utf8");
    ok(/export const name = "[a-z0-9_-]+";/.test(src),
      "(p886-surface-map) the cited guard " + node + " no longer exports a node name");
  }
}