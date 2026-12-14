// PB-796 node leg: the bot AIR WITNESS - one server log line per ACCEPTED air order.
//
// Frodo 16126 item 5 shapes it mechanically: airDispatch emits a `bot_air` witness at each ACCEPT site
// (verb 7's strike, verb 6's launch), `airLine(roomId, round, event)` builds the exact service-log
// string, and lobby.mjs prints it in the buy/order loop. This node grades all three seams:
//   (a1) LAUNCH: one `bot_air` with verb "transfer", from = the plane's berth read BEFORE the call,
//        to = the best site's cell; airLine() spells it exactly.
//   (a2) STRIKE: one `bot_air` with verb "strike", from = the plane's berth, to = the enemy cell.
//   (a3) A REFUSED pass (sendMission refuses, bot_skip): no `bot_air`, airLine emits nothing.
//   (a4) An IDLE air board (nothing to do): no `bot_air`.
//   (a5) airLine's output matches the line grammar the operator reads.
//   (a6) THE SOURCE ANCHOR: lobby.mjs still holds `console.log(airLine(` - so a mutant that removes
//        the log call reds THIS node by its own sentence, not by a human diff read.
import { readFileSync } from "node:fs";
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { draw } from "../../server/rng.mjs";
import { airDispatch, airLine } from "../../server/bot.mjs";

export const name = "pb796_air_witness";

