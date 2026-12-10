// PB-717 probe: the 1986 blue arm re-aimed as WAVES (PB-717 ruling, room 15089).
//
//   node tests/e2e/pb717-waves-probe.mjs                 # seed 57, 1986, level 3, both deals
//   PB717_MUT_CAP_ONE=1 node tests/e2e/pb717-waves-probe.mjs   # the AC (c) mutant: one body only
//   PROBE_ROUNDS=400 PROBE_LEVEL=3 node tests/e2e/pb717-waves-probe.mjs
//
// No browser and no server: the shipped engine is driven the way a room drives it (bot orders, then
// one tick), exactly as tests/e2e/pb715-garrison-probe.mjs does, so every line below is a property
// of the commit under the worktree.
//
// The ruling (OM 15089) on the PB-715 record:
//   1) the buy floor is legal behaviour, not a defect - infantry cannot be placed within 4 of
//      Moscow because that ground is enemy territory (Manual p.31), so the nearest LEGAL cell to
//      Moscow is 15-16 out. buyNear's relocation is therefore not touched.
//   2) the blue arm is re-aimed as WAVES, not a one-shot r0 buy: every round the purse allows,
//      buy at the nearest legal cell to Moscow (15-16 out), preferring a tank whenever the purse
//      covers one and falling back to infantry. Stage at the 3-cell rally. The near7 >= 4 commit
//      gate is UNCHANGED.
//   3) AC (a): probe seed 57, 1986, level 3, both deals - commit lines > 0 and Moscow blue by r400.
//      AC (c): the mutant that caps blue at one tank must RED the capital rows.
//
// Two deals, both played by the same re-aimed arm:
//   CONTROL  - the bot takes no cold-war setup passes (Moscow undefended at the deal;
//              pb715's control arm still wins at r44 with the old one-piece march).
//   ASSERVED - the bot takes its nine cold-war passes exactly as pb715 measured them.
// A line per deal: BLUE r<n>: land=<count> ... every round (AC (d) asks for the land count per
// round and the first commit round), then the ARM line with the commit lines and the verdict.
import { readFileSync } from "node:fs";
import { boardPayload, matchSites } from "../../web/server/board.mjs";
import { openMatch } from "../../web/server/match.mjs";
import { tickMatch } from "../../web/server/tick.mjs";
import { seedOwners, buy } from "../../web/server/economy.mjs";
import { canPlace } from "../../web/server/placement.mjs";
import { holderOf } from "../../web/server/capitals.mjs";
import { ordersFor } from "../../web/server/bot.mjs";
import { peaceActive, resumeWar } from "../../web/server/peace.mjs";
import { issueOrder, planOrder } from "../../web/server/move.mjs";
import { priceOf } from "../../web/server/rules.mjs";

const ERA = "1986";
const HOME = "Moscow";
const ROUNDS = Number(process.env.PROBE_ROUNDS || 400);
const LEVEL = Number(process.env.PROBE_LEVEL || "3") || null;
const PASSES = Number(process.env.PROBE_SETUP_PASSES ?? 9);
// AC (a) as ruled in OM 15115 §2: the probe's red must be the ROOM's red - same r1 batch, same pass
// cadence. The room's red is not a policy this file can restate: it buys nine pieces at r1 and then
// one a pass every ~22 rounds (measured off the room's own server log, host-ops/openchq/pb717/
// pb717-server.log: r1 x9, then r17, r39, r61, r83, r106, r128, r150, r172, r195), and its purse is
// the two minutes of cold-war cash the probe's instant `resumeWar` never accrues. So the probe
// REPLAYS the room's logged buys and orders at the rounds the room issued them (RED_LOG), and the
// seed is the room's own deal seed (PROBE_SEED), read off /api/debug/room by the live leg.
const SEED = Number(process.env.PROBE_SEED || 57) || 57;
const RED_LOG = process.env.RED_LOG || "";
const RED_ROOM = process.env.RED_ROOM || "";
const ROOM_ACTIONS = (() => {
  if (!RED_LOG) return null;
  const byRound = new Map();
  const text = readFileSync(RED_LOG, "utf8");
  let kept = 0, dropped = 0;
  for (const line of text.split("\n")) {
    const m = line.match(/^bot (\S+) r(\d+) (buy|order|facility) (.*)$/);
    if (!m) continue;
    if (RED_ROOM && m[1] !== RED_ROOM) { dropped += 1; continue; }
    const round = Number(m[2]);
    const rest = m[4];
    let action = null;
    const buyHit = rest.match(/^([a-z]+) at (\d+),(\d+)/);
    if (m[3] === "buy" && buyHit) action = { type: "buy", kind: buyHit[1], x: Number(buyHit[2]), y: Number(buyHit[3]) };
    const orderHit = rest.match(/^(\S+) -> (\d+),(\d+)/);
    if (m[3] === "order" && orderHit) action = { type: "order", piece: orderHit[1], x: Number(orderHit[2]), y: Number(orderHit[3]) };
    if (!action) continue;
    kept += 1;
    if (!byRound.has(round)) byRound.set(round, []);
    byRound.get(round).push(action);
  }
  // A log that parsed to nothing is NOT "red does nothing": it is a broken instrument, and a probe
  // that plays on would measure the blue arm against an empty opponent and call it the room.
  if (kept === 0) {
    console.error("PROBE_RED_LOG_EMPTY " + RED_LOG + " (room " + (RED_ROOM || "*") + "): no bot buy/order rows matched - refusing to play");
    process.exit(66);
  }
  return { byRound, kept, dropped, source: RED_LOG, room: RED_ROOM || "*" };
})();
const CAP_ONE = process.env.PB717_MUT_CAP_ONE === "1";
const COMMIT_NEAR = 4;   // the gate the ruling keeps unchanged
const COMMIT_RANGE = 7;  // idem
const RALLY_SHORT = 3;   // the 3-cell rally, unchanged

