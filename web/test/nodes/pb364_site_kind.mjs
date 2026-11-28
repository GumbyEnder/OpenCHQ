// Node test: PB-364 - a site is named by its SUBTYPE, not by the asset list's word.
//
// An inspected base read "city" (Sevastopol, id 21, subtype 3 at 1942 and 1986) and /api/board
// carried no subtype at all, so the page had nothing to label from but `kind`. The manual names
// bases separately from cities (technical supplement map text, p.6) and says only cities produce
// income (p.27), and the original's inspect wording for a base is UNVERIFIED (a DOSBox check is
// owed) - so this is a port decision that uses the manual's terms, not a claim about the 1990
// screen.
//
// Four arms:
//   1. the reader: sitetype.siteKindOf maps the subtype the purse reads (payingBucket for 4/1/2,
//      then 3 -> base, 5 -> oil), and it agrees with siteTypeOf on every subtype 0-5;
//   2. the wire: /api/board's sites carry `siteKind` resolved through the era join a match uses -
//      Sevastopol is "base" at 1942 and 1986 while `kind` still says "city" (the disagreement the
//      fix exists for), and Leningrad (id 3) is "city";
//   3. the surfaces: the room record openMatch builds carries `siteKind`, the inspect sentence
//      reads it ("Sevastopol - base, ..."), a capture line for an unnamed type-3 site says "base"
//      even though its `kind` is "city", and a room saved BEFORE the field existed still reloads
//      labelled;
//   4. the map: the payload's cells/paint/counts are byte-identical across eras and the site rows
//      differ only in the label field, so the render cannot have moved.
import { createHash } from "node:crypto";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { siteKindOf, siteTypeOf } from "../../server/sitetype.mjs";
import { openMatch } from "../../server/match.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { logLines } from "../../server/log.mjs";
import { siteInspectText } from "../../public/command.mjs";

export const name = "pb364_site_kind";

function fail(message) {
  throw new Error("node test pb364_site_kind: " + message);
}

