// Node test: PB-509 - what a 1986 LAYOUT room's peace is, and whether a real match from one loses it.
//
// The observation that opened this card (game's 12418 s7, repeated by pb304_layouts' own printed
// line): a 1986 layout room at cold war reads peace units 0 / "0:00.0". The card asks whether that is
// a sandbox quirk or a real match starting with no mandatory peace.
//
// It is neither a product bug nor a sandbox rule: the zero is the SUITE's config fixture.
// web/test/run.mjs:344 clears peace.mandatoryUnits for the socket legs ("cannot wait two minutes for
// a war to open", PM 12404 s2(1)), so inside the suite EVERY 1986 match - layout or war - seeds 0.
// Read straight from config/game.json, the shipped seeds are 1986: 7646 and 2023: 19115, and
// mandatoryUnitsFor is the only thing a room's peace is built from (match.mjs:349 openingPeace ->
// peace.mjs mandatoryUnitsForEra). PB-507 grades those numbers on the shipped config
// (pb507_peaceclock) and on a served build (tests/e2e/pb507-peaceclock-live.mjs).
//
// What a layout room is for (PB-304, manual p.16 l.417 / p.37 l.1151-1164): a PREGAME SETUP - one
// human seat, no opponent, held clock, no film, no tools, and no round or peace tick (lobby.mjs:2362
// skips layout rooms). Its match is opened by the same opened("1986", ...) a war uses, so its peace
// carries the same seed; it just never spends it. A real 1986 war started with a saved layout goes
// through startBot -> opened("1986") and then applyLayout, which writes pieces and the purse only -
// so it opens with the config seed too, not 0.
//
// Arms:
//   (a) the shipped config's seeds (7646 / 19115) and the fact that a dealt 1986 match's peace.units
//       IS mandatoryUnitsFor (7646 on a served build, 0 under this suite's fixture).
//   (b) applyLayout (the saved-layout door) does not touch the peace: byte-identical before/after,
//       while the pieces and purse do move.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openMatch } from "../../server/match.mjs";
import { applyLayout } from "../../server/layouts.mjs";
import { mandatoryUnitsFor, peaceOf } from "../../server/peace.mjs";

export const name = "pb509_layout_peace";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error("pb509: " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) fail("(" + label + ") expected " + e + ", got " + a);
}

export async function run(ctx) {
  // ---- (a) the seed comes from config, and the shipped config is not empty -------------------
  const shipped = JSON.parse(readFileSync(path.join(ROOT, "config", "game.json"), "utf8"));
  eq("a", shipped.peace.mandatoryUnits, { "1986": 7646, "2023": 19115 });

  const match = openMatch("1986", undefined, {});
  const peace = peaceOf(match);
  const seed = mandatoryUnitsFor(match);
  eq("a", peace.active, true);
  eq("a", peace.coldWar, true);
  eq("a", peace.units, seed);
  // The suite's fixture is the only reason this reads 0 here; say which of the two worlds this run is
  // in, so a later reader cannot mistake the fixture's zero for the product's.
  console.log("pb509 (a) suite seed=" + seed + " shipped seed=" + shipped.peace.mandatoryUnits["1986"] +
    (seed === 0 ? " (suite fixture cleared the window - run.mjs:344)" : " (shipped config)"));

  // A scenario with no seed has no window at all: 1942 must stay at war, not "0 units of peace".
  eq("a", peaceOf(openMatch("1942", undefined, {})), null);

  // ---- (b) the saved-layout door writes pieces and cash, never the peace ----------------------
  const blue = match.pieces.find((piece) => piece.side === "blue");
  if (!blue) fail("(b) the 1986 board carries no blue piece to lay out");
  const before = JSON.stringify(peaceOf(match));
  const applied = applyLayout(match, "blue", {
    pieces: [{ x: blue.x, y: blue.y, domain: blue.domain, kind: blue.kind, strength: 40 }],
    cash: 12345,
  });
  if (!applied || applied.ok !== true) fail("(b) the layout did not apply: " + JSON.stringify(applied));
  eq("b", applied.count, 1);
  eq("b", JSON.stringify(peaceOf(match)), before);
  eq("b", match.sides.blue.cash, 12345);
  const laid = match.pieces.filter((piece) => piece.side === "blue");
  eq("b", laid.length, 1);
  eq("b", laid[0].strength, 40);
}
