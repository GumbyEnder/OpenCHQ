// pb703_dedupe_pad — the duplicate scan's pad is the ACTING piece's movement band (PM 14827 §4,
// frodo 14831 §4; exe modify_movement_cost @ 23aa:0ba2, FUN_188b_0bd4 @ 188b:0bd4, scan at 3834-3846).
//
// THE RULE (decompiled.c md5 547f99f909c3e6dc737f71219cefc207)
//   3834  iVar6 = (local_c >> 8) + 10; local_8 = iVar6 * iVar6;
//         local_c is the ACTING piece's position word (3715, `2i - 0x3588`), not a site record:
//         FUN_188b_0bd4 returns CONCAT11(band, nearest site id), where band is
//         modify_movement_cost(min squared distance from the piece to any of the 54 sites).
//   3842  the 0x2ff order-word test and the distance test are the SAME `if`: one predicate.
//   3846  return -> no second unit goes; a refusal spends no verb.
//
//   band(sqdist) = first n in DS:0x2078 with entry[n] >= sqdist, 0x7f above 0x3e81 = 16001.
//     d <= 127  band = d        radius (d + 10)^2      d=4 -> 196, d=126 -> 18496, d=127 -> 18769
//     d >= 128  band = 127      radius 18769           (16001 itself is entry[126], so band 126)
//     d = 0     band = 0        radius 100             the +10 is load-bearing at zero distance
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB703-band      movementBand is the measured ladder: 0/1/1/2/4/12/16/126/127 at the pinned
//                   distances, and the 16001/16002 boundary is entry[126] vs the 0x7f arm
//   PB703-zero      an actor standing on its own site (band 0) pads to 100: a friend 10 cells from
//                   the site still suppresses, 11 does not
//   PB703-band4     an actor 4 cells off its site (band 4) pads to 196: 14 suppresses, 15 does not
//   PB703-saturate  an actor 130 cells off its site (band 127) pads to 18769: 137 suppresses, 138
//                   does not — the saturate-low reading (126 -> 18496) reds here and nowhere else
//   PB703-mask      the word and the distance are one predicate: a 0x100 holder inside the pad does
//                   not suppress, a 0x200 holder does
//
// Mutants that must red this file: web/test/mutants/pb703_dedupe_pad_mutants.py
import { dispatchGates, dedupeRadius, movementBand, orderOf } from "../../server/bot.mjs";

export const name = "pb703_dedupe_pad";

function piece(id, x, y, extra = {}) {
  return { id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100, ...extra };
}

// One neutral city at (40,30) is the target, and the ONLY site, so the acting piece's nearest-site
// distance is exactly its distance to that city. (The exe scans all 54 sites; a hand board with one
// makes the band the fixture's own number instead of the asset list's.)
function fixture(pieces) {
  const sites = [
    { id: 50, name: "NEUTRAL TOWN", x: 40, y: 30, kind: "city", type: 4, owner: null },
  ];
  const match = {
    era: "1986",
    sites,
    pieces,
    capitals: { blue: { x: 20, y: 30 }, red: { x: 60, y: 30 } },
    seats: { blue: { kind: "bot" }, red: { kind: "human" } },
    sides: { blue: { cash: 100000, bought: 0 }, red: { cash: 100000, bought: 0 } },
    opponentLevel: 5,
    round: 3,
  };
  match.sides.blue.resources = { fuel: { held: 0, dry: true } };
  match.sides.red.resources = { fuel: { held: 3000, dry: false } };
  return match;
}

const site = (match) => match.sites[0];

