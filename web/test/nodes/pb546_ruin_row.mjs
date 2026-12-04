// PB-546 - a levelled site KEEPS its row; the strike clears the exe's type byte (decompiled.c
// 12056-12057) and keeps the row and the country link; PB-568 then ruled that the same zeroed byte
// clears the OWNER too (bits 7:6, decompiled.c 2693), so the ruin is ownerless. The two arms below
// that used to assert "owner kept" now assert PB-568's shape - the type/country half of this card is
// otherwise unchanged.
//
// Why this node exists: PB-537 shipped the row DROP (option b) and recorded it as a deviation. The
// drop is what made a nuked city's ground recolour neutral at a distance, because territory.mjs's
// ownersFor resolves every region through the site row. PB-546 is the exe's own shape: the slot
// stays, `type` becomes 0, and every consumer reads the loss through siteTypeOf/siteKindOf.
//
// Arms (each reds on the pre-PB-546 tree by construction):
//   (row)     the board keeps every row, and a levelled row keeps owner + asset-list kind
//   (regions) ownersFor still answers the levelled city's owner for the regions it owns
//   (purse)   a kept ruin pays nothing and reads as no site kind
//   (flash)   a type-0 ruin inside the flash disc is NOT in the flash list, a live site is
//   (switch)  a type-0 ruin is not in the p.30 switch pool, even when it is the only kind:"city" row
//   (tick)    citySquareBoxes draws no city tick for a ruin, and still draws one for a live city
//   (resume)  a saved-and-reloaded ruin keeps type 0 and the row
//
// The ruin keeps `kind` on purpose: the nuke EVENT carries the levelled kind, and the p.30 city count
// reads the event (late.mjs), so changing kind here would move an unrelated pin.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { payingCount, siteKindOf, siteTypeOf } from "../../server/sitetype.mjs";
import { nukeStrike } from "../../server/nukestrike.mjs";
import { ownersFor, regionSites } from "../../server/territory.mjs";
import { switchCities } from "../../server/aftermath.mjs";
import { citySquareBoxes } from "../../public/render.mjs";
import { siteThreat } from "../../server/bot.mjs";
import { botThreatRadii } from "../../server/rules.mjs";
import { siteHoverLine, siteInspectText } from "../../public/command.mjs";

export const name = "pb546_ruin_row";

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

// The shipped config with switch numbers that make the p.30 pool observable: a 100% roll and one
// city per levelled city, no first-strike penalty. Same shape as pb376's withNukes.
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
  const dir = mkdtempSync(path.join(tmpdir(), "pb546-"));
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

// The site -> regions index the paint uses: regionSites(match.era)[rid] is the id of the site that
// owns region `rid`.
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

