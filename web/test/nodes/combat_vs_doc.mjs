// combat_vs_doc — PB-343: the documented fight, formula by formula, with its citation.
//
// What fails if this node is removed:
//   - a config matrix byte drifts from the EXE's 0x18f0 table        -> the data arm reds
//   - a modifier is applied on the wrong side of flank/rear          -> the ordering arm reds
//   - a range threshold is graded through the wrong distance          -> the s3 arms name the cell
//   - the attrition/militia pairs lose one side of the doc's pair     -> s5 arms red
//   - an air strike loses its per-kind amount or its integer +1       -> s6 arms red
//   - a DEVIATION row starts or stops being true                      -> the pinned arm reds and
//     the row must be re-measured, never quietly edited
//
// Graded against docs/re/COMBAT.md (347 lines, T-009, 2026-11-13) and the routines it cites:
//   s2 :49   damage per exchange, the 0x18f0 byte        FUN_194c_000e, decompiled.c 7020-7133
//   s2 :113  the modifier chain, IN CODE ORDER           7032-7093
//   s3 :139  ranges as SQUARED thresholds                FUN_188b_0216, decompiled.c 6496-6519
//   s4 :170  entrenchment is a kind change, not a timer  FUN_1c0d_0656, 9287-9290
//   s5 :186  attrition, repair, militia, strength-20     FUN_1c0d_00b4, 9030-9110
//   s6 :233  air strike resolution                       FUN_1ac5_0dbe, decompiled.c 8679-8826
//   s10 :286 items the doc leaves open -> UNVERIFIED below, never filled from the manual's prose
//
// Arms that already existed and are NOT re-cut here: measured_combat (config labels, matrix
// wiring, kind-9 alias, flank/rear), t016_terrain (cover arithmetic, dig-in ids), combat /
// combat_rules / combat_depth (states, repair, pinning). This file adds the per-formula citation,
// the full 9x9 graded against both the doc and the EXE bytes, the modifier ORDER as arithmetic,
// an inside/outside pair at every range class, the s5 pairs, one s6 case per target class, and the
// DEVIATIONS table.
//
// Tree: origin/web bc2d02d (the PB-341 live sha). PB-204 already moved reach onto the 0x1956
// squared matrix and PB-216/PB-288 already moved militia onto the occupied cell, so the two
// deviations a Chebyshev read of this file would have produced are NOT here: they were measured
// against the stale pb098 worktree first and the arms caught it. Do not re-add them.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CELL_W, boardPayload, resolveDataRoot } from "../../server/board.mjs";
import { advance, attritionStep, pieceState, terrainNameAt } from "../../server/move.mjs";
import { baseDamageFor, candidatesFor, coverFor, damageFor, engageRange2, resolve, squaredDistance } from "../../server/combat.mjs";
import { combatRules, combatValue, digInIds } from "../../server/rules.mjs";
import { sendMission } from "../../server/air.mjs";

export const name = "combat_vs_doc";

// ---------------------------------------------------------------------------------------------
// DEVIATIONS — every disagreement this node measured, reported and NOT fixed (the card ships
// tests only). `doc` / `server` are the two sides; `cls` is doc error | server defect |
// unmeasured stand-in; `card` owns the product change. A row asserted below is PINNED: a fix reds
// that arm in the same commit that edits this table.
// ---------------------------------------------------------------------------------------------
export const DEVIATIONS = [
  { id: "D9", formula: "s5 attrition and repair rates", doc: "per PASS (lake 3, polar 5, desert/jungle 3, site 20; repair +10 every other call)", server: "per ROUND stand-in (0.5 for those terrains, 1 wasteland; repair 5)", cls: "unmeasured stand-in", card: "D-017",
    note: "labelled STAND-IN in config; no per-round figure exists until the speed ruling. Not a defect." },
];

// PB-349 closed D10, D11 and D12 at this commit, so their rows are gone: the table holds only what
// is still measured-and-unfixed. The arms that pinned them are now positive assertions in the s5
// block below (a site cell with no row drains, an unowned site pays 20 unfloored - PB-356 retracts
// D11's floor - the enemy beat pins the occupant, and a sea or cargo hull is never pinned), and the
// three server files name the routine each figure comes from.
//
// PB-350 closes D1, D2, D3, D4 and D13 on top of that: the doc prints the dumped bytes, its cover
// and shore-cap sentences say wired, and its flank prose gives the integer form. Those rows are gone
// too; the arms they pinned are now positive assertions (the 81-cell match parsed from the doc's own
// fence, the two repaired cells by value, and 13 -> 19 flank).

