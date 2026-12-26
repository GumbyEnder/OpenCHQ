// PB-983 node: the AI turn's OWN entry-door chain - the refusals web/server/bot.mjs's ordersFor
// raises before any posture, budget, buy or target logic runs. The AI-side twin of the endgame
// order contract pb928/pb941/pb945/pb982 pinned for every other command surface, and the
// target-selection precondition pb242 pinned on the nuke side ("a match that cannot name its
// capitals still refuses").
//
// THE RULE: a computer pass acts only on a match it can read and that is not yet over. Manual
// p.18: "The object of any scenario of Command HQ is to capture all of the capitals on the map."
// The port's march system aims every path at the enemy capital (focusTarget falls back to it,
// marchOne/approachCells ring it), so a pass that cannot name one has no object to act for; and
// Manual p.32 (the War Status command - "allows you to ask for a cease-fire, or to resign" -
// the war-ending surface) + docs/re/ENDGAME.md via pb982: the end shuts the command surface.
// docs/re/AI.md §1: the turn hook drives ai_command_process once per AI turn - this chain is the
// first thing every one of those turns crosses.
//
// MANUAL MISMATCH, FLAGGED PER AC1: the card cites Manual pp.14-15 and pp.35-36 for postures and
// difficulty. Measured against this 70-page edition: p.14 is the nuke/city-allegiance tutorial,
// p.15 opens "2. GAME CONTROLS", p.35 is the speed agreement, p.36 is SAVING GAMES. No
// difficulty-level text exists anywhere in this edition (grep "difficult" hits only scenario
// hints), and no "strategic postures" system exists in the port at all. The difficulty analogue
// is the opponentLevel 0-5 tier (config/game.json's bot table; docs/re/AI.md's T-015 decode),
// whose ENTRY is already pinned by pb904 and t032_bot_level B2 - this node does not re-arm it.
//
// RE-CUT DISCLOSURE: this file first shipped at 7b18eeb citing p.19 for the object-of-the-war
// sentence and p.33 for the resign/cease-fire sentence. Per-page extraction (pdftotext -f N -l N
// - the only reliable page read here, because the printed page number also appears inside p.32's
// menu column and fooled a marker-scan page ID) puts the object sentence on p.18 and the War
// Status command on p.32; PM erratum 19437 confirmed p.32. Citation-only fix, zero behaviour
// change; the battery, sweep and suite re-ran at the re-cut sha and the 7b18eeb verdicts are
// superseded by the re-cut close-out.
//
// The three doors armed here, each with its own line in web/server/bot.mjs (ordersFor :2522):
//   :2526   if (!Array.isArray(match.pieces)) return events;
//   :2527   if (match.over) return events;
//   :2536   if (!capital || !Number.isInteger(capital.x) || !Number.isInteger(capital.y)) return events;
// All three were measured dark at cut time (base 25b6e1f9): no node under web/test/nodes drives
// ordersFor with a missing/malformed enemy capital, a non-array piece list or an over match, and
// no battery under web/test/mutants anchors any of the three lines (the four "Array.isArray"
// anchors in existing batteries are move.mjs/late.mjs/economy.mjs doors, not this file's).
//
// Wire reachability of the over door, measured at the cut: the TICK path is guarded upstream
// (lobby.mjs:2796 skips over rooms, and resignOp sets clock "held"), but the SETUP path is not -
// resignOp (lobby.mjs:1147) writes over/winner/clock and touches neither match.peace nor the
// pending handover invites, acceptHandover (:1862) carries no over check, and setupBuyAtDeal
// (:1223, called at :1395 on deal and :1875 on handover acceptance) checks only seat kind,
// peaceActive and an empty seat before calling botOrders (:1233). A resignation inside the p.31
// peace window therefore leaves :2527 as the only refusal between a dead room and a fresh setup
// army on a dead board - the pb928 hazard, setup-window edition. The capital door's hazard is
// measured one level down: with the door short-circuited, approachCells dereferences the missing
// or non-integer capital (bot.mjs:107-108) and the pass dies mid-tick or marches at coordinates
// the match never named - a silent seat, the pb941 shape.
//
// Cited not re-armed: the null-match/unknown-side door (:2525) and the human-seat door (:2530)
// are the bot.mjs node's (:126-127); the level-1 door (:2552) is t032_bot_level B2; the repeat-
// pool seeding (:2548-2551) is t032_bot_level B3 and pb904; the PB-797 floor door is pb797; the
// buy-gate order is pb940; focusTarget's aim is the bot.mjs node and sibling branch pb969
// (concentration-aim guard, unmerged at cut time - house rule #19219 item 3 scanned pb969/pb967/
// pb956: none anchors this chain). Every string this node asserts is read off the shipped code
// as-is - no ledger mark of either kind is added, so pb743 needs no split.
//
// Arms (all through the real ordersFor on hand-built fixtures in the t032_bot_level marchRoom
// shape - no lobby, no tick, no server; the piece list, capital row and over flag are the only
// state each arm moves):
//   (s983-ai-pieces-door)            pieces is not an array -> zero orders, zero pool seeding,
//                                    no throw
//   (s983-ai-over-door)              over match -> zero orders, zero pool seeding, no throw
//   (s983-ai-capital-door)           enemy capital row missing -> zero orders, zero pool seeding,
//                                    no throw
//   (s983-ai-capital-door-malformed) enemy capital x is a string, not an integer cell -> the same
//                                    refusal
//   (s983-ai-entry-control)          live match: the same call marches the army at the enemy
//                                    capital and seeds the pool - so the doors are entry-scoped,
//                                    not globally shut
//
// What breaks if this node is removed: a match the AI cannot read (no piece list, no named enemy
// capital) or a resigned match could still feed the pass - the setup-buy path's only refusal is
// this chain, and a door-gone pass either dies mid-tick leaving the seat silently empty or issues
// orders at coordinates the match never named.

