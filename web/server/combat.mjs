// Strength-based combat. Owner: A4. See docs/CONTRACTS.md and Dev Tasks/T-003.
//
// Movement (move.mjs) refuses to let two opposing pieces share a cell: the walker stops one short.
// This module is what happens next. Every round one piece may damage one enemy, every
// `shotEveryRounds` rounds (Manual p.22: every other round), and the damage comes off a strength
// bar the page draws. Nothing here names a number: `combatRules()` reads config.combat, and every
// key in that block carries its own source string.
//
// The rules this file encodes, each with its manual line:
//   - combat when the icons overlap: land engagement is `landEngageCells`, sea is the kind's range
//     (p.22, p.24; sub 2, cruiser below carrier, p.42);
//   - each unit damages one enemy every other round and keeps that target until it dies, moves off,
//     or a closer enemy arrives (p.22);
//   - a second friendly unit deals damage and takes none in return (p.22);
//   - flank and rear hits do extra damage (p.22);
//   - heavily engaged land units become pinned; ships are never pinned and never flanked (p.22, p.24);
//   - entrenched infantry take less damage, stay entrenched in a fight, and lose it when ordered
//     to move (p.22);
//   - city militia damages attackers (p.10, p.23);
//   - a unit dies when a hit meets or exceeds its remaining strength (p.23).
//
// Overrun is the tank's (p.9) and lives in move.mjs, because it is a movement result, not a damage
// rule. A transport is cargo: it neither fires nor survives an exchange.

import { CELL_W, boardPayload } from "./board.mjs";
import { footprintCellIndex, layerOf } from "./placement.mjs";
import { combatRules, seaRangeFor, digInIds, terrainRowId, terrainTables, kindAllowance } from "./rules.mjs";

// "Is this piece on the air layer?" is asked in four places below (reach, two target scans, the
// mass-selection pass) and every one of them used to inline `kind === "aircraft" || domain ===
// "air"`. That expression is placement.layerOf's ground/air split written out a second, third and
// fourth time: same meaning, no shared identity, so a change to the layer rule would leave combat
// behind silently. T-029 imports the one predicate instead. The arm is behaviour-identical -
// layerOf(x) === "air" is the same test, byte for byte - so this is a dedupe, not a rule change.
const onAirLayer = (piece) => layerOf(piece) === "air";

// The words that ride the events. The numbers ride as fields, so a test asserts a figure instead
// of a sentence.
export const SHOT_NOTE = "Strength hit.";
export const FIGHT_OVER_NOTE = "Strength spent. The unit is gone.";
export const ENTRENCH_NOTE = "Dug in. Incoming hits land at the entrenched factor.";
export const MILITIA_NOTE = "City militia.";

// PB-216: the site kinds whose militia defends them. Same list the old hits-loop carried - a city,
// base, dock or capital; a facility has none.
const MILITIA_SITES = new Set(["city", "base", "dock", "docks", "capital"]);

// PB-355 (b): ONE kind test, two different gates. FUN_1c0d_00b4 writes the militia pin
// (*(u16*)(i*2+0x6fe) = 0xfff6) inside `(local_4 = 0x82, bVar1 < 7)` at 9061-9063 (live
// 1c0d:0186-018b), so kinds 7-11 - submarine, cruiser, carrier, transport - pay the shot and are
// never pinned. Manual p.24: "Sea units that engage in combat do not suffer a loss of mobility; sea
// units are never 'pinned.'" The contact pin has read this split since PB-072; the militia pin did
// not, so a submarine that crossed onto an enemy dock stood there until it was re-ordered. The
// remake's land hull at sea carries the `transport` flag, so both halves of the original's test
// move here: sea domain out, cargo on a land hull out.
const pinnedByBeat = (piece) => Boolean(piece) && piece.domain !== "sea" && piece.transport !== true;

// PB-355 (b2): the pin's SECOND guard - the ground the occupant stands on. The 0xfff6 store is
// wrapped in `if (*(byte *)(param_2 + 0x1996) < 0x80)` (1c0d:0197), and param_2 is the routine's
// second argument. The per-pass walk passes piece[0x836] (decompiled.c 4519 -> 4532), the field
// FUN_16ee_1374 sets from get_terrain_type, i.e. the terrain of the cell the piece is ON; the
// completed-move call passes 0 (decompiled.c 7721) and table[0] = 0 is under 0x80. So an ARRIVAL
// pins land on any ground and a later beat pins only where the byte under the occupant is under
// 0x80: docks/capital/base/city are 0xf4 and oilfield 0xe0 (8060) and refuse it. The bytes are the
// same 15-entry table the attrition rows read (measured.combat.attritionTable), not a literal.
//
// A beat's write is three-valued, and the port keeps the original's distinction instead of
// clearing the flag whenever a store is skipped:
//   "set"     - 9063 stores -10: enemy site, kind < 7, and either the arrival call or a passing byte
//   "cleared" - a kind >= 7 never reaches a store at all (9061's `bVar1 < 7`), so a sea hull (or
//               cargo on one) drops any pin an older room carries.
//   null      - land, enemy site, later beat, byte >= 0x80: no store. The pin an arrival beat set
//               is left standing; the original does not clear it on a pass that skips the write.
//               ("cleared" is not separately graded from the flag: PB-072's contact rule clears an
//               unengaged piece at the top of every resolve, so the flag is already false when the
//               beat runs. The rows and the order are what the node reads.)
//
// PB-357: the unowned branch (9075, `0x6fe := byte[0x197a]`) is NOT this pin. DS:0x197a is 0x14
// (20), the move-allowance refill a capture attempt gets, and the store sits outside the
// `bVar1 < 7` block that writes the -10 pin at 9063. The port carries no move-point field, so the
// faithful shape is "no store at all": an unowned site pins nobody, land included, and the 20
// damage above still lands. PB-349 had read 9075 as the same pin; that read is retracted here.
// PB-694: the 0x1996 row for a painted cell is the EXE's row - the port's facility id 15 is the
// exe's code 7 - so the militia pin's `CMP [BX+0x1996],0x80` gate (1c0d:0197) reads 0xE0 on a real
// oil-field site instead of falling off the 15-byte table and being read as "pinnable". Exported
// because the pin is graded by id: a node cannot reach a live militia beat without a match.
export function pinRowByte(terrainId, combat) {
  if (terrainId === null || terrainId === undefined) return null;
  const id = Number(terrainRowId(terrainId));
  if (!Number.isFinite(id)) return null;
  const bytes = combat && combat.attritionTableBytes;
  if (!Array.isArray(bytes) || bytes.length !== 15) return null;
  const byte = bytes[id];
  return Number.isFinite(byte) ? byte : null;
}

function pinTerrainByte(piece, combat) {
  return pinRowByte(terrainIdAt(piece.x, piece.y), combat);
}

function militiaPinWrite(piece, { firstBeatAtSite, neutral, combat }) {
  if (!pinnedByBeat(piece)) return "cleared";   // 9061: the store is inside `bVar1 < 7`
  // PB-357: 9075 writes byte[0x197a] (0x14 = 20) at an unowned site - the move-allowance refill,
  // not the 0xfff6 pin. No store on this branch: an unowned site pins nobody, land included.
  if (neutral) return null;
  if (firstBeatAtSite) return "set";            // 7721 passes 0, and table[0] = 0 clears the guard
  const byte = pinTerrainByte(piece, combat);
  if (byte === null) return "set";              // no board under the piece: keep the old answer
  return byte < 0x80 ? "set" : null;            // CMP [BX+0x1996],0x80 at 1c0d:0197
}

