// Node test: PB-857 — 1986 Fog of War / Intel Scan reveal & mandatory peace guard (Manual p.31).
//
// PB-924 RE-LAND: this guard was accepted at 662c046 on branch pb857-fog-intel-peace, which sits
// one commit above refs/heads/web (91b5a64) and was NEVER merged into the web lineage. On the
// current base the peacetime-fog payload seam was therefore unguarded; PB-924 re-lands the guard
// verbatim (web/server/view.mjs, late.mjs and peace.mjs are byte-identical between 662c046 and
// af6861fb — verified by md5) and ships the battery PB-857 never did:
// web/test/mutants/pb924_fog_peace_mutants.py.
//
// Manual p.31, the three sentences this file grades:
//   - "during peacetime, the opposing player's troops are 'invisible'" (peace.mjs's own cite,
//     seenReason): an enemy unit is absent from a seat's frame for as long as the cold war holds,
//     even inside that seat's own sight radius, while the seat's own units stay visible;
//   - "A single bar runs across the screen, beneath which all units are revealed — including your
//     opponents'" (p.31 Intel Scan): the scan is the one door that crosses the peace gate, it
//     reveals to the SCANNING seat only while the bar covers the column, and it tells the
//     opponent it was read;
//   - "Peace lasts for a pre-set amount of time ... after that, either player can start the war
//     by pressing Begin Hostilities" (p.31 Duration): Begin Hostilities is refused while the
//     window holds units, and once the window is spent the war transitions cleanly and the
//     peacetime hiding LIFTS.
//
// VERIFY-FIRST (what already guards this ground, and why this file still adds):
//   - pb446_fog grades the WARTIME sight-radius fog on the 1942 board and says so ("no peace");
//     it never reads a peacetime frame, so the peace gate in liveSight/seenReason is unguarded
//     at the payload level;
//   - pb621_intel_war pins scan acceptance, the charge, the stamps and the intel/intel_seen
//     EVENTS under war with a peace control — it never reads the forSeat payload, so the reveal
//     crossing the peace gate on the wire is ungraded;
//   - pb223_intel_concealed grades the pass's LIFETIME (the bar, not the round) and the
//     concealed era's capital gate; it never grades the peacetime absence baseline, the charge,
//     the opponent alert, or that the reveal belongs to the scanning seat alone;
//   - pb245_peace_control owns the refusal SENTENCE, the log/strip/button wiring and the
//     transition at a MANUALLY zeroed window; pb507_peaceclock owns the clock arithmetic (seeds,
//     rate, label, speed-0 wiring). Neither reads the wire before/after the transition, so the
//     armed-window -> stepPeace expiry -> resume -> LIFT chain is unguarded.
// PB-857 adds exactly the unguarded ground: the peacetime invisibility payload, the full
// scan -> reveal transition inside the payload, and the lifting at war.
//
// Arms, one block per acceptance criterion:
//   1. peacetime invisibility: the 1986 cold-war frame hides the enemy tank inside the seat's
//      own sight radius (the id appears nowhere on the wire — subtractive, pb446's rule), the
//      own tank stays visible, and the mirror holds for the red seat;
//   2. Intel Scan: accepted in peacetime, charges exactly priceOf("intelScan"), records the
//      scan on the piece and the server-side pass, tells the opponent (intel_seen), and the
//      revealed tank rides the SCANNING seat's wire only while the bar covers its column —
//      source "intel", nothing riding before the bar arrives, the opponent's fog untouched;
//   3. mandatory peace lock: resume is refused while the window holds units (state untouched,
//      no breaker named), the window then expires through the product's OWN stepPeace beats
//      (never negative), resume transitions cleanly (peace over, brokenBy, peace_broken event),
//      and the peacetime hiding LIFTS: the same enemy tank inside sight rides again as "sight".
//
// The fixture declares its own window (the suite config clears mandatoryUnits for the wartime
// socket legs; pb507 owns the config seeds). The bar geometry comes from scanSpec(320), the
// same measured numbers pb223/t022 read. web/test/mutants/pb924_fog_peace_mutants.py turns this
// guard red with five mutants: the peace-gated sight leak, the old-round stamp, the silenced
// opponent alert, the removed peace-lock refusal, and the un-lifted war sight.

import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { INTEL_NOTE, useTool } from "../../server/late.mjs";
import { priceOf } from "../../server/rules.mjs";
import {
  PEACE_NOT_ELAPSED,
  peaceActive,
  peaceBrokenNote,
  resumeWar,
  stepPeace,
} from "../../server/peace.mjs";
import { scanSpec } from "../../public/scan.mjs";

