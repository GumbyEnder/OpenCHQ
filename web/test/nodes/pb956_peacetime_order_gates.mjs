// PB-956 node leg: the two PEACETIME-ONLY order doors in move.mjs - the war gate on
// transferPiece (move.mjs:666) and the war gate on setStartingDestination (move.mjs:783).
//
// Verify-first census at f4269a4e (the cut this branch sits on):
//   `grep -rn transferPiece web/test/` -> the door is CALLED by pb245_peace (AC5 arms), pb941
//     (its over-gate), pb300 (refusal labels) and pb321 (delivery); `grep -rn
//     setStartingDestination web/test/` -> pb245b_coldwar (AC4), pb321, pb941, pb945.
//   `grep -ln 'move\.mjs' web/test/mutants/*.py` -> 22 batteries, none of them anchors
//     peaceActive: the only two batteries that touch these functions at all are pb941 (the
//     match-over gate, a DIFFERENT sentence) and pb945 (repair's over-gate). So both war gates
//     are asserted somewhere, but not one mutant in the tree reds either of them: drop
//     `if (!peaceActive(match))` from :666 or :783 today and the only nodes that notice are large
//     files whose first failing line is not about the gate (pb245/pb245b assert the sentence
//     inside a shared fixture), so a future regression has no named arm to land on. That is the
//     open seam this leg closes: a purpose-built pin whose every arm is the gate itself.
//
// Manual printed p.31 (quoted in move.mjs:645-690 and :760-800): "During peacetime, units may be
// transferred from one location in the world to another, instantly" and "A unit can be given a
// destination to which it will start to move the moment war begins." Both are peacetime orders -
// the same two functions answer `TRANSFER_AT_WAR` / `DESTINATION_AT_WAR` once the war is on.
//
// Arms, each naming its letter so a mutant can say which door it broke. (a)/(b) are the transfer
// door, (c)/(d) the destination door, (e) is ordering for both:
//   (a) at peace a land transfer lands on a friendly city IN THE SAME ROUND, nothing queued
//   (b) with the war on the same call is refused with TRANSFER_AT_WAR, and nothing moved
//   (c) at peace a starting destination is stored, with no path and no round spent
//   (d) with the war on the same call is refused with DESTINATION_AT_WAR, and nothing stored
//   (e) at war both doors answer with the WAR SENTENCE before any piece lookup, so a bogus id
//       never reaches "No such piece" - the gate is the door's first sentence
// (a)-(d) are each reddened by exactly one mutant in
// web/test/mutants/pb956_peacetime_order_gates_mutants.py: the two gates are dropped one at a
// time and forced CLOSED one at a time, so both directions of both gates are measured and no arm
// passes by agreement. Fixtures are dealt in-process from the shipped board (openMatch /
// warMatch): no HTTP, no disk-backed state.

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { warMatch } from "../wartime.mjs";
import {
  DESTINATION_AT_WAR,
  TRANSFER_AT_WAR,
  setStartingDestination,
  transferPiece,
} from "../../server/move.mjs";

export const name = "pb956_peacetime_order_gates";

const ERA = "1986";
const ROUND = 3;

// The cold war as the scenario deals it (p.31: 1986 opens at peace).
function peace(round = ROUND) {
  const match = openMatch(ERA, matchSites(ERA));
  match.clock = "running";
  match.round = round;
  return match;
}

// The same board with the window spent - one press of Begin Hostilities.
function war(round = ROUND) {
  const match = warMatch(ERA, matchSites(ERA));
  match.clock = "running";
  match.round = round;
  return match;
}

function groundPiece(match, side) {
  return (match.pieces || []).find((piece) => piece && piece.side === side
    && piece.domain !== "sea" && piece.domain !== "air" && piece.kind !== "aircraft");
}

function friendlyCity(match, side) {
  return (match.sites || []).find((site) => site && site.owner === side
    && ["city", "capital", "base"].includes(String(site.kind)));
}

function enemySite(match, side) {
  return (match.sites || []).find((site) => site && site.owner && site.owner !== side);
}

// The destination a transfer can be measured against: a blue city that is not the piece's own
// cell (a transfer onto the piece's own cell is refused for that reason, not for the gate).
function cityAwayFrom(match, piece) {
  const cell = (site) => Number(site.x) === Number(piece.x) && Number(site.y) === Number(piece.y);
  const sites = (match.sites || []).filter((site) => site && site.owner === "blue"
    && ["city", "capital", "base"].includes(String(site.kind)) && !cell(site));
  return sites[0] || null;
}

