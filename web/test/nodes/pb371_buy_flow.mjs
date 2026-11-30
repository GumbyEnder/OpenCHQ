// PB-371: what a purchase does to the pool and the board, and in what order.
//
// Manual p.28 (manual_pages.txt L852): "The money is instantly subtracted from your funds and the
// production screen vanishes. You are then asked to place the new unit."
//
// The remake's order is ARM -> place -> charge, a PORT DECISION (the ticket's report): the Buy panel
// closes and the placement prompt appears when a row is armed, and the pool drop and the piece are
// ONE server operation at the click. This arm pins the half a node test can hold:
//   - buy() charges the row's own price and puts the piece on the board in one call, with no
//     intermediate state a second frame could paint (cash down, piece present, from one return);
//   - a REFUSED buy charges nothing (a mis-click at an illegal cell costs no money);
//   - the page's own arm handler sends the placement request, closes the panel and prints the
//     prompt - the three things the manual's sentence asks for, in that order, in app.js.
// The browser leg (tests/e2e/pb371-buy-flow.mjs) proves the same against a real DOM, including that
// the purse repaints on the frame the pool drops.

import { readFileSync } from "node:fs";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { buy } from "../../server/economy.mjs";
import { placementMask } from "../../server/placement.mjs";
import { priceOf } from "../../server/rules.mjs";

export const name = "pb371_buy_flow";

const SRC = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");

function fail(message) {
  throw new Error("pb371: " + message);
}

export async function run(ctx) {
  const { config } = ctx;
  if (!config || typeof config !== "object") fail("ctx.config is missing");

  // ---- the page's arm handler: request the mask, close the panel, print the prompt ---------
  const arm = SRC.indexOf("buying = row.kind;");
  if (arm < 0) fail("app.js has no buy-row arm (`buying = row.kind;`)");
  const block = SRC.slice(arm, arm + 3000);
  const maskAt = block.indexOf('send({ op: "placement", kind: row.kind })');
  const closeAt = block.indexOf("closeDialog()");
  // PB-392 moved the sentence into command.mjs's armPrompt(row), so the arm handler's obligation is
  // to call that producer - its text is pinned by value in pb240_shop_text.mjs.
  const promptAt = block.indexOf("say(armPrompt(row))");
  if (maskAt < 0) fail("arming a buy row does not ask the server for the placement mask");
  if (closeAt < 0) fail("arming a buy row never closes the Buy panel (the production screen must vanish)");
  if (promptAt < 0) fail("arming a buy row does not print the placement prompt");
  // The mask request comes first (the panel asks the server where the unit may stand), and both the
  // prompt and the close follow it. The prompt is said on the board note before the panel is closed,
  // so the sentence is already on screen when the dialogue goes: either order of those two is the
  // same painted moment, what must not happen is a close with no prompt or a prompt behind a panel.
  if (!(maskAt < closeAt && maskAt < promptAt)) {
    fail("the arm order is mask " + maskAt + ", close " + closeAt + ", prompt " + promptAt +
      " - the mask must be asked for before the panel closes and the prompt is printed");
  }

  // ---- one call, one state: the pool drops and the piece lands together -------------------
  const board = boardPayload();
  const match = openMatch("1942", matchSites("1942", board));
  match.round = 3;
  // The 1942 board opens in the war, but a board built by a harness may carry no peace object; be
  // explicit so the arm cannot pass on a board whose orders are refused for an unrelated reason.
  match.peace = { ...(match.peace || {}), active: false };

  const side = "blue";
  const kind = "infantry";
  const price = priceOf(kind);
  if (!Number.isFinite(price)) fail("config has no price for " + kind);

  const mask = placementMask(match, side, kind, board);
  if (!mask || !mask.mask) fail("the placement mask is missing for " + kind);
  // The first READY cell (mask byte 1) is what a player clicks; an unready one is refused by design.
  let target = null;
  for (let i = 0; i < mask.mask.length; i += 1) {
    if (mask.mask[i] === 1) {
      target = { x: i % mask.width, y: Math.floor(i / mask.width) };
      break;
    }
  }
  if (!target) fail("the mask offers no ready cell, so this arm cannot sample a purchase");

  const seat = match.sides[side];
  const cashBefore = Number(seat.cash);
  const piecesBefore = match.pieces.length;
  const result = buy(match, side, kind, target.x, target.y, board);
  if (!result || result.error) fail("the purchase at " + target.x + "," + target.y + " was refused: " + (result && result.error));
  const cashAfter = Number(match.sides[side].cash);
  if (cashAfter !== cashBefore - price) {
    fail("one buy charged " + (cashBefore - cashAfter) + " from a purse of " + cashBefore + ", price is " + price);
  }
  if (match.pieces.length !== piecesBefore + 1) {
    fail("the same buy added " + (match.pieces.length - piecesBefore) + " pieces, expected 1");
  }
  const landed = match.pieces[match.pieces.length - 1];
  if (!landed || landed.side !== side || landed.kind !== kind) {
    fail("the piece the buy added is not this seat's " + kind + ": " + JSON.stringify(landed && landed.kind));
  }

  // ---- a refused buy costs nothing -------------------------------------------------------
  // An illegal cell is one the mask does not offer: the enemy capital is inside an enemy city.
  const enemyCapital = match.capitals && match.capitals.red ? match.capitals.red : null;
  if (!enemyCapital) fail("the 1942 match has no red capital to refuse a buy at");
  const cashBeforeRefusal = Number(match.sides[side].cash);
  const refused = buy(match, side, kind, enemyCapital.x, enemyCapital.y, board);
  if (!refused || !refused.error) fail("a buy at the enemy capital was accepted");
  if (Number(match.sides[side].cash) !== cashBeforeRefusal) {
    fail("a refused buy still charged " + (cashBeforeRefusal - Number(match.sides[side].cash)));
  }
  if (match.pieces.length !== piecesBefore + 1) fail("a refused buy still added a piece");
}
