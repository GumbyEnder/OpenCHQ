// PB-555 step 2 - the loyalty sweep as the archive's country pass runs it.
//
// What breaks if this node is removed: the sweep goes back to one global magnitude (nukes.attitudeShift)
// applied to the countries the blast happened to touch, with the halving reference read off each
// country's OWN attitude. That is the pre-s2 port. The card (Dev Tasks/PB-555 loyalty sweep - what the
// export shows 2026-12-03.md) orders 4, 5, 6 and the belligerent skip encoded now, and leaves the draw
// (`d7e[i] < local_a`) and the ladder bits UNVERIFIED - this node pins only the encoded half.
//
// Arms:
//   (a-weights)  the per-country nibble 0x13be[i] & 0xf is the magnitude, measured for 1986; a
//                weight-0 country does not move; every country with a weight moves once.
//   (b-bias)     the halving reference is |attitude[slot & 0x3f]|, NOT the country's own attitude:
//                a weight-2 country at its own attitude 2 with a 0 bias moves -2 (the witness's
//                country 2), and only a bias >= the weight halves it.
//   (c-alias)    slots 38..63 read the boom_x byte window at DS:0x140a: slot 38 is the low byte of
//                the first detonation's packed cell (the aim's x, signed like the archive's CBW),
//                slot 40 is the second word, slot 60 is past what the recorder wrote and is
//                UNVERIFIED rather than zero.
//   (c-freeze)   the recorder appends: a second detonation does not move boom_x[0].
//   (d-skip)     the two belligerents are skipped (1eb5:126f); an unresolvable pair is logged, never
//                silently swept.
//   (e-unverified) a 5x5 window with no site reuses the last slot the match looked up and marks the
//                read UNVERIFIED (PM 12927 §2: log, never silently zero).
//   (f-wiring)   through useTool: the launch event carries scope roster / weights measured, the
//                belligerents are absent from the moved rows, and the ledger holds exactly them.
//   (g-source)   the config publishes the measured table and names where it came from.
//   (h-codec)    the report AND the launch event state what the sweep does not encode: the moved
//                count is fixed at 21 of 36 (no draw), the exe's `d7e[i] < local_a` draw and its
//                20 x popcount ladder are "unencoded" / verified false / UNVERIFIED, and an era
//                with no measured table is labelled weights:"fallback" (PM 13054).

import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { useTool } from "../../server/late.mjs";
import {
  attitudeOf, attitudeWeights, boomByte, recordBoom, shiftAttitude, sweepBias, sweepLoyalty,
  sweepSlot, SWEEP_ROSTER,
} from "../../server/aftermath.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb555_loyalty_sweep";

const WEIGHTS_1986 = [13, 7, 2, 1, 1, 1, 1, 2, 1, 1, 1, 1, 3, 1, 4, 0, 1, 1, 0, 1, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];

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

function need(ok, arm, what) {
  must(ok, "(" + arm + ") " + what);
}

// A match with no board dependency: 40 site rows, the two capitals at indices 0 and 1, and the
// alias site at index 38 - the slot the six-bit mask reads as the boom_x byte window. Everything
// the sweep needs (capitals, home countries, the site table) resolves off these rows.
function synthetic({ attitude = {}, boomX = null } = {}) {
  const sites = [];
  for (let i = 2; i < 40; i += 1) {
    sites.push({
      id: 5000 + i, name: "site " + i, x: 300, y: 130, kind: "city", country_id: 20, owner: null,
    });
  }
  sites[0] = { id: 5000, name: "Blue home", x: 10, y: 10, kind: "city", country_id: 0, owner: "blue" };
  sites[1] = { id: 5001, name: "Red home", x: 20, y: 20, kind: "city", country_id: 1, owner: "red" };
  sites[38] = { id: 5038, name: "Alias", x: 50, y: 50, kind: "city", country_id: 20, owner: null };
  const match = {
    era: "1986",
    round: 1,
    clock: "running",
    over: false,
    sides: { blue: { cash: 0 }, red: { cash: 0 } },
    sites,
    pieces: [],
    satellites: [],
    attitude: { ...attitude },
    capitalSet: {
      list: [
        { side: "blue", siteId: 5000, x: 10, y: 10, name: "Blue home" },
        { side: "red", siteId: 5001, x: 20, y: 20, name: "Red home" },
      ],
      missing: [],
    },
    capitals: { blue: { x: 10, y: 10 }, red: { x: 20, y: 20 } },
    nukes: {},
  };
  if (Array.isArray(boomX)) match.nukes.boomX = boomX.slice();
  return match;
}

