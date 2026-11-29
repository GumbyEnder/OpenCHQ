// PB-375 - the nation name on the wire, the held-pointer site line, owner ink in the terrain view.
//
// The manual (chq-manual-layout.txt, the archive's own layout dump):
//   L144  "press Show Terrain ... also shows which side owns the cities and which side owns the oil
//          fields"
//   L485  "Monitor Two automatically displays the national flag for any city, base or oil field over
//          which the cursor is held"
//
// What fails if this node is removed:
//   (p3-names)       a site with a country_id has no name to look up, or the room snapshot stops
//                    carrying the table the page needs to find one;
//   (p3-line)        the held-pointer line loses the nation, the holder's chair or the oil field's
//                    own name;
//   (p3-terrain-ink) the terrain view stops marking the cities and oil fields a side owns.
//
// A flag is art this port does not have, so AC3 of PB-375 is TEXT instead: a PORT DECISION, cited to
// L485, and the name comes from the archive's own country list (baked web/data/countries.json).

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { countries, countryName } from "../../server/countries.mjs";
import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { siteHoverLine } from "../../public/command.mjs";
import { ownershipInk, paintSiteOwnerInk } from "../../public/render.mjs";

export const name = "pb375_hover_nations";

function fail(message) {
  throw new Error(message);
}
function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": expected " + b + ", got " + a);
}
function must(ok, message) {
  if (!ok) fail(message);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const world = JSON.parse(readFileSync(path.join(here, "..", "..", "data", "world.json"), "utf8"));

// A ctx that records fills and keeps the style it was handed, so the painter's own output can be
// counted without a canvas.
function fakeCtx() {
  const fills = [];
  return {
    fills,
    fillStyle: "#000",
    fillRect(x, y, w, h) { fills.push({ x, y, w, h, ink: this.fillStyle }); },
  };
}

export async function run() {
  // ---- (p3-names): every site that names a country resolves, and the snapshot carries the table ---
  const sites = Array.isArray(world.sites) ? world.sites : [];
  const withCountry = sites.filter((site) => site.country_id !== null && site.country_id !== undefined);
  must(withCountry.length >= 60,
    "(p3-names) the bundled board carries only " + withCountry.length + " sites with a country_id");
  const unresolved = withCountry
    .filter((site) => !countryName(site.country_id))
    .map((site) => site.id + ":" + site.country_id);
  eq("(p3-names) every site with a country_id resolves to a nation name", unresolved, []);
  const table = countries();
  must(Array.isArray(table) && table.length >= 30,
    "(p3-names) the baked country table is missing or short: " + (Array.isArray(table) ? table.length : typeof table));
  eq("(p3-names) the table is indexed by country_id, not by name order",
    [table[0], table[1], table[12], table[37]], ["USA", "USSR", "China", "Iraq"]);

  const match = openMatch("1986", []);
  const view = forSeat(match, "blue");
  eq("(p3-names) the room snapshot carries the table once", Array.isArray(view.countries), true);
  eq("(p3-names) the snapshot table is the baked table", view.countries, table);
  const spectator = forSeat(match, null);
  eq("(p3-names) a spectator snapshot carries it too", spectator.countries, table);

  // ---- (p3-line): one line, four facts, said from the seat's chair --------------------------------
  const kiev = { id: 12, name: "Kiev", kind: "city", siteKind: "city", type: 4, country_id: 1, owner: "red" };
  eq("(p3-line) a red city from blue's chair", siteHoverLine(kiev, "blue", table),
    "Kiev — city — USSR — enemy");
  eq("(p3-line) the same city says you from red's chair", siteHoverLine(kiev, "red", table),
    "Kiev — city — USSR — you");
  const well = { id: 70, name: "", kind: "facility", siteKind: "oil field", type: 5, country_id: 12, owner: null };
  eq("(p3-line) an unnamed oil field is named by its kind and says nobody holds it",
    siteHoverLine(well, "blue", table), "Oil field — China — neutral");
  const base = { id: 33, name: "Sevastopol", kind: "base", siteKind: "base", type: 3, country_id: 1, owner: "blue" };
  eq("(p3-line) a base reads its own word, not the asset list's", siteHoverLine(base, "blue", table),
    "Sevastopol — base — USSR — you");
  // The bake writes `site_64` where the archive printed no name: an id is not a name, so the line
  // falls back to the kind's word rather than reading a row index out to a player.
  eq("(p3-line) a placeholder id is not read out as a name",
    siteHoverLine({ id: 64, name: "site_64", kind: "facility", siteKind: "oil field", country_id: 0, owner: "blue" },
      "blue", table), "Oil field — USA — you");
  eq("(p3-line) a water cell says nothing", siteHoverLine({ id: 95, kind: "water", owner: null }, "blue", table), "");
  eq("(p3-line) a missing site says nothing", siteHoverLine(null, "blue", table), "");
  // The table is the only source for the name: a site whose id is past its end prints no nation
  // rather than a guess, and never the number.
  const far = { id: 96, name: "Nowhere", kind: "city", siteKind: "city", country_id: 999, owner: null };
  eq("(p3-line) an unresolved country_id is left out, not guessed", siteHoverLine(far, "blue", table),
    "Nowhere — city — neutral");

  // ---- (p3-terrain-ink): the terrain view marks the sites a side owns -----------------------------
  const box = { scale: 4, left: 0, top: 0, viewW: 1280, viewH: 800, boardW: 320 };
  const painted = fakeCtx();
  const board = [
    { id: 1, x: 10, y: 10, kind: "city", owner: "blue" },
    { id: 2, x: 20, y: 10, kind: "city", owner: "red" },
    { id: 3, x: 30, y: 10, kind: "facility", owner: null },
    { id: 4, x: 40, y: 10, kind: "water", owner: "blue" },
  ];
  const drawn = paintSiteOwnerInk(painted, board, box, {});
  eq("(p3-terrain-ink) one bar per owned city or oil field", drawn, 2);
  // Two fills per site: a dark casing and the owner's ink, so each bar is legible on any ground.
  eq("(p3-terrain-ink) each bar is a casing plus the owner's ink", painted.fills.length, 4);
  const inks = painted.fills.filter((fill) => fill.ink !== "rgba(0, 0, 0, 0.72)").map((fill) => fill.ink);
  eq("(p3-terrain-ink) the inks are the ownership palette's own two", inks,
    [ownershipInk("blue"), ownershipInk("red")]);
  eq("(p3-terrain-ink) the bars sit on the site cells, not elsewhere",
    painted.fills.filter((fill) => fill.y >= 40 && fill.y <= 44).length, 4);
  // An unheld site and a water cell are silent: absence reads as nobody.
  must(!painted.fills.some((fill) => fill.x >= 120 && fill.x < 160),
    "(p3-terrain-ink) a site nobody holds was still marked");
  eq("(p3-terrain-ink) nothing to draw returns 0", paintSiteOwnerInk(fakeCtx(), [], box, {}), 0);
}
