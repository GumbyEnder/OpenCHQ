// PB-1012: the AI aircraft purchase gate characterization guard. PURE - it declares neither
// requiresWire nor requiresCtx - and it grades the remake's CURRENT armyAirBuy gate
// (seatAirBuyGate, web/server/bot.mjs:1135-1175 at base 0ea2de1) on hand-built matches:
// no board, no opened match, no tick, no clock, no RNG. Same fixture in, same verdict out.
//
// This is REMAKE CHARACTERIZATION, not fidelity. The gate's shape comes from the PB-791
// reading of the exe (3370 ratio, 3379 era-0 fence, 3381 price row, 1008 contact mass), but
// Q88.1-Q88.3 are open and nothing in this file asserts what the original executable does.
// pb791_ai_aircraft_buy.mjs stays the behavioural pin (real board, real purchase, exe-derived
// absolutes like the 20-billion price byte); this pin is the pure edge characterization that
// reddens the moment any gate branch moves, so a future card cannot silently change what the
// AI buys and when.
//
// The gate as coded, in evaluation order (bot.mjs:1135-1175):
//   1. no-seat door        : !match || !SIDES.has(side)                -> "no seat"
//   2. no-air fixture door : isNoAirMatch(match) (PB-788 WeakSet mark) -> counts all 0
//   3. era fence           : era === "1918"                            -> :3379 `0x19e != 0`
//   4. air ratio           : floor((land + sea) / 5) <= air            -> :3370
//   5. contact latch       : era "9999" needs mass > 0x14 OR a sighting (516/821/1008)
//   6. cash                : cash < priceOf("aircraft")                -> 3381 `0x2e16` row
//
// Arms (the battery grades the exact set, joined with " | "):
//   A  the air-ratio edge, both sides, plus floor() and the sea term of the denominator
//   B  the cash edge, both sides, plus the zero and the missing-seat-record (NaN) refusals
//   C  the era edge: the 1918 fence, the buyable eras, the 9999 latch (cold/mass/sighting),
//      and the blacklist-not-whitelist shape of the era test
//   D  the two doors and the malformed shapes: no seat, bad side, empty board, no-air mark
//
// Mutant map (pb1012_aircraft_buy_gate_characterization_mutants.py, all anchors unique at
// 0ea2de1): M-1 sea-term-drop{A} M-2 ratio-comparison-flip{A,D} M-3 floor-to-ceil{A}
// M-4 cash-comparison-flip{B} M-5 nan-guard-drop{B} M-6 era-gate-swap{C}
// M-7 mass-threshold-plus-one{C} M-8 sighting-latch-drop{C} M-9 noair-door-disable{D}
// M-10 noseat-door-narrow{D}
import { seatAirBuyGate, markNoAirMatch } from "../../server/bot.mjs";
import { insideSight, priceOf } from "../../server/rules.mjs";

export const name = "pb1012_aircraft_buy_gate_characterization";

function fail(arms, message) {
  arms.push(message);
}

// One synthetic record. layerOf() reads kind: "aircraft" is the air layer; everything else is
// ground, and the gate counts the surface denominator by domain (land / sea), so a cruiser only
// needs domain "sea". Positions are irrelevant to the gate except in arm C's sighting fixture,
// which places its two pieces explicitly.
function piece(side, kind, n, x, y) {
  const domain = kind === "cruiser" ? "sea" : "land";
  return {
    id: `${side}:pb1012:${n}`, side, kind, domain,
    x: x ?? 40 + (n % 20), y: y ?? 20 + (n % 10),
    path: [], pace: 1, strength: 100, maxStrength: 100,
  };
}

// A hand-built match: `air` aircraft, `land` infantry, `sea` cruisers for `side`, optional cash
// seat (cash === null builds the match with NO seat record at all), optional extra pieces.
function synth(era, side, counts, cash, extraPieces = null) {
  const pieces = [];
  let n = 0;
  const add = (kind, count) => {
    for (let i = 0; i < count; i += 1) { n += 1; pieces.push(piece(side, kind, n)); }
  };
  add("aircraft", counts.air ?? 0);
  add("infantry", counts.land ?? 0);
  add("cruiser", counts.sea ?? 0);
  if (extraPieces) pieces.push(...extraPieces);
  const match = { era, pieces, sides: {} };
  if (cash !== null) match.sides[side] = { cash };
  return match;
}