// Chebyshev distance 1, X wraps around the board edge, Y does not.
export function adjacent(a, b) {
  if (!a || !b) return false;
  return distance(a, b) === 1;
}

// Chebyshev distance with the board's X wrap.
export function distance(a, b) {
  if (!a || !b) return Number.POSITIVE_INFINITY;
  const dx = Math.abs(Number(a.x) - Number(b.x));
  const wrap = Math.min(dx, CELL_W - dx);
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return Math.max(wrap, dy);
}

// PB-204: the 0x1956 range matrix stores SQUARED distance thresholds (docs/re/COMBAT.md s3), so a
// reach test has to square the offset rather than take Chebyshev cells. Same X wrap as distance();
// this is the ONE squared distance in the server - move.mjs imports it instead of keeping a copy.
export function squaredDistance(a, b) {
  if (!a || !b) return Number.POSITIVE_INFINITY;
  const dx = Math.abs(Number(a.x) - Number(b.x));
  const wrap = Math.min(dx, CELL_W - dx);
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return wrap * wrap + dy * dy;
}

// PB-609: the cargo row. A transport's kind nibble is 5 for INFANTRY cargo and 6 for a TANK - the
// walker stores a +4 on boarding and a -4 on landing (FUN_16ee_0008 @ 16ee:0008, decompiled.c 5279
// and 5307), and the class map 0x1a01 confirms index 5 -> infantry-class, 6 -> tank-class. So the
// damage row follows what the hull carries; `transportDamageKind` (5) stays the base for a cargo
// the map has no name for, which is how PB-202 read it before this map was resolved.
export function transportDamageKindFor(piece, combat = null) {
  const block = combat || combatRules();
  const map = block.transportDamageKindByCargo || {};
  const named = map[String(piece && piece.kind)];
  if (named !== undefined && named !== null) return Number(named);
  return Number(block.transportDamageKind) || 0;
}

// PB-613: the exchange's move-point bill (manual p.22 "When a unit attacks or is attacked, some of
// its movement ability is lost"; decompiled.c 7096-7102 and 7197-7202). `0x6fe` is the piece's pass
// budget, refilled from DS:0x19a6; a landed shot takes the RAW matrix byte (bVar3, not the covered /
// flanked local_8) off the attacker, halved when the attacker's kind is 2, and the same raw byte -
// halved when the TARGET's kind is 2 - off the target through FUN_194c_03ba's third argument. Both
// writes are gated on `kind & 0xf < 5`: land kinds only, so cargo (5/6, the transport) and the hulls
// (7/8/9) never pay. The target's store is floored at -25; the attacker's is not.
//
// The port's movement credit is a cell count (move.mjs), and one exe cell costs `allowance >> 1`
// points (decompiled.c 4589), so the bill converts through that one ratio. A bill larger than the
// budget simply costs the next round's step: the exe refills at the top of every pass, so the debt
// never compounds, and moveDebtCredits() expires a bill that was never spent.
function billKindCode(piece, block) {
  if (!piece) return 0;
  if (piece.transport === true) return transportDamageKindFor(piece, block);
  // A dug-in infantry is kind 3 in the exe: it pays the full byte into a budget of zero.
  if (piece.entrenched === true && String(piece.kind) === "infantry") return 3;
  return damageCodeOf(piece.kind, block);
}

export function moveLossPoints(kindCode, rawByte, combat = null) {
  const block = combat || combatRules();
  const rule = block.exchangeMoveLoss || {};
  if (rule.enabled !== true) return 0;
  const code = Number(kindCode);
  if (!Number.isFinite(code) || code <= 0 || code >= 5) return 0;
  const raw = Math.max(0, Math.trunc(Number(rawByte) || 0));
  if (raw <= 0) return 0;
  return code === 2 && rule.halveForTank !== false ? Math.trunc(raw / 2) : raw;
}

// Points -> the crawler's cells, at the exe's one-cell price (`0x19a6[kind] >> 1`). A kind with no
// budget (0/3/4) cannot walk, so it has no cell price to pay against.
export function moveLossCredits(kindCode, points) {
  const cellCost = kindAllowance(kindCode) >> 1;
  const bill = Number(points);
  if (!(cellCost > 0) || !(bill > 0)) return 0;
  return bill / cellCost;
}

// What the piece owes the next round, in cells. A bill is a one-pass fact: if the piece was not
// walking while the bill was live, the exe's next refill erases it, so this returns 0 and drops it.
export function moveDebtCredits(piece, round, combat = null) {
  const points = takeMoveDebtPoints(piece, round);
  if (!(points > 0)) return 0;
  return moveLossCredits(billKindCode(piece, combat || combatRules()), points);
}

// PB-670: the SAME bill, returned in the exe's own points, for a piece whose movement IS a point
// meter (0x6FE) rather than a cell credit.
//
// The routine it ports (PB-613's origin, re-read for the unit change): `FUN_194c_000e` @ 194c:000e
//   :7096-7102  attacker: uVar7 = the RAW 0x18f0 byte (uVar8), halved for kind 2, and
//               `attacker[0x6fe] -= uVar7` - NO floor on that store;
//   :7113       `FUN_194c_03ba(target, local_8, uVar8, sound)` where the third arg is the move cost,
//   :7197-7202  target: param_3 halved for kind 2, `target[0x6fe] -= param_3`, floored at -0x19,
//               store written back for land kinds only.
// Both stores are 0x6FE, exactly the meter `pb670_meter.mjs` fills, so the bill needs no conversion
// on this path: moveLossPoints/addMoveDebt already denominate `piece.moveDebt` in those points, and
// PB-613's `moveDebtCredits` only converted because the port's budget was a CELL count.
//
// Bookkeeping is unchanged: a bill that was not spent in the round it landed expires here (the
// exe's next refill overwrites the store, 4589 / 4785-4813).
// PM 14598 (1): the attacker's store at :7099 has NO floor, so the port must not clamp the debit
// at 0 either. A bill larger than the meter leaves the meter NEGATIVE; the next fills (which are
// additive, FUN_15f4_0664 4781-4818) have to bring it back to a priceable value before the piece
// can take another step. The clamp lived in move.mjs, not here: this routine only hands back what
// the piece owes.
export function moveDebtPointsPeek(piece, round) {
  if (!piece) return 0;
  const points = Number(piece.moveDebt) || 0;
  if (!(points > 0)) return 0;
  const billed = Number(piece.moveDebtRound);
  if (!Number.isFinite(billed) || billed !== Number(round) - 1) return 0;
  return points;
}

export function takeMoveDebtPoints(piece, round) {
  if (!piece) return 0;
  const now = Number(round);
  const billed = Number(piece.moveDebtRound);
  if (!Number.isFinite(billed)) { piece.moveDebt = 0; return 0; }
  // PB-725: a bill stamped in THIS round has not had its pass yet - the overrun arm bills mid-walk
  // and the walk takes the debt at its own bottom, in the same round. Leave it for the next pass
  // (exe: the store is debited at the fire, and the next pass's fill has to climb back over it).
  if (billed >= now) return 0;
  const points = moveDebtPointsPeek(piece, round);
  const live = points > 0 && billed === now - 1;
  delete piece.moveDebtRound;
  piece.moveDebt = 0;
  return live ? points : 0;
}

