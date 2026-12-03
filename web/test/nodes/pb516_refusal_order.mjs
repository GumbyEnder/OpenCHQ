// Node test: PB-516 - the missile refusals are the exe's ORDER: home country, then shield, then lead.
//
// The archive's id-8 arm (FUN_2dfc_0d6e, decompiled.c 25330-25346) tests the target cell's home
// country (catalogue 0xDB) first, then the capital shield (0xDC), then the per-side launch count
// (0x146e). The port graded the lead first (late.useTool) and the shield before home
// (nukestrike.nukeTarget), so a seat with its lead used up, aiming at its own capital, read
// "3 more launches than the other side are already away" - a true sentence about a different rule,
// and one the archive never prints for that aim.
//
// Arms (each failure names its own letter):
//   (a) home + shield + lead all true -> the 0xDB sentence, and nothing is spent.
//   (b) shield + lead (the enemy capital, so not home ground) -> the 0xDC sentence, nothing spent.
//   (c) the lead alone, on a cell that is neither home nor shielded -> the lead sentence, nothing
//       spent (the reorder dropped no refusal).
//   (d) neither: a legal cell still resolves through nukeTarget and nukeStatus still allows it.
//
// Mutant battery: web/test/mutants/pb516_order_mutants.py
//   (M-1 puts the lead check back above the aim -> reds a + b; M-2 puts the shield back above home
//   -> reds a).
import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { launchEdge, nukeStatus, useTool } from "../../server/late.mjs";
import { nukeState } from "../../server/nukes.mjs";
import {
  CAPITAL_SHIELD_TEXT, NUKE_HOME_COUNTRY, nukeTarget, resolvedCapitals, shieldedCapital,
} from "../../server/nukestrike.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb516_refusal_order";

function fail(message) {
  throw new Error("pb516: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) fail("(" + label + ") expected " + e + ", got " + a);
}

// The lead the shipped config refuses at (late.launchLead): three more launches than the opponent.
const LEAD = 3;

function fixture(edge = 0) {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  if (edge > 0) match.late = { launched: { blue: { fired: edge }, red: { fired: 0 } } };
  return { match, payload };
}

// Everything a refused launch must leave untouched: both purses, the fired counter, the detonation
// count. Read through the same accessors the product uses so a renamed field reds here instead of
// silently reporting "no change" from a stale key.
function snapshot(match) {
  const late = (match.late && match.late.launched) || {};
  return {
    blue: Number(match.sides.blue.cash),
    red: Number(match.sides.red.cash),
    fired: Number((late.blue && late.blue.fired) || 0),
    edge: launchEdge(match, "blue"),
    detonated: Number((nukeState(match) || {}).detonated || 0),
  };
}

// A cell that is neither the firer's home ground nor inside any capital's five tiles. Scanned, not
// hard-coded: the era's capitals come from the same resolved set the rule reads.
function legalCell(match) {
  for (let y = 3; y < 133; y += 1) {
    for (let x = 3; x < 317; x += 1) {
      const cell = { x, y };
      if (shieldedCapital(match, cell)) continue;
      if (nukeTarget(match, "blue", cell).ok) return cell;
    }
  }
  return null;
}

export async function run() {
  // The shipped config arms the nuke; every arm below would be vacuous otherwise.
  assertShippedNukesArmed();

  const caps = resolvedCapitals(fixture().match);
  const blueCap = (caps.list || []).find((entry) => entry.side === "blue");
  const redCap = (caps.list || []).find((entry) => entry.side === "red");
  must("a", caps.declared && caps.complete && Boolean(blueCap) && Boolean(redCap),
    "the 1986 capital set did not resolve, so the pairs cannot be built");

  // --- (a) home country + shield + lead: the home sentence wins, nothing spent ------------------
  {
    const { match } = fixture(LEAD);
    // The firer's own capital is home ground AND inside its own shield (PB-514: no owner test).
    const cell = { x: blueCap.x, y: blueCap.y };
    must("a", shieldedCapital(match, cell) !== null, "the firer's own capital is not shielded");
    eq("a", nukeTarget(match, "blue", cell).error ?? null, NUKE_HOME_COUNTRY);
    eq("a", nukeStatus(match, "blue").allowed, false);
    const before = snapshot(match);
    const refused = useTool(match, "blue", "nuke", cell);
    eq("a", refused.error, NUKE_HOME_COUNTRY);
    eq("a", snapshot(match), before);
  }

  // --- (b) shield + lead, not home: the shield sentence, nothing spent --------------------------
  {
    const { match } = fixture(LEAD);
    const cell = { x: redCap.x, y: redCap.y };
    must("b", shieldedCapital(match, cell) !== null, "the enemy capital is not shielded");
    eq("b", nukeTarget(match, "blue", cell).error ?? null, CAPITAL_SHIELD_TEXT);
    eq("b", nukeStatus(match, "blue").allowed, false);
    const before = snapshot(match);
    const refused = useTool(match, "blue", "nuke", cell);
    eq("b", refused.error, CAPITAL_SHIELD_TEXT);
    eq("b", snapshot(match), before);
  }

  // --- (c) the lead alone: still refused, with the lead's own sentence -------------------------
  {
    const { match } = fixture(LEAD);
    const cell = legalCell(match);
    must("c", Boolean(cell), "no legal cell outside the shields was found");
    eq("c", nukeTarget(match, "blue", cell).ok ?? false, true);
    eq("c", nukeStatus(match, "blue").allowed, false);
    const before = snapshot(match);
    const refused = useTool(match, "blue", "nuke", cell);
    must("c", /more launches than the other side are already away/.test(String(refused.error || "")),
      "the lead refusal lost its sentence: " + JSON.stringify(refused.error));
    eq("c", snapshot(match), before);
  }

  // --- (d) neither: the aim still resolves and the lead still allows ---------------------------
  {
    const { match } = fixture(0);
    const cell = legalCell(match);
    must("d", Boolean(cell), "no legal cell outside the shields was found");
    eq("d", nukeTarget(match, "blue", cell).ok ?? false, true);
    eq("d", nukeStatus(match, "blue").allowed, true);
  }

  console.log("pb516_refusal_order ok: home+shield+lead reads the home sentence, shield+lead reads the "
    + "shield sentence, the lead alone still reads its own, nothing spent on any refusal");
}
