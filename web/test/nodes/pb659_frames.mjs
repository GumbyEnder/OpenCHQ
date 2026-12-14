// Node test: PB-659 step 2 (PM 14273, accepted from frodo 14271) - the original bills Out with TWO
// writers, and the port now bills both.
//
//   OPENING FRAME, round 0 - FUN_15f4_0e7a @ 15f4:0e7a (decompiled.c 5055-5101):
//       50 x paying cities + 200 + 20 x THAT SEAT's own region flags (a4be-a4c9). No per-piece term.
//   ROUND FRAME, round 1+ - FUN_15f4_0664's own body (4665-4860):
//       50 x paying cities + 200 + 2 per piece of that seat + 20 x ALL region flags, billed to RED
//       only (the flag loop recomputes the seat at 4838 from a 0/1 value, so it is always seat 1).
//       Candidate original bug, ported on purpose; RULES note: original behavior, PM decision.
//
// Arms (each fails with its own letter):
//   (a) opening frame: five eras, both seats, on the real seeded boards, with the census pins
//       850/600, 1890/1280, 1870/820, 450/450, 200/200 (all MEASURED, PB-659 step 1).
//   (b) round frame: the formula above, with the MEASURED 1942 1808/1482 and 1986 1812/1010; the
//       other three eras are labelled DERIVED (formula on the seeded board, not measured).
//   (c) config carries the flag table, in reserveByEra's shape, and every era row is present.
//   (d) reserve cross-check: 1942's 10200 - Out = 8392/8718 (arithmetic on the port's own flow);
//       1986 settles two real rounds from 3000 -> 3388/3590, then 3776/4180.
//   (e) no per-air standing term and no per-air piece charge: a plane moves NEITHER frame (PB-792:
//       the measured 1812/1808 bill the army on boards that also hold 6/7 aircraft). outPerAirUnit
//       is read by nothing.
//   (f) the 1812 label: 1812 is the 1986 BLUE ROUND-FRAME value, and 1870 is the opening frame.
//
// Battery: web/test/mutants/pb659_frames_mutants.py (three declared reds: owner-billed flags,
// 20 x air instead of flags, and the round formula on round 0).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { oilFlow, resourceSpec, regionFlagsOf, meterOf, upkeepResources } from "../../server/resources.mjs";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb659_frames";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ERAS = ["1918", "1942", "1986", "2023", "9999"];
const SIDES = ["blue", "red"];

// PM 14273 (d). MEASURED rows are the five-era census (r0) and the two boundary legs (r1+).
// DERIVED rows are the formula on the port's seeded board and are named as such - never quoted
// as measurements.
const PIN_R0 = {
  1918: { blue: 850, red: 600 },
  1942: { blue: 1890, red: 1280 },
  1986: { blue: 1870, red: 820 },
  2023: { blue: 450, red: 450 },
  9999: { blue: 200, red: 200 },
};
const PIN_R1 = {
  1942: { blue: 1808, red: 1482 },
  1986: { blue: 1812, red: 1010 },
};

function fail(message) {
  throw new Error(message);
}