// The port keeps ONE accumulated store per piece, so the -25 floor the exe applies to the TARGET's
// store (:7199) is the only bound put on the bill: allowance + 25. The ATTACKER's own write (:7099)
// has no floor, and that is honored downstream - move.mjs subtracts the bill from the meter without
// clamping, so the meter itself may go negative (PM 14598 (1)).
function addMoveDebt(piece, points, round, combat) {
  if (!piece || !(points > 0)) return;
  const cap = kindAllowance(billKindCode(piece, combat)) + (combat.exchangeMoveLoss.floorPoints || 0);
  const before = Number(piece.moveDebt) || 0;
  piece.moveDebt = Math.min(before + points, cap);
  piece.moveDebtRound = round;
}

// PB-725: the exchange's move bill, in ONE call, because the overrun arm in move.mjs is the same
// exchange (`FUN_194c_000e` :7094-7113) and was billing neither store. `targetPays` carries the two
// gates the exe puts on the target's side only: the killing-hit return in `FUN_194c_03ba` (:7186,
// before the store) and the kind>=5 skip (:7201). The attacker's `kind >= 5` gate is inside
// moveLossPoints, and its store has no floor (:7099), so nothing here clamps it at 0.
export function billExchangeMove(attacker, target, rawByte, round, combat = null, targetPays = true) {
  const block = combat || combatRules();
  const attackerBill = moveLossPoints(billKindCode(attacker, block), rawByte, block);
  if (attackerBill > 0) addMoveDebt(attacker, attackerBill, round, block);
  let targetBill = 0;
  if (targetPays !== false && target) {
    targetBill = moveLossPoints(billKindCode(target, block), rawByte, block);
    if (targetBill > 0) addMoveDebt(target, targetBill, round, block);
  }
  return { attackerBill, targetBill };
}

// DS:0x194c maps a kind to a range class: kinds 0-4 -> 0, 5-6 -> 1, 7 -> 2, 8 -> 3, 9 -> 4,
// 10-11 -> 5. A transport keeps its land kind, so it is read as the sea cargo class here for the
// same reason PB-202 reads it that way for damage: the sea rows are the ones the table has.
function rangeClassOf(piece, block) {
  if (!piece) return 0;
  let kind = piece.kind;
  if (piece.transport === true) kind = transportDamageKindFor(piece, block);
  const byte = Number(block.damageKind[String(kind)] ?? (Number(kind) || 0));
  if (byte <= 4) return 0;
  if (byte <= 6) return 1;
  if (byte <= 9) return byte - 5;
  return 5;
}

// The measured engage threshold for an ordered pair, as a SQUARED distance: row = attacker class,
// column = target class. 0 means the pairing never engages (a submarine never acquires land, and
// column 5 is the piece's own contact range, not an engage column).
export function engageRange2(attacker, target, combat = null) {
  const block = combat || combatRules();
  const rows = block && block.rangeMatrix;
  if (!Array.isArray(rows)) return 0;
  const row = rows[rangeClassOf(attacker, block)];
  if (!Array.isArray(row)) return 0;
  const targetClass = rangeClassOf(target, block);
  // Column 5 is the piece's OWN contact range, not an engage column: reading it as a target's
  // threshold would hand a class-5 target (kinds 10-11) its own notice range instead of 0.
  if (targetClass >= 5) return 0;
  return Math.max(0, Number(row[targetClass]) || 0);
}

// The numeric kind the original tests: `0x906 & 0xf` (decompiled.c 7426 viewer, 7488 candidate). A
// transport keeps its land kind in the port, so it reads as the sea cargo code here for the same
// reason PB-202 folds it for damage and PB-762 folds it for the range class.
//
// PB-774: exported for the round-end dispatch pick (server/dispatch.mjs), which ranks candidates by
// this same nibble. One reading of `0x906 & 0xf` in the tree, not two.
export function numericKindOf(piece, block = combatRules()) {
  if (!piece) return 0;
  const kind = piece.transport === true ? transportDamageKindFor(piece, block) : piece.kind;
  return damageCodeOf(kind, block);
}

// PB-777 (b): the exe's ORDER bit, `0xC46 & 0x40`. SET at `15f4:0322` (`80 8f 46 0c 40`) from
// ORDER cell (`DS:0x96E`/`DS:0xA3E`) != POSITION cell (`DS:0x1B6`/`DS:0x286`), CLEARED at
// `15f4:0301` (`80 a7 46 0c bf`) at the top of every pass. A piece ordered to the cell it already
// stands on leaves it clear (still); a piece ordered to a cell it cannot reach keeps it set for as
// long as the order stands - a WEDGED, ordered submarine is under way.
//
// Its only readers in the exe are the submarine acquisition radii, `:7495` (sub viewer + unordered
// candidate -> 10) and `:7503` (viewer ordered, or candidate unordered -> 2); those NUMBERS are
// PB-762's card and out of scope here. This predicate is the single reading of the order term, so
// that card has a seam to consume instead of a fourth spelling of `path.length`.
//
// The port's order surface: `path` is the remaining steps of the order in force. A completed order
// empties it, and a blocked step leaves it full, which is exactly the exe's "the cells differ".
export function underWay(piece) {
  if (!piece) return false;
  return Array.isArray(piece.path) && piece.path.length > 0;
}

// PB-767: the acquire score of FUN_194c_0832 :7534-7541 - the original does not rank candidates by
// their raw squared distance when it picks the primary target.
//
//   7534  if ((local_c <= local_6) && (local_c < local_a)) {   ; in range AND beats the best so far
//   7535    uVar1 = local_c;
//   7536    if ((6 < local_22) &&                                ; the VIEWER's kind is 7/8/9
//   7537       (((4 < local_1a && (uVar1 = local_c - 1, local_22 == 7)) && (local_1a < 7))))
//   7538      uVar1 = local_c - 2;                              ; a submarine against cargo (5/6)
//   7540    local_c = uVar1;  local_a = local_c;                ; the SCORE becomes the new bar
//   7542    local_26 = local_1e;                                ; and the candidate takes 0xbde
//   }
//
// `local_22` is the viewer's kind nibble (:7426) and `local_1a` the candidate's (:7488), so the -1
// needs a sea viewer (7 submarine, 8 cruiser, 9 carrier) against a candidate of kind > 4 (5/6 cargo,
// 7/8/9 hull) and the -2 needs a submarine viewer against a cargo. The discount never widens WHO can
// engage: the range test at :7534 still compares the RAW distance with the matrix cell, and the same
// raw distance is what has to beat the running bar (that second half is `local_c < local_a` before
// the discount is applied). A held target defends its slot with its RAW distance (:7447 stores it
// unbiased), which is why the caller keeps the held distance apart from the running score.
export function acquireScore(piece, other, distance2, combat = null) {
  const raw = Number(distance2) || 0;
  const block = combat || combatRules();
  const viewer = numericKindOf(piece, block);
  const target = numericKindOf(other, block);
  if (viewer > 6 && target > 4) return viewer === 7 && target < 7 ? raw - 2 : raw - 1;
  return raw;
}

// A piece's strength defaults to full the first time anything reads it, so a piece created before
// T-003 (or by a test) is a full-strength piece rather than an empty one.
export function ensureStrength(piece, max = combatRules().maxStrength) {
  if (!piece) return 0;
  if (piece.strength === undefined || piece.strength === null || !Number.isFinite(Number(piece.strength))) {
    piece.strength = max;
  }
  if (!Number.isFinite(Number(piece.maxStrength))) piece.maxStrength = max;
  return Number(piece.strength);
}