export async function run(ctx) {
  try {
    boardPayload();
  } catch {
    ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
  }

  const restoreConfig = withSwitchConfig();
  try {
    // ---- (row) the board keeps every row; the levelled rows lose only their subtype ------------
    const match = fixture();
    const regions = regionsBySite(match);
    const target = match.sites.find((site) => site && siteTypeOf(site) === 4
      && (site.owner === "blue" || site.owner === "red") && (regions.get(String(site.id)) || []).length);
    must(Boolean(target), "(row) no owned city that owns a region was found on the 1986 board");

    const before = new Map(match.sites.map((site) => [String(site.id), {
      owner: site.owner, kind: site.kind, type: site.type,
    }]));
    const siteCount = match.sites.length;
    const paidBefore = payingCount([target]);
    must(paidBefore > 0, "(purse) the fixture's city did not pay before the strike: " + paidBefore);

    const targetRegions = regions.get(String(target.id)) || [];
    const ownersBefore = ownersFor(match);
    must(targetRegions.some((rid) => ownersBefore[rid] === before.get(String(target.id)).owner),
      "(regions) the fixture's city does not own a region in the paint's own map");

    const strike = nukeStrike(match, "blue", { x: target.x, y: target.y });
    must(!strike.error, "(row) the strike was refused: " + strike.error);
    const doomedIds = new Set(strike.sites.map((site) => String(site.id)));
    must(doomedIds.has(String(target.id)),
      "(row) the aimed city was not caught by the disc: " + target.x + "," + target.y);

    eq("the board kept every row", match.sites.length, siteCount);
    for (const id of doomedIds) {
      const site = match.sites.find((row) => String(row.id) === String(id));
      must(Boolean(site), "a levelled row left the board: " + id);
      const was = before.get(String(id));
      eq("the levelled row's type is the exe's cleared byte", siteTypeOf(site), 0);
      // PB-568: the same zeroed byte carries the owner in bits 7:6, so a levelled row is ownerless.
      eq("the levelled row's owner is null (PB-568)", site.owner, null);
      must(String(site.kind) === String(was.kind),
        "the levelled row's asset-list kind changed: " + id + " " + JSON.stringify([was.kind, site.kind]));
    }

    // ---- (regions) the region recolour this card exists to stop --------------------------------
    const ownersAfter = ownersFor(match);
    for (const rid of targetRegions) {
      eq("ownersFor answers null for the levelled city's region " + rid + " (PB-568)",
        ownersAfter[rid], null);
    }

    // ---- (purse) a ruin pays nothing and reads as no site -------------------------------------
    const ruin = match.sites.find((row) => String(row.id) === String(target.id));
    eq("a kept ruin pays nothing", payingCount([ruin]), 0);
    eq("a kept ruin reads as no site kind", siteKindOf(ruin), "");

    // ---- (flash) the exe's 12210 type test: a type-0 record never reaches 12218 ---------------
    {
      const m = fixture();
      m.sites = [
        { id: 99101, name: "ruin in the kill disc", x: 100, y: 100, kind: "city", type: 0, owner: "red", country_id: 1 },
        { id: 99102, name: "live site in the flash disc only", x: 104, y: 100, kind: "city", type: 4, owner: "red", country_id: 1 },
      ];
      const s = nukeStrike(m, "blue", { x: 100, y: 100 });
      must(!s.error, "(flash) the strike was refused: " + s.error);
      must(Array.isArray(s.flash), "(flash) the event carries no flash list");
      must(!s.flash.some((row) => String(row.id) === "99101"), "a levelled site is in the flash list");
      must(s.flash.some((row) => String(row.id) === "99102"),
        "a live site inside the flash disc is missing from the flash list");
    }

    // ---- (switch) a ruin is not a p.30 switch target ------------------------------------------
    {
      const m = fixture();
      m.sites = [{ id: 99110, name: "neutral ruin", x: 100, y: 100, kind: "city", type: 0, owner: null, country_id: 1 }];
      const result = switchCities(m, "blue", [], { struckCities: [1] });
      must(result.wanted > 0, "(switch) the forced config asked for no switch, arm proves nothing");
      eq("a type-0 ruin must not be in the switch pool", result.switched.length, 0);
      eq("the ruin's owner did not move", m.sites[0].owner, null);
    }

    // ---- (tick) the page draws no city tick on a ruin -----------------------------------------
    {
      const view = { scale: 8, boardW: 320 };
      const ruinSite = { id: 99120, name: "ruin", x: 100, y: 100, kind: "city", type: 0, owner: "red" };
      const liveSite = { id: 99121, name: "live", x: 110, y: 100, kind: "city", type: 4, owner: "red" };
      eq("a ruin paints no city tick", citySquareBoxes([ruinSite], view, []).length, 0);
      eq("a live city still paints its tick", citySquareBoxes([liveSite], view, []).length, 1);

      // PB-546: the label surfaces read the same cleared subtype. A served "" is authoritative over
      // the stale asset-list kind, so a ruin is neither hoverable as a city nor reported as one.
      const ruinView = { ...ruinSite, siteKind: "" };
      const liveView = { ...liveSite, siteKind: "city" };
      eq("a ruin draws no city hover line", siteHoverLine(ruinView, "blue", {}), "");
      must(siteHoverLine(liveView, "blue", {}).length > 0, "a live city lost its hover line");
      must(!/city/i.test(siteInspectText(ruinView, 4)),
        "a ruin is still inspected as a city: " + siteInspectText(ruinView, 4));
      must(/city/i.test(siteInspectText(liveView, 4)),
        "a live city is no longer inspected as a city: " + siteInspectText(liveView, 4));
    }

    // ---- (bot) a ruin is not a defended city ----------------------------------------------------
    {
      const radii = botThreatRadii();
      must(radii.ownSite > radii.otherSite,
        "(bot) the config's own-city radius is not wider than another site's: "
        + JSON.stringify(radii));
      const gap = Number(radii.ownSite) - 1;
      const enemy = (x, y) => [{ id: "raider", side: "red", strength: 100, x, y }];
      const ruinSite = { id: 99122, name: "ruin", x: 100, y: 60, kind: "city", type: 0, owner: "blue" };
      const liveSite = { id: 99123, name: "live", x: 100, y: 90, kind: "city", type: 4, owner: "blue" };
      eq("a ruin pulls no defender from the own-city radius",
        siteThreat({ pieces: enemy(ruinSite.x + gap, ruinSite.y) }, ruinSite), 0);
      must(siteThreat({ pieces: enemy(liveSite.x + gap, liveSite.y) }, liveSite) < 0,
        "a live city no longer counts an enemy inside its own defend radius");
    }

    // ---- (resume) a saved ruin is restored as a ruin ------------------------------------------
    {
      const m = fixture();
      const target = m.sites.find((site) => site && siteTypeOf(site) === 4 && site.owner);
      must(Boolean(target), "(resume) no owned city to level");
      const struck = nukeStrike(m, "blue", { x: target.x, y: target.y });
      must(!struck.error, "(resume) the strike was refused: " + struck.error);
      // The room's OWN writer/reader pair, not a JSON roundtrip of the array: unpack rebuilds every
      // site from the era static half, which is exactly the path that would hand the subtype back.
      const packed = JSON.parse(JSON.stringify(packMatch(m)));
      const back = unpackMatch(packed);
      const restored = back.sites.find((site) => String(site.id) === String(target.id));
      must(Boolean(restored), "(resume) the levelled row did not come back from the room store");
      eq("a resumed ruin still carries the cleared type", siteTypeOf(restored), 0);
      eq("a resumed ruin reads as no site kind", siteKindOf(restored), "");
      // PB-568: the owner is part of the cleared byte, so a resumed ruin is ownerless too.
      eq("a resumed ruin is ownerless (PB-568)", restored.owner, null);
    }

    console.log("pb546_ruin_row ok: row kept, owner cleared by PB-568, pays nothing, out of flash, "
      + "out of the switch pool, no city tick, survives a reload");
  } finally {
    restoreConfig();
  }
}
