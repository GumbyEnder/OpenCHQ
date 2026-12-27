// pb1018_air_dispatch_port_choice_characterization — PB-1018: the THREE port choices Q86
// recorded for the AI's air dispatch (FUN_107e_1bec @ web/server/bot.mjs:2373 airDispatch),
// characterized as the code does them TODAY. Card queued 2026-12-27 06:40 ET, assigned
// #19901, base 2641689. Source: vault Open RE Questions Q86. Tests-only, branch-only,
// zero product bytes: bot.mjs is READ here, never changed.
//
// REMAKE CHARACTERIZATION, NOT EXE CONFIRMATION. Every arm below carries the label
//   "remake characterization; exe unmeasured per Q86"
// The exe reads are unread — DOSBox breakpoint 107e:1199 owed for Q86 item 1, the
// 0xe78c >> 2 meaning owed for item 2 — so nothing here claims the exe does what the port
// does. When the DOSBox answers land, a disagreement shows up here as a deliberate,
// visible change: the pin reds on its named arm, and the card says which read moved.
//
// Code read at base 2641689 (AC1 citations):
//   dispatch:    web/server/bot.mjs:2373 airDispatch (FUN_107e_1bec) — returns 1 the moment
//                ONE order is queued and 0 when none was (1906-1947 per the PB-788 header;
//                the leftover plane LAUNCHES at verb 6 and nothing else queues per pass).
//   accounting:  ordersFor :2522; the 1197 gate :2697-2705 — `spent < budget && !airFired`,
//                then airAsked += 1, airSpend captured, airDispatch, and
//                `if (airActions > 0) { spent += airActions; airFired = 1; }`: a 0 return
//                adds NOTHING to the counter and fires nothing; the 1241 tail beat
//                :2738-2745 repeats the shape for airTailDispatch; budget is
//                spareActionPassCap() = 3; the trace fields :2772-2781 carry airAsked,
//                airFired, airSpend, tailAirAsked, tailAirFired and localC for the test
//                legs to read. A pass that spends nothing else closes at localC 0.
//   berths:      siteAirBerths :2257-2260 — an OPTIONAL site.berths field; ABSENT answers
//                Infinity, "never a number this file invented" (0xe78c >> 2 is the exe's
//                read and its meaning is unread). The only door is airBestSite :2282-2287:
//                a HARD-threatened site (threat < -10) is skipped when
//                `siteAirBerths(row.site) < based + 1`, based = own aircraft whose
//                airHomeSite is that site. The cap counts based planes plus one.
//   bound:       AIR_SITE_RECORDS = 0x40 :2220, applied at airSiteScores :2240
//                (`if (index >= AIR_SITE_RECORDS) break`) AFTER the dock skip :2238 — the
//                named order is `match.sites` minus docks (PB-320), so a dock never
//                consumes an index. Only sites 0..0x3f score (exe 1851-1869).
//   constants:   AIR_TABLE_SLOTS 0x1e :2219, AIR_SITE_RECORDS 0x40 :2220, AIR_PLANE_BONUS 5
//                :2221, AIR_STRIKE_GAP 0x14 :2222, AIR_STRIKE_NEAR 0x41 :2223.
//
// CENSUS (AC1) — what already grades this domain, and what is dark:
//   pb788_air_dispatch: (a0) the five constants; (a1/a1b) the score row's arithmetic; (a2)
//     the launch (verb 6); (a3) the strike (verb 7); (a4) an idle board answers 0 at the
//     airDispatch level; (a5) the 0x1e table bound; (a6) the PLAIN 0x40 named-index bound —
//     a threatened site at index 63 launches, the same at 64 never does — on a fixture
//     with NO docks; (a7) one accepted order per pass; (a8) the <3 cap, the gate never
//     ASKED once the counter is full.
//   pb805_air_beat: the site-loop shape; visit-cap grades a dry round closing at local_c 0
//     — ground spend ZERO. pb806_tail_air: the 1241 tail; tail-decline grades a declined
//     tail at localC 0 — ground spend ZERO; boundary-flies grades loop-2 + declined ask +
//     the tail FIRING (final 3). pb791/pb792/pb1012: the aircraft BUY lane, not dispatch.
//     pb796/pb798: witness events. pb526: the transfer charge. t029: the air predicate.
//   Siblings checked on both remotes (ls-remote, filtered on air/dispatch/berth/q86/pb10*):
//     pb1015-air-designation-reach-too-far (ACCEPTED #45, head 334d752, unmerged) grades
//     the designation "Too far" circles — zero references to airDispatch, siteAirBerths,
//     AIR_SITE_RECORDS, ordersFor or berths; cited, its lane owns it. pb1017 (b16c42a) is
//     the nuke capital guard, a different lane. No other pb* branch on either remote
//     carries a dispatch-port pin.
//   DARK RUNGS this pin adds (fixture measurements taken on the clean tree before the pin
//     written; the darkness probe was then measured at the tip over the FULL census of
//     31 door-calling pins - 26 gradeable by the no-server runner, 4 excluded and disclosed
//     in the probe log: three wire pins that fail honestly without a server, and pb380's
//     seeded-run diverging under the runner; results on file at
//     /mnt/nas/host-ops/openchq/pb1018/darkness-probe.stdout):
//     (1) the ordersFor-level 0-return accounting WITH a non-zero ground spend: the M-1
//         mutant reddens 6 of the 26 measured pins (pb701, pb791, pb805, pb806, pb807,
//         t015) through buy/march/loop side effects, but no existing pin pairs a declined
//         air ask with ground spend > 0 and reads the trace's localC back as the claim —
//         pb805 and pb806's decline boards all close at 0;
//     (2) the EXPLICIT site.berths cap: M-2 reddens NOTHING in the 26-pin census - zero
//         corroborations. siteAirBerths has ZERO test references at base and no fixture has
//         ever set site.berths; the coded cap (berths < based + 1 skips, based + 1 admits)
//         is fully dark; the absent side is only corroborated indirectly (pb788 a2/a6/a7
//         launch on absent-berth boards);
//     (3) the dock-skip inside the named index: M-3 reddens only pb788 (its (a6) arm, on
//         the plain dock-free bound), so the PB-320 "match.sites minus docks" half of the
//         0x40 bound was dark.
//   Everything else here belongs to pb788/pb805/pb806; this pin is the Q86 characterization
//   of the same three functions, labelled for the open DOSBox reads.
//
// Arm failures are COLLECTED, not thrown first-fail: the battery grades the EXACT arm set
// each mutant reds through BOTH legs (standalone _only.mjs and the in-suite
// OPENCHQ_NODES_ONLY ctx), pb416's pattern. All arm verdicts were MEASURED on the clean
// tree at base before this pin was written (fixture probe, scratch copy; numbers below are
// the measurements, not guesses).
//
// Mutants: web/test/mutants/pb1018_air_dispatch_port_choice_characterization_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1018_air_dispatch_port_choice_characterization.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1018_air_dispatch_port_choice_characterization.mjs node web/test/run.mjs

