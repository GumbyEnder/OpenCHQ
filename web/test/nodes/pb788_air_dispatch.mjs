// PB-788 node leg: 0bd6's air dispatch (FUN_107e_1bec) and its strike arm (FUN_107e_22ee).
//
// The literal (decompiled.c md5 547f99f9…, 1843-1947):
//   (1) collect our READY air slots, `(byte[0x1364+i] & 0xc8) == (0xe942 | 8)`, loop bound 0x1e;
//   (2) score our sites 0..0x3f into 0xc706: `-char[0xea6e]` when that site's own score is negative,
//       then +5 per ENEMY plane and -5 per own plane at a non-zero distance (1854-1869);
//   (3) pick the best own site at movement cost 0 with an air berth free (`0xe78c >> 2`), highest
//       score, a negative score clamped to 0 (1871-1905);
//   (4) per collected plane: no home site (`0x1382 < 0x80`) or no candidate -> 22ee(slot, 2); else
//       strike through 22ee when the best score is under 0x14, or under 0x14 better than the plane's
//       own site, or the two sites are within 0x41 of SQUARED distance; the leftover arm LAUNCHES -
//       verb 6, `1ac5:09c4`, which writes x/y and the site and adds 8 to the unready nibble
//       (8551-8567).
//   (5) 1bec returns 1 on the first accepted queue and 0 when nothing was queued, so the caller
//       (0bd6, 1197) spends at most one `local_c` slot per pass, never crossing the <3 cap.
//
// Fixture note, because it grades the arithmetic rather than getting in its way: the ±5 is NOT
// range-limited - 1863 tests `calculate_distance(...) != 0`, so EVERY plane in the table that is not
// standing on the site moves the score, friend and foe alike. Each launch fixture therefore carries
// enough enemy pieces to clear the 0x14 gate after the own planes' -5 each, and the arm that grades
// the sign pair reads the expectation off `siteThreat` instead of a number written down here.
//
// Arms:
//   (a0) the five constants the card names, at the exe's own values.
//   (a1) the score row's arithmetic: `-siteThreat`, then +5 an enemy plane and -5 an own one, with a
//        plane standing ON the site counting for neither (1863's `!= 0`).
//   (a2) LAUNCH (verb 6): the plane's x/y and its berth are written to the best site's cell and its
//        unready nibble takes +8 - asserted on the piece and on the `transfer` event, not on a
//        decision. The best site is 20 over the plane's own and 50 cells away, so the 0x14/0x41
//        gates route this plane to the launch arm.
//   (a3) STRIKE (verb 7): an enemy unit with a pending order inside the restricted circle, admitted
//        by 22ee's two draws, is struck - a `strike` event carrying the target cell and the launch
//        odds (`localE`/`localA`/roll/roll2 = FUN_1ac5_1206 and the resolver), the plane unready by
//        air.strikeRounds.
//   (a4) NOTHING TO DO -> 0 acceptances: no scored site and no enemy unit with a pending order
//        leaves every slot byte where it was and prints no order.
//   (a5) the 0x1e bound: with 31 ready planes the sweep stops at 30, so a plane past the table never
//        acts even though its own strike is admitted. The control removes one dead plane and the
//        same plane, now the 30th, strikes.
//   (a6) the 0x40 coverage bound: a threatened own site at NAMED index 64 scores nothing, so it can
//        never be the launch target; the same site at index 63 launches. This is the arm that makes
//        the bound a wire rather than a comment.
//   (a7) ONE accepted order per pass: two planes that could each launch produce exactly one
//        `transfer`, and the second plane is still on its own cell.
//   (a8) the <3 cap: the air arm is inside the same counter as the buy and the march - a pass whose
//        buy plus two marches has spent three slots dispatches NO air order, while the same board
//        with nothing spent on the ground launches.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { millionsPerBillion, rules, spareActionPassCap } from "../../server/rules.mjs";
import { draw } from "../../server/rng.mjs";
import {
  AIR_PLANE_BONUS,
  AIR_SITE_RECORDS,
  AIR_STRIKE_GAP,
  AIR_STRIKE_NEAR,
  AIR_TABLE_SLOTS,
  airDispatch,
  airHomeSite,
  airSiteScores,
  ordersFor,
  siteThreat,
} from "../../server/bot.mjs";