// Take damage. Returns what changed so every caller reports the same bookkeeping.
// `dead` follows p.23: the unit is removed when the hit meets or exceeds what strength remains.
export function applyDamage(piece, amount, max = combatRules().maxStrength) {
  const before = ensureStrength(piece, max);
  const dealt = Math.max(0, Number(amount) || 0);
  const after = Math.max(0, before - dealt);
  piece.strength = after;
  return { before, dealt, after, dead: dealt >= before };
}

// PB-211 (D-030): the beat is per PAIR, not per front. Each piece carries the last round it
// exchanged fire in `lastShotRound`; a pair is due only when BOTH of its members are due. The
// `max` is load-bearing, not a detail: without it a piece that fired two rounds ago on another
// front joins a fresh fight and fires at a partner that has never fired, and the partner answers
// out of turn - a one-sided exchange, which is not what p.22's "damages a single enemy unit once
// every other round" describes. `?? -1` covers a piece that has never fired and an older saved
// row, so its first contact is due.
export function pairDue(a, b, round, shotEveryRounds = combatRules().shotEveryRounds) {
  const last = Math.max(Number(a?.lastShotRound ?? -1), Number(b?.lastShotRound ?? -1));
  return Number(round) - last >= Number(shotEveryRounds);
}

// An exchange belongs to a pair, so both members move their clock - never just the shooter.
export function stampPair(a, b, round) {
  const at = Number(round) || 0;
  if (a) a.lastShotRound = at;
  if (b) b.lastShotRound = at;
}

// The noun every log line and event uses for a piece. Cargo is a transport whatever hull carried
// it, and it is the one noun a removed piece can no longer be asked for.
export function kindOf(piece) {
  if (!piece) return null;
  return piece.transport === true ? "transport" : piece.kind;
}

// Which way a cell lies from a piece: the compass letter the walker already stamps in `facing`.
export function bearing(from, to) {
  const raw = Number(to.x) - Number(from.x);
  const dx = Math.abs(raw) > CELL_W / 2 ? raw - Math.sign(raw) * CELL_W : raw;
  const dy = Number(to.y) - Number(from.y);
  if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) return dx > 0 ? "e" : "w";
  if (dy !== 0) return dy > 0 ? "s" : "n";
  return null;
}

// The reach of one piece. An aircraft is a mission, not a board combatant: it never engages.
// `combat` is the already-read block when a loop is about to ask for a thousand reaches: reading
// it per piece cost 8 ms of a 1000-room round in the bench, because every read walks rules().
export function rangeOf(piece, combat = null) {
  if (!piece) return 0;
  if (onAirLayer(piece)) return 0;
  if (piece.domain === "sea") return seaRangeFor(piece.kind, combat);
  return (combat || combatRules()).landEngageCells;
}

// Every enemy this piece can reach this round.
export function candidatesFor(piece, pieces) {
  if (!piece) return [];
  const range = rangeOf(piece);
  if (range <= 0) return [];
  const block = combatRules();
  const out = [];
  for (const other of pieces || []) {
    if (!other || other.id === piece.id) continue;
    if (other.side === piece.side) continue;
    if (onAirLayer(other)) continue;
    // PB-204: the matrix column is a squared threshold, so the compare is squared. Chebyshev here
    // admitted (2,2) for a 2-cell hull: a submarine acquired at d^2 = 8 where the table allows 5.
    const reach2 = engageRange2(piece, other, block);
    if (reach2 > 0 && squaredDistance(piece, other) <= reach2) out.push(other);
  }
  return out;
}

// Keep the target the piece already had while it is still in reach; switch only when a closer
// enemy arrives (p.22). Otherwise nearest first, lower id on a tie so the board is deterministic.
// One pass, no allocation: this runs for every piece of every room every round.
export function chooseTarget(piece, pieces, combat = null) {
  if (!piece) return null;
  const block = combat || combatRules();
  const range = rangeOf(piece, combat);
  if (range <= 0) return null;
  let best = null;
  // PB-767: `bestDistance` is the SCORE of the best candidate so far (`local_a`), not its distance:
  // the original discounts a sea-vs-sea or sub-vs-cargo candidate (acquireScore) and keeps the
  // discount as the bar the next candidate has to beat. The gate on the next candidate is still its
  // RAW distance against that bar (`local_c < local_a`, :7534), so a discount can only make a chosen
  // candidate harder to displace - it never lets a farther one in.
  let bestDistance = Infinity;
  let held = null;
  let heldDistance = Infinity;
  // PB-772: the HOLD is a kinds-5-9 rule. `:7430` clears the acquisition slot every pass when the
  // observer's kind nibble is 0-4, so a land or air observer re-acquires from scratch and keeps
  // whichever candidate the scan meets first (`local_c < local_a` is strict, so a tie keeps the
  // earlier slot). Only a sea observer (kinds 5-9) carries a slot across passes, and there
  // `:7447` stores the held target's raw distance as the bar, so a tie is the hold.
  const viewerKind = numericKindOf(piece, block);
  const holds = viewerKind > 4;
  for (const other of pieces || []) {
    if (!other || other.id === piece.id) continue;
    if (other.side === piece.side) continue;
    if (onAirLayer(other)) continue;
    // PB-204: reach is the matrix's squared threshold, so the filter is squared. The nearest-first
    // ordering keeps comparing the same quantity, which only re-orders exact ties and keeps the
    // lower-id tie-break deterministic.
    const reach2 = engageRange2(piece, other, block);
    if (reach2 <= 0) continue;
    const distanceTo = squaredDistance(piece, other);
    if (distanceTo > reach2) continue;
    // The held target's slot is defended by its RAW distance (the original stores it unbiased at
    // :7447), while a candidate that wins is scored (acquireScore, :7536-7541).
    if (other.id === piece.fighting) {
      held = other;
      heldDistance = distanceTo;
    }
    const score = acquireScore(piece, other, distanceTo, block);
    // PB-767b: `:7534` is `local_c < local_a` and nothing else - a STRICT compare of the
    // candidate's raw distance against the bar, which :7540 set to the previous winner's SCORE. The
    // id tie-break that used to ride along (`distanceTo === bestDistance && other.id < best.id`)
    // is not in the exe: on equality the incumbent keeps the slot, and the answer follows SLOT
    // ORDER, not the names. That is the whole order dependence PB-767's docs describe.
    if (distanceTo < bestDistance) {
      best = other;
      bestDistance = score;
    }
  }
  if (holds && held && bestDistance >= heldDistance) return held;
  return best;
}

// The facing opposite a compass letter; the original flips a facing with XOR 1 (2<->3, 4<->5).
const OPPOSITE = { n: "s", s: "n", e: "w", w: "e" };

// The original's damage byte for a pairing: matrix cell attacker*9 + target (`0x18f0`). An
// entrenched infantry DEFENDER is kind 3 - that is where the entrench discount lives, so there is
// no separate multiplier. Returns 0 for a pairing the table zeroes (a submarine against land, a
// transport). `baseDamage` is read only for a kind the table has no row for.
// PB-608: the numeric kind the damage table indexes for a piece - `0x906 & 0xf` in the original.
// Two modifiers below are gated on THIS code, not on the remake's `domain` spelling, because
// `FUN_194c_000e` tests the kind nibble: `uVar5 < 7` before flank/rear (decompiled.c 7064) and
// `6 < uVar5` / `uVar6 < 5` before the shore cap (7082). A transport at sea is kind 5/6 there
// (PB-202's cargo row), so it is < 7 (may flank) and NOT > 6 (never takes the shore cap); gating on
// `domain === "sea"` got both of those backwards for cargo.
function damageCodeOf(kind, block) {
  return Number(block.damageKind[String(kind)] ?? (Number(kind) || 0));
}

