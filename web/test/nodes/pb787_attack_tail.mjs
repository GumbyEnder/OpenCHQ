// PB-787 node leg: 0bd6's combat tail reads the SAME `local_c` one step above the three-action cap.
//
// The literal (decompiled.c md5 547f99f9…, 1220-1230):
//   if (bVar5 && local_c < 4) { iVar4 = execute_combat(4 - local_c); local_c += iVar4; }
//   if (bVar5 && *(int *)0x157e < 2000 && local_c < 4) { iVar4 = select_combat_targets(); local_c += iVar4; }
//   if (bVar5 && *(int *)0x157e < 2000 && local_c < 4) { FUN_107e_1f38(); }
// and 1256-1266 repeats the same pair around `resolve_combat(4 - local_c)`. Each arm adds its own
// return into `local_c`, so a call that returns 0 spends no slot: a hull with no enemy, no route, or
// a refused order leaves the allowance where it was. The port's tail (`ordersFor`, bot.mjs) is
// `select_combat_targets` + the order dispatch, and `spent` is the same shared counter the buy, the
// site defence, the facility pass, the garrison hold and the march write.
//
// `0x157e` is the round clock in 1/64 s (0x1dde = 2:00.0 at speed 0, STRUCTS.md:79; -1 stopped, and
// -1 < 2000 is TRUE because the load is compared signed at decompiled.c 10027/30742). This pass runs
// at the ROUND END, when the clock has run out, so the gate is open where the port runs it and is
// read-not-modelled (the same position COMBAT.md:702-724 already takes on 1256). No port op ends a
// round early, so the only way it could read shut is a future early-end door - the tripwire below.
//
// Arms:
//   (a1) five idle hulls with an enemy in reach and one action already spent on the buy: the tail
//        dispatches THREE, not five - the ceiling is 4 on the shared counter, and the buy is on it.
//   (a2) the same board with the three-action cap already spent (three land marches this pass):
//        the tail still dispatches ONE. The tail is the arm that reads 4, not 3.
//   (a3) a refusal spends nothing: a hull whose route is refused leaves the allowance for the hull
//        behind it, so the same five hulls still land three orders.
//   (a4) a hull already under way does not touch the counter (it is not an attack this pass).
//   (a5) the clock gate: the pass the port runs is at the round end, clock spent, gate open - the
//        tail dispatches; the arm names `0x157e < 2000` so a future early-end door has to read it.
import { warMatch } from "../wartime.mjs";
import { boardPayload, matchSites, CELL_W, CELL_H, resolveDataRoot } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { millionsPerBillion, priceOf, spareActionPassCap } from "../../server/rules.mjs";
import { seaRoute, resetLaneCache } from "../../server/lanes.mjs";
import { ordersFor, ATTACK_TAIL_CAP } from "../../server/bot.mjs";

export const name = "pb787_attack_tail";

const BOT = "red";
const FOE = "blue";

function seaPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 9999, maxStrength: 9999, ...extra,
  };
}
function landPiece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, ...extra,
  };
}

// A water cell, and a route from it to `target` - the pair the tail's own sea arm needs. Read off
// the served board, not assumed: the lane table snaps and refuses on its own terms.
function waterCellsNear(board, target, count) {
  const out = [];
  // `seaRoute(dataRoot, from, to)` answers the lane plan's STEPS or null (lanes.mjs:597) - the same
  // call the tail makes, so a cell this scan accepts is a cell the tail can route.
  const root = resolveDataRoot() || "";
  for (let radius = 2; radius < 9 && out.length < count; radius += 1) {
    for (let dy = -radius; dy <= radius && out.length < count; dy += 1) {
      for (let dx = -radius; dx <= radius && out.length < count; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = target.x + dx;
        const y = target.y + dy;
        if (x < 1 || y < 1 || x >= CELL_W - 1 || y >= CELL_H - 1) continue;
        const id = board.cells[y * CELL_W + x];
        if (id === null || id === undefined || id < 0 || id > 2) continue;
        if (out.some((cell) => cell.x === x && cell.y === y)) continue;
        let route = null;
        try { route = seaRoute(root, { x, y }, target); } catch { route = null; }
        if (!Array.isArray(route) || !route.length) continue;
        out.push({ x, y });
      }
    }
  }
  return out;
}

// A water cell at distance 1 from `target`: the hull that cannot close, because the enemy holds the
// only cell it would sail into and the approach cell is the hull's own. Used by arm (a3), which needs
// a dispatch the product genuinely REFUSES rather than one it never attempts.
function huggingCell(board, target) {
  // South first: the other hulls are placed on the rings NORTH of the target (dy = -radius is the
  // first row the ring scan reaches), so a cell on the far side keeps the refused hull off their
  // approach cell and the arm grades the allowance, not the traffic.
  for (let dy = 1; dy >= -1; dy -= 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (!dx && !dy) continue;
      const x = target.x + dx;
      const y = target.y + dy;
      if (x < 1 || y < 1 || x >= CELL_W - 1 || y >= CELL_H - 1) continue;
      const id = board.cells[y * CELL_W + x];
      if (id === null || id === undefined || id < 0 || id > 2) continue;
      return { x, y };
    }
  }
  return null;
}

