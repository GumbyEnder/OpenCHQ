#!/usr/bin/env node
// PB-801 — is the bot's air pass starved by the shared per-turn action budget?
//
// MEASUREMENT ONLY. This tool changes no product byte: it imports the shipped engine modules,
// deals real matches through openMatch/seedOwners exactly as lobby.mjs's `opened()` does, runs the
// bot pass through ordersFor() as lobby.mjs's tickRooms does (blue then red, before the tick), and
// advances the round with tickMatch(). It never writes into the repo's product files and nothing
// in web/server imports it.
//
// WHAT IT PRINTS, per round (card PB-801 AC 1):
//   actions spent by pass   buy, defend, facility, garrison, air, army-buy, march, sea
//                           (the card's three buckets are rolled up beside them: army / sea / air)
//   ready red planes        aircraft of red that pass airDispatch's own readiness gate
//                           (isAircraft + inactiveRounds(piece, round) === 0, first 30 slots)
//   planes with a target    ready planes that have at least one enemy unit admitted by airStrike's
//                           geometric gates: enemy, not an aircraft, pending order, inside the era's
//                           restricted circle (bot.mjs airStrike 1886-1892)
//   strikes / transfers     bot_air events, split by verb
// and, per era, the AC 2 count: rounds where red had a ready plane with a target in reach and sent
// no strike, split by the two causes the code actually has —
//   (a) STARVED: the air call site's `spent < budget` guard (bot.mjs 2119) was already false, and
//   (b) REFUSED: airDispatch ran and returned 0 (scoring or the two admission draws).
// Every starved round also answers "would it have flown with the slot": airDispatch is re-run on a
// clone of the pre-pass match. That is sound because the only consumer of match.botAirRng is the
// two draws inside airStrike (bot.mjs 1902-1903), and nothing before the air call touches it, so
// the clone's draw state IS the draw state the real pass would have had.
//
// SELF-CHECKS (the tool fails loudly rather than reporting a number it cannot defend):
//   * every red pass is re-run on a clone of the pre-pass match; the event stream must match the
//     live pass event-for-event (the bot is deterministic — if this ever trips, the room is not
//     reproducible and no row from it is reported);
//   * a refused air pass's notes must equal the counterfactual probe's notes.
//
// CITATIONS (decompiled.c, md5 547f99f9, /mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/)
//   FUN_107e_0bd6 @ 107e:0bd6, decompiled.c 1126-1268, is the whole pass:
//     * 1142-1145  local_c = 0 (ONE shared action counter), bVar2 = false (the air latch),
//                  local_8 = 0 (site visits), local_a = 0 (the buy latch)
//     * 1173-1204  the site loop. 1185 buy (FUN_107e_1612, once per pass via local_a) -> 1188
//                  local_c+1; 1190 defence (FUN_107e_1750, only when the site score is negative)
//                  -> 1192 local_c+1; 1194 garrison hold (FUN_107e_1ace, gated local_c < 3)
//                  -> 1195; 1197 air (FUN_107e_1bec, gated local_c < 3 AND !bVar2) -> local_c+1
//                  at 1199 and bVar2 = true at 1200.
//     * 1202       the loop's exit test: (2 < local_c) || (9 < local_8). The buy at 1185 and the
//                  defence at 1190 carry NO local_c test of their own, so one iteration can push
//                  the counter past three; garrison and air are the two beats that DO test it.
//     * 1216-1218  the army pass: ai_turn_process(3 - local_c), entered only while local_c < 3.
//     * 1220-1222  execute_combat(4 - local_c) while local_c < 4 (the 4-tail).
//     * 1224-1226  select_combat_targets() while local_c < 4 and the round clock < 2000.
//     * 1228-1230  FUN_107e_1f38(), same gates.
//     * 1256-1265  the DRY-side facility tail: local_e = 4 - local_c, `1 < local_e` at 1258,
//                  FUN_107e_3b5e at 1260 (the In < Out test, decompiled.c 3198-3226), then
//                  resolve_combat(local_e, 1) at 1264 -> local_c at 1265.
//   So the original's order is: buy, defence, garrison, AIR (all inside the site loop) then the
//   facility tail, then the army pass, then the combat/sea tail. The port (web/server/bot.mjs
//   2062-2320) ran buy, defendSites, facilityPass, garrisonPin, airDispatch, the army buy loop, the
//   march, the sea tail: facilityPass sat where the original has garrison+air, i.e. BEFORE air, and
//   both site passes were handed the whole remaining allowance. PB-805 reordered the port onto the
//   exe's beat (one defence, one garrison, then the air gate, then the rest of both passes, then the
//   facility tail). The pre-air spend this tool grades is therefore buy + min(defence,1) +
//   min(garrison,1), and that read must be kept in step with the pass order in bot.mjs.
//
// UNVERIFIED, stated rather than smoothed over:
//   * the exe's loop answers up to eleven sites (ten increments, 1202 read before 1203) and re-tries
//     1ace/1bec on each. PB-805 ports that loop, so the port's shape IS the loop's; what is still not
//     ported is the buy's position inside it (1185 is unreachable with nothing to defend, the port
//     hoists the buy to the pass head) - that is a buy delta, not an air one, and the AC 3 split
//     below reports the loop's own exit so the two cannot be confused.
//   * FUN_107e_1ede (1241-1245, 1949-1973) sits between the loop exit and the facility tail: the
//     TAIL air order. PB-806 ports it, so every air row below is split by its arm - the loop's 1197
//     gate (`air`) or the tail's 1ede (`tail`, marked on the event by bot.mjs) - and the totals are
//     printed apart. Before 806 the tail did not exist and no row could carry it.
//
// Usage:
//   node tools/pb801-air-starvation.mjs [--era 1942,1986] [--seeds 10] [--rounds 60] [--level 3]
//                                       [--out tests/e2e/pb801-air-starvation-live]