export const name = "pb788_air_dispatch";

const BOT = "red";
const FOE = "blue";
const HOME = { x: 100, y: 100 };
const BEST = { x: 150, y: 100 };
const PREY = { x: 103, y: 100 };

function plane(id, x, y, extra = {}) {
  return {
    id: BOT + ":plane:" + id, side: BOT, domain: "air", kind: "aircraft", x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0,
    strength: 100, maxStrength: 100, inactiveUntil: 0, ...extra,
  };
}
function landPiece(id, side, kind, x, y, extra = {}) {
  return {
    id: side + ":land:" + id, side, domain: "land", kind, x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0,
    strength: 100, maxStrength: 100, ...extra,
  };
}
function siteRow(id, x, y, owner, kind = "city") {
  // `type` is not 0: a ruined record (type 0) takes the 0xf radius, and this fixture grades the city
  // radius, not the ruin rule (PB-546).
  return { id, name: "S" + id, x, y, owner, kind, type: 3 };
}

// A 1942 match at war, with the board's real site table replaced by the fixture's: the air score row
// walks `match.sites`, so the fixture must be the whole table for an index to mean anything.
function airMatch(sites, pieces) {
  const match = warMatch("1942", matchSites("1942"), { seed: 32 });
  seedOwners(match);
  match.sites = sites;
  match.pieces = pieces;
  match.round = 5;
  match.sides[BOT].level = 3;
  return match;
}

// Enemy infantry stacked beside an own site: each strength 100 is `-floor(100/25) = -4` of threat,
// so `count` of them read `0xea6e = -4 * count`.
function enemyStack(at, count) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(landPiece("foe" + i, FOE, "infantry", at.x + 1 + i, at.y));
  }
  return out;
}

// The two admission draws (FUN_2724_006f x2) are the exe's own gate: r1 (0..255) against the target
// score and r2 (0..7) against the limb. A fixture cannot pick a coin toss, so the arm SEARCHES the
// per-match stream for a state whose first two draws admit and pins that state - the same shape the
// air pins use (`warMatch` pins the mission stream to its two zero rolls).
function admittingState(score, limb) {
  for (let state = 1; state < 8192; state += 1) {
    const first = draw(state >>> 0);
    const second = draw(first.state);
    if (Math.floor(first.value * 256) < score && Math.floor(second.value * 8) < limb) return state >>> 0;
  }
  return null;
}

