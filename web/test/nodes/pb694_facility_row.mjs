// Node pb694_facility_row — a painted facility cell IS the exe's code 7 row, everywhere: it digs in
// (0xE0 carries bit 0x20), it still drains nothing (amount 0), the militia pin gate reads bit 0x80,
// and the defence test falls through on it exactly as it does on code 7.
//
// PB-694 (PM 14727, AC 1-3). Re-scope: the port's id 15 `facility` is the PORT'S paint name for the
// exe's code 7. The exe writes that code itself — a subtype-5 site's anchor is painted subtype+2
// (FUN_20b1_1a24, file 0x15B52-0x15B7D: `mov al,[bx+0x1102] / and ax,0x7` at 15b52-15b56,
// `add WORD [bp-0x2],0x2` at 15b6d, `call 0x88b:0x186` at 15b71-15b7d), so 5 -> 7 — and then every
// row read for that cell is DS:0x1996[7] = 0xE0.
//
// CITED (decompiled.c md5 547f99f909c3e6dc737f71219cefc207; file = 0x3600 + ((seg-0x1000)<<4) + off):
//   AC(1) what bit 0x20 gates:
//     :8084 the war-start entrench pass — `bVar2 = byte[piece+0x906] & 0xf`;
//           `if ((bVar2 < 3) && ((*(byte *)(*(byte *)(piece+0x836) + 0x1996) & 0x20) != 0) &&
//           (bVar2 == 1) && ((flags & 0x40) == 0)) piece[0x906] += 2` — kind 1 becomes 3 (dug in)
//           on a cell whose 0x1996 row carries 0x20. 0x836 is the piece's own painted cell byte.
//     :9288 the per-pass entrench inside the move pass — `iVar2 = FUN_188b_00a4(x,y)`;
//           `if (((piece[0x906] & 0xf) == 1) && ((byte[iVar2 + 0x1996] & 0x20) != 0) &&
//           (piece[0xbde] == -1)) piece[0x906] += 2` — same bit, same effect, no destination order.
//   AC(2) the defence row PB-678 reads: FUN_194c_000e compares the DEFENDER's painted byte
//     (`bVar2 = byte[target + 0x836]`, :7043) against 10 (:7048) and against 4..6 (:7056) only.
//     Code 7 and code 15 both fall through both tests to "no cover", so the fold changes nothing
//     here — graded anyway so a future cover set cannot silently start covering facilities.
//   AC(2) the other 0x1996 readers the same row feeds: the militia pin's `CMP [BX+0x1996],0x80`
//     (1c0d:0197, combat.mjs pinRowByte) and the attrition floor's bit 0x80 (9089-9093).
//
// On the shipped 1986 board: site_77 (subtype 5, kind `facility`) sits at 189,56 and the drawn
// Kirkuk well at 190,56. 189,56 reads port id 15 -> row 7 (0xE0); 190,56 keeps TMAP desert 11
// (0x23: bit 0x20, amount 3, no 0x80). The control arm is the desert cell; the negative arm is a
// real city cell found on the same board, where the gate must still refuse.

import { boardPayload, matchSites, CELL_W, CELL_H, TERRAIN } from "../../server/board.mjs";
import { attritionStep, entrench } from "../../server/move.mjs";
import { tickEntrench, coverFor, pinRowByte } from "../../server/combat.mjs";
import { combatRules, terrainRowId, digInIds } from "../../server/rules.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";

export const name = "pb694_facility_row";

const FIELD = { x: 189, y: 56 }; // site_77, subtype 5 — the real oil-field site, port id 15
const WELL = { x: 190, y: 56 }; // the drawn "Kirkuk" well: bare desert, no substrate site
const MAX = 100;

function must(ok, message) {
  if (!ok) throw new Error("node test pb694_facility_row: " + message);
}

function eq(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("node test pb694_facility_row: " + message + ": " + a + " !== " + b);
}

function cellId(cells, x, y) {
  return cells[y * CELL_W + x];
}

function terrainNameAt(cells, x, y) {
  const id = cellId(cells, x, y);
  return id === undefined || id === null ? null : (TERRAIN[Number(id)] ?? null);
}

function infantry(id, at, side = "blue") {
  return { id, side, domain: "land", kind: "infantry", x: at.x, y: at.y, strength: 99 };
}