const board = boardPayload();
const WIDTH = Number(board.width) || 320;

const caps = (m) => (m.capitalSet && Array.isArray(m.capitalSet.list) ? m.capitalSet.list : []);
const capByName = (m, name) =>
  caps(m).find((c) => String(c.name).toLowerCase() === name.toLowerCase()) || null;
const siteOf = (m, cap) => (m.sites || []).find((s) => Number(s.id) === Number(cap.siteId)) || null;
const land = (m, side) => (m.pieces || []).filter((p) => p.side === side && p.domain === "land");
const cheb = (a, b) => Math.max(Math.abs(Number(a.x) - Number(b.x)), Math.abs(Number(a.y) - Number(b.y)));
const wrapX = (x) => ((Number(x) % WIDTH) + WIDTH) % WIDTH;

function dealt() {
  const options = { handicapSide: "red", seed: SEED };
  if (LEVEL) options.opponentLevel = LEVEL;
  const m = openMatch(ERA, matchSites(ERA), options);
  m.clock = "running";
  m.seats = { blue: { kind: "human" }, red: { kind: "bot" } };
  seedOwners(m);
  return m;
}

// The nearest LEGAL cell to the capital for this kind, as the placement module sees it. The floor
// is the map's own (enemy ground is 0 in the mask), never a number this probe invents: measured at
// the deal, the nearest legal land cell for both kinds is d=15 of Moscow.
function nearestLegal(m, side, kind, cell) {
  let best = null;
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      const d = cheb({ x, y }, cell);
      if (best && d >= best.d) continue;
      if (canPlace(m, side, kind, x, y, board).error) continue;
      best = { x, y, d };
    }
  }
  return best;
}

// The staging band: every cell exactly RALLY_SHORT out from the capital, nearest to the piece first.
// The rally is a PLACE, not a single cell - pb715's own arm ordered everything at one cell, and the
// first arrival (Tank 1) then made every later order refuse with "Another piece holds that cell", so
// the column stood still at 15 and 25 cells while the gate never saw four pieces inside seven.
function rallyBand(site, piece, exclude) {
  const cells = [];
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      if (cheb({ x, y }, site) !== RALLY_SHORT) continue;
      if (exclude.has(x + "," + y)) continue;
      cells.push({ x, y, d: piece ? cheb(piece, { x, y }) : 0 });
    }
  }
  return cells.sort((a, b) => a.d - b.d);
}

// One round's buy: tank whenever the purse covers one, else infantry, at the nearest legal cell.
// `mutant` stops the arm at one body - the AC (c) cap.
function waveBuy(m, side, cell, state) {
  if (CAP_ONE && state.bought > 0) return { wait: "the AC (c) mutant caps blue at one body" };
  const purse = Number((m.sides || {})[side] && m.sides[side].cash);
  const order = [];
  if (Number.isFinite(purse) && purse >= priceOf("tank")) order.push("tank");
  if (Number.isFinite(purse) && purse >= priceOf("infantry")) order.push("infantry");
  if (!order.length) return { wait: "purse " + purse + " covers neither kind" };
  const tried = [];
  for (const kind of order) {
    const at = nearestLegal(m, side, kind, cell);
    if (!at) { tried.push({ kind, why: "no legal cell" }); continue; }
    const bought = buy(m, side, kind, at.x, at.y, board);
    if (bought && !bought.error && bought.piece) {
      state.bought += 1;
      return { piece: bought.piece.id, kind, at: at.x + "," + at.y, d: at.d, purseBefore: purse, tried };
    }
    tried.push({ kind, at: at.x + "," + at.y, d: at.d, why: bought && bought.error });
  }
  return { wait: "the purse covers a kind but the buy was refused", tried };
}

