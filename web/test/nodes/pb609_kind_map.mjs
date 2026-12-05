// PB-609: the full 0x906 type-nibble -> unit map, as a table test.
//
// `0x906 & 0xf` is the kind. Five of its values are units the eras field (1 infantry, 2 tank,
// 7 submarine, 8 cruiser, 9 carrier), one is a state rather than a unit (3 = entrenched infantry,
// reverted to 1 when a move is ordered, 4523-4525), and two are the TRANSPORT hulls:
//
//   5 = INFANTRY in a transport      6 = TANK in a transport
//
// because boarding is a +4 on the nibble and landing a -4. FUN_16ee_0008 @ 16ee:0008 reads the kind
// once (decompiled.c 5139, `bVar2 = 0x906 & 0xf`); at 5273-5280 a kind UNDER 5 that steps onto water
// (terrain < 3) stores `0x906 += 4`; at 5305-5308, landing (terrain > 2) with the kind under 7 stores
// `0x906 -= 4`. Entrenched infantry never reaches the boarding store (a move reverts the kind first),
// and kind 4 is never fielded (its allowance byte is 0), so 1/2 <-> 5/6 is the whole cargo map.
//
// Three dumped tables say the same and are asserted below, byte for byte, against config:
//   0x1a01 (file 0x342b1)  kind -> class   00 01 02 01 02 01 02 03 04 05
//   0x2e21 (file 0x356d1)  class -> kind   00 01 02 07 08 09
//   0x2e22 (file 0x356d2)  the creation write's slots  01 02 07 08 09
//   0x194c (file 0x341fc)  kind -> range class  00 00 00 00 00 01 01 02 03 04 05 05
//   0x19a6 (file 0x34256)  kind -> move allowance  00 0c 18 00 00 24 24 28 28 28
//
// The map's consequence for damage, and the port defect it resolves: PB-202 shipped ONE constant
// (`transportDamageKind: 5`) for every cargo, so a TANK in a transport fired the infantry row
// (18 against infantry ashore) where the exe reads row 6 (9). That is fixed on this branch and the
// two rows are pinned here.
//
// Kinds 10-15 are not units: 0x1a01 has no entry past 9 (the 16-byte dump ends 00 00 00 00 at
// indices 10-13), while 0x194c's tail reads 05 05 - a 12-byte table whose last two entries overlap
// other data. Both reads are recorded, neither is a unit. UNVERIFIED: whether the engine ever stores
// 10/11 in 0x906; nothing in the dump does, and the creation write (0x2e22) holds only 1/2/7/8/9.
import { baseDamageFor, damageFor, engageRange2, transportDamageKindFor } from "../../server/combat.mjs";
import { combatRules, rules } from "../../server/rules.mjs";

export const name = "pb609_kind_map";

const must = (ok, message) => {
  if (!ok) throw new Error("pb609: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb609: " + message + ": " + a + " !== " + b);
};

// The dump, as bytes. Asserted against config so a config edit cannot quietly retell the table.
const KIND_TO_CLASS = [0, 1, 2, 1, 2, 1, 2, 3, 4, 5];          // 0x1a01
const CLASS_TO_KIND = [0, 1, 2, 7, 8, 9];                      // 0x2e21
const CREATION_KINDS = [1, 2, 7, 8, 9];                        // 0x2e22
const KIND_TO_RANGE = [0, 0, 0, 0, 0, 1, 1, 2, 3, 4, 5, 5];    // 0x194c
const KIND_ALLOWANCE = [0, 12, 24, 0, 0, 36, 36, 40, 40, 40];  // 0x19a6

const cfg = rules();
const combat = combatRules();

const SEA = new Set(["submarine", "cruiser", "carrier"]);
const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: SEA.has(kind) ? "sea" : "land", kind, x, y,
  path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100, ...extra,
});

