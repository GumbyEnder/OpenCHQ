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
import { boardPayload, matchSites } from "../../web/server/board.mjs";
import { openMatch } from "../../web/server/match.mjs";
import { tickMatch } from "../../web/server/tick.mjs";
import { seedOwners, buy, peacePay } from "../../web/server/economy.mjs";
import { canPlace, placementMask } from "../../web/server/placement.mjs";
import { holderOf } from "../../web/server/capitals.mjs";
import { ordersFor } from "../../web/server/bot.mjs";
import { peaceActive, resumeWar } from "../../web/server/peace.mjs";
import { issueOrder, planOrder } from "../../web/server/move.mjs";
import { priceOf, peaceRules } from "../../web/server/rules.mjs";

const ERA = "1986";
const HOME = "Moscow";
const ROUNDS = Number(process.env.PROBE_ROUNDS || 400);
const LEVEL = Number(process.env.PROBE_LEVEL || "3") || null;
// OM 15130 §2 (option a): red is the ROOM's red. The room calls
// botOrders(match, side, { setup: peaceActive(match) }) once per round (lobby.mjs:2668) while its
// peace stands for r0/r1, so red gets ONE setup pass at this deal cadence, not the nine the old AC
// gave it. Blue's purse needs no lever: both seats open on the same openMatch cash (50000) here and
// in the room, so this probe and the live leg spend from the same purse.
const PASSES = Number(process.env.PROBE_SETUP_PASSES ?? 1);
// The deal seed. The leg reads the room's own seed back off its frame (PB-650 capitalSeed), so a
// live comparison pins PROBE_SEED to it; 57 is the AC (a) seed the old ruling named.
const SEED = Number(process.env.PROBE_SEED || 57);
// OM 15130 §2 (option a), the literal form: RED_LOG replays the ROOM's own logged red actions.
// The server prints them under OPENCHQ_DEBUG=1 ("bot <id> r<N> buy <kind> at <x>,<y>" and
// "bot <id> r<N> order <piece> -> <x>,<y>"), which is the only place red's pass survives: the seat
// frame carries no red orders and a seat-side poll misses the rounds between polls. The room's r1
// pass is NINE buys in one call, and one botOrders() call in this probe buys one - which is why the
// log, not the call shape, is the honest red.
const RED_LOG = process.env.RED_LOG || "";
const redByRound = new Map();
if (RED_LOG) {
  const fs = await import("node:fs");
  for (const line of fs.readFileSync(RED_LOG, "utf8").split("\n")) {
    const buyM = line.match(/^bot \S+ r(\d+) buy (\w+) at (\d+),(\d+)\s*$/);
    const ordM = line.match(/^bot \S+ r(\d+) order (\S+) -> (\d+),(\d+)\s*$/);
    const hit = buyM || ordM;
    if (!hit) continue;
    const round = Number(hit[1]);
    const act = buyM
      ? { kind: "buy", unit: buyM[2], x: Number(buyM[3]), y: Number(buyM[4]) }
      : { kind: "order", piece: ordM[2], x: Number(ordM[3]), y: Number(ordM[4]) };
    if (!redByRound.has(round)) redByRound.set(round, []);
    redByRound.get(round).push(act);
  }
}
const redCensus = { applied: 0, refused: 0, rounds: [...redByRound.keys()] };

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

// OM 15151 §3(a): THE PAGE'S OWN LEGAL-CELL RULE. A buy the server ACCEPTS stands on a cell whose
// placement-mask byte is 1: the page paints 1 as the ready box and 2/3 as the unready ones (PB-165,
// manual p.14), and canPlace refuses anything but 1 with "<site> isn't ready: it will be ready at
// round N". The old helper asked canPlace per cell - the same predicate, re-derived 43,520 times -
// and the drift that cost PB-717 its 40-round table was on the LEG's side: it sorted the mask
// without reading the byte and clicked a box=2 Smolensk four cells from Moscow while the nearest
// ready cell stood 24 out. Both arms now read the mask the page reads, with the leg's own standoff
// (>= 4 from the capital) and its own occupancy rule (no piece of any layer on the cell), so the
// probe buys where the leg clicks.
function nearestLegal(m, side, kind, cell, standoff = 4) {
  const mask = placementMask(m, side, kind, board);
  if (mask.error) return null;
  const w = Number(mask.width) || WIDTH;
  const taken = new Set((m.pieces || []).filter((p) => p.id !== undefined && p.id !== null)
    .map((p) => Number(p.x) + "," + Number(p.y)));
  let best = null;
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < w; x++) {
      if (mask.mask[y * w + x] !== 1) continue;
      if (taken.has(x + "," + y)) continue;
      const d = cheb({ x, y }, cell);
      if (d < standoff) continue;
      if (best && d >= best.d) continue;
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

// OM 15151 §3: the probe's own purchase log, in the same shape the leg now prints - applied and
// refused counted by the server's own sentence. Both arms buy through the same rule now, so a
// refusal here and a refusal in the leg mean the same thing.
const buyCensus = { applied: 0, refused: 0, noCell: 0, byReason: {} };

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
    if (!at) { buyCensus.noCell += 1; tried.push({ kind, why: "no ready cell" }); continue; }
    const bought = buy(m, side, kind, at.x, at.y, board);
    if (bought && !bought.error && bought.piece) {
      state.bought += 1;
      buyCensus.applied += 1;
      return { piece: bought.piece.id, kind, at: at.x + "," + at.y, d: at.d, purseBefore: purse, tried };
    }
    buyCensus.refused += 1;
    const why = (bought && bought.error) || "(no sentence)";
    buyCensus.byReason[why] = (buyCensus.byReason[why] || 0) + 1;
    tried.push({ kind, at: at.x + "," + at.y, d: at.d, why });
  }
  return { wait: "the purse covers a kind but the buy was refused", tried };
}