import { ordersFor } from "../../server/bot.mjs";

export const name = "pb983_ai_turn_entry_doors";

const PB481_FUNDED = 100000; // the same funded constant t032_bot_level uses

function piece(id, side, x, y, extra = {}) {
  return {
    id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100, ...extra,
  };
}

// The t032_bot_level marchRoom shape: one blue infantry south of the red capital, funded seats,
// level 3. Deterministic on every host - planOrder works on the coordinates alone.
function entryRoom(extra = {}) {
  return {
    era: "1942",
    round: 1,
    pieces: [piece("blue1", "blue", 100, 30)],
    sites: [],
    capitals: { blue: { x: 20, y: 40 }, red: { x: 100, y: 40 } },
    capitalSet: { list: [] },
    sides: { blue: { cash: PB481_FUNDED, bought: 0 }, red: { cash: PB481_FUNDED, bought: 0 } },
    seats: { blue: { kind: "bot" }, red: { kind: "human" } },
    opponentLevel: 3,
    ...extra,
  };
}

// One pass call, graded two ways: it must not throw, and its return must be exactly what the arm
// declares. A door-gone product that dies mid-pass or marches at unnamed coordinates reds the arm
// by name either way.
function probe(match, side) {
  try {
    return { issued: ordersFor(match, side), threw: null };
  } catch (err) {
    return { issued: null, threw: err };
  }
}

