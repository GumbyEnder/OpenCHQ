// PB-725 scope probe (PM 15198 §4): the NON-OVERRUN exchange bill, read at two literals.
//
// This is a lens, not a test. It imports the tree named by PB725_ROOT (default: the tree this file
// sits in), drives a plain `combat.resolve()` exchange - a tank and an infantry already in range,
// nobody walking, so the overrun arm in move.mjs is never entered - and prints ONE canonical JSON
// line per scenario. Run it at the pre-PB-725 literal and at the PB-725 literal and `diff` the two
// outputs: identical bytes means the takeMoveDebtPoints change (a bill stamped in the CURRENT round
// is left standing instead of being swallowed) reaches only the overrun arm.
//
//   PB725_ROOT=/home/gumbyender/agents/game/wt-pb725-bill node tools/pb725-bill-ab.mjs
//
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PB725_ROOT ? path.resolve(process.env.PB725_ROOT) : path.resolve(here, "..");
const load = async (rel) => import(pathToFileURL(path.join(ROOT, "web", "server", rel)).href);

const { openMatch } = await load("match.mjs");
const combat = await load("combat.mjs");
const { resolve, moveDebtPointsPeek, takeMoveDebtPoints, damageFor } = combat;

function unit(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
    strength: 100, maxStrength: 100, meter: 80, shots: 0, lastShotRound: -99, ...extra,
  };
}

function board(era, blueExtra, redExtra) {
  const match = openMatch(era, []);
  match.pieces.length = 0;
  const attacker = unit("blue:a", "blue", "tank", 60, 40, blueExtra);
  const target = unit("red:d", "red", "infantry", 61, 40, redExtra);
  match.pieces.push(attacker, target);
  match.round = 5;
  return { match, attacker, target };
}

const snap = (piece) => ({
  strength: Number(piece.strength),
  moveDebt: Number(piece.moveDebt || 0),
  moveDebtRound: piece.moveDebtRound === undefined ? null : Number(piece.moveDebtRound),
  meter: Number(piece.meter),
});

const rows = [];

// --- a: 1942 tank into a living infantry: both sides pay, target survives ----------------------
{
  const { match, attacker, target } = board("1942", {}, { strength: 100 });
  const raw = damageFor(attacker, target, undefined).base;
  const events = resolve(match);
  const round = Number(match.round);
  const fresh = { moveDebt: target.moveDebt, moveDebtRound: target.moveDebtRound };
  rows.push({
    scenario: "a_1942_tank_vs_living_infantry",
    round,
    rawByte: raw,
    events: events.filter((e) => e.type === "shot").map((e) => ({ by: e.by, target: e.target, base: e.base, amount: e.amount })),
    attacker: snap(attacker),
    target: snap(target),
    peekThisRound: [moveDebtPointsPeek(attacker, round), moveDebtPointsPeek(target, round)],
    peekNextRound: [moveDebtPointsPeek(attacker, round + 1), moveDebtPointsPeek(target, round + 1)],
    takeNextRound: [takeMoveDebtPoints(attacker, round + 1), takeMoveDebtPoints(target, round + 1)],
    afterTake: [snap(attacker), snap(target)],
    // the bill object a same-round take would have seen, kept so the diff shows a stamp survived
    samePassStamp: fresh,
  });
}

// --- b: 1942 tank into an infantry the shot KILLS: the target's store is never written ---------
{
  const { match, attacker, target } = board("1942", {}, { strength: 15 });
  const events = resolve(match);
  rows.push({
    scenario: "b_1942_target_dies",
    round: Number(match.round),
    events: events.filter((e) => e.type === "shot").map((e) => ({ by: e.by, target: e.target, amount: e.amount })),
    attacker: snap(attacker),
    target: snap(target),
    targetAlive: match.pieces.some((p) => p.id === "red:d"),
  });
}

// --- c: 1986, both sides at full health, tank into infantry ------------------------------------
{
  const { match, attacker, target } = board("1986", {}, { strength: 100 });
  const raw = damageFor(attacker, target, undefined).base;
  const events = resolve(match);
  const round = Number(match.round);
  rows.push({
    scenario: "c_1986_tank_vs_living_infantry",
    round,
    rawByte: raw,
    events: events.filter((e) => e.type === "shot").map((e) => ({ by: e.by, target: e.target, base: e.base, amount: e.amount })),
    attacker: snap(attacker),
    target: snap(target),
    takeNextRound: [takeMoveDebtPoints(attacker, round + 1), takeMoveDebtPoints(target, round + 1)],
    afterTake: [snap(attacker), snap(target)],
  });
}

// --- d: an already-billed piece that is taken one round LATER (the expiry arm) ------------------
{
  const { match, attacker, target } = board("1942", {}, { strength: 100 });
  resolve(match);
  // the bill is stamped in round 5; walk both pieces forward without a fire so round 6 is a plain
  // take, then ask again at round 7 where the exe's refill has erased it
  match.round = 6;
  const takenAtSix = [takeMoveDebtPoints(attacker, 6), takeMoveDebtPoints(target, 6)];
  const atSeven = [takeMoveDebtPoints(attacker, 7), takeMoveDebtPoints(target, 7)];
  rows.push({
    scenario: "d_expiry_one_round_later",
    takenAtSix,
    atSeven,
    afterTake: [snap(attacker), snap(target)],
  });
}

// --- e: the same-round take, called on a bill the way ONLY the overrun arm can produce one -----
// This is the one row that is EXPECTED to differ between the two literals: it isolates the change.
// A synthetic piece billed at the round being taken is the shape move.mjs's overrun arm creates;
// no resolve() path can create it, because resolve() runs after every walk in the round (tick.mjs).
{
  const piece = unit("blue:s", "blue", "tank", 0, 0, { moveDebt: 13, moveDebtRound: 9 });
  const taken = takeMoveDebtPoints(piece, 9);
  rows.push({
    scenario: "e_same_round_take_is_the_only_delta",
    taken,
    billSurvived: piece.moveDebt === 13 && Number(piece.moveDebtRound) === 9,
  });
}

for (const row of rows) console.log(JSON.stringify(row));
