// PB-540 commit 2 (PM 12734 §2/§2b): the two air circles are MEASURED and PER ERA, and every air
// gate that the exe compares with FUN_188b_0216 measures in SQUARED Euclidean distance.
//
// The rule this node pins, straight out of the export:
//   FUN_20b1_16c8 @ 20b1:16c8 (decompiled.c:13801-13813)
//     if (DS:0x19e == 2 || DS:0x19e == 3) { word@DS:0xe3e4 = 15; word@DS:0xe2a8 = 100; }
//     else                                 { word@DS:0xe3e4 = 10; word@DS:0xe2a8 = 70;  }
//     word@DS:0xc704 = word@DS:0xe3e4 squared
//   DS:0x19e is the era index in ERAS order: 0=1918, 1=1942, 2=1986, 3=2023, 4=9999
//   (docs/re/B3_CAPITALS.md:56, measured against the turn-0 RAM). So 15/100 belongs to 1986 and
//   2023, and 10/70 to 1918, 1942 and the concealed era - NOT 1942/1986, which is what a 1-based
//   reading of the exe's two arms would say.
//
// Arms:
//   config-maps          both keys are per-era maps with those exact values
//   config-addresses     the provenance names ADDRESSES, not literals: "the word at DS:0xc704 holds
//                        the square of the word at DS:0xe3e4", cites PB-493's 2026-12-02
//                        measurement of the pair, and ties the maximum to 0x19e by the fact that
//                        :13807/:13811 are the only writes to DS:0xe2a8 in the image
//   era-1986 / era-2023  restricted 15 (15 accepted, 16 refused), maximum 100
//   era-1942 / era-1918 / era-9999  restricted 10 (10 accepted, 11 refused), maximum 70
//   metric-diagonal      a target 11 east and 11 south is refused in 1986: dist^2 = 242 > 225 even
//                        though chebyshev 11 would fit - the gate must not round a corner in
//   transfer-1986        unloaded 80 accepted (maximum), 101 refused; loaded 14 accepted, 16 refused
//   transfer-1942        unloaded 70 accepted, 71 refused (the maximum is era-bound)
//   loader-strict        the loaded transfer's loader pick is dist^2 < 9, not chebyshev <= 3
//   briefing             the seat briefing ships the era's own two numbers
//   no-six                no shipped file still states 6 (or 10) as the air radius
import { readFileSync } from "node:fs";

import { warMatch } from "../wartime.mjs";
import { airBriefing, paradrop, sendMission } from "../../server/air.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "pb540b_reach_eras";

const ERAS = ["1918", "1942", "1986", "2023", "9999"];
const WANT = {
  "1918": { restricted: 10, maximum: 70 },
  "1942": { restricted: 10, maximum: 70 },
  "1986": { restricted: 15, maximum: 100 },
  "2023": { restricted: 15, maximum: 100 },
  "9999": { restricted: 10, maximum: 70 },
};

function plane(x = 80, y = 40) {
  return {
    id: "blue:air:540b", side: "blue", domain: "air", kind: "aircraft", x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: 0,
  };
}

function infantry(id, x, y, extra = {}) {
  return {
    id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, entrenched: true, ...extra,
  };
}

// A 1986/1942/... board with Blue's berth at 80,40 and one red city at the cell under test.
function bombFixture(era, target) {
  const match = warMatch(era, []);
  match.round = 10;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sides.blue.fuel = 5000;
  match.sides.red.fuel = 5000;
  match.sites = [
    { id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "Target", x: target.x, y: target.y, kind: "city", type: 4, owner: "red" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: target.x, y: target.y } };
  match.pieces = [plane()];
  return match;
}

function transferFixture(era, dest, rider = null) {
  const match = warMatch(era, []);
  match.round = 10;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sides.blue.fuel = 5000;
  match.sides.red.fuel = 5000;
  match.sites = [
    { id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 12, name: "Berth", x: dest.x, y: dest.y, kind: "city", type: 4, owner: "blue" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 300, y: 100 } };
  match.pieces = [plane()];
  if (rider) match.pieces.push(infantry("blue:inf:540b", rider.x, rider.y));
  return match;
}

function bombVerdict(era, target) {
  return sendMission(bombFixture(era, target), "blue", "blue:air:540b", "bomb", target);
}

