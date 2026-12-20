// pb868_land_combat_guard — the land combat rules of Manual p.21-23 on the rows the combat pins
// have not yet covered: who the exchange chooses, when the pin fires and how it leaves, and what
// entrenchment does NOT do to the entrenched side's own shots. PB-868, tests-only.
//
// ALREADY PINNED, cited not re-armed:
//   * cadence: combat_rules AC2 (shots on r, r+2, r+4 - "shots did not land on r, r+2, r+4"),
//     pb441_combat (first exchange round 1, one shot per side), pb211_pair_beat (the per-PAIR
//     clock, "once every other round", D-030). The product's every-other-round cadence against
//     the original's every-pass-in-contact is a labeled DELIBERATE DEVIATION (D-017) on
//     config.combat.shotEveryRounds; docs/re/COMBAT.md s2 is the RE citation.
//   * retarget / hold: combat_rules AC4 ("a closer enemy did not become the target"),
//     pb771_hold_tie (the land observer re-acquires; ties).
//   * support: combat_rules AC3 (the second attacker damages and takes none - "a second
//     attacker did not speed the kill").
//   * flank/rear SIZE and geometry: combat_rules AC5 (flank = multiplier x base, front vs side),
//     combat_vs_doc s2.2 (the integer form 13 + 13/2 = 19), measured_combat (x1.5 / x2 measured,
//     T-009/T-009b), pb285_flank_rear (front/flank/rear off the exe's own facing compare). RE
//     settles the size: COMBAT.md s2 - rear x2 on equal facing, flank x1.5 integer form, the
//     bonus only while the defender fights a third piece, land kinds only, ships never flanked
//     (p.24). Not UNVERIFIED.
//   * the pin FLAG after pinRounds rounds, and a ship never pinned: combat_rules AC6 ("a land
//     piece in a long fight was never pinned", "a ship was pinned in round"). Sea no-pin is
//     PB-865's.
//   * the militia pin path: combat_vs_doc s5/D12 (the beat pins the occupant, the pinned squatter
//     keeps its order and does not step, a sea or cargo hull is never pinned by the militia beat).
//   * pinned is a status, not a walk gate: pb380_one_loss n1-contact-attempt (manual p.9, "the
//     tank keeps moving"; the meter is the budget).
//   * entrenchment INCOMING (the kind-3 column, less damage taken): combat_rules AC7,
//     combat_vs_doc s4 ("entrenchDamageFactor must be 1"), measured_combat, pb859
//     (PB859-entrench-damage/-gate/-rate/-reset on the pb859 branch).
//   * the move bill of an exchange: pb613/pb725; pinMovePoints=-10 is the disassembly's 0xfff6.
//
// WHAT THIS NODE GRADES (unguarded ground):
//   (a) PB868-one-target — p.22 "damages one chosen enemy": in a 1-vs-2 the exchange hits only
//       the chosen target; the unchosen enemy fights (it fires) and is never damaged; the choice
//       holds while the chosen target stays the nearest.
//   (b) PB868-pin-at — the pin threshold's precision: NOT pinned at pinRounds-1 contact rounds,
//       pinned at exactly pinRounds; and the pin round is a SILENT round (shots land r1/r3, the
//       fires r4) - contact passes count toward the pin, shots do not. The cadence schedule
//       itself is AC2/pb441/pb211's; the interaction is graded here. The condition
//       (fightRounds >= config pinRounds) is read from the file. The threshold itself is
//       UNVERIFIED (AC4): config.combat.pinRounds = 4 is labeled STAND-IN, UNMEASURED, with no
//       original counterpart, and measured.pinning.duration must be null (measured_combat).
//   (c) PB868-pin-event — the "pinned" event fires exactly once per piece across continued
//       contact (no re-fire on later rounds), with side/pieceId/x/y/round.
//   (d) PB868-pin-release — the four exits: (a) the target is destroyed -> fighting clears in the
//       kill round, the pin clears on the next contact pass; (b) the target moves out of reach ->
//       fighting/fightRounds/pin clear, no shot lands, and the piece re-acquires when the enemy
//       returns; (c) a new order clears the pin (move.mjs "a pinned unit stands until it is
//       re-ordered", manual p.22); (d) damage does NOT unpin - a piece that keeps fighting stays
//       pinned as its strength drops.
//   (e) PB868-pin-beat — pinnedByBeat's transport clause: a transport in contact for pinRounds+
//       rounds is never combat-pinned while a land piece in the same fixture pins at pinRounds.
//       (The militia-beat sea/cargo exclusion is s5/D12's; this is the fightRounds path.)
//   (f) PB868-entrench-out — p.21 "deals no extra damage": an entrenched infantry's outgoing hit
//       equals the standing infantry's and equals the matrix cell (the attacker reads row 1, and
//       row 1 == row 3 over every real column); the hit carries entrenched=false. The busy
//       clause: a 1-vs-1 hit on a defender FACING AWAY takes the plain cell - the bonus needs a
//       third piece (T-009: 1v1 rear reads 20, no bonus). The incoming kind-3 column is cited
//       above, not re-armed. Facing: a piece the remake has not faced carries none and damageFor
//       reads it as facing the defender (the geometry the walker would stamp, move.mjs facingFor);
//       the stamp write itself is the move path's, not this node's.
import { damageFor, resolve } from "../../server/combat.mjs";
import { issueOrder } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb868_land_combat_guard";