export async function run(ctx) {
  const { fail } = ctx;

  // ---- (a) at peace the transfer door is OPEN, and "instant" is measured, not assumed ----------
  {
    const match = peace();
    const piece = groundPiece(match, "blue");
    if (!piece) fail("pb956: (a) the fixture has no blue ground piece to transfer");
    const city = cityAwayFrom(match, piece);
    if (!city) fail("pb956: (a) the fixture has no blue city away from the piece's own cell");
    const done = transferPiece(match, "blue", piece.id, city.x, city.y);
    if (!done || !done.ok) {
      fail("pb956: (a) a peacetime land transfer to a friendly city was refused (" +
        JSON.stringify(done && done.error) + "); p.31 lets a unit be transferred, instantly, "
        + "while the peace stands");
    }
    if (Number(match.round) !== ROUND) {
      fail("pb956: (a) the transfer advanced the round from " + ROUND + " to " + match.round
        + "; p.31's transfer is instant and spends no round");
    }
    if (Number(piece.x) !== Number(city.x) || Number(piece.y) !== Number(city.y)) {
      fail("pb956: (a) the transfer was accepted but the piece is not on the destination cell");
    }
    if (Array.isArray(piece.path) && piece.path.length) {
      fail("pb956: (a) the transfer left a path to walk; a transfer is one state change, not a walk");
    }
    if (Number(done.rounds) !== 0) {
      fail("pb956: (a) the transfer quoted " + done.rounds + " rounds; an instant transfer has none");
    }
  }

  // ---- (b) with the war on, the same door is CLOSED and nothing moves --------------------------
  {
    const match = war();
    const piece = groundPiece(match, "blue");
    if (!piece) fail("pb956: (b) the fixture has no blue ground piece to transfer");
    const city = cityAwayFrom(match, piece);
    if (!city) fail("pb956: (b) the fixture has no blue city away from the piece's own cell");
    const before = { x: Number(piece.x), y: Number(piece.y), path: (piece.path || []).length };
    const refused = transferPiece(match, "blue", piece.id, city.x, city.y);
    if (!refused || refused.error !== TRANSFER_AT_WAR) {
      fail("pb956: (b) a transfer while the war is on was not refused with the p.31 sentence - got "
        + JSON.stringify(refused && (refused.error || refused.ok)));
    }
    if (Number(piece.x) !== before.x || Number(piece.y) !== before.y
      || (piece.path || []).length !== before.path) {
      fail("pb956: (b) the refused transfer moved the piece; a war-time transfer changes nothing "
        + "(a wartime move is planOrder/issueOrder)");
    }
  }

  // ---- (c) at peace the destination door is OPEN and stores the piece's destination -----------
  {
    const match = peace();
    const piece = groundPiece(match, "blue");
    if (!piece) fail("pb956: (c) the fixture has no blue ground piece to give a destination");
    const target = enemySite(match, "blue");
    if (!target) fail("pb956: (c) the fixture has no enemy site to aim at");
    // p.31: "Destinations do not have to be within friendly territory" - the enemy site is the
    // point of the sentence, not an accident of the fixture.
    const done = setStartingDestination(match, "blue", piece.id, target.x, target.y);
    if (!done || done.error) {
      fail("pb956: (c) a peacetime starting destination outside friendly territory was refused ("
        + JSON.stringify(done && done.error) + "); p.31 lets it sit anywhere short of what the "
        + "walk itself refuses");
    }
    const stored = piece.startingDestination;
    if (!stored || Number(stored.x) !== Number(done.to.x) || Number(stored.y) !== Number(done.to.y)) {
      fail("pb956: (c) the destination was accepted but the piece does not carry it ("
        + JSON.stringify(stored) + ")");
    }
    if (Number(match.round) !== ROUND) {
      fail("pb956: (c) setting a destination spent a round; the order exists only while the peace stands");
    }
    if (Array.isArray(piece.path) && piece.path.length) {
      fail("pb956: (c) setting a destination queued a walk; nothing moves until the war begins");
    }
  }

  // ---- (d) with the war on, the destination door is CLOSED and stores nothing ------------------
  {
    const match = war();
    const piece = groundPiece(match, "blue");
    if (!piece) fail("pb956: (d) the fixture has no blue ground piece to give a destination");
    const target = enemySite(match, "blue");
    if (!target) fail("pb956: (d) the fixture has no enemy site to aim at");
    const refused = setStartingDestination(match, "blue", piece.id, target.x, target.y);
    if (!refused || refused.error !== DESTINATION_AT_WAR) {
      fail("pb956: (d) a starting destination while the war is on was not refused with the p.31 "
        + "sentence - got " + JSON.stringify(refused && (refused.error || refused.ok)));
    }
    if (piece.startingDestination) {
      fail("pb956: (d) the refused call still stored a destination on the piece "
        + JSON.stringify(piece.startingDestination));
    }
    if (Array.isArray(piece.path) && piece.path.length) {
      fail("pb956: (d) the refused call queued a walk");
    }
  }

  // ---- (e) at war the WAR SENTENCE comes before any piece lookup, on both doors ----------------
  {
    const match = war();
    const bogus = "blue:infantry:no-such-piece";
    const transfer = transferPiece(match, "blue", bogus, 1, 1);
    if (!transfer || transfer.error !== TRANSFER_AT_WAR) {
      fail("pb956: (e) a war-time transfer with an unknown id answered "
        + JSON.stringify(transfer && transfer.error) + "; the gate is the door's FIRST sentence, "
        + "so the war is reported before the piece is looked for");
    }
    const destination = setStartingDestination(match, "blue", bogus, 1, 1);
    if (!destination || destination.error !== DESTINATION_AT_WAR) {
      fail("pb956: (e) a war-time destination with an unknown id answered "
        + JSON.stringify(destination && destination.error) + "; the gate is the door's FIRST "
        + "sentence, so the war is reported before the piece is looked for");
    }
  }
}