function baseMatch() {
  resetLaneCache();
  const match = warMatch("1942", matchSites("1942"), { seed: 32 });
  seedOwners(match);
  // The buy is one of the pass's actions and the fixture needs it DETERMINISTIC: exactly the era's
  // floor in the bank, at least one infantry price above it or below it is not the question - what
  // the fixture pins is that the buy either happens or it does not, so `spent` is known. The floor
  // passes the entry guard; the price is the config's, read here rather than written down.
  const per = millionsPerBillion();
  // The entry guard is `billions < botCashFloor()` (30 in every era but 1918/9999), so the bank is
  // exactly the floor: the pass runs, and the infantry price (config, 10) is under it, so the buy
  // fires and spends one action. Both halves are read, not written down.
  match.sides[BOT].cash = per * 30;
  match.sides[BOT].level = 3;
  match.round = 5;
  return match;
}

// The enemy hull the tail steers at, and the idle hulls that steer at it.
function seaBoard(match, board, hullCount, opts = {}) {
  const target = opts.target || { x: 37, y: 50 };
  const cells = waterCellsNear(board, target, hullCount);
  const pieces = [];
  pieces.push(seaPiece(FOE + ":hull:0", FOE, "cruiser", target.x, target.y));
  if (opts.hug) {
    const hug = huggingCell(board, target);
    if (hug) cells[0] = hug;
  }
  cells.forEach((cell, i) => {
    const extra = {};
    if (opts.sailing && opts.sailing.includes(i)) {
      // A hull already under way: a path that still points somewhere, so the tail's own `hasPath`
      // branch skips it - and, in the exe, the sweep never reaches it as an idle attacker.
      extra.path = [{ x: cell.x, y: cell.y - 1 }];
    }
    pieces.push(seaPiece(BOT + ":hull:" + i, BOT, "cruiser", cell.x, cell.y, extra));
  });
  match.pieces = pieces;
  return { pieces, cells };
}

// Three land pieces that march on the enemy capital: the fixture's way of spending the three-action
// cap before the tail, so arm (a2) grades a tail that runs with nothing left.
function landSpenders(match, board, count) {
  const capital = match.capitals[FOE] || { x: 181, y: 25 };
  const spots = [];
  for (let r = 1; r < 14 && spots.length < count; r += 1) {
    for (let dy = -r; dy <= r && spots.length < count; dy += 1) {
      for (let dx = -r; dx <= r && spots.length < count; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = capital.x + dx;
        const y = capital.y + dy;
        if (x < 1 || y < 1 || x >= CELL_W - 1 || y >= CELL_H - 1) continue;
        const id = board.cells[y * CELL_W + x];
        if (id === null || id === undefined || id < 0) continue; // water
        if (match.pieces.some((p) => p.x === x && p.y === y)) continue;
        if (spots.some((c) => c.x === x && c.y === y)) continue;
        spots.push({ x, y });
      }
    }
  }
  for (const spot of spots) {
    match.pieces.push(landPiece(BOT + ":inf:" + spots.indexOf(spot), BOT, "infantry", spot.x, spot.y));
  }
  return spots;
}

