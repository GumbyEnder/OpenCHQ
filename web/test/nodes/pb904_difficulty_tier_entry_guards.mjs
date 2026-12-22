// PB-904 - the difficulty-tier ENTRY chain: the level a seat asks for is normalised once, at the
// door, and that normalisation is what decides whether the AI pass runs at all, and with what
// match-long pool (Manual p.3: opponent difficulty; p.6-7: the five levels; p.20-25: AI orders).
//
// VERIFY-FIRST (PB-904 AC1) - the AI opponent and turn-execution surface is already densely
// pinned, and this node grades only the ground the survey found unguarded:
//   difficulty table, labels, default, served spare-actions  -> t032_bot_level B1 (+ /api/setup);
//   level 1 never enters the pass (50 rounds)                -> t032_bot_level B2;
//   0xe94c pool: seed once, spend, no refill, L4-vs-L5       -> t032_bot_level B3 (march/campaign);
//   buy draw site by level (1632)                            -> t032_buy_draw_site + the pb262 anchor;
//   pass budget 3, combat tail 4, visit cap, loop exits      -> t032_bot_level B3 re-cut + pb805/pb806;
//   buy-at-visit, garrison hold + tail repeat, site dispatch -> pb807/B7 note, pb687, pb695, pb701;
//   facility tail, air tail, army pass, march words          -> pb671, pb788/pb805, pb794, pb701;
//   combat force edge, site score limbs                      -> t032_bot_combat, pb808, pb815, pb645;
//   buy kinds by era, kind-0 fallback, post-30, floor        -> pb817, pb819, pb791, pb797, pb481;
//   era-specific seat, ceasefire, replan, no-opponent split  -> pb521, pb250, pb197, pb312, pb421;
//   the setup door's level gate (a level outside the five is refused) -> pb894 p894-level-gate;
//   focusTarget aim                                          -> bot.mjs node (used there, and disclosed
//     in the product itself as behaviour not a rule - "fidelity cost is zero", bot.mjs:220-231).
// MEASURED at 480fd30 (PB-904 verify-first): the difficulty-tier ENTRY normalisation had zero
// pins. opponentLevelOf (rules.mjs:905-908) is referenced under web/test/ only by pb894's door
// battery, which grades the LOBBY DOOR's refusal (p894-level-gate: a level the five do not carry
// is refused by the lobby's own sentence) - not the normaliser's own contract, and not what a
// SEAT does when a non-standard level reaches a match that the door did not open: a persisted
// room row, a hand-edited save or a fixture. botLevel's fallback (bot.mjs:390-394: a missing or
// unnormalisable level reads as the lobby's default, "so a room opened before T-032 keeps playing
// the way it did") is exercised by t032 only through valid levels. The chain decides, for every
// seat, whether the AI pass runs and with what pool: level 0 (ANOTHER HUMAN - not one of the five
// computer levels), 7, "x" or "4" currently falls back to the declared default and plays like it;
// nothing says so, and a regression there would silently re-tier every room carrying a
// non-standard level. This node adds no new ledger marks: every arm asserts what the shipped code
// already produces, read off
// web/server/rules.mjs:893-908 (opponentLevels/defaultOpponentLevel/opponentLevelOf),
// rules.mjs:947-954 (spareActionBudget) and web/server/bot.mjs:386-401 (botLevel/entersAiPass)
// + 2548-2556 (the seed-then-gate seam inside ordersFor).
//
// Mutation: web/test/mutants/pb904_difficulty_tier_entry_mutants.py restores one defect at a time
// (any-integer acceptance, the dropped fallback, the drifted default, the dropped string
// coercion) and each of the four arms must red BY NAME on its own restored defect.
//
// What breaks if this node is removed: a seat carrying a non-standard level could silently play
// at the wrong tier - a level-0 room standing still where the contract says "default", or one
// playing at raw 7 with a pool the table never seeds - and a string level ("4") from a hand-edited
// row could quietly become the default instead of its numeric twin.

import { botLevel, ordersFor } from "../../server/bot.mjs";
import { defaultOpponentLevel, dispatchRepeatPool, opponentLevelOf, opponentLevels } from "../../server/rules.mjs";

export const name = "pb904_difficulty_tier_entry_guards";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const show = (value) => (value === undefined ? "undefined" : JSON.stringify(value));

function piece(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100,
  };
}

const PB481_FUNDED = 100000;

// The t032 marchRoom shape: one funded blue infantry 10 cells from the red capital, no sites, so
// the pass can only march - and the only variable is the level the seat asks for.
function tierRoom(level) {
  return {
    era: "1942",
    round: 1,
    pieces: [piece("p904-1", "blue", 100, 30)],
    sites: [],
    capitals: { blue: { x: 20, y: 40 }, red: { x: 100, y: 40 } },
    capitalSet: { list: [] },
    sides: { blue: { cash: PB481_FUNDED, bought: 0 }, red: { cash: PB481_FUNDED, bought: 0 } },
    seats: { blue: { kind: "bot" }, red: { kind: "human" } },
    opponentLevel: level,
  };
}

