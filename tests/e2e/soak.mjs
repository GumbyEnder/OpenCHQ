// PB-628: the full-game soak. One solo war against the computer, played from the first round to
// a game end (a capital win, a capital loss, or the round cap and a resignation) with no human.
//
//   node tests/e2e/soak.mjs --era 1942 --seed 1                     # local, cap 600, speed 6
//   node tests/e2e/soak.mjs --url=http://127.0.0.1:8094 --cap 40    # a short rehearsal
//   tests/e2e/live-with-token.sh --url=https://<host> -- node tests/e2e/soak.mjs --era 1942
//
// What it is for: the per-card legs prove one rule each on a fixture. This one plays a whole war
// and keeps asking the questions a player's war cannot answer after the fact - is the purse still a
// number, is any piece standing somewhere impossible, does cargo agree with the ground it is on,
// does the round counter only go up. A war that reaches its end with every answer clean is the
// baseline the other eras are compared against (PB-629..632).
//
// The policy is deliberately simple, and it is a POLICY, not a rule:
//   * buys: while the seat can afford a unit the era sells, buy the dearest land kind it can pay
//     for (tank before infantry) at the READY friendly cell nearest the nearest enemy capital, and
//     buy an aircraft whenever one is affordable and the seat has none ready (PB-639/PM 14166 §3:
//     the fourth-purchase cadence waited on land buys that a short purse never made).
//     PB-631: where the era charges oil, the buy is also gated on the fuel ledger - a piece is
//     only bought if every piece can still move one cell a round after it, because 2023 bought 26
//     tanks against 3 fields and went `dry` at r6 with 347,850 cash in hand;
//   * marches: every idle land piece is sent toward its nearest enemy-held capital in hops, because
//     the original refuses a route whose ground costs more than a march (Manual p.21, path cost
//     100): a single order from Washington to Berlin is refused, a 24-cell hop is not. Each hop is
//     attempted at 24/16/10/6/3 cells and then at the capital itself, and the first the server
//     accepts is the order. PB-631: while production cannot cover the standing bill, the nearest
//     oil field is the objective instead of the capital, a piece that still carries a path but
//     has not moved a cell for STALL_ROUNDS is re-ordered rather than left waiting, and a piece the
//     side cannot pay to walk is PARKED (no order this round) so the walkers never deepen a deficit
//     it opened short on - a parked piece is not a stall (PM 13908 §1);
//   * sea pieces are left in port: the policy does not run a navy, and this harness grades the
//     ground war plus the purse, not combined-arms play. A ground piece ordered across water is
//     cargo on the lanes, which is the land order's own sea leg, not a navy.
//
// PB-632 (PM 13986 §3): `dry` is a TERMINAL outcome. The moment the seat's oil reserve hits the dry
// threshold the leg ends with endReason "dry" and is closed by a resignation like a cap; a dry side's
// pieces are exempt from the stall clock (a dry meter blocks movement, so a stopped scout is a bill,
// not a stuck path), and the run is SOAK_OK when nothing else reds. A dry leg is evidence about the
// deal's fuel, not a harness failure.
//
// HOW AN ACTION REACHES THE SERVER. A buy is the player's own path - the Buy panel's row arms the
// placement mask, and a canvas click at a legal cell sends the purchase. Orders go through
// window.__chq.send, the page's own send(), because a 600-round soak cannot afford a hover and a
// click per order and keep pace with a 0.6 s clock. Both are the same wire ops the page sends.
//
// --seed seeds the POLICY (which hop distance is tried first, tie-breaks between equal cells).
// The server's own per-match seed is minted inside openMatch (PB-486) and the bot op carries no
// seed field, so a browser launch cannot pin it; when the room frame or /api/debug/room exposes it
// the report records it, and the report says which seed is which. For 1942 the capitals come from
// the era table, not the roll, so the war the policy plays is the same either way.
//
// Exits 0 when the war reached an end AND the invariants held AND the page raised no error AND no
// request answered 5xx. The JSON report is the record: rounds, end reason, final owners and cash,
// one row per round, every violation with its round, page errors, 5xx, and the log path.

import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";
// PB-631 re-cut: the deal pin is checked through the SAME in-process path the capital_open node test
// pins - openMatch + seedOwners over the era's own site list - so a pin is graded by the rule that
// dealt the board, not by a copy of a frame.
import { matchSites } from "../../web/server/board.mjs";
import { openMatch } from "../../web/server/match.mjs";
import { seedOwners } from "../../web/server/economy.mjs";
// PB-631: the buy gate, the park rule and PB-632's exploration live in one pure module so a node
// test (and its mutant) can feed them frames instead of playing a 600-round war.
import { STALL_ROUNDS as POLICY_STALL, enemyCapitals, nearestOf, marchable, oilTargets, mayBuy, oilLine, pickOrders, affordableMovers, stallWatches, hopCells, stalledFor as policyStalledFor, waypoints, sightMap, markSighted, exploreTargets, seatFrameLeaksCapital, capitalDistanceSquared, CAPITAL_MIN_DIST2, CONCEALED_ERA, airBuyWanted, buyGoal, fuelFirst, airOrders, airTransfers, airRadius } from "./soak-policy.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
function arg(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) return process.argv[index + 1];
  return fallback;
}

const BASE = String(arg("url", process.env.E2E_URL || process.env.CHQ_BASE || "http://127.0.0.1:8094")).replace(/\/+$/, "");
const ERA = String(arg("era", "1942"));
const SEED = Number(arg("seed", "1")) || 1;
const CAP = Math.max(1, Number(arg("cap", "600")) || 600);
const WANT_SPEED = Math.min(6, Math.max(0, Number(arg("speed", "6"))));
const STALL_MS = Math.max(5000, Number(arg("stall-ms", "45000")) || 45000);
// The wall-clock deadline is a fuse, not a schedule: the cap is what ends a war this policy cannot
// finish. A run that trips the fuse is RED (end reason "deadline") - it never reads as a cap.
const MAX_MS = Number(arg("max-ms", "0")) || Math.max(600000, Math.ceil((CAP / 0.6) * 1000) + 240000);
const HEADED = process.argv.includes("--headed");
const QUIET = process.argv.includes("--quiet");
// PB-631 re-cut (PM 13908 §3): the deal pin. `--deal-pin <file>` takes the capitals a previous run
// reported and refuses a board that differs; `--capital-seed <n>` pins the match seed itself. Both
// feed the SAME path the capital_open node test uses (openMatch + seedOwners, in-process), so a pin
// is checked against the rule that dealt it and not against a copy of the frame.
const DEAL_PIN_IN = String(arg("deal-pin", ""));
const CAPITAL_SEED = Number(arg("capital-seed", "0")) || null;

const STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.resolve(arg("out", path.join(here, "soak-" + ERA + "-" + STAMP)));
mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, "soak.log");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const lines = [];
function log(message) {
  const line = new Date().toISOString() + " " + message;
  lines.push(line);
  appendFileSync(LOG, line + "\n");
  if (!QUIET) console.log(message);
}