export async function run(ctx) {
  const { fail, config } = ctx;
  const reds = [];
  const arm = (label, body) => {
    try {
      body();
      console.log("pb540b arm " + label + " ok");
    } catch (err) {
      reds.push("arm " + label + ": " + (err && err.message ? err.message : String(err)));
    }
  };
  const air = (config && config.air) || rules().air || {};

  // ---- the config itself ---------------------------------------------------------------------
  arm("config-maps", () => {
    if (!air.restrictedReach || typeof air.restrictedReach !== "object") {
      fail("air.restrictedReach is not a per-era map: " + JSON.stringify(air.restrictedReach));
    }
    if (!air.reach || typeof air.reach !== "object") {
      fail("air.reach is not a per-era map: " + JSON.stringify(air.reach));
    }
    for (const era of ERAS) {
      const got = [Number(air.restrictedReach[era]), Number(air.reach[era])];
      const want = [WANT[era].restricted, WANT[era].maximum];
      if (got[0] !== want[0] || got[1] !== want[1]) {
        fail(era + " carries " + JSON.stringify(got) + ", the exe writes " + JSON.stringify(want));
      }
    }
  });

  arm("config-addresses", () => {
    const src = String(air.restrictedReachSource || "") + " " + String(air.reachSource || "");
    if (!/the word at DS:0xc704 holds the square of the word at DS:0xe3e4/i.test(src)) {
      fail("the provenance does not state the square relationship by ADDRESS");
    }
    if (!/DS:0x19e is 2 or 3/i.test(src) || !/DS:0xe3e4/i.test(src) || !/DS:0xe2a8/i.test(src)) {
      fail("the provenance does not name the exe's own era arms and words");
    }
    // PM 12735 s3/s5: the pair is PB-493's measurement, not this card's, and the maximum takes its
    // era from the same 0x19e - the only-writes fact is what makes that a reading rather than a guess.
    if (!/PB-493/i.test(src)) fail("the provenance does not cite PB-493's 2026-12-02 measurement");
    if (!/only writes to DS:0xe2a8/i.test(src)) {
      fail("the provenance does not tie the maximum to 0x19e by the only-writes fact");
    }
  });

  // ---- the two boundary arms per era, and the diagonal that proves the metric -----------------
  const boundary = (era) => {
    const r = WANT[era].restricted;
    const inside = bombVerdict(era, { x: 80 + r, y: 40 });
    if (inside.error) fail(era + ": a target exactly " + r + " cells out was refused: " + inside.error);
    const outside = bombVerdict(era, { x: 80 + r + 1, y: 40 });
    if (!outside.error) fail(era + ": a target " + (r + 1) + " cells out was ACCEPTED");
    if (!/restricted air radius/i.test(String(outside.error))) {
      fail(era + ": the " + (r + 1) + "-cell refusal does not name the circle: " + outside.error);
    }
  };

  arm("era-1986", () => boundary("1986"));
  arm("era-2023", () => boundary("2023"));
  arm("era-1942", () => boundary("1942"));
  arm("era-1918", () => boundary("1918"));
  arm("era-9999", () => boundary("9999"));

  arm("metric-diagonal", () => {
    // 11 east + 11 south: chebyshev 11 fits inside 15, the exe's 242 does not fit inside 225.
    const diag = bombVerdict("1986", { x: 91, y: 51 });
    if (!diag.error) {
      fail("a target at (91,51) was ACCEPTED in 1986; dist^2 = 242 > 225 and chebyshev 11 must not ride");
    }
    if (!/restricted air radius/i.test(String(diag.error))) {
      fail("the diagonal refusal does not name the circle: " + diag.error);
    }
  });

  arm("transfer-1986", () => {
    const far = sendMission(transferFixture("1986", { x: 160, y: 40 }), "blue", "blue:air:540b", "transfer", { x: 160, y: 40 });
    if (far.error) fail("an unloaded transfer 80 cells out was refused in 1986 (maximum 100): " + far.error);
    const tooFar = sendMission(transferFixture("1986", { x: 181, y: 40 }), "blue", "blue:air:540b", "transfer", { x: 181, y: 40 });
    if (!tooFar.error) fail("an unloaded transfer 101 cells out was ACCEPTED in 1986 (maximum 100)");
    const loaded = sendMission(transferFixture("1986", { x: 94, y: 40 }, { x: 81, y: 41 }),
      "blue", "blue:air:540b", "transfer", { x: 94, y: 40, load: "blue:inf:540b" });
    if (loaded.error) fail("a loaded transfer 14 cells out was refused (restricted 15): " + loaded.error);
    const loadedFar = sendMission(transferFixture("1986", { x: 96, y: 40 }, { x: 81, y: 41 }),
      "blue", "blue:air:540b", "transfer", { x: 96, y: 40, load: "blue:inf:540b" });
    if (!loadedFar.error) fail("a loaded transfer 16 cells out was ACCEPTED (restricted 15)");
  });

  arm("transfer-1942", () => {
    const edge = sendMission(transferFixture("1942", { x: 150, y: 40 }), "blue", "blue:air:540b", "transfer", { x: 150, y: 40 });
    if (edge.error) fail("an unloaded transfer 70 cells out was refused in 1942 (maximum 70): " + edge.error);
    const past = sendMission(transferFixture("1942", { x: 151, y: 40 }), "blue", "blue:air:540b", "transfer", { x: 151, y: 40 });
    if (!past.error) fail("an unloaded transfer 71 cells out was ACCEPTED in 1942; the maximum there is 70");
  });

  arm("loader-strict", () => {
    // The loaded transfer's pick is the shared exe path: FUN_188b_0216(click, plane) < 9, strict.
    const nine = sendMission(transferFixture("1986", { x: 83, y: 43 }, { x: 83, y: 40 }),
      "blue", "blue:air:540b", "transfer", { x: 83, y: 43, load: "blue:inf:540b" });
    if (!nine.error) fail("a loaded transfer loaded a rider at dist^2 = 9; the pick is strict < 9");
    const eight = sendMission(transferFixture("1986", { x: 83, y: 43 }, { x: 82, y: 42 }),
      "blue", "blue:air:540b", "transfer", { x: 83, y: 43, load: "blue:inf:540b" });
    if (eight.error) fail("a loaded transfer refused a rider at dist^2 = 8: " + eight.error);
    // The drop shares the same pick; pin it here too so one metric change cannot move only one order.
    const dropNine = warMatch("1986", []);
    dropNine.round = 10;
    dropNine.clock = "running";
    dropNine.sites = [{ id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" }];
    dropNine.capitals = { blue: { x: 80, y: 40 } };
    dropNine.pieces = [plane(), infantry("blue:inf:drop9", 83, 40)];
    const drop = paradrop(dropNine, "blue", "blue:inf:drop9", { x: 81, y: 41 }, "blue:air:540b");
    if (!drop.error) fail("a drop loaded a rider at dist^2 = 9; the pick is strict < 9");
  });

  arm("briefing", () => {
    for (const era of ERAS) {
      const line = airBriefing(bombFixture(era, { x: 80 + WANT[era].restricted, y: 40 }), "blue")[0] || {};
      if (Number(line.restrictedReach) !== WANT[era].restricted) {
        fail(era + ": the briefing ships restrictedReach " + JSON.stringify(line.restrictedReach)
          + ", the exe's word is " + WANT[era].restricted);
      }
      if (Number(line.reach) !== WANT[era].maximum) {
        fail(era + ": the briefing ships reach " + JSON.stringify(line.reach)
          + ", the exe's word is " + WANT[era].maximum);
      }
    }
  });

  // ---- the row's grep: no shipped file still states the old air 6/10 as a circle --------------
  arm("no-six", () => {
    const files = ["../../server/air.mjs", "../../public/app.js", "../../public/command.mjs"];
    const text = files.map((rel) => readFileSync(new URL(rel, import.meta.url), "utf8")).join("\n");
    const stale = [
      /restricted air radius \(6 cells\)/i,
      /restricted 6\b/i,
      /reach of 10\b/i,
      /maximum radius \(10 cells\)/i,
    ].filter((re) => re.test(text));
    if (stale.length) fail("a shipped file still states the old air circle: " + stale.join(", "));
    const bad = Object.entries(air.restrictedReach || {}).filter(([, v]) => Number(v) === 6);
    if (bad.length) fail("air.restrictedReach still carries 6: " + JSON.stringify(bad));
    const low = Object.entries(air.reach || {}).filter(([, v]) => Number(v) < 70);
    if (low.length) fail("air.reach still carries a sub-70 maximum: " + JSON.stringify(low));
    console.log("pb540b grep: no shipped file states 6 as the restricted air radius; air.reach min = "
      + Math.min(...Object.values(air.reach || {})));
  });

  if (reds.length) {
    throw new Error(reds.length + " arm(s) red: " + reds.join(" | "));
  }
}