export const name = "pb857_fog_peace";

const T = 1000000; // a deterministic epoch for the no-bar reads
const BLUE_ID = "blue:home-tank";
const RED_ID = "red:hidden-tank";
const SEED_1986 = 7646; // DS:0x1DDE, config peace.mandatoryUnits["1986"] (PB-507); the fixture arms it

function must(cond, message, fail) {
  if (!cond) fail(message);
}

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function piece(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "tank", x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, movedRound: -1,
  };
}

function ids(view) {
  return (view.pieces || []).map((entry) => entry.id);
}

// The 1986 cold war, armed with its own window: blue's tank at (0,15), red's tank three cells
// away at (3,15) — well inside the tank viewer's sight radius (pb446 pins 26 dist2 for class 0),
// so the peacetime absence can only come from the peace gate, never from distance.
function coldWar1986() {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.round = 5;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.seen = {};
  match.capitals = { blue: { x: 0, y: 15 }, red: { x: 260, y: 123 } };
  match.sites = [{ id: 10, name: "Home", kind: "city", owner: "blue", x: 0, y: 15 }];
  match.pieces = [piece(BLUE_ID, "blue", 0, 15), piece(RED_ID, "red", 3, 15)];
  // The fixture declares its own window, the same way wartime.mjs's atWar declares one spent:
  // the suite config clears mandatoryUnits, and this guard grades the window's BEHAVIOUR, not
  // the config's seeds (pb507 owns those).
  match.peace = {
    active: true, since: 0, units: SEED_1986, tickedAt: 0, by: null, brokenBy: null, coldWar: true,
  };
  return match;
}