// The same room with an empty roster: the pass still seeds the pool (the seed at bot.mjs:2548-2551
// runs for every seat that enters the pass, before any dispatch can spend it), but with nothing to
// march and no sites to answer, nothing spends - so the pool read back is the seed itself.
function tierRoomEmpty(level) {
  const room = tierRoom(level);
  room.pieces = [];
  return room;
}

function orderEvents(events) {
  return (events || []).filter((e) => e.type === "bot_order" || e.type === "bot_defend" || e.type === "bot_buy");
}

export async function run() {
  // ---- p904-level-table: the five computer levels pass through; everything else normalises to
  // null (rules.mjs:905-908). 0 is ANOTHER HUMAN - the lobby maps it to a human seat
  // (history.mjs:489 packs opponentLevel for the record) - and 6+ is off the table: neither is a
  // computer level, so neither may reach botLevel as one.
  for (const level of opponentLevels()) {
    must(opponentLevelOf(level) === level,
      `(p904-level-table) computer level ${level} must normalise to itself, got ${show(opponentLevelOf(level))}`);
  }
  for (const bad of [0, 6, -1, 2.5, null, undefined, {}]) {
    must(opponentLevelOf(bad) === null,
      `(p904-level-table) ${show(bad)} is not a computer level and must normalise to null, got ${show(opponentLevelOf(bad))}`);
  }

  // ---- p904-default-fallback: botLevel is the seat's own reading of its level - the lobby's
  // stamp, the legacy match.bot.level, or the declared default when neither normalises
  // (bot.mjs:390-394: "A missing field reads as the lobby's default, so a room opened before
  // T-032 keeps playing the way it did").
  for (const level of opponentLevels()) {
    must(botLevel({ opponentLevel: level }) === level,
      `(p904-default-fallback) seat level ${level} must read as itself, got ${show(botLevel({ opponentLevel: level }))}`);
  }
  must(botLevel({ bot: { level: 5 } }) === 5,
    `(p904-default-fallback) a legacy match.bot.level of 5 must read as 5, got ${show(botLevel({ bot: { level: 5 } }))}`);
  const declared = defaultOpponentLevel();
  must(opponentLevels().includes(declared),
    `(p904-default-fallback) the declared default ${show(declared)} must be one of the five computer levels`);
  for (const bad of [0, 7, "x", 2.5, null, undefined]) {
    must(botLevel({ opponentLevel: bad }) === declared,
      `(p904-default-fallback) a seat asking for ${show(bad)} must read as the declared default ${show(declared)}, got ${show(botLevel({ opponentLevel: bad }))}`);
  }
  must(botLevel({}) === declared,
    `(p904-default-fallback) a match with no level at all must read as the declared default ${show(declared)}, got ${show(botLevel({}))}`);

  // ---- p904-garbage-acts: the behaviour. A seat that asks for a level outside the table plays
  // at the declared default - it never stands still like a level-1 seat (t032 B2), and it never
  // seeds the match-long pool from the raw value: ordersFor seeds dispatchRepeatPool(botLevel)
  // BEFORE the entersAiPass gate (bot.mjs:2548-2556), so the pool a non-standard level gets is
  // the default's pool, not the raw value's. The seed is read on an empty roster, where the pass
  // spends nothing (every dispatch spends one, 2893; t032 B3 pins the spend side).
  const expectedPool = dispatchRepeatPool(declared);
  for (const bad of [0, 7, "x"]) {
    const match = tierRoom(bad);
    const events = ordersFor(match, "blue") || [];
    must(orderEvents(events).length >= 1,
      `(p904-garbage-acts) a seat asking for level ${show(bad)} must act at the declared default, got ${JSON.stringify((events || []).map((e) => e.type))}`);
    const seedRoom = tierRoomEmpty(bad);
    ordersFor(seedRoom, "blue") || [];
    must(seedRoom.botRepeatPool && seedRoom.botRepeatPool.blue === expectedPool,
      `(p904-garbage-acts) a seat asking for level ${show(bad)} must seed the pool from the declared default (${expectedPool}), got ${show(seedRoom.botRepeatPool)}`);
  }

  // ---- p904-string-level: a string level from a hand-edited row plays like its numeric twin -
  // opponentLevelOf's own Number coercion (rules.mjs:906), exercised end to end through the pass,
  // because history.mjs:185-188 makes the level a persisted seat-setup value and a room row is
  // JSON: a string survives the round trip and must still read as its number.
  must(opponentLevelOf("4") === 4,
    `(p904-string-level) "4" must coerce to level 4, got ${show(opponentLevelOf("4"))}`);
  const stringMatch = tierRoom("4");
  const stringEvents = ordersFor(stringMatch, "blue") || [];
  must(orderEvents(stringEvents).length >= 1,
    `(p904-string-level) a seat asking for level "4" must act like level 4, got ${JSON.stringify((stringEvents || []).map((e) => e.type))}`);
  const stringSeed = tierRoomEmpty("4");
  ordersFor(stringSeed, "blue") || [];
  must(stringSeed.botRepeatPool && stringSeed.botRepeatPool.blue === dispatchRepeatPool(4),
    `(p904-string-level) a seat asking for level "4" must seed the pool from level 4 (${dispatchRepeatPool(4)}), got ${show(stringSeed.botRepeatPool)}`);

  console.log("PB904_OK difficulty-tier entry chain pinned");
}