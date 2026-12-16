// pb807_buy_in_loop — PB-807: 0bd6's buy sits INSIDE the site loop, at 1185, not at the pass head.
//
// THE BYTE (decompiled.c, the site loop of FUN_107e_0bd6, 1173-1204):
//   1173  do {
//   1176-1182  pick the most-threatened own site not yet visited
//   1183  if (local_6 == 0xff) goto tail          <- no site picked: leave BEFORE the buy
//   1184  *(byte *)(local_6 + 0xeb78) |= 1        <- mark it visited
//   1185-1189  buy a defender AT that site, once per pass (`local_a`), one action at 1188
//   1190-1193  send an existing land unit TO it while its score is still < 0
//   1194-1196  garrison hold, while local_c < 3
//   1197-1201  air dispatch, while local_c < 3 and !bVar2
//   1202  if (2 < local_c || 9 < local_8) goto tail
//   1203  local_8 = local_8 + 1
//   1204  } while (true);
//
// PB-671 hoisted that purchase to the head of the pass so the anchor could be read before the loop
// (threatened[0] is the site the first visit picks). PB-805 disclosed the delta and named this card:
// on a board where no own site scores negative the loop leaves at 1183, so the exe never reaches the
// buy, while the hoisted port purchase still fired once. This node grades the move back:
//
//   (a) a WAR pass on a board with nothing threatened buys NOTHING - the arm the mutant reds - and
//       still marches, so (a) is not reading an inert pass;
//   (b) a WAR pass with one threatened site buys exactly ONE piece, anchored at that site (1185's
//       site, not the pass head's first-threatened guess), and the buy is filed before the dispatch
//       that answers the same site;
//   (c) two threatened sites, cash and slots for both, still buy exactly ONE - `local_a` is a
//       once-per-pass flag, not a once-per-site one;
//   (d) the SETUP pass (lobby passes `{setup: peaceActive}`) still buys at the head: that purchase is
//       the port's own core-setup stand-in, it ends the pass, and it is not 1185.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { millionsPerBillion } from "../../server/rules.mjs";
import { ordersFor, threatenedSites } from "../../server/bot.mjs";

export const name = "pb807_buy_in_loop";

const BOT = "red";
const FOE = "blue";
const STACK = 9;        // enemy infantry ONE cell from a city: a negative score, so 1183 does NOT
                        // leave the loop. PB-808: not ON the cell - the shortlist charges a piece by
                        // its approach, so a stack ON the site is the most negative site AND its cell
                        // is taken, which moves 1185's buy to a neighbour and grades placement instead
                        // of the anchor. One cell off keeps the site the lowest-scored and its cell free.
const GUARD_RING = 5;   // an idle own defender inside 1750's reach (3..50 cells)

function fail(message) {
  throw new Error("pb807: " + message);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function landPiece(id, side, kind, x, y) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100,
  };
}

const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const byType = (events, type) => (events || []).filter((event) => event && event.type === type);
const buys = (events) => byType(events, "bot_buy");
// The pass has TWO purchase arms: 0bd6's defender buy (FUN_107e_1612, this card's subject) and the
// army pass's own (3bd0, PB-791/794), which stamps `arm: "army-pass"` on its event. Only the first is
// 1185; the second sits at 1216-1218 and is outside this node's question.
const defenderBuys = (events) => buys(events).filter((event) => event && event.arm !== "army-pass");

function ownHomes(match) {
  return (match.sites || []).filter((site) => site && site.owner === BOT
    && ["city", "base"].includes(String(site.kind)));
}

function base(era, cashBillions) {
  const match = warMatch(era, matchSites(era), { seed: 32 });
  match.pieces = [];
  must(ownHomes(match).length > 4, era + " gives the bot only " + ownHomes(match).length + " own cities");
  seedOwners(match);
  match.sides[BOT].level = 3;
  match.sides[BOT].cash = Math.round(millionsPerBillion() * cashBillions);
  match.round = 5;
  match.clock = "running";
  return match;
}

// A calm board: own garrisons only, nothing of the foe anywhere, so no own site scores negative.
function calmBoard(era, cashBillions) {
  const match = base(era, cashBillions);
  let n = 0;
  for (const site of ownHomes(match).slice(0, 6)) {
    n += 1;
    match.pieces.push(landPiece(BOT + ":garrison:" + n, BOT, "infantry", Number(site.x), Number(site.y)));
  }
  return match;
}

// One own city with a stack of the foe standing on it, and an idle own defender within reach.
function hotBoard(era, cashBillions) {
  const match = base(era, cashBillions);
  const homes = ownHomes(match);
  const isolation = (site) => homes.filter((other) => other !== site && cheb(other, site) <= 15).length;
  const hot = homes.slice().sort((a, b) => isolation(a) - isolation(b))[0];
  for (let i = 0; i < STACK; i += 1) {
    match.pieces.push(landPiece(FOE + ":stack:" + i, FOE, "infantry", Number(hot.x) + 1, Number(hot.y)));
  }
  match.pieces.push(landPiece(BOT + ":guard", BOT, "infantry",
    Number(hot.x) - GUARD_RING, Number(hot.y)));
  return { match, hot };
}

// Two own cities, far apart, each with its own stack - two visits available, one buy allowed.
function twoHotBoard(era, cashBillions) {
  const match = base(era, cashBillions);
  const homes = ownHomes(match);
  const first = homes[0];
  const second = homes.slice().sort((a, b) => cheb(b, first) - cheb(a, first))[0];
  must(cheb(first, second) > 30, era + " has no pair of own cities more than 30 cells apart");
  for (const site of [first, second]) {
    for (let i = 0; i < STACK; i += 1) {
      match.pieces.push(landPiece(FOE + ":stack:" + site.id + ":" + i, FOE, "infantry",
        Number(site.x), Number(site.y)));
    }
    // One idle own defender per cluster, so 1190 has a unit to send at BOTH visits.
    match.pieces.push(landPiece(BOT + ":guard:" + site.id, BOT, "infantry",
      Number(site.x) - GUARD_RING, Number(site.y)));
  }
  return { match, hot: [first, second] };
}