export async function run(ctx) {
  const { fail } = ctx;

  // ---- AC1: peacetime enemy invisibility (Manual p.31) -------------------------------
  {
    const match = coldWar1986();
    must(peaceActive(match), "pb857 arm 1: the 1986 fixture must open at peace (the cold war)", fail);
    const view = forSeat(match, "blue", T);
    must(ids(view).includes(BLUE_ID), "pb857 arm 1: own units must stay visible in peacetime", fail);
    must(
      !ids(view).includes(RED_ID),
      "pb857 arm 1: peacetime must hide the enemy tank inside blue's sight radius",
      fail,
    );
    must(
      !JSON.stringify(view).includes(RED_ID),
      "pb857 arm 1: no hidden enemy id (and no count of hidden pieces) may travel on the wire",
      fail,
    );
    const redView = forSeat(match, "red", T);
    must(
      !ids(redView).includes(BLUE_ID),
      "pb857 arm 1: peacetime must hide the enemy tank inside red's sight radius too",
      fail,
    );
    must(ids(redView).includes(RED_ID), "pb857 arm 1: red's own tank must stay visible to red", fail);
  }

  // ---- AC2: Intel Scan reveal & opponent alert (Manual p.31) -------------------------
  {
    const match = coldWar1986();
    const price = priceOf("intelScan");
    must(Number.isFinite(price) && price > 0, "pb857 arm 2: prices.intelScan is not a positive price", fail);
    const before = match.sides.blue.cash;

    const vPre = forSeat(match, "blue", T);
    must(
      !ids(vPre).includes(RED_ID),
      "pb857 arm 2: before the scan, peacetime must still hide the enemy tank",
      fail,
    );

    const result = useTool(match, "blue", "intel");
    must(result && !result.error, "pb857 arm 2: the Intel Scan must be accepted in peacetime: " + JSON.stringify(result && result.error), fail);
    eq(match.sides.blue.cash, before - price, "pb857 arm 2: the scan must charge exactly priceOf(\"intelScan\")", fail);

    const intel = (result.events || []).find((event) => event.type === "intel");
    must(
      intel && intel.side === "blue" && Number(intel.reveals) === 1 && Number(intel.cost) === price,
      "pb857 arm 2: the intel event must record the scan: " + JSON.stringify(result.events),
      fail,
    );
    must(String(intel.note).startsWith(INTEL_NOTE), "pb857 arm 2: the intel note must carry the scan copy", fail);
    const told = (result.events || []).find(
      (event) => event.type === "intel_seen" && event.side === "red" && event.by === "blue",
    );
    must(told, "pb857 arm 2: the opponent must be told an Intel Scan is taking place", fail);

    const stamped = match.pieces.find((p) => p.id === RED_ID);
    eq([Number(stamped.revealedRound), stamped.revealedBy], [match.round, "intel"], "pb857 arm 2: the scan must record itself on the revealed piece", fail);
    must(
      match.scan && match.scan.side === "blue" && Number(match.scan.round) === match.round,
      "pb857 arm 2: the scan must arm the server-side pass",
      fail,
    );

    // The reveal is the bar's (PB-158/PB-223): nothing rides until the column is under the bar,
    // then it rides on the SCANNING seat's wire as "intel" — and on nobody else's.
    const spec = scanSpec(320);
    const startedAt = Number(match.scan.startedAt);
    const vEarly = forSeat(match, "blue", startedAt);
    must(
      !ids(vEarly).includes(RED_ID),
      "pb857 arm 2: the bar has not reached the column yet; nothing may ride yet",
      fail,
    );
    const coverLead = 3 + spec.barCells / 2; // the span's centre over column 3
    const coverNow = startedAt + Math.round((coverLead / spec.cellsPerSecond) * 1000);
    const vCover = forSeat(match, "blue", coverNow);
    const shown = (vCover.pieces || []).find((p) => p.id === RED_ID);
    must(
      shown,
      "pb857 arm 2: the scan must reveal the enemy tank to the scanning seat while the bar covers its column",
      fail,
    );
    eq(shown.source, "intel", "pb857 arm 2: the revealed piece must name its door", fail);
    const vRedCover = forSeat(match, "red", coverNow);
    must(
      !ids(vRedCover).includes(BLUE_ID),
      "pb857 arm 2: the reveal belongs to the scanning seat alone; the opponent keeps its fog",
      fail,
    );
    must(ids(vRedCover).includes(RED_ID), "pb857 arm 2: the opponent still sees its own tank", fail);
  }

  // ---- AC3: mandatory peace lock & the lift at war (Manual p.31-32) ------------------
  {
    const match = coldWar1986();
    const seed = Number(match.peace.units);
    must(seed > 0, "pb857 arm 3: the fixture's window must hold units before the press", fail);

    const refused = resumeWar(match, "blue", match.round);
    must(
      refused && refused.error && refused.error.startsWith(PEACE_NOT_ELAPSED),
      "pb857 arm 3: Begin Hostilities must be refused while the mandatory window holds units: " + JSON.stringify(refused),
      fail,
    );
    eq(refused.remainingUnits, seed, "pb857 arm 3: the refusal must name the units left", fail);
    eq(match.peace.active, true, "pb857 arm 3: a refused press must leave the peace standing", fail);
    eq(match.peace.brokenBy, null, "pb857 arm 3: a refused press must name no breaker", fail);
    eq(Number(match.peace.units), seed, "pb857 arm 3: a refused press must spend no window", fail);

    // Spend the window through the product's OWN beat, the way the lobby does: the first beat
    // stamps the clock and spends nothing, then each 2 s beat spends unitsPerSecond x 2.
    let t = T;
    stepPeace(match, t, true);
    let beats = 0;
    while (Number(match.peace.units) > 0 && beats < 400) {
      t += 2000;
      stepPeace(match, t, true);
      beats += 1;
    }
    eq(Number(match.peace.units), 0, "pb857 arm 3: the window must land on exactly zero, never negative", fail);
    must(beats > 0 && beats < 400, "pb857 arm 3: the window must expire on the beat path", fail);
    eq(match.peace.active, true, "pb857 arm 3: an expired window is still peace until Begin Hostilities", fail);

    const resumed = resumeWar(match, "blue", match.round);
    must(
      resumed && resumed.ok === true,
      "pb857 arm 3: once the window is spent, Begin Hostilities must transition cleanly to war: " + JSON.stringify(resumed),
      fail,
    );
    eq([match.peace.active, match.peace.brokenBy], [false, "blue"], "pb857 arm 3: the war transition must end the peace and name the breaker", fail);
    const broken = (resumed.events || [])[0];
    must(
      broken && broken.type === "peace_broken" && broken.note === peaceBrokenNote("blue"),
      "pb857 arm 3: the transition must carry the peace-broken event",
      fail,
    );

    // The lift: peacetime hiding is gone, and the enemy inside sight rides again as ordinary
    // sight — the same tank arm 1 hid, now on the wire.
    const vWar = forSeat(match, "blue", t);
    const shown = (vWar.pieces || []).find((p) => p.id === RED_ID);
    must(
      shown,
      "pb857 arm 3: peacetime hiding must lift at war; the enemy tank inside sight must ride again",
      fail,
    );
    eq(shown.source, "sight", "pb857 arm 3: the lifted piece must come through ordinary sight", fail);
    const vRedWar = forSeat(match, "red", t);
    must(ids(vRedWar).includes(BLUE_ID), "pb857 arm 3: at war red sees blue's tank again too", fail);
  }
}
