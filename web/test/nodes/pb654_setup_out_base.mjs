// Node test: PB-654 (PM 14202 §2, gap 3) - the opening frame bills the SETUP Out base, 100.
//
// The original has two Out bases and they are not the same number. SETUP writes Out = paying cities
// x 50 + 100 (FUN_20b1_01b6 @ 20b1:0b46, decompiled.c 13140-13145) and every per-round recompute
// writes paying cities x 50 + 200 (FUN_15f4_0664 @ 15f4:0664, 4704-4723, 4850). The port read 200
// from the first frame on, so every room opened 100 barrels more expensive than the original - the
// 651 (c) gap 3: 2023's opening printed Out 800 where the original's panel reads 450.
//
// Arms (each fails with its own letter):
//   (a) the opening frame, all five eras: round 0 reads outBaseSetup, so Out = paying x 50 + 100.
//   (b) the recompute, all five eras: round 1 reads outBase, so the same board bills + 100 more.
//   (c) the config: the key exists and is 100 while outBase is 200 - the card's own numbers, read
//       from the file, not assumed.
//
// The mutant that must red this file: drop the setup base from oilFlow, so round 0 bills 200 again
// (arm a). Battery: web/test/mutants/pb654_setup_out_base_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { oilFlow, resourceSpec } from "../../server/resources.mjs";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb654_setup_out_base";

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
  // ---- (c) the two bases are the card's numbers, read from the file and through the loader ----
  const outBase = Number(fuel.outBase);
  const setupBase = Number(fuel.outBaseSetup);
  eq("(c) the per-round Out base is the recompute's 200", outBase, 200);
  eq("(c) the SETUP Out base is 100", setupBase, 100);
  eq("(c) the loader sees the same setup key", Number(spec.outBaseSetup), 100);
  const perCity = Number(fuel.outPerCity);
  const perPiece = Number(fuel.perPiece);

  for (const era of ERAS) {
    // The real board for the era, owners seeded the way the lobby seeds them, so the paying-city
    // count is the game's own count and not a fixture's.
    const match = openMatch(era, matchSites(era));
    seedOwners(match);
    match.round = 0;
    const blue = oilFlow(match, "blue");
    const red = oilFlow(match, "red");
    // The concealed year opens with no owned city (that is what concealment means), so its frame is
    // the base on its own: cities 0, Out = 0 x 50 + 100. The four war years must have a city count.
    must(blue && red, "(a) " + era + ": no flow for one seat");
    if (era !== "9999") {
      must(blue.cities >= 1, "(a) " + era + " Blue has no paying city: " + JSON.stringify(blue));
      must(red.cities >= 1, "(a) " + era + " Red has no paying city: " + JSON.stringify(red));
    } else {
      eq("(a) 9999 opens concealed: no paying city on either seat", [blue.cities, red.cities], [0, 0]);
      eq("(a) 9999's round-0 city term is the SETUP base alone", [blue.cityOut, red.cityOut], [setupBase, setupBase]);
    }

    // ---- (a) round 0 is SETUP's frame ----
    for (const [seat, flow] of [["blue", blue], ["red", red]]) {
      eq("(a) " + era + " " + seat + " round-0 city term = paying x 50 + 100",
        flow.cityOut, flow.cities * perCity + setupBase);
      eq("(a) " + era + " " + seat + " round-0 Out = city term + 2 per piece",
        flow.out, flow.cityOut + flow.pieces * perPiece);
    }

    // ---- (b) the first per-round recompute is the 200 base, on the same board ----
    match.round = 1;
    const blue1 = oilFlow(match, "blue");
    const red1 = oilFlow(match, "red");
    for (const [seat, flow, flow1] of [["blue", blue, blue1], ["red", red, red1]]) {
      eq("(b) " + era + " " + seat + " round-1 city term = paying x 50 + 200",
        flow1.cityOut, flow1.cities * perCity + outBase);
      eq("(b) " + era + " " + seat + " round 1 bills the round-0 frame plus 100",
        flow1.out, flow.out + (outBase - setupBase));
    }
  }
}
