// PB-767 node leg: the original's ACQUIRE score - a sea viewer discounts a sea/cargo candidate
// before that candidate becomes the bar later pieces have to beat.
//
// The read (decompiled.c md5 547f99f9, FUN_194c_0832 @ 194c:0832, :7395-7549):
//
//   7426  local_22 = byte[viewer + 0x906] & 0xf      ; the VIEWER's kind
//   7488  local_1a = byte[candidate + 0x906] & 0xf   ; the CANDIDATE's kind
//   7517  local_c  = FUN_188b_0216(...)              ; the candidate's squared distance
//   7519  if (local_c <= local_10)                   ; inside the viewer's own contact range
//   7532  local_6  = matrix[class(viewer)][class(candidate)]
//   7534  if ((local_c <= local_6) && (local_c < local_a)) {
//   7535    uVar1 = local_c;
//   7536    if ((6 < local_22) &&                                  ; sea viewer: 7 sub, 8 cruiser, 9 carrier
//   7537       (((4 < local_1a && (uVar1 = local_c - 1, local_22 == 7)) && (local_1a < 7))))
//   7538      uVar1 = local_c - 2;                                ; a submarine against cargo (kinds 5/6)
//   7540    local_c = uVar1;  local_a = local_c;                  ; the SCORE is the next bar
//   7541    local_26 = local_1e;
//   }
//
// Two properties the port must keep, both readable in that span:
//   * the RANGE test is on the raw distance against the matrix cell (`local_c <= local_6`), so no
//     pairing gains reach from the discount;
//   * the GATE for the next candidate is that candidate's raw distance against the running score
//     (`local_c < local_a`), so a discount raises the bar for whoever is scanned after it and can
//     never admit a farther candidate. The held target feeds the bar with its RAW distance (:7447
//     stores it unbiased; :7456 only turns the viewer).
//
// Arms:
//   A  -2: submarine viewer, cargo at d2=4 then an enemy submarine at d2=2 -> the CARGO is kept
//      (bar 2). A rule with only -1 leaves bar 3 and the nearer boat takes the slot.
//   B  -1: cruiser viewer, cargo at d2=5 then a cruiser at d2=4 -> the CARGO is kept (bar 4). No
//      discount at all leaves bar 5 and the nearer cruiser takes the slot.
//   C  no-bias control: a LAND viewer keeps nearest-first - the land tank at d2=1 beats the cargo at
//      d2=2. A rule that discounts for every viewer picks the cargo here.
//   D  the score table itself, one assertion per boundary of :7536-7538.
//   E  the range matrix is untouched: the six squared thresholds are the measured values, a
//      submarine still never acquires land, and a cargo outside the sub's 5 does not become a
//      target because the discount would score it 4.
//   F  the room-wide numeric pass (computeTargets, the path resolve() uses) picks the same piece as
//      the readable chooseTarget on arms A and B.
//   G  a held target defends its slot with its RAW distance (:7447), not with its discounted score.
import { chooseTarget, computeTargets, engageRange2, acquireScore } from "../../server/combat.mjs";

export const name = "pb767_acquire_bias";

const SEA = new Set(["submarine", "cruiser", "carrier"]);

function piece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, kind, x, y, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    strength: 100, maxStrength: 100, credit: 0, transport: false,
    domain: SEA.has(kind) ? "sea" : "land", ...extra,
  };
}

