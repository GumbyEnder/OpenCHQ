// PB-791: the AI buys aircraft, and the arm that does it.
//
// What breaks if this file is removed: the port's only AI purchase arm goes back to the defender
// buy, which cannot buy a plane at all, and the per-era gate that decides WHEN the original's AI
// tops up its air force is prose again.
//
// The reading this node grades (docs/re/AI.md section 11, decompiled.c):
//   * The purchase routine is `ai_turn_process @ 107e:3bd0` (3230-3424). The defender buy
//     `FUN_107e_1612` (1607-1657) passes the literal 0 for the kind three times (:1629, :1635,
//     :1644), so it can only ever buy purchase slot 0.
//   * The aircraft arm is 3379-3384. Its gate, in full: `0x19e != 0` (never era 0 / 1918) AND the
//     force arm picked no kind AND `0xe488` is set AND `(0xc3b6 + 0xc3b7) / 5 > 0xc3b8` - own planes
//     under a fifth of own land + hull records - AND cash covers the 0x14 price units of :3381,
//     which is the price byte `0x2e16[5] = 20`.
//   * `0xe488` is a latch set at setup to `0x19e != 4` (:516), so every era but 9999 holds it from
//     round 0; era 4 earns it by seeing an enemy piece (:821) or by holding more than 0x14 own
//     records (:1008).
//
// The arms, per era:
//   (a) 1918 never buys one, whatever its cash and ratio, and says which line refuses it.
//   (b) the 1/5 boundary is exact: at surface 29, 5 planes is "at a fifth" (no buy) and 4 is "under"
//       (buy). Both sides are graded, so an off-by-one in the comparison reds.
//   (c) the cash gate is the price byte, not a number of its own: 19 refuses, 20 buys.
//   (d) 1942, 1986 and 2023 all reach the arm when their own ratio says so; 9999 does not until its
//       latch is earned (mass or a sighting), and then does.
//   (e) the purchase is a real one: an `aircraft` on the AIR layer, on a friendly city/base cell,
//       charged the config price, filed as a `bot_buy` with `arm: "army-pass"`, and the pass it runs
//       in spends one of its three actions on it.
//   (f) PB791-FORCEARM DEVIATION: the port evaluates the aircraft arm without the exe's force arm
//       (kinds 2..4) in front of it, because that gate needs `0xe934`, which the port does not
//       carry. Measured here rather than asserted, so the gap has a size.
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners, buy } from "../../server/economy.mjs";
import { insideSight, priceOf, spareActionPassCap } from "../../server/rules.mjs";
import { layerOf } from "../../server/placement.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { armyAirBuy, ordersFor, seatAirBuyGate } from "../../server/bot.mjs";

export const name = "pb791_ai_aircraft_buy";

const ERA_INDEX = { 1918: 0, 1942: 1, 1986: 2, 2023: 3, 9999: 4 };

function fail(message) {
  throw new Error("node test pb791_ai_aircraft_buy: " + message);
}

function board() {
  const payload = boardPayload();
  if (!payload || !Array.isArray(payload.cells) || payload.cells.length !== 320 * 136) {
    fail("(boot) no usable board (" + (payload && payload.cells ? payload.cells.length : "null") + " cells)");
  }
  return payload;
}

function fresh(era, grid) {
  const sites = JSON.parse(JSON.stringify(matchSites(era, grid)));
  const match = openMatch(era, sites, { board: grid });
  seedOwners(match);
  return match;
}

// A piece in the shape a purchase makes one. Only the fields the gate reads are set: side, kind,
// domain and cell, and `layerOf` reads air off the kind.
function piece(side, kind, x, y, n) {
  const domain = kind === "aircraft" ? "land" : (kind === "submarine" || kind === "cruiser" || kind === "carrier" ? "sea" : "land");
  return { id: `${side}:synth:${n}`, side, kind, domain, x, y, path: [], pace: 1, strength: 100, maxStrength: 100 };
}