function attackerDamageCode(piece, block) {
  return damageCodeOf(piece.transport === true ? transportDamageKindFor(piece, block) : piece.kind, block);
}

// The DEFENDER's code: cargo indexes the sea cargo row (PB-202), and a dug-in infantry defender is
// kind 3 - the entrench column, not a multiplier (docs/re/COMBAT.md s4).
function defenderDamageCode(piece, block) {
  if (!piece) return 0;
  if (piece.transport === true) return transportDamageKindFor(piece, block);
  if (piece.entrenched === true && String(piece.kind) === "infantry") return 3;
  return damageCodeOf(piece.kind, block);
}

export function baseDamageFor(attackerKind, defender, combat = null) {
  const block = combat || combatRules();
  const attacker = damageCodeOf(attackerKind, block);
  const target = defenderDamageCode(defender, block);
  if (attacker > 0 && target === 9) return Number(block.kindNine[attacker] ?? 0);
  if (attacker > 0 && target > 0 && Array.isArray(block.damageMatrix[attacker])) {
    return Number(block.damageMatrix[attacker][target]) || 0;
  }
  return Number(block.baseDamage[String(attackerKind)] ?? 0);
}

// The terrain byte under a piece, as the board serves it. Cached: `damageFor` runs once per
// pairing per beat, and boardPayload() re-reads the extract root on every call otherwise.
let cellsCache;
function terrainIdAt(x, y) {
  if (cellsCache === undefined) {
    try {
      cellsCache = boardPayload().cells || null;
    } catch {
      cellsCache = null;
    }
  }
  if (!cellsCache) return null;
  const raw = Number(x);
  const wx = ((raw % CELL_W) + CELL_W) % CELL_W;
  return cellsCache[Number(y) * CELL_W + wx] ?? null;
}

// Terrain cover, read exactly as `FUN_194c_000e` @ 194c:000e does it (decompiled.c 7032-7046):
// the DEFENDER's terrain byte (unit+0x836), applied to the matrix cell BEFORE flank/rear.
//   mountain (10): infantry kinds 1/3 lose a quarter of the cell, tanks (2) a sixth;
//   lake/capital/base/city (4..6): infantry kinds 1/3 lose (cell+1)/3, tanks (2) a fifth.
// Integer arithmetic, so 20 is 15 on a mountain and 13 in a city, and a 17 against a tank is
// 14 in a city. IDs are board.TERRAIN; the original's 0x836 is the same terrain map.
export function coverFor(base, terrainId, defenderKind) {
  const amount = Number(base) || 0;
  if (terrainId === null || terrainId === undefined) return amount;
  const id = Number(terrainId);
  const tables = terrainTables();
  const kind = String(defenderKind) === "tank" ? 2 : 1;   // 1 = kinds 1/3 (infantry and dug-in)
  if (tables.mountain.has(id)) {
    return kind === 2 ? amount - Math.floor(amount / 6) : amount - (amount >> 2);
  }
  if (tables.cityLike.has(id)) {
    return kind === 2 ? amount - Math.floor(amount / 5) : amount - Math.floor((amount + 1) / 3);
  }
  return amount;
}

export function coverDamage(base, defender) {
  if (!defender) return Number(base) || 0;
  return coverFor(base, terrainIdAt(defender.x, defender.y), defender.kind);
}

// Damage one piece deals to another. The modifiers the manual names, in one place: terrain
// cover (the defender's cell), flank/rear (land only, p.22) and entrenchment (land only, p.22,
// through the defender's kind-3 column). Ships are never flanked (p.24).
//
// Flank/rear is read exactly as `FUN_194c_000e` does it (decompiled.c 7064-7071): compare the
// ATTACKER's facing with the defender's. Same facing = the attacker is behind the defender, x2.
// Otherwise, if the attacker's facing is not the defender's opposite (they are not facing each
// other), x1.5. Facing each other = x1. The bonus only applies while the defender is already
// fighting a third piece: the original requires the defender's target link to be set and to not
// be the attacker.
export function damageFor(attacker, defender, combat = null) {
  const block = combat || combatRules();
  // PB-202: cargo fires with the sea class's row, not its land kind's row (see the config entry).
  const attackerKind = attacker.transport === true ? transportDamageKindFor(attacker, block) : attacker.kind;
  const attackerCode = attackerDamageCode(attacker, block);
  const defenderCode = defenderDamageCode(defender, block);
  const base = baseDamageFor(attackerKind, defender, block);
  let amount = coverDamage(base, defender);
  let flank = false;
  let rear = false;
  // The original compares two facing bytes. A piece the remake has not faced yet carries none, so
  // it is read as facing the defender (the geometry the walker would have stamped).
  const attackFacing = attacker.facing || bearing(attacker, defender);
  const defendFacing = defender.facing || null;
  const busy = defender.fighting !== null && defender.fighting !== undefined && defender.fighting !== attacker.id;
  if (attackerCode < 7 && defenderCode < 5 && attackFacing && defendFacing && busy) {
    if (String(attackFacing) === String(defendFacing)) {
      // 7066 is `local_8 <<= 1`: a shift on the integer cell, so d*2 exactly.
      amount *= block.rearMultiplier;
      rear = true;
    } else if (OPPOSITE[String(attackFacing)] !== String(defendFacing)) {
      // 7070 is `local_8 += (int) local_8 / 2`, integer division on the covered cell. The port used
      // to multiply by 1.5, so a city hit read 19.5 where the original reads 13 + 13/2 = 19. Flank
      // is now the original's form - d + trunc(d * (multiplier - 1)) - and the config value stays
      // the lever: 20 -> 30 on a plain, 13 -> 19 and 15 -> 22 where the cell is odd.
      amount += Math.floor(amount * (Number(block.flankMultiplier) - 1));
      flank = true;
    }
  }
  let entrenched = false;
  if (defender.domain !== "sea" && defender.entrenched === true) {
    amount *= block.entrenchDamageFactor;
    entrenched = true;
  }
  // Shore fire (DS:0x194c path, disassembly only). PB-347: the original (decompiled.c 7082-7093,
  // FUN_194c_000e) is SEQUENTIAL, not either/or - cap = strength - 30; when that cap is under 25 the
  // shot is halved; then min(amount, cap) applies ALWAYS; a result that is not positive is no shot.
  // The range gate is the squared distance from FUN_188b_0216 (`2 < d^2`), not a Chebyshev cell
  // count, so a (2,2) diagonal is in range. Values stay labelled `disassembly` in config and are
  // NOT live-measured - see docs/re/T016_TERRAIN.md s5 and Q47.
  //
  // PB-608: two corrections against the exe, both read at 7082-7093 this turn.
  //   - the clause is gated on the ATTACKER'S KIND (`6 < uVar5`, target `uVar6 < 5`), not on the
  //     remake's `domain`. Only a real hull (sub 7, cruiser 8, carrier 9) caps; cargo is kind 5/6
  //     and never does, so a transport two cells off the shore fires its table row unmodified.
  //   - the halving is INTEGER: `local_8 = (int)local_8 / 2` truncates, so a 5 becomes 2, never
  //     2.5. The port divided in floating point and carried the half point into strength.
  const shore = terrainTables().shoreFire;
  let shoreFire = false;
  if (shore.enabled && attackerCode > 6 && defenderCode < 5
      && squaredDistance(attacker, defender) > shore.range2) {
    shoreFire = true;
    const strength = Number(defender.strength);
    const cap = strength - shore.cap;
    if (cap < shore.halveBelow) amount = Math.trunc(amount / 2);
    amount = Math.min(amount, Math.max(0, cap));
  }
  return { base, covered: coverDamage(base, defender), amount, flank, rear, entrenched, shoreFire };
}