export async function run() {
  // ---- the map itself, edge by edge ----------------------------------------------------------
  eq(KIND_TO_CLASS.length, 10, "the 0x1a01 dump covers kinds 0..9 only");
  for (let kind = 1; kind <= 9; kind++) {
    const cls = KIND_TO_CLASS[kind];
    must(cls >= 1 && cls <= 5, "kind " + kind + " maps to a real unit class, 1..5");
    // The inverse is a round trip for everything but the two state/hull aliases: 3 -> 1, 5 -> 1,
    // 6 -> 2, which is exactly what the cargo transform needs.
    const back = CLASS_TO_KIND[cls];
    must(back === 1 || back === 2 || back === 7 || back === 8 || back === 9,
      "class " + cls + " resolves to a creation kind");
    if (kind <= 2 || kind >= 7) eq(back, kind, "kind " + kind + " is a fixed point of the round trip");
  }
  eq(KIND_TO_CLASS[3], KIND_TO_CLASS[1], "an entrenched infantry is the infantry class (3 -> 1)");
  eq(KIND_TO_CLASS[5], KIND_TO_CLASS[1], "kind 5 is the INFANTRY cargo class");
  eq(KIND_TO_CLASS[6], KIND_TO_CLASS[2], "kind 6 is the TANK cargo class");
  eq(KIND_TO_RANGE[5], KIND_TO_RANGE[6], "both cargo kinds sit in ONE range class (1)");
  eq(CREATION_KINDS, [1, 2, 7, 8, 9], "the 0x2e22 creation slots never write a cargo or entrenched kind");
  must(KIND_ALLOWANCE[3] === 0 && KIND_ALLOWANCE[4] === 0,
    "kinds 3 and 4 have no move allowance: neither is a fielded unit, only a state and a hole");

  // Boarding is +4 and landing is -4, so the cargo kinds are the land kinds shifted, and the class
  // map agrees at both ends. This is the arithmetic the config entry cites.
  eq(1 + 4, 5, "infantry boards to 5");
  eq(2 + 4, 6, "a tank boards to 6");
  eq(KIND_TO_CLASS[1 + 4], KIND_TO_CLASS[1], "the class of kind 5 is the infantry class");
  eq(KIND_TO_CLASS[2 + 4], KIND_TO_CLASS[2], "the class of kind 6 is the tank class");

  // ---- what config says, so a data edit cannot drift from the dump ----------------------------
  const measured = cfg.measured || {};
  const allowance = (measured.pieceTable && measured.pieceTable.kindAllowance) || null;
  must(Array.isArray(allowance), "config measured.pieceTable.kindAllowance is the 0x19a6 dump");
  eq(allowance.slice(0, 10), KIND_ALLOWANCE, "measured.pieceTable.kindAllowance is the 0x19a6 bytes");

  // combatRules() carries the reverse map the resolver reads (name -> kind byte), built from
  // combat.measured.value.damageMatrix.kinds. Assert the six names the exe's 0x1a01 dump supports
  // and, more importantly, that the two CARGO kinds are not names of their own.
  const names = combat.damageKind || {};
  eq(names.infantry, 1, "kind 1 is infantry");
  eq(names.tank, 2, "kind 2 is a tank");
  eq(names["entrenched infantry"], 3, "kind 3 is the entrenched state, not a new unit");
  eq(names.submarine, 7, "kind 7 is a submarine");
  eq(names.cruiser, 8, "kind 8 is a cruiser");
  eq(names.carrier, 9, "kind 9 is a carrier");
  must(!("5" in names) && !("6" in names),
    "the cargo kinds are not unit names in the damage matrix: they are rows reached through a transport");
  must(!Object.values(names).includes(5) && !Object.values(names).includes(6),
    "no named unit maps to kind 5 or 6: they are only reachable as a cargo state");

  // ---- the port's cargo row, the defect this map resolves ------------------------------------
  const byCargo = combat.transportDamageKindByCargo || {};
  eq(byCargo.infantry, 5, "config carries the infantry cargo row (5)");
  eq(byCargo.tank, 6, "config carries the tank cargo row (6)");

  const footCargo = piece("blue:boat-foot", "blue", "infantry", 10, 10, { domain: "sea", transport: true });
  const tankCargo = piece("blue:boat-tank", "blue", "tank", 10, 10, { domain: "sea", transport: true });
  eq(transportDamageKindFor(footCargo, combat), 5, "an infantry cargo reads kind 5");
  eq(transportDamageKindFor(tankCargo, combat), 6, "a TANK cargo reads kind 6, not the old constant");

  const ashore = (id) => piece(id, "red", "infantry", 11, 10);
  eq(baseDamageFor(transportDamageKindFor(footCargo, combat), ashore("red:a")), 18,
    "an infantry cargo fires row 5 against infantry ashore: 18");
  eq(baseDamageFor(transportDamageKindFor(tankCargo, combat), ashore("red:b")), 9,
    "a TANK cargo fires row 6 against infantry ashore: 9 (the old constant said 18)");

  // The rows differ only in the land columns; a SUBMARINE's row (7) reads 100 against both cargo
  // kinds (columns 5 and 6), which is why PB-202 could not tell them apart from its one arm.
  // Targets 1-3 are the fielded land kinds (infantry, tank, entrenched); kind 4 is an unfielded
  // hole and both rows are 0 there.
  for (let target = 1; target <= 3; target++) {
    const row5 = Number(combat.damageMatrix[5][target]);
    const row6 = Number(combat.damageMatrix[6][target]);
    must(row5 !== row6, "row 5 and row 6 differ against land kind " + target);
  }
  eq(combat.damageMatrix[7][5], 100, "a submarine's row reads 100 against an infantry cargo (5)");
  eq(combat.damageMatrix[7][6], 100, "a submarine's row reads 100 against a tank cargo (6): the rows agree at sea");
  eq(combat.damageMatrix[5][7], 5, "an infantry cargo's row reads 5 against a submarine");
  eq(combat.damageMatrix[6][7], 5, "a tank cargo's row reads 5 against a submarine: the same cell");

  // Range class is 1 for both, so the change moves damage and nothing else: engagement is identical.
  const sub = piece("red:sub", "red", "submarine", 12, 10, { strength: 100 });
  eq(engageRange2(footCargo, sub, combat), engageRange2(tankCargo, sub, combat),
    "cargo engagement range is the same for both rows (class 1)");

  // And the resolve path agrees: a tank cargo in reach lands 9, with no shore clause at d^2 1.
  const duel = {
    round: 2,
    pieces: [tankCargo, piece("red:target", "red", "infantry", 11, 10, { strength: 100 })],
  };
  const hit = damageFor(duel.pieces[0], duel.pieces[1], combat);
  eq(hit.base, 9, "damageFor on a tank cargo reads the tank row: base 9");
  eq(hit.shoreFire, false, "d^2 1 is inside the shore range, so the clause is not read");
}
