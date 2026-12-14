// PB-797: the era cash floor ends BUYING, not the pass.
//
// THE LITERAL. `ai_turn_process @ 107e:3bd0` (decompiled.c 3230-3424) holds the floor inside its
// purchase loop, and the ONLY thing that floor does is return the count of units bought:
//
//     :3257   if (uVar2 < local_a)          // cash / 0x28 against the era's row
//     :3266     return local_4;             // local_4 = units bought (:22, ++ at :186)
//
// 0bd6:1218 adds that return into `local_c` as the actions the army pass spent, so a floor hit is
// "this pass bought nothing more", never "this pass took no action". PB-481 read the same
// instruction as an entry guard above every action and made the whole pass return; that reading is
// SUPERSEDED (PM 16134 item 1), and this node is its re-cut:
//
//   (a) 1942, a seat under the floor: 0 buys - and in the SAME pass the threatened-site defence,
//       the air tail and a march order, all issued, with one note saying why the pass bought
//       nothing. The air witness is PB-796's `bot_air`.
//   (b) 1986, the same seat, the same four facts.
//   (c) the controls: the same two fixtures at 100b DO buy, so (a)/(b) are not reading an inert
//       board; and a fixture with no cash row at all abstains (not read as broke).
//   (d) the boundary is the exe's strict `<`: 29.999b reads as 29 and buys nothing - and this is the
//       arm that grades the BUY gate rather than the price, because 29.999b is over the 10b infantry
//       price; exactly 30b buys and emits no floor note.
//   (e) the note is a note: it names the floor, the cash, the round and `:3266`, and it is not the
//       retired ":3257 returns the pass" sentence.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { millionsPerBillion, spareActionPassCap } from "../../server/rules.mjs";
import { ordersFor, threatenedSites } from "../../server/bot.mjs";

export const name = "pb797_floor_ends_buying_only";

const BOT = "red";
const FOE = "blue";
const CAP = spareActionPassCap();
const STACK = 9;          // enemy infantry on the hot cell: -36 threat, so the air arm transfers
const GUARD_RING = 5;     // the idle defender's offset from the hot cell (1750 admits 3..50 cells)

function fail(message) {
  throw new Error("pb797: " + message);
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

function airPiece(id, side, x, y) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, inactiveUntil: 0,
  };
}

const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const byType = (events, type) => (events || []).filter((event) => event && event.type === type);
const buys = (events) => byType(events, "bot_buy");
const floorNotes = (events) => (events || []).filter((event) => event && event.type === "bot_skip"
  && event.buysFloored === true);

// One board per era, built so that an UNDER-FLOOR pass still has all three tails available:
//   * a friendly city with an enemy stack on its own cell -> threatened (defence + an air target);
//   * an idle friendly infantry five cells off that city -> 1750's candidate set;
//   * a ready friendly plane on a city that is NOT threatened and is inside the transfer range;
//   * a dozen friendly infantry on far cities -> the march's army.
function fixture(era, cashBillions) {
  const match = warMatch(era, matchSites(era), { seed: 32 });
  match.pieces = [];
  const homes = (match.sites || []).filter((site) => site && site.owner === BOT
    && ["city", "base"].includes(String(site.kind)));
  must(homes.length > 8, era + " gives the bot only " + homes.length + " own city/base sites");

  // The hot cell: the friendly city with the fewest own cities within the threat radius, so ONE
  // stack threatens ONE site and the defence tail cannot eat all three actions.
  const isolation = (site) => homes.filter((other) => other !== site && cheb(other, site) <= 15).length;
  const hot = homes.slice().sort((a, b) => isolation(a) - isolation(b))[0];

  for (let i = 0; i < STACK; i += 1) {
    match.pieces.push(landPiece(FOE + ":stack:" + i, FOE, "infantry", Number(hot.x), Number(hot.y)));
  }
  match.pieces.push(landPiece(BOT + ":guard", BOT, "infantry",
    Number(hot.x) - GUARD_RING, Number(hot.y)));

  seedOwners(match);
  // The plane's berth: a friendly city that is NOT itself under threat - outside the own-city
  // threat radius (config bot.ownSiteThreatRadius = 20), else the air arm takes the strike branch on
  // its own home - and inside the 70-cell transfer range, past 1927's 8-cell "near" arm.
  const planeHome = homes.filter((site) => cheb(site, hot) > 24 && cheb(site, hot) <= 68)
    .sort((a, b) => cheb(a, hot) - cheb(b, hot))[0];
  must(Boolean(planeHome), era + " has no friendly city in transfer range of the hot cell");
  match.pieces.push(airPiece(BOT + ":plane:0", BOT, Number(planeHome.x), Number(planeHome.y)));

  let n = 0;
  for (const site of homes.filter((entry) => entry !== hot && cheb(entry, hot) > 24)) {
    if (n >= 12) break;
    n += 1;
    match.pieces.push(landPiece(BOT + ":synth:" + n, BOT, "infantry", Number(site.x), Number(site.y)));
  }
  must(n >= 3, era + " has no far cities for the march's army");

  seedOwners(match);
  match.sides[BOT].level = 3;
  match.sides[BOT].cash = Math.round(millionsPerBillion() * cashBillions);
  match.round = 5;
  match.clock = "running";
  return { match, hot };
}

