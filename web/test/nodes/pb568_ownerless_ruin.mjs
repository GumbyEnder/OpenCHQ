// PB-568 - a levelled site is OWNERLESS, not only type-less.
//
// Why this node exists: the exe zeroes the WHOLE word at 0x1102 when a strike levels a site
// (decompiled.c 12056-12057), and bits 7:6 of that byte are the site's owner (the `& 0xc0` test
// against the side word 0xe942 at decompiled.c 2693 - PM 13148 cites 2698, the same condition one
// line into the multi-line test). PB-546 shipped the type half and kept the owner, which left a
// levelled city still painting its regions. PB-568 is the owner half: PM 13148 ruling, AC1-AC5.
//
// Arms:
//   (owner)   the struck city's owner is null, type is 0, and id/kind/country_id are unchanged
//   (paint)   ownersFor answers null for every region the struck city owned
//   (purse)   the ruin pays nothing and reads as no site kind
//   (capture) a ground unit standing on the ruin re-owns it; type stays 0, it still pays 0, and no
//             capture reward is paid (AC3, FUN_1c0d_00b4 9172-9182)
//   (reload)  the null owner and the cleared type survive the room's own pack/unpack
//   (switch)  a struck city is not in the p.30 switch pool, so no Log line can say it changed hands
//
// country_id is NOT cleared here: the archive carry shows no write to 0x105a, so the port keeps it
// and says so (AC2, room 13151) instead of guessing. The (owner) arm pins that it is KEPT.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { resetRules, rules, combatRules } from "../../server/rules.mjs";
import { occupy, seedOwners } from "../../server/economy.mjs";
import { payingCount, siteKindOf, siteTypeOf } from "../../server/sitetype.mjs";
import { nukeStrike } from "../../server/nukestrike.mjs";
import { ownersFor, regionSites } from "../../server/territory.mjs";
import { switchCities } from "../../server/aftermath.mjs";

export const name = "pb568_ownerless_ruin";