// A loaded transport: the port keeps the land hull in `kind` and folds it to the sea cargo code
// (PB-202). `transport: true` is what makes it kind 5/6 in the original's nibble.
function cargo(id, side, kind, x, y, extra = {}) {
  return piece(id, side, kind, x, y, { transport: true, domain: "sea", ...extra });
}

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb767: " + message);
  };
  const idOf = (p) => (p ? String(p.id) : "none");
  const at = (x, y) => ({ x, y });

  // ---- A. the -2: a submarine viewer keeps its cargo against a nearer boat --------------------
  {
    const sub = piece("blue:sub:767a", "blue", "submarine", 50, 50);
    const hold = cargo("red:cargo:767a", "red", "tank", 52, 50);      // d2 = 4
    const boat = piece("red:sub:767a", "red", "submarine", 51, 51);   // d2 = 2
    const pieces = [sub, hold, boat];
    const pick = chooseTarget(sub, pieces);
    expect(idOf(pick) === String(hold.id),
      "(a) a submarine at a cargo d2=4 held it against a boat at d2=2 only under the -1 rule; " +
      "the exe's -2 keeps the cargo. pick=" + idOf(pick));
    // The gate is the raw distance against the running bar, so SLOT ORDER decides who gets the
    // discount: a boat scanned first sets bar 1 and the cargo's raw 4 cannot beat it. Both readings
    // come from the same three lines, so the fixture below is the card's order-dependence in one
    // assertion, not a second rule.
    const reversed = chooseTarget(sub, [sub, boat, hold]);
    expect(idOf(reversed) === String(boat.id),
      "(a) with the boat in the first slot the exe keeps the boat (:7541 makes the winner's score " +
      "the bar): pick=" + idOf(reversed));
  }

  // ---- B. the -1: a cruiser keeps its cargo against a nearer cruiser --------------------------
  {
    const cruiser = piece("blue:cruiser:767b", "blue", "cruiser", 50, 50);
    const hold = cargo("red:cargo:767b", "red", "tank", 52, 51);        // d2 = 5
    const foe = piece("red:cruiser:767b", "red", "cruiser", 52, 50);    // d2 = 4
    const pick = chooseTarget(cruiser, [cruiser, hold, foe]);
    expect(idOf(pick) === String(hold.id),
      "(b) a cruiser at a cargo d2=5 was displaced by a cruiser at d2=4; :7536's -1 makes the " +
      "cargo's score 4 and d2=4 does not beat it. pick=" + idOf(pick));
  }

  // ---- C. no-bias control: a LAND viewer is nearest-first ------------------------------------
  {
    const tank = piece("blue:tank:767c", "blue", "tank", 50, 50);
    const hold = cargo("red:cargo:767c", "red", "tank", 51, 51);        // d2 = 2
    const foe = piece("red:tank:767c", "red", "tank", 51, 50);          // d2 = 1
    const pick = chooseTarget(tank, [tank, hold, foe]);
    expect(idOf(pick) === String(foe.id),
      "(c) a land viewer was discounted: the cargo at d2=2 held the slot against a tank at d2=1. " +
      ":7536 gates the discount on the VIEWER's kind being 7/8/9. pick=" + idOf(pick));
  }

  // ---- D. the score table, one assertion per boundary of :7536-7538 ---------------------------
  {
    const sub = piece("b:sub", "blue", "submarine", 0, 0);
    const cruiser = piece("b:cruiser", "blue", "cruiser", 0, 0);
    const carrier = piece("b:carrier", "blue", "carrier", 0, 0);
    const tank = piece("b:tank", "blue", "tank", 0, 0);
    const boat = cargo("b:cargo", "blue", "infantry", 0, 0);           // kind 5
    const rSub = piece("r:sub", "red", "submarine", 0, 0);
    const rCruiser = piece("r:cruiser", "red", "cruiser", 0, 0);
    const rInf = piece("r:inf", "red", "infantry", 0, 0);

    expect(acquireScore(sub, boat, 5) === 3, "(d) a submarine against kind-5 cargo at d2=5 scored " +
      acquireScore(sub, boat, 5) + ", not 3 (-2)");
    expect(acquireScore(sub, rSub, 5) === 4, "(d) a submarine against a submarine at d2=5 scored " +
      acquireScore(sub, rSub, 5) + ", not 4 (the -2 needs a cargo COLUMN, kinds 5/6)");
    expect(acquireScore(cruiser, rCruiser, 6) === 5, "(d) a cruiser against a cruiser at d2=6 scored " +
      acquireScore(cruiser, rCruiser, 6) + ", not 5 (-1)");
    expect(acquireScore(carrier, boat, 9) === 8, "(d) a carrier against cargo at d2=9 scored " +
      acquireScore(carrier, boat, 9) + ", not 8 (-1)");
    expect(acquireScore(cruiser, tank, 6) === 6, "(d) a cruiser against a LAND tank at d2=6 scored " +
      acquireScore(cruiser, tank, 6) + "; :7537 needs the candidate's kind > 4");
    expect(acquireScore(tank, boat, 6) === 6, "(d) a land viewer's cargo candidate at d2=6 scored " +
      acquireScore(tank, boat, 6) + "; :7536 needs the viewer's kind > 6");
    expect(acquireScore(boat, boat, 6) === 6, "(d) a TRANSPORT viewer (kind 5/6) scored its own " +
      "cargo candidate " + acquireScore(boat, boat, 6) + " at d2=6 - a transport is not > 6");
    expect(acquireScore(sub, rInf, 4) === 4, "(d) a submarine's land candidate at d2=4 scored " +
      acquireScore(sub, rInf, 4) + ", not 4");
  }

  // ---- E. the range matrix is untouched -------------------------------------------------------
  {
    const sub = piece("e:sub", "blue", "submarine", 0, 0);
    const cruiser = piece("e:cruiser", "blue", "cruiser", 0, 0);
    const carrier = piece("e:carrier", "blue", "carrier", 0, 0);
    const tank = piece("e:tank", "blue", "tank", 0, 0);
    const boat = cargo("e:cargo", "blue", "tank", 0, 0);               // kind 6
    const rTank = piece("e:r:tank", "red", "tank", 0, 0);
    const rows = [
      [sub, rTank, 0, "a submarine still never acquires land"],
      [sub, boat, 5, "a submarine's cargo threshold is still d2=5"],
      [cruiser, carrier, 10, "a cruiser's carrier threshold is still d2=10"],
      [carrier, rTank, 17, "a carrier's land threshold is still d2=17"],
      [tank, sub, 2, "a land viewer's submarine threshold is still d2=2"],
      [boat, cruiser, 2, "a transport (cargo class) still reads d2=2 against a cruiser"],
    ];
    for (const [viewer, target, want, why] of rows) {
      const got = engageRange2(viewer, target);
      expect(got === want, "(e) " + why + ": engageRange2 read " + got + ", not " + want);
    }
    // The discount cannot pull a cargo inside the sub's 5: at d2=10 the pair still never engages,
    // even though acquireScore would score that candidate 8.
    const viewer = piece("e:viewer", "blue", "submarine", 50, 50);
    const outside = cargo("e:outside", "red", "tank", 53, 51);         // d2 = 9+1 = 10
    expect(engageRange2(viewer, outside) === 5, "(e) the out-of-range fixture is not out of range");
    expect(chooseTarget(viewer, [viewer, outside]) === null,
      "(e) a submarine acquired a cargo at d2=10, outside the matrix's 5 - the discount widened " +
      "who can engage");
    expect(acquireScore(viewer, outside, 10) === 8, "(e) acquireScore did not discount the d2=10 " +
      "candidate (the fixture proves nothing): " + acquireScore(viewer, outside, 10));
  }

  // ---- F. the room-wide pass agrees with the readable picker ---------------------------------
  {
    const sub = piece("blue:sub:767f", "blue", "submarine", 50, 50);
    const hold = cargo("red:cargo:767f", "red", "tank", 52, 50);
    const boat = piece("red:sub:767f", "red", "submarine", 51, 51);
    const room = [sub, hold, boat];
    const targets = computeTargets(room);
    expect(idOf(targets[0]) === idOf(chooseTarget(sub, room)),
      "(f) computeTargets and chooseTarget disagree on arm A: the room pass reads " + idOf(targets[0]) +
      " and the readable picker reads " + idOf(chooseTarget(sub, room)));

    const cruiser = piece("blue:cruiser:767f2", "blue", "cruiser", 50, 50);
    const hold2 = cargo("red:cargo:767f2", "red", "tank", 52, 51);
    const foe2 = piece("red:cruiser:767f2", "red", "cruiser", 52, 50);
    const room2 = [cruiser, hold2, foe2];
    const targets2 = computeTargets(room2);
    expect(idOf(targets2[0]) === idOf(chooseTarget(cruiser, room2)),
      "(f) computeTargets and chooseTarget disagree on arm B: " + idOf(targets2[0]) + " vs " +
      idOf(chooseTarget(cruiser, room2)));

    const tank = piece("blue:tank:767f3", "blue", "tank", 50, 50);
    const hold3 = cargo("red:cargo:767f3", "red", "tank", 51, 51);
    const foe3 = piece("red:tank:767f3", "red", "tank", 51, 50);
    const room3 = [tank, hold3, foe3];
    const targets3 = computeTargets(room3);
    expect(idOf(targets3[0]) === idOf(chooseTarget(tank, room3)),
      "(f) computeTargets and chooseTarget disagree on the no-bias control: " + idOf(targets3[0]) +
      " vs " + idOf(chooseTarget(tank, room3)));
  }

  // ---- G. a held target defends its slot with its RAW distance --------------------------------
  {
    // The rival is scanned first (d2=4 -> bar 3) and the held cargo is scanned second (d2=5). The
    // original keeps the rival: :7447 put the held piece's raw 5 in `local_a`, and 5 does not beat 3.
    const watcher = piece("blue:sub:767g", "blue", "submarine", 50, 50, { fighting: "red:cargo:767g" });
    const nearer = piece("red:sub:767ga", "red", "submarine", 52, 50);    // d2 = 4
    const farHeld = cargo("red:cargo:767g", "red", "tank", 52, 51);       // d2 = 5, held
    const pick = chooseTarget(watcher, [watcher, nearer, farHeld]);
    expect(idOf(pick) === String(nearer.id),
      "(g) a held cargo at d2=5 kept its slot against a boat at d2=4; the held target's bar is its " +
      "RAW distance (:7447), not its discounted score. pick=" + idOf(pick));

    // And the other side of the same rule: a held target that is still the closest keeps it.
    const keeper = piece("blue:sub:767g2", "blue", "submarine", 50, 50, { fighting: "red:cargo:767g2" });
    const keptCargo = cargo("red:cargo:767g2", "red", "tank", 52, 50);    // d2 = 4, held
    const later = piece("red:sub:767g2b", "red", "submarine", 53, 51);    // d2 = 10, out of reach
    const pick2 = chooseTarget(keeper, [keeper, later, keptCargo]);
    expect(idOf(pick2) === String(keptCargo.id),
      "(g) the held cargo at d2=4 lost its slot to an out-of-reach boat: " + idOf(pick2));
  }

  // ---- H. the tie keeps the incumbent, whatever the names (PB-767b) ---------------------------
  // :7534 is `local_c < local_a` and nothing else. When a discounted incumbent's SCORE equals the
  // next candidate's RAW distance the candidate does not displace it, so the answer follows slot
  // order - the incumbent is scanned first here - and NOT the id strings. Both namings are graded,
  // because the defect PB-767 shipped was invisible until the two ids were swapped.
  {
    const arms = [
      {
        token: "(h) sub viewer, cargo d2=4 (score 2) vs boat d2=2",
        viewer: () => piece("blue:sub:767h", "blue", "submarine", 50, 50),
        cargoAt: [52, 50], otherAt: [51, 51], otherKind: "submarine",
      },
      {
        token: "(h) cruiser viewer, cargo d2=5 (score 4) vs cruiser d2=4",
        viewer: () => piece("blue:cruiser:767h2", "blue", "cruiser", 50, 50),
        cargoAt: [52, 51], otherAt: [52, 50], otherKind: "cruiser",
      },
    ];
    for (const arm of arms) {
      for (const flip of [false, true]) {
        const viewer = arm.viewer();
        const cargoId = flip ? "red:z:cargo:767h" : "red:a:cargo:767h";
        const otherId = flip ? "red:a:other:767h" : "red:z:other:767h";
        const held = cargo(cargoId, "red", "tank", arm.cargoAt[0], arm.cargoAt[1]);
        const rival = piece(otherId, "red", arm.otherKind, arm.otherAt[0], arm.otherAt[1]);
        // The incumbent is scanned first in BOTH namings: only the ids move.
        const room = [viewer, held, rival];
        const pick = chooseTarget(viewer, room);
        const roomPick = computeTargets(room)[0];
        expect(idOf(pick) === String(held.id), arm.token + " (" + (flip ? "cargo sorts last" :
          "cargo sorts first") + "): the id string decided the slot - pick=" + idOf(pick) +
          ", the incumbent cargo is " + held.id + ". :7534 is a strict `local_c < local_a`, so on " +
          "equality the earlier slot keeps the target.");
        expect(idOf(roomPick) === idOf(pick), arm.token + " (" + (flip ? "cargo sorts last" :
          "cargo sorts first") + "): the room pass disagrees with the readable picker: " +
          idOf(roomPick) + " vs " + idOf(pick));
      }
    }
  }
}
