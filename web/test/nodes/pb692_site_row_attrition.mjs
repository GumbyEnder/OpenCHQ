// Node pb692_site_row_attrition — a cell that HOLDS an oil-field site indexes its own row, not the
// land under it, and that row drains nothing. Graded on the REAL 1986 board, no lookup seam.
//
// PB-692 (PM 14714). PB-676 shipped `oilfield` out of `combat.attritionPerRound` (byte 0xE0, amount
// 0) but graded it through `attritionStep(match, () => "oilfield")` — a terrain name the board never
// carries, so the row proved nothing. This node asks the question on the shipped board instead:
// does the reference the exe's attrition indexes at an oil-field cell come from the TMAP land code
// or from the site that stands there?
//
// CITED (CHQ_unpacked.EXE, md5 d66cf37892b53e109f0bd032f9236c29, file = 0x3600 + ((seg-0x1000)<<4)
// + off):
//
//   1. The site is PAINTED INTO THE TERRAIN MAP, so the cell no longer reads its land code.
//      FUN_20b1_1a24 @ 20b1:1a24 (file 0x15B34) reads the site's subtype byte (15b52 `mov al,
//      [bx+0x1102]`, 15b56 `and ax,0x7`), clamps subtypes 1/2 to 2 (15b63-15b68), adds two
//      (15b6d `add WORD [bp-0x2],0x2`) and calls the map setter FUN_188b_0186 @ 188b:0186 with the
//      site anchor (15b71-15b7d `call 0x88b:0x186`). A type-5 oil field therefore writes terrain
//      code 7 at its anchor cell. `cmp WORD [bp-0x2],0x7 / jb` (15bbe-15bc2) then SKIPS the 3x3
//      neighbour paint for code 7 and above, so the field's neighbours keep their own codes.
//   2. ATTRITION THEN INDEXES THAT CODE, not the site record. FUN_1c0d_00b4 @ 1c0d:00b4 (file
//      0xF784) calls FUN_188b_00a4 (f7a8) for the terrain code of the cell the piece stands on, reads
//      `mov al,BYTE [bx+0x1996]` with bx = that code (f812) — the 15-byte table at DS:0x1996 — and
//      then `cmp WORD [bp-0x6],0x7 / jne` (f832) with `mov WORD [bp-0x2],0x0` (f838): a code-7 cell
//      forces the amount to ZERO and jumps straight to the apply block, so the owner test, the
//      0x82 militia shot and the 0x199a ownerless charge are all skipped on an oil field.
//   3. Row 7 of the table is 0xE0 = 224: low five bits 0 (no amount), bit 0x80 set. Either way the
//      cell emits nothing; the row is 0 and the terrain-7 branch is 0.
//
// Consequence measured on the shipped 1986 board: the board holds a type-5 site (site_77) at
// 189,56 and the drawn Kirkuk well at 190,56. Only the SITE cell carries the site's row; 190,56 is
// one cell east of it and keeps TMAP code 11 (desert -> byte 35 = 0x23, amount 3 per pass, floor
// 20). So the exe DOES drain at Kirkuk's drawn cell and the port already matches it — this node is
// the real-board grade of that split, and the mutant below is the counterfactual ("the map keeps
// the land code under the field"), which reds the hold row.

import { boardPayload, matchSites, CELL_W, CELL_H, TERRAIN } from "../../server/board.mjs";
import { attritionStep } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";

export const name = "pb692_site_row_attrition";

const FIELD = { x: 189, y: 56 }; // site_77, subtype 5 — the real oil-field site
const WELL = { x: 190, y: 56 }; // the drawn "Kirkuk" well, no substrate site on the cell
const CONTROL = { x: 182, y: 51 }; // bare desert, no site

function must(ok, message) {
  if (!ok) throw new Error("node test pb692_site_row_attrition: " + message);
}

function eq(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("node test pb692_site_row_attrition: " + message + ": " + a + " !== " + b);
}

function terrainNameAt(cells, x, y) {
  const id = cells[y * CELL_W + x];
  return id === undefined || id === null ? null : (TERRAIN[Number(id)] ?? null);
}

// One real round per call, exactly as tick.mjs drives it.
function runRounds(match, rounds) {
  const tracks = new Map();
  for (const piece of match.pieces) tracks.set(piece.id, []);
  for (let round = 0; round < rounds; round += 1) {
    match.round = round + 1;
    attritionStep(match);
    for (const piece of match.pieces) tracks.get(piece.id).push(piece.strength);
  }
  return tracks;
}

