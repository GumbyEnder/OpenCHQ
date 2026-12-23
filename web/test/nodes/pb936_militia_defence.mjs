// PB-936 pin: the city militia's UNOWNED-SITE leg. pb286/pb288/pb216 grade the militia on an
// ENEMY-owned city (the 2-damage occupancy beat, its cadence, its reach, and the removed
// exchange-rider arm). Nobody grades the SECOND value of the militia table: a squatter on an
// unowned site pays 20 until the capture lands, the 20 can kill a weakened unit outright, an
// unowned site pins nobody, and the log still attributes the beat to the city.
//
// RE answer (decompiled.c FUN_1c0d_00b4 @ 1c0d:00b4, militia block 9054-9081; the two-value table
// is PB-349 D11, docs/re/COMBAT.md s5 :228-231):
//
//   9058  if the site carries an owner (byte[site+0x1102] & 0xc0):
//   9060    owned-site branch  -> 0x82: bit 0x80 set, low five bits = 2 damage (enemy-owned).
//   9072    else (UNOWNED)     -> local_4 = byte[0x199a] = 0xf4 = 20 per pass until capture lands.
//   9083-9107 damage applied to THIS piece; the unowned 20 is NOT floored (PB-356): 9089-9093's
//             min(amount, strength-20) sits on the 0x80-CLEAR attrition rows, so the unowned leg
//             kills with the full 20 - the DOSBox unowned-site k7 leg read 25 -> 5 -> 0, slot
//             cleared, and Manual p.10 says the militia "can kill a weakened unit trying to
//             capture a city".
//   9061-63 the 0xfff6 pin store (-10 move points, PB-349 D12) sits inside `bVar1 < 7`, AND
//             PB-357: 9075 writes the refill byte 0x14 (20) at an unowned site, NOT the 0xfff6
//             pin - so an unowned site pins NOBODY, land included. The port mirrors this:
//             militiaPinWrite returns null on the neutral branch (combat.mjs:105).
//
// So the unowned-site militia is: 20 damage (not 2), unfloored (it kills), no pin, and the same
// log producer as the owned beat. What fails if this leg is removed or flattened:
//   - the neutral amount reads the owned 2      -> the squatter survives a 20 it should pay (arm a)
//                                                and a 20-strength unit is not killed (arm b)
//   - the kill never dooms                       -> a dead unit stands on the board, no destroyed
//                                                   row, the slot is not cleared (arm b)
//   - the neutral branch pins                    -> a squatter is "pinned against the town" at an
//                                                   unowned site the original never pins (arm c)
//   - the log misattributes the producer         -> the seat cannot tell the city's shot from a
//                                                   unit's (arm d)
//
// Nothing here is port-only arithmetic: the amounts, the kill, the pin veto and the attribution are
// all RE-bound (the two-value table, the k7 leg, 9061-63/9075). The fixture's round (5) and the
// Berlin footprint cells are scaffold, not claims - a different board would beat on a different
// round, exactly as PB-935 noted for its absolutes. Every claim above is RE-bound, so this pin
// mints no port-only or unverified ledger mark of its own.

import { resolve, MILITIA_NOTE } from "../../server/combat.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb936_militia_defence";

// Berlin's measured D-026 footprint (web/data/footprints.json id 11: 160..162 x 29..31), with the
// ownership CLEARED to model the unowned-site case. The anchor is (161,30); the INSIDE cell
// (160,30) is the same one pb288's positive half grades, so the footprint lookup is proven.
const NEUTRAL_CITY = { id: 11, kind: "city", owner: null, name: "Berlin", x: 161, y: 30 };
const INSIDE = { x: 160, y: 30 };

function unit(id, side, kind, x, y, extra = {}) {
  const max = Number(combatRules().maxStrength);
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: max, maxStrength: max, ...extra,
  };
}

function matchOf(pieces, extra = {}) {
  return {
    era: "1986", round: 5, clock: "running", pieces, sites: [{ ...NEUTRAL_CITY }],
    capitals: {}, sides: { blue: {}, red: {} }, foughtRound: -1, over: false, winner: null, ...extra,
  };
}

const militiaShots = (events) => (Array.isArray(events) ? events : []).filter((e) => e && e.militia === true);

// arm a: the squatter on an UNOWNED site pays the unowned value (20), not the owned value (2).
function armA(fail, neutralDmg, ownedDmg) {
  const squatter = unit("blue:inf:936a", "blue", "infantry", INSIDE.x, INSIDE.y);
  const match = matchOf([squatter]);
  const shots = militiaShots(resolve(match) || []).filter((e) => e.target === squatter.id);
  if (shots.length !== 1) {
    fail("pb936 arm a: the squatter on the unowned site drew " + shots.length + " militia events, expected exactly 1");
    return;
  }
  const amount = Number(shots[0].amount);
  if (amount !== neutralDmg) {
    fail("pb936 arm a: the unowned-site militia amount is " + shots[0].amount + ", not " + neutralDmg
      + " - the two-value table collapsed onto the owned " + ownedDmg);
  }
}