function fail(message) {
  throw new Error(message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// A 100% roll and one city per levelled city, so the switch pool is observable without a lucky
// draw. Same shape as pb546's withSwitchConfig.
function withSwitchConfig() {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = {
    ...(custom.nukes || {}),
    enabled: true,
    switchChance: 100,
    switchPerCity: 1,
    switchPerLoss: 0,
    firstStrikePenalty: 0,
  };
  const dir = mkdtempSync(path.join(tmpdir(), "pb568-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(custom, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  return () => {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
    rmSync(dir, { recursive: true, force: true });
  };
}

function fixture() {
  const match = openMatch("1986", matchSites("1986"), {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  seedOwners(match);
  return match;
}

function regionsBySite(match) {
  const row = regionSites(match.era) || [];
  const out = new Map();
  for (let rid = 0; rid < row.length; rid += 1) {
    const id = row[rid] === null || row[rid] === undefined ? null : String(row[rid]);
    if (id === null) continue;
    if (!out.has(id)) out.set(id, []);
    out.get(id).push(rid);
  }
  return out;
}

function groundUnit(id, side, x, y) {
  const max = combatRules().maxStrength;
  return {
    id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: max, maxStrength: max,
  };
}

// The strike target: an owned 1986 city that holds at least one region in the paint's own map.
function strikeTarget(match) {
  const regions = regionsBySite(match);
  return match.sites.find((site) => site && siteTypeOf(site) === 4
    && (site.owner === "blue" || site.owner === "red") && (regions.get(String(site.id)) || []).length) || null;
}

export async function run(ctx) {
  try {
    boardPayload();
  } catch {
    ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
  }

  const restoreConfig = withSwitchConfig();
  try {
    // ---- (owner) the exe zeroes the whole byte: owner null, type 0, the rest of the row kept ----
    const match = fixture();
    const regions = regionsBySite(match);
    const target = strikeTarget(match);
    must(Boolean(target), "(owner) no owned 1986 city that owns a region was found");

    const wasOwner = target.owner;
    const wasCountry = target.country_id;
    const wasKind = target.kind;
    const siteCount = match.sites.length;
    const targetRegions = regions.get(String(target.id)) || [];
    const ownersBefore = ownersFor(match);
    must(targetRegions.some((rid) => ownersBefore[rid] === wasOwner),
      "(paint) the fixture's city does not own a region in the paint's own map");

    const strike = nukeStrike(match, "blue", { x: target.x, y: target.y });
    must(!strike.error, "(owner) the strike was refused: " + strike.error);
    must(strike.sites.some((site) => String(site.id) === String(target.id)),
      "(owner) the aimed city was not caught by the disc: " + target.x + "," + target.y);

    eq("the board kept every row", match.sites.length, siteCount);
    eq("a struck city's owner is null (0x1102 bits 7:6 = 0)", target.owner, null);
    eq("a struck city's type is the exe's cleared byte", siteTypeOf(target), 0);
    eq("a struck city keeps its asset-list kind", String(target.kind), String(wasKind));
    eq("a struck city keeps country_id (AC2: not measured, so not guessed)", target.country_id, wasCountry);

    // ---- (paint) the region recolour this card exists to stop -----------------------------------
    const ownersAfter = ownersFor(match);
    for (const rid of targetRegions) {
      eq("ownersFor answers null for region " + rid + " of the struck city", ownersAfter[rid], null);
    }

    // ---- (purse) a ruin pays nothing and reads as no site --------------------------------------
    eq("an ownerless ruin pays nothing", payingCount([target]), 0);
    eq("an ownerless ruin reads as no site kind", siteKindOf(target), "");

    // ---- (capture) a ground unit re-owns the ruin, and it still pays nothing --------------------
    {
      const m = fixture();
      const city = strikeTarget(m);
      must(Boolean(city), "(capture) no owned city to level");
      const s = nukeStrike(m, "blue", { x: city.x, y: city.y });
      must(!s.error, "(capture) the strike was refused: " + s.error);
      eq("(capture) the fixture's city did not lose its owner", city.owner, null);

      const countryBefore = city.country_id;
      m.pieces = [groundUnit("blue:inf:568", "blue", city.x, city.y)];
      const events = occupy(m) || [];
      const took = events.find((e) => e && e.type === "capture" && String(e.site) === String(city.id));
      must(Boolean(took), "(capture) a blue infantry on the ownerless ruin " + city.id + " did not take it");
      eq("the ruin's capture is a first foothold (from null)", took.from, null);
      eq("the ruin joins the occupying side", city.owner, "blue");
      eq("the ruin's type stays 0 after the capture (AC3)", siteTypeOf(city), 0);
      eq("the ruin still pays nothing after the capture", payingCount([city]), 0);
      eq("the ruin's country_id is unchanged by the capture", city.country_id, countryBefore);
      const reward = events.find((e) => e && e.type === "capture_reward" && String(e.site) === String(city.id));
      must(!reward, "(capture) the ruin paid a capture reward: " + JSON.stringify(reward));
    }

    // ---- (reload) the null owner and the cleared type survive the room's own store -------------
    {
      const m = fixture();
      const city = strikeTarget(m);
      must(Boolean(city), "(reload) no owned city to level");
      const s = nukeStrike(m, "blue", { x: city.x, y: city.y });
      must(!s.error, "(reload) the strike was refused: " + s.error);
      const packed = JSON.parse(JSON.stringify(packMatch(m)));
      const back = unpackMatch(packed);
      const restored = back.sites.find((site) => String(site.id) === String(city.id));
      must(Boolean(restored), "(reload) the levelled row did not come back from the room store");
      eq("a resumed ruin is still ownerless", restored.owner, null);
      eq("a resumed ruin still carries the cleared type", siteTypeOf(restored), 0);
    }

    // ---- (switch) a struck city cannot be named by the p.30 switch sentence --------------------
    {
      const m = fixture();
      const city = strikeTarget(m);
      must(Boolean(city), "(switch) no owned city to level");
      const s = nukeStrike(m, "blue", { x: city.x, y: city.y });
      must(!s.error, "(switch) the strike was refused: " + s.error);
      const result = switchCities(m, "blue", [], { struckCities: 1 });
      must(result.wanted > 0, "(switch) the forced config asked for no switch, arm proves nothing");
      must(!result.switched.some((row) => String(row.id) === String(city.id)),
        "(switch) a struck city entered the switch pool: " + String(city.id));
      eq("a struck city's owner did not move through the switch", city.owner, null);
    }

    console.log("pb568_ownerless_ruin ok: struck city owner null, paint cleared, pays nothing, "
      + "re-owned by a ground unit at type 0, survives a reload, out of the switch pool");
  } finally {
    restoreConfig();
  }
}