// ---- policy RNG (--seed) ---------------------------------------------------
// A tiny LCG: the hop order and the cell tie-break must be reproducible from the seed alone, and
// nothing else in the run depends on chance.
let rngState = (SEED >>> 0) || 1;
function rand() {
  rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
  return rngState / 4294967296;
}
function shuffle(list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---- board geometry (the server's own grid) --------------------------------
const WIDTH = 320;
const HEIGHT = 136;
const WASTELAND = 14;
const water = (id) => Number.isInteger(id) && id >= 0 && id <= 2;
const wrapX = (x) => ((Number(x) % WIDTH) + WIDTH) % WIDTH;
const wrapDelta = (to, from) => {
  const raw = Number(to) - Number(from);
  return ((raw % WIDTH) + WIDTH) % WIDTH > WIDTH / 2 ? ((raw % WIDTH) + WIDTH) % WIDTH - WIDTH : ((raw % WIDTH) + WIDTH) % WIDTH;
};
const cheb = (a, b) => Math.max(Math.abs(wrapDelta(b.x, a.x)), Math.abs(Number(b.y) - Number(a.y)));

// ---- state ------------------------------------------------------------------
const run = {
  harness: "soak.mjs",
  card: "PB-628",
  base: BASE,
  era: ERA,
  seed: SEED,
  cap: CAP,
  speed: WANT_SPEED,
  startedAt: new Date().toISOString(),
  endReason: null,
  winner: null,
  result: null,
  rounds: { start: 0, end: 0, played: 0 },
  perRound: [],
  violations: [],
  pageErrors: [],
  server5xx: [],
  buys: [],
  orders: { accepted: 0, refused: 0 },
  // PB-631 AC (b): one row per piece, so "ordered once and never again" is measured, not assumed.
  ordersByPiece: {},
  reorders: 0,
  // PB-639: every mission the policy ordered, the server's answer, and the strike/battle lines the
  // wire carried back. `refused` is a policy bug (range checked before the order) made visible.
  missions: { ordered: 0, accepted: 0, refused: 0, strikes: 0, transfers: 0, lines: [], rows: [] },
  supply: [],
  actions: { roundsWithBuy: 0, roundsWithOrder: 0 },
  // PB-630: the cold-war arm this run saw, if any (null for wartime eras like 1942).
  peace: null,
  // PB-631: the round the whole ground army stopped moving, if it did (a red).
  stall: null,
  // PB-631 re-cut: the pieces the policy parked (standing still because the side cannot pay to walk
  // them) and the rounds it parked any. A parked piece is not a stall (PM 13908 §1).
  parks: { rounds: 0, pieces: 0, ids: {} },
  // PB-631 re-cut: the deal pin. `capitals` is what the seat frame showed at open; `capitalSeed` and
  // `reproduced` are filled after the war from the finished film, through capital_open's own path.
  deal: {
    era: ERA,
    // Filled from capital_open's own answer at open (file / rolled / generated) - capitalRows(9999)
    // says "none" because the concealed year has no era table, and a `none` there silently skipped
    // the post-run seed read that makes a pin replayable.
    source: null,
    capitalSeed: CAPITAL_SEED,
    capitals: [],
    pin: DEAL_PIN_IN ? { file: DEAL_PIN_IN, matched: null } : null,
    reproduced: null,
    note: null,
  },
  // PB-632: the concealed-start evidence. `dealCheck` is the server-side answer (the room dump at
  // open, the film's start state at the end); `capitalSeen` the round red's capital first entered
  // Blue's view; `explore` the coverage the sweep bought.
  dealCheck: null,
  capitalSeen: null,
  dry: null,
  track: [],
  capitalDistance: null,
  explore: { waypoints: 0, seenCells: 0, unseenWaypoints: 0, orders: 0, byWhy: { oil: 0, capital: 0, explore: 0 } },
  // PB-632 fuel-first: every OIL-arm order this run attempted, so the gate can read the wells it
  // went for and why each attempt ended the way it did. `reason` is `refused` when every hop rung
  // was refused (the engine's own answer), `accepted` when the piece took a path.
  oilTries: [],
  final: null,
  screenshots: [],
  logPath: LOG,
};
const seen5xx = new Set();
const violations = run.violations;

function violation(round, rule, detail) {
  const entry = { round: Number(round), rule, detail };
  violations.push(entry);
  log("VIOLATION r" + entry.round + " " + rule + " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)));
}

// One projection of the room, taken inside the page so the poll does not ship a whole frame.
const FRAME = () => {
  const room = window.__chq.room();
  if (!room) return null;
  const seat = room.seat || null;
  const cash = seat ? seat.cash : null;
  return {
    round: Number(room.round),
    clock: room.clock,
    speed: Number(room.speed),
    era: String(room.era ?? ""),
    over: Boolean(room.over),
    winner: room.winner ?? null,
    you: room.you,
    cash,
    cashIsNumber: typeof cash === "number" && Number.isFinite(cash),
    // PB-631: the OIL column the page draws. `demand` is the round's bill (cities + standing
    // pieces + air), `held` the reserve; the policy keeps the army it can move inside `in`.
    fuel: seat && Number.isFinite(Number(seat.fuel)) ? Number(seat.fuel) : null,
    oil: seat && seat.oil
      ? {
          in: Number(seat.oil.in),
          out: Number(seat.oil.out),
          // `demand` is null in the free eras (1918/1942 list a budget but never pay it). Number(null)
          // is 0, which read as "fixed bill is negative" and made the policy chase oil fields and
          // park armies in wars whose fuel costs nothing. Keep the null and the era's own `uses`.
          demand: seat.oil.demand === null || seat.oil.demand === undefined ? null : Number(seat.oil.demand),
          held: Number(seat.oil.held),
          unmet: seat.oil.unmet === true,
          short: seat.oil.short === true,
          uses: seat.oil.uses === true,
          wells: Number(seat.oil.wells),
        }
      : null,
    // PB-639: the air arm the seat may fly this round, straight off the seat payload (airBriefing):
    // id, cell, ready, roundsLeft, the two circles, and whether it has a strip to fly from. The
    // policy orders only what `ready` allows, so an inactive plane is never the subject of a refusal.
    air: (seat && Array.isArray(seat.air) ? seat.air : []).map((p) => ({
      id: p.id,
      x: Number(p.x),
      y: Number(p.y),
      ready: p.ready === true,
      roundsLeft: Number(p.roundsLeft),
      canFly: p.canFly !== false,
      restrictedReach: p.restrictedReach === null || p.restrictedReach === undefined ? null : Number(p.restrictedReach),
      reach: p.reach === null || p.reach === undefined ? null : Number(p.reach),
      base: p.base || null,
    })),
    pieces: (room.pieces || []).map((p) => [
      p.id, p.side, p.domain, p.kind, Number(p.x), Number(p.y), p.transport === true,
      Array.isArray(p.path) ? p.path.length : 0, Boolean(p.fighting), Number(p.strength),
    ]),
    sites: (room.sites || []).map((s) => [s.id, s.kind, s.type ?? null, s.owner ?? null, s.name, Number(s.x), Number(s.y)]),
    capitals: (room.capitalList || []).map((c) => [c.siteId, c.name, c.owner ?? null]),
    shop: (room.shop || []).map((s) => [s.kind, s.price, s.domain, s.refused || null]),
    result: room.result
      ? { reason: room.result.reason ?? null, winner: room.result.winner ?? null, lastCapital: (room.result.lastCapital && room.result.lastCapital.name) || null }
      : null,
    // PB-630: the cold war is a real state the round counter cannot leave, so the harness has to
    // read it. 1986 opens at 2:00.0 of mandatory peace (PB-507) and 2023 at 5:00.0; the counter
    // is real time, not rounds, and the war begins only after it reads zero AND a seat resumes.
    peace: room.peace
      ? {
          active: room.peace.active === true,
          coldWar: room.peace.coldWar === true,
          seconds: Number(room.peace.seconds),
          units: Number(room.peace.units),
          canResume: room.peace.canResume === true,
          label: room.peace.label ?? null,
        }
      : null,
    note: room.note || "",
  };
};
const frame = () => page.evaluate(FRAME);

// ---- invariants (AC b) ------------------------------------------------------
// Everything here reads the seat's own frame: the pieces the seat can see, the sites every seat can
// see, the purse, the round. It never asks the server to explain itself, so a violation is always
// something a player could have seen.
function checkFrame(f, board, previousRound) {
  const round = f.round;
  // 1. the purse is a number and never negative.
  if (!f.cashIsNumber) violation(round, "cash", "the seat's cash is not a finite number (wire value " + JSON.stringify(f.cash) + ")");
  else if (f.cash < 0) violation(round, "cash", "the seat's cash went negative: " + f.cash);
  // 2. every visible piece stands on a real cell, on ground a piece may hold, and cargo agrees.
  for (const [id, side, domain, kind, x, y, transport] of f.pieces) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) {
      violation(round, "cell", id + " stands outside the board at " + x + "," + y);
      continue;
    }
    const terrain = board.cells[y * WIDTH + x];
    if (!Number.isInteger(terrain) || terrain < 0 || terrain > 15) {
      violation(round, "cell", id + " stands on a cell with no terrain (id " + JSON.stringify(terrain) + ") at " + x + "," + y);
      continue;
    }
    if (terrain === WASTELAND) violation(round, "cell", id + " stands on wasteland at " + x + "," + y);
    const aircraft = String(kind) === "aircraft";
    if (aircraft) continue; // a plane's cell is its base, and its layer is air
    if (String(domain) === "sea") {
      if (transport) violation(round, "transport", id + " is a sea piece stamped as cargo at " + x + "," + y);
      continue;
    }
    const shouldBeCargo = water(terrain);
    if (Boolean(transport) !== shouldBeCargo) {
      violation(round, "transport", id + " (" + kind + ") at " + x + "," + y + " on terrain " + terrain +
        " is transport=" + Boolean(transport) + " where the ground says " + shouldBeCargo);
    }
  }
  // 3. every city and capital names a holder the game can act on: one of the two sides, or nobody.
  for (const [id, kind, , owner, name] of f.sites) {
    if (kind !== "city" && kind !== "capital") continue;
    if (owner === null || owner === undefined) continue; // neutral is a legal holder
    if (owner !== "blue" && owner !== "red") {
      violation(round, "site-owner", "site " + id + " (" + name + ", " + kind + ") has owner " + JSON.stringify(owner));
    }
  }
  // 4. the round counter only goes up.
  if (Number.isFinite(previousRound) && round < previousRound) {
    violation(round, "round", "the round counter went backwards: " + previousRound + " -> " + round);
  }
}

// ---- the policy -------------------------------------------------------------
const sideOf = (f) => f.you;
const other = (f) => (f.you === "blue" ? "red" : "blue");

// A buy: the Buy panel's row arms the placement mask, the nearest READY cell to the target capital
// is clicked. Ready is mask byte 1 - a city or base this side may build at now; the unready bytes
// (2 and 3) are sites still counting down and the server refuses a purchase there (economy.buy's
// canPlace, no allowUnreadySite), so the policy never offers them.
async function tryBuy(kind, target, aircraft = false) {
  await page.keyboard.press("Escape").catch(() => {});
  const opened = await page.evaluate(() => {
    const button = document.querySelector('#nav button[data-dialog="buy"]');
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }).catch(() => false);
  if (!opened) return { why: "buy panel unavailable" };
  await sleep(90);
  const row = await page.evaluate((wanted) => {
    const node = document.querySelector('button.buyrow[data-kind="' + wanted + '"]');
    if (!node) return { present: false };
    return { present: true, disabled: Boolean(node.disabled), title: node.title || "" };
  }, kind);
  if (!row.present) { await page.keyboard.press("Escape").catch(() => {}); return { why: "row missing" }; }
  if (row.disabled) { await page.keyboard.press("Escape").catch(() => {}); return { why: "row disabled: " + row.title }; }
  await page.click('button.buyrow[data-kind="' + kind + '"]');
  const armed = await page
    .waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 3000, polling: 60 })
    .then(() => true)
    .catch(() => false);
  if (!armed) { await page.keyboard.press("Escape").catch(() => {}); return { why: "placement never armed" }; }

  const cur = await frame();
  const cells = await page.evaluate(() => window.__chq.legalCells(8000));
  const ready = cells.filter((c) => c.ready === true);
  const pool = ready.length ? ready : [];
  const ground = new Set();
  const air = new Set();
  for (const p of cur.pieces) {
    if (String(p[3]) === "aircraft") air.add(p[4] + "," + p[5]);
    else ground.add(p[4] + "," + p[5]);
  }
  const free = pool.filter((c) => (aircraft ? !air.has(c.x + "," + c.y) : !ground.has(c.x + "," + c.y)));
  if (!free.length) { await page.keyboard.press("Escape").catch(() => {}); return { why: "no ready legal cell" }; }
  const pick = free.sort((a, b) => cheb(a, target) - cheb(b, target) || rand() - 0.5)[0];

  const ids = cur.pieces.map((p) => p[0]);
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), pick);
  const viewport = page.viewportSize();
  if (!point || point.x < 2 || point.y < 2 || point.x > viewport.width - 2 || point.y > viewport.height - 2) {
    await page.click("#camFit").catch(() => {});
    await sleep(160);
  }
  const at = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), pick);
  if (!at || at.x < 2 || at.y < 2 || at.x > viewport.width - 2 || at.y > viewport.height - 2) {
    await page.keyboard.press("Escape").catch(() => {});
    return { why: "the cell is off screen" };
  }
  await page.mouse.click(at.x, at.y);
  const landed = await page
    .waitForFunction((known) => {
      const room = window.__chq.room();
      return room && room.pieces.some((p) => !known.includes(p.id));
    }, ids, { timeout: 2500, polling: 60 })
    .then(() => true)
    .catch(() => false);
  const after = await frame();
  const piece = after && after.pieces.find((p) => !ids.includes(p[0]));
  await page.keyboard.press("Escape").catch(() => {});
  if (!landed) {
    const note = after ? String(after.note || "") : "";
    return { why: "no piece landed" + (note ? " (" + note.slice(0, 90) + ")" : "") };
  }
  return { piece, at: piece ? { x: piece[4], y: piece[5] } : pick };
}

