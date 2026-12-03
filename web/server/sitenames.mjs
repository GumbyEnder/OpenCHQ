// Server-side name facts for the CONCEALED era's generated board (PB-503).
//
// The exe names a site by its ID, not by where it rolls: catalogue token 0x02e + id (decompiled.c
// 17240, `(param_1 + 0x2e) << 8`), read through the word table at DS:0x5052 by FUN_259b_00be /
// FUN_259b_00f8 (decompiled.c:18427). The 64 strings themselves are the NUL-terminated table at
// file offset 0x36CB0 of CHQ_unpacked.EXE (DS:0x4400 = 0x3600 + (0x2f2b<<4) + 0x4400, the mapping
// docs/re/DISPOSITIONS.md records). Measured twice: the byte range below, and the tooltip captures
// in docs/re/era-captures where id 10 London, 38 St Louis, 49 Houston and 62 Washington print the
// same names on two launches with different coordinates.
//
// The table is shipped here as DATA because the public host has no extract. It is NOT copied from
// world.json: web/test/nodes/pb503_sitenames.mjs re-reads the bytes from the hash-pinned range and
// fails if this list and the exe disagree (or if the exe hash is not the one measured). world.json
// agrees 64/64 today, but it is downstream of tools/extract_all.py and is a COPY, never the source.
//
// The exe's own misspelling "Orland" (id 2) is kept: normalising it to Orlando would be a name the
// 1990 game never prints.
export const EXE_SHA256 = "e8f1fac5a88ffc1a1875fc3b73f8446168f6fb33e9f692c0615520c4aef1e2da";
export const EXE_BYTES = 256848;
export const NAME_TABLE_OFFSET = 0x36cb0; // 0x3600 + (0x2f2b << 4) + 0x4400
export const NAME_TABLE_END = 0x36ee9;    // last NUL + 1: 64 strings, 569 bytes
export const NAME_COUNT = 64;

export const SITE_NAMES = Object.freeze([
  "Archangel", "Reykjavik", "Orland", "Leningrad", "Kamchatskiy", "Gorkiy", "Novosibirsk", "Hamburg",
  "Smolensk", "Birmingham", "London", "Berlin", "Warsaw", "Khabarovsk", "Kiev", "Bonn",
  "Kharkov", "Paris", "Seattle", "Budapest", "Toronto", "Sevastopol", "Vladivostok", "Marseille",
  "Detroit", "Boston", "Rome", "Chicago", "New York", "Madrid", "Istanbul", "Beijing",
  "San Francisco", "Denver", "Seoul", "Tokyo", "Norfolk", "Nagoya", "St Louis", "Yokohama",
  "Hiroshima", "Osaka", "Atlanta", "Hong Kong", "Los Angeles", "Jerusalem", "Shanghai", "Cairo",
  "New Orleans", "Houston", "Bombay", "Havana", "Pearl Harbor", "Mexico City", "Manila", "Cam Ranh",
  "Caracas", "Panama Canal", "Diego Garcia", "Rio de Janeiro", "Johannesburg", "Sydney", "Washington",
  "Moscow",
]);

// Site id -> the name the original prints for it, or null for an id the table does not cover
// (64..83 are the generated era's oil fields: the exe has no name for them, only a sentence).
export function siteNameOf(id) {
  const index = Number(id);
  if (!Number.isInteger(index) || index < 0 || index >= NAME_COUNT) return null;
  return SITE_NAMES[index];
}

// The ids 0..0x3f are cities, 0x40..0x53 are oil fields (054c:16808). One place decides which
// half an id is in, so the naming and the sentence cannot disagree.
export function isOilSiteId(id) {
  const index = Number(id);
  return Number.isInteger(index) && index >= NAME_COUNT;
}

// The exe's oil-field sentence: catalogue token 0x02d, "An oilfield in " at file offset 0x36ca0 -
// immediately before the name table - followed by the country word. No ordinal, no "Oil 1..20" and
// no site_NN: the original prints no number for an oil field (frodo 12368 s1).
//
// A cell the port cannot put a nation under (region 125 is unassigned in every CBR-REGN row and
// holds no named site - measured, see the gate row) drops the preposition rather than invent a
// neighbour: "An oilfield". That is the same rule countries.mjs already states for an unknown id,
// applied to the sentence instead of a lookup.
export const OIL_NOUN = "An oilfield";

export function oilSiteName(country) {
  const name = typeof country === "string" ? country.trim() : "";
  return name ? OIL_NOUN + " in " + name : OIL_NOUN;
}
