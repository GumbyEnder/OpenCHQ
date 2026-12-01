// PB-447: base repair on a REAL board, through site.type == 3 - the arm PB-439 had to fake.
//
// PB-439 (AC5) filed that no era carries a base site, because it measured `site.kind === "base"`.
// PB-445's report measured the original's own CBR type tables instead: subtype 3 (base) exists in
// 1942, 1986 and 2023, 12 sites each, and the port's committed web/data/eras.json carries the same 12
// rows. They are LABELLED "city" by the asset list (era.mjs's 14-of-84 disagreement), which is why a
// kind-keyed measurement saw zero. The PM's ruling (11721) is that `kind` stays the display word and
// rules/legs read `site.type` (sitetype.mjs), so this leg grades repair on one of those real ids.
//
// Arms, all through tickMatch on the 1942 board:
//   A. a blue tank at 60 strength on a type-3 site owned by blue rises combat.repairPerRound a round,
//      and every repair_tick names THAT site id and name.
//   B. the same site owned by red repairs nothing for the blue tank and raises no event.
//   C. a piece two short of full on a friendly type-4 city caps at the starting maximum and stops
//      raising events (the rate would overshoot).
//   D. the badge cue: badgeHoverText says "Repairs" while the bar is rising and stops when it is full.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { combatRules } from "../../server/rules.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { badgeGroups, badgeHoverText } from "../../public/badges.mjs";

export const name = "pb447_base_repair";

function tank(id, side, x, y, strength, max) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength, maxStrength: max, transport: false,
    entrenched: false, pinned: false,
  };
}

const repairEvents = (tick, pieceId) => (Array.isArray(tick.events) ? tick.events : [])
  .filter((event) => event && event.type === "repair_tick" && event.pieceId === pieceId);

const tipFor = (piece) => {
  const groups = badgeGroups([piece], 1, 0);
  return groups.length ? badgeHoverText(groups[0]) : "";
};

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = combatRules();
  const max = Number(cfg.maxStrength);
  const rate = Number(cfg.repairPerRound);
  if (!(rate > 0)) fail("pb447: combat.repairPerRound is not positive: " + rate);

  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  board.pieces = [];

  // A: one of the 12 real type-3 sites. The label is the asset word; the TYPE is the rule's key.
  const baseSite = (board.sites || []).find((site) => siteTypeOf(site) === 3);
  if (!baseSite) fail("pb447 (a): the 1942 board carries no type-3 (base) site - the original's CBR row is 12");
  baseSite.owner = "blue";
  const citySite = (board.sites || []).find((site) => siteTypeOf(site) === 4 && site.owner === "blue" && site !== baseSite);
  if (!citySite) fail("pb447 (c): the 1942 board carries no blue type-4 city to cap on");

  const onBase = tank("blue:tank:base", "blue", baseSite.x, baseSite.y, 60, max);
  board.pieces = [onBase];
  const walk = [];
  for (let i = 0; i < 4; i += 1) {
    const tick = tickMatch(board);
    const events = repairEvents(tick, onBase.id);
    if (events.length !== 1) {
      fail("pb447 (a): round " + board.round + " raised " + events.length + " repair events on the type-3 site "
        + baseSite.id + " (" + baseSite.name + ")");
    }
    if (Number(events[0].site) !== Number(baseSite.id)) {
      fail("pb447 (a): the repair event names site " + events[0].site + ", expected the type-3 id " + baseSite.id);
    }
    if (String(events[0].name) !== String(baseSite.name)) {
      fail("pb447 (a): the repair event names \"" + events[0].name + "\", expected \"" + baseSite.name + "\"");
    }
    const want = Math.min(max, 60 + rate * (i + 1));
    if (Number(onBase.strength) !== want) {
      fail("pb447 (a): round " + board.round + " left the tank at " + onBase.strength + ", expected " + want);
    }
    walk.push([Number(board.round), Number(onBase.strength)]);
  }
  if (!/Repairs/.test(tipFor(onBase))) {
    fail("pb447 (d): a rising unit on the type-3 site does not read Repairs; tip " + tipFor(onBase));
  }

  // B: the same cell owned by the other side repairs nothing.
  const enemyBoard = warMatch("1942", matchSites("1942"));
  seedOwners(enemyBoard);
  enemyBoard.clock = "running";
  const enemySite = (enemyBoard.sites || []).find((site) => siteTypeOf(site) === 3);
  if (!enemySite) fail("pb447 (b): the 1942 board carries no type-3 site for the ownership arm");
  enemySite.owner = "red";
  const squatter = tank("blue:tank:enemybase", "blue", enemySite.x, enemySite.y, 60, max);
  enemyBoard.pieces = [squatter];
  // ONE tick, because repairStep runs BEFORE occupy: on this round the site is still red (no repair,
  // and the enemy site's attrition bites), and the same tick then captures it for blue. A second tick
  // would repair - correctly - so only this round isolates the ownership gate.
  const firstTick = tickMatch(enemyBoard);
  if (repairEvents(firstTick, squatter.id).length !== 0) {
    fail("pb447 (b): a blue tank on a RED-owned type-3 site raised a repair event in the round before capture");
  }
  if (Number(squatter.strength) >= 60) {
    fail("pb447 (b): a blue tank on a red-owned type-3 site did not lose ground strength (" + squatter.strength + ")");
  }
  const capturedOwner = enemySite.owner;

  // C: the cap, on a real city, two short of full.
  const capBoard = warMatch("1942", matchSites("1942"));
  seedOwners(capBoard);
  capBoard.clock = "running";
  const capSite = (capBoard.sites || []).find((site) => siteTypeOf(site) === 4 && site.owner === "blue");
  if (!capSite) fail("pb447 (c): no blue type-4 city on the 1942 board");
  const almost = tank("blue:tank:cap", "blue", capSite.x, capSite.y, max - 2, max);
  capBoard.pieces = [almost];
  let lastTick = null;
  for (let i = 0; i < 3; i += 1) lastTick = tickMatch(capBoard);
  if (Number(almost.strength) !== max) {
    fail("pb447 (c): a piece two short of full on a friendly city reads " + almost.strength + ", expected " + max);
  }
  if (repairEvents(lastTick, almost.id).length !== 0) {
    fail("pb447 (c): a full-strength piece still raised a repair event");
  }
  if (/Repairs/.test(tipFor(almost))) fail("pb447 (d): a full-strength piece still reads Repairs");

  console.log("pb447 (a): type-3 site id " + baseSite.id + " \"" + baseSite.name + "\", label kind \"" + baseSite.kind
    + "\", owner blue: " + JSON.stringify(walk) + " at " + rate + "/round, event site id/name match");
  console.log("pb447 (b): the same type-3 cell owned by red: no repair event in that round (attrition took 60 -> "
    + squatter.strength + "), and the tick captured it to " + capturedOwner + " - the gate is the owner, not the kind");
  console.log("pb447 (c): city " + capSite.id + " with a " + (max - 2) + "-strength piece capped at " + almost.strength
    + ", no event once full");
  console.log("pb447 (d): rising tip \"" + tipFor(onBase) + "\"; full tip \"" + tipFor(almost) + "\"");
}
