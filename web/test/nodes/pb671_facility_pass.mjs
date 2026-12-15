// pb671_facility_pass — a dry side with In < Out queues ONE neutral facility target before the
// normal pass (PM 14615 (1), game 14619, decompiled.c cites).
//
// THE RULE
//   0bd6's combat tail (1256-1265):
//     local_e = 4 - local_c;
//     if (1 < local_e && *(int *)((0xdb02==0)*2 + 0x1446) == 0 && FUN_107e_3b5e() != 0) {
//       resolve_combat(1, 5);        // one mission slot, subtypes >= 5
//       local_e = 3 - local_c;
//     }
//     resolve_combat(local_e, 1);
//   The site filter inside resolve_combat (2919-2924) keeps a site only when the 0x1102 byte is
//   non-zero, (byte & 0xc0) == 0 (NEUTRAL - the exe does not take the side's own sites), the
//   subtype (byte & 7) is >= param_2, (e814 & 2) == 0 and e2bc is 0, plus
//   (0x1478 == 0 || 0x3f < local_16). In the single-player shape 0x1478 is 0, so the row-index
//   clause is bypassed: the filter is restricted by SUBTYPE only, never by row index. Subtype 5 is
//   the facility class, and on the shipped tables only ids 64..83 carry it - so write "only
//   subtypes >= 5, and on shipped tables only ids 64..83 carry subtype 5", never "only ids 64..83".
//   The gate is the ACTING side's own three words (14619 (a)): 0x1446 == 0, and In < Out with the
//   3b5e arithmetic (3208-3225), era index > 1 only.
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB671-order   dry + In<Out at 1986 -> a bot_facility event, and it comes BEFORE every unit event
//   PB671-own     the first pass never takes a site the side owns; a neutral subtype-5 one it does
//   PB671-claim   a neutral subtype-5 site the orders already claim is not re-targeted (e814 bit 1,
//                 2512/717); an unclaimed one still is
//   PB671-claim-null a neutral mission that produced no action claims the site for the rest of the
//                 turn (2330), is counted in 3b5e's In, and is cleared at the round boundary
//   PB671-headroom `1 < local_e` needs two slots: local_e 1 -> no pass, local_e 2 -> the pass
//   PB671-funded  reserve > 0 -> the event stream is the pinned sha256, and no bot_facility event
//                 exists. RE-PINNED BY PB-807: the stream lost exactly one head buy (see below).
//   PB671-inout   reserve 0 but In >= Out -> the same pinned stream, no bot_facility event
//   PB671-era     era index 1 (1942) with reserve 0 -> no first pass at all
//   PB671-in-floor  a side owning no subtype-5 site reads In 200, not 0 (4704-4710, 5068-5072)
//   PB671-out-1246  Out reads 50*FUN_2dfc_1246 + 200 with the -1 INSIDE 1246, applied once: two
//                 capitals and no city is 250, never 300 (4721-4723, 5073-5075)
//   PB671-clock   1256's `0x157e < 2000` is READ-NOT-PORTED: the port has no sub-round clock, so the
//                 clause is modelled always-true and no round time can gate the pass (COMBAT.md)
//
// Mutants that must red this file: web/test/mutants/pb671_facility_pass_mutants.py
import crypto from "node:crypto";

import { ordersFor, aiEconomyWords, facilityPass } from "../../server/bot.mjs";

export const name = "pb671_facility_pass";

// The funded fixture's event stream, pinned twice.
//
// ORIGINAL (PB-671): e913ddbe63cace44acb99d6f1c231bbdc6f8817ee1d15519fcdb785ae12b8569, recorded by
// running this fixture at d9116ff (parent of the PB-671 branch).
//
// RE-PINNED (PB-807): the buy moved from the pass head onto 1185, inside the site loop, so a pass
// whose own sites never score negative leaves at 1183 and buys nothing - the delta PB-805 disclosed
// and named this card for. On THIS fixture (no enemy piece in reach of HOME or NEUTRAL TOWN, so no
// site scores negative) the move removes exactly one event, the head `bot_buy` at (20,30):
//   d9116ff / PB-671 head-buy build: bot_buy(at 20,30), bot_order(blue:1), bot_order(blue:2)  e913ddbe
//   PB-807:                          bot_order(blue:1), bot_order(blue:2)                    5619326b
// The two marches are byte-identical, and the old sha was re-derived, not remembered: the same
// fixture run against a build with the head buy restored reproduces e913ddbe exactly. Everything
// this node grades about the facility gate is unchanged; only the purchase is gone from the stream.
const BASELINE_SHA256 = "5619326b9e790caecdd9b4ff1ef0f9936444e66bb43f0859d4655c748d489eba";