// Target selection for the whole match in one pass over numeric arrays. `chooseTarget` below is
// the readable single-piece form; this is the same rule with each piece's coordinates and flags
// read once, because the 1000-room bench pays for every property conversion.
//   - no target for an aircraft (a mission, not a board combatant) or for a piece with no reach;
//   - friends and non-combatants are skipped;
//   - keep the current target while it is still in reach, switch only when a closer enemy arrives;
//   - otherwise nearest wins, lower id on a tie.
export function computeTargets(pieces) {
  const n = pieces ? pieces.length : 0;
  const targets = new Array(n).fill(null);
  if (n < 2) return targets;
  const combat = combatRules();
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const sides = new Uint8Array(n);
  const armed = new Uint8Array(n);
  const ranges = new Uint8Array(n);
  // Per-side bounding box of the armed pieces, and how many each side has. A piece whose nearest
  // possible enemy is farther than its own reach cannot have a target, and one scan of the box
  // says so without walking the rest of the room: this is what keeps the pass cheap in a real
  // 40-piece match, where the pair scan is the whole cost.
  const box = [
    null, // unused, sides are numbered from 1
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, count: 0 },
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, count: 0 },
  ];
  for (let i = 0; i < n; i++) {
    const piece = pieces[i];
    if (!piece) continue;
    xs[i] = Number(piece.x);
    ys[i] = Number(piece.y);
    sides[i] = piece.side === "blue" ? 1 : piece.side === "red" ? 2 : 0;
    armed[i] = onAirLayer(piece) ? 0 : 1;
    ranges[i] = Math.min(255, Math.max(0, rangeOf(piece, combat)));
    const side = sides[i];
    if (!armed[i] || side === 0 || ranges[i] <= 0) continue;
    const b = box[side];
    if (xs[i] < b.minX) b.minX = xs[i];
    if (xs[i] > b.maxX) b.maxX = xs[i];
    if (ys[i] < b.minY) b.minY = ys[i];
    if (ys[i] > b.maxY) b.maxY = ys[i];
    b.count += 1;
  }
  // A circle of circumference CELL_W: the nearest point of an arc is an endpoint when the piece
  // is outside it, so the gap to the enemy box's x-span is exact under the board's wrap.
  const half = CELL_W / 2;
  for (let i = 0; i < n; i++) {
    if (!armed[i] || ranges[i] <= 0 || sides[i] === 0) continue;
    const piece = pieces[i];
    const range = ranges[i];
    const px = xs[i];
    const py = ys[i];
    const enemy = box[sides[i] === 1 ? 2 : 1];
    // No armed enemy at all: no contact, no scan.
    if (enemy.count === 0) continue;
    const yGap = py < enemy.minY ? enemy.minY - py : py > enemy.maxY ? py - enemy.maxY : 0;
    if (yGap > range) continue;
    let xGap = 0;
    if (px < enemy.minX || px > enemy.maxX) {
      const toMin = Math.abs(px - enemy.minX);
      const toMax = Math.abs(px - enemy.maxX);
      xGap = Math.min(toMin > half ? CELL_W - toMin : toMin, toMax > half ? CELL_W - toMax : toMax);
    }
    if (xGap > range) continue;
    let best = -1;
    let bestDistance = Infinity;
    let held = -1;
    let heldDistance = Infinity;
    // PB-772: same kinds-5-9 hold as `chooseTarget` - `:7430` clears a land or air observer's slot
    // every pass, so the numeric pass `resolve()` walks must not keep one for them either.
    const holds = numericKindOf(piece, combat) > 4;
    for (let j = 0; j < n; j++) {
      if (j === i || !armed[j]) continue;
      if (sides[j] === sides[i]) continue;
      const other = pieces[j];
      // PB-204: the room-wide pass has to read the matrix's squared threshold too, or the fix only
      // exists in the readable chooseTarget and never reaches resolve(). The `ranges[i]` prefilter
      // above stays in CELLS on purpose: it is the Chebyshev bound of the squared disc (d^2 <= 5
      // implies max(|dx|,|dy|) <= 2), so it never skips a pair the squared test would admit.
      const reach2 = engageRange2(piece, other, combat);
      if (reach2 <= 0) continue;
      const raw = Math.abs(px - xs[j]);
      const dx = raw > CELL_W / 2 ? CELL_W - raw : raw;
      const dy = py - ys[j];
      const distanceTo = dx * dx + dy * dy;
      if (distanceTo > reach2) continue;
      if (other.id === piece.fighting) {
        held = j;
        heldDistance = distanceTo;
      }
      // PB-767: the same acquire score as the readable chooseTarget (`FUN_194c_0832` :7536-7541).
      // The gate is the RAW distance against the running score (:7534 `local_c < local_a`), and the
      // winner's score - not its distance - becomes the bar for the pieces after it.
      // PB-767b: strict, with no id tie-break - on equality the earlier slot keeps the target
      // (`:7534` has no third condition), which is the original's own order dependence.
      const score = acquireScore(piece, other, distanceTo, combat);
      if (distanceTo < bestDistance) {
        best = j;
        bestDistance = score;
      }
    }
    if (holds && held >= 0 && bestDistance >= heldDistance) targets[i] = pieces[held];
    else if (best >= 0) targets[i] = pieces[best];
  }
  return targets;
}