export async function run() {
  const rules = combatRules();
  const bytes = rules.attritionTableBytes || [];
  const entrenchRounds = Number(rules.entrenchRounds) || 1;

  // ---- 0. The rows the card hangs on, read off the dumped table and the config ------------------
  eq(TERRAIN[15], "facility", "the port's 16th id is `facility`");
  eq(TERRAIN[7], "oilfield", "id 7 is the exe's oil-field code");
  eq(bytes.length, 15, "the 0x1996 table is the dumped 15 bytes: the exe has no code 15");
  eq(bytes[7], 0xe0, "row 7 is 0xE0");
  must((bytes[7] & 0x20) !== 0, "PB694-dig-in: row 7 carries bit 0x20 — a code-7 cell digs in");
  must((bytes[7] & 0x80) !== 0, "PB694-pin-row: row 7 carries bit 0x80 — no floor, and the pin gate reads >= 0x80");
  eq(bytes[7] & 0x1f, 0, "row 7's low five bits are 0: no attrition amount");
  must(!digInIds().has(15), "the config dig-in list stays the recovered six exe rows — 15 is reached by the fold, not by a config entry");
  must(!digInIds().has(terrainRowId(6)), "PB694-city-refused: a city row is not in the dig-in set");

  // ---- 1. The real 1986 board ----------------------------------------------------------------
  const board = boardPayload();
  const cells = board && Array.isArray(board.cells) ? board.cells : null;
  must(cells && cells.length === CELL_W * CELL_H, "the board must carry a full 320x136 cell grid");
  const sites = matchSites("1986", board);
  must(Array.isArray(sites) && sites.length > 0, "matchSites(1986) must return the shipped site list");

  const fieldSite = sites.find((s) => Number(s.x) === FIELD.x && Number(s.y) === FIELD.y);
  must(fieldSite, "the 1986 board must hold a site on " + FIELD.x + "," + FIELD.y);
  eq(siteTypeOf(fieldSite), 5, "the site on the oil-field cell is the original's subtype 5");
  eq(cellId(cells, FIELD.x, FIELD.y), 15, "the port paints that anchor TERRAIN[15] `facility`");
  eq(terrainNameAt(cells, FIELD.x, FIELD.y), "facility", "the site cell's name is `facility`");
  eq(terrainNameAt(cells, WELL.x, WELL.y), "desert", "the drawn Kirkuk cell keeps TMAP desert (no site ink)");

  const cityCell = (() => {
    for (let y = 0; y < CELL_H; y += 1) {
      for (let x = 0; x < CELL_W; x += 1) {
        if (cellId(cells, x, y) !== 6) continue;
        const site = sites.find((s) => Number(s.x) === x && Number(s.y) === y && String(s.kind) === "city");
        if (site) return { x, y, site };
      }
    }
    return null;
  })();
  must(cityCell, "the 1986 board must paint at least one real city cell (TERRAIN[6]) with a city site");

  // ---- 2. Dig-in: the order path and the tick path on the SITE cell ---------------------------
  const orderMatch = { round: 1, sites, over: false, pieces: [infantry("blue:field", FIELD)] };
  const ordered = entrench(orderMatch, "blue", "blue:field");
  must(!ordered.error, "PB694-dig-in: a unit on the real oil-field site must be able to dig in (got \"" + ordered.error + "\")");
  eq(orderMatch.pieces[0].entrenched, true, "PB694-dig-in: the order sets the dug-in state");

  const tickMatch = { round: 1, sites, pieces: [infantry("blue:field", FIELD)] };
  let fired = null;
  for (let r = 1; r <= Math.max(3, entrenchRounds + 1); r += 1) {
    tickMatch.round = r;
    const events = tickEntrench(tickMatch);
    if (!fired && events.length > 0) fired = r;
  }
  must(fired !== null, "PB694-tick-dig-in: the automatic entrench must fire on the oil-field site within the window");
  eq(tickMatch.pieces[0].entrenched, true, "PB694-tick-dig-in: the tick sets the dug-in state");
  must(fired <= entrenchRounds, "PB694-tick-dig-in: the first eligible pass is round " + entrenchRounds + ", got " + fired);

  // The gate still bites: a real city cell refuses the same order, and the same tick never fires.
  const cityOrder = { round: 1, sites, over: false, pieces: [infantry("blue:city", cityCell)] };
  const refused = entrench(cityOrder, "blue", "blue:city");
  must(refused.error, "PB694-city-refused: a city cell must refuse the dig-in order");
  eq(cityOrder.pieces[0].entrenched, undefined, "PB694-city-refused: the refused order writes nothing");
  const cityTick = { round: 1, sites, pieces: [infantry("blue:city", cityCell)] };
  for (let r = 1; r <= Math.max(3, entrenchRounds + 1); r += 1) {
    cityTick.round = r;
    tickEntrench(cityTick);
  }
  eq(cityTick.pieces[0].entrenched, undefined, "PB694-city-refused: the tick never entrenches on a city");

  // ---- 3. The control arm: the desert cell follows the desert rules ---------------------------
  const control = { round: 1, sites, over: false, pieces: [infantry("blue:well", WELL)] };
  must(!entrench(control, "blue", "blue:well").error, "the drawn Kirkuk cell is desert and digs in (bit 0x20), so the control arm is not the gate");

  // ---- 4. The pin guard and the defence row read the same folded row -------------------------
  eq(terrainRowId(15), 7, "PB694-row-fold: the port's facility id folds onto the exe's code 7");
  eq(terrainRowId(7), 7, "the fold leaves the exe's own code alone");
  eq(terrainRowId(11), 11, "the fold leaves every other terrain alone");
  must(digInIds().has(terrainRowId(15)), "PB694-dig-in: id 15 is a member of the dig-in set through its row");
  eq(pinRowByte(cellId(cells, FIELD.x, FIELD.y), rules), 0xe0,
    "PB694-pin-row: the militia pin's 0x1996 read on the site cell is row 7's 0xE0 (>= 0x80, so a later beat never pins)");
  eq(pinRowByte(cellId(cells, WELL.x, WELL.y), rules), 0x23,
    "the desert control's pin byte is 0x23 (< 0x80)");
  eq(pinRowByte(cellId(cells, cityCell.x, cityCell.y), rules), 0xf4,
    "a city cell's pin byte is 0xF4");
  eq(pinRowByte(15, rules), bytes[7], "PB694-pin-row: id 15 and row 7 give the same byte");

  eq(coverFor(20, 15, "infantry"), 20, "PB694-cover-row: a facility cell gives no cover (row 7 has none)");
  eq(coverFor(20, 7, "infantry"), 20, "row 7 gives no cover either — the fold is a no-op for defence");
  eq(coverFor(20, 15, "tank"), 20, "the facility cell gives a tank no cover either");
  eq(coverFor(20, 6, "infantry"), 13, "a city cell does cover (20 -> 13), so the defence arm is not vacuous");

  // ---- 5. Attrition is unchanged: the row emits nothing ---------------------------------------
  const drain = {
    round: 1,
    sites,
    pieces: [infantry("blue:field", FIELD), infantry("blue:well", WELL), infantry("red:field", FIELD, "red")],
  };
  const fieldTrack = [];
  const wellTrack = [];
  for (let r = 1; r <= 20; r += 1) {
    drain.round = r;
    attritionStep(drain);
    fieldTrack.push(drain.pieces.find((p) => p.id === "blue:field").strength);
    wellTrack.push(drain.pieces.find((p) => p.id === "blue:well").strength);
  }
  must(fieldTrack.every((s) => s === 99), "PB694-drain-zero: a unit on the facility cell must hold 99 over 20 rounds (track " + JSON.stringify(fieldTrack) + ")");
  must(wellTrack[wellTrack.length - 1] < 99, "PB694-drain-zero: the desert control must still drain, or the hold proves nothing");
  void MAX;

  console.log("pb694_facility_row ok: 189,56 is site_77 subtype 5 painted TERRAIN[15] `facility`, and terrainRowId folds it onto the exe's code 7 -> 0x1996[7] = 0xE0 (bit 0x20 dig-in, bit 0x80 no floor/no pin, amount 0). The unit digs in by order and by tick there, holds 99 over 20 rounds, takes no pin (0xE0 >= 0x80) and no cover; the desert control at 190,56 digs in and drains; the real city cell " +
    cityCell.x + "," + cityCell.y + " still refuses both dig-in paths.");
}