function piece(id, side, x, y, extra = {}) {
  return { id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100, ...extra };
}

// A board with one neutral facility (id 70), one facility the side OWNS (id 72), one own city and
// the enemy capital. `wells` replaces the neutral facility row with a row the side owns.
function fixture(era, reserve, options = {}) {
  const sites = [
    { id: 70, name: "NEUTRAL FIELD", x: 30, y: 30, kind: "facility", owner: options.neutralOwner ?? null },
    { id: 50, name: "NEUTRAL TOWN", x: 28, y: 30, kind: "city", owner: null },
    { id: 72, name: "OWN FIELD", x: 22, y: 30, kind: "facility", owner: "blue" },
    { id: 10, name: "HOME", x: 20, y: 30, kind: "city", owner: "blue" },
    { id: 40, name: "FOE CITY", x: 60, y: 30, kind: "city", owner: "red" },
  ];
  const match = {
    era,
    sites,
    pieces: [piece("blue:1", "blue", 26, 30), piece("blue:2", "blue", 25, 31)],
    capitals: { blue: { x: 20, y: 30 }, red: { x: 60, y: 30 } },
    seats: { blue: { kind: "bot" }, red: { kind: "human" } },
    sides: { blue: { cash: 100000, bought: 0 }, red: { cash: 100000, bought: 0 } },
    opponentLevel: 5,
    round: 3,
  };
  match.sides.blue.resources = { fuel: { held: reserve, dry: reserve <= 0 } };
  match.sides.red.resources = { fuel: { held: 3000, dry: false } };
  return match;
}