export async function run(ctx) {
  const report = [];

  // (a) WAR, calm board: the loop leaves at 1183, so the buy is never reached. The pass must still
  //     act (a march), or this arm would pass on a dead fixture.
  for (const era of ["1942", "1986"]) {
    const match = calmBoard(era, 100);
    const threatened = threatenedSites(match, BOT);
    must(threatened.length === 0, "(a) " + era + " the calm board reported " + threatened.length
      + " threatened sites; the fixture is not calm");
    const events = ordersFor(match, BOT) || [];
    const bought = defenderBuys(events);
    must(bought.length === 0, "(a) " + era + " a pass whose own sites never score negative bought "
      + bought.length + " defender(s) at 1185; 1183 leaves the loop before that arm, so the buy is"
      + " unreachable on this board");
    const orders = byType(events, "bot_order");
    must(orders.length >= 1, "(a) " + era + " the calm pass issued " + orders.length
      + " march orders; the fixture cannot show the buy was skipped by 1183 rather than by an"
      + " inert pass");
    const armyBuys = buys(events).filter((event) => event.arm === "army-pass");
    report.push("(a) " + era + " calm board: 0 defender buys, " + orders.length + " march orders, "
      + armyBuys.length + " army-pass purchase(s) (the pass is alive)");
  }

  // (b) WAR, a stack on an own city: exactly one buy, AT the site the first visit picked (the site
  //     the pass then sends a unit to at 1190), filed between the visit mark and that dispatch.
  {
    const { match } = hotBoard("1942", 100);
    const threatened = threatenedSites(match, BOT);
    must(threatened.length >= 1, "(b) the hot board reported no threatened site");
    const picked = threatened.map((row) => String(row.site.id)).join(",");
    const byId = new Map(threatened.map((row) => [String(row.site.id), row.site]));
    const events = ordersFor(match, BOT) || [];
    const bought = defenderBuys(events);
    must(bought.length === 1, "(b) the hot pass bought " + bought.length + " defenders at 1185, not"
      + " the one the pass allows");
    const purchase = bought[0];
    const defence = byType(events, "bot_defend");
    must(defence.length >= 1, "(b) the hot pass filed no defence; the threatened set was [" + picked
      + "] and nothing was answered");
    const firstSite = byId.get(String(defence[0].site));
    must(Boolean(firstSite), "(b) the first dispatch answered site " + String(defence[0].site)
      + ", which is not one of the sites the pass picked from (" + picked + ")");
    const gap = cheb(purchase.at, firstSite);
    must(gap === 0, "(b) the buy landed " + gap + " cells from site " + firstSite.id + " at ("
      + firstSite.x + "," + firstSite.y + "), which is where the first visit dispatched to;"
      + " 1185 buys AT the visited site, at (" + purchase.at.x + "," + purchase.at.y + ")");
    const buyIndex = events.indexOf(purchase);
    const firstDefence = events.indexOf(defence[0]);
    must(buyIndex >= 0 && firstDefence >= 0 && buyIndex < firstDefence,
      "(b) the purchase was filed after the dispatch (buy at " + buyIndex + ", dispatch at "
      + firstDefence + "); 1185 sits between the 1184 mark and 1190's send");
    report.push("(b) 1942 hot board: 1 buy at site " + firstSite.id + " (" + firstSite.x + ","
      + firstSite.y + "), filed before the dispatch to the same site; threatened set [" + picked
      + "]");
  }

  // (c) two own cities each with a stack: at least two visits, still exactly one buy. `local_a` is a
  //     once-per-pass flag, so the second visit buys nothing.
  {
    const { match } = twoHotBoard("1942", 100);
    const events = ordersFor(match, BOT) || [];
    const bought = defenderBuys(events);
    must(bought.length === 1, "(c) two threatened clusters bought " + bought.length + " defenders;"
      + " 1185's guard is local_a, set once per pass, not once per visited site");
    const defence = byType(events, "bot_defend");
    must(defence.length >= 2, "(c) the pass answered " + defence.length + " site(s); this fixture"
      + " cannot show a second visit going without a second buy");
    const answered = new Set(defence.map((event) => String(event.site)));
    must(answered.size >= 2, "(c) both dispatches answered the same site (" + [...answered].join(",")
      + "); a second visit never happened, so the once-per-pass flag is not what the arm reads");
    report.push("(c) two threatened clusters: 1 buy across " + answered.size + " answered sites");
  }

  // (d) the SETUP pass is not 0bd6: it buys at the head and ends there, on a calm board.
  {
    const match = calmBoard("1942", 100);
    const events = ordersFor(match, BOT, { setup: true }) || [];
    const bought = defenderBuys(events);
    must(bought.length === 1, "(d) the setup pass bought " + bought.length + " defenders; the port's"
      + " core-setup purchase is one head buy and then the pass ends");
    must(byType(events, "bot_order").length === 0 && byType(events, "bot_defend").length === 0,
      "(d) the setup pass acted past the buy (a march or a dispatch); a setup pass ends at the buy");
    report.push("(d) setup pass on a calm board: 1 head buy, no further action");
  }

  for (const line of report) console.log("pb807 " + line);
  console.log("PB807_BUY_IN_LOOP_OK - the buy is 1185's, once per pass, and a calm board buys nothing");
  return report;
}
