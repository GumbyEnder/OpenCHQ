// pb695_reinforce_arm — the army pass's reinforce/march arm (3bd0 3760+, PM 14790 AC(1)-(6)).
//
// THE RULE (decompiled.c 7f4a… md5 547f99f909c3e6dc737f71219cefc207)
//   The card was filed from the PB-687 comment's phrase "the merge/reinforce arm at 3760+". Nothing
//   merges: every write to the strength byte 0x89e in the export is a placement, a creation, a
//   landing loss, a drain, a recovery or a kill, and none reads a second unit's record (GROUNDWORK.md
//   §1, verified independently by frodo in room 14784). The arm is an ORDER WORD on `0x3650 + 2i`
//   (high byte the mode, low byte the target), three arms that act on it, and two admission tests.
//
//   The order word:
//     0x100 "answers this site" - stamped at 1773 `= param_1 | 0x100`
//     0x200 "ordered onto a site" - stamped at 2514 `= param_2 | param_4` (param_4 = 0x200)
//     0x400 "moving"          - 2623 `= uVar2 & 0xff | 0x400`
//     0x80  low-byte bit 7: the target is a UNIT slot, not a site - 3766 / 3772
//   The executor (ai_command_process, 3683-3868):
//     3741-3745  0x400 on its target (`(char)local_c == (char)local_6`, `local_c >> 8 < 6`) at
//                strength exactly 0x64 ('d') collapses the word to the bare site id;
//     3765-3778  0x200 with 0x80 set: the chase partner's slot is empty -> word zeroed (3773) and
//                the piece re-paths only under 0x50 (3775);
//     3780-3797  0x100: re-target when the site is enemy-owned (3790), its score is positive (3791),
//                or the score gap from where it stands is under 6 (3792); the mode bits drop when
//                it has no order on file (3781-3784) or stands on the target (3785-3788).
//   The two admission caps:
//     1701  0x31: a MOVING unit is re-taskable only above 49; an idle one takes no strength test.
//     3831  0x3d: a neutral site that is not a facility refuses a mover under 61.
//   And the duplicate scan (3834-3846): a friendly already ordered to the same neutral site inside
//   `(radius + 10)²` with `(order & 0x2ff) == (site | 0x200)` stops the dispatch, and a refusal
//   returns before `execute_movement` so it spends no verb (1216-1218, 3403-3420).
//
// PORT DECISION (stated, not hidden): the port's site ids are not a byte, so the word is a record
// `{mode, site, unit}` and the exe's masks are applied to `mode`. The high byte of the position word
// that sizes the dedupe radius is the acting piece's proximity BAND to its nearest site
// (`modify_movement_cost` @ 23aa:0ba2 over the DS:0x2078 ladder; FUN_188b_0bd4), so the pad is
// `(band + 10)²` — 100 on a piece standing on a site. PB-703 retired the PB-695 substitute that used
// the site's own defence radius; the arms below were re-graded at the recovered band.
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB695-stamp      on the real 1986 board a defence dispatch stamps 0x100 with the site id, and
//                    every bot_defend row's piece carries it (1773, 0bd6's 1190 dispatch)
//   PB695-kept       the next pass leaves the 0x100 word alone while the unit is under way, so the
//                    order survives the turn boundary (3780-3788)
//   PB695-arrival64  a marching unit standing on its ordered site at strength 100 collapses to the
//                    bare site id; at 99 it keeps 0x600 (3742's `== 'd'`)
//   PB695-dedupe     a friend already marched at the neutral site inside (band+10)² stops a second
//                    dispatch (3842-3846); the band is the sender's, from its nearest site
//   PB695-dedupe-pad the pad is graded at the last cell the band allows (14² = 196 for a sender
//                    4 cells off a site, band 4): 14 cells suppresses, 15 does not
//   PB695-dedupe-far the same friend one cell outside that pad does not
//   PB695-mask100    a unit ANSWERING the site (0x100) does not suppress a march - the mask is
//                    0x2ff, so bit 8 is outside it (3838)
//   PB695-mask300    a unit carrying both words (0x300) DOES suppress: 0x300 & 0x2ff == 0x200
//   PB695-divert49   a mover at 49 is refused by the gate, at 50 admitted, and an idle unit takes no
//                    strength test at all (1701)
//   PB695-verbs      a refused 0x200 dispatch costs one verb fewer than an accepted one (3862)
//   PB695-floor61    at 50 (divertible) the neutral non-facility site refuses; at 61 it accepts, and
//                    a subtype-5 facility is exempt at 50 (3829-3833)
//   PB695-chase50    a dead chase partner clears the word; the piece re-paths at 79, not at 80 (3775)
//
// Mutants that must red this file: web/test/mutants/pb695_reinforce_arm_mutants.py
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import {
  aiCommandProcess,
  dispatchGates,
  diversionAllowed,
  orderOf,
  ordersFor,
  siteOrderHolder,
  stampOrder,
} from "../../server/bot.mjs";