// One pass, graded. Returns the event list so a caller can print it.
function pass(era, cashBillions) {
  const { match, hot } = fixture(era, cashBillions);
  // Read BEFORE the pass: the dispatch is graded against the set 1176-1182 could pick from, and the
  // pass itself mutates threats (a dispatched unit starts moving).
  const threatened = threatenedSites(match, BOT).map((row) => String(row.site.id));
  const events = ordersFor(match, BOT) || [];
  return { match, hot, threatened, events };
}

// The seat's spend on the pass, by name (PM 16287 item 4): under the floor this pass is
//   buy 0 (the floor) + the threatened-site dispatch (1190) + the air action (1197) = 2,
//   the garrison hold (1194) is INELIGIBLE on this fixture (no piece carries an orderCell on its own
//   site), so 1216-1218 hands the army pass `3 - 2` = 1 and exactly one march goes out.
// A fixture that let 1ace fire would spend the third slot on a hold and hand the march 0 - which is
// what the exe does on that board too, and why this one is built without a pinnable piece.
function grade(arm, era, cashBillions) {
  const { events, hot, threatened } = pass(era, cashBillions);
  const bought = buys(events);
  const aircraft = bought.filter((event) => event.kind === "aircraft");
  const orders = byType(events, "bot_order");
  const defence = byType(events, "bot_defend");
  const air = byType(events, "bot_air");
  const notes = floorNotes(events);
  const spent = bought.length + orders.length + defence.length + air.length;

  must(notes.length === 1, arm + " the under-floor pass carried " + notes.length + " floor notes, not one");
  must(bought.length === 0, arm + " a seat under the era floor bought " + bought.length + " pieces ("
    + bought.map((event) => event.kind).join(",") + "); the floor ends buying");
  must(aircraft.length === 0, arm + " a seat under the era floor bought " + aircraft.length + " aircraft");
  must(defence.length >= 1, arm + " the defence tail never ran: the pass reported no bot_defend"
    + " (:3266 returns local_4, the buy count - not the pass)");
  must(air.length >= 1, arm + " the air tail never ran: the pass reported no bot_air");
  must(orders.length >= 1, arm + " the march never ran: the pass issued " + orders.length
    + " orders for a seat under the floor, which is the PB-481 reading coming back");
  must(spent <= CAP, arm + " the under-floor pass spent " + spent + " actions against a cap of " + CAP);
  // PM 16287 item 4, by name: the floor ends BUYING - zero buys, the threatened-site dispatch, the
  // air action, and exactly ONE march, with the garrison hold ineligible so the army pass gets the
  // third slot.
  must(defence.length === 1, arm + " the pass filed " + defence.length + " site defences, not the one"
    + " the threatened cell buys at 1190");
  must(threatened.includes(String(defence[0].site)), arm + " the defence went to site "
    + String(defence[0].site) + ", which was not in the threatened set the pass picked from ("
    + JSON.stringify(threatened) + "; hot cell " + hot.id + ")");
  must(byType(events, "bot_garrison").length === 0, arm + " a garrison hold fired, but this fixture is"
    + " built with no piece carrying an orderCell on its own site - 1ace must find nothing, or the"
    + " hold takes the slot the army pass is graded on");
  must(air.length === 1, arm + " the pass filed " + air.length + " air actions, not the one 1197 allows");
  must(orders.length === 1, arm + " the pass issued " + orders.length + " marches; buy 0 + dispatch 1"
    + " + air 1 leaves 1216-1218 `3 - 2` = 1 slot for the army pass");

  const note = notes[0];
  must(Number.isInteger(Number(note.floor)),
    arm + " the floor note carries no floor: " + JSON.stringify(note));
  must(/:3266/.test(String(note.reason)), arm + " the note does not cite :3266: " + note.reason);
  must(!/:3257 returns the pass|the pass returns at :3257/.test(String(note.reason)),
    arm + " the note still carries PB-481's retired sentence: " + note.reason);
  return { note, bought, aircraft, orders, defence, air, events };
}