import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import {
  AIR_STRIKE_GAP, airDispatch, airHomeSite, airSiteScores, ordersFor, siteThreat,
} from "../../server/bot.mjs";

export const name = "pb1018_air_dispatch_port_choice_characterization";

const BOT = "red";
const FOE = "blue";

const failures = [];

function armFail(arm, message) {
  failures.push(arm + ": " + message);
}

function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}

function eq(arm, what, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) armFail(arm, what + ": " + a + " !== " + b);
}

// ---- fixtures: the pb806/pb788 idiom. String piece ids like every other piece:
// transferPlane matches piece.id === String(pieceId), and the pin reads the moved plane
// back by id. Non-zero site type: a type 0 reads as a ruin to siteTypeOf. cash 0 everywhere
// — the buy is refused at its floor, so every action on the board is a ground or air
// action, and the accounting is clean.
function piece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, ...extra,
  };
}

function plane(id, x, y, extra = {}) {
  return {
    id: BOT + ":plane:" + id, side: BOT, domain: "air", kind: "aircraft", x, y, path: [],
    pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: 0, ...extra,
  };
}

function siteRow(id, x, y, owner, kind = "city", extra = {}) {
  return { id, name: "S" + id, x, y, owner, kind, type: 3, ...extra };
}

function board(sites, pieces, cash = 0) {
  const match = warMatch("1942", matchSites("1942"), { seed: 32 });
  seedOwners(match);
  match.sites = sites;
  match.pieces = pieces;
  match.round = 5;
  match.sides[BOT].level = 3;
  match.sides[BOT].cash = cash;
  return match;
}