export async function run() {
  const rules = combatRules();
  const rates = rules.attritionPerRound || {};
  const bytes = rules.attritionTableBytes || [];

  // ---- 0. The two rows this node hangs on, read off the dumped table ---------------------------
  eq(bytes.length, 15, "the 0x1996 table is the dumped 15 bytes");
  eq(bytes[7], 0xe0, "row 7 (the site-painted oil-field code) is 0xE0");
  eq(bytes[7] & 0x1f, 0, "row 7's low five bits are 0: no amount per pass");
  must((bytes[7] & 0x80) !== 0, "row 7 carries bit 0x80, so it never takes the 20-point floor branch");
  eq(bytes[11], 0x23, "row 11 (the TMAP desert code) is 0x23");
  eq(bytes[11] & 0x1f, 3, "row 11's low five bits are 3: the per-pass amount the control cell pays");
  must((bytes[11] & 0x80) === 0, "row 11 is 0x80-clear, which is why desert floors at 20");
  must(!Object.prototype.hasOwnProperty.call(rates, "oilfield"),
    "PB692-oilfield-key: attritionPerRound must not carry an `oilfield` rate (byte 0xE0, amount 0)");
  must(!Object.prototype.hasOwnProperty.call(rates, "facility"),
    "PB692-facility-key: attritionPerRound must not carry a `facility` rate either - the field cell's row emits nothing whatever the port calls the code");

  // ---- 1. The real 1986 board: the site cell, the drawn well, and the bare control -------------
  const board = boardPayload();
  const cells = board && Array.isArray(board.cells) ? board.cells : null;
  must(cells && cells.length === CELL_W * CELL_H, "the board must carry a full 320x136 cell grid");
  const sites = matchSites("1986", board);
  must(Array.isArray(sites) && sites.length > 0, "matchSites(1986) must return the shipped site list");

  const fieldSite = sites.find((site) => Number(site.x) === FIELD.x && Number(site.y) === FIELD.y);
  must(fieldSite, "PB692-field-site: the 1986 board must hold a site on " + FIELD.x + "," + FIELD.y);
  eq(siteTypeOf(fieldSite), 5, "PB692-field-site: the site on the oil-field cell is the original's type 5");
  const wellSite = sites.find((site) => Number(site.x) === WELL.x && Number(site.y) === WELL.y);
  must(wellSite, "the drawn Kirkuk well must be a site row on " + WELL.x + "," + WELL.y);
  eq(wellSite.name, "Kirkuk", "the drawn well on " + WELL.x + "," + WELL.y + " is Kirkuk");
  eq(wellSite.kind, "oilfield", "the drawn Kirkuk row is the display-only `oilfield` kind, not a type-5 site");

  const fieldName = terrainNameAt(cells, FIELD.x, FIELD.y);
  const wellName = terrainNameAt(cells, WELL.x, WELL.y);
  const controlName = terrainNameAt(cells, CONTROL.x, CONTROL.y);
  eq(wellName, "desert", "PB692-well-cell: the Kirkuk well cell keeps the TMAP land code (desert) - no site row is painted there");
  eq(controlName, "desert", "the control cell " + CONTROL.x + "," + CONTROL.y + " is bare desert");
  must(fieldName !== null && fieldName !== "desert",
    "PB692-field-row: the site cell must carry the site's own row, not the desert under it (got " + JSON.stringify(fieldName) + ")");
  eq(fieldName, "facility", "the port paints a type-5 site's cell as TERRAIN[15] `facility` (the port's name for the exe's code 7 - see the header)");

  // ---- 2. Twenty rounds on the real board -----------------------------------------------------
  const piece = (id, at, side) => ({ id, side, domain: "land", kind: "infantry", x: at.x, y: at.y, strength: 99 });
  const match = {
    round: 1,
    sites,
    pieces: [piece("blue:field", FIELD, "blue"), piece("blue:well", WELL, "blue"), piece("blue:ctrl", CONTROL, "blue")],
  };
  const tracks = runRounds(match, 20);

  const field = tracks.get("blue:field");
  const well = tracks.get("blue:well");
  const ctrl = tracks.get("blue:ctrl");
  eq(field.length, 20, "the field unit must survive all 20 rounds");
  must(field.every((s) => s === 99),
    "PB692-field-holds: a unit on the oil-field site cell must hold strength over 20 rounds (track " + JSON.stringify(field) + ")");
  // The per-round amount is the labelled STAND-IN (D-017/D-024), not a measurement: pinned as the
  // number the config ships so a silent rate edit names itself here instead of moving the row.
  eq(well[well.length - 1], 99 - 0.5 * 20, "PB692-well-drains: the unit on the drawn Kirkuk cell must pay the desert row for 20 rounds (99 -> 89)");
  eq(ctrl[ctrl.length - 1], 99 - 0.5 * 20, "PB692-control-drains: the bare desert control must pay the same 20 rounds (99 -> 89)");
  must(well[0] < 99 && well[0] > well[well.length - 1], "PB692-well-drains: the well cell's strength must actually fall over the window");
  eq(Number(rates.desert), 0.5, "the desert per-round stand-in is 0.5 (D-017/D-024: the exe charges 3 PER PASS at 0x23; the pass-to-round rate is unruled)");
  const rate = Number(rates.desert);
  must(well.every((s) => s >= 20) && ctrl.every((s) => s >= 20), "the desert rows floor at 20% of maximum");

  // ---- 3. The terrain-7 zero is not an ownership test ------------------------------------------
  // In the exe the code-7 branch jumps BEFORE the site's owner byte is compared, so a red unit on a
  // blue-held field is charged nothing either. Grade that half too: the hold must not depend on the
  // site's owner.
  const enemy = {
    round: 1,
    sites,
    pieces: [piece("red:field", FIELD, "red"), piece("red:well", WELL, "red")],
  };
  const enemyTracks = runRounds(enemy, 20);
  must(enemyTracks.get("red:field").every((s) => s === 99),
    "PB692-field-holds: a RED unit on the blue-held oil field must hold too (the exe's terrain-7 branch precedes the owner test)");
  eq(enemyTracks.get("red:well")[19], 99 - rate * 20, "the enemy unit on the drawn Kirkuk cell still pays the desert row");

  console.log("pb692_site_row_attrition ok: row 7 = 0xE0 (amount 0) and the exe paints a type-5 site's cell to that code (20b1:1a24 -> 188b:0186), then zeroes the amount unconditionally at 1c0d:00b4 f832-f838. On the shipped 1986 board the site cell " +
    FIELD.x + "," + FIELD.y + " (" + fieldName + ") holds 99 over 20 rounds for either side, while the drawn Kirkuk well " +
    WELL.x + "," + WELL.y + " (desert, no site row) and the bare control " + CONTROL.x + "," + CONTROL.y + " each drain to " +
    (99 - rate * 20) + " at " + rate + "/round and floor at 20.");
}
