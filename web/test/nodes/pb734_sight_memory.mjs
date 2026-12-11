// PB-734 node leg: the sighting memory, the exe's `0xc46 & 7` counter.
//
// The bytes (decompiled.c, md5 547f99f9):
//   write  FUN_194c_0832 :7500-7502   seed 1, or 6 for a submarine
//   tick   FUN_194c_1636 :8054        once per PASS, in the same pass as the write
//   tick   FUN_15f4_0664 :4697        once per ROUND
//   gate   FUN_194c_061c :7323-7325   `0x1478` set -> low bits cleared, no memory
//   clear  FUN_194c_0486 :7268        death zeroes the byte
//
// The ruling (PM 15272): a non-sub is drawn for six tick steps (values 2..7) and gone on the 7th;
// a sub for one (value 7) and gone on the next; a re-sighting re-seeds, never increments; death
// clears; with the gate set there is no memory. Arm (f) counts the same fact in ROUNDS at this
// port's cadence and is labelled UNVERIFIED - one port round is one pass today, so the two call
// sites age the counter twice a round, and the original's passes-per-round is R-02's DOSBox leg.
//
// Every arm fails by name so a mutant can say which rule it broke.

import { openMatch } from "../../server/match.mjs";
import { forSeat, rememberedAt, sightCounter, tickSightMemory } from "../../server/view.mjs";
import { tickMatch } from "../../server/tick.mjs";

export const name = "pb734_sight_memory";

function piece(id, side, kind, x, y, extra = {}) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier";
  return {
    id,
    side,
    domain: kind === "aircraft" ? "air" : sea ? "sea" : "land",
    kind,
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    ...extra,
  };
}

function seenByBlue(match) {
  return (forSeat(match, "blue").pieces || []).some((unit) => unit.id === "red:target");
}

function blueView(match) {
  return (forSeat(match, "blue").pieces || []).find((unit) => unit.id === "red:target") || null;
}

// A 1942 board (public, no concealment) with one blue scout and one red target at the sight edge.
// The scout is a cruiser so the aircraft arm cannot interfere; the target defaults to infantry.
function board(target = {}) {
  const match = openMatch("1942");
  match.round = 10;
  match.clock = "running";
  match.pieces = [
    piece("blue:scout", "blue", "cruiser", 100, 60),
    piece("red:target", "red", target.kind || "infantry", 108, 60, target.extra || {}),
  ];
  return match;
}