// One order through the page's own send(). The server's ack carries `ordered` or an error; either
// way the room frame is what the next poll reads, so the caller verifies the path there.
async function sendOrder(pieceId, cell, id) {
  await page.evaluate((message) => window.__chq.send(message), { op: "order", id, piece: pieceId, x: cell.x, y: cell.y }).catch(() => {});
  await sleep(140);
  const f = await frame();
  const piece = f && f.pieces.find((p) => p[0] === pieceId);
  return { accepted: Boolean(piece && piece[7] > 0), path: piece ? piece[7] : 0 };
}

let orderSeq = 0;
// PB-639: one mission through the page's own send() - the wire op the Air panel's buttons use
// ({op:"mission", piece, mode, to}). A strike is accepted when the plane's own briefing stops saying
// ready (the server charges its rounds, or shot it down); a rebase when the plane's cell moves. A
// refusal leaves the row ready and puts the server's sentence in the frame's note, so the two
// answers cannot be confused with each other.
async function flyMission(plane, mode, cell) {
  run.missions.ordered += 1;
  await page.evaluate((message) => window.__chq.send(message), {
    op: "mission",
    piece: plane.id,
    mode,
    to: { x: Number(cell.x), y: Number(cell.y) },
  }).catch(() => {});
  await sleep(260);
  const after = await frame();
  const events = await page.evaluate(() => (window.__chq.events ? window.__chq.events() : [])).catch(() => []);
  const mine = (Array.isArray(events) ? events : []).filter((e) => e && String(e.pieceId) === String(plane.id));
  const row = after && Array.isArray(after.air) ? after.air.find((p) => String(p.id) === String(plane.id)) : null;
  const moved = Boolean(row) && (Number(row.x) !== Number(plane.x) || Number(row.y) !== Number(plane.y));
  const accepted = Boolean(after) && (mode === "transfer" ? moved : !row || row.ready !== true);
  const lines = mine
    .filter((e) => ["strike", "bomb", "strike_hit", "bomb_hit", "air_mission_failed", "destroyed", "transfer", "cap_while_inactive"].includes(String(e.type)))
    .slice(-4)
    .map((e) => String(e.type) + (e.note ? ": " + String(e.note) : "") + (e.branch ? " (" + e.branch + ")" : ""));
  return { accepted, lines, note: after ? String(after.note || "") : "no frame after the order" };
}


async function marchPiece(piece, target) {
  const from = { x: piece[4], y: piece[5] };
  // The ladder lives in the policy module so the node test can grade the FIRST cell a re-order
  // actually asks for (PM 13908 §2). `--seed` only shuffles the middle rungs.
  const hops = hopCells(from, target, shuffle([24, 16, 10, 6, 3]));
  const tried = new Set();
  for (const hop of hops) {
    const key = wrapX(hop.x) + "," + hop.y;
    if (tried.has(key)) continue;
    tried.add(key);
    if (!Number.isInteger(hop.y) || hop.y < 0 || hop.y >= HEIGHT) continue;
    const cell = { x: wrapX(hop.x), y: hop.y };
    orderSeq += 1;
    const res = await sendOrder(piece[0], cell, "soak-" + orderSeq);
    if (res.accepted) {
      run.orders.accepted += 1;
      return { ok: true, cell, path: res.path };
    }
    run.orders.refused += 1;
  }
  return { ok: false, tried: tried.size };
}

