// PB-771 node leg: the HOLD's observer condition, and the acquire score read as KIND tests.
//
// The card asks one question and builds nothing: is the port's held-target rule
// (`web/server/combat.mjs` `chooseTarget` / `computeTargets`) equal to the original's rule for a
// LAND observer, ties included?
//
// The original keeps the acquisition slot at `0xbde` under conditions this card's errata name
// (frodo 15735):
//   :7430  the slot is CLEARED every pass when the observer's kind nibble is 0-4 (land, air), so a
//          land observer ALWAYS re-acquires from scratch - it has no hold at all;
//   :7432-7436  for the sea kinds the slot survives, but the same lines clear it when the held
//          target is on the observer's OWN side;
//   :7447  a surviving held target defends its slot with its RAW squared distance as the bar, so a
//          candidate has to beat it STRICTLY (`local_c < local_a`, :7534) - a tie goes to the hold.
//
// The score lines themselves (:7536-7541) are a test on the KIND nibble, not on a range class:
// viewer kinds 7/8/9, candidate kinds 5-9, and the -2 narrowed to a submarine viewer against kinds
// 5/6. `acquireScore` is read here as that table, including the boundary that must NOT discount.
//
// Arms:
//   a  LAND observer, held target TIED with a lower-id rival at the same d2: the port takes the
//      FIRST candidate in scan order - the same answer a fresh acquire gives, and the exe's own
//      (:7430 clears a land observer's slot every pass). PB-772 flipped this arm from a pinned
//      divergence to an equality; the token is PB771-TIE-EQUALS.
//   b  LAND observer, a STRICTLY closer rival: the port switches. That is the always-re-acquire
//      answer on every non-tie, so land observers agree with the original except on ties.
//   c  LAND observer whose held id is now on its OWN side: the hold cannot fire (the port never
//      scans a friendly piece, which is the clearing :7432-7436 describes) and the fresh best wins.
//   d  SEA observer (kind 8) tied: the port holds, which IS the original's rule for kinds 5-9.
//   e  picker parity: `chooseTarget` and `computeTargets` return the same id on (a) and (d).
//   f  the bias as kind tests: carrier/cruiser vs cargo -1, submarine vs cargo -2, submarine vs a
//      hull -1, a sea viewer against a LAND kind -0, and a cargo viewer against a hull -0.
import { combatRules } from "../../server/rules.mjs";
import { acquireScore, chooseTarget, computeTargets, engageRange2 } from "../../server/combat.mjs";

export const name = "pb771_hold_tie";

