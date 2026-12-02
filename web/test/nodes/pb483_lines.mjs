// PB-483: two announcements the port never made - a city that changes alignment, and a side whose
// cities are short of fuel.
//
// THE BYTES (decoded by the PB-475 catalogue reader; DS:0x5052, segment base file 0x328b0, the base
// 0x010 "Enemy city bombed" and 0x012 "Enemy oil site bombed" both anchor):
//   0x00d " changed alignment"   0x0ea "city"   0x0b9 " "
//   0x09a " of our cities "      0x09b "is"     0x09c "are"   0x09d " short of fuel"
//
// THE CALLERS (decompiled.c):
//   alignment  FUN_1eb5_0eae :12181-12190 - the aid pass flips the owner bits it moved and, only when
//              the count `local_4` is non-zero, posts 0xb9/0xea/0x0d through FUN_259b_055e with
//              `local_4 + 0xf` in the fourth slot. ONE line per pass.
//   fuel       FUN_15f4_0664 :4748-4758 - `local_6 = |0x154a - local_14|; if (local_6 > 1 &&
//              (0x19e == 2 || 0x19e == 3)) { 0x154a = local_14; FUN_259b_055e(0x9a,0x9b,0x9d,
//              local_14 + 0xf,4,1); }`. 0x19e is the 0-based era index: 1986 and 2023 only.
//
// WHAT THIS PINS, through the production doors only (late.useTool -> log.logLines, and
// economy.pay -> log.logLines):
//   (a) an aid step that moves at least one city prints exactly ONE "<City> city changed alignment"
//       line to the seat that gave the aid, on the bar, untagged, on no cell;
//   (b) the name is a city that actually moved, and it is the PICKED city whenever the picked city
//       moved (the seat that reads one line reads the city it chose); the event's `moved` list and
//       its `cities` count are the same number;
//   (c) a gift that only banks a step prints no alignment line (the exe test is `local_4 != 0`);
//   (d) the OTHER seat never reads the alignment line, on any step - and an allied step's other-seat
//       line is still PB-473's one sentence, not two;
//   (e) the payer's PB-236/PB-464 line is unchanged and still fires once;
//   (f) a 1986 payday whose oil penalty strikes cities off prints "<N> of our cities is/are short of
//       fuel", N = citiesBeforeOil - cities, with the catalogue's is/are pair;
//   (g) 1942 and 9999 never print it (the exe's `0x19e == 2 || 0x19e == 3`), and their payday event
//       carries no `oilShortBar` flag at all;
//   (h) the exe's hysteresis: the same count twice announces once, a change of 1 stays silent, a
//       change of 2 announces again;
//   (i) the log is a pure renderer: two renders of the same batch are identical.
//
// UNVERIFIED, marked in the code: which word the exe's fourth slot renders (count or level). Nothing
// here depends on it - the alignment sentence carries a name, the fuel sentence carries the count
// the branch itself compared.

import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { pay } from "../../server/economy.mjs";
import { atWar } from "../wartime.mjs";
import { payEvery } from "../../server/rules.mjs";
import { meterOf } from "../../server/resources.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb483_lines";

const ALIGN = /^.+ city changed alignment$/;
const FUEL = /^\d+ of our cities (is|are) short of fuel$/;