const must = (ok, message) => {
  if (!ok) throw new Error(message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(message + ": " + a + " !== " + b);
};

const cfg = combatRules();
const measured = combatValue("measured", {}) || {};
const matrix = measured.damageMatrix || {};
const rows = matrix.rows || {};
const kindNine = matrix.kindNineColumn || {};

// The doc's transcript of 0x18f0 lives in the FENCE under `tgt 0   1 ... 8` in docs/re/COMBAT.md.
// It is PARSED from the doc here, never copied: a second copy inside this node would agree with
// itself while the artifact a reader gets drifted (PB-350 R1). Row = attacker kind, col = target.
// Cite the fence and the byte, never a line number: the fence moves whenever the prose above it is
// edited, and the two cells PB-350 repaired are identified by their dumped addresses - row 4 col 0
// is `0x341a0 + 36` (35) and row 9 col 0 is `0x341a0 + 81` (34). Both are unread at runtime (kind 0
// is an empty slot), so no behaviour sits behind them.
const DOC_PATH = new URL("../../../docs/re/COMBAT.md", import.meta.url);
const DOC_TEXT = readFileSync(DOC_PATH, "utf8");
function docTable(text) {
  const fences = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((hit) => hit[1]);
  const fence = fences.find((body) => /^\s*tgt\s+0\s+1\s+2\s+3\s+4\s+5\s+6\s+7\s+8\s*$/m.test(body));
  if (!fence) throw new Error("COMBAT.md has no fenced 0x18f0 table (header `tgt 0 1 2 ... 8`)");
  const out = {};
  for (const line of fence.split("\n")) {
    const hit = /^\s*atk\s+([1-9])\s+(.+?)\s*$/.exec(line);
    if (!hit) continue;
    const cells = hit[2].split(/\s+/).map(Number);
    if (cells.length !== 9 || cells.some((n) => !Number.isInteger(n))) {
      throw new Error("COMBAT.md fence, atk " + hit[1] + ": not nine integer cells: " + hit[2]);
    }
    out[Number(hit[1])] = cells;
  }
  for (let attacker = 1; attacker <= 9; attacker++) {
    if (!out[attacker]) throw new Error("COMBAT.md fence has no atk " + attacker + " row");
  }
  return out;
}
const DOC_ROWS = docTable(DOC_TEXT);
const SEA = new Set(["submarine", "cruiser", "carrier"]);
const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: SEA.has(kind) ? "sea" : "land", kind, x, y,
  path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100, meter: 80, ...extra,
});

