// PB-636: the 1918 bot-vs-bot war never ends, because the pass spends itself before the army moves.
//
// What fails if this is removed / what this grades:
//   The AI pass is three actions (0bd6's shared counter, `spareActionPassCap()`), entered only while
//   actions remain. On the real 1918 board a seat's round-0 pass is already 1 buy + 2 site-defence
//   dispatches, so the army pass is handed a budget of 0 and NO land piece is ever ordered. Measured
//   on 43d0c20, 1918 seed 1942, level 3 both seats: blue issues 0 bot_order rows in 1500 rounds (the
//   only paths its pieces carry come from bot_defend), red issues 119, and the match ends no round.
//
//   Arm 1 is the control the cause needs: the army pass itself can dispatch a piece from London's
//   approach toward Berlin, so a zero in arm 2 is a budget reading, not a dead bot.
//   Arm 2 is the cause: the round-0 pass split.
//   Arm 3 is the card: the war reaches a terminal end (match.over) and both seats issue army
//   dispatches. It is RED at 43d0c20 and is what the fix turns green; it is not a soak (no server,
//   no page), just the engine at speed.
//
// Mutant (next commit): M-15 restores the defence pass spending the whole budget and must red arm 2.

import { boardPayload, matchSites } from "../../../web/server/board.mjs";
import { openMatch } from "../../../web/server/match.mjs";
import { tickMatch } from "../../../web/server/tick.mjs";
import { ordersFor, marchOne } from "../../../web/server/bot.mjs";
import { buy, seedOwners } from "../../../web/server/economy.mjs";
import { issueOrder } from "../../../web/server/move.mjs";
import { spareActionPassCap } from "../../../web/server/rules.mjs";

export const name = "pb636 stall: the 1918 pass spends all three actions before the army moves";

const ERA = "1918";
const SEED = 1942;
const LEVEL = 3;
const ROUNDS = 60;
const BOARD = boardPayload();
const SITES = matchSites(ERA, BOARD);

// The harness's own replay shape (tools/t032-bot-vs-bot.mjs planOrders + fileOrders), cut down to
// the two row types a pass can file. A refusal is not swallowed: it lands on the caller's tally.
function openBoard() {
  const match = openMatch(ERA, SITES, { seed: SEED, opponentLevel: LEVEL });
  match.seats = { blue: { username: "Bot A", kind: "bot" }, red: { username: "Bot B", kind: "bot" } };
  match.clock = "running";
  seedOwners(match);
  return match;
}

function plan(match, side) {
  const clone = structuredClone(match);
  clone.opponentLevel = LEVEL;
  return { side, rows: ordersFor(clone, side) || [], pool: clone.botRepeatPool && clone.botRepeatPool[side] };
}

function file(match, planned, refused) {
  const remap = new Map();
  for (const row of planned.rows) {
    if (row.type === "bot_buy") {
      const at = row.at || {};
      let result = null;
      try {
        result = buy(match, planned.side, row.kind || "infantry", at.x, at.y, BOARD, LEVEL,
          { allowUnreadySite: row.allowUnreadySite === true });
      } catch (err) {
        result = { error: String((err && err.message) || err) };
      }
      if (result && result.ok) remap.set(row.pieceId, result.piece.id);
      else refused.push("buy " + String((result && result.error) || "refused"));
      continue;
    }
    if (row.type === "bot_order" || row.type === "bot_defend") {
      const id = remap.has(row.pieceId) ? remap.get(row.pieceId) : row.pieceId;
      const to = row.to || row.site || {};
      try {
        const result = issueOrder(match, planned.side, id, to.x, to.y);
        if (!result || !result.ok) refused.push((row.type === "bot_order" ? "order " : "defend ") + ((result && result.error) || "refused"));
      } catch (err) {
        refused.push((row.type === "bot_order" ? "order " : "defend ") + String((err && err.message) || err));
      }
    }
  }
  if (planned.pool !== undefined) {
    if (!match.botRepeatPool) match.botRepeatPool = {};
    match.botRepeatPool[planned.side] = planned.pool;
  }
}

const count = (rows, type) => rows.filter((row) => row.type === type).length;

export async function run(ctx) {
  const { fail } = ctx;
  const cap = spareActionPassCap();

  // ---- arm 1: control - the army pass can dispatch on this board -----------------------------
  const control = openBoard();
  const walker = control.pieces.find((piece) => piece.side === "blue" && piece.domain === "land"
    && !(piece.x === control.capitals.blue.x && piece.y === control.capitals.blue.y));
  if (!walker) fail("PB-636: the 1918 opening has no blue land piece to use as the march control");
  walker.x = 147; walker.y = 30; walker.path = []; walker.holdRounds = 0;
  const controlEvents = [];
  const destination = marchOne(control, "blue", walker, control.capitals.red, controlEvents);
  const controlOrders = controlEvents.filter((event) => event.type === "bot_order").length;
  if (!destination || controlOrders === 0) {
    fail("PB-636: the control failed - marchOne could not dispatch " + walker.id + " from 147,30 toward Berlin ("
      + JSON.stringify(controlEvents.map((event) => event.reason || event.type)) + "), so a zero below is not a budget reading");
  }

  // ---- arm 2: the cause - the round-0 pass split -------------------------------------------
  const opening = openBoard();
  const blueRows = plan(opening, "blue").rows;
  const buys = count(blueRows, "bot_buy");
  const defends = count(blueRows, "bot_defend");
  const orders = count(blueRows, "bot_order");
  const spent = buys + defends + orders;
  const armyBudget = Math.max(0, cap - spent);
  const defendCells = blueRows.filter((row) => row.type === "bot_defend")
    .map((row) => (row.to ? row.to.x + "," + row.to.y : "none"));

  // ---- arm 3: the card - the war ends, and both seats move ---------------------------------
  const war = openBoard();
  const warCounts = { blue: 0, red: 0 };
  const refused = [];
  while (!war.over && war.round < ROUNDS) {
    const a = plan(war, "blue");
    const b = plan(war, "red");
    warCounts.blue += count(a.rows, "bot_order");
    warCounts.red += count(b.rows, "bot_order");
    file(war, a, refused);
    file(war, b, refused);
    tickMatch(war);
  }
  const ended = Boolean(war.over);

  const measured = [
    "cap=" + cap,
    "r0 blue: buy=" + buys + " defend=" + defends + " order=" + orders + " -> armyBudget=" + armyBudget,
    "r0 defend cells=[" + defendCells.join(" ") + "]",
    war.round + " rounds: ended=" + ended + " blue army orders=" + warCounts.blue + " red army orders=" + warCounts.red,
    "refused=" + (refused.length ? refused.slice(0, 4).join(" | ") : "0"),
  ].join("; ");

  if (armyBudget !== 0) {
    fail("PB-636: the round-0 pass left the army a budget of " + armyBudget + ", so the starvation this card grades has moved (" + measured + ")");
  }
  if (warCounts.blue === 0) {
    fail("PB-636: blue issued no army dispatch in " + war.round + " rounds, so the war is a siege neither side joins (" + measured + ")");
  }
  if (!ended) {
    fail("PB-636: the 1918 bot-vs-bot war reached no terminal end in " + ROUNDS + " rounds (" + measured + ")");
  }
}
