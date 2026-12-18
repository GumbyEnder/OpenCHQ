// PB-858 pin: what a purchase does to the PURSE, the READINESS ring and the PLACEMENT MASK, read
// off the same wire the seat reads. Manual p.12 (city readiness boxes) and p.28 (the buy panel).
//
//   node web/test/run-one-node.mjs . pb858_buy_readiness.mjs
//
// The card (PM 17483 AC1-AC3), and the ground each arm owns AFTER the verify-first survey:
//   AC1 the exact era/unit price leaves the purse and the piece lands on the chosen cell, per kind
//       (infantry, tank, cruiser, aircraft) - pb371 pins this for infantry alone and prices.mjs
//       pins the table, so a wrong-kind or flat charge in buy() had no catcher; pb499 pins the
//       broke refusal for infantry, this pins it for the costliest land kind and the message.
//   AC2 after the build, the seat's own mask reads the ring unready and the FAR cities still
//       ready - pb292 pins poolReadiness's write set at the function level, placement_highlights
//       pins "some cell went unready", but nothing pinned WHICH cities the wire paints unready
//       after a real purchase, and nothing pinned that a city outside the radius stays GREEN.
//       The build city's own cell is occupied by its new piece (mask byte 0), so its unready
//       state is read through the AIR layer's mask, which the ground piece does not block.
//   AC3 the unready-city refusal leaves the purse and the piece list untouched and reports the
//       round the city comes back on - pb292(d) pins the sentence, not the invariants around it.
//
// Not re-pinned here, on purpose: the readiness arithmetic (pb154_readiness), the write-set
// shape and the pooling directions (pb292_readiness), the three box inks and the soon/long
// boundary (pb165_readiness_boxes), the price table itself (prices.mjs), the mask-to-page paint
// (placement_highlights). This pin grades the INTEGRATION those pieces feed: one purchase, read
// back through buy(), canPlace() and placementMask() the way the seat sees them.
//
// What breaks if this node is removed: buy() could charge the wrong kind's price, or charge at
// all and refuse nothing, the readiness ring could stop reaching the mask, far cities could go
// red with every purchase, and an unready city could take the piece while taking the money.
//
// The mutants that must redden it (tests/e2e/pb858_buy_readiness_mutants.mjs):
//   M-1 economy.mjs charges priceOf("infantry") for every kind   -> AC1's tank/cruiser/air arms
//   M-2 readiness.mjs writes readyAt = round (cooldown zeroed)   -> AC2's ring and AC3's refusal
//   M-3 placement.mjs skips the unready refusal in canPlace      -> AC3's refusal arm
//   M-4 readiness.mjs pools every owned site (radius ignored)    -> AC2's far-cities-stay-ready arm

import { warMatch } from "../wartime.mjs";
import { matchSites, boardPayload } from "../../server/board.mjs";
import { seedOwners, buy } from "../../server/economy.mjs";
import { canPlace, footprintCells, placementMask } from "../../server/placement.mjs";
import { priceOf, readinessRules } from "../../server/rules.mjs";

export const name = "pb858_buy_readiness";

const ROUND = 10;
const BOARD_W = 320;
const PRODUCE_KINDS = new Set(["city", "capital", "base"]);

// The product's own distance rule, restated from readiness.mjs's distanceSq (wrap at 320):
// this pin grades WHICH sites the ring reaches, so the radius comes from config, never a literal.
function distanceSq(a, b) {
  const dx = Math.abs(Number(a.x) - Number(b.x));
  const wrap = Math.min(dx, BOARD_W - dx);
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return wrap * wrap + dy * dy;
}

function isRecordSite(site) {
  const id = Number(site && site.id);
  return Number.isInteger(id) && id >= 0 && id < 64 && PRODUCE_KINDS.has(String(site && site.kind));
}

// A fresh 1986 match at war (1986 opens in the cold war, and peace writes no readiness), with the
// garrisons cleared and the seat funded, so every arm measures the purchase and nothing else.
function open(funded = true) {
  const match = warMatch("1986", matchSites("1986"));
  seedOwners(match);
  match.pieces = [];
  match.round = ROUND;
  if (funded) match.sides.blue.cash = 999999;
  return match;
}

const cellOf = (site, mask) => Number(site.y) * Number(mask.width) + Number(site.x);

// The first cell the mask offers READY (byte 1) - what a player clicks.
function firstReadyCell(mask) {
  for (let i = 0; i < mask.mask.length; i += 1) {
    if (mask.mask[i] === 1) return { x: i % mask.width, y: Math.floor(i / mask.width) };
  }
  return null;
}