function unit(id, side, kind, x, y, extra = {}) {
  return {
    id,
    side,
    domain: "land",
    kind,
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    meter: 80,
    strength: 100,
    maxStrength: 100,
    ...extra,
  };
}

function matchOf(pieces, extra = {}) {
  return {
    era: "1986",
    round: 1,
    clock: "running",
    pieces,
    sites: [],
    capitals: {},
    sides: { blue: {}, red: {} },
    airRng: { state: 10359 },
    foughtRound: -1,
    over: false,
    winner: null,
    ...extra,
  };
}

const shotsOf = (events) => events.filter((event) => event.type === "shot" && event.militia !== true);
const pinnedEvents = (events) => events.filter((event) => event.type === "pinned");

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = combatRules();
  const pinRounds = Number(cfg.pinRounds);
  const cell = Number(cfg.damageMatrix[cfg.damageKind.infantry][cfg.damageKind.infantry]);

  // --- (a) PB868-one-target: the exchange hits the CHOSEN enemy only -------------------------
  {
    // (60,60) is the plain cell combat_rules AC5 grades on; the diagonal at d^2 = 5 is in the
    // land reach (PB-204) but not the nearest, so the choice is unambiguous.
    const blue = unit("blue:a", "blue", "infantry", 59, 60);
    const chosen = unit("red:d", "red", "infantry", 60, 60);
    const bystander = unit("red:e", "red", "infantry", 61, 61);
    const match = matchOf([blue, chosen, bystander]);
    let shots = [];
    for (let round = 1; round <= 3; round++) {
      match.round = round;
      shots = shots.concat(shotsOf(resolve(match)));
    }
    // The bystander is in the fight (it fires) but was never the target: no shot ever names it.
    const firedByBystander = shots.some((event) => event.pieceId === "red:e");
    if (!firedByBystander) fail("PB868-one-target: the unchosen enemy never fired - the fixture is not a real 1-vs-2");
    if (chosen.strength >= 100) fail("PB868-one-target: the chosen enemy took no damage in three rounds");
    if (bystander.strength !== 100) fail("PB868-one-target: the unchosen enemy was damaged: " + bystander.strength);
    if (blue.fighting !== "red:d") fail("PB868-one-target: the choice did not hold on the nearest enemy: " + blue.fighting);
  }

  // --- (b) PB868-pin-at: the pin fires at exactly pinRounds, on a silent round ----------------
  {
    const blue = unit("blue:a", "blue", "infantry", 60, 60);
    const red = unit("red:d", "red", "infantry", 61, 60);
    const match = matchOf([blue, red]);
    const shotRounds = [];
    for (let round = 1; round <= 4; round++) {
      match.round = round;
      const events = resolve(match);
      shotRounds.push(shotsOf(events).length);
      if (round === 3 && blue.pinned === true) {
        fail("PB868-pin-at: pinned at " + (pinRounds - 1) + " contact rounds, before pinRounds=" + pinRounds);
      }
    }
    // The pair's own clock (AC2/pb211): shots land r1 and r3, r2 and r4 are silent.
    if (shotRounds[0] !== 2 || shotRounds[1] !== 0 || shotRounds[2] !== 2 || shotRounds[3] !== 0) {
      fail("PB868-pin-at: shots per round r1..r4 are " + JSON.stringify(shotRounds) + ", expected [2,0,2,0]");
    }
    if (blue.pinned !== true || red.pinned !== true) {
      fail("PB868-pin-at: neither side was pinned at " + pinRounds + " contact rounds (a silent round): "
        + blue.pinned + "/" + red.pinned);
    }
  }

  // --- (c) PB868-pin-event: once per piece, never re-fired ------------------------------------
  {
    const blue = unit("blue:a", "blue", "infantry", 60, 60);
    const red = unit("red:d", "red", "infantry", 61, 60);
    const match = matchOf([blue, red]);
    const all = [];
    for (let round = 1; round <= 6; round++) {
      match.round = round;
      all.push(...pinnedEvents(resolve(match)));
    }
    if (all.length !== 2) fail("PB868-pin-event: expected one pinned event per piece, got " + all.length);
    for (const event of all) {
      if (event.round !== pinRounds) fail("PB868-pin-event: pinned event on round " + event.round + ", expected " + pinRounds);
    }
    const blueEvents = all.filter((event) => event.pieceId === "blue:a");
    const redEvents = all.filter((event) => event.pieceId === "red:d");
    if (blueEvents.length !== 1 || redEvents.length !== 1) {
      fail("PB868-pin-event: re-fired on continued contact: " + blueEvents.length + "/" + redEvents.length);
    }
    const event = blueEvents[0];
    if (event.side !== "blue" || event.x !== 60 || event.y !== 60) {
      fail("PB868-pin-event: the event does not name the pinned piece: " + JSON.stringify(event));
    }
  }

  // --- (d) PB868-pin-release: the four exits ---------------------------------------------------
  {
    // (d-a) the target is destroyed: fighting clears in the kill round, the pin on the next pass.
    {
      const blue = unit("blue:a", "blue", "infantry", 60, 60);
      const red = unit("red:d", "red", "infantry", 61, 60);
      const match = matchOf([blue, red]);
      for (let round = 1; round <= 4; round++) {
        match.round = round;
        resolve(match);
      }
      if (blue.pinned !== true) fail("PB868-pin-release: the fixture never pinned (d-a)");
      red.strength = 1;
      match.round = 5;
      resolve(match);
      if (match.pieces.some((piece) => piece.id === "red:d")) {
        fail("PB868-pin-release: the weakened target survived the kill round (d-a)");
      }
      if (blue.fighting !== null || blue.fightRounds !== 0) {
        fail("PB868-pin-release: the survivor kept its target link in the kill round (d-a): "
          + blue.fighting + "/" + blue.fightRounds);
      }
      if (blue.pinned !== true) fail("PB868-pin-release: the pin cleared in the kill round itself (d-a)");
      match.round = 6;
      resolve(match);
      if (blue.pinned !== false) fail("PB868-pin-release: the pin did not clear on the next pass (d-a)");
    }
    // (d-b) the target moves out of reach: everything clears, no shot, and re-acquisition on return.
    {
      const blue = unit("blue:a", "blue", "infantry", 60, 60);
      const red = unit("red:d", "red", "infantry", 61, 60);
      const match = matchOf([blue, red]);
      for (let round = 1; round <= 4; round++) {
        match.round = round;
        resolve(match);
      }
      if (blue.pinned !== true) fail("PB868-pin-release: the fixture never pinned (d-b)");
      red.x = 64;
      match.round = 5;
      const events = resolve(match);
      if (shotsOf(events).length !== 0) fail("PB868-pin-release: a shot landed after the target left (d-b)");
      if (blue.fighting !== null) fail("PB868-pin-release: the target link survived the departure (d-b)");
      if (blue.fightRounds !== 0) fail("PB868-pin-release: fightRounds did not reset on the departure (d-b): " + blue.fightRounds);
      if (blue.pinned !== false) fail("PB868-pin-release: the pinned piece stayed pinned after the target left (d-b)");
      red.x = 61;
      match.round = 6;
      resolve(match);
      if (blue.fighting !== "red:d" || blue.fightRounds !== 1) {
        fail("PB868-pin-release: the piece did not re-acquire the returning enemy (d-b): "
          + blue.fighting + "/" + blue.fightRounds);
      }
    }
    // (d-c) a new order clears the pin (manual p.22: a pinned unit stands until it is re-ordered).
    {
      const blue = unit("blue:a", "blue", "infantry", 60, 60);
      const red = unit("red:d", "red", "infantry", 61, 60);
      const match = matchOf([blue, red]);
      for (let round = 1; round <= 4; round++) {
        match.round = round;
        resolve(match);
      }
      if (blue.pinned !== true) fail("PB868-pin-release: the fixture never pinned (d-c)");
      issueOrder(match, "blue", "blue:a", 55, 60);
      if (blue.pinned !== false) fail("PB868-pin-release: a new order did not clear the pin (d-c)");
    }
    // (d-d) damage does not unpin: the fight goes on, the pin holds.
    {
      const blue = unit("blue:a", "blue", "infantry", 60, 60);
      const red = unit("red:d", "red", "infantry", 61, 60);
      const match = matchOf([blue, red]);
      let pinnedTotal = 0;
      for (let round = 1; round <= 7; round++) {
        match.round = round;
        pinnedTotal += pinnedEvents(resolve(match)).length;
      }
      if (blue.pinned !== true) fail("PB868-pin-release: taking damage unpinned the piece (d-d)");
      if (blue.strength >= 100) fail("PB868-pin-release: the fixture dealt no damage (d-d)");
      if (pinnedTotal !== 2) fail("PB868-pin-release: the pin re-fired or multiplied under fire (d-d): " + pinnedTotal);
    }
  }

  // --- (e) PB868-pin-beat: a transport is never combat-pinned ----------------------------------
  {
    // The transport must SURVIVE the contact rounds to prove the exclusion: cargo is lost on the
    // first hit whatever the numbers (combat.mjs hits loop, p.23), so the enemy's nearest target
    // is the land piece, not the transport. The transport still fights - it fires every beat -
    // and its fightRounds climb, but pinnedByBeat's transport clause never pins it.
    const carrier = unit("blue:t", "blue", "infantry", 59, 60, { transport: true });
    const blue = unit("blue:a", "blue", "infantry", 60, 60);
    const red = unit("red:d", "red", "infantry", 61, 60);
    const match = matchOf([carrier, blue, red]);
    for (let round = 1; round <= 4; round++) {
      match.round = round;
      resolve(match);
    }
    if (!(Number(carrier.fightRounds) >= pinRounds)) {
      fail("PB868-pin-beat: the transport was never in contact, so its exclusion proves nothing: "
        + carrier.fightRounds);
    }
    if (carrier.strength !== 100 || !match.pieces.some((piece) => piece.id === "blue:t")) {
      fail("PB868-pin-beat: the transport did not survive the fixture - the exclusion is not what was tested");
    }
    if (carrier.pinned === true) fail("PB868-pin-beat: a transport was combat-pinned after " + carrier.fightRounds + " contact rounds");
    if (blue.pinned !== true) fail("PB868-pin-beat: the land control piece was not pinned");
  }

  // --- (f) PB868-entrench-out: entrenchment adds nothing to the entrenched side's shots --------
  {
    // (60,60) is the plain cell AC5 grades on. The defender faces "n" - away from an attacker
    // approaching from the west - so a dropped busy gate would hand it the flank bonus; the
    // 1-vs-1 product hands it the plain cell (T-009: 1v1 rear reads 20, no bonus).
    const mkDefender = () => unit("red:d", "red", "infantry", 60, 60, { facing: "n" });
    const attA = unit("blue:a", "blue", "infantry", 59, 60, { entrenched: true });
    const defA = mkDefender();
    const matchA = matchOf([attA, defA]);
    matchA.round = 1;
    const eventsA = resolve(matchA);
    const hitA = shotsOf(eventsA).find((event) => event.pieceId === "blue:a");
    if (!hitA) fail("PB868-entrench-out: the entrenched attacker never fired");
    if (Number(hitA.amount) !== cell) {
      fail("PB868-entrench-out: the entrenched attacker's hit is " + hitA.amount + ", the matrix cell is " + cell);
    }
    if (hitA.flank || hitA.rear) fail("PB868-entrench-out: a 1-vs-1 hit earned a flank/rear bonus");
    if (hitA.entrenched !== false) fail("PB868-entrench-out: the hit carried the entrenched flag on the attacker's side");

    const attB = unit("blue:a", "blue", "infantry", 59, 60);
    const defB = mkDefender();
    const matchB = matchOf([attB, defB]);
    matchB.round = 1;
    const eventsB = resolve(matchB);
    const hitB = shotsOf(eventsB).find((event) => event.pieceId === "blue:a");
    if (!hitB) fail("PB868-entrench-out: the standing control attacker never fired");
    if (Number(hitB.amount) !== cell) {
      fail("PB868-entrench-out: the standing control's hit is " + hitB.amount + ", the matrix cell is " + cell);
    }
    if (Number(hitA.amount) !== Number(hitB.amount)) {
      fail("PB868-entrench-out: entrenchment changed the outgoing damage: " + hitA.amount + " vs " + hitB.amount);
    }
    const direct = damageFor(attA, defA);
    if (direct.entrenched !== false) fail("PB868-entrench-out: damageFor flagged the entrenched attacker's own hit");
  }
}