const count = (events, type) => (events || []).filter((e) => e && e.type === type).length;

export async function run() {
  // ---- A: the air arm returns 0 and the pass closes at what the ground pass spent.
  // Label: remake characterization; exe unmeasured per Q86. Q86 item 1: "A 0 return from
  // the air arm adds 0 to local_c and spends none of 0bd6's three action slots" — the exe
  // side is unread (DOSBox breakpoint 107e:1199 owed); this grades the port's own
  // accounting: the gate is ASKED (1197 does not know the answer yet), the counter is
  // untouched, and the tail is asked and declined the same way.
  {
    // Fresh objects per board: ordersFor mutates the pieces it spends (the garrison pin
    // consumes the holder's order), and a shared fixture would let the first board's spend
    // leak into the control's. The probe measured fresh-per-call; the pin does the same.
    const armABoard = (withPlane) => {
      const home = siteRow(0, 100, 100, BOT);
      const contested = siteRow(300, 60, 60, BOT);
      const park = siteRow(2, 5, 5, BOT);
      const enemy = [];
      for (let i = 0; i < 10; i += 1) {
        enemy.push(piece("ce" + i, FOE, "infantry", contested.x + 1 + i, contested.y));
      }
      const defender = piece("def0", BOT, "infantry", contested.x, contested.y + 6);
      const holder = piece("hold", BOT, "infantry", park.x, park.y,
        { orderCell: { x: park.x, y: park.y }, strength: 100 });
      // inactiveUntil 10 against round 5: the plane is a full 5 rounds out — 0x14's ready
      // gate declines it, so airDispatch answers 0 with the site rows already computed.
      const pieces = enemy.concat([defender, holder]);
      if (withPlane) pieces.push(plane(0, home.x, home.y, { inactiveUntil: 10 }));
      return board([home, contested, park], pieces);
    };
    const withAir = armABoard(true);
    const traceU = {};
    const eventsU = ordersFor(withAir, BOT, { trace: traceU });
    const defends = count(eventsU, "bot_defend");
    const holds = count(eventsU, "bot_garrison");
    eq("A", "the ground pass fired its two rows", [defends, holds], [1, 1]);
    eq("A", "the air gate was asked once", traceU.airAsked, 1);
    eq("A", "the air gate did not fire", traceU.airFired, 0);
    eq("A", "the ask came after the ground spend", traceU.airSpend, 2);
    eq("A", "the tail was asked once", traceU.tailAirAsked, 1);
    eq("A", "the tail did not fire", traceU.tailAirFired, 0);
    eq("A", "no air row was filed", count(eventsU, "bot_air"), 0);
    eq("A", "no march order was filed", count(eventsU, "bot_order"), 0);
    eq("A", "the pass closed at what the ground pass alone spent", traceU.localC, defends + holds);
    eq("A", "the closing count is the measured 2", traceU.localC, 2);
    // The control: the same board with the air arm absent entirely. The 0-return board and
    // the no-air board close at the SAME count — the declined ask spent nothing.
    const withoutAir = armABoard(false);
    const traceG = {};
    ordersFor(withoutAir, BOT, { trace: traceG });
    eq("A", "the air board closes at the no-air board's count", traceU.localC, traceG.localC);
    // And the charging plane never moved: a 0 return spends nothing on the piece either —
    // no transfer, no strike, no readiness burn (pb788 (a4) grades the idle-board side).
    const jet = withAir.pieces.find((p) => p.id === BOT + ":plane:0");
    eq("A", "the charging plane never moved", [jet.x, jet.y, jet.inactiveUntil], [100, 100, 10]);
  }

  // ---- B: the berth cap, absent vs explicit. Label: remake characterization; exe
  // unmeasured per Q86. Q86 item 2: siteAirBerths reads an optional site.berths and is
  // unlimited when it's absent (exe 0xe78c >> 2 meaning unread; no invented number here).
  // The coded cap is pinned AS CODED: airBestSite skips a HARD-threatened site when
  // berths < based + 1. Four sub-boards: absent, 0, 1-with-a-plane-based, 1-with-none.
  {
    const home = siteRow(0, 100, 100, BOT);
    const mk = (berths, bOnBest) => {
      const best = siteRow(1, 150, 100, BOT, "city", berths === null ? {} : { berths });
      const enemy = [];
      for (let i = 0; i < 8; i += 1) {
        enemy.push(piece("be" + i, FOE, "infantry", best.x + 1 + i, best.y));
      }
      const a = plane(0, home.x, home.y);
      // bOnBest: plane 1 stands ON the best site (based = 1). Otherwise it stands beside
      // home with no site under it, so airHomeSite answers null and based = 0.
      const b = bOnBest ? plane(1, best.x, best.y) : plane(1, home.x + 1, home.y);
      const match = board([home, best], enemy.concat([a, b]));
      const rows = airSiteScores(match, BOT);
      const events = [];
      const actions = airDispatch(match, BOT, events);
      const jet = match.pieces.find((p) => p.id === BOT + ":plane:0");
      return { match, best, rows, events, actions, jet };
    };
    // (i) ABSENT berths + one plane based: the site scores, the launch routing is live, and
    // the plane launches — the absent read is Infinity and the cap never bites.
    const absent = mk(null, true);
    eq("B", "the absent-berth fixture scores the site once", absent.rows.length, 1);
    must("B", absent.rows[0] && absent.rows[0].threat < -10,
      "the fixture's best site is no longer hard-threatened; the berth door is not live");
    must("B", absent.rows[0] && absent.rows[0].score >= AIR_STRIKE_GAP,
      "the fixture's best site no longer clears the strike gap; the launch routing is not live");
    eq("B", "the absent-berth dispatch spent one action", absent.actions, 1);
    eq("B", "the absent-berth dispatch launched", count(absent.events, "transfer"), 1);
    eq("B", "the plane now sits on the best site", [absent.jet.x, absent.jet.y], [150, 100]);
    must("B", airHomeSite(absent.match, BOT, absent.jet) === absent.best,
      "the launch did not write the air-home byte (0x1382)");
    // (ii) EXPLICIT berths=0 + one plane based: 0 < 0 + 1, the site STILL SCORES (the cap
    // is a selection door, not a scoring door) but selection refuses it.
    const zero = mk(0, true);
    eq("B", "the berths=0 fixture still scores the site", zero.rows.length, 1);
    eq("B", "the coded cap refused the site: no action", zero.actions, 0);
    eq("B", "the coded cap refused the site: no transfer", count(zero.events, "transfer"), 0);
    eq("B", "the plane stayed home", [zero.jet.x, zero.jet.y], [100, 100]);
    // (iii) EXPLICIT berths=1 + one plane based: 1 < 1 + 1 still skips — the cap counts the
    // BASED planes, it is not "at least one berth ever".
    const oneBased = mk(1, true);
    eq("B", "berths=1 with one plane based still caps",
      [oneBased.actions, count(oneBased.events, "transfer")], [0, 0]);
    // (iv) EXPLICIT berths=1 + ZERO planes based: 1 < 0 + 1 is false — one free berth
    // admits the incoming plane. The +1 is the coded boundary.
    const oneFree = mk(1, false);
    eq("B", "berths=1 with no plane based admits the launch",
      [oneFree.actions, count(oneFree.events, "transfer")], [1, 1]);
    eq("B", "the admitted plane launched to the best site",
      [oneFree.jet.x, oneFree.jet.y], [150, 100]);
  }

  // ---- C: the 0x40 named-index bound WITH docks in the list. Label: remake
  // characterization; exe unmeasured per Q86. Q86 item 3: only site indices 0..0x3f score,
  // applied to the NAMED site order — match.sites minus docks (PB-320). pb788 (a6) owns the
  // plain bound on a dock-free fixture; this arm puts three docks IN the list, so a fixture
  // where docks consumed indices would push the watched site to named index 66 — past the
  // bound — and the control would red. The skip is a wire here, not a comment. The watched
  // site carries explicit berths=4 so arm B's door cannot interfere with this arm's bound
  // grading (the two doors stay orthogonal).
  {
    const docks = [
      siteRow(900, 5, 5, BOT, "dock"),
      siteRow(901, 6, 5, BOT, "dock"),
      siteRow(902, 7, 5, BOT, "dock"),
    ];
    const home = siteRow(0, 100, 100, BOT);
    const filler = [];
    for (let i = 0; i < 62; i += 1) {
      filler.push(siteRow(10 + i, 10 + (i % 20), 20 + Math.floor(i / 20), BOT));
    }
    const watched = siteRow(200, 150, 100, BOT, "city", { berths: 4 });
    const quiet = siteRow(201, 10, 10, BOT);
    const mk = (inside) => {
      const enemy = [];
      for (let i = 0; i < 7; i += 1) {
        enemy.push(piece("we" + i, FOE, "infantry", watched.x + 1 + i, watched.y));
      }
      const jet = plane(0, home.x, home.y);
      // inside: docks(3) + home + 62 fillers + watched -> the watched site sits at NAMED
      // index 63. outside: an unthreatened quiet site takes 63, the watched site 64.
      const sites = inside
        ? docks.concat([home], filler, [watched])
        : docks.concat([home], filler, [quiet, watched]);
      const match = board(sites, enemy.concat([jet]));
      const rows = airSiteScores(match, BOT);
      const events = [];
      const actions = airDispatch(match, BOT, events);
      return { match, rows, events, actions, jet: match.pieces.find((p) => p.id === BOT + ":plane:0") };
    };
    // Named index 63, three docks deep: the docks did not consume the index, the site
    // scored, and the plane launched at it.
    const inside = mk(true);
    eq("C", "the site three docks deep at named index 63 scores once", inside.rows.length, 1);
    eq("C", "its named index is 63, not 66 - the docks did not consume it",
      inside.rows[0] && inside.rows[0].index, 63);
    eq("C", "the scored site is the watched one", inside.rows[0] && inside.rows[0].site.id, 200);
    eq("C", "the named-index-63 dispatch spent one action", inside.actions, 1);
    eq("C", "the named-index-63 dispatch launched", count(inside.events, "transfer"), 1);
    eq("C", "the plane launched to the watched site", [inside.jet.x, inside.jet.y], [150, 100]);
    // Named index 64: the walk breaks before it. The quiet site at 63 is own but
    // unthreatened, so no row scores: nothing scores, nothing launches, the plane stays.
    const outside = mk(false);
    eq("C", "the site at named index 64 scores nothing", outside.rows.length, 0);
    eq("C", "the named-index-64 dispatch spent nothing", outside.actions, 0);
    eq("C", "the named-index-64 dispatch filed nothing",
      count(outside.events, "transfer") + count(outside.events, "strike"), 0);
    eq("C", "the plane stayed home", [outside.jet.x, outside.jet.y], [100, 100]);
  }

  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
}