const orders = (events) => events.filter((e) => e && e.type === "bot_order");
const seaOrders = (events) => orders(events).filter((e) => /:hull:/.test(String(e.pieceId)));
const skips = (events) => events.filter((e) => e && e.type === "bot_skip" && e.attackCap !== undefined);
const buys = (events) => events.filter((e) => e && e.type === "bot_buy");

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => { if (!condition) fail("pb787: " + message); };

  const board = boardPayload();
  if (!board || !Array.isArray(board.cells)) { fail("pb787: no board payload"); return; }

  // (a0) the constant the card names.
  expect(ATTACK_TAIL_CAP === 4, "the tail's ceiling is " + ATTACK_TAIL_CAP + ", not the exe's 4 (1220/1224/1228)");
  expect(spareActionPassCap() === 3, "the pass cap is " + spareActionPassCap() + ", so the tail is not the 4-arm");

  // (a1) one action on the buy, five idle hulls: three orders, and the ceiling named.
  {
    const match = baseMatch();
    const { cells } = seaBoard(match, board, 5);
    expect(cells.length === 5, "the fixture found " + cells.length + " routable water cells, not 5");
    const events = ordersFor(match, BOT, {});
    const sea = seaOrders(events);
    const skip = skips(events)[0] || null;
    expect(buys(events).length === 1, "the fixture spent " + buys(events).length + " buys, not one - `spent` is not pinned");
    expect(sea.length === 3, "the tail dispatched " + sea.length + " of five idle hulls, not 4 - local_c = 3 with one buy");
    expect(skip && skip.attackLeft === 0, "the pass left no bot_skip naming the full tail: " + JSON.stringify(skip));
    expect(orders(events).length <= 4, "the pass issued " + orders(events).length + " orders plus a buy, over the 4 ceiling");
  }

  // (a2) the three-action cap already spent: the tail is the arm that reads 4 and still acts once.
  {
    const match = baseMatch();
    const { cells } = seaBoard(match, board, 5);
    const spots = landSpenders(match, board, 3);
    expect(spots.length === 3, "the fixture placed " + spots.length + " land spenders, not 3");
    const events = ordersFor(match, BOT, {});
    const land = orders(events).filter((e) => /:inf:/.test(String(e.pieceId)));
    const sea = seaOrders(events);
    expect(land.length === 2, "the land pass dispatched " + land.length + " marchers, not the two the 3-cap leaves" +
      " after the buy (buy " + buys(events).length + ")");
    expect(sea.length === 1, "with the 3-cap spent the tail dispatched " + sea.length + ", not the one 4 - local_c leaves");
    expect(skips(events).length === 1, "the pass did not name the full tail at spent >= 4");
  }

  // (a3) a refusal spends nothing: a hull one cell from the enemy, with the enemy holding the only
  // cell it would sail into, is refused ("Another piece holds that cell"), and the three behind it
  // still dispatch on the same allowance. A `continue` that skipped it silently would leave the
  // bot_order count right and the note missing, which is why the note is graded too.
  {
    const match = baseMatch();
    const { cells } = seaBoard(match, board, 5, { hug: true });
    const hug = cells[0] || null;
    expect(hug !== null, "the fixture found no cell adjacent to the enemy hull");
    const events = ordersFor(match, BOT, {});
    const sea = seaOrders(events);
    expect(sea.length === 3, "a refused hull cost a slot: " + sea.length + " orders, not the three the allowance leaves");
    expect(!sea.some((e) => e.pieceId === BOT + ":hull:0"), "the hugging hull was ordered anyway");
    const notes = events.filter((e) => e && e.type === "bot_skip" && e.pieceId === BOT + ":hull:0");
    expect(notes.length === 1, "the refused hull left " + notes.length + " notes, not the one refusal");
    expect(/holds that cell/.test(String(notes[0] && notes[0].reason)), "the refusal was not the occupancy one: " + JSON.stringify(notes[0]));
  }

  // (a4) a hull already under way is not an attack and does not touch the counter.
  {
    const match = baseMatch();
    const { cells } = seaBoard(match, board, 5, { sailing: [0] });
    expect(cells.length === 5, "the sailing fixture found " + cells.length + " cells, not 5");
    const events = ordersFor(match, BOT, {});
    const sea = seaOrders(events);
    expect(!sea.some((e) => e.pieceId === BOT + ":hull:0"), "the tail re-ordered a hull already under way");
    expect(sea.length === 3, "a hull under way cost a slot: " + sea.length + " orders, not three");
  }

  // (a6) PM 15944 AC(a): six idle hulls that each have a reachable engagement cell, and NOTHING else
  // spending this pass (no owned site, so the buy, the site defence and the facility pass all refuse),
  // dispatch exactly FOUR and the other two are skipped with attackCap 4. This is the ceiling read at
  // its own value: `4 - local_c` with local_c = 0.
  {
    const match = baseMatch();
    // No owned site: the buy has no anchor, the site defence and the facility pass have nothing to
    // act on, so `spent` is 0 when the tail is reached. The bank stays AT the floor - a seat under it
    // returns at :3257 and the tail is never reached at all.
    match.sites = [];
    const { cells } = seaBoard(match, board, 6);
    expect(cells.length === 6, "the six-hull fixture found " + cells.length + " routable water cells, not 6");
    const events = ordersFor(match, BOT, {});
    const sea = seaOrders(events);
    const skip = skips(events)[0] || null;
    expect(buys(events).length === 0, "the fixture bought " + buys(events).length + " units, so `spent` is not zero");
    expect(sea.length === 4, "the tail dispatched " + sea.length + " of six idle hulls, not the four 4 - local_c leaves");
    expect(skip && skip.attackCap === ATTACK_TAIL_CAP && skip.attackLeft === 0,
      "the pass did not name a full tail at cap " + ATTACK_TAIL_CAP + ": " + JSON.stringify(skip));
    const ordered = new Set(sea.map((e) => String(e.pieceId)));
    const idle = (match.pieces || []).filter((p) => p.side === BOT && p.domain === "sea" && !ordered.has(String(p.id)));
    expect(idle.length === 2, idle.length + " hulls were left unordered, not the two the ceiling leaves");
  }

  // (a5) the ceiling is not a skip: with two hulls and one action spent, both are ordered and no
  // bot_skip claims a full tail. A `<= 0` test written one comparison too tight reads as a red here.
  {
    const match = baseMatch();
    const { cells } = seaBoard(match, board, 2);
    expect(cells.length === 2, "the two-hull fixture found " + cells.length + " cells");
    const events = ordersFor(match, BOT, {});
    expect(seaOrders(events).length === 2, "the tail dispatched " + seaOrders(events).length + " of two hulls");
    expect(skips(events).length === 0, "a full-tail skip fired with the allowance at 3");
  }
}
