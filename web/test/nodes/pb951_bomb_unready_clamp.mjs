// Node test for PB-951: the site-side unready bookkeeping on a bomb hit - the repeat-bomb
// clamp (air.mjs:1117-1120) and the facility no-write arm (:1093, :1117, :1134).
//
// What breaks if this node is removed: a repeat bomb on an already-unready site RESETS the
// production window from the current round instead of extending it from the existing readyRound
// (a bombed city recovers sooner than the archive's setter allows), or the clamp reads only the
// stale mark (a city bombed after its window expired stays unready from the old round), or a
// bombed type-5 oil field receives a readyRound write it must never get - the field's loss is
// oil (PB-153/PB-194), and marking it unready would cut its production for a strike that only
// cut oil.
//
// Rule, decoded (web/server/air.mjs, sendMission's bomb branch):
//   const facility = String(bombTarget.kind) === "facility";              (:1093)
//   if (!facility && bomb.unreadyRounds > 0) {                             (:1117)
//     const round = Number(match.round) || 0;
//     const base = Math.max(round, readyRoundOf(bombTarget));              (:1119)
//     bombTarget.readyRound = base + bomb.unreadyRounds;                   (:1120)
//   }
// MANUAL p.25 (a bombing run adds to the site's timer; FUN_1ac5_0dbe @ 1ac5:0dbe,
// decompiled.c 8768-8782, as pb157 decodes it) + p.27 (readiness). The unready config value
// itself carries ledger row R-59 (bombRules, OPEN pending DOSBox) - cited, not re-graded here.
//
// PORT DECISION (standing, pin header - no product mark; split carried as two R-53 LABEL lines): the archive's
// recovered setter principle is R-05 (UNVERIFIED_LEDGER, SETTLED/VERIFIED): FUN_1c0d_0cb4
// :9555-9559 ADDS to the existing value and clamps - "a plane already unready keeps the longer
// wait instead of having it shortened, which is the rule the port's config value has to mean."
// R-05 was read on the TRANSFER path; the site-side repeat-bomb read (base = the LATER of the
// current round and the existing readyRound, so an open window EXTENDS and a ready site
// RESTARTS from the current round) is this port's application of that stacked-setter principle
// to sites. The first-hit arm (round + 5 on a ready site) is the manual's own rule via pb157.
//
// Facility no-write arm: pb153 derives type-5 = oil field (bombing it costs oil, NOT cash,
// FUN_1ac5_0dbe 8768-8782); the tree already treats "an oil field marked unready" as a defect
// on the buy path (pb153:96). The bomb side of that derivation - a field never takes a
// readyRound write - is what arm (c) pins. The event's `unready: facility ? 0` side
// (:1134) is pinned by pb194:128, cited not re-pinned.
//
// Verify-first census at f4269a4: pb157's three readyRound assertions are all first-bomb
// (15 = round 10 + 5) and its Baku arm reads the oil meter, never the field's readyRound;
// no node test in the tree asserts a readyRound beyond the first window (the >15 census is
// buy/capture windows - economy.mjs:130, pb360:94 - not bomb-clamp windows); pb172's bomb
// is an order-id replay probe; pb205/pb872 carry no bombing at all. The seam is open.
//
// Arms (each failure names its own letter):
//   (a) pb951-first-window      - the first bomb on a ready city opens the window at the
//                                 current round + 5 (the manual's rule via pb157; the
//                                 baseline the clamp arms stand on).
//   (a) pb951-clamp-extend      - given the window a prior bomb left open (readyRound 15),
//                                 a bomb at round 12 extends from the existing readyRound
//                                 (15 -> 20), never resets from the current round (12 -> 17).
//   (b) pb951-window-restarts   - given a window that EXPIRED (readyRound 15, now round 20),
//                                 a bomb restarts from the current round (20 -> 25), never
//                                 from the stale mark (15 -> 20).
//   (c) pb951-facility-no-write - a bombed type-5 field never receives a readyRound write.
//
// Arms (a2)/(b) pre-set the site's readyRound instead of flying a real second mission: the
// clamp reads the mark, whatever left it there, and pre-setting isolates the clamp from the
// first bomb's own landing value - under a broken clamp a real second bomb would cascade the
// first bomb's wrong value into this arm and blur which arm caught what. The real chain is
// covered end to end by arm (a)'s first bomb (pb157's fixture pattern) + this pin's marks.