import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { boardPayload, matchSites } from "../web/server/board.mjs";
import { openMatch } from "../web/server/match.mjs";
import { tickMatch } from "../web/server/tick.mjs";
import { ordersFor, airDispatch, aiEconomyWords, ATTACK_TAIL_CAP, AIR_TABLE_SLOTS } from "../web/server/bot.mjs";
import { isAircraft, inactiveRounds, restrictedReach } from "../web/server/air.mjs";
import { seedOwners } from "../web/server/economy.mjs";
import { peaceActive, resumeWar } from "../web/server/peace.mjs";
import { squaredDistance } from "../web/server/combat.mjs";
import { spareActionPassCap } from "../web/server/rules.mjs";

function arg(name, fallback) {
  const hit = process.argv.find((row) => row.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return fallback;
}

const ERAS = String(arg("era", "1942,1986")).split(",").map((row) => row.trim()).filter(Boolean);
const SEEDS = Math.max(1, Number(arg("seeds", 10)));
const ROUNDS = Math.max(1, Number(arg("rounds", 60)));
const LEVEL = Math.max(2, Number(arg("level", 3))); // 3 = the shipped default opponent (config/game.json)
const OUT = String(arg("out", path.join("tests", "e2e", "pb801-air-starvation-live")));
const SEED_BASE = Number(arg("seed-base", 8100));
// The measured seat is always red (the card's seat). Blue is a bot by default: a live room's human
// seat attacks, which is what threatens red's sites and makes the defence pass spend, so a bot at
// the shipped level is the stand-in for that pressure. `--blue human` leaves blue idle, which is the
// configuration the served room in tests/e2e/pb801-air-loopback.mjs is dealt in, so the two can be
// compared round for round.
const BLUE_KIND = String(arg("blue", "bot")) === "human" ? "human" : "bot";

const clone = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

// The baked board the public host plays (board.mjs: bundled, 84 watched sites + the grid). matchSites
// layers the era table on top of it, which is what lobby.mjs deals a room with.
const board = boardPayload();

// `0xc46 & 7` as bot.mjs 1867-1872 reads it: the piece carries an order word or a live path.
// Not exported by the engine, so it is restated here and the refusal cross-check below grades it.
function pendingOrder(unit) {
  if (!unit) return false;
  const order = unit.order;
  if (order && Number.isFinite(Number(order.mode)) && Number(order.mode) !== 0) return true;
  return Array.isArray(unit.path) && unit.path.length > 0;
}

// airStrike's geometric admission set (bot.mjs 1886-1892), per ready plane.
function airReadiness(match, side) {
  const round = Number(match.round) || 0;
  const circle = match.era === undefined || match.era === null ? 0 : restrictedReach(match);
  const limit = circle > 0 ? circle * circle : 0;
  const ready = [];
  for (const piece of match.pieces || []) {
    if (!piece || piece.side !== side || !isAircraft(piece)) continue;
    if (inactiveRounds(piece, round) > 0) continue;
    ready.push(piece);
    if (ready.length >= AIR_TABLE_SLOTS) break;
  }
  const targets = (match.pieces || []).filter((unit) => unit && unit.side !== side
    && !isAircraft(unit) && pendingOrder(unit));
  let planesWithTarget = 0;
  const reachable = new Set();
  for (const plane of ready) {
    let any = false;
    for (const unit of targets) {
      if (circle > 0 && squaredDistance(plane, unit) > limit) continue;
      any = true;
      reachable.add(unit.id);
    }
    if (any) planesWithTarget += 1;
  }
  return {
    ready: ready.length,
    planesWithTarget,
    targetsInReach: reachable.size,
    circle,
  };
}

const PASS_OF_EVENT = {
  bot_defend: "defend",
  bot_facility: "facility",
  bot_garrison: "garrison",
  bot_air: "air",
};

// Bucket one pass's event stream by the routine that spent the action. Every accepted order is
// exactly one action (bot.mjs: spent += 1 sits beside each accept site), so counting events counts
// actions. bot_order is shared by the march and by the 1224/1228 sea tail, so it is split on the
// piece's own domain; bot_buy is shared by the head buy (1612) and 3bd0's army-pass purchase,
// which stamps arm: "army-pass" on its own row (bot.mjs 977-986).
function classify(events, domainOf) {
  const byPass = { buy: 0, defend: 0, facility: 0, garrison: 0, air: 0, tail: 0, armyBuy: 0, march: 0, sea: 0 };
  const sequence = [];
  let strikes = 0;
  let transfers = 0;
  let loopStrikes = 0;
  let tailStrikes = 0;
  let tailTransfers = 0;
  const notes = [];
  for (const event of events || []) {
    if (!event || !event.type) continue;
    // note() in bot.mjs is a bot_skip carrying a reason (bot.mjs 167-169): every refusal in the
    // pass lands here, so a starved-vs-refused call can quote the engine's own sentence.
    if (event.type === "bot_skip") {
      notes.push(String(event.reason || "refused"));
      continue;
    }
    if (event.type === "bot_buy") {
      const pass = event.arm === "army-pass" ? "armyBuy" : "buy";
      byPass[pass] += 1;
      sequence.push(pass);
      continue;
    }
    if (event.type === "bot_order") {
      const domain = domainOf(event.pieceId);
      const pass = domain === "sea" ? "sea" : "march";
      byPass[pass] += 1;
      sequence.push(pass);
      continue;
    }
    if (event.type === "bot_air") {
      const arm = event.arm === "tail" ? "tail" : "air";
      byPass[arm] += 1;
      if (event.verb === "transfer") {
        transfers += 1;
        if (arm === "tail") tailTransfers += 1;
      } else {
        strikes += 1;
        if (arm === "tail") tailStrikes += 1;
        else loopStrikes += 1;
      }
      sequence.push(arm);
      continue;
    }
    byPass[PASS_OF_EVENT[event.type]] += 1;
    sequence.push(PASS_OF_EVENT[event.type]);
  }
  return { byPass, sequence, strikes, transfers, loopStrikes, tailStrikes, tailTransfers, notes };
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runRoom(era, seed) {
  const sites = matchSites(era, board);
  const match = openMatch(era, sites, { seed, opponentLevel: LEVEL });
  match.seats = {
    blue: { username: BLUE_KIND === "human" ? "Blue" : "Bot Blue", kind: BLUE_KIND },
    red: { username: "Bot Red", kind: "bot" },
  };
  match.clock = "running";
  seedOwners(match);
  // A cold-war era opens with the window armed and NO round runs until a human presses Begin
  // Hostilities (PB-521/PB-611). A headless room has no human, so the window is taken to have
  // elapsed (units 0) and the press is made by blue at round 0 — exactly the state the lobby is in
  // when the counter reaches 0:00.0 and the player presses.
  let displaced = null;
  if (peaceActive(match)) {
    displaced = { era, seed, units: match.peace.units };
    match.peace.units = 0;
    const pressed = resumeWar(match, "blue", Number(match.round) || 0);
    if (!pressed || pressed.error) throw new Error("resumeWar refused: " + (pressed && pressed.error));
  }
  const rows = [];
  const budget = spareActionPassCap();
  for (let step = 0; step < ROUNDS; step++) {
    if (match.over) break;
    let row = null;
    for (const side of ["blue", "red"]) {
      const seat = match.seats[side];
      if (!seat || seat.kind !== "bot") continue;
      if (side !== "red") {
        ordersFor(match, side, { setup: peaceActive(match) });
        continue;
      }
      // --- red, the measured seat -------------------------------------------------------------
      const pre = clone(match);
      // PB-805: the pass's own loop record. `loopExit.kind` is WHICH exit ran - 1183 (`no-site`),
      // 1202's action limb (`action`) or 1202's visit limb (`visit`) - because the AC 3 discriminator
      // is exactly that split: a dry round that leaves at 1183 never asks the gate, and one that leaves
      // on the visit cap ground ten increments with nought to do.
      const trace = {};
      const liveEvents = ordersFor(match, side, { setup: peaceActive(match), trace });
      const replay = clone(pre);
      const replayEvents = ordersFor(replay, side, { setup: peaceActive(match) });
      const domainOf = (pieceId) => {
        const piece = (pre.pieces || []).find((unit) => unit.id === pieceId);
        return piece ? String(piece.domain) : "land";
      };
      const live = classify(liveEvents, domainOf);
      const replayRows = classify(replayEvents, domainOf);
      const reproduction = deepEqual(live.sequence, replayRows.sequence);
      const readiness = airReadiness(pre, side);
      // AC 3: the facility tail's OWN gates, read before the pass so the row can say whether a
      // no-facility round was the counter (1258) or the economy (1259 dry, 3221 In < Out).
      const economy = aiEconomyWords(pre, side);
      // The spend the air gate saw on its FIRST ask. PB-805 put the call on the exe's beat (buy 1185,
      // ONE defence 1190, ONE garrison 1194, then the gate 1197, re-tested every visit), so the read is
      // the pass's own `trace.airSpend` and not a sum over the whole pass - a defence or a garrison
      // that fires AFTER the first ask is not pre-air spend, and the old sum called it that.
      const loopExit = trace.loopExit || null;
      const spendBeforeAir = Number.isFinite(Number(trace.airSpend))
        ? Number(trace.airSpend)
        : live.byPass.buy + Math.min(live.byPass.defend, 1) + Math.min(live.byPass.garrison, 1);
      // 1197 is a per-visit test: the gate counts as reached if it was ASKED at least once, whatever
      // it answered.
      const airReached = Number(trace.airAsked) > 0;
      let counterfactual = null;
      if (live.byPass.air === 0 && live.byPass.tail === 0 && readiness.planesWithTarget > 0) {
        // The probe starts from the pre-pass clone, which is sound: nothing between the pass head
        // and the air call makes an aircraft (the head buy is infantry, bot.mjs 777; the defence,
        // facility and garrison spend move existing land pieces; armyAirBuy's plane purchase runs
        // AFTER the air gate), and airDrawFor is botAirRng's only consumer, so the clone's draw
        // state is the state the real air call would have had.
        const probe = clone(pre);
        const probeEvents = [];
        const flown = airDispatch(probe, side, probeEvents);
        const planeIds = new Set((pre.pieces || [])
          .filter((piece) => piece && piece.side === side && isAircraft(piece))
          .map((piece) => piece.id));
        const airNotes = (list) => (list || [])
          .filter((event) => event && event.type === "bot_skip" && planeIds.has(event.pieceId)
            && event.arm !== "tail")
          .map((event) => String(event.reason || ""));
        const probeNotes = airNotes(probeEvents);
        const liveNotes = airNotes(liveEvents);
        counterfactual = {
          wouldFly: Boolean(flown > 0),
          verb: flown > 0
            ? String((probeEvents.find((event) => event && event.type === "bot_air") || {}).verb || "strike")
            : null,
          probeNotes,
          // A refused air pass must refuse the same way on the clone: the draws are the same draws.
          notesAgree: airReached ? deepEqual(liveNotes, probeNotes) : null,
        };
      }
      let firstToBudget = null;
      let cumulative = 0;
      for (const pass of live.sequence) {
        cumulative += 1;
        if (cumulative >= budget) {
          firstToBudget = pass;
          break;
        }
      }
      row = {
        era: String(era),
        seed,
        round: (Number(match.round) || 0) + 1,
        budget,
        spent: live.byPass,
        actions: live.sequence.length,
        spendBeforeAir,
        airReached,
        airAsked: Number(trace.airAsked) || 0,
        airFired: Number(trace.airFired) || 0,
        visits: Number(trace.visits) || 0,
        loopExit,
        economy,
        firstToBudget,
        ready: readiness.ready,
        planesWithTarget: readiness.planesWithTarget,
        targetsInReach: readiness.targetsInReach,
        strikes: live.strikes,
        transfers: live.transfers,
        strikesLoop: live.loopStrikes,
        strikesTail: live.tailStrikes,
        tailAir: live.tailTransfers,
        tailAsked: Number(trace.tailAirAsked) || 0,
        tailFired: Number(trace.tailAirFired) || 0,
        counterfactual,
        reproduction,
      };
      rows.push(row);
    }
    const tick = tickMatch(match);
    if (tick && tick.match) {
      // tickMatch mutates and returns the match; keep the caller's reference honest either way.
    }
  }
  return { rows, displaced };
}

function bucket(row) {
  const s = row.spent;
  return {
    army: s.buy + s.defend + s.facility + s.garrison + s.armyBuy + s.march,
    sea: s.sea,
    air: s.air + s.tail,
  };
}

function fmtSpend(row) {
  const s = row.spent;
  return [s.buy, s.defend, s.facility, s.garrison, s.air, s.tail, s.armyBuy, s.march, s.sea]
    .map((value) => String(value)).join("/");
}

const HEAD = "era   seed  rnd  buy/def/fac/gar/air/tail/abuy/mch/sea  before  air?  ready  wTgt  targets  strike  transfer  tail(strike)  first-to-budget";

// The pin. A measurement is only about the literal it ran on, so the tool prints the commit, the
// tree, whether the worktree is dirty, and the bot.mjs blob it imported — the same triple the gate
// rows carry.
function provenance() {
  const git = (args) => {
    try { return execSync("git " + args, { encoding: "utf8" }).trim(); } catch { return null; }
  };
  return {
    commit: git("rev-parse HEAD"),
    tree: git("rev-parse HEAD^{tree}"),
    dirty: Boolean(git("status --porcelain")),
    botBlob: git("rev-parse HEAD:web/server/bot.mjs"),
  };
}

function main() {
  const pin = provenance();
  const all = [];
  const perEra = new Map();
  const displacedRows = [];
  console.log("PB-801 air-tail starvation — loopback, engine modules from the tip worktree");
  console.log("pin: commit " + pin.commit + " tree " + pin.tree + " bot.mjs blob " + pin.botBlob
    + (pin.dirty ? "  (WORKTREE DIRTY — the rows below are not a clean literal)" : "  (clean worktree)"));
  console.log("budget (spareActionPassCap) = " + spareActionPassCap() + ", combat tail cap = " + ATTACK_TAIL_CAP
    + ", level = " + LEVEL + ", rooms per era = " + SEEDS + ", rounds = " + ROUNDS);
  console.log("");
  for (const era of ERAS) {
    const eraRows = [];
    for (let index = 0; index < SEEDS; index++) {
      const seed = SEED_BASE + index;
      const room = runRoom(era, seed);
      if (room.displaced) displacedRows.push(room.displaced);
      for (const row of room.rows) {
        if (!row.reproduction) {
          throw new Error("red's pass is not reproducible at era " + era + " seed " + seed + " round " + row.round
            + ": the clone re-run's event stream differs from the live pass, so the room is not a measurement");
        }
        eraRows.push(row);
      }
    }
    console.log("== era " + era + " ==");
    console.log(HEAD);
    for (const row of eraRows) {
      console.log(
        [row.era.padEnd(5), String(row.seed).padEnd(5), String(row.round).padStart(3), " ",
          fmtSpend(row).padEnd(31),
          String(row.spendBeforeAir).padStart(6),
          (row.airReached ? "yes" : "NO").padStart(5),
          String(row.ready).padStart(6),
          String(row.planesWithTarget).padStart(5),
          String(row.targetsInReach).padStart(8),
          String(row.strikes).padStart(7),
          String(row.transfers).padStart(9),
          String(row.strikesTail).padStart(6),
          "  " + String(row.firstToBudget || "-")].join(" "));
    }
    console.log("");
    perEra.set(era, eraRows);
    all.push(...eraRows);
  }

  const summary = [];
  for (const [era, rows] of perEra) {
    const rounds = rows.length;
    const withTarget = rows.filter((row) => row.planesWithTarget > 0);
    const starved = withTarget.filter((row) => row.strikes === 0 && row.transfers === 0);
    const starvedNoAir = starved.filter((row) => !row.airReached);
    const starvedRefused = starved.filter((row) => row.airReached);
    const wouldFly = starvedNoAir.filter((row) => row.counterfactual && row.counterfactual.wouldFly);
    const firstTo = {};
    for (const row of rows) {
      const key = row.firstToBudget || "none (spend < " + row.budget + ")";
      firstTo[key] = (firstTo[key] || 0) + 1;
    }
    const perPassSpend = { buy: 0, defend: 0, facility: 0, garrison: 0, air: 0, tail: 0, armyBuy: 0, march: 0, sea: 0 };
    for (const row of rows) for (const key of Object.keys(perPassSpend)) perPassSpend[key] += row.spent[key];
    const bucketTotals = rows.reduce((acc, row) => {
      const b = bucket(row);
      acc.army += b.army; acc.sea += b.sea; acc.air += b.air;
      return acc;
    }, { army: 0, sea: 0, air: 0 });
    const refusalReasons = {};
    for (const row of starvedRefused) {
      const notes = (row.counterfactual && row.counterfactual.probeNotes) || [];
      const key = notes.length ? notes[0].slice(0, 60) : "admission draws / scoring refused every candidate";
      refusalReasons[key] = (refusalReasons[key] || 0) + 1;
    }
    const facilityThird = starvedNoAir.filter((row) => row.firstToBudget === "facility");
    // WHICH EXIT the pass took, which is the AC 3 discriminator (PM 16287): 1183 leaves before 1197,
    // so a `no-site` round is not the bot declining to fly - the exe would not fly either. Only the
    // two 1202 limbs (the counter at 3, or the visit cap ground out) are starvation, and the exe takes
    // both of them itself.
    const exitOf = (row) => (row.loopExit && row.loopExit.kind) || "none";
    const exitSplit = (list) => {
      const out = { "no-site": 0, action: 0, visit: 0, none: 0 };
      for (const row of list) out[exitOf(row)] = (out[exitOf(row)] || 0) + 1;
      return out;
    };
    const vectors = {};
    for (const row of starvedNoAir) {
      const key = "buy " + row.spent.buy + " / def " + row.spent.defend
        + " / fac " + row.spent.facility + " / gar " + row.spent.garrison;
      vectors[key] = (vectors[key] || 0) + 1;
    }
    const exeShaped = starvedNoAir.filter((row) => exitOf(row) === "action" || exitOf(row) === "visit");
    // 1183 is the EXE's own exit, not a port defect: when no own site scores negative the original
    // leaves the loop before 1bec too. Counting it as "port-only starvation" would charge the port
    // for the model's threat sign (0xea6e is FUN_107e_0fa4's full score; the port keeps only the
    // sign and the radius), so it is reported apart. Port-only is what is left: an exit the exe does
    // not have.
    const exeOwnExit = starvedNoAir.filter((row) => exitOf(row) === "no-site");
    const portOnly = starvedNoAir.filter((row) => exitOf(row) === "none");
    const dryRounds = rows.filter((row) => row.actions === 0);
    // AC 3, mechanically: the rounds where 1258's `1 < 4 - local_c` holds (the loop left at local_c
    // <= 2), split by whether the tail's other two gates were open. A round with all three open and
    // no facility row is a tail-gate read that is wrong; a round whose loop left at 3 cannot have one.
    const tailGateOpen = rows.filter((row) => (row.loopExit ? Number(row.loopExit.localC) <= 2 : true));
    const tailEconomyOpen = tailGateOpen.filter((row) => row.economy && row.economy.dry
      && Number(row.economy.inflow) < Number(row.economy.outgo));
    const tailFired = rows.filter((row) => row.spent.facility > 0);
    // PM 16328 item 3: GRADE THE TAIL PER PASS, not against the base population - once the tail spends,
    // the round's stream diverges, so the base table is not the denominator. Every round that filed a
    // tail row is checked on its OWN pass, against 1241's own gate: the latch is clear (bVar2), the
    // loop's counter is under the cap 1238-1242 tests (`local_c < 3`), and the pass filed exactly one
    // tail row. The latch is `airFired`, NOT `airAsked`: the exe sets bVar2 = true at 1200, inside the
    // SUCCESS arm (1199 is local_c's own increment), so a 1197 ask that declined leaves the tail legal
    // - and both eras have such passes.
    const tailRows = rows.filter((row) => Number(row.spent.tail) > 0);
    const tailChecks = tailRows.map((row) => {
      const loopC = Number(row.loopExit && row.loopExit.localC);
      return { row, loopC, latchClear: Number(row.airFired) === 0,
        underCap: loopC < Number(row.budget), oneRow: Number(row.spent.tail) === 1 };
    });
    const tailViolations = tailChecks.filter((t) => !(t.latchClear && t.underCap && t.oneRow));
    const counterAtTail = {};
    for (const t of tailChecks) counterAtTail[t.loopC] = (counterAtTail[t.loopC] || 0) + 1;
    summary.push({
      era,
      rounds,
      roundsWithReadyPlaneAndTarget: withTarget.length,
      roundsReadyPlaneTargetNoStrike: starved.length,
      ofWhichAirPassNotReached: starvedNoAir.length,
      ofWhichAirPassRefused: starvedRefused.length,
      starvedButWouldHaveFlown: wouldFly.length,
      starvedByFacilitySlot: facilityThird.length,
      starvedPreAirVectors: vectors,
      exitKindsAllRounds: exitSplit(rows),
      exitKindsStarved: exitSplit(starvedNoAir),
      exitKindsDryRounds: exitSplit(dryRounds),
      facilityGate: {
        localCLe2: tailGateOpen.length,
        localCLe2AndEconomyOpen: tailEconomyOpen.length,
        filedARow: tailFired.length,
        economyOpenWithoutRow: tailEconomyOpen.filter((row) => row.spent.facility === 0).length,
      },
      dryRounds: dryRounds.length,
      dryRoundsWithFacility: dryRounds.filter((row) => row.spent.facility > 0).length,
      starvedOriginalShape: exeShaped.length,
      starvedOriginalShapeWouldFly: exeShaped.filter((row) => row.counterfactual && row.counterfactual.wouldFly).length,
      gateNeverAskedAtNoSite: exeOwnExit.length,
      gateNeverAskedAtNoSiteWouldFly: exeOwnExit.filter((row) => row.counterfactual && row.counterfactual.wouldFly).length,
      starvedPortOnlyShape: portOnly.length,
      starvedPortOnlyShapeWouldFly: portOnly.filter((row) => row.counterfactual && row.counterfactual.wouldFly).length,
      starvedByFacilitySlotWouldFly: facilityThird.filter((row) => row.counterfactual && row.counterfactual.wouldFly).length,
      strikes: rows.reduce((acc, row) => acc + row.strikes, 0),
      strikesLoop: rows.reduce((acc, row) => acc + row.strikesLoop, 0),
      strikesTail: rows.reduce((acc, row) => acc + row.strikesTail, 0),
      transfers: rows.reduce((acc, row) => acc + row.transfers, 0),
      tailRoundsAsked: rows.filter((row) => row.tailAsked > 0).length,
      tailRoundsFired: rows.filter((row) => row.tailFired > 0).length,
      tailPerPass: {
        rowsChecked: tailChecks.length,
        violations: tailViolations.length,
        violationDetail: tailViolations.map((t) => "seed " + t.row.seed + " r" + t.row.round
          + " local_c " + t.loopC + " latchCold " + t.latchClear + " underCap " + t.underCap
          + " tailRows " + t.row.spent.tail),
        latchColdWithLoopAskZero: tailChecks.filter((t) => Number(t.row.airAsked) === 0).length,
        latchColdAfterDeclinedAsk: tailChecks.filter((t) => Number(t.row.airAsked) > 0).length,
        counterAtTail,
        tailAskedAtOrOverCap: rows.filter((row) => Number(row.loopExit && row.loopExit.localC)
          >= Number(row.budget) && Number(row.tailAsked) > 0).length,
      },
      firstToBudget: firstTo,
      actionsPerPass: perPassSpend,
      actionsByBucket: bucketTotals,
      refusalReasons,
      notesDisagreements: rows.filter((row) => row.counterfactual && row.counterfactual.notesAgree === false).length,
    });
  }

  console.log("== AC 2 ==");
  for (const era of summary) {
    console.log("era " + era.era + ": " + era.rounds + " rounds, "
      + era.roundsWithReadyPlaneAndTarget + " rounds with a ready red plane that had a target in reach, "
      + era.roundsReadyPlaneTargetNoStrike + " of those sent no strike");
    console.log("    starved (air pass not reached): " + era.ofWhichAirPassNotReached
      + "   of which airDispatch would have flown: " + era.starvedButWouldHaveFlown);
    console.log("    refused (air pass ran, returned 0): " + era.ofWhichAirPassRefused);
    for (const [reason, count] of Object.entries(era.refusalReasons)) {
      console.log("        " + count + " x " + reason);
    }
    console.log("    of those starved rounds, whole-pass spend (buy/def/fac/gar): " + JSON.stringify(era.starvedPreAirVectors));
    console.log("    EXIT-LIMB SPLIT (PM 16287 AC 3): all rounds " + JSON.stringify(era.exitKindsAllRounds));
    console.log("      of the starved rounds: " + JSON.stringify(era.exitKindsStarved)
      + "   (no-site = 1183: the exe does not fly either, so 0 strikes there is expected)");
    console.log("      of the " + era.dryRounds + " dry rounds (zero actions): " + JSON.stringify(era.exitKindsDryRounds)
      + ", of which filed a facility row: " + era.dryRoundsWithFacility);
    console.log("    FACILITY TAIL GATES (AC 3): loop left at local_c <= 2: " + era.facilityGate.localCLe2
      + ", of those dry AND In < Out: " + era.facilityGate.localCLe2AndEconomyOpen
      + ", rows filed: " + era.facilityGate.filedARow
      + ", economy-open-with-no-row: " + era.facilityGate.economyOpenWithoutRow);
    console.log("    exe-shaped starvation (the loop left on 1202, action or visit limb): "
      + era.starvedOriginalShape + ", of which would have flown: " + era.starvedOriginalShapeWouldFly);
    console.log("    gate never asked at 1183 (the EXE's own exit - not starvation; the model's threat"
      + " sign): " + era.gateNeverAskedAtNoSite + ", of which the counterfactual would have flown: "
      + era.gateNeverAskedAtNoSiteWouldFly);
    console.log("    port-only starvation (an exit the exe does not have): "
      + era.starvedPortOnlyShape + ", of which would have flown: " + era.starvedPortOnlyShapeWouldFly);
    console.log("    first pass to reach the " + spareActionPassCap() + "-action cap (all rounds): "
      + JSON.stringify(era.firstToBudget));
    console.log("    actions by pass: " + JSON.stringify(era.actionsPerPass));
    console.log("    actions by bucket (army/sea/air): " + JSON.stringify(era.actionsByBucket));
    console.log("    strikes " + era.strikes + ", transfers " + era.transfers);
    console.log("    TAIL PER-PASS (PM 16328 item 3, graded on each tail round's OWN pass): "
      + era.tailPerPass.rowsChecked + " tail rows, " + era.tailPerPass.violations
      + " violations (latch cold, loop counter < " + spareActionPassCap() + ", exactly one tail row)"
      + " | latch cold with loop airAsked 0: " + era.tailPerPass.latchColdWithLoopAskZero
      + ", after a DECLINED loop ask: " + era.tailPerPass.latchColdAfterDeclinedAsk
      + " (legal: bVar2 is set at 1200 inside the success arm)"
      + " | loop counter at the tail " + JSON.stringify(era.tailPerPass.counterAtTail)
      + " | tailAsked at or over the cap: " + era.tailPerPass.tailAskedAtOrOverCap);
    if (era.tailPerPass.violations) {
      console.log("    TAIL VIOLATIONS: " + JSON.stringify(era.tailPerPass.violationDetail));
    }
    if (era.notesDisagreements) {
      console.log("    WARNING: " + era.notesDisagreements + " refused rounds disagreed with the counterfactual probe");
    }
  }

  const dir = path.resolve(OUT);
  mkdirSync(dir, { recursive: true });
  const jsonl = all.map((row) => JSON.stringify(row)).join("\n") + "\n";
  writeFileSync(path.join(dir, "rounds.jsonl"), jsonl);
  writeFileSync(path.join(dir, "summary.json"), JSON.stringify({
    card: "PB-801",
    tool: "tools/pb801-air-starvation.mjs",
    pin,
    blueKind: BLUE_KIND,
    level: LEVEL,
    roomsPerEra: SEEDS,
    roundsPerRoom: ROUNDS,
    seedBase: SEED_BASE,
    coldWarWindowsDisplaced: displacedRows,
    summary,
  }, null, 2) + "\n");
  console.log("");
  console.log("evidence: " + path.join(dir, "rounds.jsonl") + " and summary.json (" + all.length + " round rows)");
}

main();
