// PB-991: the militia's per-site beat clock - the reset on occupier site change, the rung below
// the single-site militia cadence pb216/pb286/pb288 grade and the pin-store ground guard pb355
// grades. Manual p.10 ("enemy cities have a small militia which defends them from conquest ...
// it can kill a weakened unit trying to capture a city") and p.23 ("Cities and bases have
// intrinsic defenses against invasion"): the militia is a producer that fires at whoever occupies
// the site. docs/re/COMBAT.md s5 (:444-445) names the port's model on its face: "the port's beat
// is per site per shotEveryRounds, so the first beat of an occupation is the arrival analog (a
// leave-and-return inside one clock window is not re-graded as an arrival)."
//
// The arrival beat is RE-bound (PB-355 b2: the completed-move call passes 0, decompiled.c 7721,
// and table[0] = 0 clears the pin guard; the per-pass walk passes piece[0x836], 4532). The
// same-site cadence (shotEveryRounds = 2) is the port's pacing model - D-017's deliberate
// deviation, kept as the browser pacing choice. The site-change reset (combat.mjs:910-915:
// firstBeatAtSite = piece.militiaSite !== key, so an arriving piece's clock restarts at -1 and
// the beat is due at once) is the RE-bound arrival beat applied per site - grounded in the
// arrival, not a free-floating port invention. This card mints no ledger mark of either kind;
// the tension above is stated on the pin's face and carried by D-017's existing deviation note
// and PB-355's existing hit.
//
// Verify-first census: pb216/pb286/pb288 grade the militia at ONE static site (the 2-damage
// occupancy beat, its r12-r19 cadence, footprint reach, and a DEFENDER arriving/leaving not
// disturbing the OCCUPIER's beat). pb936 grades the unowned-site leg (20, kills, pins nobody).
// pb355 grades the pin store's ground guard and kind gating (does the beat pin, on what ground,
// what kind). None reads militiaSite / militiaRound / firstBeatAtSite - the per-site clock reset
// on the OCCUPIER changing sites (a piece marching from one enemy city to another) was dark on
// both remotes. No unmerged sibling owns it - each checked by branch + sha on the NAS bare:
// pb974-entrench-order-doors (c31c65a) is the entrench order door, pb977-combat-terrain-militia
// (d83fbc1) the combat pin lifecycle, pb859-move-pace-entrench (1af22e8) the entrench-tick
// terrain gate, pb862-capture-militia-repair-guard (815b44f) the capture-militia-repair doors.
//
// Arms (all through resolve() on a fixture match - no tick, no board extract, no server):
//   (pb991-site-change-fresh-beat)       A. a piece carrying city A's clock (militiaSite = keyA,
//                                          militiaRound = R-1, mid-cadence at A) standing on enemy
//                                          city B -> exactly one beat at B and the clock advanced
//                                          to B's key (the reset; without it the carried clock
//                                          would withhold the beat)
//   (pb991-same-city-window-holds)       B. the same piece at the city it last beat at, mid-window
//                                          (militiaRound = R-1) -> no beat (the clock carries; arm
//                                          A's beat is the reset, not a free hit every round)
//   (pb991-cadence-resumes-on-interval)  C. at the same city past the window (militiaRound = R-2)
//                                          -> one beat and the round stamp advances (arm B's
//                                          silence is the gate, not a dead path)
//   (pb991-first-arrival-stamps-both)    D. a piece with no prior clock at a fresh city -> one beat
//                                          and BOTH fields stamped for a later beat to read (the
//                                          arrival analog's stamping face)
//
// The fixture's two cities carry ids absent from web/data/footprints.json's measured dump, so
// each resolves to its own cell (placement.mjs:316-318, the dump-unknown answer placement gives)
// - the militia beat is per site regardless of how the footprint resolved. The amount, the
// cadence and the stamps are read from combatRules(), not literals.

import { resolve } from "../../server/combat.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb991_militia_site_clock";