const BOT = "red";
const FOE = "blue";
const HOME = { x: 100, y: 100 };
const BEST = { x: 150, y: 100 };
const PREY = { x: 103, y: 100 };
const ROOM = "pb796room";
const LINE_RE = /^bot \S+ r\d+ air (strike|transfer) \S+ from -?\d+,-?\d+ to -?\d+,-?\d+$/;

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
  return { id, name: "S" + id, x, y, owner, kind, type: 3 };
}
function airMatch(sites, pieces) {
  const match = warMatch("1942", matchSites("1942"), { seed: 32 });
  seedOwners(match);
  match.sites = sites;
  match.pieces = pieces;
  match.round = 5;
  match.sides[BOT].level = 3;
  return match;
}
function enemyStack(at, count) {
  const out = [];
  for (let i = 0; i < count; i += 1) out.push(landPiece("foe" + i, FOE, "infantry", at.x + 1 + i, at.y));
  return out;
}
function admittingState(score, limb) {
  for (let state = 1; state < 8192; state += 1) {
    const first = draw(state >>> 0);
    const second = draw(first.state);
    if (Math.floor(first.value * 256) < score && Math.floor(second.value * 8) < limb) return state >>> 0;
  }
  return null;
}
const botAirs = (events) => (events || []).filter((event) => event && event.type === "bot_air");

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => { if (!condition) fail("pb796: " + message); };

  // (a1) LAUNCH (verb 6): the witness event carries the berth read BEFORE the call, not the target.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const best = siteRow(1, BEST.x, BEST.y, BOT);
    const match = airMatch([home, best], enemyStack(best, 7).concat([plane(0, HOME.x, HOME.y)]));
    const events = [];
    const actions = airDispatch(match, BOT, events);
    expect(actions === 1, "the launch fixture spent " + actions + " actions, not one");
    const airs = botAirs(events);
    expect(airs.length === 1, "the launch arm emitted " + airs.length + " bot_air witnesses, not one");
    const witness = airs[0] || {};
    expect(witness.verb === "transfer", "the launch witness verb is " + JSON.stringify(witness.verb) + ", not transfer");
    expect(witness.from && witness.from.x === 100 && witness.from.y === 100,
      "the launch witness `from` is " + JSON.stringify(witness.from) + ", not the berth 100,100 read before the call");
    expect(witness.to && witness.to.x === 150 && witness.to.y === 100,
      "the launch witness `to` is " + JSON.stringify(witness.to) + ", not the best site 150,100");
    expect(witness.pieceId === "red:plane:0", "the launch witness names " + JSON.stringify(witness.pieceId) + ", not the plane");
    const line = airLine(ROOM, Number(match.round) + 1, witness);
    expect(line === "bot pb796room r6 air transfer red:plane:0 from 100,100 to 150,100",
      "the launch line reads " + JSON.stringify(line) + ", not the verb-6 line");
  }

  // (a2) STRIKE (verb 7): from = the plane's berth, to = the enemy cell (x/y of the strike event).
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const prey = landPiece("prey", FOE, "infantry", PREY.x, PREY.y, { path: [{ x: PREY.x, y: PREY.y - 1 }] });
    const match = airMatch([home], [plane(0, HOME.x, HOME.y), prey]);
    const state = admittingState(100 + (101 >> 1), 2);
    expect(state !== null, "the fixture found no stream state that admits a strike");
    match.botAirRng = { state };
    const events = [];
    const actions = airDispatch(match, BOT, events);
    expect(actions === 1, "the strike fixture spent " + actions + " actions, not one");
    const airs = botAirs(events);
    expect(airs.length === 1, "the strike arm emitted " + airs.length + " bot_air witnesses, not one");
    const witness = airs[0] || {};
    expect(witness.verb === "strike", "the strike witness verb is " + JSON.stringify(witness.verb) + ", not strike");
    expect(witness.from && witness.from.x === 100 && witness.from.y === 100,
      "the strike witness `from` is " + JSON.stringify(witness.from) + ", not the plane's berth 100,100");
    expect(witness.to && witness.to.x === 103 && witness.to.y === 100,
      "the strike witness `to` is " + JSON.stringify(witness.to) + ", not the enemy cell 103,100");
    const line = airLine(ROOM, Number(match.round) + 1, witness);
    expect(line === "bot pb796room r6 air strike red:plane:0 from 100,100 to 103,100",
      "the strike line reads " + JSON.stringify(line) + ", not the verb-7 line");
    // The witness is a witness, not a frame field: the strike launch object still carries the target
    // in x/y and no `from`, so nothing a seat reads changed shape.
    const launch = events.find((event) => event && event.type === "strike") || {};
    expect(launch.from === undefined, "the strike event grew a `from` field: " + JSON.stringify(launch.from));
  }

  // (a5) the line grammar the operator reads.
  {
    const sample = airLine("room9", 12, { pieceId: "red:plane:7", verb: "strike", from: { x: -3, y: 44 }, to: { x: 8, y: 40 } });
    expect(LINE_RE.test(sample), "airLine's output does not match the line grammar: " + JSON.stringify(sample));
  }

  // (a3) A REFUSED pass writes no witness. A plane with no friendly base cannot fly the strike the
  // admission scan accepts, so sendMission refuses (bot_skip) and airDispatch emits no bot_air.
  {
    const prey = landPiece("prey", FOE, "infantry", 61, 60, { path: [{ x: 61, y: 59 }] });
    const match = airMatch([], [plane(0, 60, 60), prey]);
    const state = admittingState(100 + (101 >> 1), 2);
    expect(state !== null, "the refusal fixture found no stream state that admits the attempt");
    match.botAirRng = { state };
    const events = [];
    const actions = airDispatch(match, BOT, events);
    expect(actions === 0, "the refusal pass spent " + actions + " actions, not zero");
    expect(events.some((event) => event && event.type === "bot_skip"),
      "the refusal pass did not record the refusal (no bot_skip): " + JSON.stringify(events));
    expect(botAirs(events).length === 0, "a refused pass emitted " + botAirs(events).length + " bot_air witnesses, not zero");
  }

  // (a4) An IDLE air board writes no witness.
  {
    const home = siteRow(0, HOME.x, HOME.y, BOT);
    const match = airMatch([home], [plane(0, HOME.x, HOME.y)]);
    const events = [];
    const actions = airDispatch(match, BOT, events);
    expect(actions === 0, "an idle air board spent " + actions + " actions");
    expect(botAirs(events).length === 0, "an idle air board emitted " + botAirs(events).length + " bot_air witnesses, not zero");
  }

  // (a6) THE SOURCE ANCHOR: the lobby still prints the line. This is what a mutant that removes the
  // console.log reds, by this arm's own sentence.
  {
    const lobby = readFileSync(new URL("../../server/lobby.mjs", import.meta.url), "utf8");
    expect(lobby.includes("console.log(airLine("),
      "the lobby no longer holds the console.log(airLine( call - the witness line is not printed");
  }
}