const OUT_OF_SIGHT_X = 160;

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };

  // ---- (a) a non-sub: six drawn values 2..7, hidden on the 7th tick --------------------------
  {
    const match = board();
    if (!seenByBlue(match)) {
      fail("pb734: (a) control failed - red infantry inside the sight radius is not on blue's wire before any tick");
    }
    // The seeding call is tick 1: write 1, age to 2 in the same pass. Value == the tick number.
    tickSightMemory(match);
    if (sightCounter(match, "blue", match.pieces[1]) !== 2) {
      fail("pb734: (a) after the seeding pass the counter is " + sightCounter(match, "blue", match.pieces[1]) + ", expected 2 (seed 1 + same-pass tick)");
    }
    if (!seenByBlue(match)) fail("pb734: (a) the target left the wire after the seeding pass, expected drawn at value 2");
    match.pieces[1].x = OUT_OF_SIGHT_X;
    for (let tick = 2; tick <= 6; tick += 1) {
      tickSightMemory(match);
      const n = sightCounter(match, "blue", match.pieces[1]);
      // tick 1 seeded to 2, so tick N reads N + 1: ticks 1..6 carry the six drawn values 2..7.
      if (n !== tick + 1) fail("pb734: (a) tick " + tick + " left the counter at " + n + ", expected " + (tick + 1));
      if (!seenByBlue(match)) fail("pb734: (a) the target left the wire at tick " + tick + " (value " + n + "); it must stay drawn through value 7");
    }
    tickSightMemory(match);
    if (sightCounter(match, "blue", match.pieces[1]) !== 0) {
      fail("pb734: (a) the 7th tick left the counter at " + sightCounter(match, "blue", match.pieces[1]) + ", expected a wrap to 0");
    }
    if (seenByBlue(match)) fail("pb734: (a) the target is still on the wire after the 7th tick (counter 0)");
  }

  // ---- (b) a sub: one drawn value (7), hidden on the next tick ------------------------------
  {
    // A sub is only sighted while it moved this round (PB-593), so give it the round's moved stamp.
    const match = board({ kind: "submarine", extra: { movedRound: 10 } });
    tickSightMemory(match);
    if (sightCounter(match, "blue", match.pieces[1]) !== 7) {
      fail("pb734: (b) a sighted sub seeded to " + sightCounter(match, "blue", match.pieces[1]) + ", expected 7 (seed 6 + same-pass tick)");
    }
    if (!seenByBlue(match)) fail("pb734: (b) the sub is not drawn at value 7; it must be drawn for exactly that one value");
    match.pieces[1].x = OUT_OF_SIGHT_X;
    match.pieces[1].movedRound = null;
    tickSightMemory(match);
    if (seenByBlue(match) || sightCounter(match, "blue", match.pieces[1]) !== 0) {
      fail("pb734: (b) the sub survived the tick after value 7; a sub is drawn for one tick step, not two");
    }
  }

  // ---- (c) a re-sighting re-seeds and never increments -------------------------------------
  {
    const match = board();
    tickSightMemory(match);
    match.pieces[1].x = OUT_OF_SIGHT_X;
    tickSightMemory(match);
    tickSightMemory(match);
    const aged = sightCounter(match, "blue", match.pieces[1]);
    if (aged !== 4) fail("pb734: (c) two ticks out of sight left " + aged + ", expected 4");
    // Back into the eye: the seed is written again, so the value is 2 - not 5.
    match.pieces[1].x = 108;
    tickSightMemory(match);
    const reseeded = sightCounter(match, "blue", match.pieces[1]);
    if (reseeded !== 2) fail("pb734: (c) a re-sighting left the counter at " + reseeded + ", expected a re-seed to 2 (an increment would read 5)");
  }

  // ---- (d) death clears ---------------------------------------------------------------------
  {
    const match = board();
    tickSightMemory(match);
    if (!rememberedAt(match, "blue", match.pieces[1])) fail("pb734: (d) setup failed - nothing was remembered to clear");
    match.pieces = [match.pieces[0]];
    tickSightMemory(match);
    if (match.sight && match.sight.blue && match.sight.blue["red:target"] !== undefined) {
      fail("pb734: (d) a destroyed piece is still in the memory table after the tick");
    }
    if ((forSeat(match, "blue").pieces || []).some((unit) => unit.id === "red:target")) {
      fail("pb734: (d) a destroyed piece is still on the wire");
    }
  }

  // ---- (e) with the 0x1478 gate set there is no memory --------------------------------------
  {
    const match = board();
    match.sightMemory = false;
    tickSightMemory(match);
    if (sightCounter(match, "blue", match.pieces[1]) !== 0) {
      fail("pb734: (e) the gate is set and a live sighting still seeded a counter");
    }
    // And a memory written before the gate is cleared, not carried: 0x1478 zeroes the low bits.
    match.sightMemory = true;
    tickSightMemory(match);
    if (sightCounter(match, "blue", match.pieces[1]) !== 2) fail("pb734: (e) setup failed - the gate-off arm wrote nothing, so clearing proves nothing");
    match.sightMemory = false;
    match.pieces[1].x = OUT_OF_SIGHT_X;
    tickSightMemory(match);
    if (seenByBlue(match)) fail("pb734: (e) with the gate set the target is still remembered; 0x1478 means no memory");
  }

  // ---- (f) how many ROUNDS that is at this port's cadence - UNVERIFIED in rounds -----------
  //
  // UNVERIFIED IN ROUNDS: the port runs one round as one pass, and the ruling mirrors BOTH call
  // sites, so a round ages the counter twice. The original's passes-per-round is not read - R-02's
  // DOSBox cadence leg owns it - so the round figure below is this cadence's arithmetic, not the
  // exe's. The counter values in arms (a)-(e) are the verified part.
  {
    const match = board();
    tickSightMemory(match);              // written at round R, value 2
    match.pieces[1].x = OUT_OF_SIGHT_X;  // and away from the eye from here on
    const drawn = [];
    let hiddenAt = null;
    for (let round = 1; round <= 5; round += 1) {
      tickMatch(match);
      const n = sightCounter(match, "blue", match.pieces[1]);
      if (round === 1 && n !== 4) {
        fail("pb734: (f) one round aged the counter to " + n + ", expected 4 (two call sites per round) - the round figure below is derived from this");
      }
      if (n !== 0) drawn.push(round);
      else if (hiddenAt === null) hiddenAt = round;
    }
    if (hiddenAt !== 3) {
      fail("pb734: (f) at this cadence the target stayed drawn for rounds " + JSON.stringify(drawn) + " and hid at round " + hiddenAt + "; expected the writing round plus two more (hidden at round 3)");
    }
    if (drawn.join(",") !== "1,2") {
      fail("pb734: (f) drawn rounds read [" + drawn.join(",") + "], expected [1,2] - the writing round plus one more, hidden at 3");
    }
  }
}