// arm b: the unowned 20 is unfloored, so it KILLS a weakened unit - the dead unit leaves the board
// and a destroyed row reads in its place (the DOSBox k7 leg: 25 -> 5 -> 0, slot cleared).
function armB(fail, neutralDmg) {
  const victim = unit("blue:inf:936b", "blue", "infantry", INSIDE.x, INSIDE.y, { strength: neutralDmg });
  const match = matchOf([victim]);
  const events = resolve(match) || [];
  const destroyed = events.filter((e) => e && e.type === "destroyed" && e.pieceId === victim.id);
  const onBoard = match.pieces.some((p) => p && p.id === victim.id);
  if (destroyed.length !== 1) {
    fail("pb936 arm b: the " + neutralDmg + "-strength squatter killed by the unowned militia drew "
      + destroyed.length + " destroyed rows, expected exactly 1");
    return;
  }
  if (Number(destroyed[0].strength) !== 0) {
    fail("pb936 arm b: the militia kill's destroyed row reads strength " + destroyed[0].strength + ", not 0");
  }
  if (onBoard) {
    fail("pb936 arm b: the unit the militia killed is still standing on the board - the slot was not cleared");
  }
}

// arm c: an unowned site pins NOBODY (PB-357: 9075 writes the refill, not the 0xfff6 pin). The
// squatter is shot this beat and keeps its mobility - the beat must fire, so this grades "shot but
// not pinned", not "no beat so no pin".
function armC(fail) {
  const occupant = unit("blue:inf:936c", "blue", "infantry", INSIDE.x, INSIDE.y);
  const match = matchOf([occupant]);
  const shots = militiaShots(resolve(match) || []).filter((e) => e.target === occupant.id);
  if (shots.length !== 1) {
    fail("pb936 arm c: the squatter on the unowned site drew " + shots.length + " militia events, expected exactly 1 (the pin veto is only meaningful if the beat fired)");
    return;
  }
  if (occupant.pinned === true) {
    fail("pb936 arm c: the militia pinned a squatter on an UNOWNED site - the original writes the refill byte at 9075, not the 0xfff6 pin store");
  }
}

// arm d: the beat is still the CITY's producer in the log - attackerKind "militia", the site's own
// pieceId, the militia note, the target's side. The seat reads these three fields, not a board
// lookup (PB-211 gate f), and the piece may die this round.
function armD(fail) {
  const scribe = unit("blue:inf:936d", "blue", "infantry", INSIDE.x, INSIDE.y);
  const match = matchOf([scribe]);
  const shots = militiaShots(resolve(match) || []).filter((e) => e.target === scribe.id);
  if (shots.length !== 1) {
    fail("pb936 arm d: the squatter on the unowned site drew " + shots.length + " militia events, expected exactly 1");
    return;
  }
  const e = shots[0];
  const bad = [];
  if (e.attackerKind !== "militia") bad.push("attackerKind=" + JSON.stringify(e.attackerKind));
  if (e.pieceId !== "militia:" + NEUTRAL_CITY.id) bad.push("pieceId=" + JSON.stringify(e.pieceId));
  if (e.note !== MILITIA_NOTE) bad.push("note=" + JSON.stringify(e.note));
  if (e.targetSide !== "blue") bad.push("targetSide=" + JSON.stringify(e.targetSide));
  if (e.militia !== true) bad.push("militia=" + JSON.stringify(e.militia));
  if (bad.length) fail("pb936 arm d: the militia log row misattributes the city's shot: " + bad.join(", "));
}

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = combatRules();
  const neutralDmg = Number(cfg.militiaNeutralDamage);
  const ownedDmg = Number(cfg.militiaDamage);
  if (!(neutralDmg > 0)) {
    fail("pb936 PRECONDITION: militiaNeutralDamage is " + cfg.militiaNeutralDamage + "; the pin needs a live unowned-site militia");
    return;
  }
  if (neutralDmg === ownedDmg) {
    fail("pb936 PRECONDITION: militiaNeutralDamage (" + neutralDmg + ") equals militiaDamage (" + ownedDmg + "); the two-value table is collapsed and arms a/b cannot grade");
    return;
  }
  armA(fail, neutralDmg, ownedDmg);
  armB(fail, neutralDmg);
  armC(fail);
  armD(fail);
}