// One round of fire. Mutates strength and the fight bookkeeping; never a position. Removal happens
// after every pair has fired, so a piece that dies this round still fires.
export function resolve(match) {
  if (!match || match.over) return [];
  if (!Array.isArray(match.pieces)) return [];

  const round = Number(match.round) || 0;
  const combat = combatRules();
  const max = combat.maxStrength;
  const events = [];

  // Contact bookkeeping runs every round; damage only on the beat. That way a resumed fight starts
  // its own clock while `foughtRound` stays the shared front beat the alternation test pins.
  const pieces = match.pieces;
  for (let i = 0; i < pieces.length; i++) ensureStrength(pieces[i], max);
  // The numeric single pass, not chooseTarget per piece: same rule, one walk over the room.
  const targets = computeTargets(pieces);

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const target = targets[i];
    if (target) {
      if (piece.fighting !== target.id) {
        piece.fighting = target.id;
        piece.fightRounds = 0;
      }
      piece.fightRounds = Number(piece.fightRounds || 0) + 1;
      if (
        combat.pinRounds > 0 &&
        pinnedByBeat(piece) &&
        piece.fightRounds >= combat.pinRounds &&
        piece.pinned !== true
      ) {
        piece.pinned = true;
        events.push({ type: "pinned", side: piece.side, pieceId: piece.id, x: piece.x, y: piece.y, round });
      }
    } else {
      piece.fighting = null;
      piece.fightRounds = 0;
      // Time, not damage, unpins a land piece that is no longer engaged.
      if (piece.pinned === true) piece.pinned = false;
    }
  }

  // PB-211 (D-030): there is no front-wide beat any more. `match.foughtRound` is still written as
  // the record docs/CONTRACTS.md:45 defines, but nothing reads it as a gate; each pair answers for
  // its own clock, so an exchange on one front cannot silence a pair on another for a round.
  {
    const hits = [];
    for (let i = 0; i < pieces.length; i++) {
      const attacker = pieces[i];
      const target = targets[i];
      if (!target) continue;
      // The pair's own beat, and the one refinement the ruling carries: BOTH members must be due,
      // so a piece that fired recently elsewhere cannot fire here while its partner stays silent.
      if (!pairDue(attacker, target, round, combat.shotEveryRounds)) continue;
      // PB-202: cargo is not silent any more. Its row in the table is the sea cargo row (row 5:
      // [0,18,16,14,0,10,10,5,5] over columns 0-8), so a transport fires 5 at a submarine, 10 at
      // another transport and 18 at infantry ashore - numbers the table supplies, not a blanket
      // skip. It still does not survive the exchange (:427).
      const hit = { attacker, target, ...damageFor(attacker, target, combat) };
      if (!(Number(hit.base) > 0)) continue;
      // PB-347: the original refuses a shot whose shore-capped result is not positive
      // (`if (0 < (int)local_8)`, decompiled.c 7082-7093), so base > 0 alone is no longer enough.
      if (hit.shoreFire === true && !(Number(hit.amount) > 0)) continue;
      hits.push(hit);
    }

    const doomed = new Set();
    const log = [];

    for (const hit of hits) {
      const { attacker, target } = hit;
      // Cargo is lost on the first hit, whatever the numbers are.
      const amount = target.transport === true ? Math.max(hit.amount, ensureStrength(target, max)) : hit.amount;
      const result = applyDamage(target, amount, max);
      // PB-613: the move-point bill rides the landed shot. The ATTACKER always pays when its kind
      // is under 5 (raw byte, half for a tank); the TARGET pays through FUN_194c_03ba, which
      // returns before the move-point store when the hit kills it, and never writes for a kind >= 5.
      // PB-725: the bill is one call now, so the overrun arm in move.mjs pays the same price.
      billExchangeMove(attacker, target, hit.base, round, combat, !result.dead && target.transport !== true);
      // PB-202: the status line reads `shots` and nothing ever wrote it, so a resolved fight and a
      // dead one both said 0. Count the shot that landed, on the piece that fired it.
      attacker.shots = Number(attacker.shots || 0) + 1;
      // PB-211 (D-030): both members of the pair move their clock on the exchange. The next due
      // check for either of them - here or on another front - reads this stamp.
      stampPair(attacker, target, round);
      log.push({
        type: "shot",
        side: attacker.side,
        pieceId: attacker.id,
        target: target.id,
        // PB-208: the target's side rides the event. The log has to know whether the piece that
        // took the hit is the reader's own, because a killing hit removes it before the log is
        // built and the seat cannot then discover the side from the board.
        targetSide: target.side,
        // The log names both sides by noun, and the target may already be off the board when the
        // line is written, so the nouns ride the event rather than a post-hoc lookup (PB-202 AC3).
        attackerKind: kindOf(attacker),
        targetKind: kindOf(target),
        amount: Number(Number(amount).toFixed(2)),
        strength: result.after,
        flank: hit.flank,
        rear: hit.rear === true,
        entrenched: hit.entrenched,
        at: { x: target.x, y: target.y },
        round,
        note: SHOT_NOTE,
      });
      if (result.dead || target.transport === true) doomed.add(target.id);
    }

    // City militia: a defender standing on its own city, base, dock or capital is helped by the
    // militia, and each attacker pays once that round (p.10, p.23).
    //
    // PB-216: the militia is the CITY's producer, not a rider on an exchange. It used to walk
    // `hits`, so with the last defender gone there was no hit to hang on and the block never ran -
    // the manual's own case ("Do you see it take damage even after the enemy unit is destroyed?",
    // L246-247) was the one case the code could not express. It also looked the site up on the
    // ANCHOR cell only, so a defender bought on a footprint cell (D-026) got no militia even while
    // it was alive and fighting on its own city. Now every enemy piece standing inside the city
    // pays, on its own militia beat.
    if (combat.militiaDamage > 0) {
      const byCell = footprintCellIndex(match);
      const sites = byCell && Array.isArray(match.sites) ? match.sites : null;
      const paid = new Set();
      // The index carries a site's POSITION in the match's own list (see placement.mjs), so the
      // object - and its live owner - is always this room's.
      const siteOfCell = (piece) => {
        if (!byCell) return null;
        const at = byCell.get(Number(piece.y) * CELL_W + Number(piece.x));
        return at === undefined ? null : sites[at] || null;
      };
      const siteKey = (site) => (site.id === undefined || site.id === null
        ? Number(site.x) + "," + Number(site.y)
        : String(site.id));
      const pay = (piece, site) => {
        if (!piece || paid.has(piece.id) || doomed.has(piece.id)) return;
        // The beat is per piece per city: a piece that walks into a second city starts that
        // city's clock fresh, and a piece that leaves and comes back is a new occupation.
        const key = siteKey(site);
        // PB-355 (b2): an ARRIVAL beat, not a later pass. The caller on a completed move passes 0
        // for the terrain (194c:0f8a, decompiled.c 7721), and table[0] = 0 clears the pin store's
        // guard; the per-pass walk passes piece[0x836] instead (decompiled.c 4532). The port beats
        // per site per SHOT_EVERY_ROUNDS, so the first beat of an occupation is the arrival analog
        // and the stamps below are what a later beat reads.
        const firstBeatAtSite = piece.militiaSite !== key;
        const last = firstBeatAtSite ? -1 : Number(piece.militiaRound ?? -1);
        if (Number(round) - last < Number(combat.shotEveryRounds)) return;
        paid.add(piece.id);
        piece.militiaSite = key;
        piece.militiaRound = round;
        // PB-349 (D11): 9056-9077 is a two-value table, not one number - 2 on an ENEMY-owned site
        // and 20 on an UNOWNED one until the capture lands (docs/re/COMBAT.md s5 :228-231, live leg
        // docs/re/t009b/militia-2026-11-13.txt 100 -> 80). Both values are read from
        // measured.combat.militia through combatRules(); neither is a literal here.
        //
        // PB-356: and NEITHER is floored. 0x199a is the terrain table's 0xf4 byte (20, 0x80 set =
        // through the combat path), and 9089-9093's min(amount, strength-20) is on the 0x80-CLEAR
        // rows - the lake 3 and polar 5 attrition legs, which is why lake 22 -> 20 is still flat.
        // The shipped D11 floor made the unowned 20 unable to take a unit under 20; the original
        // kills with it, as the DOSBox unowned-site k7 leg read (25 -> 5 -> 0, slot cleared) and
        // Manual p.10 states ("can kill a weakened unit trying to capture a city").
        const neutral = site.owner === null || site.owner === undefined;
        ensureStrength(piece, max);
        const amount = neutral ? combat.militiaNeutralDamage : combat.militiaDamage;
        if (amount <= 0) return; // a zero-valued row: the beat happens, nothing more is taken
        const militia = applyDamage(piece, amount, max);
        // PB-349 (D12): the same routine takes the occupant's move points to -10 ("pinned against
        // the town", docs/re/COMBAT.md s5). The port has no move-point field; the shape it does
        // have for "stands until it is re-ordered" is `pinned`, which the step loop honours
        // (move.mjs advance) and the badges render, so the zeroing lands there instead of as a
        // second, parallel counter nothing else reads.
        //
        // PB-355 (b): and it is gated by kind. The 0xfff6 store sits inside `bVar1 < 7` (9061-9063),
        // so a sea hull (or cargo on one) takes the shot and keeps its mobility - Manual p.24. The
        // damage above is NOT gated: `local_4 = 0x82` is assigned before that test, and the unowned
        // branch's byte outside it, so a submarine still pays 2 or 20.
        //
        // PB-355 (b2): the store has a second guard - the ground under the occupant. militiaPinWrite
        // names all three outcomes; a skipped store does NOT clear a pin the arrival beat set, and a
        // "cleared" one (kind >= 7) does drop a stale flag.
        const pinWrite = militiaPinWrite(piece, { firstBeatAtSite, neutral, combat });
        if (pinWrite === "set") {
          piece.pinned = true;
          // PB-380 (PM 14603 (3)): the store at 9063 IS the pin - `*(u16*)(i*2+0x6fe) = 0xfff6`,
          // -10 move points. Write the meter, not just the status word, or removing the walk's
          // pin veto would have deleted the militia rule with it. The piece then stands exactly
          // while the additive refill (15f4:4797-4813) has not yet carried -10 back over the
          // terrain price, which is Manual p.22's "until enough time has passed".
          piece.meter = Number(combat.pinMovePoints);
        } else if (pinWrite === "cleared" && piece.pinned === true) {
          // A room saved before PB-355 can hold a sea piece the militia had pinned: the original
          // never pins one, so the stale flag is dropped at the same beat that would have set it.
          piece.pinned = false;
        }
        const pinned = pinWrite === "set";
        log.push({
          type: "shot",
          side: site.owner || null,
          pieceId: "militia:" + (site.id ?? site.name ?? "city"),
          target: piece.id,
          // PB-211 gate (f): the militia is a producer like any other, and the log/lexicon reads
          // these three fields, not a board lookup - the piece it shot may die this round.
          targetSide: piece.side,
          attackerKind: "militia",
          targetKind: kindOf(piece),
          amount,
          strength: militia.after,
          flank: false,
          entrenched: false,
          militia: true,
          // PB-349 (D12): the row says the beat also pinned the occupant, so a leg can assert the
          // refusal from the log instead of re-deriving it from the piece. PB-355 (b): false for a
          // sea hull, because the pin - not the shot - is the branch inside `bVar1 < 7`.
          pinned,
          at: { x: piece.x, y: piece.y },
          round,
          note: MILITIA_NOTE,
        });
        if (militia.dead) doomed.add(piece.id);
      };

      // (a) The occupation: every enemy piece standing inside the city, defender or not. This is
      // the manual's case, and it is the half the old `hits` walk could not express.
      // PB-349 (D11): an unowned site is a second case, not a skipped one - the squatter pays 20
      // until the capture lands, so the gate is "the piece does not own this site", not "the site
      // has an owner".
      for (let i = 0; byCell && i < pieces.length; i++) {
        const piece = pieces[i];
        const site = piece ? siteOfCell(piece) : null;
        if (!site || !MILITIA_SITES.has(String(site.kind))) continue;
        if (site.owner === piece.side) continue;
        pay(piece, site);
      }

      // (b) is GONE (PB-288, PM 9779 §4 ruling on difference (i)). That arm paid every attacker
      // that had traded shots with a defender standing on its own city, wherever the attacker
      // stood - one cell outside the footprint, or four. The original has no such branch:
      // FUN_1c0d_00b4 walks the pieces that are ON the site's cells. The militia now lands only on
      // an enemy piece standing on the site's cells, which is branch (a) above; a shooter outside
      // the footprint takes nothing back from the city. The per-pass-vs-every-2-rounds pacing
      // (difference (ii)) is untouched and stays D-017.
    }

    events.push(...log);
    if (log.length) match.foughtRound = round;

    // Removal after every pair has fired.
    if (doomed.size > 0) {
      for (const piece of match.pieces) {
        if (!doomed.has(piece.id)) continue;
        const attacker = hits.find((hit) => hit.target.id === piece.id);
        events.push({
          type: "destroyed",
          side: piece.side,
          pieceId: piece.id,
          // PB-208: the line read "lost a unit" for every loss because this event carried no kind;
          // the seat that just lost a submarine could not be told it was a submarine.
          kind: kindOf(piece),
          // PB-346: a drowned transport is the player's LAND piece. `kind` is "transport" (kindOf),
          // which is the hull a player never ordered; cargoKind is the unit they did order, so the
          // Log can tie the loss back to it (PB-342 Arm A: an infantry ordered to Nagoya read
          // "lost a transport" and nothing connected the two sentences).
          cargoKind: piece.transport === true ? piece.kind : null,
          by: attacker ? attacker.attacker.id : null,
          x: piece.x,
          y: piece.y,
          strength: 0,
          round,
          note: FIGHT_OVER_NOTE,
        });
      }
      match.pieces = match.pieces.filter((piece) => !doomed.has(piece.id));
      for (const piece of match.pieces) {
        if (piece.fighting && doomed.has(piece.fighting)) {
          piece.fighting = null;
          piece.fightRounds = 0;
        }
      }
    }
  }

  return events;
}