// Apply the room's own logged red actions for one round. A buy the board refuses and an order whose
// piece is gone are RECORDED, never silently dropped: a replay that diverges from the room has to
// say where.
function applyRoomActions(m, actions, failures) {
  if (!actions || !actions.length) return;
  for (const a of actions) {
    if (a.type === "buy") {
      const bought = buy(m, "red", a.kind, a.x, a.y, board);
      if (!bought || bought.error) {
        failures.push({ round: Number(m.round) + 1, type: "buy", kind: a.kind, at: a.x + "," + a.y, why: (bought && bought.error) || "refused" });
      }
    } else if (a.type === "order") {
      const piece = (m.pieces || []).find((p) => p.id === a.piece);
      if (!piece) { failures.push({ round: Number(m.round) + 1, type: "order", piece: a.piece, why: "piece not in this board" }); continue; }
      const planned = planOrder(m, "red", a.piece, a.x, a.y);
      if (!planned || planned.error) failures.push({ round: Number(m.round) + 1, type: "order", piece: a.piece, to: a.x + "," + a.y, why: (planned && planned.error) || "refused" });
      else issueOrder(m, "red", a.piece, a.x, a.y);
    }
  }
}

function arm(m, site, label, seedFailures = []) {
  const rally = { x: wrapX(Number(site.x) - RALLY_SHORT), y: Number(site.y) };
  const state = { bought: 0 };
  const commits = [];
  const buys = [];
  const redFailures = seedFailures;
  const perRound = [];
  let captured = null;
  let nearestBlueLand = null;
  let firstCommitRound = null;

  // The arm's own first wave: whatever blue holds at the deal is staged at the rally too, so the
  // opening pieces are a wave rather than a one-per-round feed.
  const occupied = () => new Set((m.pieces || []).filter((p) => p.domain === "land").map((p) => p.x + "," + p.y));
  const stage = (pieces) => {
    let ok = 0;
    for (const p of pieces) {
      if (cheb(p, site) <= COMMIT_RANGE) continue; // already staged, inside the gate's own band
      for (const cell of rallyBand(site, p, occupied())) {
        const plan = planOrder(m, "blue", p.id, cell.x, cell.y);
        if (!plan || plan.error) continue;
        issueOrder(m, "blue", p.id, cell.x, cell.y);
        ok += 1;
        break;
      }
    }
    return ok;
  };
  stage(land(m, "blue"));

  for (let round = 1; round <= ROUNDS; round++) {
    // Wave buy, then the gate, then the red seat's own orders and one tick - the page's order.
    const spent = waveBuy(m, "blue", site, state);
    if (spent.piece) buys.push({ round: m.round, ...spent });
    const mine = land(m, "blue");
    const near = mine.filter((p) => cheb(p, site) <= COMMIT_RANGE);
    const idle = mine.filter((p) => !(p.path || []).length && !p.fighting);
    if (near.length >= COMMIT_NEAR) {
      let ordered = 0;
      for (const p of idle) {
        const plan = planOrder(m, "blue", p.id, site.x, site.y);
        if (plan && !plan.error) { issueOrder(m, "blue", p.id, site.x, site.y); ordered += 1; }
      }
      if (ordered > 0) {
        if (firstCommitRound === null) firstCommitRound = m.round;
        commits.push({ round: m.round, near: near.length, ordered, land: mine.length });
      }
    } else if (idle.length) {
      stage(idle);
    }

    // PB-717 AC (a): the room's own red, replayed at the room's rounds. A logged "rN" row was
    // issued while the match stood at N-1, i.e. BEFORE the tick that makes round N, so it is applied
    // here, ahead of tickMatch.
    if (ROOM_ACTIONS) applyRoomActions(m, ROOM_ACTIONS.byRound.get(m.round + 1), redFailures);
    else ordersFor(m, "red", { setup: false });
    tickMatch(m);

    for (const p of land(m, "blue")) {
      const d = cheb(p, site);
      if (nearestBlueLand === null || d < nearestBlueLand) nearestBlueLand = d;
    }
    if (captured === null && holderOf(m, caps(m).find((c) => c.name === HOME)) === "blue") captured = m.round;
    perRound.push({ round: m.round, land: land(m, "blue").length, near7: land(m, "blue").filter((p) => cheb(p, site) <= COMMIT_RANGE).length });
    // AC (d): the blue land count per round, printed for every round the arm plays.
    console.log("BLUE " + label + " r" + m.round + ": land=" + perRound[perRound.length - 1].land
      + " near7=" + perRound[perRound.length - 1].near7
      + (spent.piece ? " buy=" + spent.kind + "@" + spent.at + "(d=" + spent.d + ")" : "")
      + (commits.length && commits[commits.length - 1].round === m.round ? " COMMIT" : ""));
    if (captured !== null || m.over) break;
  }

  const result = {
    label,
    mutantCapOne: CAP_ONE,
    buys: buys.length,
    firstBuy: buys[0] || null,
    commits: commits.length,
    commitLines: commits,
    firstCommitRound,
    capturedAtRound: captured,
    over: Boolean(m.over),
    winner: m.winner || null,
    holder: holderOf(m, caps(m).find((c) => c.name === HOME)),
    rounds: m.round,
    nearestBlueLandDist: nearestBlueLand,
    blueLandPerRound: perRound.map((r) => r.land),
    redReplay: ROOM_ACTIONS ? { source: ROOM_ACTIONS.source, room: ROOM_ACTIONS.room, actions: ROOM_ACTIONS.kept, failed: redFailures } : null,
    blueLandLast: perRound[perRound.length - 1] || null,
  };
  // The two capital rows AC (a) names, graded here so the run itself reds.
  const commitRow = commits.length > 0;
  const moscowRow = result.holder === "blue";
  console.log("ARM " + JSON.stringify(result));
  console.log("ROW " + label + " commit-lines>0=" + (commitRow ? "GREEN" : "RED")
    + " moscow-blue-by-r" + ROUNDS + "=" + (moscowRow ? "GREEN" : "RED")
    + " firstCommitRound=" + firstCommitRound + " held=" + result.holder);
  return { result, commitRow, moscowRow };
}