function poolSeeded(match, side) {
  return Object.prototype.hasOwnProperty.call(match.botRepeatPool || {}, side);
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. the pieces door: a match with no piece list is unreadable --------------------------
  // The serialized-frame shape (pieces: {}) pb273/pb490/pb484b grade for seat frames; passed to
  // the pass it is not a board. Clean: the door answers before anything reads pieces.
  const aMatch = entryRoom({ pieces: {} });
  const a = probe(aMatch, "blue");
  want(a.threw === null, "s983-ai-pieces-door",
    "a match with no piece list must be refused silently, not thrown at: " + (a.threw && a.threw.message));
  want(Array.isArray(a.issued) && a.issued.length === 0, "s983-ai-pieces-door",
    "a match with no piece list must issue zero orders, got: " + JSON.stringify(a.issued));
  want(!poolSeeded(aMatch, "blue"), "s983-ai-pieces-door",
    "a refused pass must not seed the repeat pool");

  // ---- B. the over door: a finished match takes no further AI orders --------------------------
  const bMatch = entryRoom({ over: true });
  const b = probe(bMatch, "blue");
  want(b.threw === null, "s983-ai-over-door",
    "an over match must be refused silently, not thrown at: " + (b.threw && b.threw.message));
  want(Array.isArray(b.issued) && b.issued.length === 0, "s983-ai-over-door",
    "an over match must issue zero orders, got: " + JSON.stringify(b.issued));
  want(!poolSeeded(bMatch, "blue"), "s983-ai-over-door",
    "a refused pass on a dead board must not seed the repeat pool");

  // ---- C. the capital door: no named enemy capital, no object to act for ----------------------
  // A far red unit rides along so a door-gone product marches at IT instead of dying on the
  // missing capital - the arm reds on issued orders either way, never on a crash accident.
  const cMatch = entryRoom();
  delete cMatch.capitals.red;
  cMatch.pieces.push(piece("red1", "red", 140, 30));
  const c = probe(cMatch, "blue");
  want(c.threw === null, "s983-ai-capital-door",
    "a match whose enemy capital cannot be named must be refused silently, not thrown at: " + (c.threw && c.threw.message));
  want(Array.isArray(c.issued) && c.issued.length === 0, "s983-ai-capital-door",
    "a pass with no named enemy capital must issue zero orders, got: " + JSON.stringify(c.issued));
  want(!poolSeeded(cMatch, "blue"), "s983-ai-capital-door",
    "a pass with no named enemy capital must not seed the repeat pool");

  // ---- D. the capital door's integer clause: a string coordinate is not a cell ----------------
  const dMatch = entryRoom();
  dMatch.capitals.red = { x: "100", y: 40 };
  dMatch.pieces.push(piece("red1", "red", 140, 30));
  const d = probe(dMatch, "blue");
  want(d.threw === null, "s983-ai-capital-door-malformed",
    "a non-integer enemy capital must be refused silently, not thrown at: " + (d.threw && d.threw.message));
  want(Array.isArray(d.issued) && d.issued.length === 0, "s983-ai-capital-door-malformed",
    "a pass with a non-integer enemy capital must issue zero orders, got: " + JSON.stringify(d.issued));
  want(!poolSeeded(dMatch, "blue"), "s983-ai-capital-door-malformed",
    "a pass with a non-integer enemy capital must not seed the repeat pool");

  // ---- E. control: the LIVE match crosses every door and acts ----------------------------------
  const eMatch = entryRoom();
  const e = probe(eMatch, "blue");
  want(e.threw === null, "s983-ai-entry-control",
    "a live match must not throw: " + (e.threw && e.threw.message));
  want(Array.isArray(e.issued) && e.issued.some((ev) => ev && ev.type === "bot_order"),
    "s983-ai-entry-control",
    "the live match's pass must march the army at the enemy capital (the doors are entry-scoped, "
    + "not globally shut), got: " + JSON.stringify(e.issued));
  want(poolSeeded(eMatch, "blue"), "s983-ai-entry-control",
    "the live pass must seed the repeat pool, got: " + JSON.stringify(eMatch.botRepeatPool));

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb983 ok: the AI turn's entry doors refuse a match it cannot read or that is over - "
    + "the piece-list door, the over door and the capital door (missing and non-integer) all answer "
    + "zero orders with the pool untouched, and the live control marches at the enemy capital");
}