const land = (id, side, kind, x, y, extra = {}) => ({
  id, side, kind, x, y, path: [], pace: 1, facing: null, fighting: null,
  strength: 99, maxStrength: 100, credit: 0, transport: false, ...extra,
});
const sea = (id, side, kind, x, y, extra = {}) => land(id, side, kind, x, y, { domain: "sea", ...extra });
const cargo = (id, side, x, y) => land(id, side, "infantry", x, y, { transport: true });

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb771: " + message);
  };
  const block = combatRules();

  // ---- A. LAND observer, tie -> the port keeps the held target (the named divergence) ----------
  // Two infantry at d2 = 5 from a tank (class 0 row 0 allows 5), so neither is nearer. The rival
  // sits FIRST in the pieces array and carries the lower id, which is the candidate a fresh scan
  // takes. The exe has no land hold (:7430 clears the slot every pass), so it re-acquires and takes
  // that same rival; the port keeps the held one. PB771-TIE-DIVERGES.
  const tieAt = { tank: { x: 50, y: 50 }, rival: { x: 51, y: 52 }, held: { x: 52, y: 51 } };
  const tank = land("blue:tank:771a", "blue", "tank", tieAt.tank.x, tieAt.tank.y);
  const rival = land("red:aa", "red", "infantry", tieAt.rival.x, tieAt.rival.y);
  const heldFoe = land("red:zz", "red", "infantry", tieAt.held.x, tieAt.held.y);
  {
    const table = [tank, rival, heldFoe];
    const d2Rival = 5;
    const d2Held = 5;
    expect(engageRange2(tank, rival, block) >= d2Rival, "(a) the fixture's rival is out of the tank's reach");
    expect(engageRange2(tank, heldFoe, block) >= d2Held, "(a) the fixture's held target is out of reach");
    tank.fighting = null;
    const fresh = chooseTarget(tank, table, block);
    expect(fresh && fresh.id === rival.id, "(a) a fresh land pick is " + (fresh && fresh.id) +
      ", not the first-tier lowest id - the fixture no longer sets up the tie");
    tank.fighting = heldFoe.id;
    const picked = chooseTarget(tank, table, block);
    expect(picked && picked.id === rival.id, "(a) PB771-TIE-EQUALS: a land observer's tied held target " +
      "must LOSE the slot to the first candidate in scan order (:7430 clears a land slot every pass); " +
      "the pick was " + (picked && picked.id) + ", expected " + rival.id + ". A red here means the " +
      "kinds-5-9 hold leaked back into a land observer.");
    tank.fighting = null;
  }

  // ---- B. LAND observer, a strictly closer rival displaces the hold ---------------------------
  {
    const closeRival = land("red:bb", "red", "infantry", tieAt.tank.x + 1, tieAt.tank.y + 1); // d2 = 2
    const farHeld = land("red:yy", "red", "infantry", tieAt.tank.x + 2, tieAt.tank.y + 1);   // d2 = 5
    const table = [tank, closeRival, farHeld];
    tank.fighting = farHeld.id;
    const picked = chooseTarget(tank, table, block);
    expect(picked && picked.id === closeRival.id, "(b) a closer rival did not displace the land hold: " +
      "the pick was " + (picked && picked.id) + ", not " + closeRival.id +
      " - land observers agree with the original on every non-tie");
    tank.fighting = null;
  }

  // ---- C. LAND observer whose held id is now friendly: the hold is cleared --------------------
  // :7432-7436 clears the slot when the held target is on the observer's own side. The port never
  // scans a friendly piece, so the held slot cannot fire at all - the same outcome by construction.
  {
    const friend = land("blue:inf:771c", "blue", "infantry", tieAt.tank.x + 1, tieAt.tank.y + 1);
    const foe = land("red:cc", "red", "infantry", tieAt.tank.x + 1, tieAt.tank.y + 2);      // d2 = 5
    const table = [tank, friend, foe];
    tank.fighting = friend.id;
    const picked = chooseTarget(tank, table, block);
    expect(picked && picked.id === foe.id, "(c) a held id on the observer's own side did not fall " +
      "back to the enemy candidate: the pick was " + (picked && picked.id) + ", not " + foe.id +
      " (:7432-7436 clears that slot)");
    tank.fighting = null;
  }

  // ---- D. SEA observer, tie -> the hold stands (this IS the original's rule for kinds 5-9) -----
  // A cruiser (class 3, row 0-3 = 10 against land targets) with two infantry at d2 = 10.
  {
    const cru = sea("blue:cruiser:771d", "blue", "cruiser", 50, 50);
    const first = land("red:dd", "red", "infantry", 53, 51);   // d2 = 10
    const kept = land("red:ee", "red", "infantry", 51, 53);    // d2 = 10
    const table = [cru, first, kept];
    expect(engageRange2(cru, first, block) >= 10, "(d) the fixture's sea reach is short of 10");
    cru.fighting = kept.id;
    const picked = chooseTarget(cru, table, block);
    expect(picked && picked.id === kept.id, "(d) a sea observer's tied held target lost the slot: the " +
      "pick was " + (picked && picked.id) + " - :7447 keeps the raw distance as the bar and :7534 " +
      "needs a STRICT win, so a tie is the hold");
    cru.fighting = null;
  }

  // ---- E. picker parity: the readable and the numeric pass answer the same id ------------------
  {
    const cru = sea("blue:cruiser:771e", "blue", "cruiser", 50, 50);
    const first = land("red:dd", "red", "infantry", 53, 51);
    const kept = land("red:ee", "red", "infantry", 51, 53);
    cru.fighting = kept.id;
    const seaReadable = chooseTarget(cru, [cru, first, kept], block);
    const seaNumeric = computeTargets([cru, first, kept])[0];
    expect(seaReadable && seaNumeric && seaReadable.id === seaNumeric.id,
      "(e) the sea tie disagrees between the pickers: " + (seaReadable && seaReadable.id) + " vs " +
      (seaNumeric && seaNumeric.id));
    cru.fighting = null;
    // The same pair on the LAND fixture: `resolve()` walks the numeric pass, so a land hold that
    // only the readable picker carried would never reach the board.
    const tankE = land("blue:tank:771e", "blue", "tank", tieAt.tank.x, tieAt.tank.y);
    const rivalE = land("red:aa", "red", "infantry", tieAt.rival.x, tieAt.rival.y);
    const heldE = land("red:zz", "red", "infantry", tieAt.held.x, tieAt.held.y);
    tankE.fighting = heldE.id;
    const landPick = chooseTarget(tankE, [tankE, rivalE, heldE], block);
    const landNumeric = computeTargets([tankE, rivalE, heldE])[0];
    expect(landPick && landNumeric && landPick.id === landNumeric.id,
      "(e) the land tie disagrees between the pickers: " + (landPick && landPick.id) + " vs " +
      (landNumeric && landNumeric.id));
    expect(landPick && landPick.id === rivalE.id, "(e) the land tie's parity arm no longer reproduces " +
      "the fresh-scan answer: the pick was " + (landPick && landPick.id) + ", expected " + rivalE.id);
  }

  // ---- F. the bias is a KIND test, not a range class -------------------------------------------
  // Every row below is one line of :7536-7541. The last two are the controls: a sea viewer against
  // a LAND kind (1) is not "> 4", and a cargo viewer (kind 5 in the exe) is not "> 6", so neither
  // discounts - nothing about the range matrix enters any of these.
  {
    const at = (viewer, target, d2, want, token) => {
      const got = acquireScore(viewer, target, d2, block);
      expect(got === want, "(f) " + token + ": acquireScore(" + viewer.kind +
        (target.transport ? " vs cargo" : " vs " + target.kind) + ", d2=" + d2 + ") = " + got +
        ", expected " + want);
    };
    at(land("x", "blue", "carrier", 0, 0), cargo("y", "red", 1, 0), 9, 8, "kind 9 vs cargo -1");
    at(sea("x", "blue", "cruiser", 0, 0), cargo("y", "red", 1, 0), 9, 8, "kind 8 vs cargo -1");
    at(sea("x", "blue", "submarine", 0, 0), cargo("y", "red", 1, 0), 9, 7, "kind 7 vs cargo -2");
    at(sea("x", "blue", "submarine", 0, 0), sea("y", "red", "cruiser", 1, 0), 9, 8,
      "kind 7 vs hull 8 -1 (the -2 is cargo-only)");
    at(land("x", "blue", "carrier", 0, 0), land("y", "red", "infantry", 1, 0), 9, 9,
      "kind 9 vs land kind 1 -0 (candidate is not > 4)");
    at(cargo("x", "blue", 0, 0), sea("y", "red", "cruiser", 1, 0), 9, 9,
      "cargo viewer kind 5 vs hull -0 (viewer is not > 6)");
  }
}