export const name = "pb695_reinforce_arm";

function piece(id, x, y, extra = {}) {
  return { id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100, ...extra };
}

const rows = (events, type) => events.filter((event) => event && event.type === type);
const verbs = (events) => rows(events, "bot_buy").length + rows(events, "bot_garrison").length +
  rows(events, "bot_facility").length + rows(events, "bot_defend").length +
  rows(events, "bot_order").length;

// A hand board: HOME (own city, the capital) and NEAR (own city, the threatened one), a neutral
// TOWN and a neutral FIELD (subtype 5, the facility exemption), and the enemy capital.
//   {id, x, y, kind, type, owner}
function fixture(options = {}) {
  const sites = [
    { id: 10, name: "HOME", x: 20, y: 30, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "NEAR", x: 46, y: 44, kind: "city", type: 4, owner: "blue" },
    { id: 50, name: "NEUTRAL TOWN", x: 40, y: 30, kind: "city", type: 4, owner: null },
    { id: 70, name: "NEUTRAL FIELD", x: 46, y: 34, kind: "facility", type: 5, owner: null },
    { id: 40, name: "FOE", x: 60, y: 30, kind: "capital", type: 1, owner: "red" },
  ];
  const match = {
    era: "1986",
    sites,
    pieces: options.pieces ? options.pieces() : [
      piece("blue:mover", 52, 44, { strength: options.strength ?? 50, path: [{ x: 53, y: 44, pace: 1 }] }),
      { id: "red:1", side: "red", domain: "land", kind: "infantry", x: 47, y: 44, path: [],
        pace: 1, strength: 100, maxStrength: 100 },
    ],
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

function site(match, id) {
  return match.sites.find((row) => row && Number(row.id) === Number(id));
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // ---- PB695-stamp: the real 1986 board stamps the defensive word --------------------------
  const real = () => {
    const match = openMatch("1986", matchSites("1986"), { seed: 7 });
    match.seats = { blue: { username: "Bot", kind: "bot" }, red: { username: "Ada", kind: "human" } };
    return match;
  };
  {
    const match = real();
    const events = ordersFor(match, "blue");
    const defends = rows(events, "bot_defend");
    must(defends.length > 0, "PB695-stamp: the real 1986 board produced no defence dispatch to grade");
    for (const row of defends) {
      const unit = match.pieces.find((row2) => row2.id === row.pieceId);
      const order = orderOf(unit);
      must(order && (order.mode & 0x100) === 0x100,
        "PB695-stamp: " + row.pieceId + " was dispatched without the 0x100 order word (1773): " +
        JSON.stringify(order));
      must(order && (order.mode & 0x400) === 0x400,
        "PB695-stamp: the dispatch is a started move and must carry 0x400 too (2623): " +
        JSON.stringify(order));
      must(Number(order.site) === Number(row.site),
        "PB695-stamp: the order names site " + order.site + " but the dispatch answered " + row.site);
    }

    // ---- PB695-kept: the word survives the turn boundary while the unit walks --------------
    const second = ordersFor(match, "blue");
    for (const row of defends) {
      const unit = match.pieces.find((row2) => row2.id === row.pieceId);
      const order = orderOf(unit);
      must(order && (order.mode & 0x100) === 0x100,
        "PB695-kept: " + row.pieceId + " lost the answering word on the next pass: " + JSON.stringify(order));
      must(rows(second, "bot_defend").every((again) => again.pieceId !== row.pieceId ||
        Number(orderOf(match.pieces.find((row2) => row2.id === again.pieceId))?.site) === Number(row.site)),
        "PB695-kept: a second pass re-pointed " + row.pieceId + " at a different site without re-stamping");
    }
  }

  // ---- PB695-arrival64: the arrival byte is strength exactly 100 ---------------------------
  {
    const arrived = (strength) => {
      const match = fixture({ pieces: () => [
        piece("blue:march", 40, 30, { strength, order: { mode: 0x600, site: 50 },
          orderCell: { x: 40, y: 30 } }),
      ] });
      const unit = match.pieces[0];
      const events = [];
      const result = aiCommandProcess(match, "blue", unit, events);
      return { unit, result, events };
    };
    const full = arrived(100);
    must(orderOf(full.unit).mode === 0,
      "PB695-arrival64: a strength-100 unit standing on its ordered site kept the moving word: " +
      JSON.stringify(orderOf(full.unit)));
    must(Number(orderOf(full.unit).site) === 50,
      "PB695-arrival64: the collapse dropped the site id instead of keeping it (3744-3745)");
    must(rows(full.events, "bot_order_collapsed").length === 1,
      "PB695-arrival64: no bot_order_collapsed row for the arrival");
    const short = arrived(99);
    must(orderOf(short.unit).mode === 0x600,
      "PB695-arrival64: a strength-99 unit cleared its moving word; 3742 reads `== 'd'`: " +
      JSON.stringify(orderOf(short.unit)));
  }

  // ---- PB695-dedupe / -dedupe-far / -mask100 / -mask300 ------------------------------------
  {
    const town = (holder, holderAt, options = {}) => {
      const match = fixture({ pieces: () => [
        piece("blue:holder", holderAt.x, holderAt.y, { order: holder, orderCell: { x: 40, y: 30 } }),
        piece("blue:sender", 36, 30, { strength: options.strength ?? 100 }),
      ] });
      return { match, gate: dispatchGates(match, "blue", match.pieces[1], site(match, 50)) };
    };
    const near = town({ mode: 0x200, site: 50 }, { x: 38, y: 30 });
    must(!near.gate.ok && /PB695-dedupe/.test(near.gate.reason),
      "PB695-dedupe: a friend already marched at the neutral town did not stop the second dispatch: " +
      JSON.stringify(near.gate));
    must(siteOrderHolder(near.match, "blue", site(near.match, 50), null, near.match.pieces[1]) !== null,
      "PB695-dedupe: siteOrderHolder did not find the friend inside (band + 10)²");

    // The pad is only visible past the band's own square: the sender stands 4 cells off NEUTRAL TOWN
    // (d² = 16 -> band 4), so the pad is (4 + 10)² = 196. A friend 14 cells away (d² = 196) is the
    // last cell that suppresses; 15 (d² = 225) is out. That is the row the no-pad mutant reds.
    const padded = town({ mode: 0x200, site: 50 }, { x: 40 + 14, y: 30 });
    must(!padded.gate.ok && /PB695-dedupe/.test(padded.gate.reason),
      "PB695-dedupe-pad: a friend 14 cells away is inside (band + 10)² = 196 and must suppress: " +
      JSON.stringify(padded.gate));

    // (band + 10)² = 196 for this sender: 15 cells away (d² = 225) is outside it.
    const far = town({ mode: 0x200, site: 50 }, { x: 40 + 15, y: 30 });
    must(far.gate.ok, "PB695-dedupe-far: a friend 15 cells away still suppressed the dispatch: " +
      JSON.stringify(far.gate));

    const answering = town({ mode: 0x100, site: 50 }, { x: 38, y: 30 });
    must(answering.gate.ok,
      "PB695-mask100: a unit ANSWERING the site (0x100) suppressed a march; 0x2ff excludes bit 8: " +
      JSON.stringify(answering.gate));

    const both = town({ mode: 0x300, site: 50 }, { x: 38, y: 30 });
    must(!both.gate.ok && /PB695-dedupe/.test(both.gate.reason),
      "PB695-mask300: a unit carrying 0x300 must match the scan (0x300 & 0x2ff == 0x200): " +
      JSON.stringify(both.gate));
  }

  // ---- PB695-divert49: 1701's cap on the gate -----------------------------------------------
  // The cap is graded at the gate that a dispatch calls, on the constructed 49/50 pair the PM's
  // 14790 AC(3)+(4) names. It is not graded through defendSites: that candidate set stays "idle"
  // in this cut (the port's army march aims at cells and carries no site order, so 1474's admission
  // clause has nothing to read on a marcher - see the module note).
  {
    const mover = (strength) => {
      const match = fixture({ pieces: () => [
        piece("blue:mover", 52, 44, { strength, path: [{ x: 53, y: 44, pace: 1 }] }),
      ] });
      // An enemy site: the 61 floor is a NEUTRAL-site test (3829-3831), so it cannot confound the
      // divert row.
      return { match, gate: dispatchGates(match, "blue", match.pieces[0], site(match, 40)) };
    };
    const at49 = mover(49);
    must(!at49.gate.ok && /PB695-divert/.test(at49.gate.reason),
      "PB695-divert49: a strength-49 mover passed the gate; 1701 reads `0x31 < strength`: " +
      JSON.stringify(at49.gate));
    must(mover(50).gate.ok, "PB695-divert49: a strength-50 mover was refused by the divert cap (1701)");

    // An IDLE unit takes no strength test at all (1701 is about diverting a mover).
    const idle = fixture({ pieces: () => [piece("blue:idle", 52, 44, { strength: 12 })] });
    must(dispatchGates(idle, "blue", idle.pieces[0], site(idle, 40)).ok,
      "PB695-divert49: an idle strength-12 unit was strength-tested; 1701 has no test for an idle unit");
  }

  // ---- PB695-verbs: a refused dispatch spends nothing, an accepted one spends one -----------
  {
    // The facility pass is the port's live 0x200 dispatch. With a friend already marched at the
    // neutral field (subtype 5, so the 61 floor cannot be the reason), the pass refuses on 3842 and
    // the whole turn issues exactly one verb fewer than the same board without that friend.
    const run = (withHolder) => {
      const match = fixture({ pieces: () => [
        ...(withHolder ? [piece("blue:holder", 44, 34, { order: { mode: 0x200, site: 70 },
          orderCell: { x: 46, y: 34 }, path: [{ x: 45, y: 34, pace: 1 }] })] : []),
        piece("blue:sender", 42, 36, { strength: 100 }),
      ] });
      const events = ordersFor(match, "blue");
      return { match, events, facility: rows(events, "bot_facility"), verbs: verbs(events) };
    };
    const free = run(false);
    const blocked = run(true);
    must(free.facility.length === 1,
      "PB695-verbs: the control board filed no bot_facility row to compare against: " +
      JSON.stringify(free.events.map((row) => row.type)));
    must(blocked.facility.length === 0,
      "PB695-verbs: a friend already marched at the neutral field did not stop the mission (3842)");
    must(blocked.events.some((row) => row.type === "bot_skip" && /PB695-dedupe/.test(String(row.reason))),
      "PB695-verbs: the refusal was not reported as the 3842 duplicate scan: " +
      JSON.stringify(blocked.events.filter((row) => row.type === "bot_skip").map((row) => row.reason)));
    // A refusal returns before execute_movement, so it spends nothing of its own: the slot it would
    // have used is still there for the march, which is why the totals match and the blocked board
    // files the army's order where the mission would have been (1216-1218, 3402-3420).
    must(free.verbs === blocked.verbs && blocked.verbs <= 3,
      "PB695-verbs: a refusal must not cost a verb of its own (free " + free.verbs + ", blocked " +
      blocked.verbs + ", cap 3)");
    must(rows(blocked.events, "bot_order").some((row) => row.pieceId === "blue:sender"),
      "PB695-verbs: the slot the refused mission did not spend was not handed to the march: " +
      JSON.stringify(blocked.events.map((row) => row.type + ":" + (row.pieceId || ""))));
  }

  // ---- PB695-floor61: the neutral, non-facility floor and its facility exemption -----------
  {
    const gate = (siteId, strength) => {
      const match = fixture({ pieces: () => [
        piece("blue:sender", 36, 30, { strength }),
      ] });
      return dispatchGates(match, "blue", match.pieces[0], site(match, siteId));
    };
    const refused = gate(50, 50);
    must(!refused.ok && /PB695-floor/.test(refused.reason),
      "PB695-floor61: a strength-50 unit was sent at a neutral city; 3831 needs 0x3d: " +
      JSON.stringify(refused));
    must(gate(50, 61).ok, "PB695-floor61: strength 61 was still refused at a neutral city");
    must(gate(70, 50).ok,
      "PB695-floor61: a subtype-5 facility did not exempt a strength-50 mover (3829-3833)");
  }

  // ---- PB695-chase50: a dead chase partner, and 3775's re-path threshold -------------------
  {
    const chase = (strength) => {
      const match = fixture({ pieces: () => [
        piece("blue:chaser", 40, 30, { strength, order: { mode: 0x280, site: 50, unit: "blue:gone" } }),
      ] });
      const unit = match.pieces[0];
      const events = [];
      const result = aiCommandProcess(match, "blue", unit, events);
      return { unit, result, events };
    };
    const gone = chase(79);
    must(orderOf(gone.unit).mode === 0,
      "PB695-chase50: a dead chase partner did not clear the order word (3773): " +
      JSON.stringify(orderOf(gone.unit)));
    must(gone.result && gone.result.repath === true,
      "PB695-chase50: a strength-79 unit did not re-path on a dead partner (3775)");
    const strong = chase(80);
    must(strong.result && strong.result.repath === false,
      "PB695-chase50: a strength-80 unit re-pathed; 3775 reads `< 0x50` (80)");
  }
}
