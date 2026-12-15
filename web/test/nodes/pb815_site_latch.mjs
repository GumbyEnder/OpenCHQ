// Node test: PB-815 — the score's -1 latch arm (FUN_107e_0fa4 1384-1394) is READ, and its FIRST limb
// is dead code in the original, so the port does not carry it.
//
// The card asked for the arm: "an own low-class site with no own strength on it (0xe78c == 0) scores
// -1 while the 0xe488 latch is up", on the premise that it makes 1185 reachable on a calm board.
// The bytes refuse the premise. 13aa compares the ZERO-EXTENDED WHOLE site byte with 3
// (107e:1391 MOV AL,[BX+0x1102] / 1395 SUB AH,AH / 1397 MOV word[BP-0x10],AX / 13aa CMP word[BP-0x10],3
// / 13ae JNC 1b97), and 13a1 has already required (byte & 0xc0) == 0xe942, which is 0x40 or 0x80
// (0xe942 = 0xc350 ^ 0xc0; 0xc350 = side*0x40 + 0x40 at decompiled.c 10428/10873). A neutral site
// carries 0x18 from the loader on top (20b1:0c13 `or byte [bx+0x1102],0x18`). No reachable site byte
// is under 3 at 13aa, so the first limb cannot set local_1c = -1 and the second limb (1386-1387) is
// the only path to the -1 body. Ledger R-07 holds the read; bot.mjs carries the line-by-line cite.
//
// Arms, in the order the mutants must red them:
//   calm-own-capital   an own capital with nothing near it scores 0, not -1. This is the arm a port
//                      of the dead limb would move, and the one the -1 mutant reds by name.
//   calm-own-city      the same for a paying city (subtype 4): 0.
//   quiet-board        threatenedSites() is EMPTY when no enemy piece is on the board, which is what
//                      1178/1183 read before the loop can reach the buy at 1185. A calm board does
//                      not reach 1185 in the original either - the premise the card was built on.
//   enemy-beside        the live sign path still works: one enemy tank inside the radius scores
//                      negative by floor(strength/25), so the arms above are not green because the
//                      function stopped scoring.
//   garrisoned         an own infantry standing on the capital cancels the enemy tank beside it: the
//                      own strength on the site is what 0xe78c accumulates (1488-1490), and a site
//                      with a garrison was never a candidate for the arm.

import { siteThreat, threatenedSites } from "../../server/bot.mjs";

export const name = "pb815_site_latch";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const CAPITAL = { id: 17, x: 100, y: 40, kind: "capital", type: 1, owner: "blue" };
const CITY = { id: 42, x: 70, y: 60, kind: "city", type: 4, owner: "blue" };

function board(pieces, extraSites = []) {
  return {
    era: "1942",
    round: 5,
    pieces,
    sites: [
      { ...CAPITAL },
      { ...CITY },
      ...extraSites,
    ],
    capitals: { blue: { x: CAPITAL.x, y: CAPITAL.y }, red: { x: 20, y: 20 } },
  };
}

function piece(id, side, kind, x, y, strength = 100) {
  return { id, side, kind, domain: "land", x, y, strength, maxStrength: 100, path: [], pace: 1, facing: null };
}

export async function run() {
  const HOME = { x: CAPITAL.x, y: CAPITAL.y };

  // ---- calm-own-capital -------------------------------------------------------------------------
  const calm = board([]);
  const capitalScore = siteThreat(calm, calm.sites[0], "blue");
  must(capitalScore === 0,
    "PB815-calm-capital: an own capital with nothing near it scored " + capitalScore + ", not 0. The "
      + "first limb of 0fa4 1385 is dead on the bytes (13aa compares the whole 0x1102 byte, and 13a1 "
      + "already forced (byte & 0xc0) == 0xe942), so a -1 here is a ported rule the original cannot "
      + "reach: ledger R-07, bot.mjs 486-530");

  // ---- calm-own-city ----------------------------------------------------------------------------
  const cityScore = siteThreat(calm, calm.sites[1], "blue");
  must(cityScore === 0,
    "PB815-calm-city: an own city with nothing near it scored " + cityScore + ", not 0");

  // ---- quiet-board ------------------------------------------------------------------------------
  const quiet = threatenedSites(calm, "blue");
  must(quiet.length === 0,
    "PB815-quiet-board: a board with no enemy piece anywhere still lists " + quiet.length
      + " threatened site(s), so the site loop at 1178/1183 would have a candidate it cannot have in "
      + "the original");

  // ---- enemy-beside -----------------------------------------------------------------------------
  const tank = piece("red:tank", "red", "tank", HOME.x + 3, HOME.y);
  const withTank = board([tank]);
  const tanked = siteThreat(withTank, withTank.sites[0], "blue");
  // PB-808 retired the strength/25 weight here: FUN_107e_0fa4 builds a shortlist whose entry is
  // (radius - route) * (strength - penalty) / 100 (107e:1321-1338), so this arm keeps its job - the
  // sign path still fires - and drops its claim about the magnitude, which pb808_site_score owns.
  must(tanked < 0 && tanked !== -Math.floor(Number(tank.strength) / 25),
    "PB815-enemy-beside: one enemy tank at 100 strength three cells from our capital must still "
      + "score negative, and must no longer read the retired floor(strength/25) = "
      + (-Math.floor(Number(tank.strength) / 25)) + "; scored " + tanked);
  const listed = threatenedSites(withTank, "blue");
  must(listed.length === 1 && listed[0].site.id === CAPITAL.id,
    "PB815-enemy-beside: the threatened list should hold exactly the capital, holds " + listed.length);

  // ---- garrisoned -------------------------------------------------------------------------------
  const guard = piece("blue:inf", "blue", "infantry", HOME.x, HOME.y);
  const held = board([tank, guard]);
  const heldScore = siteThreat(held, held.sites[0], "blue");
  must(heldScore === 0,
    "PB815-garrisoned: a friendly infantry standing on the capital with one enemy tank beside it "
      + "should cancel to 0, scored " + heldScore);
}