export async function run(ctx) {
  const report = [];

  // (a) 1942, one under-floor pass: no buy, and every non-buy tail alive in the same pass.
  {
    const out = grade("(a) 1942:", "1942", 5);
    must(Number(out.note.billions) === 5, "(a) the note says " + out.note.billions + "b, not 5b");
    must(Number(out.note.floor) === 30, "(a) the 1942 floor note says " + out.note.floor + "b, not 30b");
    must(Number(out.note.round) === 5, "(a) the note does not carry the round");
    report.push("(a) 1942 at 5b: 0 buys, " + out.defence.length + " defence, " + out.air.length
      + " air, " + out.orders.length + " march orders, note floor=" + out.note.floor
      + " billions=" + out.note.billions);
  }

  // (b) 1986, the same seat.
  {
    const out = grade("(b) 1986:", "1986", 5);
    report.push("(b) 1986 at 5b: 0 buys, " + out.defence.length + " defence, " + out.air.length
      + " air, " + out.orders.length + " march orders");
  }

  // (c) the controls: the same fixtures solvent DO buy (so (a)/(b) are not reading a dead board),
  //     and a fixture with no cash row is not read as broke.
  {
    for (const era of ["1942", "1986"]) {
      const out = pass(era, 100);
      must(buys(out.events).length >= 1, "(c) " + era + " at 100b bought nothing, so (a)/(b) measure"
        + " nothing: the fixture cannot buy at all");
      must(floorNotes(out.events).length === 0, "(c) " + era + " at 100b still filed a floor note");
    }
    const bare = fixture("1942", 100).match;
    delete bare.sides[BOT].cash;
    const events = ordersFor(bare, BOT) || [];
    must(floorNotes(events).length === 0, "(c) a fixture with no cash row was read as broke");
    must(byType(events, "bot_order").length >= 1, "(c) a fixture with no cash row issued no orders");
    report.push("(c) controls: 1942 and 1986 at 100b buy; a no-cash fixture abstains and still marches");
  }

  // (d) the boundary is the exe's strict `<`.
  {
    const under = pass("1942", 29.999);
    must(buys(under.events).length === 0, "(d) 29.999b bought " + buys(under.events).length
      + " pieces; 29b is under the 30b floor");
    must(floorNotes(under.events).length === 1, "(d) 29.999b did not say why it bought nothing");
    const at = pass("1942", 30);
    must(buys(at.events).length >= 1, "(d) 30b bought nothing; the floor test is a strict `<`");
    must(floorNotes(at.events).length === 0, "(d) 30b still filed a floor note");
    report.push("(d) 29.999b: 0 buys, note present; 30b: " + buys(at.events).length
      + " buys, no note - the boundary is `<`");
  }

  for (const line of report) console.log("pb797 " + line);
  console.log("PB797_FLOOR_BUYING_ONLY_OK cap=" + CAP + " - the floor ends BUYING; defence, air and march run");
  return report;
}