function sha256(events) {
  return crypto.createHash("sha256").update(JSON.stringify(events)).digest("hex");
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // ---- PB671-order: dry + In<Out -> the facility order fires FIRST ---------------------------
  {
    const match = fixture("1986", 0);
    const words = aiEconomyWords(match, "blue");
    must(words.dry === true, "PB671-order: the fixture is not dry: " + JSON.stringify(words));
    must(words.inflow < words.outgo,
      "PB671-order: In is not under Out: in " + words.inflow + " out " + words.outgo);
    const events = ordersFor(match, "blue");
    const types = events.map((event) => event.type);
    const first = types.indexOf("bot_facility");
    must(first !== -1, "PB671-order: no facility event on a dry side with In < Out: " + types.join(","));
    const unitAt = types.findIndex((type) => type === "bot_order" || type === "bot_defend");
    must(unitAt === -1 || first < unitAt,
      "PB671-order: the facility event did not come before the unit events: " + types.join(","));
    const row = events[first];
    must(Number(row.siteId) === 70,
      "PB671-order: the first pass did not take the neutral facility row 70: " + row.siteId);
    must(row.path.length > 0, "PB671-order: the facility order carries no path");
  }

  // ---- PB671-own: an OWNED subtype-5 site is never the first pass's target --------------------
  {
    // Same board, but the facility is the side's own: nothing neutral of subtype >= 5 is left.
    const match = fixture("1986", 0, { neutralOwner: "blue" });
    const events = ordersFor(match, "blue");
    must(!events.some((event) => event.type === "bot_facility"),
      "PB671-own: the first pass took a site the side owns: "
      + JSON.stringify(events.filter((event) => event.type === "bot_facility")));
    // And with a neutral row back on the board, that row - never the owned one - is taken.
    const again = fixture("1986", 0);
    const row = ordersFor(again, "blue").find((event) => event.type === "bot_facility");
    must(row && Number(row.siteId) !== 72,
      "PB671-own: the first pass took the side's own facility 72: " + JSON.stringify(row));
  }

  // ---- PB671-claim: a site the orders already claim is not re-targeted (2919-2924, e814 bit 1) ---
  {
    // Site 72 is the ENEMY's here (an enemy facility is never a target, so the only neutral
    // subtype-5 site is row 70). blue:1 is already marching on that row and four more pieces claim
    // neutral city rows (id < 0x40 -> Out + 50 each), so In 400 (200 floor + one facility claim)
    // stands under Out 450 (50 * one own city + 200, plus four city claims) and the gate is open.
    // blue:2 is the one free piece.
    const match = fixture("1986", 0);
    match.sites.find((site) => Number(site.id) === 72).owner = "red";
    const towns = [
      { id: 51, name: "TOWN B", x: 24, y: 34 },
      { id: 52, name: "TOWN C", x: 26, y: 36 },
      { id: 53, name: "TOWN D", x: 22, y: 38 },
    ];
    for (const town of towns) match.sites.push({ ...town, kind: "city", owner: null });
    const ordered = match.pieces[0];
    ordered.path = [{ x: 30, y: 30 }]; // blue:1 is on its way to the neutral facility, row 70
    const cityward = piece("blue:3", "blue", 24, 32);
    cityward.path = [{ x: 28, y: 30 }]; // blue:3 claims the neutral city, row 50
    const walkers = towns.map((town, index) => {
      const walker = piece("blue:" + (4 + index), "blue", Number(town.x) - 2, Number(town.y));
      walker.path = [{ x: town.x, y: town.y }];
      return walker;
    });
    match.pieces.push(cityward, ...walkers);
    const words = aiEconomyWords(match, "blue");
    must(words.dry === true, "PB671-claim: the fixture is not dry: " + JSON.stringify(words));
    must(words.inflow < words.outgo,
      "PB671-claim: In is not under Out: in " + words.inflow + " out " + words.outgo);
    const events = [];
    const spent = facilityPass(match, "blue", events, 4);
    must(spent === 0 && !events.some((event) => event.type === "bot_facility"),
      "PB671-claim: the first pass re-targeted a site the orders already claim: "
      + JSON.stringify(events.filter((event) => event.type === "bot_facility")));
    must(ordered.path.length === 1 && Number(ordered.path[0].x) === 30 && Number(ordered.path[0].y) === 30,
      "PB671-claim: the existing order was moved: " + JSON.stringify(ordered.path));
    // Add a SECOND neutral facility that nothing claims: the pass takes that one, with the free
    // piece, so the exclusion is per claimed site and not a blanket refusal.
    match.sites.push({ id: 71, name: "NEUTRAL DEPOT", x: 34, y: 30, kind: "facility", owner: null });
    const again = [];
    const took = facilityPass(match, "blue", again, 4);
    const row = again.find((event) => event.type === "bot_facility");
    must(took === 1 && row && Number(row.siteId) === 71,
      "PB671-claim: the unclaimed neutral facility was not taken: " + JSON.stringify(again));
    must(row.pieceId !== ordered.id,
      "PB671-claim: the claimed piece was re-ordered: " + row.pieceId);
  }

  // ---- PB671-claim-null: 2330 - a neutral mission that yielded NO action claims the site -------
  {
    // Five own cities keep Out at 450 while the claim pushes In 200 -> 400, so the gate stays open
    // after the claim and the second call has to be refused BY the claim, not by In >= Out. The only
    // neutral facility stands on the one free piece's own cell, so planOrder refuses the order
    // (PB-191: an order onto the piece's own cell is refused outright) - the port's 543a == 0xff
    // shape, where the mission ran and no piece acted.
    const match = fixture("1986", 0);
    match.sites = match.sites.filter((site) => Number(site.id) !== 70);
    for (const id of [11, 12, 13, 14]) {
      match.sites.push({ id, name: "OWN " + id, x: 18 + (id - 11), y: 34, kind: "city", owner: "blue" });
    }
    match.sites.push({ id: 74, name: "CONTESTED FIELD", x: 30, y: 30, kind: "facility", owner: null });
    match.pieces.push(piece("blue:9", "blue", 30, 30));
    const before = aiEconomyWords(match, "blue");
    must(before.dry === true, "PB671-claim-null: the fixture is not dry: " + JSON.stringify(before));
    must(before.inflow < before.outgo,
      "PB671-claim-null: In is not under Out: in " + before.inflow + " out " + before.outgo);
    const first = [];
    const spent = facilityPass(match, "blue", first, 4);
    const refused = (events) => events.some((event) => /already on that cell/i.test(String(event.reason || "")));
    must(spent === 0 && refused(first),
      "PB671-claim-null: the refused attempt left no note: " + JSON.stringify(first));
    const after = aiEconomyWords(match, "blue");
    must(after.inflow === before.inflow + 200,
      "PB671-claim-null: 3b5e did not count the claimed facility row: " + before.inflow + " -> " + after.inflow);
    must(after.inflow < after.outgo,
      "PB671-claim-null: the claim flipped In past Out, so the second call proves nothing: "
      + after.inflow + " vs " + after.outgo);
    const second = [];
    const retried = facilityPass(match, "blue", second, 4);
    must(retried === 0 && second.length === 0,
      "PB671-claim-null: the same site was re-selected in the same turn: " + JSON.stringify(second));
    // A new round clears the turn claim (698 / 13859), so the site is a candidate again.
    match.round += 1;
    const next = [];
    facilityPass(match, "blue", next, 4);
    must(refused(next),
      "PB671-claim-null: the claim survived the round boundary: " + JSON.stringify(next));
  }

  // ---- PB671-headroom: `1 < local_e` needs TWO slots, not one (14621 addition 3) ---------------
  {
    const one = fixture("1986", 0);
    const short = [];
    const none = facilityPass(one, "blue", short, 1); // local_e == 1: one slot of the tail left
    must(none === 0 && !short.some((event) => event.type === "bot_facility"),
      "PB671-headroom: local_e 1 ran the first pass: " + JSON.stringify(short.map((event) => event.type)));
    const two = fixture("1986", 0);
    const full = [];
    const fired = facilityPass(two, "blue", full, 2); // local_e == 2: two slots, the pass runs
    must(fired === 1 && full.some((event) => event.type === "bot_facility"),
      "PB671-headroom: local_e 2 did NOT run the first pass: " + JSON.stringify(full.map((event) => event.type)));
  }

  // ---- PB671-funded: reserve > 0 -> the pre-card stream, byte for byte ------------------------
  {
    const match = fixture("1986", 3000);
    const words = aiEconomyWords(match, "blue");
    must(words.dry === false, "PB671-funded: the fixture is dry: " + JSON.stringify(words));
    const events = ordersFor(match, "blue");
    must(!events.some((event) => event.type === "bot_facility"),
      "PB671-funded: a facility event fired with the reserve full");
    must(sha256(events) === BASELINE_SHA256,
      "PB671-funded: the funded stream moved. sha256 " + sha256(events) + " vs baseline " + BASELINE_SHA256);
  }

  // ---- PB671-inout: dry but In >= Out -> no first pass ---------------------------------------
  {
    // Two owned facilities (in 200 each) and no city of the side's own, so In 400 stands over the
    // 200 base Out: the reserve is 0 and the gate still refuses.
    const match = fixture("1986", 0, { neutralOwner: "blue" });
    match.sites.push({ id: 73, name: "SECOND FIELD", x: 24, y: 33, kind: "facility", owner: "blue" });
    match.sites = match.sites.filter((site) => Number(site.id) !== 10);
    const words = aiEconomyWords(match, "blue");
    must(words.dry === true, "PB671-inout: the fixture is not dry: " + JSON.stringify(words));
    must(!(words.inflow < words.outgo),
      "PB671-inout: In is still under Out: in " + words.inflow + " out " + words.outgo);
    const events = ordersFor(match, "blue");
    must(!events.some((event) => event.type === "bot_facility"),
      "PB671-inout: a facility event fired with In >= Out");
  }

  // ---- PB671-era: era index 1 is outside the gate (0x19e > 1) --------------------------------
  {
    const match = fixture("1942", 0);
    const words = aiEconomyWords(match, "blue");
    must(words.dry === true, "PB671-era: the fixture is not dry: " + JSON.stringify(words));
    const events = ordersFor(match, "blue");
    must(!events.some((event) => event.type === "bot_facility"),
      "PB671-era: a 1942 room ran the first pass; the gate is 0x19e > 1");
  }

  // ---- PB671-in-floor: In is 200 * max(owned subtype-5 sites, 1) (frodo 14631) ---------------
  {
    // No subtype-5 site of the side's own anywhere on the board: the exe's 4704-4710 / 5068-5072
    // read 200 * max(0, 1) = 200, so In is 200 and never 0 - the floor is what keeps In<Out
    // reachable for an oil-dry side that owns no field.
    const match = fixture("1986", 0);
    match.sites = match.sites.filter((site) => {
      const owned = site.owner === "blue";
      const facility = String(site.kind) === "facility";
      return !(owned && facility);
    });
    const words = aiEconomyWords(match, "blue");
    must(words.inflow === 200,
      "PB671-in-floor: zero owned fields must read In 200, not " + words.inflow);
    must(words.dry === true, "PB671-in-floor: the fixture is not dry: " + JSON.stringify(words));
    const events = [];
    const spent = facilityPass(match, "blue", events, 2);
    must(spent === 1 && events.some((event) => event.type === "bot_facility"),
      "PB671-in-floor: the 200 floor did not carry the gate: " + JSON.stringify(events.map((e) => e.type)));
  }

  // ---- PB671-out-1246: the -1 lives INSIDE 1246, so it is subtracted once (frodo 14631) ------
  {
    // Two own capitals and no city: 1246 = cities + max(0, capitals - 1) = 1, so Out is
    // 50*1 + 200 = 250. A port that subtracted the -1 again (or that read oilFlow's `out`, which
    // also carries the PB-661 bill and region flags) cannot land on 250.
    const match = fixture("1986", 0);
    match.sites = [
      { id: 10, name: "CAP ONE", x: 20, y: 30, kind: "capital", owner: "blue" },
      { id: 11, name: "CAP TWO", x: 22, y: 30, kind: "capital", owner: "blue" },
      { id: 40, name: "FOE CITY", x: 60, y: 30, kind: "city", owner: "red" },
      { id: 74, name: "CONTESTED FIELD", x: 30, y: 30, kind: "facility", owner: null },
    ];
    match.capitals = { blue: { x: 20, y: 30 }, red: { x: 60, y: 30 } };
    match.pieces.push(piece("blue:9", "blue", 27, 30), piece("blue:10", "blue", 31, 32));
    const words = aiEconomyWords(match, "blue");
    must(words.outgo === 250,
      "PB671-out-1246: Out must be 50*max(0,2-1)+200 = 250, got " + words.outgo);
    must(words.inflow === 200,
      "PB671-out-1246: In must be the 200 floor here, got " + words.inflow);
    must(words.dry === true, "PB671-out-1246: the fixture is not dry: " + JSON.stringify(words));
    const events = [];
    facilityPass(match, "blue", events, 2);
    must(events.some((event) => event.type === "bot_facility"),
      "PB671-out-1246: the gate did not open at In 200 / Out 250: " + JSON.stringify(events.map((e) => e.type)));
  }

  // ---- PB671-clock: 1256's `0x157e < 2000` is READ-NOT-PORTED and modelled always-true --------
  {
    // STRUCTS.md:79 - 0x157e is the round countdown in 1/64 s. The port has no sub-round clock: it
    // resolves the tail once per round, so the clause cannot gate anything and the port must not
    // invent a clock to satisfy it. Two checks: a room at the far end of its round still runs the
    // pass at local_e 2, and the gate reads only localE at that point (no clock argument exists).
    const match = fixture("1986", 0);
    match.round = 900;
    match.clock = "held";
    match.timeLeft = 7646; // the original's full 2:00.0 countdown, as data the gate must ignore
    const events = [];
    const spent = facilityPass(match, "blue", events, 2);
    must(spent === 1 && events.some((event) => event.type === "bot_facility"),
      "PB671-clock: the port invented a clock gate; local_e 2 must run the pass: "
      + JSON.stringify(events.map((e) => e.type)));
    // The opposite direction too: no value of a clock-ish field can compensate for local_c == 3.
    const short = fixture("1986", 0);
    short.timeLeft = -1; // clock stopped: `-1 < 2000` is true as a signed compare
    const none = [];
    must(facilityPass(short, "blue", none, 1) === 0,
      "PB671-clock: a stopped clock overrode the two-slot headroom");
  }
}