// A round's work: what the seat can afford, who has nothing to do, and whether the fuel bill says
// the army may grow at all (PB-631).
async function act(f) {
  const parkedNow = new Set();
  const you = f.you;
  const mine = f.pieces.filter((p) => p[1] === you);
  // Placement target: the enemy capital nearest the bulk of our own pieces, so a purchase lands
  // where the march already is instead of at the far end of the map.
  const anchor = mine.length
    ? { x: Math.round(mine.reduce((sum, p) => sum + p[4], 0) / mine.length), y: Math.round(mine.reduce((sum, p) => sum + p[5], 0) / mine.length) }
    : { x: 0, y: 0 };
  // PB-631 bill gate (PM 13970 §2, 13975 §3): the goal is keyed on the BILL for the march AND for
  // the buy anchor. A side whose production cannot pay its bill (supply <= fixed) heads for the
  // nearest well; every other side heads for the enemy capital. A concealed start with no capital
  // and no oil arm EXPLORES - a start that aimed at nothing bought nothing and never moved.
  const { goal: warTargets } = buyGoal(f);
  const goal = warTargets.length ? warTargets : exploreTargets(f, seen, grid, { land: landMask });
  if (!goal.length) return { buys: 0, orders: 0 };
  const buyTarget = nearestOf(anchor, goal).target;

  let buys = 0;
  let orders = 0;
  // --- purchases: keep buying while the pool covers the dearest land kind on the shelf AND the
  // fuel ledger can still move the army. A plane is refused when its own standing cost would leave
  // the bill unpaid (supply <= fixed + PER_AIR, PM 13975 §4).
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await frame();
    if (!cur || cur.over) break;
    const land = cur.shop.filter((row) => row[2] === "land" && !row[3] && Number.isFinite(row[1]));
    const airRow = cur.shop.find((row) => String(row[0]) === "aircraft" && !row[3]);
    const buyIndex = run.buys.length;
    let kind = null;
    // frodo 13978 §8.5: the aircraft branch DROPS mayBuy (it asks whether EVERY piece can still
    // move one cell, and on 1986 that is false), and refuses on the bill plus the plane's own
    // standing cost instead. Land buys keep mayBuy untouched below. PB-639 (PM 14166 §3): the plane
    // is bought whenever one is affordable and the seat has none ready - not on the fourth slot.
    if (airRow && airBuyWanted(cur, buyIndex)) kind = "aircraft";
    if (!kind) {
      const affordable = land.filter((row) => cur.cashIsNumber && cur.cash >= row[1]).sort((a, b) => b[1] - a[1]);
      kind = affordable.length ? String(affordable[0][0]) : null;
    }
    if (!kind) break;
    if (kind !== "aircraft" && !mayBuy(cur, kind)) {
      log("buy " + kind + " held: supply " + JSON.stringify(oilLine(cur)) + " cannot move one more piece");
      break;
    }
    const price = (cur.shop.find((row) => String(row[0]) === kind) || [null, null])[1];
    const bought = await tryBuy(kind, buyTarget, kind === "aircraft");
    if (!bought.piece) {
      log("buy " + kind + " refused: " + (bought.why || "unknown"));
      break;
    }
    buys += 1;
    run.buys.push({ round: cur.round, kind, price, id: bought.piece[0], at: bought.at });
    log("buy r" + cur.round + " " + kind + " " + JSON.stringify(bought.at) + " for " + price + " -> " + bought.piece[0]);
  }

  // --- PB-639: the air arm. A ready aircraft strikes the first enemy site or defender inside the
  // restricted circle the SERVER enforces (PB-540's numbers, its own squared metric), and with
  // nothing in the circle it rebases to the friendly strip that gets it closer to the war's goal.
  // Order matters: a strike first (the war is the point), a rebase only when nothing is in range.
  const airNow = await frame();
  if (airNow && !airNow.over) {
    const strikes = airOrders(airNow, { limit: 2 });
    for (const row of strikes) {
      const res = await flyMission(row.plane, "strike", row.target);
      const line = {
        round: Number(airNow.round), mode: "strike", piece: row.plane.id,
        target: { id: row.target.id, name: row.target.name, kind: row.target.kind, x: row.target.x, y: row.target.y, cells: Math.sqrt(row.target.d) },
        radius: row.radius, accepted: res.accepted, lines: res.lines, note: res.note,
      };
      run.missions.rows.push(line);
      if (res.accepted) {
        run.missions.accepted += 1;
        run.missions.strikes += 1;
        const text = "mission r" + airNow.round + " " + row.plane.id + " strike -> " + row.target.x + "," + row.target.y +
          " (" + row.target.kind + " " + row.target.name + ", " + Math.sqrt(row.target.d).toFixed(1) +
          " cells, radius " + row.radius + ")" + (res.lines.length ? " :: " + res.lines.join(" | ") : "");
        run.missions.lines.push(text);
        log(text);
      } else {
        run.missions.refused += 1;
        const text = "mission refused r" + airNow.round + " " + row.plane.id + " strike -> " + row.target.x + "," + row.target.y +
          " (" + (res.note || "the plane stayed ready") + ")";
        run.missions.lines.push(text);
        log(text);
      }
    }
    if (!strikes.length) {
      for (const row of airTransfers(airNow, { goal: warTargets, limit: 1 })) {
        const res = await flyMission(row.plane, "transfer", row.to);
        run.missions.rows.push({
          round: Number(airNow.round), mode: "transfer", piece: row.plane.id,
          to: { x: row.to.x, y: row.to.y, site: row.site.name }, accepted: res.accepted, note: res.note,
        });
        if (res.accepted) {
          run.missions.transfers += 1;
          const text = "rebase r" + airNow.round + " " + row.plane.id + " -> " + row.to.x + "," + row.to.y + " (" + row.site.name + ")";
          run.missions.lines.push(text);
          log(text);
        } else {
          run.missions.refused += 1;
          log("rebase refused r" + airNow.round + " " + row.plane.id + " -> " + row.to.x + "," + row.to.y + " (" + (res.note || "the plane stayed put") + ")");
        }
      }
    }
  }

  // --- the march: idle and stalled land pieces head for the nearest target, one hop at a time.
  // A piece the fuel ledger cannot pay to walk is PARKED: no order this round, and the stall clock
  // does not watch it (PB-631 re-cut, PM 13908 §1). `parkedNow` is this round's set, so the count in
  // the report is the pieces that stood still on purpose rather than by accident.
  const now = await frame();
  if (now && !now.over) {
    for (const row of pickOrders(now, seenAt, { stallRounds: STALL_ROUNDS, limit: 2, seen, waypoints: grid, land: landMask })) {
      if (row.park) {
        parkedNow.add(row.piece[0]);
        continue;
      }
      const res = await marchPiece(row.piece, row.near.target);
      if (res.ok) {
        orders += 1;
        run.ordersByPiece[row.piece[0]] = (run.ordersByPiece[row.piece[0]] || 0) + 1;
        if (row.again) run.reorders += 1;
        if (run.explore.byWhy[row.why] !== undefined) run.explore.byWhy[row.why] += 1;
        log((row.again ? "reorder" : "order") + " r" + now.round + " " + row.piece[0] + " -> " + res.cell.x + "," + res.cell.y + " (path " + res.path + ") toward " + row.near.target.name + " [" + row.why + "]" + (row.again ? " after " + row.stalled + " stalled rounds" : ""));
        if (row.why === "oil") {
          run.oilTries.push({ round: Number(now.round), well: row.near.target.name, siteId: row.near.target.id, piece: row.piece[0], hops: res.tried ?? null, accepted: true, reason: "accepted" });
        }
      } else if (row.why === "oil") {
        run.oilTries.push({ round: Number(now.round), well: row.near.target.name, siteId: row.near.target.id, piece: row.piece[0], hops: res.tried ?? null, accepted: false, reason: "refused" });
        log("oil refused r" + now.round + " " + row.piece[0] + " toward " + row.near.target.name + " (" + (res.tried ?? "?") + " rung(s) refused)");
      }
    }
    if (parkedNow.size) {
      run.parks.rounds += 1;
      run.parks.pieces = Math.max(run.parks.pieces, parkedNow.size);
      for (const id of parkedNow) run.parks.ids[id] = (run.parks.ids[id] || 0) + 1;
      const line0 = oilLine(now);
      log("park r" + now.round + ": " + parkedNow.size + " piece(s) the supply cannot move (In " + line0.in + ", fixed " + line0.fixed + ", " + affordableMovers(now) + " affordable)");
    }
    // PB-632: is the meter dry? A dry meter is what BLOCKS movement (resources.movementBlocked), so
    // a scout that stops is not a stuck path - it is a bill. Recorded once, with the round and the
    // side it belongs to (the stall clock exempts only that side). PM 13986 §3: `dry` is a TERMINAL
    // outcome - the leg ends with endReason "dry" below - and it is not a fail.
    if (!run.dry && now.oil && Number(now.oil.held) <= 40) {
      run.dry = { round: Number(now.round), held: Number(now.oil.held), in: Number(now.oil.in), demand: Number(now.oil.demand), wells: Number(now.oil.wells), side: now.you || f.you };
      log("DRY at r" + now.round + ": reserve " + now.oil.held + " against In " + now.oil.in + " / Out " + now.oil.demand + " (wells " + now.oil.wells + ") - movement is blocked; the leg ends here as dry");
    }
    // One supply line per run state change (or every 100 rounds), so the report can show the bill.
    const line = oilLine(now);
    const last = run.supply[run.supply.length - 1];
    if (!last || last.short !== line.short || Number(now.round) - Number(last.round) >= 100) {
      run.supply.push({ round: Number(now.round), ...line });
    }
  }
  return { buys, orders };
}

// ---- main -------------------------------------------------------------------
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: !HEADED });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
page.on("pageerror", (err) => {
  const text = String((err && err.message) || err);
  run.pageErrors.push(text);
  log("PAGEERROR " + text);
});
page.on("response", (response) => {
  const status = response.status();
  if (status < 500) return;
  const url = response.url();
  const key = status + " " + url;
  if (seen5xx.has(key)) return;
  seen5xx.add(key);
  run.server5xx.push({ status, url, at: new Date().toISOString() });
  log("HTTP " + status + " " + url);
});
page.on("dialog", (dialog) => dialog.accept().catch(() => {}));

let board = null;
let finalFrame = null;
let lastRound = -1;
let lastRoundAt = Date.now();
// PB-630: a cold-war room runs no round until the mandatory peace counter reads zero and a seat
// resumes, so "the round sat" is not a fault while that counter is spending itself down. These
// track the one peace arm this run saw, how long the resume took to bite, and whether it was sent.
const PEACE_GRACE_MS = 30000;
let peaceSeenAt = null;
let peaceSecondsAtOpen = null;
let resumeSentAt = null;
let peaceLogWritten = false;
let roundsWithBuy = 0;
let roundsWithOrder = 0;
// PB-631: one position map per run. STALL_ROUNDS is the floor the re-order uses, and the same
// clock reds a run whose whole ground army has stopped moving with the target still unreached.
const seenAt = new Map();
const STALL_ROUNDS = Math.max(2, Number(arg("stall-rounds", "5")) || 5);
let stallReported = false;
// PB-632: the exploration state. `grid` is the map's waypoint lattice (one sight radius of
// spacing), `seen` the per-cell sight map (one byte per cell: 1 = an own piece has been within
// sightCells of it), `landMask` the harness's terrain mask so no order is sent into water, and
// `capitalSeen` the LATCHED first round the enemy capital entered the seat's view (null while it
// never has).
const grid = waypoints();
const seen = sightMap();
let landMask = null;
const sightMark = (f) => {
  const added = markSighted(f, seen);
  run.explore.seenCells = seen.reduce((sum, v) => sum + (v ? 1 : 0), 0);
  run.explore.unseenWaypoints = grid.reduce((n, p) => n + (seen[p.y * WIDTH + p.x] ? 0 : 1), 0);
  return added;
};
let capitalSeen = null;
let roomId = "";