export async function run(ctx) {
  // ---- s2 :49 — every tabulated pair, against config and against the EXE ----------------------
  for (let attacker = 1; attacker <= 9; attacker++) {
    eq(rows[String(attacker)] && rows[String(attacker)].length, 9,
      "measured.damageMatrix row " + attacker + " is not nine target columns");
    for (let target = 1; target <= 8; target++) {
      must(Number.isInteger(rows[String(attacker)][target]),
        "measured.damageMatrix cell [" + attacker + "][" + target + "] is not an integer");
    }
  }
  // The binary itself, when the reference tree is on this host: 0x341a0, 9 rows of 9.
  const root = resolveDataRoot();
  if (root) {
    const exe = path.join(root, "exe", "CHQ_unpacked.EXE");
    if (existsSync(exe)) {
      const bytes = readFileSync(exe);
      for (let attacker = 1; attacker <= 9; attacker++) {
        for (let target = 0; target <= 8; target++) {
          const at = 0x341a0 + attacker * 9 + target;
          must(bytes[at] === Number(rows[String(attacker)][target]),
            "config cell [" + attacker + "][" + target + "] is " + rows[String(attacker)][target] +
            ", EXE byte 0x" + at.toString(16) + " is " + bytes[at]);
        }
      }
      // 0x341a0+90 is a*9+9 with a=9: the byte a carrier-as-target reads for a carrier attacker.
      must(bytes[0x341a0 + 90] === Number(kindNine["9"]),
        "kindNineColumn[9] is " + kindNine["9"] + ", EXE byte 0x341fa is " + bytes[0x341a0 + 90]);
    }
  }
  // PB-350 R1: the doc's own fence, parsed above, against the config copy of the dumped table. This
  // is the inverse of the arm it replaces (which pinned the two known mismatches ["4,0","9,0"]): the
  // set is now empty, so a cell that drifts in EITHER direction reds here NAMING that cell - the
  // gate's A5 mutant (one cell rewritten in the fence) reds at [1][2].
  const docErrors = [];
  for (let attacker = 1; attacker <= 9; attacker++) {
    for (let target = 0; target <= 8; target++) {
      const doc = Number(DOC_ROWS[attacker][target]);
      const live = Number(rows[String(attacker)][target]);
      if (doc !== live) docErrors.push("[" + attacker + "][" + target + "] doc " + doc + " vs measured " + live);
    }
  }
  must(docErrors.length === 0,
    "COMBAT.md s2's fenced table disagrees with measured.damageMatrix at " + docErrors.join("; "));
  // The two repaired cells by the address they were dumped from, not by a line number.
  eq(DOC_ROWS[4][0], 35, "COMBAT.md fence row 4 col 0 reads " + DOC_ROWS[4][0] + "; the dumped byte 0x341a0+36 is 35 (PB-350)");
  eq(DOC_ROWS[9][0], 34, "COMBAT.md fence row 9 col 0 reads " + DOC_ROWS[9][0] + "; the dumped byte 0x341a0+81 is 34 (PB-350)");

  // PB-350 also corrected prose, and prose with no arm is prose the next edit re-breaks. This reads
  // the doc itself (DOC_TEXT above): the cover and shore-cap sentences no longer say "not wired",
  // and the flank sentence gives the integer form. The two repaired CELLS are graded by the parsed
  // fence above, so they are not re-asserted as strings here - spacing is not the artifact.
  must(!/not wired yet \(T-009b\)/.test(DOC_TEXT), "COMBAT.md s4 still says terrain cover is not wired (PB-350)");
  must(!/\*\*Not wired\*\* \(T-009b\)/.test(DOC_TEXT), "COMBAT.md s2.3 still says the shore cap is not wired (PB-350)");
  must(/\*\*×1\.5 rounded down\*\*/.test(DOC_TEXT), "COMBAT.md s2.2 no longer gives the integer flank form (PB-350)");

  // The runtime's pairing call, for every kind the eras field (named kinds only: 4 is unused and
  // 5/6 are AI hulls with no remake actor). Target 9 is the a*9+9 out-of-row read, so it comes
  // from kindNineColumn and not from the row.
  const kinds = matrix.kinds || {};
  const fielded = Object.entries(kinds).map(([code, kind]) => [Number(code), String(kind)]);
  for (const [attackerCode, attackerKind] of fielded) {
    for (const [targetCode, targetKind] of fielded) {
      const defender = targetKind === "entrenched infantry"
        ? { kind: "infantry", domain: "land", entrenched: true }
        : { kind: targetKind, domain: SEA.has(targetKind) ? "sea" : "land" };
      const expected = targetCode === 9 ? Number(kindNine[String(attackerCode)]) : Number(rows[String(attackerCode)][targetCode]);
      eq(baseDamageFor(attackerKind, defender, cfg), expected,
        "s2 cell " + attackerCode + "->" + targetCode + " (" + attackerKind + " vs " + targetKind + ")");
    }
  }
  // Entrenchment is the kind-3 COLUMN, not a multiplier (s4 :179-181): 26 -> 20 against a tank,
  // 20 -> 15 against infantry. A separate factor would count it twice, so it must stay 1.
  eq(baseDamageFor("tank", { kind: "infantry", domain: "land" }, cfg), 26, "s4 tank -> infantry (kind 1)");
  eq(baseDamageFor("tank", { kind: "infantry", domain: "land", entrenched: true }, cfg), 20, "s4 tank -> entrenched (kind 3)");
  eq(baseDamageFor("infantry", { kind: "infantry", domain: "land" }, cfg), 20, "s4 infantry -> infantry (kind 1)");
  eq(baseDamageFor("infantry", { kind: "infantry", domain: "land", entrenched: true }, cfg), 15, "s4 infantry -> entrenched (kind 3)");
  eq(cfg.entrenchDamageFactor, 1, "s4 entrenchDamageFactor must be 1: the discount is the kind-3 column");
  // The dig-in terrains are DS:0x1996 bit 0x20 (s4 :173-174): plain, forest, mountain, oilfield,
  // desert, jungle. A city/base/capital/lake/polar/wasteland cell carries no bit, so no dig-in.
  eq([...digInIds()].sort((a, b) => a - b), [7, 8, 9, 10, 11, 12], "s4 dig-in terrain set (0x1996 bit 0x20)");

  const cells = (() => {
    try {
      return boardPayload().cells || null;
    } catch {
      return null;
    }
  })();
  if (!cells) {
    return ctx.skip("combat_vs_doc: no board extract, so the ordering arm and the s3/s5/s6 runtime " +
      "arms (they need a cell, a terrain name or a config read) did not run");
  }

  // ---- s2 :113 — the modifier chain in CODE ORDER: cover, then flank/rear ---------------------
  // decompiled.c 7032-7046 scales the matrix byte by the DEFENDER's terrain BEFORE 7064-7071
  // multiplies for flank/rear. Tank(2) -> entrenched infantry(3) is 20, covered to 13 on a city;
  // a rear hit then reads 26. Applying the multiplier first would read 40 covered to 27, so the
  // two orders are distinguishable by exactly one point.
  let cityCell = null;
  for (let i = 0; i < cells.length && !cityCell; i++) {
    if (cells[i] === 6) cityCell = { x: i % CELL_W, y: Math.floor(i / CELL_W) };
  }
  must(cityCell, "the extract has no city cell to put the defender on");
  let plainCell = null;
  for (let i = 0; i < cells.length && !plainCell; i++) {
    if (cells[i] === 8) plainCell = { x: i % CELL_W, y: Math.floor(i / CELL_W) };
  }
  must(plainCell, "the extract has no plain cell for the open-ground flank arm");
  eq(coverFor(20, 6, "infantry"), 13, "s2.1 20 on a city cell for infantry kinds 1/3 is 13");
  const attacker = piece("blue:tank", "blue", "tank", cityCell.x, cityCell.y, { facing: "w" });
  const dugIn = piece("red:foot", "red", "infantry", cityCell.x, cityCell.y, {
    facing: "w", fighting: "blue:third", entrenched: true,
  });
  const rear = damageFor(attacker, dugIn, cfg);
  must(rear.rear === true, "s2.2 the same-facing attack no longer reads as a rear hit");
  eq(rear.base, 20, "s2 cell 2->3 before cover");
  eq(rear.covered, 13, "s2.1 cover applies to the byte first (20 -> 13 on a city)");
  eq(rear.amount, 26, "s2.1 cover BEFORE rear: 13 x 2 = 26, not (20 x 2) covered = 27");
  // Facing each other is x1, and a 1v1 gets no bonus: the original needs the defender's own target
  // link to name a third piece (s2.2 :119-131).
  eq(damageFor({ ...attacker, facing: "e" }, { ...dugIn }, cfg).amount, 13,
    "s2.2 an opposed facing must take the plain covered hit");
  const duel = damageFor({ ...attacker, facing: "w" }, { ...dugIn, fighting: null }, cfg);
  must(!duel.flank && !duel.rear, "s2.2 a 1v1 produced a flank/rear bonus");
  // Perpendicular is the flank: 7070 is `local_8 += local_8/2`, so 13 reads 19 - the doc's "x1.5"
  // would read 19.5 and 20 would read 30.
  const flank = damageFor({ ...attacker, facing: "n" }, { ...dugIn }, cfg);
  must(flank.flank === true, "s2.2 the perpendicular attack no longer reads as a flank");
  eq(flank.amount, 19, "s2.2 flank is the integer form 13 + 13/2 = 19, not x1.5 = 19.5");
  eq(damageFor(
    piece("blue:tank2", "blue", "tank", plainCell.x, plainCell.y, { facing: "n" }),
    piece("red:foot2", "red", "infantry", plainCell.x, plainCell.y, { facing: "w", fighting: "blue:third", entrenched: true }),
    cfg,
  ).amount, 30, "s2.2 a flank on open ground (20) reads 30");

  // ---- s3 :139 — ranges are SQUARED thresholds (0x1956), not cell counts ----------------------
  // FUN_188b_0216 returns dx^2+dy^2. Every arm below names the (dx,dy) and the threshold it sits
  // against, with one cell inside and one outside each class boundary.
  const at = (x, y, kind, side = "red") => piece(side + ":" + kind, side, kind, x, y);
  const reach = (attackerPiece, defender) => candidatesFor(attackerPiece, [attackerPiece, defender]).length === 1;
  must(reach(at(100, 100, "tank", "blue"), at(102, 101, "infantry")) === true, "s3 land (2,1): d2=5 <= 5 must engage");
  must(reach(at(100, 100, "tank", "blue"), at(102, 102, "infantry")) === false, "s3 land (2,2): d2=8 > 5 must not engage");
  must(reach(at(100, 100, "tank", "blue"), at(103, 101, "infantry")) === false, "s3 land (3,1): d2=10 > 5 must not engage");
  // The sub's land column is 0 (s3 :150), so it never even acquires; against a hull the class-2 row
  // is 5.
  must(reach(at(100, 100, "submarine", "blue"), at(101, 101, "infantry")) === false, "s3 the sub acquired land (column 0)");
  must(reach(at(100, 100, "submarine", "blue"), at(102, 101, "cruiser")) === true, "s3 sub (2,1): d2=5 <= 5 must engage");
  must(reach(at(100, 100, "submarine", "blue"), at(102, 102, "cruiser")) === false, "s3 sub (2,2): d2=8 > 5 must not engage");
  must(reach(at(100, 100, "cruiser", "blue"), at(103, 101, "cruiser")) === true, "s3 cruiser (3,1): d2=10 <= 10 must engage");
  must(reach(at(100, 100, "cruiser", "blue"), at(102, 103, "cruiser")) === false, "s3 cruiser (2,3): d2=13 > 10 must not engage");
  must(reach(at(100, 100, "cruiser", "blue"), at(104, 100, "cruiser")) === false, "s3 cruiser (4,0): d2=16 > 10 must not engage");
  must(reach(at(100, 100, "carrier", "blue"), at(104, 101, "cruiser")) === true, "s3 carrier (4,1): d2=17 <= 17 must engage");
  must(reach(at(100, 100, "carrier", "blue"), at(103, 102, "cruiser")) === true, "s3 carrier (3,2): d2=13 <= 17 must engage");
  must(reach(at(100, 100, "carrier", "blue"), at(104, 102, "cruiser")) === false, "s3 carrier (4,2): d2=20 > 17 must not engage");
  must(reach(at(100, 100, "carrier", "blue"), at(105, 100, "cruiser")) === false, "s3 carrier (5,0): d2=25 > 17 must not engage");
  // The threshold itself is the matrix, read through the runtime: 5 / 10 / 17 by class pair.
  eq(engageRange2(at(100, 100, "tank", "blue"), at(102, 101, "infantry"), cfg), 5, "s3 0x1956 class 0 -> 0");
  eq(engageRange2(at(100, 100, "cruiser", "blue"), at(103, 101, "cruiser"), cfg), 10, "s3 0x1956 class 3 -> 3");
  eq(engageRange2(at(100, 100, "carrier", "blue"), at(104, 101, "cruiser"), cfg), 17, "s3 0x1956 class 4 -> 3");
  eq(engageRange2(at(100, 100, "submarine", "blue"), at(101, 101, "infantry"), cfg), 0, "s3 0x1956 class 2 -> land is 0");
  // and the distance it is compared with is the squared one, X wrapped at 160.
  eq(squaredDistance({ x: 100, y: 100 }, { x: 102, y: 102 }), 8, "s3 (2,2) is d2=8");
  eq(squaredDistance({ x: 2, y: 50 }, { x: 318, y: 50 }), 16, "s3 X wraps: (4,0) across the seam is d2=16");

  // ---- s2.3 — shore fire: the sequential clause and the squared range (PB-347) ----------------
  // decompiled.c 7082-7093 is SEQUENTIAL, not either/or: cap = strength - 30; if cap < 25 halve;
  // then amount = min(amount, cap) ALWAYS; fire only when 0 < amount. The range gate is the squared
  // distance (`2 < d^2`, FUN_188b_0216), so a (2,2) diagonal is in range and is capped.
  let waterCell = null;
  for (let i = 0; i < cells.length - 1 && !waterCell; i++) {
    const x = i % CELL_W;
    if (x < 4) continue;
    if (cells[i] === 0 && cells[i - 3] === 0) waterCell = { x, y: Math.floor(i / CELL_W) };
  }
  must(waterCell, "the extract has no open-water cells to fire ashore from");
  const ashore = (strength) => damageFor(
    piece("blue:cruiser", "blue", "cruiser", waterCell.x - 3, waterCell.y),
    piece("red:foot", "red", "infantry", waterCell.x, waterCell.y, { strength }),
    cfg,
  );
  const weak = ashore(20);
  must(weak.shoreFire === true, "s2.3 a cruiser 3 cells from land must be reading the shore clause");
  eq(weak.amount, 0,
    "s2.3 at strength 20 the cap is -10: halve the shot, then min(amount, cap) -> 0 (no shot)");
  const mid = ashore(50);
  eq(mid.amount, Math.min(mid.covered / 2, 20),
    "s2.3 at strength 50 the cap is 20: halve the covered shot, then cap it at 20");
  eq(ashore(100).amount, 12, "s2.3 at full strength the cap is 70, so the cruiser's 8->1 cell of 12 rides uncapped");
  // The refusal is at the resolve layer too: a non-positive shore result is not a 0-damage hit, it
  // is no shot at all (`if (0 < (int)local_8)`, decompiled.c 7082-7093).
  const noShotMatch = { round: 2, pieces: [
    piece("blue:cruiser", "blue", "cruiser", waterCell.x - 3, waterCell.y),
    piece("red:foot", "red", "infantry", waterCell.x, waterCell.y, { strength: 20 }),
  ] };
  const noShot = resolve(noShotMatch);
  eq(noShot.length, 0, "s2.3 a strength-20 shore target takes no shot event at resolve (base > 0 alone is not enough)");
  eq(noShotMatch.pieces[1].strength, 20, "s2.3 the strength-20 target is untouched, not damaged for 0");
  // (2,2) diagonal: Chebyshev 2 would miss the old gate; d2 = 8 > range2 2 is in range.
  const diagonal = damageFor(
    piece("blue:cruiser", "blue", "cruiser", waterCell.x - 2, waterCell.y - 2),
    piece("red:foot", "red", "infantry", waterCell.x, waterCell.y, { strength: 50 }),
    cfg,
  );
  must(squaredDistance({ x: waterCell.x - 2, y: waterCell.y - 2 }, waterCell) === 8,
    "s2.3 the (2,2) diagonal is d2=8, which the original's >2 test takes");
  must(diagonal.shoreFire === true, "s2.3 a (2,2) diagonal must read as a shore shot (d2 8 > range2 2)");
  eq(diagonal.amount, Math.min(diagonal.covered / 2, 20),
    "s2.3 the diagonal shot is capped like any shot beyond range2");

  // ---- s5 :186 — attrition, the floor, and the militia pair ----------------------------------
  // The 0x1996 bytes are the doc's per-PASS amounts; the port's rates are per ROUND stand-ins
  // (D9), so these arms grade the port's own unit and name the doc's figure.
  const drain = (terrain, strength, sites = []) => {
    const unit = piece("blue:foot", "blue", "infantry", 10, 10, { strength });
    const match = { round: 1, pieces: [unit], sites };
    const events = attritionStep(match, (p) => (Number(p.x) === 10 && Number(p.y) === 10 ? terrain : null));
    return { unit, events };
  };
  eq(drain("lake", 100).unit.strength, 99.5, "s5 lake: per-round rate 0.5 (doc: 3 per PASS, D9)");
  eq(drain("polar", 100).unit.strength, 99.5, "s5 polar: per-round rate 0.5 (doc: 5 per PASS, D9)");
  // The floor is literally strength-20 (9089-9093) and 20 is 20% of the 100 bar.
  eq(drain("lake", 20.2).unit.strength, 20, "s5 the 20% floor: 20.2 stays at 20, it does not go under");
  eq(drain("lake", 20).events.length, 0, "s5 a unit at the floor loses nothing more to terrain");
  eq(cfg.attritionFloor * cfg.maxStrength, 20, "s5 attritionFloor 0.2 x 100 is the strength-20 term");
  // Wasteland is the one terrain that can take a unit to zero (9044-9051).
  const waste = drain("wasteland", 0.5);
  eq(waste.unit.strength, 0, "s5 wasteland reaches 0 with no floor");
  must(waste.events.some((event) => event.type === "destroyed"), "s5 wasteland at 0 must destroy the piece");
  // D10 (PB-349): a site terrain drains the CELL, not the site row - the original's 0x1996 byte for
  // docks/base/city/capital is 0xf4 (20 per pass, through the combat path) and never reads a site
  // record. Only a site the piece OWNS is exempt, so the no-row case the doc's §5 table names pays.
  eq(drain("city", 100, []).unit.strength, 99.5,
    "s5 a city cell with NO site row drains at the site rate (doc: 20/PASS, D9 unit)");
  eq(drain("capital", 20.1, []).unit.strength, 19.6,
    "s5 a site cell with NO row has no floor either (PM 14682 B: 9089-9093 is the 0x80-clear branch only, PB-356) - 20.1 drains to 19.6");
  const enemySite = [{ id: 1, name: "Testville", kind: "city", owner: "red", x: 10, y: 10 }];
  eq(drain("city", 100, enemySite).unit.strength, 99.5, "s5 an enemy site drains (port 0.5/round; doc 20/PASS)");
  const unownedSite = [{ id: 3, name: "Testville", kind: "city", owner: null, x: 10, y: 10 }];
  eq(drain("city", 100, unownedSite).unit.strength, 99.5,
    "s5 an UNOWNED site row drains too - the byte reads \"does not own\", not \"has an owner\"");
  const ownSite = [{ id: 2, name: "Testville", kind: "city", owner: "blue", x: 10, y: 10 }];
  eq(drain("city", 100, ownSite).events.length, 0, "s5 an own site must not drain");

  // Militia (FUN_1c0d_00b4, 9056-9077): an enemy-OWNED site costs 2 per pass and pins the occupant;
  // an UNOWNED site costs 20 and pins NOBODY. The unowned branch's write is `0x6fe := byte[0x197a]`,
  // a 20 move-allowance refill rather than the -10 pin (PB-357; PB-349 had read it as the same pin).
  // The enemy branch's pin is gated by kind - kind >= 7 writes nothing - and, on a later pass, by
  // the 0x1996 byte under the occupant (PB-355 b2, docs/re/COMBAT.md s5). PB-216/PB-288 put the
  // militia on the OCCUPIED cell, which is the doc's "standing on" case, so the two pieces below
  // do not have to be fighting: the squat pays, the garrison does not.
  const militiaMatch = (siteOwner, strength = 100) => {
    const squat = piece("blue:foot", "blue", "infantry", 10, 10, { strength });
    const guard = piece("red:tank", "red", "tank", 14, 10);
    const match = {
      round: 2, pieces: [squat, guard],
      sites: [{ id: 9, name: "Testville", kind: "city", owner: siteOwner, x: 10, y: 10 }],
    };
    return { squat, match, events: resolve(match) };
  };
  const owned = militiaMatch("red");
  const paid = owned.events.find((event) => event.militia === true && event.target === "blue:foot");
  must(paid, "s5 militia: a piece standing on an enemy city must pay");
  eq(paid.amount, 2, "s5 militia: an enemy site costs 2 per beat (9056-9077)");
  eq(owned.squat.strength, 98, "s5 the militia's 2 is the only damage on a piece that is not fighting");
  // D12 (PB-349): the beat also zeroes the occupant's move points, and the port's shape for that is
  // `pinned` - the state an order clears (move.mjs issueOrder), and the one advance() will not step.
  // ACCEPTED AS THE STAND-IN (PM 10572): the port carries no move-point field, so `pinned` is the
  // accepted equivalent of the original's zeroed move points, not a claim that the two are the same
  // mechanism. It holds the unit still until it is re-ordered, which is the behaviour the doc's row
  // describes; the field itself has no counterpart here.
  eq(paid.pinned, true, "s5/D12: the militia row says the beat pinned the occupant");
  eq(owned.squat.pinned, true, "s5/D12: the militia beat sets the pin on the piece itself");
  eq(pieceState(owned.squat, owned.match), "pinned", "s5/D12: the pinned squatter reads as pinned");

  const neutral = militiaMatch(null);
  const beat = neutral.events.find((event) => event.militia === true && event.target === "blue:foot");
  must(beat, "PB-349/D11: an unowned site must charge the squatter, not skip it");
  eq(beat.amount, 20, "s5 an unowned site costs 20 per beat until the capture lands (9056-9077)");
  eq(neutral.squat.strength, 80, "PB-349/D11: 100 -> 80 on an unowned site, the measured leg");
  eq(beat.side, null, "PB-349/D11: an unowned site's militia has no owner side to name");
  must(neutral.squat.pinned !== true, "s5/D12: an unowned site pins nobody - 9075 is an allowance refill, not the pin");

  // PB-356 retracts D11's floor. Neither militia branch is floored: 0x199a is the terrain table's
  // 0xf4 byte (0x80 set = through the combat path) and 9089-9093's min(amount, strength-20) sits on
  // the 0x80-CLEAR attrition rows only (lake 3 -> the 22 -> 20 leg, asserted in the attrition arm
  // above). Manual p.10: the militia "can kill a weakened unit trying to capture a city". The
  // DOSBox unowned-site k7 leg read 25 -> 5 -> 0 with the slot cleared (room 10604).
  const thinNeutral = militiaMatch(null, 25);
  eq(thinNeutral.squat.strength, 5, "s5 the unowned 20 is not floored: 25 -> 5, not 20");
  const lethalNeutral = militiaMatch(null, 5);
  eq(lethalNeutral.squat.strength, 0, "s5 the unowned 20 can take a 5-strength squatter to 0");
  must(lethalNeutral.events.some((event) => event.type === "destroyed" && event.pieceId === "blue:foot"),
    "s5 the unowned 20 must remove the piece it kills, not leave it at 0");
  const brittleEnemy = militiaMatch("red", 2);
  eq(brittleEnemy.squat.strength, 0, "s5 the enemy site's 2 has no floor either: a 2-strength squatter dies");

  // D12 end to end: a pinned squatter holding an order does not take its step this round, and a
  // twin with the same order and no pin does. Both stand on the same plain pair, so the arm grades
  // the pin and not the ground. PB-380 (PM 14603 (3)): the pin IS the 0x6FE store - the beat writes
  // 0xfff6 = -10 (decompiled.c 9063) - so the arm applies that store, not a walk veto. The `pinned`
  // flag stays as the p.23 status word (the state an order clears), which is what the reading below
  // grades.
  let pair = null;
  for (let y = 1; y < 60 && !pair; y++) {
    for (let x = 0; x < CELL_W - 1 && !pair; x++) {
      if (terrainNameAt(x, y) === "plain" && terrainNameAt(x + 1, y) === "plain") pair = { x, y };
    }
  }
  must(pair, "the extract has no plain pair for the pin arm");
  const walkPair = (pinned) => {
    const walker = piece("blue:foot", "blue", "infantry", pair.x, pair.y);
    walker.path = [{ x: pair.x + 1, y: pair.y, pace: 1 }];
    walker.credit = 0;
    if (pinned) {
      walker.pinned = true;
      walker.meter = -10; // 9063: the beat's 0xfff6 store into the occupant's move points
    }
    const match = { round: 1, pieces: [walker], sites: [] };
    advance(match);
    return walker;
  };
  const stepper = walkPair(false);
  must(stepper.x !== pair.x, "the control walker did not step, so the pin arm would prove nothing");
  const held = walkPair(true);
  eq(held.x, pair.x, "s5/D12: the militia pin stops the step, not just the strength delta");
  eq(held.path.length, 1, "s5/D12: a pinned walker keeps the order it was holding");
  eq(pieceState(held, { round: 1 }), "pinned",
    "s5/D12: a pinned walker holding a path reads as pinned, not as moving");

  // ---- s6 :233 — one air-strike case per target class -----------------------------------------
  // MEASURED-OVER-MANUAL. The measured source is FUN_1ac5_0dbe @ 1ac5:0dbe, decompiled.c
  // 8795-8814 (docs/re/COMBAT.md s6 :233-245, s9 item 1), after the aircraft survives the run in:
  // land (s>>1)+1; kinds 5-7 34; kinds 8/9 25. Manual p.25 prints "three strikes sink a ship";
  // that holds for kinds 5-7 only, a cruiser or carrier needs four (25 x 4), and the port follows
  // the measured code (room 3544 ruling 1). PB-348 made the runtime read the kind and the integer
  // formula; the four arms below used to pin the old shape.
  const strike = (target) => {
    const plane = { id: "blue:plane", side: "blue", domain: "air", kind: "aircraft", x: 80, y: 44, path: [], pace: 1 };
    const home = { id: "home", name: "Testville", kind: "city", owner: "blue", x: 80, y: 44 };
    // PB-468: the strike must LAND for these arms, so the air stream is fixed to two zero rolls.
    const match = { era: "1986", round: 1, pieces: [plane, target], sites: [home], capitals: {}, sides: {}, airRng: { state: 10359 } };
    const result = sendMission(match, "blue", "blue:plane", "strike", { x: target.x, y: target.y });
    must(!result.error, "s6 the strike was refused: " + result.error);
    return target;
  };
  eq(strike(piece("red:sub", "red", "submarine", 85, 44)).strength, 66,
    "s6 a submarine (kind 7) takes 34 and is three strikes from full (decompiled.c 8795-8814)");
  eq(strike(piece("red:cruiser", "red", "cruiser", 85, 44)).strength, 75,
    "s6 a cruiser (kind 8) takes 25, not the kind 5-7 amount (8795-8814, s9 item 1)");
  eq(strike(piece("red:carrier", "red", "carrier", 85, 44)).strength, 75,
    "s6 a carrier (kind 9) takes 25, four strikes from full");
  eq(strike(piece("red:foot", "red", "infantry", 85, 44)).strength, 49,
    "s6 land damage is (strength>>1)+1 = 51, so 100 leaves 49 - one point under half (s6 :237)");

  // The sea amount is chosen by the target's kind out of ONE table: the runtime map is built from
  // measured.combat.airStrike.shipDamage, so a second copy of 34/34/34/25/25 cannot drift from it.
  const runtimeShip = combatRules().airStrikeShipDamage;
  for (const kind of ["5", "6", "7", "8", "9"]) {
    eq(Number(runtimeShip[kind]), Number(measured.airStrike.shipDamage[kind]),
      "PB-348: combat.airStrikeShipDamage[" + kind + "] must be measured.combat.airStrike.shipDamage[" + kind + "]");
  }
  eq(JSON.stringify(Object.keys(runtimeShip).sort()), JSON.stringify(["5", "6", "7", "8", "9"]),
    "PB-348: the runtime's ship table carries exactly the five measured hull kinds");
  must(cfg.airStrikeSeaAmount === undefined && cfg.airStrikeLandFactor === undefined,
    "PB-348: the single-factor levers are retired from combatRules(), not merely unused");

  // The count the page gets wrong (s6 :239, s9 item 1): kinds 5-7 die on the third strike, a
  // cruiser or carrier on the fourth. Counted on one board, one hull at a time.
  const sinkIn = (kind) => {
    const plane = { id: "blue:plane", side: "blue", domain: "air", kind: "aircraft", x: 80, y: 44, path: [], pace: 1 };
    const home = { id: "home", name: "Testville", kind: "city", owner: "blue", x: 80, y: 44 };
    const hull = piece("red:" + kind, "red", kind, 85, 44);
    const match = { era: "1986", round: 1, pieces: [plane, hull], sites: [home], capitals: {}, sides: {}, airRng: { state: 10359 } };
    const seen = [];
    for (let i = 0; i < 4; i += 1) {
      match.round = Number(match.round) + 1;
      // PB-468: four strikes in a row must all LAND, so the stream is re-pinned to two zero rolls
      // before each one; this arm counts damage, not the odds.
      match.airRng = { state: 10359 };
      plane.inactiveUntil = 0;
      plane.readyAnnounced = false;
      const result = sendMission(match, "blue", "blue:plane", "strike", { x: 85, y: 44 });
      must(!result.error, "s6 the " + kind + " strike was refused: " + result.error);
      seen.push(Number(hull.strength));
      if (!match.pieces.some((row) => row.id === hull.id)) return seen;
    }
    return seen;
  };
  eq(sinkIn("submarine").join(","), "66,32,0",
    "s6 a kind-7 hull leaves 66, 32, 0 over three strikes (34 each)");
  eq(sinkIn("cruiser").join(","), "75,50,25,0",
    "s6 a kind-8 cruiser leaves 75, 50, 25, 0 over FOUR strikes (25 each) - the count s9 item 1 exists to keep");
  eq(sinkIn("carrier").join(","), "75,50,25,0",
    "s6 a kind-9 carrier is the cruiser's class: four strikes, not three");
  eq(measured.airStrike.shipDamage["8"], 25, "s6 the doc's per-kind table still records 25 for kind 8");

  // ---- what this node leaves UNVERIFIED, by the doc's own marks --------------------------------
  // Printed once so the room row and the card can quote the list without re-deriving it.
  const unverified = [
    "D-017 per-round rates (s5/s7): attrition, repair, shotEveryRounds, pinRounds - speed-dependent, no per-round figure exists",
    "Q38 (s10): the crowded-board 2-5 point loss - 0 deltas in 60 s, not in config",
    "wasteland 34 live (s11): the 1942 board has no wasteland cell",
    "desert/jungle attrition live (s11): desert did not fire in three runs; jungle never run",
    "air strike live (s11): the event path never reached the damage call; s6 grades the port against decompiled.c, not a live leg",
    "ship-vs-land cap (s2.3): the sequential order and d^2 gate are code-vs-code (PB-347); config tag disassembly, still never live-measured in DOSBox",
    "kinds 4/5/6 (s2): unused or AI-side, no remake actor, so their rows are graded as data only",
  ];
  console.log("combat_vs_doc: " + DEVIATIONS.length + " deviations, " + unverified.length +
    " items UNVERIFIED; PB-347 fixed the s2.3 clause order and range unit, PB-348 the s6 per-kind sea amount and the land +1, PB-349 the s5 site-row drain, the neutral militia 20 and the beat's pin, the other rows stay open");
}