function fail(message) {
  throw new Error("pb483: " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function texts(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => String(line && line.text ? line.text : ""));
}

// A room with exact counts and no pieces, so the pay count is the count this node handed it.
function fuelRoom({ cities, wells, held, era = "1986" }) {
  const match = openMatch(era, []);
  match.sites = [];
  match.pieces = [];
  match.round = Math.max(1, Number(payEvery()) || 1);
  match.clock = "running";
  match.over = false;
  // T-035: 1986 opens in the cold war, where no round runs and pay() returns early. This node
  // measures the wartime payday, so the room begins hostilities first (p.31).
  atWar(match);
  match.sides.blue.cash = 500000;
  match.sides.red.cash = 500000;
  let id = 7000;
  for (let i = 0; i < wells; i += 1) {
    match.sites.push({ id: (id += 1), name: "well " + id, kind: "facility", type: 5, owner: "blue", x: 10 + i, y: 10 });
  }
  for (let i = 0; i < cities; i += 1) {
    match.sites.push({ id: (id += 1), name: "city " + id, kind: "city", owner: "blue", x: 20 + (i % 20), y: 30 + Math.floor(i / 20) });
  }
  match.sides.blue.resources = { fuel: { held, dry: false } };
  match.sides.blue.fuel = held;
  match.sides.blue.dry = false;
  return match;
}

// The fuel reserve has two copies of record (resources.mjs: the meter and the seat's own `fuel`
// field, which wins on read), so a fixture that moves the reserve writes both.
function setReserve(match, meter, held) {
  meter.held = held;
  meter.dry = false;
  match.sides.blue.fuel = held;
  match.sides.blue.dry = false;
}

function aidGifts(payload) {
  const out = [];
  for (const site of (payload.sites || []).filter((s) => s && s.kind === "city")) {
    const match = openMatch("1986", payload.sites, {});
    match.clock = "running";
    match.round = 4;
    match.over = false;
    match.sides = { blue: { cash: 900000 }, red: { cash: 900000 } };
    match.pieces = [];
    match.satellites = [];
    const gift = useTool(match, "blue", "aid", { x: site.x, y: site.y });
    if (!gift || !gift.ok) continue;
    const event = (gift.events || []).find((e) => e && e.type === "aid");
    if (!event) continue;
    out.push({ site, match, event, events: gift.events });
  }
  return out;
}

export async function run() {
  const payload = boardPayload();
  must(Boolean(payload && Array.isArray(payload.sites) && payload.sites.length), "the board has no sites");
  const gifts = aidGifts(payload);
  must(gifts.length > 0, "no city on this board takes a blue gift at all");
  const moved = gifts.filter((g) => Number(g.event.cities) > 0);
  must(moved.length > 0, "no gift on this board moves a city, so the alignment line cannot be graded");
  const banked = gifts.filter((g) => !(Number(g.event.cities) > 0));
  must(banked.length > 0, "no gift on this board banks a step, so the silent arm cannot be graded");

  // ---- (a) exactly one alignment line, on the bar, no tag, no cell ------------------------------
  const stepped = moved[0];
  const payer = logLines(stepped.match, "blue", stepped.events, stepped.match.round);
  const alignLines = payer.filter((line) => ALIGN.test(String(line.text)));
  eq("(a) the aid step prints the alignment line exactly once", alignLines.length, 1);
  eq("(a) the alignment line rides the Message Bar", alignLines[0].bar, true);
  eq("(a) the alignment line carries no warning tag", alignLines[0].tag, undefined);
  eq("(a) the alignment line sits on no cell", [alignLines[0].x, alignLines[0].y], [undefined, undefined]);
  eq("(a) the sentence is '<City> city changed alignment'", /^.+ city changed alignment$/.test(alignLines[0].text), true);

  // ---- (b) the name is a city that moved, and the count agrees ---------------------------------
  eq("(b) the event's moved list is the event's own count",
    Array.isArray(stepped.event.moved) ? stepped.event.moved.length : -1, Number(stepped.event.cities));
  const named = String(alignLines[0].text).replace(/ city changed alignment$/, "");
  const names = (stepped.event.moved || []).map((site) => String(site && site.name));
  eq("(b) the named city is one of the cities that moved", names.includes(named), true);
  const pickedMoved = names.includes(String(stepped.site.name));
  eq("(b) the picked city moved in this step (the arm below depends on it)", pickedMoved, true);
  eq("(b) the line names the PICKED city when it moved", named, String(stepped.site.name));

  // Every moved gift: the name is always a moved city, and a picked city that moved is always chosen.
  for (const g of moved) {
    const lines = logLines(g.match, "blue", g.events, g.match.round).filter((line) => ALIGN.test(String(line.text)));
    eq("(b) every moved step prints exactly one line", lines.length, 1);
    const text = String(lines[0].text).replace(/ city changed alignment$/, "");
    const movedNames = (g.event.moved || []).map((site) => String(site && site.name));
    eq("(b) the name is a moved city, every time", movedNames.includes(text), true);
    if (movedNames.includes(String(g.site.name))) {
      eq("(b) a picked city that moved is the one named", text, String(g.site.name));
    }
  }

  // The board cannot move more than one city through one gift (one step per nation here), so the
  // naming rule for a multi-city step is graded through the renderer directly: the picked city leads
  // when it moved, and the first city the walk moved is named when the picked one did not move.
  const many = {
    type: "aid", side: "blue", site: 2, name: "B", x: 5, y: 5, cities: 3, turned: "allied", round: 4,
    moved: [{ id: 1, name: "A" }, { id: 2, name: "B" }, { id: 3, name: "C" }],
  };
  const manyLines = texts(logLines(stepped.match, "blue", [many], 4)).filter((text) => ALIGN.test(text));
  eq("(b) a multi-city step names the picked city when it moved", manyLines, ["B city changed alignment"]);
  eq("(b) one pass, one line, however many cities moved", manyLines.length, 1);
  const manyNoPick = { ...many, site: 99 };
  eq("(b) a step whose picked city did not move names the first city that did",
    texts(logLines(stepped.match, "blue", [manyNoPick], 4)).filter((text) => ALIGN.test(text)),
    ["A city changed alignment"]);

  // ---- (c) a banked gift announces nothing ----------------------------------------------------
  for (const g of banked) {
    eq("(c) a gift that only banks a step prints no alignment line",
      texts(logLines(g.match, "blue", g.events, g.match.round)).filter((text) => ALIGN.test(text)), []);
  }

  // ---- (d) the other seat never reads it ------------------------------------------------------
  for (const g of gifts) {
    eq("(d) the other seat reads no alignment line",
      texts(logLines(g.match, "red", g.events, g.match.round)).filter((text) => ALIGN.test(text)), []);
  }
  const allied = gifts.find((g) => g.event.turned === "allied");
  if (allied) {
    const foe = texts(logLines(allied.match, "red", allied.events, allied.match.round));
    eq("(d) an allied step's other-seat reading is still the one crony line", foe, ["The enemy got a crony"]);
  }

  // ---- (e) the payer's own line is unchanged --------------------------------------------------
  const payerTexts = texts(payer);
  eq("(e) the payer reads exactly one aid sentence besides the alignment line",
    payerTexts.filter((text) => !ALIGN.test(text)).length, 1);
  if (stepped.event.turned === "allied") {
    eq("(e) the allied step still reads 'We gained an ally'", payerTexts.includes("We gained an ally"), true);
  } else {
    eq("(e) the step still reads 'aid reached <city>'",
      payerTexts.some((text) => /^aid reached /.test(text)), true);
  }

  // ---- (f) the fuel line, 1986 -----------------------------------------------------------------
  const room = fuelRoom({ cities: 13, wells: 0, held: 0 });
  const first = pay(room);
  const firstIncome = (first || []).find((e) => e && e.type === "income" && e.side === "blue");
  must(Boolean(firstIncome), "the 1986 room produced no blue payday at all");
  const short = Number(firstIncome.citiesBeforeOil) - Number(firstIncome.cities);
  must(short > 0, "the room's payday struck no city off for oil, so the line cannot be graded");
  eq("(f) the event carries the shortage count", Number(firstIncome.oilShortCities), short);
  eq("(f) the producer flags the first shortage", firstIncome.oilShortBar, true);
  const fuelLines = texts(logLines(room, "blue", first, room.round)).filter((text) => FUEL.test(text));
  eq("(f) the payday prints the shortage line exactly once", fuelLines.length, 1);
  eq("(f) the sentence is '<N> of our cities are short of fuel'",
    fuelLines[0], short + " of our cities " + (short === 1 ? "is" : "are") + " short of fuel");
  const fuelLine = logLines(room, "blue", first, room.round).find((line) => FUEL.test(String(line.text)));
  eq("(f) the shortage line rides the bar", fuelLine.bar, true);
  eq("(f) the shortage line carries no tag", fuelLine.tag, undefined);
  eq("(f) the other seat never reads the payer's shortage",
    texts(logLines(room, "red", first, room.round)).filter((text) => FUEL.test(text)), []);

  // The singular word, through the renderer: one city short is "is".
  const one = logLines(room, "blue", [{ type: "income", side: "blue", round: room.round, amount: 1, cities: 12, oilShortBar: true, oilShortCities: 1 }], room.round);
  eq("(f) one city short is singular", texts(one).filter((text) => FUEL.test(text)), ["1 of our cities is short of fuel"]);

  // ---- (g) 1942 and 9999 are silent ------------------------------------------------------------
  for (const era of ["1942", "9999"]) {
    const quiet = fuelRoom({ cities: 13, wells: 0, held: 0, era });
    const events = pay(quiet);
    const income = (events || []).find((e) => e && e.type === "income" && e.side === "blue");
    must(Boolean(income), "the " + era + " room produced no blue payday at all");
    eq("(g) " + era + " carries no shortage flag", Boolean(income.oilShortBar), false);
    eq("(g) " + era + " prints no shortage line",
      texts(logLines(quiet, "blue", events, quiet.round)).filter((text) => FUEL.test(text)), []);
  }

  // ---- (h) the exe's hysteresis: |last - now| > 1 ----------------------------------------------
  // The room's bill is 850 with 200 of minimum production, so the deficit is 650 - held and the
  // cities struck off are floor((650 - held) * 13 / 850), capped at 13. Each step below names the
  // reserve it sets and the count it expects, so the sequence is arithmetic, not a guess.
  const meter = meterOf(room, "blue", "fuel");
  must(Boolean(meter), "the room carries no fuel meter");
  const payday = (held) => {
    setReserve(room, meter, held);
    const events = pay(room) || [];
    const income = events.find((e) => e && e.type === "income" && e.side === "blue");
    must(Boolean(income), "the 1986 room produced no blue payday at all");
    return {
      lost: income.citiesBeforeOil === undefined ? null : Number(income.citiesBeforeOil) - Number(income.cities),
      bar: Boolean(income.oilShortBar),
      lines: texts(logLines(room, "blue", events, room.round)).filter((text) => FUEL.test(text)),
    };
  };
  // The same shortage twice: 0 difference, so the second payday says nothing.
  eq("(h) the same count twice does not announce again", payday(0).bar, false);
  // A change of ONE stays silent: held 100 strikes 8 off against the remembered 9.
  const oneOff = payday(100);
  eq("(h) the one-off payday is one city better", oneOff.lost, short - 1);
  eq("(h) a change of one stays silent", oneOff.bar, false);
  eq("(h) and prints no line", oneOff.lines, []);
  // A change of TWO announces: held 230 strikes 6 off against the remembered 8.
  const twoOff = payday(230);
  eq("(h) the two-off payday is two cities better than the last", 8 - twoOff.lost, 2);
  eq("(h) a change of two announces again", twoOff.bar, true);
  eq("(h) and the line carries the new count", twoOff.lines, [twoOff.lost + " of our cities are short of fuel"]);
  // Back to no shortage: nothing to say, and the memory drops to 0.
  const covered = payday(100000);
  eq("(h) a covered payday carries no shortage count at all", covered.lost, null);
  eq("(h) a covered payday prints no shortage line", covered.lines, []);

  // ---- (i) the log is re-buildable -------------------------------------------------------------
  const once = texts(logLines(stepped.match, "blue", stepped.events, stepped.match.round));
  const twice = texts(logLines(stepped.match, "blue", stepped.events, stepped.match.round));
  eq("(i) two renders of the same batch are identical", once, twice);

  console.log("pb483: an aid step that moves cities prints one '<City> city changed alignment' on the bar "
    + "(the picked city when it moved, no cell, no tag), a banked step prints none, the other seat never reads it; "
    + "a 1986/2023 payday whose oil penalty strikes cities prints '<N> of our cities is/are short of fuel' with "
    + "N = citiesBeforeOil - cities, silent in 1942 and 9999, and the exe's |last - now| > 1 hysteresis holds");
}