// Force a seat to an exact shape: n planes and a surface force of `land` ground pieces plus `sea`
// hulls. Cells are spread over the board; the gate counts records, never cells.
function reforce(match, side, { air = 0, land = 0, sea = 0 }) {
  match.pieces = (match.pieces || []).filter((unit) => unit && unit.side !== side);
  let n = 0;
  const add = (kind, count) => {
    for (let i = 0; i < count; i += 1) {
      n += 1;
      match.pieces.push(piece(side, kind, 40 + (n % 20), 20 + (n % 10), n));
    }
  };
  add("aircraft", air);
  add("infantry", land);
  add("cruiser", sea);
  return match;
}

function cash(match, side, value) {
  if (!match.sides || !match.sides[side]) fail("no seat record for " + side);
  match.sides[side].cash = value;
}

function gateOf(match, side) {
  const gate = seatAirBuyGate(match, side);
  if (!gate || typeof gate.buy !== "boolean") fail("seatAirBuyGate(" + match.era + ", " + side + ") returned no verdict");
  return gate;
}

export async function run(ctx) {
  const grid = board();
  const report = [];
  const price = priceOf("aircraft");
  // The exe's price byte 0x2e16[5] is 20 and its cash word is 40 per billion, so the byte IS the
  // price in billions; the port stores cash in units at money.perBillion = 1000.
  const priceSteps = price / 1000;
  if (priceSteps !== 20) fail("the aircraft price is " + price + " units = " + priceSteps + " billion; the exe's price byte 0x2e16[5] is 20");

  // (a) 1918: the arm is inside `0x19e != 0`, so no cash and no ratio can buy one.
  {
    const match = reforce(fresh("1918", grid), "blue", { air: 0, land: 60, sea: 0 });
    cash(match, "blue", 100000);
    const gate = gateOf(match, "blue");
    if (gate.buy) fail("(a) 1918 bought an aircraft; the arm is inside `0x19e != 0` (:3379)");
    if (!/0x19e != 0/.test(String(gate.why))) fail("(a) 1918's refusal does not name 3379's gate: " + gate.why);
    report.push("(a) 1918 refuses at 3379 even with 60 ground records and 100000 cash");
  }

  // (b) the 1/5 boundary, exact on both sides, in an era that can buy.
  {
    const at = reforce(fresh("1942", grid), "blue", { air: 5, land: 29, sea: 0 });
    cash(at, "blue", 100000);
    const atGate = gateOf(at, "blue");
    if (atGate.buy) fail("(b) 5 planes against 29 surface records bought one; 29/5 = 5 is not 'under a fifth'");
    if (atGate.share !== 5) fail("(b) the gate's own share reads " + atGate.share + ", 29/5 is 5");
    const under = reforce(fresh("1942", grid), "blue", { air: 4, land: 29, sea: 0 });
    cash(under, "blue", 100000);
    const underGate = gateOf(under, "blue");
    if (!underGate.buy) fail("(b) 4 planes against 29 surface records refused: " + underGate.why);
    report.push("(b) surface 29: air 5 refuses, air 4 buys (the 3370 comparison is `<=` on the share)");
  }

  // (c) the cash gate is the price byte.
  {
    const poor = reforce(fresh("1942", grid), "blue", { air: 0, land: 30, sea: 0 });
    cash(poor, "blue", price - 1);
    const poorGate = gateOf(poor, "blue");
    if (poorGate.buy) fail("(c) cash " + (price - 1) + " bought a plane of price " + price);
    if (!/0x2e16/.test(String(poorGate.why)) || !/3381/.test(String(poorGate.why))) fail("(c) the refusal does not name the price byte (0x2e16, :3381): " + poorGate.why);
    const rich = reforce(fresh("1942", grid), "blue", { air: 0, land: 30, sea: 0 });
    cash(rich, "blue", price);
    const richGate = gateOf(rich, "blue");
    if (!richGate.buy) fail("(c) cash " + price + " refused a plane of price " + price + ": " + richGate.why);
    report.push("(c) cash " + (price - 1) + " refuses, cash " + price + " buys: the gate is the price byte 0x2e16[5]");
  }

  // (d) every era, on its own gate.
  for (const era of ["1942", "1986", "2023"]) {
    const match = fresh(era, grid);
    reforce(match, "blue", { air: 0, land: 30, sea: 0 });
    cash(match, "blue", 100000);
    const gate = gateOf(match, "blue");
    if (!gate.buy) fail(`(d) ${era} (era ${ERA_INDEX[era]}) refused the arm: ${gate.why}`);
    report.push(`(d) ${era} buys: no planes against 30 surface records, 100000 units of cash`);
  }

  // (d) 9999 starts with 0xe488 clear and earns it two ways.
  {
    const cold = reforce(fresh("9999", grid), "blue", { air: 0, land: 20, sea: 0 });
    cash(cold, "blue", 100000);
    const coldGate = gateOf(cold, "blue");
    if (coldGate.buy) fail("(d) 9999 bought with 20 own records and no sighting; 0xe488 is clear there (:516)");
    if (!/0xe488/.test(String(coldGate.why))) fail("(d) 9999's refusal does not name the latch: " + coldGate.why);
    const mass = reforce(fresh("9999", grid), "blue", { air: 0, land: 0x14 + 1, sea: 0 });
    cash(mass, "blue", 100000);
    if (!gateOf(mass, "blue").buy) fail("(d) 9999 refused with 21 own records; :1008 sets 0xe488 above 0x14");
    const seen = reforce(fresh("9999", grid), "blue", { air: 0, land: 20, sea: 0 });
    cash(seen, "blue", 100000);
    // One enemy piece inside an own piece's sight radius: :821 sets the latch on a spotted enemy.
    const own = (seen.pieces || []).find((unit) => unit.side === "blue");
    seen.pieces.push(piece("red", "infantry", Number(own.x) + 1, Number(own.y), 999));
    const witness = seen.pieces.find((unit) => unit.side === "red");
    if (!insideSight(own, witness)) fail("(d) the fixture's enemy is not inside the own piece's sight");
    if (!gateOf(seen, "blue").buy) fail("(d) 9999 refused with an enemy in sight; :821 sets 0xe488");
    report.push("(d) 9999: 20 records with no sighting refuses; 21 records buys; a sighting buys");
  }

  // (e) the purchase itself: a plane, on the air layer, on a friendly site cell, charged.
  {
    const match = fresh("1986", grid);
    reforce(match, "blue", { air: 0, land: 30, sea: 0 });
    cash(match, "blue", 100000);
    const before = (match.pieces || []).length;
    const events = [];
    const focus = match.capitals && match.capitals.red ? match.capitals.red : { x: 160, y: 30 };
    const bought = armyAirBuy(match, "blue", events, 3, focus);
    if (!bought) {
      fail("(e) armyAirBuy refused on a board the gate accepted: " + JSON.stringify(events));
    }
    const filed = events.find((event) => event && event.type === "bot_buy" && event.kind === "aircraft");
    if (!filed) fail("(e) no bot_buy event was filed for the aircraft");
    if (filed.arm !== "army-pass") fail("(e) the buy was filed as arm " + filed.arm + ", not army-pass");
    const plane = (match.pieces || []).find((unit) => unit && unit.id === filed.pieceId);
    if (!plane) fail("(e) the filed pieceId names no piece");
    if (plane.kind !== "aircraft") fail("(e) the bought piece is a " + plane.kind);
    if (layerOf(plane) !== "air") fail("(e) the bought piece is not on the air layer");
    if ((match.pieces || []).length !== before + 1) fail("(e) the roster grew by more than the one plane");
    if (Number(match.sides.blue.cash) !== 100000 - price) {
      fail("(e) cash went " + match.sides.blue.cash + ", expected " + (100000 - price));
    }
    // The cell is one the receiving seat owns a city, capital or base at, within its footprint.
    const home = (match.sites || []).find((site) => site && site.owner === "blue"
      && ["city", "capital", "base"].includes(String(site.kind))
      && Math.abs(Number(site.x) - Number(plane.x)) <= 1
      && Math.abs(Number(site.y) - Number(plane.y)) <= 1);
    if (!home) fail(`(e) the plane landed at ${plane.x},${plane.y}, which is no friendly city/base cell`);
    // The gate's own numbers travel on the event, so a leg can read the ratio it fired at.
    for (const field of ["air", "land", "sea", "surface", "share"]) {
      if (!Number.isInteger(filed[field])) fail("(e) the bot_buy event does not carry " + field);
    }
    report.push(`(e) bought ${plane.id} at ${plane.x},${plane.y} (${home.name}); charged ${price}, air 0 -> 1 of share ${filed.share}`);
  }

  // (e) the pass spends one of its three actions on the buy, and takes the arm when it can. The
  // board is emptied first: a threatened site would spend the rest of the pass defending, which is
  // 0bd6's order (1186-1213 happens before 1216-1218) and would hide the army buy behind it.
  {
    const cap = spareActionPassCap();
    const armed = fresh("1986", grid);
    armed.pieces = [];
    reforce(armed, "red", { air: 0, land: 30, sea: 12 });
    // Stack the synthetic force on its own city cells; the gate counts records, never cells.
    const own = (armed.sites || []).filter((site) => site && site.owner === "red"
      && ["city", "capital", "base"].includes(String(site.kind)));
    if (!own.length) fail("(e) the 1986 board gives red no city, capital or base to base a plane at");
    (armed.pieces || []).forEach((unit, i) => {
      const site = own[i % own.length];
      unit.x = Number(site.x);
      unit.y = Number(site.y);
    });
    cash(armed, "red", 100000);
    const armedEvents = ordersFor(armed, "red");
    const buys = armedEvents.filter((event) => event && event.type === "bot_buy");
    if (!buys.some((event) => event.kind === "aircraft")) {
      fail("(e) the pass did not take the arm; events: " + JSON.stringify(armedEvents.slice(0, 4)));
    }
    const spentOnBuy = buys.length + armedEvents.filter((event) => event && event.type === "bot_order").length;
    if (spentOnBuy > cap) fail(`(e) the pass spent ${spentOnBuy} actions against a cap of ${cap}`);
    report.push(`(e) the pass bought ${buys.map((event) => event.kind).join("+")} and still stayed inside the ${cap}-action cap`);
  }

  // (f) the deviation, measured. The exe's force arm (3264-3285) sits in front of the aircraft arm
  // and picks kinds 2..4 on most passes; its gate is `0xe934`, a home-garrison percentage built by
  // FUN_107e_065c (1010-1026) from a test the port does not carry, so the port evaluates the
  // aircraft arm alone. What that costs is the RATE, not the rule: here is the port's own rate.
  {
    const rounds = 30;
    let buys = 0;
    let planes = 0;
    for (const era of ["1942", "1986"]) {
      const match = fresh(era, grid);
      match.clock = "running";
      for (const side of ["blue", "red"]) cash(match, side, 100000);
      for (let i = 0; i < rounds; i += 1) {
        for (const side of ["blue", "red"]) {
          for (const event of ordersFor(match, side)) {
            if (!event || event.type !== "bot_buy") continue;
            buys += 1;
            if (event.kind === "aircraft") planes += 1;
          }
        }
        tickMatch(match);
        if (match.over) break;
      }
    }
    console.log(`PB791-FORCEARM DEVIATION: ${planes} aircraft of ${buys} bot buys over ${rounds} rounds x 2 eras `
      + "(the exe's force arm at 3264-3285 pre-empts some of those passes; 0xe934 is not carried, so this is an upper bound on the rate)");
    report.push(`(f) force-arm deviation measured: ${planes}/${buys} bot buys are aircraft`);
    if (planes === 0) fail("(f) the ported arm never fired in a 30-round bout: it is wired but unreachable, which is not a port");
  }

  for (const line of report) console.log("pb791 " + line);
  console.log("PB791_AI_AIRCRAFT_BUY_OK eras=1918/1942/1986/2023/9999 price=" + price);
  return report;
}