// Infantry digs in after `entrenchRounds` rounds of standing still without fighting (p.22: "an
// infantry that has not moved or fought"). Being attacked does not clear the state; only a move
// order does (move.mjs), which is why this never lowers a flag.
//
// T-016: the ground decides whether the state is available at all. DS:0x1996 bit 0x20 marks the
// dig-in terrains (plain, forest, mountain, oilfield, desert, jungle) and the config carries that
// list; a city, base, capital, lake, polar or wasteland cell carries no bit 0x20, so infantry
// standing there does not entrench. A tree with no board extract cannot name a terrain and is
// treated like open plain — the same fallback the walker uses — so a test without data still runs.
export function tickEntrench(match) {
  const events = [];
  if (!match || !Array.isArray(match.pieces)) return events;
  const combat = combatRules();
  if (combat.entrenchRounds <= 0) return events;
  const round = Number(match.round) || 0;
  for (const piece of match.pieces) {
    if (!piece || piece.kind !== "infantry" || piece.domain === "sea" || piece.transport === true) continue;
    const moving = Array.isArray(piece.path) && piece.path.length > 0;
    const fighting = piece.fighting !== null && piece.fighting !== undefined;
    if (moving || fighting) {
      piece.stillRounds = 0;
      continue;
    }
    const terrain = terrainIdAt(piece.x, piece.y);
    if (terrain !== null && terrain !== undefined && !digInIds().has(Number(terrainRowId(terrain)))) {
      piece.stillRounds = 0;
      continue;
    }
    piece.stillRounds = Number(piece.stillRounds || 0) + 1;
    if (piece.stillRounds >= combat.entrenchRounds && piece.entrenched !== true) {
      piece.entrenched = true;
      piece.dugRound = round;
      events.push({ type: "entrench", side: piece.side, pieceId: piece.id, x: piece.x, y: piece.y, round, note: ENTRENCH_NOTE });
    }
  }
  return events;
}
