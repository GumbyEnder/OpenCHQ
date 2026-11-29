// PB-385: the nation an oil field belongs to, from the oil list's own producer word.
//
// The 1990 manual puts the national flag on any oil field the cursor is held over (L485) and its
// tutorial names the red, white and green Iranian flag over the Iranian fields (L179). The port
// draws 37 wells from world.json, and each one carries `region` - the producer name the resource
// list itself wrote - but no `country_id`, so the held-pointer line had no nation to name
// ("Permian Basin - oil field - you" on the served 1986 room).
//
// This module is the ONLY place a well's country is decided. It does NOT guess from the territory
// raster (the region under Baku resolves to Iran, Kirkuk to Saudi Arabia) or from the nearest
// owned site (1918 Baku -> Israel); those are neighbouring countries, not the producer. The map is
// curated per region word in web/data/oilRegions.json.
//
// The same curated file carries the extension rows for the producer nations the archive's 38-row
// table has no row for: ids 38+, named exactly as the oil list prints them, never folded into a
// neighbour (Russia is not USSR, UK/Norway is not UK - PM 10938). `countryExtension()` is read by
// countries.mjs after the bake, so ids 0-37 keep the archive's own names and order.
//
// A well whose region word is unknown keeps null: callers say "that nation" rather than invent one.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(here, "..", "..");
const bundledFile = path.join(projectDir, "web", "data", "oilRegions.json");

const EMPTY_EXTENSION = Object.freeze({ names: [], overrides: {} });

let cached = null;
let cachedExtension = null;

function readCurated() {
  if (cached) return cached;
  if (!existsSync(bundledFile)) {
    cached = {};
    return cached;
  }
  try {
    const curated = JSON.parse(readFileSync(bundledFile, "utf8"));
    cached = curated && typeof curated === "object" ? curated : {};
  } catch {
    cached = {};
  }
  return cached;
}

// region word -> country_id, or null when the file is missing or the word is not mapped.
export function oilRegions() {
  const regions = readCurated().regions;
  return regions && typeof regions === "object" ? regions : {};
}

// The extension rows: `names` are appended after the bake at ids 38+, `overrides` replace a baked
// id's name in place (the seam PB-382 uses for "USSR ter").
export function countryExtension() {
  if (cachedExtension) return cachedExtension;
  const extension = readCurated().extension;
  if (!extension || typeof extension !== "object") {
    cachedExtension = EMPTY_EXTENSION;
    return cachedExtension;
  }
  cachedExtension = {
    names: Array.isArray(extension.names) ? extension.names.filter((name) => typeof name === "string" && name) : [],
    overrides: extension.overrides && typeof extension.overrides === "object" ? extension.overrides : {},
  };
  return cachedExtension;
}

export function oilCountryId(region) {
  if (typeof region !== "string") return null;
  const key = region.trim();
  if (!key) return null;
  const id = oilRegions()[key];
  return Number.isInteger(id) ? id : null;
}