export async function run(_ctx) {
  const arms = [];
  const price = priceOf("aircraft"); // the gate's own price source; the edge is price-relative

  const refuse = (label, gate, want, extra) => {
    if (gate.buy !== false) fail(arms, `${label}: expected refusal, gate bought (share=${gate.share}, air=${gate.air})`);
    for (const [field, want_value] of Object.entries(want)) {
      if (gate[field] !== want_value) fail(arms, `${label}: gate.${field} is ${gate[field]}, characterization wants ${want_value}`);
    }
    if (extra) extra(gate);
  };
  const buys = (label, gate) => {
    if (gate.buy !== true) fail(arms, `${label}: expected a buy, gate refused (${gate.why})`);
    if (gate.price !== price) fail(arms, `${label}: gate.price ${gate.price} != priceOf("aircraft") ${price}`);
  };

  // --- Arm A: the air-ratio edge, both sides, floor(), and the sea term ---------------------
  // surface 29 -> share floor(29/5) = 5: air 5 refuses (5 <= 5), air 4 buys (5 > 4).
  refuse("A1", seatAirBuyGate(synth("1986", "blue", { air: 5, land: 29 }, 100000), "blue"),
    { air: 5, land: 29, sea: 0, surface: 29, share: 5 },
    (g) => { if (!/is not under a fifth of the surface force 29 \(:3370\)/.test(String(g.why))) fail(arms, `A1: refusal does not name the :3370 ratio gate: ${g.why}`); });
  buys("A2", seatAirBuyGate(synth("1986", "blue", { air: 4, land: 29 }, 100000), "blue"));
  // surface 24 -> share 4, NOT 5: the denominator floors. air 4 refuses, air 3 buys.
  refuse("A3", seatAirBuyGate(synth("1986", "blue", { air: 4, land: 24 }, 100000), "blue"),
    { surface: 24, share: 4 });
  buys("A4", seatAirBuyGate(synth("1986", "blue", { air: 3, land: 24 }, 100000), "blue"));
  // Hulls count in the denominator: land 20 + sea 9 is surface 29, the same edge as A1/A2.
  refuse("A5", seatAirBuyGate(synth("1986", "blue", { air: 5, land: 20, sea: 9 }, 100000), "blue"),
    { land: 20, sea: 9, surface: 29, share: 5 });
  buys("A6", seatAirBuyGate(synth("1986", "blue", { air: 4, land: 20, sea: 9 }, 100000), "blue"));

  // --- Arm B: the cash edge, both sides, zero, and the missing seat record ------------------
  refuse("B1", seatAirBuyGate(synth("1986", "blue", { land: 30 }, price - 1), "blue"),
    { surface: 30, share: 6 },
    (g) => { if (!/under the aircraft price \(0x2e16 row 0x5, 3381\)/.test(String(g.why))) fail(arms, `B1: refusal does not name the 3381 price row: ${g.why}`); });
  buys("B2", seatAirBuyGate(synth("1986", "blue", { land: 30 }, price), "blue"));
  refuse("B3", seatAirBuyGate(synth("1986", "blue", { land: 30 }, 0), "blue"), { surface: 30 },
    (g) => { if (!/cash 0 under the aircraft price/.test(String(g.why))) fail(arms, `B3: zero-cash refusal does not name the price row: ${g.why}`); });
  // No seat record at all: cash reads NaN, and the gate refuses rather than buys.
  refuse("B4", seatAirBuyGate(synth("1986", "blue", { land: 30 }, null), "blue"), { surface: 30 },
    (g) => { if (!/cash NaN under the aircraft price/.test(String(g.why))) fail(arms, `B4: missing-seat refusal does not name the price row: ${g.why}`); });

  // --- Arm C: the era edge ------------------------------------------------------------------
  // 1918 refuses however fat the ratio and the cash: the whole arm sits inside `0x19e != 0`.
  refuse("C1", seatAirBuyGate(synth("1918", "blue", { land: 60 }, 100000), "blue"), {},
    (g) => {
      if (!/0x19e != 0/.test(String(g.why)) || !/:3379\)/.test(String(g.why))) fail(arms, `C1: 1918 refusal does not name the :3379 fence: ${g.why}`);
      if (g.share !== undefined) fail(arms, `C1: the era fence must answer before the ratio counts (got share=${g.share})`);
    });
  buys("C2", seatAirBuyGate(synth("1942", "blue", { land: 30 }, 100000), "blue"));
  buys("C3", seatAirBuyGate(synth("2023", "blue", { land: 30 }, 100000), "blue"));
  // Era 9999 starts with the latch CLEAR: 20 own records and no sighting refuse (0xe488).
  refuse("C4", seatAirBuyGate(synth("9999", "blue", { land: 20 }, 100000), "blue"),
    { surface: 20, share: 4 },
    (g) => { if (!/0xe488/.test(String(g.why))) fail(arms, `C4: cold-9999 refusal does not name the latch: ${g.why}`); });
  // More than 0x14 (20) own records earns the latch: 21 buys with no sighting at all.
  buys("C5", seatAirBuyGate(synth("9999", "blue", { land: 21 }, 100000), "blue"));
  // A sighting earns the latch too: 19 own records + one adjacent enemy buys. The fixture
  // precondition (insideSight) must hold on the shipped config or this arm says so loudly.
  const seen = piece("blue", "infantry", 1, 40, 20);
  const seer = piece("red", "infantry", 1, 41, 20);
  if (!insideSight(seen, seer)) fail(arms, "C6: fixture precondition broke - insideSight(40,20 -> 41,20) is false on the shipped sight config");
  const sighting = synth("9999", "blue", { land: 18 }, 100000, [seen, seer]);
  buys("C6", seatAirBuyGate(sighting, "blue"));
  // The era test is a blacklist, not a whitelist: an era that is not a real scenario ("2050")
  // passes the fence and buys. Characterization of `era === "1918"` as the ONLY era refusal.
  buys("C7", seatAirBuyGate(synth("2050", "blue", { land: 30 }, 100000), "blue"));

  // --- Arm D: the doors and the malformed shapes --------------------------------------------
  refuse("D1", seatAirBuyGate(null, "blue"), {},
    (g) => { if (g.why !== "no seat") fail(arms, `D1: null match must answer "no seat", got ${g.why}`); });
  refuse("D2", seatAirBuyGate(synth("1986", "blue", { land: 30 }, 100000), "green"), {},
    (g) => { if (g.why !== "no seat") fail(arms, `D2: an unknown side must answer "no seat", got ${g.why}`); });
  // A valid seat with an empty board refuses on the RATIO (share 0 <= air 0), not on the door:
  // the seat check comes first, the ratio check answers an empty match.
  refuse("D3", seatAirBuyGate({ era: "1942", pieces: [], sides: { blue: { cash: 100000 } } }, "blue"),
    { air: 0, surface: 0, share: 0 },
    (g) => { if (!/surface force 0 \(:3370\)/.test(String(g.why))) fail(arms, `D3: empty-board refusal does not name the :3370 ratio gate: ${g.why}`); });
  // The PB-788 fixture door: a marked match refuses with every count zero, whatever its shape.
  const marked = markNoAirMatch(synth("1942", "blue", { land: 30 }, 100000));
  refuse("D4", seatAirBuyGate(marked, "blue"),
    { air: 0, land: 0, sea: 0, surface: 0, share: 0 },
    (g) => { if (!/PB-788 no-air fixture/.test(String(g.why))) fail(arms, `D4: marked match does not name the PB-788 fixture door: ${g.why}`); });

  // --- Determinism: the same fixture answers twice, identically, with no board or clock -----
  const twice = synth("1986", "blue", { air: 4, land: 20, sea: 9 }, 100000);
  const first = JSON.stringify(seatAirBuyGate(twice, "blue"));
  const second = JSON.stringify(seatAirBuyGate(twice, "blue"));
  if (first !== second) fail(arms, `DET: the gate is not a pure function of its match: ${first} vs ${second}`);

  if (arms.length) throw new Error(`node test ${name}: ${arms.join(" | ")}`);
}