function movedMap(report) {
  const out = {};
  for (const row of report.moved) out[row.country] = row;
  return out;
}

export async function run(ctx) {
  assertShippedNukesArmed();

  // --- (g-source). the measured table and where it came from ---------------------------------
  {
    eq("(g-source) the 1986 table is the measured one", attitudeWeights("1986"), WEIGHTS_1986);
    eq("(g-source) a year with no measured row has no table", attitudeWeights("1942"), null);
    must(/0x13be/.test(String(rules().nukes.attitudeWeightsSource)),
      "(g-source) the weights source must name the nibble it measures");
    must(/witness-s2-2\.log/.test(String(rules().nukes.attitudeWeightsSource)),
      "(g-source) the weights source must name the witness run it was read from");
    must(/UNVERIFIED/.test(String(rules().nukes.attitudeWeightsSource)),
      "(g-source) the weights source must say the read is not a decode");
    must(/0x13e4/.test(String(rules().nukes.sweepBiasSource)),
      "(g-source) the bias source must name the attitude table it indexes");
    must(/0x1472/.test(String(rules().nukes.sweepSkipSource)),
      "(g-source) the skip source must name the belligerent words it ports");
  }

  // --- (d-skip). the two belligerents -----------------------------------------------------------
  {
    const match = synthetic();
    const report = sweepLoyalty(match, { slot: 0 });
    eq("(d-skip) the two seats' home countries are the skipped pair", report.skipped, [0, 1]);
    eq("(d-skip) country 0 (Blue's home) keeps no opinion entry", attitudeOf(match, 0), 0);
    eq("(d-skip) country 1 (Red's home) keeps no opinion entry", attitudeOf(match, 1), 0);
    must(!report.moved.some((row) => row.country === 0 || row.country === 1),
      "(d-skip) a belligerent country was swept");

    const unknown = synthetic();
    unknown.capitalSet = null;
    unknown.capitals = { blue: { x: 1, y: 1 }, red: { x: 2, y: 2 } };
    const loose = sweepLoyalty(unknown, { slot: 0 });
    eq("(d-skip) an unresolvable pair is logged, not guessed away", loose.gap, "belligerent-unresolved");
  }

  // --- (a-weights). the magnitude is the per-country nibble, measured -----------------------------
  {
    const match = synthetic();
    const report = sweepLoyalty(match, { slot: 0 });
    eq("(a-weights) the sweep reads the measured table", report.weights, "measured");
    eq("(a-weights) the bias at slot 0 is country 0's attitude", report.bias.index, 0);
    eq("(a-weights) the bias bytes come from the attitude table here", report.bias.source, "attitude");
    const moved = movedMap(report);
    eq("(a-weights) a weight-2 country moves by 2 (witness country 2)", moved[2].shift, -2);
    eq("(a-weights) a weight-3 country moves by 3 (witness country 12)", moved[12].shift, -3);
    eq("(a-weights) a weight-4 country moves by 4 (witness country 14)", moved[14].shift, -4);
    eq("(a-weights) a weight-1 country moves by 1 (witness: every weight-1 country -1)", moved[3].shift, -1);
    eq("(a-weights) a weight-2 country carries its weight on the row", moved[2].weight, 2);
    eq("(a-weights) a weight-0 country does not move", Object.prototype.hasOwnProperty.call(moved, "15"), false);
    eq("(a-weights) a weight-0 country has no ledger entry", attitudeOf(match, 15), 0);
    const expected = WEIGHTS_1986.filter((weight, country) => weight > 0 && country !== 0 && country !== 1).length;
    eq("(a-weights) one row per weight-bearing country", report.moved.length, expected);
    eq("(a-weights) the roster is 38 countries", SWEEP_ROSTER, 38);
  }

  // --- (h-codec). the report says the count is fixed and names what is not encoded (PM 13054) -----
  {
    const match = synthetic();
    const report = sweepLoyalty(match, { slot: 0 });
    must(report.encode && typeof report.encode === "object", "(h-codec) the report carries no encode block");
    eq("(h-codec) the draw is not encoded", report.encode.draw, "unencoded");
    eq("(h-codec) the ladder is not encoded", report.encode.ladder, "unencoded");
    eq("(h-codec) the codec is marked unverified", report.encode.verified, false);
    eq("(h-codec) 1986 ENTERS a fixed 21 of the 36 non-belligerents", report.encode.fixedMoved, 21);
    eq("(h-codec) the eligible roster is 38 minus the two belligerents", report.encode.eligible, 36);
    must(report.moved.length <= report.encode.fixedMoved,
      "(h-codec) more rows moved than entered the pass: " + report.moved.length);
    must(/21 of 36/.test(String(report.encode.statement)),
      "(h-codec) the statement must name the entering count: " + report.encode.statement);
    must(/ENTERS/.test(String(report.encode.statement)),
      "(h-codec) the statement must say the count enters the pass, not that it moves: "
      + report.encode.statement);
    must(/UNVERIFIED/.test(String((rules().nukes.sweepCodec || {}).statement)),
      "(h-codec) the statement must live in CONFIG, tagged UNVERIFIED (PB-244 forbids the tag in "
      + "server text): " + String((rules().nukes.sweepCodec || {}).statement));
    must(/UNVERIFIED/.test(String(report.encode.statement)),
      "(h-codec) the statement must mark the unencoded half UNVERIFIED: " + report.encode.statement);
    must(/d7e\[i\] < local_a/.test(String(report.encode.statement))
      && /popcount/.test(String(report.encode.statement)),
    "(h-codec) the statement must name the draw and the ladder it does not encode: "
      + report.encode.statement);

    // An era with no measured row: the fallback shift, labelled weights:"fallback", and the whole
    // eligible roster moves because the fallback magnitude is one global constant.
    const old = synthetic();
    old.era = "1942";
    const loose = sweepLoyalty(old, { slot: 0 });
    eq("(h-codec) an unmeasured era is labelled fallback", loose.weights, "fallback");
    eq("(h-codec) the fallback moves the whole eligible roster", loose.encode.fixedMoved, loose.encode.eligible);
    eq("(h-codec) ... which is 36 of 36", loose.encode.fixedMoved, 36);
    must(/weights:"fallback"/.test(String(loose.encode.statement)),
      "(h-codec) the fallback statement must carry the label: " + loose.encode.statement);
    must(/UNVERIFIED/.test(String(loose.encode.statement)),
      "(h-codec) the fallback statement must still mark the unencoded half: " + loose.encode.statement);
  }

  // --- (b-bias). the halving reference is the SLOT's attitude, not this country's own -----------
  {
    // The witness shape: country 2 has weight 2 and its own attitude already 2; the strike's site
    // slot was a country whose attitude is 1 (the archive's number, the deck's own reading).
    const own = synthetic({ attitude: { "2": 2 } });
    const report = sweepLoyalty(own, { slot: 0 });
    eq("(b-bias) a weight-2 country at own attitude 2 with a 0 bias moves -2", movedMap(report)[2].shift, -2);
    eq("(b-bias) the country that stood at 2 lands at 0 by the same -2", attitudeOf(own, 2), 0);

    // Same country, same weight, but the slot's attitude is 4: now 2 <= 4 halves the move.
    const halved = synthetic({ attitude: { "0": 4 } });
    const half = movedMap(sweepLoyalty(halved, { slot: 0 }))[2];
    eq("(b-bias) a weight-2 country with a bias of 4 takes half", half.shift, -1);

    // The arithmetic arm directly: the comparison is on the WEIGHT (base), not on the country's
    // stored attitude. A country at 16 with weight 4 and no bias does NOT halve (the pre-s2 rule
    // read 16 and halved), and a bias of 4 does.
    const match = synthetic({ attitude: { "9": 16 } });
    eq("(b-bias) weight 4 against a 0 bias moves the full 4", shiftAttitude(match, [9], { base: 4, bias: 0 })[0].shift, -4);
    eq("(b-bias) weight 4 against a bias of 4 halves", shiftAttitude(match, [9], { base: 4, bias: 4 })[0].shift, -2);
    const clampMatch = synthetic({ attitude: { "9": -120 } });
    eq("(b-bias) the clamp still holds at -0x7f",
      shiftAttitude(clampMatch, [9], { base: 15, bias: 0 })[0].after, -127);
    // PB-555 s2b rider 3: the nudge gate is d7e[i] & 1, not the country's attitude parity. Same
    // base and bias, two draws: odd nudges a halved-to-zero move to 1, even does not - and an ODD
    // attitude on an even draw no longer moves anything (the retired rule). Tagged (k-nudge): the
    // fact being pinned is rider 3's, and one mutant may not red two arms.
    const oddDraw = { perm: Array.from({ length: 100 }, (_, i) => i), ladder: 100 };
    const evenDraw = { perm: Array.from({ length: 100 }, (_, i) => (i === 9 ? 8 : i)), ladder: 100 };
    eq("(k-nudge) a halved-to-zero move on an odd d7e still moves by 1",
      (shiftAttitude(synthetic(), [9], { base: 1, bias: 1, draw: oddDraw })[0] || {}).shift, -1);
    eq("(k-nudge) ... and on an even d7e it moves nothing, whatever the attitude",
      shiftAttitude(synthetic({ attitude: { "9": 15 } }), [9], { base: 1, bias: 1, draw: evenDraw }).length, 0);
    eq("(k-nudge) with no draw the nudge does not fire at all",
      shiftAttitude(synthetic({ attitude: { "9": 15 } }), [9], { base: 1, bias: 1 }).length, 0);
    eq("(b-bias) no ledger entry for a move that rounds to nothing",
      Object.prototype.hasOwnProperty.call(shiftAttitude(synthetic(), [4], { base: 0, bias: 9 })[0] || {}, "country"), false);
  }

  // --- (c-alias) and (c-freeze). the boom_x byte window -----------------------------------------
  {
    const match = synthetic();
    recordBoom(match, { x: 175, y: 60 });
    recordBoom(match, { x: 30, y: 40 });
    // Freeze first: the recorder appends, so the FIRST word must still read its own cell after a
    // second detonation. (The witness's own byte: 0x140a = 175, read signed -> 0xaf = -81.)
    eq("(c-freeze) the recorder counted both detonations", match.nukes.boomX.length, 2);
    eq("(c-freeze) boom_x[0] is still the first detonation's x", boomByte(match, 0).value, -81);

    const first = sweepBias(match, 38);
    eq("(c-alias) slot 38 reads the boom_x window", first.source, "boom_x");
    eq("(c-alias) slot 38 is the low byte of the first word, signed", first.value, -81);
    eq("(c-alias) slot 39 is the high byte (the aim's y)", sweepBias(match, 39).value, 60);
    eq("(c-alias) byte 1 of the window is the first word's high byte", boomByte(match, 1).value, 60);
    eq("(c-alias) slot 40 is the second word's low byte", sweepBias(match, 40).value, 30);

    const past = sweepBias(match, 60);
    eq("(c-alias) a slot past what the recorder wrote is not a zero", past.value, null);
    eq("(c-alias) ... and it is marked", past.gap, "boom-unwritten");
    eq("(c-alias) the 64..83 fold lands on a country, not the window", sweepBias(match, 64).source, "attitude");
    eq("(c-alias) ... country 0 for slot 64", sweepBias(match, 64).index, 0);
  }

  // --- (e-unverified). no site in the 5x5 window ------------------------------------------------
  {
    const match = synthetic();
    eq("(e-unverified) an empty window reads no slot", sweepSlot(match, { x: 200, y: 100 }), null);
    const first = sweepBias(match, null);
    eq("(e-unverified) the empty-window read is marked", first.gap, "no-site-in-window");
    eq("(e-unverified) with no prior lookup it reads index 0", first.index, 0);

    sweepBias(match, 5);
    const again = sweepBias(match, null);
    eq("(e-unverified) a later empty window reuses the last slot looked up", again.slot, 5);
    eq("(e-unverified) ... and stays marked", again.gap, "no-site-in-window");

    const aim = { x: 50, y: 50 };
    eq("(e-unverified) the 5x5 walk leaves the site's own index as the slot", sweepSlot(match, aim), 38);
    const empty = sweepLoyalty(match, { slot: sweepSlot(synthetic(), { x: 200, y: 100 }) });
    eq("(e-unverified) the sweep carries the mark onto its report", empty.gap, "no-site-in-window");
  }

  // --- (f-wiring). through the shipped command --------------------------------------------------
  {
    let payload = null;
    try {
      payload = boardPayload();
    } catch {
      payload = null;
    }
    if (!payload || !payload.cells) {
      if (typeof ctx.skip === "function") ctx.skip("no extracted board on this host (set OPENCHQ_DATA)");
      console.log("pb555_loyalty_sweep: no board, the wiring arm was skipped");
    } else {
      const sites = payload.sites || [];
      const match = openMatch("1986", sites, { seed: 555 });
      // PB-562: the match now OPENS with a seeded table, so the ledger equality below is against
      // the opening, not against {}.
      const opening = { ...match.attitude };
      match.clock = "running";
      match.round = 4;
      match.over = false;
      match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
      match.pieces = [];
      match.satellites = [];
      // Pick a legal target: a land cell outside Blue's home country and away from both capitals,
      // the pb230/pb233 shape.
      const { cellCountry, blastDist2 } = await import("../../server/nukestrike.mjs");
      const WATER = new Set(["ocean", "docks", "shallows"]);
      const TERRAIN = (await import("../../server/board.mjs")).TERRAIN;
      const capitals = (await import("../../server/nukestrike.mjs")).resolvedCapitals(match).list;
      const homes = (await import("../../server/nukestrike.mjs")).homeCountriesOf(match, "blue") || new Set();
      let target = null;
      for (let y = 3; y < 133 && !target; y += 1) {
        for (let x = 3; x < 317; x += 1) {
          const id = payload.cells[y * 320 + x];
          const terrain = id === undefined || id === null ? null : TERRAIN[Number(id)];
          if (!terrain || WATER.has(terrain)) continue;
          if (capitals.some((cap) => Math.abs(cap.x - x) <= 3 && Math.abs(cap.y - y) <= 3)) continue;
          const here = cellCountry(match, x, y);
          if (!here || here.country === null || homes.has(here.country)) continue;
          target = { x, y };
          break;
        }
      }
      must(Boolean(target), "(f-wiring) no legal target cell on the board");
      const result = useTool(match, "blue", "nuke", target);
      must(!result.error, "(f-wiring) a legal launch was refused: " + result.error);
      const event = (result.events || []).find((row) => row.type === "nuke_attitude");
      must(Boolean(event), "(f-wiring) the launch emitted no nuke_attitude event");
      eq("(f-wiring) the event says the pass is the roster", event.scope, "roster");
      eq("(f-wiring) the event says the weights are measured", event.weights, "measured");
      eq("(f-wiring) the event names the skipped belligerents", event.skipped, [0, 1]);
      must(event.bias && ["attitude", "boom_x"].includes(event.bias.source),
        "(f-wiring) the event does not say where the bias was read: " + JSON.stringify(event.bias));
      eq("(f-wiring) the bias index is the slot masked to six bits", event.bias.index, event.bias.slot & 0x3f);
      must(Number.isFinite(event.bias.value) || event.gap,
        "(f-wiring) a null bias must be carried as gap, not as a zero");
      // PM 13054: the launch event itself states the codec, not just the pure report.
      must(event.encode && typeof event.encode === "object",
        "(h-codec) the launch event carries no encode block");
      eq("(h-codec) the event says the draw is unencoded", event.encode.draw, "unencoded");
      eq("(h-codec) the event says the ladder is unencoded", event.encode.ladder, "unencoded");
      eq("(h-codec) the event's codec is unverified", event.encode.verified, false);
      eq("(h-codec) the event states the fixed count for 1986", event.encode.fixedMoved, 21);
      eq("(h-codec) ... out of the 36 non-belligerents", event.encode.eligible, 36);
      must(/21 of 36/.test(String(event.encode.statement))
        && /UNVERIFIED/.test(String(event.encode.statement)),
      "(h-codec) the event statement must name the entering count and the UNVERIFIED half: "
        + event.encode.statement);
      // PB-562: the ledger starts seeded. Every moved country must carry a row, and every seeded
      // country that did NOT move must still read its opening value.
      const movedCountries = event.moved.map((row) => row.country);
      for (const country of movedCountries) {
        must(Object.prototype.hasOwnProperty.call(match.attitude, String(country)),
          "(f-wiring) a moved country has no ledger row: " + country);
      }
      for (const [country, value] of Object.entries(opening)) {
        if (movedCountries.includes(Number(country))) continue;
        eq("(f-wiring) an unmoved seeded country keeps its opening value: " + country,
          match.attitude[country], value);
      }
      for (const row of event.moved) {
        eq("(f-wiring) country " + row.country + " moved by its measured weight", row.weight, WEIGHTS_1986[row.country]);
      }
      eq("(f-wiring) the recorder wrote the strike's cell", match.nukes.boomX.length, 1);

      // A second strike appends; the first word stays frozen.
      const first = match.nukes.boomX[0];
      const again = useTool(match, "blue", "nuke", target);
      if (!again.error) {
        eq("(f-wiring) the second detonation appended a word", match.nukes.boomX.length, 2);
        eq("(c-freeze) boom_x[0] survives the second strike", match.nukes.boomX[0], first);
      }
    }
  }

  // --- (i-disc) rider 2: the scan is a 21-cell disc, not the 5x5 square --------------------------
  // A (2,2) corner is d2 = 8 and the archive's `FUN_188b_0216(...) < 8` never visits it; it is also
  // the LAST cell a row-major square scan visits, so before this rider the corner site won the slot.
  {
    const match = synthetic();
    match.sites[37] = { id: 5037, name: "Inside", x: 60, y: 62, kind: "city", country_id: 20, owner: null };
    match.sites[39] = { id: 5039, name: "Corner", x: 62, y: 62, kind: "city", country_id: 20, owner: null };
    eq("(i-disc) a d2 = 8 corner is not the slot, the d2 = 4 cell is",
      sweepSlot(match, { x: 60, y: 60 }), 37);
    // The west seam: x0 = 0 with a site at x = 319 is one cell away through the 0xa0 wrap.
    const edge = synthetic();
    edge.sites[36] = { id: 5036, name: "Seam", x: 319, y: 60, kind: "city", country_id: 20, owner: null };
    eq("(i-disc) the X-wrap at 0xa0 finds the seam cell", sweepSlot(edge, { x: 0, y: 60 }), 36);
    // ... and the two west corners (d2 = 8) are still out.
    const corner = synthetic();
    corner.sites[35] = { id: 5035, name: "West corner", x: 318, y: 62, kind: "city", country_id: 20, owner: null };
    eq("(i-disc) a west corner is out even through the wrap", sweepSlot(corner, { x: 0, y: 60 }), null);
  }

  // --- (j-bias) rider 1: the bias is re-read INSIDE the per-country loop -------------------------
  // 12127 sits in the loop body. The slot country (index 5 -> attitude[5]) starts at 0 and moves by
  // its weight 1 to -1; country 6's weight 1 now HALVES to nothing, because |bias| crossed 1.
  {
    const match = synthetic({ attitude: { 5: 0 } });
    match.sites[5] = { id: 5005, name: "Slot", x: 60, y: 60, kind: "city", country_id: 5, owner: null };
    const report = sweepLoyalty(match, { slot: 5 });
    const by = movedMap(report);
    eq("(j-bias) the slot country moves first", [by[5] && by[5].after, by[5] && by[5].shift], [-1, -1]);
    eq("(j-bias) a later weight-1 country halves to 0 against the NEW bias", by[6], undefined);
    eq("(j-bias) ... and its own attitude is untouched", attitudeOf(match, 6), 0);
    eq("(j-bias) the report carries the first read", report.bias.value, 0);
    must(report.biasAfter && report.biasAfter.value === -1,
      "(j-bias) the report must carry the last read when it moved: " + JSON.stringify(report.biasAfter));
    // Control: the same country under the FIRST read would have moved -1.
    const control = shiftAttitude(match, [6], { base: WEIGHTS_1986[6], bias: 0 });
    eq("(j-bias) control: a frozen zero bias moves country 6", control.length, 1);
  }

  // --- (k-nudge) rider 3: the nudge gate is d7e[i] & 1, never attitude parity --------------------
  {
    const match = synthetic();
    match.sites[38] = { id: 5038, name: "Alias", x: 60, y: 60, kind: "city", country_id: 20, owner: null };
    match.nukes.draw = { perm: Array.from({ length: 100 }, (_, i) => i), ladder: 40 };
    const report = sweepLoyalty(match, { slot: 38 });
    const by = movedMap(report);
    eq("(k-nudge) a weight-0 country on an odd d7e moves -1", by[15] && by[15].shift, -1);
    eq("(k-nudge) the report says the draw was supplied", report.encode.draw, "supplied");
    eq("(k-nudge) ... and names the nudge gate", report.encode.nudge, "d7e-parity");
    eq("(k-nudge) ... and counts what the gate moved", report.encode.drawMoved, report.moved.length);
    // The old rule (attitude parity) is gone: an ODD attitude with an EVEN gate must not move.
    const even = synthetic({ attitude: { 15: 1 } });
    even.sites[38] = { id: 5038, name: "Alias", x: 60, y: 60, kind: "city", country_id: 20, owner: null };
    even.nukes.draw = { perm: Array.from({ length: 100 }, (_, i) => (i === 15 ? 14 : i)), ladder: 40 };
    eq("(k-nudge) an odd attitude on an even gate does NOT nudge", movedMap(sweepLoyalty(even, { slot: 38 }))[15], undefined);
    // The selection gate is the draw too: an odd byte ABOVE the ladder is not visited.
    const above = synthetic();
    above.sites[38] = { id: 5038, name: "Alias", x: 60, y: 60, kind: "city", country_id: 20, owner: null };
    above.nukes.draw = { perm: Array.from({ length: 100 }, (_, i) => (i === 15 ? 25 : i)), ladder: 20 };
    eq("(k-nudge) an odd d7e above the ladder is skipped", movedMap(sweepLoyalty(above, { slot: 38 }))[15], undefined);
    // No draw at all: no weight-0 country moves, and the report says why.
    const none = synthetic();
    none.sites[38] = { id: 5038, name: "Alias", x: 60, y: 60, kind: "city", country_id: 20, owner: null };
    const bare = sweepLoyalty(none, { slot: 38 });
    eq("(k-nudge) with no draw a weight-0 country is not selected", movedMap(bare)[15], undefined);
    eq("(k-nudge) ... and the nudge gate is reported unencoded", bare.encode.nudge, "unencoded");
  }
}