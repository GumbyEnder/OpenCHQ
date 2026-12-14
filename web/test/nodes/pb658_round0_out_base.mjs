// Node test: PB-658 (PM 14243 §3, re-cut of PB-654) - the Out base is 200 in every round a player
// can read, all five eras.
//
// PB-654 read the SETUP pass's Out base (100) on round 0. RE killed that: the setup pass
// FUN_20b1_01b6 @ 20b1:0b46 (decompiled.c 13140-13145) writes paying x 50 + 100 and computes the
// subtype-3 count, but its results are OVERWRITTEN by the first per-round recompute
// FUN_15f4_0664 @ 15f4:0664 (200) before any frame is drawn - the census and the Out column are
// read in the same instant (frodo 14242 §3: 4 reads, all 450 on a 2023 r0 panel). There is no
// player-visible 100. So round 0 bills 200 like every other round, in every era.
//
// Arms (each fails with its own letter):
//   (a) the real seeded board, all five eras, both seats: round 0 Out == the round-1 formula,
//       cities x 50 + 200 + 2 per piece + 20 per air unit. Round 0 and round 1 are read off the
//       SAME board, so the two numbers must be equal.
//   (b) the setup key cannot move a frame: with outBaseSetup set to a hostile value in the live
//       spec, round-0 Out is unchanged - it is not read at all.
//   (c) the config: outBase is 200 and whatever outBaseSetup remains is labelled setup-only.
//
// The mutant that must red this file: reintroduce the setup base at round 0 (arm a).
// Battery: web/test/mutants/pb658_round0_out_base_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { oilFlow, resourceSpec, regionFlagsOf } from "../../server/resources.mjs";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb658_round0_out_base";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ERAS = ["1918", "1942", "1986", "2023", "9999"];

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

export async function run() {
  const config = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const fuel = config.resources.fuel;
  const spec = resourceSpec("fuel");
  const perCity = Number(fuel.outPerCity);
  const perPiece = Number(fuel.perPiece);

  // ---- (c) the config carries the recompute's 200, and the setup key says what it is ----
  eq("(c) the Out base is the recompute's 200", Number(fuel.outBase), 200);
  eq("(c) the loader reads the same 200", Number(spec.outBase), 200);
  if (Object.hasOwn(fuel, "outBaseSetup")) {
    must(String(fuel._outBaseSetupNote || "").includes("SETUP-ONLY"),
      "(c) outBaseSetup survives in config without a comment naming it the setup pass only");
  }

  for (const era of ERAS) {
    // The real board for the era, owners seeded the way the lobby seeds them, so the paying-city
    // and piece counts are the game's own counts and not a fixture's.
    const match = openMatch(era, matchSites(era));
    seedOwners(match);
    match.round = 0;
    const r0 = { blue: oilFlow(match, "blue"), red: oilFlow(match, "red") };
    match.round = 1;
    const r1 = { blue: oilFlow(match, "blue"), red: oilFlow(match, "red") };
    const flags = regionFlagsOf(era);
    for (const seat of ["blue", "red"]) {
      const flow = r0[seat];
      must(flow, "(a) " + era + " " + seat + ": no flow");
      // The base is the claim: the recompute's 200 in BOTH frames, never the setup pass's 100.
      eq("(a) " + era + " " + seat + " round 0 pays the recompute's base, not SETUP's",
        flow.cityOut, flow.cities * perCity + 200);
      eq("(a) " + era + " " + seat + " round 1 pays the same base",
        r1[seat].cityOut, r0[seat].cityOut);
      // PB-659 SUPERSEDES the old "round 0 == round 1" equality: the opening frame
      // (FUN_15f4_0e7a) bills 20 x that seat's own flags and no per-piece term; the round frame
      // (FUN_15f4_0664) bills 2 per piece and ALL flags on red. This node keeps the BASE pin and
      // leaves the frame pins to pb659_frames.mjs.
      const own = seat === "red" ? flags.red : flags.blue;
      eq("(a) " + era + " " + seat + " opening-frame Out",
        flow.out, flow.cityOut + 20 * own);
      const all = flags.blue + flags.red;
      eq("(a) " + era + " " + seat + " round-frame Out",
        r1[seat].out, r1[seat].cityOut + r1[seat].charged * perPiece + (seat === "red" ? 20 * all : 0));
      // The four war years open with owned, paying ground; the concealed year owns nothing, so its
      // frame is the bare base - which is exactly where a 100 base would show.
      if (era === "9999") {
        eq("(a) 9999 " + seat + " opens concealed: no paying ground",
          [flow.cities, flow.pieces, flow.air], [0, 0, 0]);
        eq("(a) 9999 " + seat + " round-0 Out is the bare base", flow.out, 200);
      } else {
        must(flow.cities >= 1, "(a) " + era + " " + seat + " has no paying city: " + JSON.stringify(flow));
      }
    }
  }

  // ---- (b) the setup key is wired to nothing ----
  const live = openMatch("1986", matchSites("1986"));
  seedOwners(live);
  live.round = 0;
  const before = oilFlow(live, "blue");
  const savedSetup = spec.outBaseSetup;
  try {
    spec.outBaseSetup = 100000;
    eq("(b) a hostile outBaseSetup changes no round-0 frame",
      oilFlow(live, "blue"), before);
  } finally {
    if (savedSetup === undefined) delete spec.outBaseSetup;
    else spec.outBaseSetup = savedSetup;
  }
  eq("(b) the key is restored for the rest of the suite", spec.outBaseSetup, savedSetup);
}