const CITY_A = { id: 9001, kind: "city", owner: "red", name: "CityA", x: 100, y: 100 };
const CITY_B = { id: 9002, kind: "city", owner: "red", name: "CityB", x: 120, y: 100 };
const KEY_A = String(CITY_A.id);
const KEY_B = String(CITY_B.id);

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const cfg = combatRules();
  const max = Number(cfg.maxStrength);
  const owned = Number(cfg.militiaDamage);
  const R = 10;

  const unit = (id, x, y, extra = {}) => ({
    id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: max, maxStrength: max, ...extra,
  });
  const matchOf = (pieces, round) => ({
    era: "1986", round, clock: "running", pieces, sites: [{ ...CITY_A }, { ...CITY_B }],
    capitals: {}, sides: { blue: {}, red: {} }, foughtRound: -1, over: false, winner: null,
  });
  const militiaBeats = (piece, round) => {
    const events = resolve(matchOf([piece], round)) || [];
    return events.filter((e) => e && e.militia === true && e.target === piece.id);
  };

  // ---- A. site-change fresh beat (THE dark rung) ------------------------------------------------
  {
    const p = unit("blue:inf:a", CITY_B.x, CITY_B.y, { militiaSite: KEY_A, militiaRound: R - 1 });
    const shots = militiaBeats(p, R);
    want(shots.length === 1, "pb991-site-change-fresh-beat",
      "a piece arriving at a second enemy city on a carried clock drew " + shots.length
      + " militia beats, expected exactly 1 - the site-change reset is gone");
    want(shots.length === 1 && Number(shots[0].amount) === owned, "pb991-site-change-fresh-beat",
      "the fresh beat at the second city paid " + (shots[0] && shots[0].amount)
      + ", not the owned " + owned);
    want(p.militiaSite === KEY_B, "pb991-site-change-fresh-beat",
      "after the fresh beat the clock still reads " + p.militiaSite + ", not the new city's key " + KEY_B);
  }

  // ---- B. same-city window holds (control) ------------------------------------------------------
  {
    const p = unit("blue:inf:b", CITY_A.x, CITY_A.y, { militiaSite: KEY_A, militiaRound: R - 1 });
    const shots = militiaBeats(p, R);
    want(shots.length === 0, "pb991-same-city-window-holds",
      "a piece mid-window at the city it last beat at drew " + shots.length + " beats, expected 0 - "
      + "the per-site clock must carry, not fire every round");
  }

  // ---- C. cadence resumes on interval -----------------------------------------------------------
  {
    const p = unit("blue:inf:c", CITY_A.x, CITY_A.y, { militiaSite: KEY_A, militiaRound: R - 2 });
    const shots = militiaBeats(p, R);
    want(shots.length === 1, "pb991-cadence-resumes-on-interval",
      "a piece past the window at the same city drew " + shots.length + " beats, expected 1");
    want(p.militiaRound === R, "pb991-cadence-resumes-on-interval",
      "after the resumed beat the round stamp reads " + p.militiaRound + ", not " + R);
  }

  // ---- D. first arrival stamps both (the arrival analog's stamping face) ------------------------
  {
    const p = unit("blue:inf:d", CITY_A.x, CITY_A.y, {});
    const shots = militiaBeats(p, R);
    want(shots.length === 1, "pb991-first-arrival-stamps-both",
      "a fresh arrival at a city drew " + shots.length + " beats, expected 1");
    want(p.militiaSite === KEY_A && p.militiaRound === R, "pb991-first-arrival-stamps-both",
      "the arrival beat stamped site=" + p.militiaSite + " round=" + p.militiaRound
      + ", expected " + KEY_A + " / " + R + " for a later beat to read");
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb991 ok: the militia beat clock is per site - a piece arriving at a second enemy city "
    + "beats fresh on the carried-clock reset, the same city holds its window, the interval resumes "
    + "the cadence, and the arrival stamps both fields for the next beat");
}