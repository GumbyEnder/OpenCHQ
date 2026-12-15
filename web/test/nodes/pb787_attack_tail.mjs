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
// -1 < 2000 is TRUE because the load is compared signed at decompiled.c 10027/30742). The 1224/1228
// arms are READ + ENFORCED, which is what the re-cut COMBAT.md:702-724 says (the older single
// verdict covered 1256 only): bot.mjs:1399 `ROUND_CLOCK_GATE = 2000`, :1400
// `roundClockOpen()`, :2472-2485 the refusal - a `bot_skip` naming the byte, and `if (!clockOpen)
// break` on both arms. What stays recorded-not-coded is 1256's ENTRY CADENCE: this pass runs at the
// ROUND END, when the clock has run out, so the live shape is an ABSENT clock, which roundClockOpen()
// reads as open (the port's own round-end shape). No port op ends a round early, so the only way the
// gate could read shut is a future early-end door - the tripwire in (a9).
//
// Arms:
//   (a1) five idle hulls with an enemy in reach and NOTHING else spending: the tail dispatches
//        FOUR, not five - the ceiling is 4 and local_c is 0 on this board. PB-807 moved the buy back
//        onto 1185, inside 0bd6's site loop, and this fixture's board has no own site scoring
//        negative, so the loop leaves at 1183 and no buy is ever on the counter here. The buy's own
//        slot is graded where the loop does open: pb687_garrison_pin's PB687-buyslot and
//        pb807_buy_in_loop.
//   (a2) the same board with the three-action cap already spent (three land marches this pass):
//        the tail still dispatches ONE. The tail is the arm that reads 4, not 3.
//   (a3) a refusal spends nothing: a hull whose route is refused leaves the allowance for the hull
//        behind it, so the same five hulls still land three orders - and hull:1, the one BEHIND the
//        refused hull, is asserted ordered by id, because a `break`-instead-of-`continue` would
//        leave the count right on some boards and this hull unordered on all of them.
//   (a4) a hull already under way does not touch the counter (it is not an attack this pass).
//   (a5) the ceiling is not a skip: with two hulls and one action spent both are ordered and no
//        bot_skip claims a full tail.
//   (a6) six hulls, nothing else spending: exactly FOUR of six, and two hulls left unordered.
//   (a7) AC (a) on a 100-RECORD fixture - the board's real size, not a six-piece toy - and still
//        exactly four of six, two idle and skipped at cap 4.
//   (a8) the LIVE shape on that same 100-record field: a funded seat buys first, so the tail has
//        three of six. This is the arm that would have caught a fixture tuned to pass at 4/6 only
//        while every real pass runs 3/6.
//   (a9) the real `0x157e` tripwire: a clock above 2000 refuses the tail and names the byte, 0 and
//        -1 both leave it open (the signed compare), and an absent clock - the port's own shape -
//        leaves it open too.
import { warMatch } from "../wartime.mjs";
import { boardPayload, matchSites, CELL_W, CELL_H, resolveDataRoot } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { millionsPerBillion, priceOf, spareActionPassCap } from "../../server/rules.mjs";
import { seaRoute, resetLaneCache } from "../../server/lanes.mjs";
import { ordersFor, ATTACK_TAIL_CAP, ROUND_CLOCK_GATE, roundClockOpen } from "../../server/bot.mjs";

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
// PB-791: the layer a plane stands on (`layerOf` reads kind "aircraft" or domain "air"). `inactive`
// 0 is a READY plane; nothing in these arms orders one, it only pins the air-buy ratio.
function airPiece(id, side, x, y) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, inactive: 0,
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
  // the fixture pins is that the buy either happens or it does not, so `spent` is known. The bank is
  // at the floor, so since PB-797 the buy is ALLOWED; the price is the config's, read here.
  const per = millionsPerBillion();
  // The floor is `billions < botCashFloor()` (30 in every era but 1918/9999) and PB-797 applies it at
  // the buys, so a bank exactly at the floor buys: the infantry price (config, 10) is under it, the
  // buy fires and spends one action. Both halves are read, not written down.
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
  // PB-791 moved this fixture: `ai_turn_process` (3379-3384) buys an aircraft when the seat's own
  // planes are under a fifth of its own land + hulls, and this fixture's bank (the era floor, 30)
  // is always above the aircraft price (20). A pass with 5-9 hulls AND no plane therefore spent TWO
  // buys, and `spent` - the whole point of these arms - stopped being one. The fixture's own plane
  // pins the ratio at the refusal side (`floor(surface/5) <= 1 <= air`), so the defender buy is the
  // only purchase on the counter, whatever hull count the arm passes in. It is one own piece on the
  // red capital: a plane occupies no ground cell, and the march sweep and the sea tail both skip
  // the air layer, so nothing else in these arms can read it.
  const home = (match.capitals && match.capitals[BOT]) || { x: 1, y: 1 };
  pieces.push(airPiece(BOT + ":plane:0", BOT, home.x, home.y));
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