import { openMatch } from "../../server/match.mjs";
import { sendMission } from "../../server/air.mjs";

export const name = "pb951_bomb_unready_clamp";

function plane(id, side, x, y) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, inactiveUntil: 0,
  };
}

// pb157's board. All Red sites sit inside the restricted air radius of Blue's strip (pb178),
// as that rule requires of a mission target.
function board() {
  const match = openMatch("1986", []);
  // PB-491: this pin grades WARTIME orders; the 1986 board opens in the cold war.
  match.peace = { ...(match.peace || {}), active: false, coldWar: false };
  match.airRng = { state: 10359 };  // PB-468: grades the flown path, not the odds
  match.clock = "running";
  match.round = 10;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sides.red.fuel = 5000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 63, name: "Moscow", x: 83, y: 38, kind: "capital", type: 2, owner: "red" },
    { id: 12, name: "Kiev", x: 84, y: 41, kind: "city", type: 4, owner: "red" },
    { id: 30, name: "Minsk Base", x: 80, y: 44, kind: "base", type: 3, owner: "red" },
    { id: 64, name: "Baku Field", x: 76, y: 42, kind: "facility", type: 5, owner: "red" },
  ];
  match.pieces = [plane("blue:plane", "blue", 80, 40)];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 83, y: 38 } };
  return match;
}

export async function run() {
  // Arms collect instead of throwing on the first miss: the mutant battery grades the EXACT
  // set of red arms, so every arm must name itself in one pass.
  const reds = [];
  const eq = (tag, message, actual, expected) => {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) reds.push("(" + tag + ") " + message + ": " + a + " !== " + b);
  };
  const need = (tag, message, condition) => {
    if (!condition) reds.push("(" + tag + ") " + message);
  };
  const kiev = (match) => match.sites.find((s) => s.id === 12);

  // --- (a) the first bomb opens the window; a repeat bomb EXTENDS it ---------------------
  const a = board();
  const firstA = sendMission(a, "blue", "blue:plane", "bomb", { x: 84, y: 41 });
  need("pb951-first-window", "the first bombing run was refused: " + (firstA.error || ""), !firstA.error);
  eq("pb951-first-window", "the first bomb on a ready city opens the window at round 15",
    kiev(a).readyRound, 15);

  const a2 = board();
  kiev(a2).readyRound = 15;  // the mark a prior bomb left open
  a2.round = 12;
  const repeatA = sendMission(a2, "blue", "blue:plane", "bomb", { x: 84, y: 41 });
  need("pb951-clamp-extend", "the repeat bombing run was refused: " + (repeatA.error || ""), !repeatA.error);
  eq("pb951-clamp-extend",
    "a bomb on an open window extends from the existing readyRound (15 + 5 = 20), not from the current round (12 + 5 = 17)",
    kiev(a2).readyRound, 20);

  // --- (b) a bomb after the window expired RESTARTS from the current round ---------------
  const b = board();
  kiev(b).readyRound = 15;  // the mark has expired: round 20 is past it
  b.round = 20;
  const restartB = sendMission(b, "blue", "blue:plane", "bomb", { x: 84, y: 41 });
  need("pb951-window-restarts", "the bombing run was refused: " + (restartB.error || ""), !restartB.error);
  eq("pb951-window-restarts",
    "a bomb on a ready city restarts the window from the current round (20 + 5 = 25), not from the stale mark (15 + 5 = 20)",
    kiev(b).readyRound, 25);

  // --- (c) a bombed type-5 field never takes a readyRound write --------------------------
  const c = board();
  const raid = sendMission(c, "blue", "blue:plane", "bomb", { x: 76, y: 42 });
  need("pb951-facility-no-write", "the raid on the oil field was refused: " + (raid.error || ""), !raid.error);
  const field = c.sites.find((s) => s.id === 64);
  eq("pb951-facility-no-write",
    "the bombed field carries no unready write (its loss is oil - pb194:128 pins the event side, cited not re-pinned)",
    Boolean(field.readyRound), false);

  if (reds.length) throw new Error("PB-951 pin reds:\n" + reds.join("\n"));
}