export async function run(ctx) {
  const { fail } = ctx;
  const board = boardPayload();
  const { radiusSq } = readinessRules();
  if (!(Number(radiusSq) > 0)) fail("pb858: readinessRules().radiusSq is " + radiusSq + "; the ring arms need a live radius");

  // ---- AC1: the exact price leaves the purse, per kind, and the piece lands on the cell ------
  {
    // Manual p.22 makes a tank twice an infantry; the table itself is prices.mjs's ground.
    if (!(priceOf("tank") === 2 * priceOf("infantry"))) {
      fail("pb858 AC1: the price table is off - tank " + priceOf("tank") + " is not twice infantry " + priceOf("infantry"));
    }
    for (const kind of ["infantry", "tank", "cruiser", "aircraft"]) {
      const match = open();
      const price = priceOf(kind);
      if (!Number.isFinite(price)) fail("pb858 AC1: config has no price for " + kind);
      const mask = placementMask(match, "blue", kind, board);
      if (mask.error || !mask.count) fail("pb858 AC1: the 1986 board offers no cell for a " + kind + ": " + JSON.stringify(mask && mask.error));
      const target = firstReadyCell(mask);
      if (!target) fail("pb858 AC1: the " + kind + " mask offers no ready cell");
      const seat = match.sides.blue;
      const cashBefore = Number(seat.cash);
      const piecesBefore = match.pieces.length;
      const result = buy(match, "blue", kind, target.x, target.y, board);
      if (!result || result.error) fail("pb858 AC1: a " + kind + " at " + target.x + "," + target.y + " was refused: " + (result && result.error));
      const charged = cashBefore - Number(match.sides.blue.cash);
      if (charged !== price) {
        fail("pb858 AC1: a " + kind + " charged " + charged + ", the config price is " + price
          + ". Producer: web/server/economy.mjs buy()'s seat.cash -= price");
      }
      if (match.pieces.length !== piecesBefore + 1) {
        fail("pb858 AC1: the " + kind + " buy added " + (match.pieces.length - piecesBefore) + " pieces, expected 1");
      }
      const landed = match.pieces[match.pieces.length - 1];
      if (!landed || landed.side !== "blue" || landed.kind !== kind) {
        fail("pb858 AC1: the piece the " + kind + " buy added is not blue's " + kind + ": " + JSON.stringify(landed && landed.kind));
      }
      // The chosen cell: land and air pieces stand on the cell clicked; a hull keeps D-025's berth
      // beside the coastal city, so only its price and kind are pinned here (placement_highlights
      // owns the berth geometry).
      if (kind !== "cruiser" && (Number(landed.x) !== target.x || Number(landed.y) !== target.y)) {
        fail("pb858 AC1: the " + kind + " landed at " + landed.x + "," + landed.y + ", the chosen cell is " + target.x + "," + target.y);
      }
      console.log("pb858 AC1 " + kind + " ok: charged " + charged + ", piece at " + landed.x + "," + landed.y);
    }
  }

  // ---- AC1: a purchase the purse cannot carry is refused, and costs nothing -------------------
  {
    const match = open(false);
    const price = priceOf("tank");
    match.sides.blue.cash = price - 1;
    const city = match.sites.find((site) => site && site.kind === "city" && site.owner === "blue");
    if (!city) fail("pb858 AC1: the 1986 board must open with a blue city");
    const cashBefore = Number(match.sides.blue.cash);
    const piecesBefore = match.pieces.length;
    const refused = buy(match, "blue", "tank", city.x, city.y, board);
    if (!refused || !refused.error) fail("pb858 AC1: a tank one million short of its price was ACCEPTED");
    if (!/Not enough in blue's pool for a tank\./.test(String(refused.error))) {
      fail("pb858 AC1: the broke refusal does not name the kind: " + JSON.stringify(refused.error)
        + ". Producer: web/server/economy.mjs buy()'s cash check");
    }
    if (Number(match.sides.blue.cash) !== cashBefore) fail("pb858 AC1: the refused tank still charged " + (cashBefore - Number(match.sides.blue.cash)));
    if (match.pieces.length !== piecesBefore) fail("pb858 AC1: the refused tank still added a piece");
    console.log("pb858 AC1 broke ok: refused with the purse at " + cashBefore + ", no piece added");
  }

  // ---- AC2: after the build, the wire reads the ring unready and the far cities still ready ---
  {
    const match = open();
    const blueRecords = match.sites.filter((site) => site && site.owner === "blue" && isRecordSite(site));
    if (blueRecords.length < 3) fail("pb858 AC2: the 1986 board must open with blue record sites");
    const build = blueRecords.find((site) => site.kind === "city");
    if (!build) fail("pb858 AC2: the 1986 board must open with a blue city");

    // Cells claimed by more than one owned record footprint resolve to the better state in the
    // mask, so a shared cell cannot grade one site's readiness; the probe measured none on 1986.
    const claims = new Map();
    for (const site of blueRecords) {
      for (const [cx, cy] of footprintCells(site, board)) {
        const key = cx + "," + cy;
        claims.set(key, (claims.get(key) || 0) + 1);
      }
    }
    const own = (site) => claims.get(Number(site.x) + "," + Number(site.y)) === 1;

    const bought = buy(match, "blue", "infantry", build.x, build.y, board);
    if (!bought || bought.error) fail("pb858 AC2: the build purchase was refused: " + JSON.stringify(bought && bought.error));
    if (!(Number(build.readyRound) > ROUND)) {
      fail("pb858 AC2: the build city " + build.id + " did not go unready (readyRound " + build.readyRound + ", round " + ROUND + ")"
        + ". Producer: web/server/readiness.mjs poolReadiness's readyAt write");
    }

    // The build city's own cell now carries its new piece, and the mask drops occupied cells to
    // 0 - so the city's unready state is read through the AIR layer, which a ground piece does
    // not block. Byte 2 or 3, never 1: the seat must not offer the city as ready.
    const air = placementMask(match, "blue", "aircraft", board);
    if (air.error || !air.count) fail("pb858 AC2: the post-build air mask is missing: " + JSON.stringify(air && air.error));
    const airState = air.mask[cellOf(build, air)];
    if (!(airState === 2 || airState === 3)) {
      fail("pb858 AC2: the build city " + build.id + " reads mask byte " + airState + " on the air layer after a purchase; "
        + "it must read soon (2) or long (3). Producer: web/server/placement.mjs placementMask's placementBoxState read");
    }

    const after = placementMask(match, "blue", "infantry", board);
    if (after.error || !after.count) fail("pb858 AC2: the post-build infantry mask is missing: " + JSON.stringify(after && after.error));
    let ring = 0;
    let far = 0;
    let shared = 0;
    for (const site of blueRecords) {
      if (site === build) continue;
      if (!own(site)) { shared += 1; continue; }
      const byte = after.mask[cellOf(site, after)];
      const inside = distanceSq(site, build) < radiusSq;
      if (inside) {
        ring += 1;
        if (!(byte === 2 || byte === 3)) {
          fail("pb858 AC2: ring neighbour " + site.id + " (" + site.name + ") reads mask byte " + byte
            + " after the purchase at " + build.id + "; the manual's ring goes unready. "
            + "Producer: web/server/readiness.mjs poolReadiness's write loop over the pooled sites");
        }
        if (!(Number(site.readyRound) > ROUND)) {
          fail("pb858 AC2: ring neighbour " + site.id + " kept readyRound " + site.readyRound + " after the purchase at " + build.id);
        }
      } else {
        far += 1;
        if (byte !== 1) {
          fail("pb858 AC2: city " + site.id + " (" + site.name + ") at d2=" + distanceSq(site, build)
            + " (radiusSq " + radiusSq + ") reads mask byte " + byte + " after a purchase at " + build.id
            + "; a city outside the ring stays ready. Producer: web/server/readiness.mjs readinessNeighbours' radiusSq filter");
        }
        if (Number(site.readyRound) > ROUND) {
          fail("pb858 AC2: city " + site.id + " outside the ring carries readyRound " + site.readyRound
            + " after a purchase at " + build.id);
        }
      }
    }
    if (!ring) fail("pb858 AC2: no ring neighbour of " + build.id + " could be graded (shared-cell skips: " + shared + ")");
    if (!far) fail("pb858 AC2: no far city could be graded (shared-cell skips: " + shared + ")");
    if (after.ready + after.unready !== after.count) {
      fail("pb858 AC2: the post-build mask counters disagree: ready " + after.ready + " + unready " + after.unready
        + " != count " + after.count + ". Producer: web/server/placement.mjs placementMask's counters");
    }
    if (!after.unready) fail("pb858 AC2: the post-build mask offers every cell ready");
    console.log("pb858 AC2 ok: city " + build.id + " unready (air byte " + airState + "), " + ring + " ring neighbour(s) unready, "
      + far + " far city(ies) still ready, counters " + after.ready + "+" + after.unready + "=" + after.count);
  }

  // ---- AC2: the costlier unit tires the same city longer, through the purchase itself ---------
  {
    const readyAtOf = (kind) => {
      const match = open();
      const city = match.sites.find((site) => site && site.kind === "city" && site.owner === "blue");
      const result = buy(match, "blue", kind, city.x, city.y, board);
      if (!result || result.error) fail("pb858 AC2: the " + kind + " build was refused: " + JSON.stringify(result && result.error));
      const round = result.readiness && Number(result.readiness.round);
      if (!(round > ROUND)) fail("pb858 AC2: the " + kind + " build left " + city.id + " ready (round " + round + ")");
      return round;
    };
    const cheap = readyAtOf("infantry");
    const dear = readyAtOf("tank");
    if (!(dear > cheap)) {
      fail("pb858 AC2: a tank (" + dear + ") did not tire the city longer than infantry (" + cheap + ") at the same city. "
        + "Producer: web/server/readiness.mjs poolReadiness's price term");
    }
    console.log("pb858 AC2 cost ok: infantry ready at " + cheap + ", tank at " + dear);
  }

  // ---- AC3: the unready city refuses the purchase, untouched, naming its ready round ---------
  {
    const match = open();
    const blueRecords = match.sites.filter((site) => site && site.owner === "blue" && isRecordSite(site));
    const build = blueRecords.find((site) => site.kind === "city");
    const bought = buy(match, "blue", "infantry", build.x, build.y, board);
    if (!bought || bought.error) fail("pb858 AC3: the setup purchase was refused: " + JSON.stringify(bought && bought.error));
    // A ring neighbour that took no piece: unready, and still an offered cell.
    const claims = new Map();
    for (const site of blueRecords) {
      for (const [cx, cy] of footprintCells(site, board)) {
        const key = cx + "," + cy;
        claims.set(key, (claims.get(key) || 0) + 1);
      }
    }
    const neighbour = blueRecords.find((site) => site !== build && claims.get(Number(site.x) + "," + Number(site.y)) === 1
      && distanceSq(site, build) < radiusSq);
    if (!neighbour) fail("pb858 AC3: no unoccupied ring neighbour of " + build.id + " to refuse a purchase at");

    const readyAt = Number(neighbour.readyRound);
    if (!(readyAt > ROUND)) fail("pb858 AC3: ring neighbour " + neighbour.id + " is not actually unready (readyRound " + readyAt + ")");
    const refused = canPlace(match, "blue", "infantry", neighbour.x, neighbour.y, board);
    if (!refused.error) fail("pb858 AC3: placing at the unready city " + neighbour.id + " was ACCEPTED. "
      + "Producer: web/server/placement.mjs canPlace's value !== 1 readiness refusal");
    if (!/isn't ready/.test(String(refused.error))) {
      fail("pb858 AC3: the refusal is not the readiness sentence: " + JSON.stringify(refused.error)
        + ". Producer: web/server/readiness.mjs unreadyRefusal");
    }
    if (!String(refused.error).includes(String(readyAt))) {
      fail("pb858 AC3: the refusal does not name the round the city comes back on: " + JSON.stringify(refused.error)
        + " (readyRound " + readyAt + "). Producer: web/server/readiness.mjs unreadyRefusal");
    }
    if (Number(refused.readyRound) !== readyAt) {
      fail("pb858 AC3: the refusal's readyRound field is " + refused.readyRound + ", the city says " + readyAt);
    }
    const cashBefore = Number(match.sides.blue.cash);
    const piecesBefore = match.pieces.length;
    const viaBuy = buy(match, "blue", "infantry", neighbour.x, neighbour.y, board);
    if (!viaBuy || !viaBuy.error) fail("pb858 AC3: buy() at the unready city " + neighbour.id + " was ACCEPTED");
    if (Number(match.sides.blue.cash) !== cashBefore) {
      fail("pb858 AC3: the refused purchase at unready city " + neighbour.id + " still charged "
        + (cashBefore - Number(match.sides.blue.cash)) + ". Producer: web/server/economy.mjs buy()'s charge order");
    }
    if (match.pieces.length !== piecesBefore) fail("pb858 AC3: the refused purchase at unready city " + neighbour.id + " still added a piece");
    console.log("pb858 AC3 ok: city " + neighbour.id + " refused with " + JSON.stringify(refused.error) + ", purse and piece list untouched");
  }
}