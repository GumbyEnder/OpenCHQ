// PB-608: land/naval combat damage, read off the exe and graded against the port.
//
// WHAT RESOLVES A SHOT, NAMED (decompiled.c, same dump the docs cite)
//   FUN_15f4_0002 @ 15f4:0002 (4369-4606) is the per-piece pass; :4545 calls
//   FUN_194c_000e @ 194c:000e (7020-7133) ONE exchange for the piece's target, and only while the
//   piece carries a target (0xbde != 0xff) and the active flag (0xc46 & 0x20). The only routine
//   that removes strength is FUN_194c_03ba @ 194c:03ba (7175-7223), called at :7112.
//   Ranges are FUN_194c_0832 @ 194c:0832 (7395-7549) over the 6x6 threshold matrix at 0x1956.
//
// THE EXE'S ORDER OF OPERATIONS (FUN_194c_000e, by line)
//   :7033  bVar3 = byte[targetKind + attackerKind*9 + 0x18f0]   (the 9-byte rows; a*9+9 reads the
//          NEXT row's column 0, which is why a carrier target is hit for 35/34/25, not an in-row cell)
//   :7035  a zero cell is no shot at all - every modifier below sits inside `if (uVar8 != 0)`
//   :7036  mountain (10): defender kind 1/3 loses a quarter, kind 2 a sixth
//   :7047  capital/base/city (4..6): defender kind 1/3 loses (d+1)/3, kind 2 d/5
//   :7064  flank/rear: attacker kind < 7 and target kind < 5 and the defender's link is a THIRD
//          piece; same facing = <<1 (rear), attacker's facing XOR 1 != defender's = d + d/2 (flank)
//   :7082  shore cap: attacker kind > 6, target kind < 5, dist^2 > 2 -> cap = strength - 30;
//          INTEGER halve when cap < 25; then min(damage, cap); non-positive = no shot
//   :7094  FUN_194c_03ba(target, damage, moveCost, sound): strength -= damage, and the TARGET's
//          move points (0x6fe) -= moveCost, floored at -25, land kinds only. The ATTACKER's own
//          move points were already charged at :7096-7101 by the raw matrix byte (half for a tank).
//
// WHAT THE PORT GETS WRONG (fixed in this branch, arms below)
//   (a) the shore clause was gated on `attacker.domain === "sea"`. The exe gates on the kind nibble:
//       `6 < uVar5`. Cargo is kind 5/6 (PB-202's sea class), so a transport two cells offshore was
//       capped and halved by the port and never capped by the exe. Measured: 18 vs 9.
//   (b) the halving was `amount / 2` in floating point. The exe's is `(int)local_8 / 2`: an odd
//       cell halves down, so a carrier's 5 against entrenched infantry reads 2, never 2.5.
//
// WHAT THE PORT DOES NOT MODEL, AND IS NOT FIXED HERE (report section, no arm)
//   the move-point bill on BOTH sides of an exchange (manual p.22: "When a unit attacks or is
//   attacked, some of its movement ability is lost"). The port has no move-point field (PB-357's
//   note), so the bill cannot be paid. That is a resource model, not a damage figure, and it is
//   named in docs/re/COMBAT.md s2 with its arithmetic.
//
// Arms: table cells / cover arithmetic / flank-rear on the covered cell / five shore values / a
// resolve-level arm for cargo and for the submarine's land column.
import { CELL_W, boardPayload } from "../../server/board.mjs";
import { baseDamageFor, coverFor, damageFor, resolve } from "../../server/combat.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb608_land_damage";

const must = (ok, message) => {
  if (!ok) throw new Error("pb608: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb608: " + message + ": " + a + " !== " + b);
};

const cfg = combatRules();

const SEA = new Set(["submarine", "cruiser", "carrier"]);
const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: SEA.has(kind) ? "sea" : "land", kind, x, y,
  path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100, ...extra,
});