// ---- the board as dealt, and the two deals ------------------------------------------------
const m0 = dealt();
const cap = capByName(m0, HOME);
const site = siteOf(m0, cap);
console.log("BOARD " + JSON.stringify(caps(m0).map((c) => {
  const s = siteOf(m0, c);
  return { name: c.name, cell: [s.x, s.y], holder: holderOf(m0, c) };
})));
console.log("DEALT blueLand=" + land(m0, "blue").length + " redPieces=" + (m0.pieces || []).filter((p) => p.side === "red").length
  + " level=" + (LEVEL || "default") + " nearestLegalInfantry=" + JSON.stringify(nearestLegal(m0, "blue", "infantry", site))
  + " nearestLegalTank=" + JSON.stringify(nearestLegal(m0, "blue", "tank", site)));

const runs = [];
// With RED_LOG there is ONE deal: the room's own. Its nine r1 buys are the log's r1 rows, applied
// while the war is still cold, so the probe cannot substitute a policy for them.
const deals = ROOM_ACTIONS ? [{ passes: 0, label: "ROOM" }]
  : [{ passes: 0, label: "CONTROL" }, { passes: PASSES, label: "ASSERVED" }];
const dealFailures = [];
for (const deal of deals) {
  const passes = deal.passes;
  const m = dealt();
  const s = siteOf(m, capByName(m, HOME));
  const beforeIds = new Set((m.pieces || []).map((p) => p.id));
  if (peaceActive(m)) {
    if (ROOM_ACTIONS) applyRoomActions(m, ROOM_ACTIONS.byRound.get(1), dealFailures);
    else for (let i = 0; i < passes; i++) {
      try { ordersFor(m, "red", { setup: true }); } catch { /* a refusal is a fact about the purse */ }
    }
    m.peace.units = 0;
    resumeWar(m, "blue", m.round);
  }
  const coldWarBuys = (m.pieces || []).filter((p) => !beforeIds.has(p.id)).map((p) => p.kind + "@" + p.x + "," + p.y);
  console.log("DEAL setupPasses=" + passes + " redPieces=" + (m.pieces || []).filter((p) => p.side === "red").length
    + " coldWarBuys=" + JSON.stringify(coldWarBuys));
  runs.push(arm(m, s, deal.label, dealFailures));
}

// The verdict, in the shape the ruling asked for: both deals commit and both take the capital.
const green = runs.every((r) => r.commitRow && r.moscowRow);
console.log("VERDICT " + (green ? "GREEN" : "RED") + " "
  + JSON.stringify(runs.map((r) => ({
    deal: r.result.label,
    buys: r.result.buys,
    commits: r.result.commits,
    firstCommitRound: r.result.firstCommitRound,
    capturedAtRound: r.result.capturedAtRound,
    holder: r.result.holder,
    blueLandLast50: r.result.blueLandPerRound.slice(-50, -49).concat(r.result.blueLandPerRound.slice(-1))[0],
    blueLandEnd: r.result.blueLandLast && r.result.blueLandLast.land,
    nearestBlueLandDist: r.result.nearestBlueLandDist,
  }))));
if (CAP_ONE) {
  // AC (c): the mutant caps blue at one body, so the capital rows MUST red.
  console.log("MUTANT cap-one " + (green ? "SURVIVED (BAD: the rows did not catch it)" : "RED (the capital rows caught the cap)"));
  process.exit(green ? 1 : 0);
}
process.exit(green ? 0 : 1);