// ---- the deal pin (PM 13908 §3) -----------------------------------------
// The capitals the server dealt, opened again through capital_open's own path. `source` is the
// era table's answer (file / rolled) and is written down because a rolled board cannot be replayed
// from the capitals alone: the seed is what draws them.
function dealtThroughCapitalOpen(era, seed) {
  const match = openMatch(era, matchSites(era), seed === null || seed === undefined ? {} : { seed });
  seedOwners(match);
  const set = (match.capitalSet && match.capitalSet.list) || [];
  const capitals = set.map((capital) => {
    const site = (match.sites || []).find((row) => String(row.id) === String(capital.siteId));
    return {
      siteId: capital.siteId,
      name: capital.name,
      x: Number(site ? site.x : capital.x),
      y: Number(site ? site.y : capital.y),
      owner: capital.owner ?? null,
    };
  });
  return {
    era: String(match.era),
    source: match.capitalSet ? match.capitalSet.source : null,
    seed: match.capitalSeed ?? null,
    capitals,
  };
}

// Two deals are the same board when they name the same sites in the same order with the same
// owner. Coordinates are compared only when BOTH rows carry them: the open-time /api/debug/room
// dump names a capital by siteId/name/owner and no x,y (the seat's own frame is fogged by PB-490,
// so the dump is identity, not geometry), while capital_open's replay returns cells. Requiring
// x/y on both sides red a concealed run whose deal was in fact identical (9999, e4ee89e, r220).
const sameDeal = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
  a.every((row, i) => {
    if (String(row.siteId) !== String(b[i].siteId)) return false;
    if (row.owner != null && b[i].owner != null && String(row.owner) !== String(b[i].owner)) return false;
    const ax = Number(row.x);
    const bx = Number(b[i].x);
    if (Number.isFinite(ax) && Number.isFinite(bx)) {
      if (ax !== bx || Number(row.y) !== Number(b[i].y)) return false;
    }
    return true;
  });