function eq(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(what + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
}

function must(ok, what) {
  if (!ok) fail(what);
}

function board(era) {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  return match;
}

export async function run() {
  const config = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const fuel = config.resources.fuel;
  const perCity = Number(fuel.outPerCity);
  const perPiece = Number(fuel.perPiece);
  const base = Number(fuel.outBase);

  // ---- (c) the table, in reserveByEra's shape -----------------------------------------------
  eq("(c) regionFlagsByEra is an object", typeof fuel.regionFlagsByEra, "object");
  const rows = {
    1918: [0, 0], 1942: [7, 9], 1986: [6, 6], 2023: [0, 0], 9999: [0, 0],
  };
  for (const era of ERAS) {
    must(Object.hasOwn(fuel.regionFlagsByEra, era), "(c) " + era + " is missing from regionFlagsByEra");
    eq("(c) " + era + " flags blue/red", fuel.regionFlagsByEra[era].map(Number), rows[era]);
    eq("(c) " + era + " through the reader", regionFlagsOf(era), { blue: rows[era][0], red: rows[era][1] });
  }
  must(String(fuel._regionFlagsByEraNote || "").includes("PB-659"),
    "(c) the table must name PB-659 in its note");
  must(String(fuel._airOutNoteReadByNothing || fuel._airOutNote || "").length > 0,
    "(c) the old per-air key must keep a note saying what it is now");

  // ---- (a) the opening frame --------------------------------------------------------------
  for (const era of ERAS) {
    const match = board(era);
    match.round = 0;
    const flags = regionFlagsOf(era);
    for (const side of SIDES) {
      const flow = oilFlow(match, side);
      must(flow, "(a) " + era + " " + side + ": no flow");
      eq("(a) " + era + " " + side + " is the opening frame", flow.roundFrame, false);
      const own = side === "red" ? flags.red : flags.blue;
      eq("(a) " + era + " " + side + " opening Out",
        flow.out, flow.cities * perCity + base + 20 * own);
      eq("(a) " + era + " " + side + " carries no per-piece term", flow.pieceOut, 0);
      eq("(a) " + era + " " + side + " census pin", flow.out, PIN_R0[era][side]);
    }
  }

  // ---- (b) the round frame ----------------------------------------------------------------
  for (const era of ERAS) {
    const match = board(era);
    match.round = 1;
    const flags = regionFlagsOf(era);
    const all = flags.blue + flags.red;
    for (const side of SIDES) {
      const flow = oilFlow(match, side);
      eq("(b) " + era + " " + side + " is the round frame", flow.roundFrame, true);
      // PB-792: the per-piece term bills the army (`charged` = pieces - aircraft); the measured
      // 1812/1808 read exactly that way on boards whose layout files place 6/7 aircraft.
      eq("(b) " + era + " " + side + " round-frame Out",
        flow.out,
        flow.cities * perCity + base + perPiece * flow.charged + (side === "red" ? 20 * all : 0));
      // The asymmetry is the ported fact: blue carries NO flag charge in the round frame, red
      // carries BOTH seats'.
      eq("(b) " + era + " " + side + " flag term", flow.flagOut, side === "red" ? 20 * all : 0);
      if (PIN_R1[era]) {
        eq("(b) " + era + " " + side + " MEASURED round-frame pin", flow.out, PIN_R1[era][side]);
      } else {
        console.log("DERIVED " + era + " " + side + " r1+ Out " + flow.out + " (formula on the seeded board, not measured)");
      }
    }
  }

  // ---- (d) reserve cross-check ---------------------------------------------------------------
  // 1942 is a free era: the original rewrites the reserve each round to cap + In - Out
  // (10200 - Out). The port's free-era path sets the cap, so this arm checks the ARITHMETIC the
  // measured reserve row implies, on the port's own Out, and labels it a cross-check.
  {
    const match = board("1942");
    match.round = 1;
    const cap = Number(fuel.reserveCap);
    const want = { blue: 8392, red: 8718 };
    for (const side of SIDES) {
      const flow = oilFlow(match, side);
      eq("(d) 1942 " + side + " 10200 - Out is the measured reserve",
        cap + Number(flow.in) - Number(flow.out), want[side]);
      eq("(d) 1942 " + side + " Out is the pin it is derived from", flow.out, PIN_R1[1942][side]);
    }
  }
  // 1986 is a paid era: settle two rounds from the opening 3000 and read the measured holds.
  {
    const match = board("1986");
    match.round = 1;
    for (const side of SIDES) {
      const meter = meterOf(match, side, "fuel");
      meter.held = 3000;
      meter.dry = false;
    }
    upkeepResources(match);
    eq("(d) 1986 r1 reserve", [meterOf(match, "blue", "fuel").held, meterOf(match, "red", "fuel").held], [3388, 3590]);
    match.round = 2;
    upkeepResources(match);
    eq("(d) 1986 r2 reserve", [meterOf(match, "blue", "fuel").held, meterOf(match, "red", "fuel").held], [3776, 4180]);
  }

  // ---- (e) no standing per-air term, in EITHER frame ----------------------------------------
  // PB-792: a plane is outside the per-piece walk too. The measured frames prove it - 1986 Blue's
  // 1812 bills 31 army pieces on a board whose layout puts 6 aircraft beside them - so the arm is
  // that a plane moves neither frame, and that the flow counts it without charging it.
  {
    const match = board("1986");
    match.round = 1;
    const before = { blue: oilFlow(match, "blue"), red: oilFlow(match, "red") };
    match.pieces.push({ id: "test:plane", side: "blue", domain: "air", kind: "aircraft", x: 1, y: 1, path: [] });
    const afterBlue = oilFlow(match, "blue");
    const afterRed = oilFlow(match, "red");
    eq("(e) a plane moves the round frame by nothing", afterBlue.out, before.blue.out);
    eq("(e) a plane is counted but not charged", [afterBlue.pieces - before.blue.pieces, afterBlue.charged - before.blue.charged], [1, 0]);
    eq("(e) a plane moves the other seat's bill by nothing", afterRed.out, before.red.out);
    match.round = 0;
    const openA = oilFlow(match, "blue");
    match.pieces.pop();
    const openB = oilFlow(match, "blue");
    eq("(e) a plane moves the opening frame by nothing", openA.out, openB.out);
    eq("(e) outPerAirUnit is still an RE trail only", Number(fuel.outPerAirUnit), 20);
  }

  // ---- (f) the 1812 label ---------------------------------------------------------------------
  {
    const match = board("1986");
    match.round = 0;
    const opening = oilFlow(match, "blue");
    match.round = 1;
    const rolled = oilFlow(match, "blue");
    eq("(f) 1986 blue opening frame is 1870", opening.out, 1870);
    eq("(f) 1812 is the 1986 blue ROUND-FRAME value", rolled.out, 1812);
    must(opening.out !== rolled.out, "(f) the two frames must not be the same number on 1986");
    eq("(f) the round frame is cityOut + 2 x the 31 army pieces (6 aircraft are not billed)",
      [rolled.charged, rolled.out], [31, rolled.cityOut + 2 * 31]);
  }

  console.log("pb659_frames ok: two frames, the flag table, the reserve cross-check, no per-air term, the 1812 label");
}
