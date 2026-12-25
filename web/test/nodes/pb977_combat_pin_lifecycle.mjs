// PB-977: the contact-pin lifecycle in resolve() - the bookkeeping a long land fight runs through,
// and the doors that hand a piece back when the shooting stops.
//
// Manual p.22 (the port's own copy at move.mjs:1358-1361): "When a unit attacks or is attacked,
// some of its movement ability is lost. Units that are heavily engaged can become 'pinned' and
// lose the ability to move until enough time has passed, or until you re-order them." - and p.23's
// PINNED status word. The port's clock is config combat.pinRounds, whose source reads: "STAND-IN,
// UNMEASURED, and with no original counterpart: contact is re-evaluated every pass, so the original
// pins only while an enemy is in range and has no duration to measure (docs/re/COMBAT.md s7). It
// drives the p.23 PINNED status word only - the walk is gated by the 0x6FE meter, never by this
// flag (PM 14603 (3), FUN_15f4_0002 4509-4590 has no pin test)." The two doors carry the port's
// own words: the store at combat.mjs:789-798, gated by pinnedByBeat (:56 - "Sea units that engage
// in combat do not suffer a loss of mobility; sea units are never 'pinned.'", Manual p.24, the
// half combat_rules AC6 grades), and the else branch at :800-805: "Time, not damage, unpins a
// land piece that is no longer engaged."
//
// The verify-first census (PB-977 AC1) measured the contact-pin lifecycle DARK at cut time. What
// is pinned already, cited not re-graded:
//   combat.mjs        the contact shape, the cadence, the fightRounds reset on separation, and
//                     strength deciding removal. Its separation arm grades fighting/fightRounds
//                     and never involves the pinned flag at all.
//   combat_rules      AC5 flank facing, AC6 ships never pinned (the pinnedByBeat sea half) and
//                     "a land piece pinned in a long fight" at :176 - the FLAG, established; the
//                     event and the unpin door are not.
//   combat_vs_doc     the doc wiring (shore fire s2.3, an unowned site pins nobody s5/D12).
//   combat_depth      the state words and the ORDER clears-pin path (issueOrder, :69-76) - the
//                     "or until you re-order them" door of the p.22 sentence, not the resolve()
//                     door.
//   pb441/pb693       the 1942 leg and the served-room leg: contact, cadence, amounts, removal,
//                     log lines - the exchange, not the pin bookkeeping.
//   pb211_pair_beat   the per-pair max() clock. pb678/pb282/pb877/t016/pb694: terrain cover rows.
//   pb216/pb286/pb288/pb936/pb355: the militia family - damage rows, reach, dock owner, the 20 leg.
//   pb906/pb974: the entrench tick and order doors. pb127/pb676/pb692: attrition. pb718/pb725:
//                     overrun hold cost and bill. pb608: the shore-fire sequential cap.
//   pb072 lineage: pb355's comment names the between-beats owner - "the contact rule owns the
//                     flag between beats (PB-072: unengaged land unpins, so it clears at the top
//                     of every resolve)" - but no PB-072 pin exists: no node asserts the unpin
//                     transition. pb355 grades the row's `pinned` field and the arrival flag from
//                     the row, not from the piece, and says so.
// So three things had no pin of their own: the "pinned" event itself (zero test references to the
// event outside the product), the unpin-on-disengagement transition (:800-805), and the fresh
// clock on re-engagement (:776-778 "a resumed fight starts its own clock"). A refactor that
// dropped the unpin door would leave every piece that ever fought pinned forever - the walk meter
// is the rule per PB-380, so the visible breakage is exactly the status word and the event
// stream, which is what goes unpinned here.
//
// Siblings, cited not re-graded (house rule #19219 item 3): the unmerged pb974 (entrench ORDER
// doors), pb975 (air BERTH doors) and pb976 (naval sub ORDER-door visibility) branches touch no
// combat pin bookkeeping - their diffs carry "pinned" only as prose about their own doors.
//
// Open items the probes measured at cut time (scratch pb977_probe.mjs / pb977_probe2.mjs), named
// not graded - each would need a mark, and a mark is not this card's to mint:
//   - the militia pin flickers across beats: this node's unpin door clears a militia pin on the
//     off-beat round, and a later militia beat on city ground does not re-set it (pb355 (ii)'s
//     0x1996 guard), so on city ground the flag lives only for the arrival round - measured on
//     the Berlin squatter fixture, resolve-only rounds r12-r19. pb355 owns the arrival flag; the
//     between-beats flicker is this node's door doing its job.
//   - the militia meter store (combat.mjs:954, pinMovePoints -10, DISASSEMBLY 9061-9063) has
//     zero test references, and the payday refill (resources.mjs billPieceMeters) lifts it before
//     the next walk pass - a finding for the PM, not a seam.
//
// Arms (each failing by its own letter, the pb593/pb974/pb976 shape; the combat.mjs node's own
// synthetic-adjacent-pair fixture, resolve() called directly with the round advanced - no board,
// no tick, no militia):
//   (p977-pin-event-and-state)        pinRounds rounds of contact pin the piece AND emit exactly
//                                     one "pinned" event carrying side/pieceId/x/y/round
//   (p977-unpin-on-disengagement)     the enemy is gone: pinned comes back false and fighting
//                                     null - time, not damage, unpins
//   (p977-stays-pinned-while-engaged) the pin survives the hits: two more rounds under fire, the
//                                     flag is still true
//   (p977-fresh-clock-on-reengage)    a resumed fight starts its own clock: pinRounds-1 rounds,
//                                     a disengagement, pinRounds-1 rounds with a fresh enemy -
//                                     no pin and fightRounds at pinRounds-1, not the stale 2x
//
// What breaks if this node is removed: the pin lifecycle has no pin - the event stream, the
// unpin door and the fresh clock go ungraded, and a refactor that never unpins on disengagement
// (or re-pins on sight) ships clean. No new ledger marks of either kind: every arm asserts a
// state the shipped code already produces. Run via web/test/nodes/_only.mjs (ONE_OK) or the
// suite, never bare node.

