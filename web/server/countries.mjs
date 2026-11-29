// The nation a `country_id` names, read from the archive's own country list, then the curated
// extension that adds the producer nations the archive had no row for.
//
// `countries[]` in the extract's game_meta.json is ordered by country_id (12 = China, 0 = USA), so
// the name is looked up, never inferred from where the cities happen to sit. The public host has no
// extract, so the list ships as web/data/countries.json, baked by tools/bake_countries.mjs.
//
// PB-385 (PM 10938/10944): the bake stays untouched - ids 0-37 keep the archive's order and names.
// A producer word the archive table lacks (Romania, Azerbaijan, Russia, Ecuador, UK/Norway, UAE,
// Qatar, Algeria, Angola, Indonesia/Malaysia) gets its own row at ids 38+ from the curated file
// web/data/oilRegions.json, which is read here AFTER the bake. `overrides` in that same file is the
// seam PB-382 uses to fix a baked name (id 34 "USSR ter") without editing the bake.
//
// A city with no country_id, or an id past the end of both lists, has NO name: callers say "that
// nation" rather than invent one.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { countryExtension } from "./oilfields.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(here, "..", "..");
const bundledFile = path.join(projectDir, "web", "data", "countries.json");

let cached = null;

// The bake alone, in archive order. Exported so a pin can prove the bake was not rewritten.
export function bakedCountries() {
  if (!existsSync(bundledFile)) return [];
  try {
    const baked = JSON.parse(readFileSync(bundledFile, "utf8"));
    return Array.isArray(baked && baked.countries) ? baked.countries.slice() : [];
  } catch {
    return [];
  }
}

export function countries() {
  if (cached) return cached;
  const list = bakedCountries();
  const extension = countryExtension();
  for (const [id, name] of Object.entries(extension.overrides || {})) {
    const index = Number(id);
    if (Number.isInteger(index) && index >= 0 && typeof name === "string" && name) list[index] = name;
  }
  for (const name of extension.names || []) {
    if (typeof name === "string" && name) list.push(name);
  }
  cached = list;
  return list;
}

export function countryName(id) {
  const index = Number(id);
  if (id === null || id === undefined || !Number.isInteger(index)) return null;
  const name = countries()[index];
  return typeof name === "string" && name ? name : null;
}