// One dispatch from `actorAt` with a holder at `holderAt` carrying `order`.
function gate(actorAt, holderAt, order = { mode: 0x200, site: 50 }) {
  const match = fixture([
    piece("blue:holder", holderAt.x, holderAt.y, { order, orderCell: { x: 40, y: 30 } }),
    piece("blue:sender", actorAt.x, actorAt.y),
  ]);
  return { match, sender: match.pieces[1], gate: dispatchGates(match, "blue", match.pieces[1], site(match)) };
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // ---- PB703-zero: band 0 is 100, not 0 and not "no pad" ------------------------------------
  {
    const on = gate({ x: 40, y: 30 }, { x: 50, y: 30 });
    must(dedupeRadius(on.match, on.sender) === 100,
      "PB703-zero: a piece standing on its site must pad to 100, got " + dedupeRadius(on.match, on.sender));
    must(!on.gate.ok && /PB695-dedupe/.test(on.gate.reason),
      "PB703-zero: a friend 10 cells from the town (d² = 100) must suppress: " + JSON.stringify(on.gate));
    const out = gate({ x: 40, y: 30 }, { x: 51, y: 30 });
    must(out.gate.ok, "PB703-zero: a friend 11 cells from the town (d² = 121) must not suppress: " +
      JSON.stringify(out.gate));
  }

  // ---- PB703-band4: the band is the actor's, so the pad moves with it ----------------------
  {
    const at = gate({ x: 36, y: 30 }, { x: 54, y: 30 });
    must(dedupeRadius(at.match, at.sender) === 196,
      "PB703-band4: a sender 4 cells off its site (band 4) must pad to 196, got " +
      dedupeRadius(at.match, at.sender));
    must(!at.gate.ok && /PB695-dedupe/.test(at.gate.reason),
      "PB703-band4: a friend 14 cells from the town (d² = 196) must suppress: " + JSON.stringify(at.gate));
    const out = gate({ x: 36, y: 30 }, { x: 55, y: 30 });
    must(out.gate.ok, "PB703-band4: a friend 15 cells from the town (d² = 225) must not suppress: " +
      JSON.stringify(out.gate));
  }

  // ---- PB703-saturate: 127 -> 18769; 126 -> 18496 is the saturate-low mutant's reading ------
  {
    const far = gate({ x: 170, y: 30 }, { x: 177, y: 30 });
    must(dedupeRadius(far.match, far.sender) === 18769,
      "PB703-saturate: a sender 130 cells off its site must saturate to 18769, got " +
      dedupeRadius(far.match, far.sender));
    must(!far.gate.ok && /PB695-dedupe/.test(far.gate.reason),
      "PB703-saturate: a friend 137 cells from the town (d² = 18769) must suppress: " +
      JSON.stringify(far.gate));
    const out = gate({ x: 170, y: 30 }, { x: 178, y: 30 });
    must(out.gate.ok, "PB703-saturate: a friend 138 cells from the town (d² = 19044) must not " +
      "suppress: " + JSON.stringify(out.gate));
  }

  // ---- PB703-mask: the order word and the distance are ONE predicate (exe 3842) -------------
  {
    const answering = gate({ x: 40, y: 30 }, { x: 45, y: 30 }, { mode: 0x100, site: 50 });
    must(answering.gate.ok,
      "PB703-mask: a unit ANSWERING the site (0x100) suppressed a march inside the pad; the word " +
      "test is part of the same predicate (0x2ff): " + JSON.stringify(answering.gate));
    const marching = gate({ x: 40, y: 30 }, { x: 45, y: 30 });
    must(!marching.gate.ok && /PB695-dedupe/.test(marching.gate.reason),
      "PB703-mask: a marching unit (0x200) inside the same pad must suppress: " +
      JSON.stringify(marching.gate));
    // The holder's recorded word is what the predicate reads, unchanged by the pad.
    const holder = marching.match.pieces[0];
    must(orderOf(holder).mode === 0x200 && Number(orderOf(holder).site) === 50,
      "PB703-mask: the holder's order word is not the march word the scan reads: " +
      JSON.stringify(orderOf(holder)));
  }

  // ---- PB703-band: the ladder, pinned at its own thresholds --------------------------------
  {
    const rows = [
      [0, 0], [1, 1], [2, 1], [6, 2], [12, 3], [16, 4], [20, 4], [144, 12], [256, 16],
      [15876, 126], [16001, 126], [16002, 127], [16129, 127], [16384, 127], [40000, 127],
      [102400, 127],
    ];
    for (const [sq, want] of rows) {
      const got = movementBand(sq);
      must(got === want, "PB703-band: movementBand(" + sq + ") = " + got + ", the ladder says " + want);
    }
    // The pad the scan reads, from the same predicate: (band + 10)^2 at the pinned distances.
    const pads = [[0, 100], [16, 196], [144, 484], [256, 676], [15876, 18496], [16129, 18769],
      [16900, 18769], [102400, 18769]];
    for (const [sq, want] of pads) {
      const pad = (movementBand(sq) + 10) * (movementBand(sq) + 10);
      must(pad === want, "PB703-band: sqdist " + sq + " pads to " + pad + ", the exe's radius is " + want);
    }
  }
}