function eq(actual, expected, label) {
  if (actual !== expected) fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

function has(text, needle, label) {
  if (!String(text).includes(needle)) fail(label + ": " + JSON.stringify(text) + " does not contain " + JSON.stringify(needle));
}

function digest(value) {
  return createHash("md5").update(JSON.stringify(value)).digest("hex");
}

export function run(ctx) {
  // ---- 1. the reader ---------------------------------------------------------------------
  const byType = { 0: "", 1: "capital", 2: "capital", 3: "base", 4: "city", 5: "oil" };
  for (const [raw, word] of Object.entries(byType)) {
    const type = Number(raw);
    eq(siteTypeOf({ type }), type, "siteTypeOf reads subtype " + raw);
    eq(siteKindOf({ type }), word, "siteKindOf maps subtype " + raw);
  }
  // A site with no subtype falls back to its kind, exactly as every other rule does (a board built
  // by hand), and a dock/well carries no kind word at all.
  eq(siteKindOf({ kind: "city" }), "city", "no subtype, kind city");
  eq(siteKindOf({ kind: "base" }), "base", "no subtype, kind base");
  eq(siteKindOf({ kind: "dock" }), "", "a dock is not one of the four");
  eq(siteKindOf(null), "", "no site");

  // ---- 2. the wire -----------------------------------------------------------------------
  const payload1942 = boardPayload(process.env, "1942");
  const payload1986 = boardPayload(process.env, "1986");
  if (!Array.isArray(payload1942.sites) || !payload1942.sites.length) ctx.skip("no board data root");
  const find = (payload, id) => payload.sites.find((site) => Number(site.id) === id) || null;
  const sev42 = find(payload1942, 21);
  const len42 = find(payload1942, 3);
  if (!sev42 || !len42) ctx.skip("this board has no Sevastopol/Leningrad rows");
  eq(sev42.kind, "city", "precondition: the asset list still calls Sevastopol a city");
  eq(sev42.siteKind, "base", "1942 Sevastopol (id 21, subtype 3) is a base on the wire");
  eq(len42.siteKind, "city", "1942 Leningrad (id 3, subtype 4) is a city on the wire");
  eq(find(payload1986, 21).siteKind, "base", "1986 Sevastopol is a base on the wire too");
  // The four words the payload may carry, and nothing invented.
  const words = new Set(payload1942.sites.map((site) => site.siteKind));
  for (const word of words) {
    if (!["", "capital", "city", "base", "oil"].includes(word)) fail("unexpected siteKind " + JSON.stringify(word));
  }

  // ---- 3. the surfaces -------------------------------------------------------------------
  const rows = matchSites("1942");
  const room = openMatch("1942", rows, {});
  const roomSev = room.sites.find((site) => Number(site.id) === 21);
  const roomLen = room.sites.find((site) => Number(site.id) === 3);
  eq(roomSev.siteKind, "base", "the room record carries Sevastopol's label");
  eq(roomSev.type, 3, "the room record still carries the subtype beside it");
  eq(roomLen.siteKind, "city", "the room record carries Leningrad's label");
  has(siteInspectText(roomSev, 0), "Sevastopol — base,", "inspect sentence for Sevastopol");
  has(siteInspectText(roomLen, 0), "Leningrad — city,", "inspect sentence for Leningrad");
  // The asset list's word alone can no longer produce a label: the same record without the served
  // field but with the subtype still reads the subtype (fixture path), and with neither it keeps
  // the old word (a pre-PB-364 host).
  has(siteInspectText({ name: "X", kind: "city", type: 3, owner: "red" }, 0), "X — base, red.",
    "subtype alone labels the site, whatever the asset list says");
  has(siteInspectText({ name: "X", kind: "city", type: 3, owner: "red" }, 0), "Ready.",
    "a base carries a production timer (ready when the server wrote no round)");
  if (siteInspectText({ name: "X", kind: "city", type: 3 }, 0).includes("No production timer")) {
    fail("a type-3 base must not read as taking no timer");
  }
  has(siteInspectText({ name: "Y", kind: "city" }, 0), "Y — city,", "no subtype keeps the asset word");
  has(siteInspectText({ name: "Z", kind: "facility", type: 5, owner: "blue" }, 0), "Z — oil field, blue. No production timer.",
    "a type-5 field takes no timer");

  // The capture line: an unnamed type-3 base must not be called a city. The room record is the one
  // the log reads, so blank the name and keep the asset list's disagreeing word on purpose.
  const unnamed = { ...roomSev, name: "" };
  const captureMatch = { ...room, sites: room.sites.map((site) => (Number(site.id) === 21 ? unnamed : site)) };
  const line = logLines(captureMatch, "blue", [{ type: "capture", site: 21, name: "", kind: "city", side: "blue", from: "red" }], 1)
    .map((entry) => entry.text)
    .join(" | ");
  has(line, "base", "a capture line names the subtype");
  if (/a city|\bcity\b/.test(line)) fail("the capture line for a type-3 base still says city: " + JSON.stringify(line));

  // A row that is saved and rebuilt keeps the label: rooms.siteStatics is a field-by-field map, so a
  // field missing from it is a field a resumed room does not have (PB-120/PB-124).
  const loaded = unpackMatch(packMatch(room));
  const loadedSev = loaded.sites.find((site) => Number(site.id) === 21);
  eq(loadedSev && loadedSev.siteKind, "base", "a packed-and-rebuilt room keeps Sevastopol's label");

  // And a room saved BEFORE this change - its site records carry no `siteKind` at all - must come
  // back labelled. Strip the field from the room's own records first, then pack/unpack: the label
  // can only come from siteStatics, which is exactly the map a pre-PB-364 save leaned on for
  // `type`. (added at frodo's request, room 10755 s2.)
  const pre364 = {
    ...room,
    sites: room.sites.map((site) => {
      const copy = { ...site };
      delete copy.siteKind;
      return copy;
    }),
  };
  eq(pre364.sites.find((site) => Number(site.id) === 21).siteKind, undefined,
    "precondition: the pre-364 row carries no label");
  const reloaded = unpackMatch(packMatch(pre364));
  const reloadedSev = reloaded.sites.find((site) => Number(site.id) === 21);
  eq(reloadedSev && reloadedSev.siteKind, "base", "a pre-364 save reloads Sevastopol as a base");
  eq(reloadedSev && reloadedSev.type, 3, "a pre-364 save reloads the subtype beside the label");
  has(siteInspectText(reloadedSev, 0), "Sevastopol — base,", "a pre-364 save's inspect sentence reads base");

  // ---- 4. the map ------------------------------------------------------------------------
  eq(digest(payload1942.cells), digest(payload1986.cells), "the terrain cells are era-independent and untouched");
  eq(digest(payload1942.paint), digest(payload1986.paint), "the paint layer is untouched");
  eq(digest(payload1942.counts), digest(payload1986.counts), "the site counts are untouched");
  // Same rows, same order, and NOTHING but the label field differs.
  eq(payload1942.sites.length, payload1986.sites.length, "same site count");
  for (let i = 0; i < payload1942.sites.length; i++) {
    const a = payload1942.sites[i];
    const b = payload1986.sites[i];
    const stripped = (site) => {
      const copy = { ...site };
      delete copy.siteKind;
      return copy;
    };
    eq(digest(stripped(a)), digest(stripped(b)), "site row " + a.id + " is identical apart from the label");
  }
}
