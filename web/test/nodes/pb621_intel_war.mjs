// PB-621: the Intel Scan is accepted in wartime. The exe has no peace gate on it.
//
// The handler: FUN_1eb5_18de @ 1eb5:18de (decompiled.c 12436-12492), event table DS:0x1a68 entry
// 15 (0x0f). Subcode 0 is the scan; it charges price byte 0x2e20 (10 - the 11th price in the
// DS:0x2e16 table, the port's config.prices.intelScan) and prints id 0xe7 to the non-actor. The
// handler reads no peace byte: none of the 27 reads of DS:0xc34e in the export is in it, and
// none is in the tool/purchase paths that queue the event. See docs/re/INTEL_PEACE_GATE.md.
//
// The manual is SILENT on the question: p.31 line 1008 calls the scan a peacetime spy tool whose
// value is "his disposition of troops during war". It describes the tool and its value; it does
// not say whether the button works after peace breaks. So the rule is exe-decided (legal), not
// manual-consistent. PM 13741 recorded that correction; this arm pins the port to it.
//
// Arm a: with peace.active false, useTool(..., "intel") is ACCEPTED, charges exactly
// prices.intelScan once, stamps every enemy piece for the round, and emits intel + intel_seen.
// The same call with peace.active true is the control: identical acceptance and charge.
//
// Report only; no product change.

import { openMatch } from "../../server/match.mjs";
import { priceOf } from "../../server/rules.mjs";
import { peaceActive } from "../../server/peace.mjs";
import { INTEL_NOTE, useTool } from "../../server/late.mjs";

export const name = "pb621_intel_war";

function fail(message) {
  throw new Error("a: " + message);
}
function must(cond, message) {
  if (!cond) fail(message);
}
function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function sub(id, side, x, y) {
  return {
    id, side, domain: "sea", kind: "submarine", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, movedRound: -1,
  };
}

function fixture(peaceOn) {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.round = 19;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "London", x: 80, y: 40, kind: "city", owner: "blue" },
    { id: 12, name: "Kiev", x: 180, y: 22, kind: "city", owner: "red" },
  ];
  // The aid/intel paths read the capital set; this fixture carries no capitals, so it says so
  // instead of inheriting the opening board's misses.
  match.capitalSet = { era: "1986", source: "fixture", list: [], missing: [] };
  match.pieces = [sub("blue:sub", "blue", 0, 15), sub("red:sub", "red", 200, 100)];
  match.peace = { active: peaceOn, since: 1000, units: 0 };
  return match;
}

function oneCall(peaceOn, label) {
  const match = fixture(peaceOn);
  eq(peaceActive(match), peaceOn, label + ": the fixture's peace flag");
  const price = priceOf("intelScan");
  must(Number.isFinite(price) && price > 0, label + ": prices.intelScan is not a positive price");
  const before = match.sides.blue.cash;

  const result = useTool(match, "blue", "intel");
  must(!result.error, label + ": the Intel Scan was refused: " + result.error);
  eq(match.sides.blue.cash, before - price, label + ": the scan charged something other than prices.intelScan");

  const intel = (result.events || []).find((event) => event.type === "intel");
  must(Boolean(intel), label + ": no intel event: " + JSON.stringify(result.events));
  eq([intel.side, Number(intel.round), Number(intel.cost)], ["blue", 19, price], label + ": intel event");
  must(String(intel.note).startsWith(INTEL_NOTE), label + ": the intel note lost its copy: " + intel.note);
  must((result.events || []).some((event) => event.type === "intel_seen" && event.side === "red"),
    label + ": the opponent was not told about the scan");

  const shown = match.pieces.filter((piece) => piece.side === "red");
  eq(shown.map((piece) => [Number(piece.revealedRound), piece.revealedBy]).sort(), [[19, "intel"]],
    label + ": the enemy pieces were not stamped by this scan");
}

export async function run() {
  // a: wartime (peace.active false) - the case the live room showed at r19 on 2026-11-29.
  oneCall(false, "a war");
  // The control: the same call while the peace window is up behaves identically, because the exe
  // handler never reads 0xc34e. A future peace gate would fail one of these two rows.
  oneCall(true, "a peace control");
}