const pinOf = (capitals) => capitals.map((c) => ({ siteId: c.siteId, name: c.name, x: c.x, y: c.y, owner: c.owner }));

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  run.version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()).catch(() => null));
  log("build " + JSON.stringify(run.version && (run.version.short || run.version.commit)) + " at " + BASE);

  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const username = "soak" + Date.now().toString(36).slice(-8);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    const reg = await registerLegAccount(page, { username, password, base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    run.account = username;
    run.testAccount = Boolean(reg.test);
    log("registered " + (reg.test ? "a marked TEST account " : "a loopback throwaway ") + username);
  } else {
    run.account = "session";
    log("signed in with the browser's session");
  }

  if (await frame()) {
    await page.click("#quitBtn").catch(() => {});
    await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
  }

  // The board is the server's grid: /api/board through the page, so terrain ids are the ones the
  // rules read, not a second copy.
  board = await page.evaluate(() => fetch("/api/board").then((r) => r.json()).catch(() => null));
  if (!board || !Array.isArray(board.cells) || board.cells.length !== WIDTH * HEIGHT) {
    throw new Error("no usable board from /api/board (cells " + (board && board.cells && board.cells.length) + ")");
  }
  run.boardDigest = await page.evaluate(() => fetch("/api/board").then((r) => r.json()).then((b) => (b && b.counts) || null).catch(() => null));
  log("board: cells " + board.cells.length + " (" + board.width + "x" + board.height + "), terrain@267,39=" + board.cells[39 * WIDTH + 267] + ", terrain@0,0=" + board.cells[0]);

  // PB-632: the terrain mask the explore goal filters on. A lattice waypoint in the ocean or on
  // wasteland is a target the planner refuses, and 708 of 1151 attempts in the first silhouette of
  // this policy were exactly that; aiming at ground a piece can stand on removes the wasted rounds.
  landMask = new Uint8Array(WIDTH * HEIGHT);
  for (let i = 0; i < board.cells.length; i++) {
    const terrain = Number(board.cells[i]);
    landMask[i] = terrain === 0 || terrain === 2 || terrain === 3 || terrain === 14 ? 0 : 1;
  }

  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((era) => window.__chq.room() && String(window.__chq.room().era) === era, ERA, { timeout: 30000, polling: 100 });
  await page.click("#camFit").catch(() => {});
  await sleep(200);

  let f = await frame();
  if (!f) throw new Error("the room opened with no frame");
  run.seat = f.you;
  run.rounds.start = f.round;
  // Room 13825 seed ruling: --seed is the POLICY seed only, and the server mints its own capital
  // seed in openMatch (PB-486), so for an era whose capitals are ROLLED (9999/????) the dealt set is
  // the only thing that makes the run replayable. Record it as the seat frame gives it - the
  // capital row's name and holder, joined on the siteId the frame's site row carries for the CELL -
  // so the report is a replay recipe without needing a seed the browser cannot set.
  run.capitalsAtOpen = f.capitals.map((c) => {
    const site = f.sites.find((s) => s[0] === c[0]) || null;
    return { siteId: c[0], name: c[1], owner: c[2], x: site ? site[5] : null, y: site ? site[6] : null };
  });
  // The pin the report carries: the capitals the frame showed, in the frame's own cells.
  run.deal.capitals = pinOf(run.capitalsAtOpen);
  run.deal.source = dealtThroughCapitalOpen(ERA, CAPITAL_SEED).source;
  log("room open: era " + ERA + ", seat " + f.you + ", round " + f.round + ", clock " + f.clock + ", cash " + f.cash);

  // AC (c), first half: the board has to be the pinned one. A pin is either the capitals a previous
  // run reported (--deal-pin) or a seed this run names (--capital-seed); both are re-opened through
  // openMatch + seedOwners, so a mismatch is a deal mismatch, not a policy result.
  if (DEAL_PIN_IN) {
    let pin = null;
    try {
      pin = JSON.parse(readFileSync(path.resolve(DEAL_PIN_IN), "utf8"));
    } catch (err) {
      violation(f.round, "deal", "the deal pin could not be read: " + String((err && err.message) || err));
    }
    if (pin) {
      const wanted = Array.isArray(pin.capitals) ? pin.capitals : pin;
      if (!Array.isArray(wanted) || !wanted.length) violation(f.round, "deal", "the deal pin names no capitals");
      else if (!sameDeal(run.deal.capitals, wanted)) {
        violation(f.round, "deal", "the dealt board is not the pinned one: live " + JSON.stringify(run.deal.capitals) +
          " vs pin " + JSON.stringify(wanted));
      } else {
        run.deal.pin.matched = true;
        log("deal pin " + DEAL_PIN_IN + " matches the dealt board");
      }
      const pinnedSeed = Number(pin.capitalSeed ?? pin.seed ?? 0) || null;
      if (pinnedSeed) {
        const replayed = dealtThroughCapitalOpen(ERA, pinnedSeed);
        if (!sameDeal(replayed.capitals, wanted)) {
          violation(f.round, "deal", "the pin's seed " + pinnedSeed + " deals " + JSON.stringify(replayed.capitals) +
            ", not the pinned capitals " + JSON.stringify(wanted));
        }
      }
    }
  }
  if (CAPITAL_SEED) {
    const replayed = dealtThroughCapitalOpen(ERA, CAPITAL_SEED);
    if (!sameDeal(replayed.capitals, run.deal.capitals)) {
      violation(f.round, "deal", "the server dealt " + JSON.stringify(run.deal.capitals) + " with capital seed " +
        CAPITAL_SEED + "; capital_open deals " + JSON.stringify(replayed.capitals));
    } else {
      run.deal.reproduced = true;
      log("capital seed " + CAPITAL_SEED + " reproduces the dealt capitals through capital_open");
    }
  }
  // PB-632: the leak guard and the coverage the sweep starts from. A 9999 seat frame that NAMES the
  // enemy capital at r0 is PB-490 failing open - a violation, not a bonus target, and the run stops.
  run.explore.waypoints = grid.length;
  sightMark(f);
  if (seatFrameLeaksCapital(f)) {
    violation(f.round, "pb490-leak", "the 9999 seat frame names the enemy capital at round 0: " +
      JSON.stringify(f.capitals.filter((c) => c[2] !== f.you)));
    throw new Error("PB-632: the seat frame named the enemy capital at r0 (PB-490 concealment failed open)");
  }

  // (a) The deal check, on the SERVER's side and not on the seat frame. The seat's capital list is
  // seat-gated by design, so "one capital" there proves nothing about the deal; /api/debug/room
  // carries the room's unfiltered capital set. Debug-only and read-only, and the run says so by
  // name instead of passing when the flag is off.
  roomId = await page.evaluate(() => String((window.__chq.room() || {}).id || ""));
  const debugToken = String(process.env.OPENCHQ_TEST_TOKEN || "");
  const dump = roomId
    ? await fetch(BASE + "/api/debug/room?id=" + encodeURIComponent(roomId), {
        headers: debugToken ? { "x-openchq-test-account": debugToken } : {},
      }).then(async (res) => {
        if (!res.ok) return { status: res.status };
        return { status: res.status, body: await res.json() };
      }).catch((err) => ({ status: 0, error: String((err && err.message) || err) }))
    : { status: 0 };
  const serverCapitals = (dump.body && Array.isArray(dump.body.capitals)) ? dump.body.capitals : null;
  const serverOwners = serverCapitals ? serverCapitals.map((c) => String(c.owner)).sort().join(",") : "";
  // The card's "exactly 2 capitals, one per side" is the CONCEALED year's deal. The file eras ship
  // their own counts (1918 has three, 1942 six), so a rule applied to every era would red a
  // legitimate 1942 soak; for those the check only proves the server answered with a capital set.
  const rolledEra = String(f.era) === CONCEALED_ERA;
  const dealOk = Boolean(
    dump.status === 200 &&
    serverCapitals && (rolledEra
      ? serverCapitals.length === 2 && serverOwners === "blue,red" &&
        dump.body.capitalSet && Number(dump.body.capitalSet.size) === 2 &&
        Array.isArray(dump.body.capitalSet.missing) && dump.body.capitalSet.missing.length === 0
      : serverCapitals.length >= 1),
  );
  run.dealCheck = {
    atOpen: {
      source: "api/debug/room (server-side, unfiltered by the seat)",
      applies: rolledEra ? "the concealed year's two-capital deal" : "measured era: the server answered with a capital set",
      status: dump.status,
      roomId,
      capitals: serverCapitals,
      capitalSet: dump.body ? dump.body.capitalSet || null : null,
      required: rolledEra ? "2 capitals, one per side, capitalSet.size 2, missing []" : "at least one capital in the server's set",
      ok: dealOk,
      note: dump.status === 404
        ? "debug is off on this host (OPENCHQ_DEBUG=1); the card's server-side check cannot answer here and the run does not pretend it did"
        : null,
    },
    d2: null,
  };
  if (!dealOk) {
    const why = "the ???? deal check failed at open: " + JSON.stringify(run.dealCheck.atOpen);
    log("DEAL " + why);
    const blocked = new Error(why);
    blocked.dealBlocked = true;
    throw blocked;
  }
  log("deal: server-side capital set " + JSON.stringify(serverCapitals) + " (2 capitals, one per side)");
  // The PIN is the deal, and on a concealed board the seat frame is fogged: it named only Blue's own
  // capital (Istanbul) while the server dealt two. Comparing a fogged list to capital_open's answer
  // reds every concealed run for being concealed, so the pin takes the SERVER's unfiltered set when
  // the deal check could read it, and falls back to the seat frame only where there is no fog.
  if (Array.isArray(serverCapitals) && serverCapitals.length) {
    run.deal.capitals = serverCapitals.map((c) => ({ siteId: c.siteId, name: c.name, x: c.x, y: c.y, owner: c.owner }));
  }

  // (b) No enemy capital in the seat frame is the CONCEALMENT WORKING, not a missing deal. The
  // policy explores instead of throwing, and the report records the round red's capital first
  // enters Blue's view (in the round loop below).
  if (!enemyCapitals(f).length) {
    log("no enemy-held capital in the seat frame at r0 - concealment; explore-first, " + grid.length + " waypoints on the lattice");
  }
  checkFrame(f, board, -1);
  run.perRound.push(snapshot(f));

  // Speed: the server owns it; the readout is what the room reports back.
  for (let i = 0; i < 10 && Number((await frame()).speed) !== WANT_SPEED; i++) {
    await page.click(WANT_SPEED > Number((await frame()).speed) ? "#speedUp" : "#speedDown").catch(() => {});
    await sleep(120);
  }
  run.speedApplied = Number((await frame()).speed);

  // The opening turn, while the clock is still held.
  const opening = await act(f);
  if (opening.buys) roundsWithBuy += 1;
  if (opening.orders) roundsWithOrder += 1;
  await page.click("#clockBtn").catch(() => {});
  await page.waitForFunction(() => window.__chq.room() && window.__chq.room().clock === "running", null, { timeout: 10000, polling: 100 }).catch(() => {});
  log("clock " + (await frame()).clock);

  await page.screenshot({ path: path.join(OUT, "00-open.png") }).catch(() => {});
  run.screenshots.push(path.join(OUT, "00-open.png"));

  const deadline = Date.now() + MAX_MS;
  let stop = null;
  while (Date.now() < deadline) {
    f = await frame();
    if (!f) { violation(lastRound, "room", "the room frame disappeared mid-war"); stop = "invariant"; break; }
    const now = Date.now();
    if (f.round !== lastRound) {
      const previousRound = lastRound;
      lastRound = f.round;
      lastRoundAt = now;
      // PB-632: the first-seen latch and the coverage the sweep buys. The latch is the AC (b)
      // number; `seen` is what makes the next explore order target new ground.
      const seenNow = enemyCapitals(f);
      if (!capitalSeen && seenNow.length) {
        const found = seenNow[0];
        capitalSeen = { round: Number(f.round), name: found.name, siteId: found.id, x: found.x, y: found.y };
        run.capitalSeen = capitalSeen;
        log("FIRST SEEN: enemy capital " + found.name + " at " + found.x + "," + found.y + " in round " + f.round);
      }
      sightMark(f);
      // PB-632: the distance profile the card asks for. The enemy capital's CELL is not on the seat
      // frame while it is concealed, so the harness records where its own pieces were and resolves
      // the distance once the film's start state names the capital after the end.
      if (Number(f.round) % 10 === 0) {
        run.track.push({ round: Number(f.round), mine: f.pieces.filter((p) => p[1] === f.you).map((p) => [Number(p[4]), Number(p[5])]) });
      }
      checkFrame(f, board, previousRound);
      // PB-631 re-cut: the arm this round is playing. In EXPLORE mode "target unreached" is the
      // normal state (the goal is ground not yet looked at, and a 9999 seat can only field one
      // scout), so a stopped sweep is a measured limit, not a harness bug: recorded, not redded.
      // The stall clock watches only the pieces that are NOT parked (standing still as told).
      const exploring = !enemyCapitals(f).length && !(fuelFirst(f)?.fires && oilTargets(f).length);
      // PB-632 dry terminal: the pieces of a dry side are exempt (a dry meter blocks movement), and
      // the watch pool is what the guard below is allowed to count at all.
      const poolNow = stallWatches(f, seenAt, { stallRounds: STALL_ROUNDS, seen, waypoints: grid, land: landMask, dry: run.dry });
      const stalledNow = poolNow.filter((p) => policyStalledFor(p, f.round, seenAt) >= STALL_ROUNDS);
      if (poolNow.length && stalledNow.length === poolNow.length && !stallReported) {
        stallReported = true;
        run.stall = {
          round: Number(f.round),
          pieces: stalledNow.length,
          rounds: STALL_ROUNDS,
          mode: exploring ? "explore" : "objective",
          held: f.oil ? Number(f.oil.held) : null,
        };
        if (exploring) {
          log("stall in explore mode at r" + f.round + ": " + stalledNow.length + " ground piece(s) stopped with reserve " +
            JSON.stringify(f.oil ? f.oil.held : null) + " - a measured limit of the deal, not a harness bug");
        } else {
          violation(f.round, "stall", stalledNow.length + " ground pieces have not moved a cell in " + STALL_ROUNDS + "+ rounds (target unreached, war on)");
        }
      }
      run.perRound.push(snapshot(f));
      if (violations.length) { stop = "invariant"; break; }
      if (Number(f.round) >= CAP) { stop = "cap"; break; }
      const spent = await act(f);
      if (spent.buys) roundsWithBuy += 1;
      if (spent.orders) roundsWithOrder += 1;
      if (violations.length) { stop = "invariant"; break; }
      // PB-632 dry terminal (PM 13986 §3): the side hit an empty meter. An invariant still wins
      // above, but with the ledger at zero the pieces cannot walk at all, so there is no war left to
      // measure: the leg ends "dry" - not a stall (they are not stuck) and not a fail - and it is
      // closed by the resign below, exactly like a cap.
      if (run.dry) { stop = "dry"; break; }
      const after = await frame();
      if (after && after.round - f.round > 15) log("policy lags the clock: round " + f.round + " -> " + after.round + " in one turn");
    } else if (f.peace && f.peace.active) {
      // PB-630: the mandatory cold war. No round can run while it is active - that is the scenario,
      // not a stall - so the guard below is reset instead of fired. Two things can still be wrong
      // and both are reds: a counter that never reaches zero, and a resume_war that never starts
      // the war after it does.
      if (!peaceSeenAt) {
        peaceSeenAt = now;
        peaceSecondsAtOpen = Number.isFinite(f.peace.seconds) ? f.peace.seconds : null;
        run.peace = {
          activeAtOpen: true,
          coldWar: f.peace.coldWar === true,
          secondsAtOpen: peaceSecondsAtOpen,
          unitsAtOpen: Number.isFinite(f.peace.units) ? f.peace.units : null,
          labelAtOpen: f.peace.label,
        };
      }
      if (!peaceLogWritten && (!peaceSecondsAtOpen || peaceSecondsAtOpen - f.peace.seconds >= 1)) {
        peaceLogWritten = true;
        log("peace at r" + f.round + ": " + f.peace.label + " remaining" + (f.peace.coldWar ? " (cold war)" : ""));
      }
      lastRoundAt = now;
      if (f.peace.seconds > 0 && peaceSecondsAtOpen !== null && now - peaceSeenAt > (peaceSecondsAtOpen + 45) * 1000) {
        violation(f.round, "peace", "the mandatory peace counter did not reach zero in " + Math.round((now - peaceSeenAt) / 1000) + " s (opened at " + peaceSecondsAtOpen.toFixed(1) + " s)");
        stop = "invariant";
        break;
      }
      if (f.peace.canResume && resumeSentAt === null) {
        await page.evaluate(() => window.__chq.send({ op: "resume_war" })).catch(() => {});
        resumeSentAt = now;
        run.peace = Object.assign(run.peace || {}, { resumeSentAtRound: f.round, resumeSentAt: new Date(now).toISOString() });
        log("peace counter reads zero at r" + f.round + "; sent resume_war");
      }
      if (resumeSentAt !== null && now - resumeSentAt > PEACE_GRACE_MS) {
        violation(f.round, "peace", "resume_war did not begin the war within " + Math.round(PEACE_GRACE_MS / 1000) + " s of the counter reading zero");
        stop = "invariant";
        break;
      }
    } else if (f.clock === "running" && !f.over && now - lastRoundAt > STALL_MS) {
      violation(f.round, "stall", "the round counter sat at " + f.round + " for " + Math.round((now - lastRoundAt) / 1000) + " s with the clock running");
      stop = "stall";
      break;
    }
    if (f.over) break;
    await sleep(110);
  }

  finalFrame = await frame();
  // A loop that left on the wall-clock fuse did not reach the war's end OR the cap: that is the
  // harness running out of time, and it is named as such rather than printed as "cap".
  if (!stop && !(finalFrame && finalFrame.over)) stop = "deadline";
  run.rounds.end = finalFrame ? finalFrame.round : lastRound;
  run.rounds.played = run.rounds.end - run.rounds.start;
  await page.screenshot({ path: path.join(OUT, "90-end-of-play.png") }).catch(() => {});
  run.screenshots.push(path.join(OUT, "90-end-of-play.png"));

  // The end: a natural game end is what the war says; a cap or a violation is closed by resigning,
  // which is also the only ending a policy can give a war the computer will not finish.
  if (finalFrame && finalFrame.over) {
    recordEnd(finalFrame);
    log("war over at round " + finalFrame.round + ": winner " + finalFrame.winner + " (" + ((finalFrame.result && finalFrame.result.reason) || "no reason") + ")");
  } else {
    run.endReason = stop === "invariant" ? "invariant" : stop === "stall" ? "stall" : stop === "deadline" ? "deadline" : stop === "dry" ? "dry" : "cap";
    log("stopping at round " + run.rounds.end + " (" + run.endReason + "); resigning");
    await page.evaluate(() => window.__chq.send({ op: "resign" })).catch(() => {});
    await page.waitForFunction(() => window.__chq.room() && window.__chq.room().over, null, { timeout: 15000, polling: 100 }).catch(() => {});
    const afterResign = await frame();
    run.resigned = Boolean(afterResign && afterResign.over);
    if (afterResign && afterResign.over) recordEnd(afterResign, run.endReason);
    else {
      run.winner = null;
      log("the resignation did not close the war");
    }
  }

  // AC (c), second half: the seed this deal was drawn with. `packMatch` stores it on the film's start
  // state, so the finished film is where a browser run can learn the number the server minted - no
  // served change needed. Re-opened through capital_open's own path: a seed that does not deal the
  // capitals the war was played on is a deal-pin failure, not a policy result.
  if (run.deal.source === "rolled" || run.deal.source === "generated") {
    try {
      const list = await page.evaluate(() => fetch("/api/matches").then((r) => r.json()).catch(() => null));
      const newest = list && Array.isArray(list.matches) && list.matches.length ? list.matches[0] : null;
      if (!newest) {
        run.deal.note = "no finished film for this run, so the capital seed is unrecorded";
      } else {
        const answer = await page.evaluate(
          (id) => fetch("/api/matches/" + encodeURIComponent(id)).then((r) => r.json()).catch(() => null),
          newest.id,
        );
        const start = answer && answer.film && answer.film.start ? answer.film.start : null;
        const seed = start ? Number(start.seed) : NaN;
        if (start && String(start.era) !== String(ERA)) {
          run.deal.note = "the newest film is era " + start.era + ", not this run's " + ERA;
        } else if (!Number.isFinite(seed)) {
          run.deal.note = "the finished film carries no seed";
        } else {
          run.deal.capitalSeed = seed;
          const replayed = dealtThroughCapitalOpen(ERA, seed);
          if (sameDeal(replayed.capitals, run.deal.capitals)) {
            run.deal.reproduced = true;
            log("film seed " + seed + " reproduces the dealt capitals through capital_open");
          } else {
            run.deal.reproduced = false;
            violation(run.rounds.end, "deal", "the film's capital seed " + seed + " deals " +
              JSON.stringify(replayed.capitals) + ", not the capitals the war opened on " + JSON.stringify(run.deal.capitals));
          }
        }
      }
    } catch (err) {
      run.deal.note = "the film could not be read: " + String((err && err.message) || err);
    }
  }

  if (finalFrame) {
    const owners = { blue: 0, red: 0, neutral: 0 };
    const cities = { blue: 0, red: 0, neutral: 0 };
    for (const [, kind, , owner] of finalFrame.sites) {
      const bucket = owner === "blue" || owner === "red" ? owner : "neutral";
      owners[bucket] += 1;
      if (kind === "city" || kind === "capital") cities[bucket] += 1;
    }
    run.final = {
      round: finalFrame.round,
      cash: finalFrame.cash,
      owners,
      cities,
      pieces: countPieces(finalFrame.pieces),
      capitals: finalFrame.capitals.map((c) => ({ name: c[1], owner: c[2] })),
    };
  }

  // PB-632 (a), second half: the deal's SEPARATION, read from the server's own film start row - the
  // room's packed round-0 state (all 84 sites with cells, subtypes and owners) and the match seed.
  // filmFor answers only for a finished war, so this lands after the end; the count and the holders
  // were already measured at open from /api/debug/room. Together they are the card's server-side
  // check: 2 capitals, one per side, d2 > 1499 (PB-511's squared metric, not a converted one).
  if (run.dealCheck && roomId) {
    let film = null;
    for (let attempt = 0; attempt < 20 && !film; attempt++) {
      const res = await page.evaluate(async (id) => {
        const r = await fetch("/api/matches/" + encodeURIComponent(id), { credentials: "same-origin" });
        if (!r.ok) return { status: r.status };
        return { status: r.status, body: await r.json() };
      }, roomId);
      if (res.status === 200 && res.body && res.body.film && res.body.film.start) film = res.body.film;
      else await sleep(250);
    }
    const start = film && film.start;
    const rows = start && Array.isArray(start.sites)
      ? start.sites.filter((s) => Number(s.type) === 1 || Number(s.type) === 2)
      : [];
    const blue = rows.find((s) => Number(s.type) === 1) || null;
    const red = rows.find((s) => Number(s.type) === 2) || null;
    const d2 = blue && red ? capitalDistanceSquared(blue, red) : null;
    const d2Ok = Number.isFinite(d2) && d2 > CAPITAL_MIN_DIST2;
    run.dealCheck.d2 = {
      source: "api/matches/<id> film start (the server's packed round-0 sites and seed)",
      seed: start ? start.seed ?? null : null,
      capitals: rows.map((s) => ({ siteId: s.id, name: s.name, type: Number(s.type), owner: s.owner ?? null, x: Number(s.x), y: Number(s.y) })),
      dist2: d2,
      min: CAPITAL_MIN_DIST2,
      ok: d2Ok,
    };
    if (!film) {
      run.dealCheck.d2.error = "no film start for room " + roomId + " (the war did not leave a closed film)";
    }
    // PB-632 (b), the "why it stalls" number the card asks for: the nearest own piece to the enemy
    // capital every 100 rounds, from this run's own tracked positions and the server's own capital
    // cell (the film start). A flat curve is a stuck army; a falling curve that never crosses
    // sightCells is a sweep that ran out of rounds or fuel.
    const redCapital = run.dealCheck.d2.capitals.find((c) => Number(c.type) === 2) || null;
    if (redCapital) {
      const byRound = new Map(run.track.map((row) => [row.round, row.mine]));
      const profile = [];
      for (let round = 0; round <= Number(run.rounds.end); round += 100) {
        const mine = byRound.get(round);
        if (!mine) continue;
        let best = null;
        for (const [x, y] of mine) {
          const d = cheb({ x, y }, redCapital);
          if (best === null || d < best) best = d;
        }
        profile.push({ round, pieces: mine.length, minCheb: best });
      }
      run.capitalDistance = { capital: { name: redCapital.name, x: redCapital.x, y: redCapital.y }, sightCells: 8, every: 100, profile };
      log("capital distance: " + JSON.stringify(profile));
    }
    log("deal d2: " + JSON.stringify(run.dealCheck.d2));
    // The separation rule is the same scope as the count rule: the concealed year's deal. The file
    // eras' capitals are the file's cells, and PB-511 already pins those.
    if (String(ERA) === CONCEALED_ERA && !d2Ok) {
      violation(run.rounds.end, "deal", "the ???? deal's two capitals are not more than 0x5db = " + CAPITAL_MIN_DIST2 +
        " squared tiles apart: " + JSON.stringify(run.dealCheck.d2));
    }
  }
} catch (err) {
  run.error = String((err && err.stack) || err);
  run.endReason = run.endReason || "error";
  if (err && err.dealBlocked) run.endReason = "deal-blocked";
  log("ERROR " + String((err && err.message) || err));
} finally {
  run.finishedAt = new Date().toISOString();
  run.wallMs = Date.now() - new Date(run.startedAt).getTime();
  // One row per round: the open frame and the first loop pass can both see round 0.
  const byRound = new Map();
  for (const row of run.perRound) byRound.set(row.round, row);
  run.perRound = [...byRound.values()].sort((a, b) => a.round - b.round);
  run.actions = { roundsWithBuy, roundsWithOrder, buys: run.buys.length, ordersAccepted: run.orders.accepted, ordersRefused: run.orders.refused };
  run.explore.orders = run.orders.accepted;
  run.invariants = {
    roundsChecked: run.perRound.length,
    checks: ["cash-is-a-number-and-not-negative", "piece-cell-valid-and-not-wasteland", "transport-matches-terrain", "city-owner-valid", "round-monotonic"],
    violations: violations.length,
    ok: violations.length === 0,
  };
  try {
    const shot = path.join(OUT, "99-final.png");
    await page.screenshot({ path: shot }).catch(() => {});
    run.screenshots.push(shot);
  } catch { /* the report matters more than the last picture */ }
  // The pin file is the replay recipe a later run takes with --deal-pin: the era, the seed the board
  // was drawn with, and the capitals (name, siteId, cell). Written even when the seed is unrecorded,
  // so a reader can see WHY it is not replayable instead of finding no file.
  const pinPath = path.join(OUT, "deal-pin.json");
  writeFileSync(pinPath, JSON.stringify({
    era: ERA,
    source: run.deal.source,
    capitalSeed: run.deal.capitalSeed,
    capitals: run.deal.capitals,
    board: run.boardDigest,
    reproduced: run.deal.reproduced,
    note: run.deal.note,
    report: path.join(OUT, "report.json"),
  }, null, 2));
  run.deal.pinFile = pinPath;
  writeFileSync(path.join(OUT, "report.json"), JSON.stringify(run, null, 2));
  const keys = [
    "SOAK " + (run.base === BASE ? BASE : "") + " era=" + ERA + " seed=" + SEED + " cap=" + CAP,
    "  rounds: " + run.rounds.start + " -> " + run.rounds.end + " (" + run.rounds.played + " played), wall " + Math.round(run.wallMs / 1000) + " s",
    "  end: " + (run.endReason || "none") + " at r" + run.rounds.end + (run.winner ? " winner=" + run.winner : "") + (run.resigned ? " (resigned)" : ""),
    "  final: cash " + (run.final ? run.final.cash : "?") + ", cities " + JSON.stringify(run.final ? run.final.cities : null) + ", capitals " + JSON.stringify(run.final ? run.final.capitals : null),
    "  invariants: " + (run.invariants.ok ? "clean over " + run.invariants.roundsChecked + " rounds" : violations.length + " violation(s): " + JSON.stringify(violations.slice(0, 3))),
    "  peace: " + (run.peace ? JSON.stringify(run.peace) : "none"),
    "  supply: " + JSON.stringify(run.supply),
    "  orders: " + JSON.stringify(run.orders) + " reorders " + run.reorders + (run.stall ? " STALL r" + run.stall.round : ""),
    "  parks: " + JSON.stringify({ rounds: run.parks.rounds, pieces: run.parks.pieces }),
    "  missions: " + JSON.stringify({ ordered: run.missions.ordered, accepted: run.missions.accepted, refused: run.missions.refused, strikes: run.missions.strikes, transfers: run.missions.transfers, radius: airRadius({ era: ERA }) }),
    "  strike lines: " + JSON.stringify(run.missions.lines.slice(0, 24)),
    "  deal: " + JSON.stringify({ source: run.deal.source, capitalSeed: run.deal.capitalSeed, capitals: run.deal.capitals, reproduced: run.deal.reproduced, pin: run.deal.pin, note: run.deal.note }),
    "  page errors: " + run.pageErrors.length + ", 5xx: " + run.server5xx.length,
    "  actions: " + JSON.stringify(run.actions),
    "  deal: " + JSON.stringify(run.dealCheck),
    "  capital seen: " + JSON.stringify(run.capitalSeen) + "/" + JSON.stringify(run.explore),
    "  dry: " + JSON.stringify(run.dry) + " capital distance: " + JSON.stringify(run.capitalDistance ? run.capitalDistance.profile : null),
    "  report: " + path.join(OUT, "report.json"),
    "  pin: " + pinPath,
    "  log: " + LOG,
  ];
  for (const line of keys) console.log(line);
  if (run.endReason === "deal-blocked") {
    console.log("SOAK_DEAL_BLOCKED - the ???? deal failed the server-side check; this is a port card, not a run");
    await browser.close().catch(() => {});
    process.exit(3);
  }
  const ended = run.endReason === "capital-win" || run.endReason === "capital-loss" || (run.endReason === "cap" && run.resigned) || (run.endReason === "dry" && run.resigned);
  const ok = Boolean(ended) && run.invariants.ok && run.pageErrors.length === 0 && run.server5xx.length === 0 && run.rounds.played > 0 && !run.error;
  console.log(ok ? "SOAK_OK" : "SOAK_FAILED");
  await browser.close().catch(() => {});
  process.exit(ok ? 0 : 1);
}