import { resolve } from "../../server/combat.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb977_combat_pin_lifecycle";

function unit(id, side, kind, x, y, cfg) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: cfg.maxStrength, maxStrength: cfg.maxStrength,
  };
}

function matchOf(pieces, round = 1) {
  return {
    era: "1986", round, clock: "running", pieces,
    capitals: { blue: { x: 79, y: 44 }, red: { x: 183, y: 25 } },
    sides: { blue: {}, red: {} }, sites: [], foughtRound: -1, winner: null, over: false,
  };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const cfg = combatRules();
  const pinRounds = Number(cfg.pinRounds);
  // The arms' premise: a partial engagement is shorter than the pin clock.
  if (!Number.isInteger(pinRounds) || pinRounds < 2) {
    throw new Error("(p977-config) pinRounds must be an integer >= 2 for this guard's premise: " + JSON.stringify(cfg.pinRounds));
  }

  // ---- (p977-pin-event-and-state) the store and its event, on the beat --------------
  {
    const m = matchOf([unit("blue:a", "blue", "infantry", 40, 40, cfg),
                       unit("red:b", "red", "infantry", 41, 40, cfg)]);
    const pinEvents = [];
    for (let r = 1; r <= pinRounds; r++) {
      m.round = r;
      for (const ev of resolve(m)) {
        if (ev.type === "pinned" && ev.pieceId === "blue:a") pinEvents.push(ev);
      }
    }
    const a = m.pieces.find((p) => p.id === "blue:a");
    want(a.pinned === true, "p977-pin-event-and-state",
      "a land piece engaged for pinRounds rounds is not pinned: " + JSON.stringify({ pinned: a.pinned, fightRounds: a.fightRounds }));
    want(pinEvents.length === 1, "p977-pin-event-and-state",
      "expected exactly one pinned event for blue:a across " + pinRounds + " rounds, saw " + pinEvents.length);
    const ev = pinEvents[0] || {};
    want(ev.side === "blue" && ev.x === 40 && ev.y === 40 && ev.round === pinRounds,
      "p977-pin-event-and-state",
      "the pinned event does not carry the pinned piece's own row: " + JSON.stringify(ev));
  }

  // ---- (p977-unpin-on-disengagement) time, not damage, unpins -----------------------
  {
    const m = matchOf([unit("blue:a", "blue", "infantry", 40, 40, cfg),
                       unit("red:b", "red", "infantry", 41, 40, cfg)]);
    for (let r = 1; r <= pinRounds; r++) { m.round = r; resolve(m); }
    const a = m.pieces.find((p) => p.id === "blue:a");
    want(a.pinned === true, "p977-unpin-on-disengagement",
      "staging: the piece is not pinned before disengagement: " + JSON.stringify({ pinned: a.pinned }));
    m.pieces = [a]; // the target is gone (died or moved out)
    m.round = pinRounds + 1;
    resolve(m);
    want(a.pinned === false, "p977-unpin-on-disengagement",
      "a pinned piece whose enemy is gone stays pinned (time, not damage, unpins): " + JSON.stringify({ pinned: a.pinned }));
    want(a.fighting === null, "p977-unpin-on-disengagement",
      "fighting is not cleared on disengagement: " + JSON.stringify({ fighting: a.fighting }));
  }

  // ---- (p977-stays-pinned-while-engaged) the pin survives the hits ------------------
  {
    const m = matchOf([unit("blue:a", "blue", "infantry", 40, 40, cfg),
                       unit("red:b", "red", "infantry", 41, 40, cfg)]);
    for (let r = 1; r <= pinRounds; r++) { m.round = r; resolve(m); }
    const a = m.pieces.find((p) => p.id === "blue:a");
    want(a.pinned === true, "p977-stays-pinned-while-engaged",
      "staging: the piece is not pinned before the under-fire rounds: " + JSON.stringify({ pinned: a.pinned }));
    let shots = 0;
    for (let r = pinRounds + 1; r <= pinRounds + 2; r++) {
      m.round = r;
      for (const ev of resolve(m)) {
        if (ev.type === "shot" && !ev.militia) shots += 1;
      }
    }
    want(shots > 0, "p977-stays-pinned-while-engaged",
      "the engaged pair stopped firing - this arm grades a pinned piece UNDER fire");
    want(a.pinned === true, "p977-stays-pinned-while-engaged",
      "a pinned piece that keeps taking hits came unpinned: " + JSON.stringify({ pinned: a.pinned, strength: a.strength }));
  }

  // ---- (p977-fresh-clock-on-reengage) a resumed fight starts its own clock ----------
  {
    const half = pinRounds - 1;
    const m = matchOf([unit("blue:a", "blue", "infantry", 40, 40, cfg),
                       unit("red:b", "red", "infantry", 41, 40, cfg)]);
    for (let r = 1; r <= half; r++) { m.round = r; resolve(m); }
    const a = m.pieces.find((p) => p.id === "blue:a");
    want(Number(a.fightRounds) === half && a.pinned !== true, "p977-fresh-clock-on-reengage",
      "a " + half + "-round engagement should not have pinned yet: " + JSON.stringify({ fightRounds: a.fightRounds, pinned: a.pinned }));
    m.pieces = [a]; // disengagement clears the clock
    m.round = pinRounds;
    resolve(m);
    want(Number(a.fightRounds) === 0, "p977-fresh-clock-on-reengage",
      "disengagement did not clear the fight clock: " + JSON.stringify({ fightRounds: a.fightRounds }));
    m.pieces = [a, unit("red:b2", "red", "infantry", 41, 40, cfg)]; // a fresh enemy
    for (let r = pinRounds + 1; r <= pinRounds + half; r++) {
      m.round = r;
      resolve(m);
    }
    want(Number(a.fightRounds) === half, "p977-fresh-clock-on-reengage",
      "the resumed fight did not start its own clock: " + JSON.stringify({ fightRounds: a.fightRounds }));
    want(a.pinned !== true, "p977-fresh-clock-on-reengage",
      "a stale clock pinned a resumed fight that has not served its own pinRounds: " +
      JSON.stringify({ fightRounds: a.fightRounds, pinned: a.pinned, staleWouldRead: 2 * half }));
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log(name + ": pin lifecycle ok (pinRounds=" + pinRounds + ")");
}