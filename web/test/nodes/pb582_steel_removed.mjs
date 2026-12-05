// PB-582 (D-003 ruling, 2026-12-04): the port carries the original's economy only.
//
// Manual p.27: cities make cash and oilfields make oil; there is no third stock. The port's
// second resource kind is gone from config, from the server and from the page. This pin proves
// the removal five ways:
//   1. the shipped table is oil only, in every era, and the kind is not a config row;
//   2. an old row that still carries the field loads, and the field is dropped at the boundary;
//   3. a buy whose cash covers it goes through while the stale field says the stock is empty;
//   4. no resource gates a move - the stale field is not a movement block;
//   5. no file under web/public or web/server mentions it (the UI and server cannot draw or
//      charge a stock that is not there).
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { configPath } from "../../server/rules.mjs";
import { knownKinds, meterOf, movementBlocked, resourceKinds, resourceSpec } from "../../server/resources.mjs";
import { buy, seedOwners } from "../../server/economy.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { forSeat } from "../../server/view.mjs";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { warMatch } from "../wartime.mjs";
import { priceOf } from "../../server/rules.mjs";

export const name = "pb582_steel_removed";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

function textFilesUnder(dir) {
  const out = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:m?js|css|html|json|txt)$/i.test(entry.name)) out.push(full);
    }
  };
  walk(dir);
  return out;
}

function landSiteOf(match, side) {
  return (match.sites || []).find((site) =>
    site && site.owner === side && ["city", "capital", "base"].includes(String(site.kind)));
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (ok, why) => {
    if (!ok) fail(why);
  };
  const eq = (actual, expected, label) => {
    if (actual !== expected) fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  };
  const same = (actual, expected, label) => eq(JSON.stringify(actual), JSON.stringify(expected), label);

  // ---- 1. the shipped table is oil only, in every era -------------------------------------
  same(knownKinds(), ["fuel"], "config carries a kind besides oil");
  for (const era of ["1918", "1942", "1986", "2023", "9999"]) {
    same(resourceKinds(era), ["fuel"], era + " carries a kind besides oil");
  }
  must(!resourceSpec("steel"), "the retired kind is still a config row");
  const config = JSON.parse(readFileSync(configPath(), "utf8"));
  must(!(config.resources && Object.hasOwn(config.resources, "steel")), "resources.steel is back");
  must(!(config.notes && Object.hasOwn(config.notes, "steel")), "notes.steel is back");

  // ---- 2. an old row carrying the field still loads, and the field is dropped --------------
  const board = boardPayload();
  must(board && Array.isArray(board.cells), "the host has no board, so the buy arm cannot run");
  const match = warMatch("1986", matchSites("1986"));
  seedOwners(match);
  match.pieces = []; // free the site cells for the purchase
  const site = landSiteOf(match, "blue");
  must(site, "1986 blue holds no land site to buy into");
  const seat = match.sides.blue;
  seat.cash = 100000;
  seat.resources = { ...(seat.resources || {}), steel: { held: 0, dry: true } };
  const wire = JSON.parse(JSON.stringify(packMatch(match)));
  must(wire.sides.blue.resources && wire.sides.blue.resources.steel,
    "the fixture did not carry the retired field into the row");

  const loaded = unpackMatch(wire);
  must(loaded && loaded.sides && loaded.sides.blue, "a row carrying the retired field did not load");
  must(!loaded.sides.blue.resources || !Object.hasOwn(loaded.sides.blue.resources, "steel"),
    "the retired resource field survived the load: " + JSON.stringify(loaded.sides.blue.resources));
  const seatView = forSeat(loaded, "blue").seat;
  must(!(seatView.reserves || []).some((entry) => entry.kind === "steel"),
    "the loaded seat view still offers the retired kind: " + JSON.stringify(seatView.reserves));

  // ---- 3. the buy goes through on cash alone ----------------------------------------------
  const place = landSiteOf(loaded, "blue");
  must(place, "the loaded row lost its blue land site");
  loaded.sides.blue.cash = 100000;
  const cashBefore = loaded.sides.blue.cash;
  const price = priceOf("infantry");
  const bought = buy(loaded, "blue", "infantry", place.x, place.y, board);
  must(bought && bought.ok === true, "a buy was refused after the row loaded: " + JSON.stringify(bought));
  eq(loaded.sides.blue.cash, cashBefore - price, "the buy did not charge exactly the price in cash");

  // ---- 4. a stale empty field is not a gate, for a buy or a move ---------------------------
  // This arm deliberately puts the field back IN MEMORY, so a future reader cannot hide behind
  // the loader's cleanup: the rule is that nothing consults it, wherever it came from.
  const live = warMatch("1986", matchSites("1986"));
  seedOwners(live);
  live.pieces = [];
  const liveSite = landSiteOf(live, "blue");
  must(liveSite, "1986 blue holds no land site for the in-memory arm");
  live.sides.blue.cash = 100000;
  live.sides.blue.resources = { steel: { held: 0, dry: true } };
  const before = live.sides.blue.cash;
  const liveBuy = buy(live, "blue", "infantry", liveSite.x, liveSite.y, board);
  must(liveBuy && liveBuy.ok === true, "an in-memory empty field refused a cash-covered buy: " + JSON.stringify(liveBuy));
  eq(live.sides.blue.cash, before - price, "the in-memory arm did not charge exactly the price");
  eq(meterOf(live, "blue", "steel"), null, "the retired kind became a meter again");
  eq(movementBlocked(live, "blue"), null, "a stale empty field blocked movement");

  // ---- 5. no mention in the shipped page or server ----------------------------------------
  const hits = [];
  for (const dir of ["web/public", "web/server"]) {
    for (const file of textFilesUnder(path.join(ROOT, dir))) {
      const body = readFileSync(file, "utf8");
      if (/steel/i.test(body)) hits.push(path.relative(ROOT, file));
    }
  }
  must(hits.length === 0, "web/public or web/server still names the retired kind: " + JSON.stringify(hits));
}
