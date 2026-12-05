// Node test: PB-589 — the readiness arithmetic after a buy, re-read from FUN_2dfc_1874.
//
// The exe function (decompiled.c 25924-25991) is called from the buy/place handler FUN_1ac5_008e
// at 8229 and from FUN_107e_40a8 at 3439 with (site record id, price byte 0x2e16[unit], side).
// Its arithmetic, in its own order:
//
//   caps   = 1 + owned records with subtype < 3 (capitals), records 0-63, any distance  (25962-25964)
//   list   = the build site, then every owned record 0-63 with wrap-distance^2 < 401       (25960-25974)
//   sum    = SUM of 0x10ae over the records the scan appended — the build site once       (25969)
//   base   = (price * 0x50 / 3) / caps                                                     (25975)
//   timer  = (sum + base) / count, +1 when remainder > count >> 1                          (25975-25980)
//   write  = that timer to every list entry; a capital in era index 4 on the side's first
//            five builds gets 0 instead of the timer                                       (25981-25987)
//
// Two named cases, both a hull bought at a dock whose nearest producing city ("Depot") is still
// tired at 30 — the reachable shape (a level-5 bot buy at an unready site is the other one):
//
//   A  "Cap in the pool":  the capital sits 2 cells from Depot, so it is scanned into the list.
//      caps 2 -> base floor(266/2)=133; scan adds Depot 30 + Post 12 + Cap 0 = 42; total 175;
//      count 4 (Depot pre-seeded AND scanned) -> floor(175/4)=43, remainder 3 > 2 -> 44.
//   B  "Cap far away":     the same capital 90 cells off, outside the radius, still divides caps
//      (capitals count anywhere). scan adds Depot 30 + Post 12 = 42; total 175; count 3 ->
//      floor(175/3)=58, remainder 1 not > 1 -> 58.
//
// The old code summed the duplicated list, which added Depot's 30 twice: 51 and 68. The mutant
// battery re-introduces that sum and must red both cases.
//
// C  the concealed era clears a capital's existing timer to 0 (25985) instead of skipping the write.

import { openMatch } from "../../server/match.mjs";
import { capitalDivisor, poolReadiness, readinessNeighbours, readyRoundOf } from "../../server/readiness.mjs";

export const name = "pb589_readiness_exe";

function must(cond, message, fail) {
  if (!cond) fail(message);
}

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const site = (match, id) => match.sites.find((entry) => entry.id === id);

// A tired producing city, the dock a hull is bought at (so the buy's readiness guard lands on the
// dock, not the city), one friendly post inside the radius, and a capital the caller places.
function fixture(capitalX, capitalY, era = "1942") {
  const match = openMatch(era, []);
  match.sites = [
    { id: 0, name: "Cap", kind: "capital", type: 1, x: capitalX, y: capitalY, owner: "blue" },
    { id: 10, name: "Depot", kind: "city", type: 4, x: 100, y: 102, owner: "blue", readyRound: 30 },
    { id: 11, name: "Post", kind: "city", type: 4, x: 103, y: 102, owner: "blue", readyRound: 12 },
    { id: "dock:100:103", name: "Dock", kind: "dock", x: 100, y: 103, owner: "blue" },
    { id: 20, name: "RedCity", kind: "city", type: 4, x: 101, y: 102, owner: "red", readyRound: 40 },
  ];
  match.pieces = [];
  match.round = 0;
  match.sides.blue.bought = 0;
  match.sides.red.bought = 0;
  return match;
}

export async function run(ctx) {
  const { fail } = ctx;

  // ---- A: the capital is inside the radius and joins the pool ------------------------------
  {
    const match = fixture(100, 100);
    const depot = site(match, 10);
    eq(capitalDivisor(match, "blue"), 2, "A: caps = 1 + Cap", fail);
    const unique = readinessNeighbours(match, "blue", depot).map((entry) => entry.id);
    eq(unique, [0, 10, 11], "A: the pool is Cap, Depot, Post (the dock and RedCity are not)", fail);

    const marked = poolReadiness(match, "blue", site(match, "dock:100:103"), "infantry");
    // exe: (30 + 12 + 0) + floor(floor(10*80/3)/2) = 42 + 133 = 175 over count 4
    eq(marked.rounds, 44, "A: exe 175 over 4 = 43, remainder 3 > 2 -> 44", fail);
    eq(marked.round, 44, "A: ready at round 44", fail);
    eq(readyRoundOf(depot), 44, "A: the tired Depot takes the pooled 44", fail);
    eq(readyRoundOf(site(match, 11)), 44, "A: Post takes the pooled 44", fail);
    eq(readyRoundOf(site(match, 0)), 44, "A: the capital inside the pool is tired too (not concealed)", fail);
    eq(readyRoundOf(site(match, 20)), 40, "A: the red city is not pooled", fail);
    console.log("pb589 A ok: capital in pool, caps 2, scan sum 42 + base 133 over 4 -> 44");
  }

  // ---- B: the capital is outside the radius, still divides caps ----------------------------
  {
    const match = fixture(10, 10);
    const depot = site(match, 10);
    eq(capitalDivisor(match, "blue"), 2, "B: caps still = 1 + Cap (capitals count anywhere)", fail);
    const unique = readinessNeighbours(match, "blue", depot).map((entry) => entry.id);
    eq(unique, [10, 11], "B: the pool is Depot and Post only", fail);

    const marked = poolReadiness(match, "blue", site(match, "dock:100:103"), "infantry");
    // exe: (30 + 12) + 133 = 175 over count 3 -> 58 remainder 1, not > 1
    eq(marked.rounds, 58, "B: exe 175 over 3 = 58", fail);
    eq(readyRoundOf(depot), 58, "B: Depot takes 58", fail);
    eq(readyRoundOf(site(match, 0)), 0, "B: the far capital is untouched", fail);
    console.log("pb589 B ok: capital outside the pool, caps 2, scan sum 42 + base 133 over 3 -> 58");
  }

  // ---- C: the concealed era CLEARS a capital that already carried a timer ------------------
  {
    const match = fixture(100, 100, "9999");
    site(match, 0).readyRound = 25;
    const marked = poolReadiness(match, "blue", site(match, "dock:100:103"), "infantry");
    // scan sum 25 + 30 + 12 = 67; base 133; total 200 over count 4 = 50 exactly.
    eq(marked.rounds, 50, "C: concealed era, first build: exe 200 over 4 = 50", fail);
    eq(readyRoundOf(site(match, 0)), 0, "C: the capital's 25 is cleared to 0, not skipped", fail);
    must(marked.sites.includes(0), "C: the cleared capital is still in the written list", fail);
    eq(readyRoundOf(site(match, 10)), 50, "C: the city still takes 50", fail);

    match.sides.blue.bought = 5;
    site(match, 0).readyRound = 25;
    for (const id of [10, 11]) delete site(match, id).readyRound;
    const tired = poolReadiness(match, "blue", site(match, "dock:100:103"), "infantry");
    eq(readyRoundOf(site(match, 0)), tired.round, "C: from the sixth build the capital is tired like any site", fail);
    console.log("pb589 C ok: builds 1-5 clear a capital's timer; build 6 tires it");
  }

  console.log("pb589_readiness_exe ok: exe sum over the scan, capital divisor, concealed-era clear");
}
