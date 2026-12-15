// PB-815 bot-strength A/B: what the site loop costs the bot on a CALM board.
//
// The card (PB-815) asks for "9401314 against the tip, per-pass buys, dispatches and pieces at
// r10/r20" on the 1942 and 1986 fixtures. This is that lens: it imports the tree named by
// PB815_ROOT (default: the tree this file sits in), plays both seats as bots at the same level with
// the pre-round snapshot rule t032-bot-vs-bot.mjs uses, and prints ONE canonical JSON line per era.
// Run it at the base literal and at the tip and diff the two outputs.
//
//   PB815_ROOT=/home/gumbyender/agents/game/worktrees/pb815-base-9401314 \
//     node tools/pb815-site-latch-ab.mjs --era 1942 --seed 32 --rounds 20
//
// It is a lens, not a test: no assertion here, and the suite never loads it.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PB815_ROOT ? path.resolve(process.env.PB815_ROOT) : path.resolve(here, "..");
const load = async (rel) => import(pathToFileURL(path.join(ROOT, "web", "server", rel)).href);

const { boardPayload, matchSites } = await load("board.mjs");
const { openMatch } = await load("match.mjs");
const { tickMatch } = await load("tick.mjs");
const { ordersFor, siteThreat, threatenedSites } = await load("bot.mjs");
const { buy, seedOwners } = await load("economy.mjs");
const { issueOrder } = await load("move.mjs");

function arg(name, fallback) {
  const hit = process.argv.find((row) => row.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return fallback;
}

const ERA = String(arg("era", "1942"));
const SEED = Number(arg("seed", 32));
const ROUNDS = Math.max(1, Number(arg("rounds", 20)));
const LEVEL = Number(arg("level", 3));
const FILE_ORDER = ["blue", "red"];
const clone = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

const alive = (match, side) => match.pieces.filter((piece) => piece && piece.side === side && Number(piece.strength) > 0).length;

function plan(match, side) {
  const copy = clone(match);
  copy.opponentLevel = LEVEL;
  return { side, rows: ordersFor(copy, side) || [] };
}

function file(match, side, rows, counts) {
  const remap = new Map();
  for (const row of rows) {
    if (row.type === "bot_buy") {
      const at = row.at || {};
      let result;
      try {
        result = buy(match, side, row.kind || "infantry", at.x, at.y, boardPayload(), LEVEL,
          { allowUnreadySite: row.allowUnreadySite === true });
      } catch (err) {
        result = { error: String((err && err.message) || err) };
      }
      if (result && result.ok) {
        remap.set(row.pieceId, result.piece.id);
        counts.buy += 1;
      } else {
        counts.refused += 1;
      }
      continue;
    }
    if (row.type === "bot_order" || row.type === "bot_defend") {
      const pieceId = remap.has(row.pieceId) ? remap.get(row.pieceId) : row.pieceId;
      const to = row.to || {};
      let result;
      try {
        result = issueOrder(match, side, pieceId, to.x, to.y);
      } catch (err) {
        result = { error: String((err && err.message) || err) };
      }
      if (result && result.ok) {
        if (row.type === "bot_order") counts.order += 1;
        else counts.defend += 1;
      } else {
        counts.refused += 1;
      }
      continue;
    }
    counts.other += 1;
  }
}

const sites = matchSites(ERA);
const match = openMatch(ERA, sites, { seed: SEED });
match.seats = { blue: { username: "Bot A", kind: "bot" }, red: { username: "Bot B", kind: "bot" } };
match.clock = "running";
seedOwners(match);

const per = { blue: { buy: 0, order: 0, defend: 0, other: 0, refused: 0 }, red: { buy: 0, order: 0, defend: 0, other: 0, refused: 0 } };
const snap = {};
const calm = {};
const take = (round) => {
  snap["r" + round] = { blue: alive(match, "blue"), red: alive(match, "red") };
  // What the site loop sees on the board at that round, per seat: how many own sites score negative,
  // and the smallest score. This is 1178/1183's input, so a calm board reads 0 here.
  const row = {};
  for (const side of FILE_ORDER) {
    const list = (match.sites || []).filter((site) => site && site.owner === side);
    const scores = list.map((site) => siteThreat(match, site, side));
    row[side] = { own: list.length, negative: scores.filter((value) => value < 0).length, min: scores.length ? Math.min(...scores) : null,
      threatened: threatenedSites(match, side).length };
  }
  calm["r" + round] = row;
};

take(0);
while (!match.over && match.round < ROUNDS) {
  const plans = { blue: plan(match, "blue"), red: plan(match, "red") };
  for (const side of FILE_ORDER) file(match, side, plans[side].rows, per[side]);
  tickMatch(match);
  const round = Number(match.round);
  if (round === 10 || round === 20) take(round);
}
if (!snap["r10"]) take(Math.min(10, Number(match.round) || 0));
if (!snap["r20"]) take(Math.min(20, Number(match.round) || 0));

const out = {
  root: ROOT, era: ERA, seed: SEED, rounds: Number(match.round), level: LEVEL, over: Boolean(match.over),
  per_side: per, pieces: snap, siteLoop: calm,
  end: { blue: alive(match, "blue"), red: alive(match, "red") },
};
console.log(JSON.stringify(out));