const transfers = (events) => events.filter((e) => e && e.type === "transfer");
const strikes = (events) => events.filter((e) => e && e.type === "strike");
const airOrders = (events) => transfers(events).concat(strikes(events));
const airRounds = (key) => {
  const air = (rules() && rules().air) || {};
  return Math.floor(Number(air[key]));
};

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => { if (!condition) fail("pb788: " + message); };

  // (a0) the constants, at the exe's values.
  expect(AIR_TABLE_SLOTS === 0x1e, "the air table bound is " + AIR_TABLE_SLOTS + ", not the exe's 0x1e (1843)");
  expect(AIR_SITE_RECORDS === 0x40, "the score bound is " + AIR_SITE_RECORDS + ", not the exe's 0x40 (1851)");
  expect(AIR_PLANE_BONUS === 5, "the plane bonus is " + AIR_PLANE_BONUS + ", not the exe's 5 (1862/1866)");
  expect(AIR_STRIKE_GAP === 0x14, "the strike gap is " + AIR_STRIKE_GAP + ", not the exe's 0x14 (1921)");
  expect(AIR_STRIKE_NEAR === 0x41, "the strike-near bound is " + AIR_STRIKE_NEAR + ", not the exe's 0x41 (1927)");
  expect(spareActionPassCap() === 3, "the pass cap is " + spareActionPassCap() + ", so 1197's <3 gate is not the one graded");

  // (a1) the score row: -0xea6e, +5 an enemy plane, -5 an own plane, a plane ON the site not counted.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const watched = siteRow(1, BEST.x, BEST.y, BOT);
    // No plane at all: the base row is -0xea6e and nothing else.
    const bare = airMatch([home, watched], enemyStack(watched, 5));
    const bared = airSiteScores(bare, BOT).find((entry) => entry.site === watched) || null;
    expect(bared !== null, "the fixture's threatened site has no score row");
    // PB-808: the base row is -0xea6e and the magnitude is the shortlist weight, not 5 x -4, so the
    // expectation is read off siteThreat rather than written down as a number.
    expect(bared && bared.score === -siteThreat(bare, watched, BOT),
      "the base score is " + (bared && bared.score) + ", not -siteThreat = "
        + -siteThreat(bare, watched, BOT));
    expect(bared && bared.threat < 0,
      "the fixture's threat is " + (bared && bared.threat) + ", not a negative 0xea6e");
    // The ±5 pair, with the expectation read off siteThreat: the planes change the site's own score
    // too, so a number written down here would grade the fixture instead of the rule. TWO enemy
    // planes against ONE own, so a swap of the two signs is not a wash.
    const mixed = airMatch([home, watched], enemyStack(watched, 5).concat([
      plane(1, watched.x - 3, watched.y, { side: FOE }),
      plane(2, watched.x + 4, watched.y, { side: FOE }),
      plane(3, watched.x + 3, watched.y),
    ]));
    const row = airSiteScores(mixed, BOT).find((entry) => entry.site === watched) || null;
    expect(row !== null, "the mixed fixture's site has no score row");
    const expected = -siteThreat(mixed, watched, BOT) + 2 * AIR_PLANE_BONUS - AIR_PLANE_BONUS;
    expect(row && row.score === expected,
      "the ±5 pair reads " + (row && row.score) + ", not " + expected +
      " (-siteThreat +5 enemy +5 enemy -5 own)");
    // (a1b) 1863: the plane STANDING on the site is not one of the planes in the air around it.
    const sitting = airMatch([home, watched], enemyStack(watched, 5).concat([plane(4, watched.x, watched.y)]));
    const seated = airSiteScores(sitting, BOT).find((entry) => entry.site === watched) || null;
    expect(seated !== null, "the on-site fixture's site has no score row");
    expect(seated && seated.score === -siteThreat(sitting, watched, BOT),
      "the plane standing ON the site was counted: the 1863 distance test is not gating the rule (" +
      (seated && seated.score) + " vs " + -siteThreat(sitting, watched, BOT) + ")");
  }

  // (a2) LAUNCH (verb 6): x/y, the berth, and the unready +8, asserted on the piece and the event.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const best = siteRow(1, BEST.x, BEST.y, BOT);
    // Seven enemy units make the best site the only threatened one; the one ready plane stands on
    // the home site, worth -5, so the best site must sit over the 0x14 strike gap on its own weight
    // (PB-808: the weight, not 7 x -4) and far from the plane's own site: the launch arm.
    const match = airMatch([home, best], enemyStack(best, 7).concat([plane(0, HOME.x, HOME.y)]));
    const rows = airSiteScores(match, BOT);
    const launchScore = -siteThreat(match, best, BOT) - AIR_PLANE_BONUS; // the one plane is ours (-5)
    expect(launchScore >= AIR_STRIKE_GAP,
      "the launch fixture's best site scores " + launchScore + ", under the 0x14 strike gap: the "
        + "fixture no longer exercises the launch arm");
    expect(rows.length === 1 && rows[0].score === launchScore, "the launch fixture scores " + JSON.stringify(rows.map((r) => [r.site.id, r.score])) + ", not " + launchScore);
    const events = [];
    airDispatch(match, BOT, events);
    const jet = match.pieces.find((piece) => piece.id === BOT + ":plane:0");
    expect(transfers(events).length === 1, "the launch arm queued " + transfers(events).length + " transfers, not the one verb 6");
    const row = transfers(events)[0] || {};
    expect(jet.x === best.x && jet.y === best.y,
      "verb 6 left the plane at " + jet.x + "," + jet.y + ", not the best site's cell " + best.x + "," + best.y);
    expect(airHomeSite(match, BOT, jet) === best, "verb 6 did not write the berth (0x1382): the plane is not homed at the best site");
    expect(Number(jet.inactiveUntil) - Number(match.round) === airRounds("transferRounds"),
      "verb 6 charged " + (Number(jet.inactiveUntil) - Number(match.round)) + " rounds, not the +8 (air.transferRounds)");
    expect(row.pieceId === BOT + ":plane:0" && row.x === best.x && row.y === best.y &&
      row.unready === airRounds("transferRounds"), "the transfer event does not carry the slot bytes: " + JSON.stringify(row));
  }

  // (a3) STRIKE (verb 7): 22ee's pick, the interceptor scan, the draws, then verb 7.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const prey = landPiece("prey", FOE, "infantry", PREY.x, PREY.y, { path: [{ x: PREY.x, y: PREY.y - 1 }] });
    const match = airMatch([home], [plane(0, HOME.x, HOME.y), prey]);
    const limb = 2; // the no-home/ no-candidate arm: 22ee(slot, 2)
    const state = admittingState(100 + (101 >> 1), limb);
    expect(state !== null, "the fixture found no stream state that admits a strike");
    match.botAirRng = { state };
    const events = [];
    const actions = airDispatch(match, BOT, events);
    const jet = match.pieces.find((piece) => piece.id === BOT + ":plane:0");
    expect(actions === 1, "the strike arm spent " + actions + " actions, not one");
    expect(strikes(events).length === 1, "the strike arm queued " + strikes(events).length + " verb 7 orders, not one");
    const row = strikes(events)[0] || {};
    expect(row.pieceId === BOT + ":plane:0", "the strike names " + row.pieceId + ", not the ready plane");
    expect(row.x === prey.x && row.y === prey.y,
      "verb 7 went to " + row.x + "," + row.y + ", not the enemy unit's cell " + prey.x + "," + prey.y);
    // FUN_1ac5_1206 and the resolver's draws: the launch record carries them (airOdds).
    expect(row.localE !== undefined && row.roll !== undefined && row.roll2 !== undefined,
      "the strike carries no interceptor scan / draws: " + JSON.stringify(row));
    expect(Number(jet.inactiveUntil) - Number(match.round) === airRounds("strikeRounds"),
      "verb 7 charged " + (Number(jet.inactiveUntil) - Number(match.round)) + " rounds, not air.strikeRounds");
  }

  // (a4) nothing to do -> 0 acceptances and no slot byte moved.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const match = airMatch([home], [plane(0, HOME.x, HOME.y)]);
    const before = JSON.stringify({ x: HOME.x, y: HOME.y, until: 0 });
    const events = [];
    const actions = airDispatch(match, BOT, events);
    const jet = match.pieces[0];
    expect(actions === 0, "an idle air board spent " + actions + " actions");
    expect(airOrders(events).length === 0, "an idle air board queued " + airOrders(events).length + " orders");
    expect(JSON.stringify({ x: Number(jet.x), y: Number(jet.y), until: Number(jet.inactiveUntil) || 0 }) === before,
      "an idle air board moved a slot byte: " + JSON.stringify(jet));
  }

  // (a5) the 0x1e bound: a plane past index 30 is not in the table and never acts.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    // A FRESH prey per board: the control's strike damages the enemy unit, and a shared piece would
    // hand the bound's board a 49-strength target whose admission fails for a reason that has nothing
    // to do with the 30-slot table (the mutant survived on exactly that, 2026-12-13).
    const preyAt = () => landPiece("prey", FOE, "infantry", PREY.x, PREY.y, { path: [{ x: PREY.x, y: PREY.y - 1 }] });
    const state = admittingState(100 + (101 >> 1), 2);
    expect(state !== null, "the fixture found no stream state that admits the bound arm's strike");
    // 30 dead planes far east: no berth under them and nothing to strike within the restricted
    // circle, so they act on nothing. The 31st sits on the strip with the prey three cells away.
    const dead = [];
    for (let i = 0; i < 30; i += 1) dead.push(plane(i, 200 + i, 20));
    const inside = airMatch([home], dead.slice(1).concat([plane(99, HOME.x, HOME.y), preyAt()]));
    inside.botAirRng = { state };
    const insideEvents = [];
    const insideActions = airDispatch(inside, BOT, insideEvents);
    expect(insideActions === 1, "the control board did not strike with the live plane inside the 30 slots: " +
      JSON.stringify(airOrders(insideEvents).map((e) => e.pieceId)));
    const past = airMatch([home], dead.concat([plane(99, HOME.x, HOME.y), preyAt()]));
    past.botAirRng = { state };
    const pastEvents = [];
    const pastActions = airDispatch(past, BOT, pastEvents);
    expect(pastActions === 0,
      "the sweep acted on a plane past the 30-slot table (" + pastActions + " action, " +
      JSON.stringify(airOrders(pastEvents).map((e) => e.pieceId)) + ")");
  }

  // (a6) the 0x40 coverage bound: a threatened own site PAST index 0x3f scores nothing.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    // 62 fillers after the home site put `watched` at NAMED index 63, one under the bound.
    const filler = [];
    for (let i = 0; i < 62; i += 1) filler.push(siteRow(10 + i, 10 + (i % 20), 20 + Math.floor(i / 20), BOT));
    const watched = siteRow(200, BEST.x, BEST.y, BOT);
    // 7 enemy units = 28 of threat; the one plane is -5, so 23 = over the 0x14 gate.
    const pieces = enemyStack(watched, 7).concat([plane(0, HOME.x, HOME.y)]);
    // index 63 -> scored, so the plane launches at it.
    const inside = airMatch([home].concat(filler, [watched]), pieces);
    expect(airSiteScores(inside, BOT).length === 1, "the site at named index 63 did not score: the control is not measuring the bound");
    const insideEvents = [];
    airDispatch(inside, BOT, insideEvents);
    // The arm grades the BOUND, not 1bec's return: a mutant that carries on past its one order still
    // queues this launch, and it must be (a7) - not this arm - that names it (2026-12-13).
    expect(transfers(insideEvents).length === 1, "the site at named index 63 did not launch: the coverage control is not measuring the bound (" +
      JSON.stringify(airOrders(insideEvents).map((e) => e.pieceId)) + ")");
    // index 64 -> unscored, so no candidate site and no order.
    const outside = airMatch([home].concat(filler, [siteRow(201, 10, 10, BOT), watched]), pieces);
    const rows = airSiteScores(outside, BOT);
    expect(rows.length === 0, "a site past 0x40 still scored: " + JSON.stringify(rows.map((r) => [r.site.id, r.index, r.score])));
    const outsideEvents = [];
    const outsideActions = airDispatch(outside, BOT, outsideEvents);
    expect(outsideActions === 0,
      "the air dispatch scored a site past the 0x40 bound (" + outsideActions + " action, " +
      JSON.stringify(airOrders(outsideEvents)) + ")");
  }

  // (a7) ONE accepted order per pass: two launchable planes, one transfer, the second plane still home.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const best = siteRow(1, BEST.x, BEST.y, BOT);
    // The second plane needs a strip of its OWN: a plane at (HOME.x + 1, HOME.y) stands on no site, so
    // `airHomeSite` answers null and it takes 22ee's no-home arm - it could never launch, and a mutant
    // that carries on past its one order left it a one-transfer board (2026-12-13).
    const second = siteRow(2, HOME.x + 1, HOME.y, BOT);
    // 8 enemy units = 32 of threat; two ready planes are -10, so the site reads 22 = over 0x14.
    const match = airMatch([home, best, second],
      enemyStack(best, 8).concat([plane(0, HOME.x, HOME.y), plane(1, second.x, second.y)]));
    const events = [];
    const actions = airDispatch(match, BOT, events);
    // The QUEUE first: the exe's `return 1` is what stops a second order, so the mutant that carries
    // on is named by the transfers it queued, not by the counter it forgot to add.
    expect(transfers(events).length === 1, "two launchable planes queued " + transfers(events).length + " orders, not one");
    expect(actions === 1, "two launchable planes spent " + actions + " actions, not the one 1bec allows");
    const home2 = match.pieces.find((piece) => piece.id === BOT + ":plane:1");
    expect(home2.x === second.x && home2.y === second.y,
      "the second plane moved to " + home2.x + "," + home2.y + " in the same pass");
  }

  // (a8) the <3 cap, on 0bd6's per-visit shape.
  //
  // PB-805 re-cut (PM 16282 item 4). The old fixture spent the cap with TWO site defences because the
  // port's batched passes could each answer a site; the exe's loop answers ONE site per VISIT, so the
  // only way a pass reaches local_c == 3 before the 1197 gate is buy (1185) + that visit's defence
  // (1190) + that visit's garrison hold (1194). The fixture is therefore the exe's own starvation
  // shape, and what it asserts is: with those three fired, the air gate at 1197 was never even ASKED
  // (its `local_c < 3` test is false), and no air order is queued.
  {
    const contested = (id, at, defenders) => {
      const site = siteRow(id, at.x, at.y, BOT);
      const enemy = [];
      // Nine enemies = -36 of threat: MORE than the launch site's -32, so the loop's most-threatened
      // first pick (1176-1182) is this site and the encounter is the one the cap is graded on.
      // TEN enemies = -40 of threat against the launch site's -32, so 1176-1182 visits THIS site
      // first: the cap fixture must spend its defence on the visit that also asks the gate.
      for (let i = 0; i < 10; i += 1) enemy.push(landPiece("c" + id + "e" + i, FOE, "infantry", at.x + 1 + i, at.y));
      const idle = [];
      // 1750 admits an infantry candidate only past `0x18 < local_8` (24 of squared distance).
      for (let i = 0; i < defenders; i += 1) idle.push(landPiece("c" + id + "d" + i, BOT, "infantry", at.x, at.y + 6 + i));
      return { site, pieces: enemy.concat(idle) };
    };
    // The garrison hold needs a piece 1ace accepts: ours, land, arrived (orderCell == its own cell),
    // over 0x4f of strength, standing on an own site, and not a bare kind-2 tank.
    const holder = (at) => landPiece("hold", BOT, "infantry", at.x, at.y,
      { orderCell: { x: at.x, y: at.y }, strength: 100 });
    const board = (contests, hold) => {
      const home = siteRow(0, HOME.x, HOME.y, BOT);
      const best = siteRow(1, BEST.x, BEST.y, BOT);
      // The holder's own city is parked away from both threatened sites: 1750's reach is 2500 of
      // squared distance, and a holder inside it would be dispatched by 1190 before 1194 could pin
      // it (measured: the defence took the piece and stamped it a moving order).
      const park = siteRow(2, 5, 5, BOT);
      const match = airMatch([home, best, park], enemyStack(best, 3).concat([plane(0, HOME.x, HOME.y)]));
      // PB-797 moved the floor to the buys (`billions < botCashFloor()` ends buying, not the pass),
      // so the bank sits exactly at the floor here: the buy (one action) is allowed and fires.
      match.sides[BOT].cash = millionsPerBillion() * 30;
      if (hold) match.pieces.push(holder(park));
      for (let i = 0; i < contests; i += 1) {
        const row = contested(300 + i, { x: 60 + i * 20, y: 60 }, 1);
        match.sites.push(row.site);
        for (const piece of row.pieces) match.pieces.push(piece);
      }
      return match;
    };
    const roomy = board(0, false);
    const roomyEvents = ordersFor(roomy, BOT, {});
    expect(transfers(roomyEvents).length === 1,
      "with nothing spent on the ground the air arm queued " + transfers(roomyEvents).length + " orders, not one");
    const full = board(1, true);
    const trace = {};
    const fullEvents = ordersFor(full, BOT, { trace });
    const defends = fullEvents.filter((e) => e && e.type === "bot_defend").length;
    const holds = fullEvents.filter((e) => e && e.type === "bot_garrison").length;
    expect(defends === 1 && holds === 1,
      "the cap fixture raised " + defends + " site defences and " + holds + " garrison holds, so the exe's"
      + " buy + one defence + one garrison shape was not the one spent before the gate");
    expect(Number(trace.airAsked) === 0,
      "the air gate was asked " + trace.airAsked + " time(s) with local_c already at " + trace.airSpend
      + ": 1197 tests `local_c < 3`");
    const spentOrders = airOrders(fullEvents);
    expect(spentOrders.length === 0,
      "with the three-action cap already spent the air arm still queued " + spentOrders.length + " orders: " +
      JSON.stringify(spentOrders.map((e) => e.pieceId)));
  }
}