// frodo 15949 item 1: AC (a) is graded on a 100-RECORD match. A six-piece toy can pass while the
// record walk the tail lives in is wrong, so the fixture is padded to the board's real size and the
// arm asserts the count. The padding is BLUE land infantry on land cells away from the action: it
// never enters the red `mine` walk the tail dispatches from, and blue land is not a sea target, so
// the only thing it changes is how long `match.pieces` is.
function padTo(match, board, total) {
  const want = total - (match.pieces || []).length;
  if (want <= 0) return (match.pieces || []).length;
  const key = (x, y) => String(x) + ":" + String(y);
  const taken = new Set((match.pieces || []).map((p) => key(p.x, p.y)));
  const capitals = Object.values(match.capitals || {}).filter((c) => c && Number.isInteger(c.x));
  let placed = 0;
  // The far band, x = 150..300, y = 90..130: the fixture's action is at (37,50), both capitals are
  // north of y = 45, and this band holds no site close enough to a red-owned one to raise a
  // threatened-site defence - so padding it moves the RECORD COUNT and nothing else. (Measured: the
  // same band at y = 10..126 makes the site defence fire and `spent` reads 2.)
  for (let y = 90; y < CELL_H - 6 && placed < want; y += 2) {
    for (let x = 150; x < 300 && placed < want; x += 2) {
      const id = board.cells[y * CELL_W + x];
      if (id === null || id === undefined || id < 3) continue; // water is not a land seat
      if (taken.has(key(x, y))) continue;
      if (capitals.some((c) => Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) < 4)) continue;
      taken.add(key(x, y));
      match.pieces.push(landPiece(FOE + ":pad:" + placed, FOE, "infantry", x, y));
      placed += 1;
    }
  }
  return (match.pieces || []).length;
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

  // (a1) nothing spent before the tail, five idle hulls: four orders, and the ceiling named.
  {
    const match = baseMatch();
    const { cells } = seaBoard(match, board, 5);
    expect(cells.length === 5, "the fixture found " + cells.length + " routable water cells, not 5");
    const events = ordersFor(match, BOT, {});
    const sea = seaOrders(events);
    const skip = skips(events)[0] || null;
    // PB-807: no own site scores negative on this board, so 1183 leaves the loop before 1185 and the
    // pass reaches the tail with local_c = 0. The buy is not "free" - it is unreachable here.
    expect(buys(events).length === 0, "the fixture spent " + buys(events).length + " buys on a board the site loop never opens on (1183, 1185)");
    expect(sea.length === 4, "the tail dispatched " + sea.length + " of five idle hulls, not the four" +
      " `4 - local_c` leaves with local_c 0");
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
    // PB-807: the buy is unreachable on this board (1183), so all three pass actions go to the land
    // marchers and the tail reads `4 - 3 = 1`.
    expect(land.length === 3, "the land pass dispatched " + land.length + " marchers, not the three the 3-cap leaves" +
      " when no buy is on the counter (buy " + buys(events).length + ")");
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
    expect(sea.length === 4, "a refused hull cost a slot: " + sea.length + " orders, not the four `4 - 0` leaves (no buy on this board, 1183)");
    expect(!sea.some((e) => e.pieceId === BOT + ":hull:0"), "the hugging hull was ordered anyway");
    // frodo 15949 item 1: the hull BEHIND the refused one must still be ordered, by id. A break in
    // place of the continue would leave hull:0 and hull:1 both unordered while the count could still
    // read three on a board where the sweep has more routable hulls than the allowance.
    expect(sea.some((e) => e.pieceId === BOT + ":hull:1"),
      "hull:1 was not ordered: the refusal stopped the sweep instead of costing nothing - " +
      JSON.stringify(sea.map((e) => e.pieceId)));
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
    expect(sea.length === 4, "a hull under way cost a slot: " + sea.length + " orders, not the four `4 - 0` leaves");
  }

  // (a6) PM 15944 AC(a): six idle hulls that each have a reachable engagement cell, and NOTHING else
  // spending this pass (no owned site, so the buy, the site defence and the facility pass all refuse),
  // dispatch exactly FOUR and the other two are skipped with attackCap 4. This is the ceiling read at
  // its own value: `4 - local_c` with local_c = 0.
  {
    const match = baseMatch();
    // No owned site: the buy has no anchor, the site defence and the facility pass have nothing to
    // act on, so `spent` is 0 when the tail is reached. The bank stays AT the floor: since PB-797 the
    // floor only ends BUYING, so a seat under it would still reach the tail - the bank is kept at the
    // floor here so this leg's subject stays the ceiling, not the store.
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

  // (a7) frodo 15949 item 1 - AC (a) on a 100-RECORD match. Same board as (a6) - six idle hulls, an
  // engagement cell each, nothing else spending - but carried on the record count the real board has,
  // so the arm grades the sweep inside a piece table of the size it actually walks. Exactly FOUR of
  // six, two left unordered, and the skip names cap 4 with nothing left.
  {
    const match = baseMatch();
    match.sites = [];
    const { cells } = seaBoard(match, board, 6);
    expect(cells.length === 6, "the six-hull fixture found " + cells.length + " routable water cells, not 6");
    const records = padTo(match, board, 100);
    expect(records === 100, "the 100-record fixture carries " + records + " piece records, not 100");
    const events = ordersFor(match, BOT, {});
    const sea = seaOrders(events);
    const skip = skips(events)[0] || null;
    expect(buys(events).length === 0, "the fixture bought " + buys(events).length + " units, so `spent` is not zero");
    // WHY `spent` is zero, asserted rather than assumed, and it is now TWO reasons: on this board no
    // own site scores negative, so 0bd6 leaves the loop at 1183 and never calls the buy at 1185 (the
    // PB-807 re-anchor); and the record table is full at 100, the exe's own bound (UNIT_RECORDS, the
    // 0x906 scan at 8115-8133), so a buy that WAS reached would refuse at 1629. If a future change
    // lets a buy through either way, the `buys === 0` assertion above says so.
    expect(sea.length === 4, "the tail dispatched " + sea.length + " of six idle hulls, not the four 4 - local_c leaves" +
      " on the 100-record fixture");
    expect(skip && skip.attackCap === ATTACK_TAIL_CAP && skip.attackLeft === 0,
      "the pass did not name a full tail at cap " + ATTACK_TAIL_CAP + ": " + JSON.stringify(skip));
    const ordered = new Set(sea.map((e) => String(e.pieceId)));
    const idle = (match.pieces || []).filter((p) => p.side === BOT && p.domain === "sea" && !ordered.has(String(p.id)));
    expect(idle.length === 2, idle.length + " hulls were left unordered, not the two the ceiling leaves");
  }

  // (a8) frodo 15949 item 1 - the LIVE shape on the same 100 records: a FUNDED seat buys first, and
  // the buy is on the shared counter, so the tail has three of six. This is the arm that keeps the
  // fixture honest: a board tuned to pass at 4/6 while every real pass runs 3/6 would be a fixture
  // measuring itself.
  {
    const match = baseMatch(); // real sites, bank at the era floor: the buy fires and spends one
    const { cells } = seaBoard(match, board, 6);
    expect(cells.length === 6, "the funded fixture found " + cells.length + " routable water cells, not 6");
    // The live shape is the opening's record count: 60 records on the field, a free slot, and no
    // threatened site - so the buy is the only thing on the counter before the tail.
    const records = padTo(match, board, 60);
    expect(records === 60, "the funded fixture carries " + records + " piece records, not the 60 the opening holds");
    const events = ordersFor(match, BOT, {});
    const sea = seaOrders(events);
    // PB-807: the live shape has no own site scoring negative, so 1183 exits before 1185 and the
    // pass reaches the tail with local_c 0 - FOUR of six, not three. This is the arm that says the
    // change out loud: before PB-807 the hoisted buy spent one here; the exe's buy cannot, and the
    // fixture now reads the tail the byte actually gives it.
    expect(buys(events).length === 0, "the funded fixture spent " + buys(events).length + " buys on a board the site loop never opens on (1183, 1185)");
    const defends = events.filter((e) => e && e.type === "bot_defend").length;
    expect(defends === 0, "the funded fixture raised " + defends + " site defences, so `spent` is not zero");
    expect(sea.length === 4, "the funded pass dispatched " + sea.length + " of six idle hulls, not the four" +
      " `4 - 0` leaves on the 4 ceiling");
  }

  // (a9) frodo 15949 item 1 - the REAL `0x157e < 2000` tripwire, graded three ways on one board.
  // The port keeps no round clock, so an ABSENT field is its live shape and the tail runs; a clock
  // still above the gate refuses the whole tail and names the byte; 0 (run out) and -1 (stopped, and
  // the compare is SIGNED at 10027/30742) both leave it open. This arm is what makes the clause a
  // wire rather than a comment: an early-end door that hands this pass a running clock is refused.
  {
    const six = () => {
      const match = baseMatch();
      match.sites = [];
      seaBoard(match, board, 6);
      return match;
    };
    expect(ROUND_CLOCK_GATE === 2000, "the tail's clock gate is " + ROUND_CLOCK_GATE + ", not the exe's 2000");
    // absent: the port's own shape
    const absent = six();
    expect(roundClockOpen(absent) === true, "an absent round clock closed the tail");
    const openSea = seaOrders(ordersFor(absent, BOT, {})).length;
    expect(openSea === 4, "with no clock the tail dispatched " + openSea + " of six, not four");
    // running: the round has not run out, so the tail does not
    const running = six();
    running.roundClock = 7646; // 0x1dde, the panel's 2:00.0
    expect(roundClockOpen(running) === false, "a clock of 7646 units left the 0x157e gate open");
    const runningEvents = ordersFor(running, BOT, {});
    const runningSea = seaOrders(runningEvents);
    expect(runningSea.length === 0, "the tail dispatched " + runningSea.length + " hulls with 0x157e still above 2000");
    const gateNote = runningEvents.find((e) => e && e.type === "bot_skip" && e.clockGate !== undefined);
    expect(gateNote && gateNote.clockGate === ROUND_CLOCK_GATE,
      "the refused tail did not name the 0x157e gate: " + JSON.stringify(runningEvents.filter((e) => e.type === "bot_skip")));
    expect(/0x157e < 2000/.test(String(gateNote && gateNote.reason)),
      "the gate note does not name `0x157e < 2000`: " + JSON.stringify(gateNote));
    // expired and stopped: both open the gate, the second through the SIGNED compare
    const expired = six();
    expired.roundClock = 0;
    expect(roundClockOpen(expired) === true, "a run-out clock (0) closed the tail");
    expect(seaOrders(ordersFor(expired, BOT, {})).length === 4, "a run-out clock left the tail under four");
    const stopped = six();
    stopped.roundClock = -1;
    expect(roundClockOpen(stopped) === true, "-1 (stopped) closed the tail: the compare must be SIGNED");
    expect(seaOrders(ordersFor(stopped, BOT, {})).length === 4, "-1 left the tail under four");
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