// Kind 3 is the entrenched-infantry DEFENDER (the matrix's entrench column), so the defender's
// `kind` stays "infantry" and `entrenched` is the flag the resolver reads.
const foot = (extra = {}) => ({ kind: "infantry", ...extra });
const dug = (extra = {}) => ({ kind: "infantry", entrenched: true, ...extra });
const tank = (extra = {}) => ({ kind: "tank", ...extra });

// The defender's cell decides terrain cover, so the board has to supply one plain cell and one
// city cell. Both are read from the shipped extract, not imagined.
function findCell(cells, want) {
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] !== want) continue;
    const x = i % CELL_W;
    if (x < 6) continue;
    return { x, y: Math.floor(i / CELL_W) };
  }
  return null;
}

export async function run() {
  // ---- the matrix itself, cell by cell, at the values 0x18f0 holds ---------------------------
  // 0x341a0 in CHQ_unpacked.EXE: rows 1..9 of 9. The pairs the eras field, and the two degenerate
  // reads (carrier target = next row's column 0, submarine against land = the zero column).
  eq(baseDamageFor(2, foot()), 26, "tank -> infantry is cell 2->1, 26");
  eq(baseDamageFor(1, tank()), 17, "infantry -> tank is cell 1->2, 17");
  eq(baseDamageFor(2, tank()), 20, "tank -> tank is 20 each way");
  eq(baseDamageFor(2, dug()), 20, "tank -> entrenched infantry is cell 2->3, 20 (26 is the undug cell)");
  eq(baseDamageFor(3, tank()), 17, "entrenched infantry -> tank is cell 3->2, 17");
  eq(baseDamageFor(8, { kind: "cruiser" }), 25, "cruiser -> cruiser is 25");
  eq(baseDamageFor(7, { kind: "cruiser" }), 34, "submarine -> cruiser is 34");
  eq(baseDamageFor(9, dug()), 5, "carrier -> entrenched infantry is cell 9->3, the odd cell (5)");
  eq(baseDamageFor(9, { kind: "carrier" }), 25, "carrier -> carrier reads a*9+9, the next row's 25");
  eq(baseDamageFor(8, { kind: "carrier" }), 34, "cruiser -> carrier reads a*9+9, 34: not the 25 in-row cell");
  eq(baseDamageFor(7, foot()), 0, "the submarine's land column is 0: a pairing that slips through deals nothing");

  // ---- terrain cover, the exe's integer arithmetic, on real terrain ids ----------------------
  eq(coverFor(20, 10, "infantry"), 15, "mountain: infantry loses a quarter, 20 -> 15");
  eq(coverFor(20, 10, "tank"), 17, "mountain: a tank loses a sixth, 20 -> 17");
  eq(coverFor(20, 6, "infantry"), 13, "city: infantry loses (d+1)/3, 20 -> 13");
  eq(coverFor(20, 6, "tank"), 16, "city: a tank loses d/5, 20 -> 16");
  eq(coverFor(17, 6, "tank"), 14, "city: 17 against a tank reads 17 - 17/5 = 14");
  eq(coverFor(20, 8, "infantry"), 20, "plain is not cover");

  const cells = (() => {
    try {
      return boardPayload().cells || null;
    } catch {
      return null;
    }
  })();
  must(cells && cells.length > CELL_W * 8, "the extract serves no board cells: this pin needs the shipped board");
  const plain = findCell(cells, 8);
  must(plain, "the board has no plain cell at x >= 6 to stand a defender on");
  const city = findCell(cells, 6);
  must(city, "the board has no city cell at x >= 6 for the cover-then-flank arm");

  // ---- flank/rear on the COVERED cell: cover first, then the facing multiplier ----------------
  const plainFoot = piece("red:foot", "red", "infantry", plain.x, plain.y, { ...dug(), facing: "e", fighting: "red:anchor" });
  const plainTank = piece("blue:tank", "blue", "tank", plain.x - 1, plain.y, { facing: "e" });
  const rear = damageFor(plainTank, plainFoot, cfg);
  eq(rear.rear, true, "same facing is a rear hit (the attacker is behind the defender)");
  eq(rear.amount, 40, "rear doubles the 20 entrenched cell: 40");
  const flankPiece = piece("blue:tank2", "blue", "tank", plain.x - 1, plain.y, { facing: "n" });
  const flank = damageFor(flankPiece, plainFoot, cfg);
  eq(flank.flank, true, "a perpendicular facing is a flank while the defender fights a third piece");
  eq(flank.amount, 30, "flank adds the integer half: 20 + 20/2 = 30");
  const noThird = piece("red:foot2", "red", "infantry", plain.x, plain.y, { ...dug(), facing: "e", fighting: null });
  eq(damageFor(flankPiece, noThird, cfg).amount, 20,
    "a 1v1 gets no facing bonus: the defender's link must name a third piece");

  const cityFoot = piece("red:cityfoot", "red", "infantry", city.x, city.y, { ...dug(), facing: "e", fighting: "red:anchor" });
  const cityFlank = damageFor(flankPiece, cityFoot, cfg);
  eq(cityFlank.covered, 13, "city cover lands before the facing multiplier: 20 -> 13");
  eq(cityFlank.amount, 19, "and the flank is the exe's integer form: 13 + 13/2 = 19, not 19.5");

  // ---- manual l.755 "there is no flanking at sea": the exe's target kind < 5 agrees -----------
  // 7064 is `uVar5 < 7 && uVar6 < 5` on the two KIND nibbles, so the DEFENDER's kind is what stops
  // a sea piece being flanked, not its domain. Every hull the eras field, plus a loaded transport
  // (kind 5/6), is arranged the worst way - same/adjacent facings, defender already fighting a third
  // piece - and must read the plain covered cell with no multiplier.
  for (const hull of ["cruiser", "carrier", "submarine"]) {
    const seeDef = piece("red:" + hull, "red", hull, plain.x, plain.y, { domain: "sea", facing: "e", fighting: "red:anchor" });
    const rearHit = damageFor(piece("blue:rear-" + hull, "blue", "tank", plain.x - 1, plain.y, { facing: "e" }), seeDef, cfg);
    eq(rearHit.rear, false, hull + ": a sea defender is never reared (manual l.755, exe 7064 target kind < 5)");
    eq(rearHit.amount, rearHit.covered, hull + ": the covered cell lands unmultiplied");
    const flankHit = damageFor(piece("blue:flank-" + hull, "blue", "tank", plain.x - 1, plain.y, { facing: "n" }), seeDef, cfg);
    eq(flankHit.flank, false, hull + ": and never flanked, from any attacker kind");
    eq(flankHit.amount, flankHit.covered, hull + ": no half is added");
  }
  const boatDef = piece("red:boat", "red", "infantry", plain.x, plain.y, { domain: "sea", transport: true, facing: "e", fighting: "red:anchor" });
  const boatHit = damageFor(piece("blue:boat-atk", "blue", "tank", plain.x - 1, plain.y, { facing: "e" }), boatDef, cfg);
  eq(boatHit.rear, false, "a transport defender is kind 5/6: inside the target < 5 gate, so never reared");
  eq(boatHit.amount, boatHit.covered, "and its covered cell is unchanged");

  // ---- what DOES change: CARGO may flank a LAND defender (attacker kind 5/6 < 7) --------------
  // The port gated this on `domain` and forbade cargo firing a facing bonus at all; the exe's gate
  // is the kind nibble, and a loaded transport is 5/6, which is under 7. The arm uses an INFANTRY
  // cargo (kind 5), which is the row this tree reads for any transport: 14 against the entrenched
  // column, plain cover leaves 14, and the flank adds its integer half. Which ROW a tank cargo uses
  // is PB-609's map, not this card's.
  const cargoAttacker = piece("blue:cargo", "blue", "infantry", plain.x - 1, plain.y, { domain: "sea", transport: true, facing: "n" });
  const cargoFlank = damageFor(cargoAttacker, plainFoot, cfg);
  eq(cargoFlank.flank, true, "cargo (kind 5) flanks a land defender: the 7064 gate reads the KIND, not the domain");
  eq(cargoFlank.amount, 21, "an infantry cargo's 14-cell flanked is 14 + 14/2 = 21 (the old domain gate left it at 14)");
  eq(damageFor(piece("blue:cargo-rear", "blue", "infantry", plain.x - 1, plain.y, { domain: "sea", transport: true, facing: "e" }), plainFoot, cfg).amount,
    28, "and the rear doubles it: 14 -> 28");

  // ---- shore fire: the KIND gate and the INTEGER halve (the two fixes) -----------------------
  const ashore = (strength) => piece("red:shore", "red", "infantry", plain.x, plain.y, { strength });
  const cruiser = (dx) => piece("blue:cruiser", "blue", "cruiser", plain.x - dx, plain.y);

  const mid = damageFor(cruiser(3), ashore(50), cfg);
  eq(mid.shoreFire, true, "a real hull three cells offshore is inside the shore clause (d^2 9 > 2)");
  eq(mid.amount, 6, "at strength 50 the cap is 20 and the 12 is halved to the integer 6");

  const edge = damageFor(cruiser(3), ashore(55), cfg);
  eq(edge.shoreFire, true, "the clause still reads at strength 55");
  eq(edge.amount, 12, "cap 25 is not 'under 25', so the 12 rides uncapped");

  const dugCarrier = piece("blue:carrier", "blue", "carrier", plain.x - 2, plain.y);
  const dugShore = piece("red:dug", "red", "infantry", plain.x, plain.y, { ...dug(), strength: 54 });
  const odd = damageFor(dugCarrier, dugShore, cfg);
  eq(odd.shoreFire, true, "a carrier two cells off is a shore shot");
  eq(odd.amount, 2, "the exe halving is integer: the 9->3 cell of 5 becomes 2, never 2.5");
  must(Number.isInteger(odd.amount), "a shore amount must be an integer, as (int)local_8 / 2 is");

  // Cargo is kind 5 (PB-202's sea cargo row) and the exe's clause needs kind > 6: NO cap, and at a
  // strength where the old gate produced no shot at all, the row lands in full.
  const boat = (extra = {}) => piece("blue:boat", "blue", "infantry", plain.x - 2, plain.y,
    { domain: "sea", transport: true, ...extra });
  const cargo = damageFor(boat(), ashore(50), cfg);
  eq(cargo.shoreFire, false, "a transport is kind 5/6, not kind > 6: it never reads the shore cap");
  eq(cargo.amount, 18, "cargo fires its sea row unmodified: 18, not the capped 9");

  const weakShore = piece("red:weak", "red", "infantry", plain.x, plain.y, { strength: 20 });
  const cargoWeak = damageFor(boat(), weakShore, cfg);
  eq(cargoWeak.shoreFire, false, "the strength-20 target is not 'no shot' for cargo");
  eq(cargoWeak.amount, 18, "cargo still lands 18 at a target the cap would have zeroed");

  // ---- the resolve layer, where a pairing becomes a shot or nothing --------------------------
  const cargoRound = {
    round: 2,
    pieces: [boat(), piece("red:weak2", "red", "infantry", plain.x - 1, plain.y, { strength: 100 })],
  };
  // d^2 1 is inside range, so this arm only proves cargo is a shooter at all; the capped arm above
  // is the one the fix moves.
  const cargoShots = resolve(cargoRound);
  must(cargoShots.some((event) => event.type === "shot" && event.pieceId === "blue:boat"),
    "cargo fires at a land target in reach");

  const subRound = {
    round: 2,
    pieces: [piece("blue:sub", "blue", "submarine", plain.x - 1, plain.y),
      piece("red:foot3", "red", "infantry", plain.x, plain.y)],
  };
  eq(resolve(subRound).filter((event) => event.pieceId === "blue:sub").length, 0,
    "a submarine never fires at land: the 0x1956 class-2 row is 0 against land, and the cell 7->land is 0");

  // The manual's cadence lever, pinned so a silent config drift cannot pass: p.22 says one enemy
  // every other round, and the exe fires every PASS - the port keeps the manual's 2 on purpose.
  eq(Number(cfg.shotEveryRounds), 2, "manual p.22's every-other-round cadence is the port's lever");
}