function recordEnd(f, keepReason = null) {
  run.winner = f.winner ?? null;
  run.result = f.result || null;
  if (keepReason) {
    run.endReason = keepReason;
    run.endNote = f.note || "";
    return;
  }
  const won = f.winner && f.winner === f.you;
  run.endReason = won ? "capital-win" : f.winner ? "capital-loss" : "end-unknown";
  run.endNote = f.note || "";
}

function countPieces(pieces) {
  const tally = { blue: 0, red: 0, blueAir: 0, redAir: 0 };
  for (const p of pieces) {
    if (p[1] === "blue") tally.blue += 1;
    if (p[1] === "red") tally.red += 1;
    if (String(p[3]) === "aircraft") {
      if (p[1] === "blue") tally.blueAir += 1;
      if (p[1] === "red") tally.redAir += 1;
    }
  }
  return tally;
}

function snapshot(f) {
  const cities = { blue: 0, red: 0, neutral: 0 };
  const owners = { blue: 0, red: 0, neutral: 0 };
  for (const [, kind, , owner] of f.sites) {
    const bucket = owner === "blue" || owner === "red" ? owner : "neutral";
    owners[bucket] += 1;
    if (kind === "city" || kind === "capital") cities[bucket] += 1;
  }
  const capitals = { blue: 0, red: 0 };
  for (const [, , owner] of f.capitals) {
    if (owner === "blue") capitals.blue += 1;
    if (owner === "red") capitals.red += 1;
  }
  return {
    round: f.round,
    cash: f.cash,
    pieces: countPieces(f.pieces),
    cities,
    owners,
    capitals,
    shops: f.shop.length,
  };
}

// ---- the transit guard ------------------------------------------------------
// "Round monotonic" is not "round changed": a cap this policy reaches is the war still running, and
// a held clock is the player's own pause. Only a running clock that never advances a round for
// STALL_MS is a defect, and that is raised where the loop watches it.