function arm(m, site, label) {
  const rally = { x: wrapX(Number(site.x) - RALLY_SHORT), y: Number(site.y) };
  const state = { bought: 0 };
  const commits = [];
  const buys = [];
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

    if (RED_LOG) {
      // replay the room's red pass for THIS round, action for action
      for (const act of redByRound.get(Number(m.round)) || []) {
        if (act.kind === "buy") {
          const b = buy(m, "red", act.unit, act.x, act.y, board);
          if (b && !b.error) redCensus.applied += 1; else redCensus.refused += 1;
        } else {
          const plan = planOrder(m, "red", act.piece, act.x, act.y);
          if (plan && !plan.error) { issueOrder(m, "red", act.piece, act.x, act.y); redCensus.applied += 1; }
          else redCensus.refused += 1;
        }
      }
    } else {
      // the room's own line (lobby.mjs:2668): setup only while its peace stands
      ordersFor(m, "red", { setup: peaceActive(m) });
    }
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
console.log("SEED " + SEED + (RED_LOG ? " RED_LOG=" + RED_LOG : " red=botOrders"));
console.log("DEALT blueLand=" + land(m0, "blue").length + " redPieces=" + (m0.pieces || []).filter((p) => p.side === "red").length
  + " level=" + (LEVEL || "default") + " nearestLegalInfantry=" + JSON.stringify(nearestLegal(m0, "blue", "infantry", site))
  + " nearestLegalTank=" + JSON.stringify(nearestLegal(m0, "blue", "tank", site)));

const runs = [];
for (const passes of [0, PASSES]) {
  const m = dealt();
  const s = siteOf(m, capByName(m, HOME));
  const beforeIds = new Set((m.pieces || []).map((p) => p.id));
  if (peaceActive(m)) {
    const setupPasses = RED_LOG ? 0 : passes;
    for (let i = 0; i < setupPasses; i++) {
      try { ordersFor(m, "red", { setup: true }); } catch { /* a refusal is a fact about the purse */ }
    }
    // OM 15137 §3, measured on the pinned leg: the room's cold war runs its whole mandatory window
    // and pays the peacetime tick for all of it (T-035: 250 per tick, 2 ticks a second, both seats).
    // The probe used to zero the counter and resume at once, which left BOTH seats ~64.6 k short of
    // the room at r1 - and from the deal's 50 k neither the room's nine-body red r1 pass nor blue's
    // per-round wave buys are affordable, so the two arms could never spend alike.
    const pr = peaceRules();
    const win = Number((pr.mandatoryUnits || {})[ERA] || 0);
    const secs = pr.unitsPerSecond > 0 ? win / pr.unitsPerSecond : 0;
    if (secs > 0) peacePay(m, secs);
    m.peace.units = 0;
    resumeWar(m, "blue", m.round);
    console.log("PEACE-PAY " + ERA + " " + secs.toFixed(3) + " s -> cash blue="
      + (m.sides.blue && m.sides.blue.cash) + " red=" + (m.sides.red && m.sides.red.cash));
  }
  const coldWarBuys = (m.pieces || []).filter((p) => !beforeIds.has(p.id)).map((p) => p.kind + "@" + p.x + "," + p.y);
  console.log("DEAL setupPasses=" + passes + " redPieces=" + (m.pieces || []).filter((p) => p.side === "red").length
    + " coldWarBuys=" + JSON.stringify(coldWarBuys));
  runs.push(arm(m, s, passes === 0 ? "CONTROL" : "ASSERVED"));
}

// The verdict, in the shape the ruling asked for: both deals commit and both take the capital.
const green = runs.every((r) => r.commitRow && r.moscowRow);
console.log("RED-CENSUS " + JSON.stringify({ ...redCensus, deals: runs.length }));
console.log("PROBE-CENSUS " + JSON.stringify({ ...buyCensus, deals: runs.length }));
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
