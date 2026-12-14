// Resource kinds: holding and consumption, generic over the kind. Owner: resources node.
//
// The 1990 game had oil and nothing else, and oil was wired into the economy module with its
// own field on the seat. A successor that only ever has oil is a design we can no longer
// change without touching four files, so a kind is now a row of data in config/game.json
// (`resources`) and this module is the only code that knows how a reserve is held, spent or
// refilled. Adding a third kind is a config edit, not a new branch here.
//
// Two numbers a kind needs, and only those two, are its own: `reserve` (what a side starts
// with, and what a refill restores) and `burn` (what one running round takes). A third,
// `rate` (what a kind pays out per owned site), is deliberately absent everywhere: the
// archive never recovered a yield, and a default of 1 would be an invented number wearing a
// codepath. `produce` therefore refuses a kind with no rate instead of paying it.
//
// A kind with `eras` exists only in those scenarios. A kind without it exists in all of them.
// A kind with `refillAt` refills while one of that side's pieces stands on a site of a listed
// kind; fuel does this at a well. Nothing here invents an effect for a dry side: `dry` is a
// flag the seat can read, and the module that owns the rules for that kind decides what it
// means. Fuel keeps its old top-level seat fields so the view and the older tests still read
// exactly one thing.

import { rules, kindAllowance, kindCodeOf } from "./rules.mjs";
import { eraOf } from "./match.mjs";
import { peaceActive } from "./peace.mjs";
import { cellKeyOf, cellsOfKinds } from "./siteindex.mjs";
import { isOilField, payingBucket, payingCount, payingFromCounts, siteTypeOf } from "./sitetype.mjs";
// The air predicate is placement's (T-029), the same one combat and capture call: an aircraft is
// `kind === "aircraft"` OR `domain === "air"`, never a third spelling here.
import { isAirPiece } from "./placement.mjs";

const SIDES = Object.freeze(["blue", "red"]);

function isSide(value) {
  return SIDES.includes(value);
}

function seatOf(match, side) {
  const sides = match && match.sides;
  return sides && isSide(side) ? sides[side] : null;
}

// The kinds table, minus any key that starts with "_" (a comment, not a kind). Built once per
// loaded tunables file: rules() hands back the same object until it is reloaded, and the tick
// path runs this for every room every round.
let tableCache = null;
let tableFor = null;

export function resourceTable() {
  const current = rules();
  if (tableCache && tableFor === current) return tableCache;
  const table = current.resources;
  const out = {};
  if (table && typeof table === "object") {
    for (const [kind, spec] of Object.entries(table)) {
      if (kind.startsWith("_")) continue;
      if (!spec || typeof spec !== "object") continue;
      out[kind] = spec;
    }
  }
  tableCache = out;
  tableFor = current;
  return out;
}

export function resourceSpec(kind) {
  const name = String(kind ?? "");
  const table = resourceTable();
  return Object.hasOwn(table, name) ? table[name] : null;
}

export function knownKinds() {
  return Object.keys(resourceTable()).sort();
}

// Kinds per scenario, also cached: `eras` is a list on a spec and never changes until the file
// is reloaded, so the per-round answer is the same list object.
const eraCache = new Map();

export function resourceKinds(era) {
  const year = eraOf(era);
  const table = resourceTable();
  const hit = eraCache.get(year);
  if (hit && hit.table === table) return hit.kinds;
  const out = [];
  for (const [kind, spec] of Object.entries(table)) {
    if (Array.isArray(spec.eras) && !spec.eras.map(String).includes(year)) continue;
    out.push(kind);
  }
  const kinds = Object.freeze(out.sort());
  eraCache.set(year, { table, kinds });
  return kinds;
}

export function kindOpenIn(kind, era) {
  return resourceKinds(era).includes(String(kind));
}

// What one owned site pays of this kind per payment. null means nobody recovered it, and
// null is what the caller must see: not zero, not one.
export function rateOf(kind) {
  const spec = resourceSpec(kind);
  if (!spec) return null;
  if (spec.rate === null || spec.rate === undefined) return null;
  const rate = Number(spec.rate);
  return Number.isFinite(rate) ? rate : null;
}

// What a side STARTS this kind with, in this era. `reserve` is the default row; `reserveByEra`
// names the scenarios the exe's own setup seeds differently. PB-496 (PM 12284 item 1): FUN_23aa_0b46
// @ 23aa:0b46 (decompiled.c 17090) writes 9999's starting hold at 10000, so a 9999 side opens with
// more than the 3000 the recovered 1986 row carries. One reader, so the meter a side spends from and
// the readout the page prints cannot disagree about the starting number.
export function reserveOf(kind, era) {
  const spec = resourceSpec(kind);
  if (!spec) return null;
  const byEra = spec.reserveByEra && typeof spec.reserveByEra === "object" ? spec.reserveByEra : null;
  const year = eraOf(era);
  const named = byEra && Object.hasOwn(byEra, year) ? byEra[year] : undefined;
  const reserve = Number(named !== undefined ? named : spec.reserve);
  return Number.isFinite(reserve) ? reserve : null;
}

// --- a side's holding ---------------------------------------------------------------------
// The meter lives on the seat as `seat.resources[kind] = { held, dry }`. It is created on
// first touch and never on a kind the scenario does not carry, so the shape of a seat is a
// consequence of the config rather than of a list of field names in code.
export function meterOf(match, side, kind) {
  const seat = seatOf(match, side);
  const spec = resourceSpec(kind);
  if (!seat || !spec) return null;
  if (!seat.resources || typeof seat.resources !== "object") seat.resources = {};
  let meter = seat.resources[kind];
  if (!meter || typeof meter !== "object") {
    const reserve = reserveOf(kind, match && match.era);
    meter = { held: reserve === null ? null : reserve, dry: false };
    // Seed the older seat field ONLY when nothing has set it: a restored room, or a fixture that
    // planted a number, is the copy of record (the sync block below keeps it that way).
    if (kind === "fuel" && (seat.fuel === null || seat.fuel === undefined)) seat.fuel = meter.held;
    seat.resources[kind] = meter;
  }
  // Fuel keeps two older fields on the seat (`fuel`, `dry`) because the seat view and the
  // player's own panel have read them since the oil node. They stay the copy of record for
  // fuel: a restored room, or an older caller that sets `seat.fuel`, wins over the cache here.
  if (kind === "fuel" && seat.fuel !== null && seat.fuel !== undefined && Number.isFinite(Number(seat.fuel))
      && Number(seat.fuel) !== Number(meter.held)) {
    meter.held = Number(seat.fuel);
    meter.dry = seat.dry === true;
  }
  return meter;
}

// Every kind this side holds, for the seat view and for the page. `rate` travels as null when
// it was never recovered, so the page can say "rate unknown" instead of drawing a number.
export function metersFor(match, side) {
  const seat = seatOf(match, side);
  if (!seat) return [];
  const out = [];
  for (const kind of resourceKinds(match && match.era)) {
    const spec = resourceSpec(kind);
    const stored = seat.resources && typeof seat.resources === "object" ? seat.resources[kind] : null;
    const held = stored && Number.isFinite(Number(stored.held)) ? Number(stored.held) : null;
    out.push({
      kind,
      held,
      dry: Boolean(stored && stored.dry === true),
      reserve: reserveOf(kind, match && match.era),
      rate: rateOf(kind),
    });
  }
  return out;
}

// --- holding, spending, paying out ---------------------------------------------------------

export function hold(match, side, kind, amount) {
  const spec = resourceSpec(kind);
  if (!spec) return { error: `No such resource: ${kind || "(none)"}.` };
  if (!kindOpenIn(kind, match && match.era)) {
    return { error: `${kind} is not in this scenario.` };
  }
  const meter = meterOf(match, side, kind);
  if (!meter) return { error: `Unknown side: ${side}.` };
  const want = Number(amount);
  if (!Number.isFinite(want) || want < 0) return { error: `Not an amount of ${kind}: ${amount}.` };
  const held = Number(meter.held);
  if (!Number.isFinite(held)) {
    return { error: `${kind} has no reserve yet: no holding number was set.` };
  }
  meter.held = held + want;
  if (meter.held > 0) meter.dry = false;
  if (kind === "fuel") seatOf(match, side).fuel = meter.held;
  return { ok: true, kind, held: meter.held, dry: meter.dry };
}

export function consume(match, side, kind, amount) {
  const spec = resourceSpec(kind);
  if (!spec) return { error: `No such resource: ${kind || "(none)"}.` };
  if (!kindOpenIn(kind, match && match.era)) {
    return { error: `${kind} is not in this scenario.` };
  }
  const meter = meterOf(match, side, kind);
  if (!meter) return { error: `Unknown side: ${side}.` };
  const want = Number(amount);
  if (!Number.isFinite(want) || want < 0) return { error: `Not an amount of ${kind}: ${amount}.` };
  const held = Number(meter.held);
  if (!Number.isFinite(held)) {
    return { error: `${kind} has no reserve yet: no holding number was set.` };
  }
  if (held < want) {
    meter.dry = true;
    if (kind === "fuel") {
      seatOf(match, side).fuel = meter.held;
      seatOf(match, side).dry = meter.dry;
    }
    return { error: `Not enough ${kind}.`, kind, held: meter.held, dry: true };
  }
  meter.held = held - want;
  meter.dry = meter.held <= 0;
  if (kind === "fuel") {
    seatOf(match, side).fuel = meter.held;
    seatOf(match, side).dry = meter.dry;
  }
  return { ok: true, kind, held: meter.held, dry: meter.dry };
}

// A payout needs a rate the owner set. With none, this refuses and says why; it never pays a
// default. That refusal is the whole point of the node: an unknown number stays unknown.
export function produce(match, side, kind, sites = 1) {
  const spec = resourceSpec(kind);
  if (!spec) return { error: `No such resource: ${kind || "(none)"}.` };
  if (!kindOpenIn(kind, match && match.era)) {
    return { error: `${kind} is not in this scenario.` };
  }
  const rate = rateOf(kind);
  if (rate === null) {
    // PB-244 (frodo 9108 §7): the refusal states the rule and stops there. "was never recovered" is a
    // note about the port, not about the war; the provenance for it lives at `notes.<kind>` in
    // config/game.json, and the node beside this one asserts that it is still there. A player who is
    // told the rate is unknown does not need to be told who failed to find it.
    return { error: `No rate is recorded for ${kind}.`, kind, rate: null };
  }
  const count = Number(sites);
  if (!Number.isFinite(count) || count < 0) return { error: `Not a number of sites: ${sites}.` };
  return hold(match, side, kind, rate * count);
}

export function movementBlocked(match, side) {
  if (!match || !match.sides) return null;
  for (const kind of resourceKinds(match.era)) {
    const spec = resourceSpec(kind);
    if (!spec || spec.blocksMovement !== true) continue;
    const meter = meterOf(match, side, kind);
    if (meter && meter.dry === true) return kind;
  }
  return null;
}

// --- the oil budget (T-033) ----------------------------------------------------------------
//
// The 1990 game's oil is a SIDE-WIDE BUDGET, not per-unit fuel: owned oilfields produce ("In"),
// cities and bases consume ("Out"), and the reserve is what is left. The numbers and their
// addresses are in docs/re/ECONOMY_RE.md (the old docs/re/ECONOMY.md has wrong addresses and is
// superseded) and config/game.json's `resources.fuel`; this section only
// applies them. `upkeepResources` below settles the budget once a round, `oilFlow`'s `orderOut` is
// the PB-661 charge for the pieces that still carry an order, and `oilReadout` is what the page
// draws. Nothing on the movement path debits the reserve.
//
// Oil only bites from 1986 on: for scenario index < 2 the original rewrites the reserve to the
// 10,000 cap at the top of every recompute (FUN_15f4_0664 4699-4701), which is why 1918 and 1942
// list their budget but never run short.

const OIL = "fuel";

// Site kinds the budget counts come from the subtype table, not the asset list's `kind`
// (sitetype.mjs): a type-5 site is an oil field (PB-153), a paying city is the PB-150 count.
// world.json's 38 sketched `wells` carry no subtype and drive nothing here.

export function oilSpec() {
  const spec = resourceSpec(OIL);
  if (!spec) return null;
  return Number.isFinite(Number(spec.inPerWell)) ? spec : null;
}

function oilEra(match) {
  return String(eraOf(match && match.era) || "");
}

// PB-659 (PM 14273 (a)/(b)/(c)): the number of region-flag objects (0x1364+i) each seat owns, by
// era. The original counts the objects on its own board; the port's board is a different object
// set, so the count travels in config beside reserveByEra and is read here, once, for both frames.
// 1918 0/0, 1942 7/9, 1986 6/6, 2023 0/0, 9999 0/0 (five-era opening census, PB-659 step 1).
// An era the table does not name owns no flags; that is also the 9999 concealed start, whose seat
// frame carries no region objects at all.
export function regionFlagsOf(era) {
  const spec = oilSpec();
  const table = spec && spec.regionFlagsByEra && typeof spec.regionFlagsByEra === "object"
    ? spec.regionFlagsByEra
    : null;
  const year = String(eraOf(era) || "");
  const row = table && Object.hasOwn(table, year) ? table[year] : null;
  const blue = Array.isArray(row) ? Number(row[0]) : 0;
  const red = Array.isArray(row) ? Number(row[1]) : 0;
  return {
    blue: Number.isFinite(blue) ? blue : 0,
    red: Number.isFinite(red) ? red : 0,
  };
}

// The free-era list is a Set built once per loaded tunables file: this runs per side per round,
// and rebuilding an array from config on every call showed up in the round bench.
let freeEraSpec = null;
let freeEraSet = new Set();

export function oilUsesReserve(era) {
  const spec = oilSpec();
  if (!spec) return false;
  if (spec !== freeEraSpec) {
    freeEraSpec = spec;
    freeEraSet = new Set((Array.isArray(spec.freeEras) ? spec.freeEras : []).map(String));
  }
  return !freeEraSet.has(String(era || ""));
}

// Owned wells and cities, counted once per room per round into `match.oilSummary` (the tick's
// order is advance, ..., occupy, air, upkeep, pay, so the counts are post-capture for both the
// settlement and the payday). A room asked outside a tick - a test, a direct pay() - falls back
// to counting its own sites, because a stale summary is worse than a scan.
function countSites(match, side) {
  let fields = 0;
  let pieces = 0;
  let air = 0;
  const owned = [];
  for (const site of match.sites) {
    if (!site || site.owner !== side) continue;
    owned.push(site);
    if (isOilField(site)) fields += 1;
  }
  for (const piece of Array.isArray(match.pieces) ? match.pieces : []) {
    if (!piece || piece.side !== side) continue;
    pieces += 1;
    if (isAirPiece(piece)) air += 1;
  }
  return { fields, cities: payingCount(owned), pieces, air };
}

// A WeakMap, never a field on the match: adding a key to the match object mid-match pushes it
// into dictionary mode and tripled JSON.stringify in the store bench (19 ms -> 40 ms for 1,000
// rooms). Nothing here may change the shape of a serialized room.
const summaryByMatch = new WeakMap();

function oilCounts(match, side) {
  const cache = match && summaryByMatch.get(match);
  const round = Number(match && match.round) || 0;
  if (cache && cache.round === round && cache[side]) return cache[side];
  return countSites(match, side);
}

// One pass over the board for both sides, stored under the round it measured.
export function buildOilSummary(match) {
  const summary = {
    round: Number(match && match.round) || 0,
    blue: { fields: 0, type4: 0, caps: 0, cities: 0, pieces: 0, air: 0 },
    red: { fields: 0, type4: 0, caps: 0, cities: 0, pieces: 0, air: 0 },
  };
  for (const site of (match && match.sites) || []) {
    const row = summary[site && site.owner];
    if (!row) continue;
    const type = siteTypeOf(site);
    const bucket = payingBucket(type);
    if (type === 5) row.fields += 1;
    else if (bucket === "city") row.type4 += 1;
    else if (bucket === "capital") row.caps += 1;
  }
  for (const piece of (match && match.pieces) || []) {
    const row = summary[piece && piece.side];
    if (!row) continue;
    row.pieces += 1;
    if (isAirPiece(piece)) row.air += 1;
  }
  // paying = count(type 4) + max(0, count(type 1) + count(type 2) - 1) (PB-150), through the same
  // function the purse chip calls: one expression, two readouts (PB-363).
  for (const side of SIDES) summary[side].cities = payingFromCounts(summary[side].type4, summary[side].caps);
  return summary;
}

// PB-661: the pieces that carry an order THIS round, and what the original charges for them.
// Flag 0x40 is set at 15f4:4522 whenever dest != pos, and 15f4:0664 charges 5 + allowance for each
// flagged piece once per round. The port's equivalent of "dest != pos" is a live path: a piece that
// has arrived has no cells left to walk. (A pinned or mission piece keeps its path, and the
// original keeps its flag too - the bill is for the order, not for the step.)
export function orderedPieces(match, side) {
  let count = 0;
  let cost = 0;
  for (const piece of Array.isArray(match && match.pieces) ? match.pieces : []) {
    if (!piece || piece.side !== side) continue;
    if (!Array.isArray(piece.path) || piece.path.length === 0) continue;
    count += 1;
    cost += orderedPieceCostFor(match, piece);
  }
  return { count, cost };
}

// PB-670: the price by the piece's EXE kind code, because the 5 base and the allowance charge do
// not both apply to every kind (15f4:4798 charges 5 to any ordered piece below 0x50, 15f4:4803 the
// allowance to kinds < 5 only). Cargo (5/6) and hulls (7/8/9) pay the 5 base; the allowance is
// their FILL, not a second charge. Aircraft (code 0) are outside the meter system.
export function orderedPieceCostFor(match, piece) {
  const spec = oilSpec();
  if (!spec) return 0;
  const code = kindCodeOf(piece);
  if (code === 0) return 0;
  const base = Number.isFinite(Number(spec.moveCostPerCell))
    ? Number(spec.moveCostPerCell)
    : 5;
  return base + (code < 5 ? kindAllowance(code) : 0);
}

// The per-piece meter (0x6FE). PB-670 gives every non-aircraft piece its own bank: the round bill
// fills it additively to 0x50 = 80, a step debits DS:0x1976[terrain], and a piece that cannot pay
// its allowance charge sets bit 0 (unit_misc_flags 0xCae) and gets no fill. The field is created
// lazily because a saved room predates it; `meterDry` is bit 0.
export function pieceMeterCap() {
  const spec = resourceSpec(OIL);
  const cap = Number(spec && spec.meterCap);
  return Number.isFinite(cap) && cap > 0 ? cap : 80;
}

export function pieceMeterOf(piece) {
  if (!piece || typeof piece !== "object") return 0;
  if (Number.isFinite(Number(piece.meter))) return Number(piece.meter);
  const code = kindCodeOf(piece);
  const allow = kindAllowance(code);
  piece.meter = code > 0 && code < 5 ? 0 : allow;
  piece.meterDry = false;
  return piece.meter;
}

// In and Out for one side, from what it owns. Counts are of owned sites, the same list the rest
// of the economy uses; a well held by nobody produces for nobody.
//
// PB-659 (PM 14273, accepted from frodo 14271): the original bills Out with TWO different writers,
// and they are not the same formula.
//   OPENING FRAME, round 0 - FUN_15f4_0e7a @ 15f4:0e7a (decompiled.c 5055-5101):
//       Out = 50 x paying cities + 200 + 20 x THAT SEAT's own region flags (a4be-a4c9). No
//       per-piece term exists in this pass.
//   ROUND FRAME, round 1 and later - FUN_15f4_0664's own body (4665-4860):
//       Out = 50 x paying cities + 200 + 2 per piece of that seat + 20 x ALL region flags.
//       The flag loop recomputes the seat at 4838 as (local_16 != 0x40) from a 0/1 value, i.e.
//       seat 1, so every flag charge lands on RED. Both seats' flags are billed, none of them to
//       blue. That is the original's own arithmetic (frodo 14271, measured twice); it is ported on
//       purpose as a candidate original bug - RULES: "original behavior, PM decision (Shane's Dec 4
//       delegation), mechanism label UNVERIFIED". Do not "fix" the asymmetry without a PM ruling.
// outPerAirUnit is gone from both frames: the 20 in the code is the flag term, and no pass charges
// a standing cost per aircraft (frodo 14271 (i)). The mission charge (airMission) is a different
// spend and is untouched.
export function oilFlow(match, side) {
  const spec = oilSpec();
  if (!spec || !match || !Array.isArray(match.sites)) return null;
  const counted = oilCounts(match, side);
  const fields = counted.fields;
  const cities = counted.cities;
  const pieces = counted.pieces;
  const air = Number(counted.air) || 0;
  const minWells = Number.isFinite(Number(spec.inMinWells)) ? Number(spec.inMinWells) : 0;
  const inRate = Number(spec.inPerWell);
  const outRate = Number(spec.outPerCity);
  // PB-658 (re-cut of PB-654, PM 14243 §3): ONE Out base for every round a player reads, 200
  // (FUN_15f4_0e7a a418-a426 and FUN_15f4_0664 both write it). The original's SETUP pass does
  // write a 100 base (FUN_20b1_01b6 @ 20b1:0b46, decompiled.c 13140-13145), but that pass is
  // overwritten by the first per-round recompute before any frame is drawn. config's outBaseSetup
  // keeps the RE fact only; nothing here may read it.
  const base = Number.isFinite(Number(spec.outBase)) ? Number(spec.outBase) : 0;
  const perPiece = Number.isFinite(Number(spec.perPiece)) ? Number(spec.perPiece) : 0;
  const flags = regionFlagsOf(match && match.era);
  const ownFlags = side === "red" ? flags.red : flags.blue;
  const allFlags = flags.blue + flags.red;
  const roundFrame = (Number(match && match.round) || 0) > 0;
  const countedWells = Math.max(minWells, fields);
  const inAmount = Number.isFinite(inRate) ? countedWells * inRate : null;
  const cityOut = Number.isFinite(outRate) ? cities * outRate + base : null;
  // PB-792: the per-piece term bills the ARMY, not the air force. The original's piece walk is the
  // 100-record unit table at 0x906; aircraft live in their own 30-slot table at 0x1364 (the same
  // split PB-788's literal reads at 107e:1bec), so a plane is not one of the pieces this term walks.
  // The MEASURED frames arbitrate it: 1986 Blue reads 1812 = 31 x 50 + 200 + 2 x 31 on a board whose
  // layout file places 31 army pieces AND 6 aircraft, and 1942 Blue reads 1808 = 1750 + 2 x 29 with
  // 29 army + 7 aircraft - both bills count the army alone (PB-792's card).
  // Before PB-792 no board in the port carried a plane at round 0, so `pieces` and `charged` were
  // the same number and the difference could not show.
  const charged = Math.max(0, pieces - air);
  const pieceOut = roundFrame ? perPiece * charged : 0;
  // PB-661: 5 + the piece's own type rate, once for every piece that still carries an order. This
  // is the original's 15f4:4798/4803 charge, and it is ZERO at an opening frame (no orders exist
  // before round 1), so the PB-659 r0 pins do not move.
  const ordered = roundFrame ? orderedPieces(match, side) : { count: 0, cost: 0 };
  const orderOut = ordered.cost;
  // Round frame: both seats' flags, all of them on red. Opening frame: that seat's own only.
  const flagOut = roundFrame ? (side === "red" ? 20 * allFlags : 0) : 20 * ownFlags;
  const outAmount = Number.isFinite(cityOut) ? cityOut + pieceOut + flagOut + orderOut : null;
  return {
    fields, cities, pieces, air, charged, cityOut,
    pieceOut, flagOut, flags: ownFlags, roundFrame,
    ordered: ordered.count, orderOut,
    in: inAmount, out: outAmount,
  };
}

// The Out bill, split into the terms the round pays in order (7668 Out list: cities, then the
// region flags, then each piece), and how far a given amount of oil can actually pay it.
//
// PB-368: ONE body of arithmetic, THREE readers. settleOil pays the allocation, and oilReadout
// reports the same two totals to the page — `demand` (what the round asks for) and `supplied` (what
// the reserve could pay of it). manual_pages.txt l.171: once the reserves are gone "a small bar has
// appeared in your 'out' column. This shows how much oil you need, as opposed to the solid bar that
// shows how much you have", and p.27: "the red bar above the 'Out' oil column indicates how much oil
// you would be using if you had enough for all your units and cities." Splitting the settlement in
// two is what makes the page's two figures the settlement's own numbers rather than a second guess.
//
// PB-659: the terms are the flow's own (it decided the frame), not a second reading of config. The
// air term is gone: no pass charges a standing cost per aircraft (frodo 14271 (i)).
function oilBills(spec, flow) {
  const city = Number(flow && flow.cityOut) || 0;
  const pieces = Number(flow && flow.pieceOut) || 0;
  const flags = Number(flow && flow.flagOut) || 0;
  // PB-661: the ordered-piece charge is its own term, paid after the standing costs. It is the
  // same bill the original settles in one pass (cities, flags, then each piece); splitting it out
  // is what lets the page report demand without re-deriving the rule.
  const orders = Number(flow && flow.orderOut) || 0;
  return { city, pieces, flags, orders, demand: city + pieces + flags + orders };
}

function oilAllocation(available, bills) {
  const paidCity = Math.min(available, bills.city);
  let residual = available - paidCity;
  const flagPaid = Math.min(residual, bills.flags);
  residual -= flagPaid;
  const piecePaid = Math.min(residual, bills.pieces);
  residual -= piecePaid;
  const orderPaid = Math.min(residual, bills.orders);
  residual -= orderPaid;
  // `short` is the settlement's own shortfall test: any term that could not be paid in full leaves
  // the reserve at 0 rather than draining it to the floor.
  const short = paidCity < bills.city || flagPaid < bills.flags || piecePaid < bills.pieces ||
    orderPaid < bills.orders;
  return {
    paidCity,
    flagPaid,
    piecePaid,
    orderPaid,
    demand: bills.demand,
    supplied: paidCity + flagPaid + piecePaid + orderPaid,
    residual,
    short,
  };
}

// What the page draws for one side. `in` is the per-round production, `out` the oil the round
// actually USES (what the reserve paid), `demand` what the round would use if the reserve could
// cover it, and `held` the reserve. `short` is the one condition the red OIL warning is allowed to
// mean: the side BURNS MORE THAN ITS WELLS PRODUCE (manual p.6 l.118 + p.27 l.841: "In" is
// production, "Out" consumption, and OIL warns when In < Out).
//
// PB-239: the flag used to be `held + in < out` — consumption above the RESERVE plus production —
// which stays quiet on a side that is losing oil every round just because it still has a big pile.
// A deficit is a flow fact, not a stock fact: the reserve decides how long a side can feed it, not
// whether it is running one. `dry` remains its own flag so a side whose wells pay it back is still
// readable, and the money effects that DO read the reserve (economy.incomeGate, city starvation)
// keep their own tests; this flag is the warning chip only.
//
// PB-438: the manual's tutorial sentence is TWO clauses (manual_pages.txt l.117-118, page
// UNVERIFIED): oil flashes when income is "less than what you are using" AND "your reserves are
// going down". PB-239 shipped the first clause only, so a side at held 0 with in < out kept
// flashing a reserve it no longer had; a reserve at 0 cannot fall. `held > 0` is the second clause,
// exactly: while a side still holds oil, in < out drains it this round (supplied is min(available,
// demand), so the delta is negative whether the bill is covered or not), and at held 0 the state
// the manual gives instead is the small demand bar (l.171, PB-368) - `unmet` below.
//
// PB-368: `out` used to be the bill (what the round asks for), which is not what the manual's Out
// column shows — that is "the amount of oil you are currently using" (p.27), and the SECOND bar
// above it is the demand (manual_pages.txt l.171, p.27 "the red bar ... how much oil you would be using if you
// had enough for all your units and cities"). So `out` is now `supplied` and `demand` carries the
// bill; `unmet` is the reserve shortfall (supplied < demand), the only state that draws the small
// bar. Where the reserve covers the bill the two numbers are equal and nothing extra is drawn, so
// every readout that was honest before reads the same number it always did.
export function oilReadout(match, side) {
  const spec = oilSpec();
  if (!spec) return null;
  const flow = oilFlow(match, side);
  const meter = meterOf(match, side, OIL);
  if (!flow || !meter) return null;
  const cap = Number.isFinite(Number(spec.reserveCap)) ? Number(spec.reserveCap) : Number(spec.reserve);
  const uses = oilUsesReserve(oilEra(match));
  const held = Number(meter.held);

  // PB-438: in < out AND a reserve still falling. `held > 0` is the falling half (see above); it is
  // written as its own term so the mutant that drops it is a one-line diff.
  const short = uses && Number.isFinite(held) && held > 0
    && Number.isFinite(flow.in) && Number.isFinite(flow.out) && flow.in < flow.out;
  // The bill this round asks for. Free eras list it but never pay it, so `uses` gates the split
  // below: 1918 and 1942 carry no demand leg at all (PB-365: the purse prints no oil figures in
  // the eras whose reserve is rewritten), and their `out` keeps the flow value it always had.
  const bill = Number.isFinite(Number(flow.out)) ? Number(flow.out) : null;
  const demand = uses ? bill : null;
  let supplied = bill;
  let unmet = false;
  if (demand !== null) {
    // The same `available` the settlement will use for this round: the reserve, plus production,
    // minus oil a bombing run took (PB-157). Charge-as-you-move was already debited from `held`.
    const bombed = Math.max(0, Number(meter.bombed) || 0);
    const available = Math.max(0, (Number.isFinite(held) ? held : 0) + (Number(flow.in) || 0) - bombed);
    const paid = oilAllocation(available, oilBills(spec, flow));
    supplied = paid.supplied;
    unmet = paid.short;
  }
  return {
    side,
    held: Number.isFinite(held) ? held : null,
    cap: Number.isFinite(cap) ? cap : null,
    in: flow.in,
    out: supplied,
    demand,
    supplied,
    unmet,
    wells: flow.fields,
    fields: flow.fields,
    cities: flow.cities,
    pieces: flow.pieces,
    air: flow.air,
    uses,
    dry: meter.dry === true,
    short,
    divisor: Number.isFinite(Number(spec.displayDivisor)) ? Number(spec.displayDivisor) : null,
  };
}

// The per-ordered-piece price for a kind, as a plain number: the original's moving-piece base 5
// (FUN_15f4_0d7e 4798) plus, for land kinds, the kind's own allowance 0x19a6[type] (4803) -
// infantry 5+12=17, tank 5+24=29. A ship has no allowance (kinds 7-9 are >= 5 in DS:0x19a6), so it
// costs the 5 base.
//
// PB-661 (PM 14396 s2, 14405 s3, from frodo 14399's static read): this sum is charged ONCE per
// ordered piece per round, not per cell entered. `15f4:0664` walks the units with flag 0x40 set
// (dest != pos, set at 15f4:4522) and charges 5 then the allowance for each of them; the movement
// path itself never touches the reserve. The port's per-cell debit was the right price at the wrong
// frequency, so this price list stays and the frequency lives at the round bill instead
// (orderedPieces() below).
//
// PB-661 r2 (game's cut on frodo's 14552 gate @ 9b66007): the free-era test is GONE from this
// function. FUN_15f4_0d7e (4989-5014) adds its argument to DS:0x1452[side] - the Out slot - BEFORE
// it looks at the reserve at all, and only then debits 0x1446 if there is anything left to debit.
// So the 4699-4701 rewrite (reserve = 10000 for scenario < 2) changes what a free era can PAY; it
// does not change what Out BILLS. Zeroing the price here instead under-reported Out by 5 + rate in
// 1918 and 1942 whenever a piece carried an order (measured at 9b66007: 1942 Blue read +0 instead
// of +17/+29 per round). What the original's PAGE shows in a free era is moot: the era<2 monitor
// takes the text-only branch (FUN_3711_031a, 30855-30861) and draws no In/Out columns at all, so
// the port's free-era readout is a port choice over the original's own flow.
const costCache = new Map();
let costCacheSpec = null;

export function orderedPieceCost(match, kind) {
  const spec = oilSpec();
  if (!spec) return 0;
  if (spec !== costCacheSpec) { costCacheSpec = spec; costCache.clear(); }
  const key = oilEra(match) + "|" + String(kind || "");
  const hit = costCache.get(key);
  if (hit !== undefined) return hit;
  const name = String(kind || "");
  const table = spec.moveCostByKind && typeof spec.moveCostByKind === "object" ? spec.moveCostByKind : {};
  const value = Number.isFinite(Number(table[name]))
    ? Number(table[name])
    : Number.isFinite(Number(spec.moveCostPerCell)) ? Number(spec.moveCostPerCell) : 0;
  costCache.set(key, value);
  return value;
}

// The seat's oil meter. Since PB-661 no walker debits it: `oilMeterFor` and `syncOilSeat` remain
// for callers that read or write the seat's own fields (the settlement uses `meterOf` directly),
// and `syncOilSeat` is what pushes a meter back into `match.sides[side].fuel`.
export function oilMeterFor(match, side) {
  return oilSpec() ? meterOf(match, side, OIL) : null;
}

export function syncOilSeat(match, side, meter) {
  if (meter) syncFuel(match, side, meter);
}

// PB-661: the per-cell charge is GONE. `chargeOil(match, side, kind, cells)` used to debit the
// seat's meter as each cell was entered; the original never reads the reserve on the movement path
// (frodo 14399 (2)/(4)). The round bill now carries the ordered-piece charge (oilFlow -> orderOut,
// settled by oilAllocation), so there is exactly one writer per round and a test that wants the
// per-cell behaviour has to state the rule it is really grading.

// A flat charge out of the budget (an air mission buys 20 oil before it leaves). Unlike
// `consume`, a short reserve refuses rather than flagging the kind for the whole round: the
// plane simply does not fly.
export function spendOil(match, side, amount) {
  const spec = oilSpec();
  const meter = spec ? meterOf(match, side, OIL) : null;
  const want = Number(amount);
  if (!meter || !Number.isFinite(want) || want <= 0) return { ok: true, cost: 0 };
  const held = Number(meter.held);
  if (!Number.isFinite(held) || held < want) return { ok: false, cost: want, held: Number.isFinite(held) ? held : 0 };
  meter.held = held - want;
  meter.dry = meter.held <= 0;
  syncFuel(match, side, meter);
  return { ok: true, cost: want, held: meter.held, dry: meter.dry };
}

// PB-157: a bombing run on a type-5 oil field takes oil out of the owner's NEXT settlement
// (FUN_1ac5_0dbe 8768-8782: 1000 raw units, 8 on the panel's /125 scale). It is queued on the
// meter, not taken now: the owner may be in another round's flow, and the brief's wording is
// "next-round oil available". settleOil consumes and clears the queue in the same read.
export function queueOilLoss(match, side, amount) {
  const spec = oilSpec();
  const want = Number(amount);
  if (!spec || !Number.isFinite(want) || want <= 0) return { ok: true, queued: 0 };
  const meter = meterOf(match, side, OIL);
  if (!meter) return { ok: false, queued: 0 };
  meter.bombed = Math.max(0, Number(meter.bombed) || 0) + Math.floor(want);
  return { ok: true, queued: meter.bombed };
}

function syncFuel(match, side, meter) {
  const seat = seatOf(match, side);
  if (!seat) return;
  seat.fuel = meter.held;
  seat.dry = meter.dry;
}

// PB-670: the ordered-piece bill, charged piece by piece against a LIVE wallet rather than through
// oilAllocation's aggregate. Each call is the exe's charge primitive (FUN_15f4_0d7e 4989-5016):
// Out is written first, then the reserve loses min(reserve, n). For a land piece the second call
// (the allowance at 15f4:4803) "returns 1" exactly when the reserve is 0 when it arrives - the
// piece sets bit 0 and gets NO fill; a reserve of 1..n-1 pays what it has and the fill still lands
// in full. Kinds 5-9 pay only the 5 and never flag the piece. An unordered piece resets for free
// (0 for kind < 5, the allowance for kind >= 5; 15f4:4791-4795).
function billPieceMeters(match, side, wallet, atWar) {
  const cap = pieceMeterCap();
  let paid = 0;
  let short = false;
  for (const piece of Array.isArray(match && match.pieces) ? match.pieces : []) {
    if (!piece || piece.side !== side) continue;
    const code = kindCodeOf(piece);
    if (code === 0) continue; // aircraft are not in the 0x6FE meter system
    const allow = kindAllowance(code);
    const meter = pieceMeterOf(piece);
    const ordered = Array.isArray(piece.path) && piece.path.length > 0;
    if (!ordered) {
      piece.meter = code < 5 ? 0 : allow;
      piece.meterDry = false;
      continue;
    }
    if (meter >= cap) continue;
    // PM 14589 (2): peace charges NOTHING and still fills - FUN_15f4_0664 4781-4818 runs the fill
    // in every era, and 0x1478 only decides whether a short charge sets the flag. So the wallet is
    // not read at all outside war.
    if (!atWar) {
      piece.meter = Math.min(cap, meter + allow);
      piece.meterDry = false;
      continue;
    }
    // 15f4:4798. Out first, then the reserve - a 5 the side cannot cover still empties it.
    paid += 5;
    wallet -= 5;
    if (wallet < 0) {
      short = true;
      wallet = 0;
    }
    if (code < 5) {
      // 15f4:4803-4809: the allowance charge's return value is "reserve == 0 at the call", and in
      // war only (0x1478 == 0). A dry piece sets bit 0 and skips the fill; a partly paid one fills
      // in full.
      if (wallet <= 0) {
        piece.meterDry = true;
        continue;
      }
      paid += allow;
      wallet -= allow;
      if (wallet < 0) {
        short = true;
        wallet = 0;
      }
    }
    piece.meter = Math.min(cap, meter + allow);
    piece.meterDry = false;
  }
  return { paid, wallet, short };
}

// PB-670: the meter half of the bill with no wallet behind it. A peacetime room skips the oil
// ledger (PB-245), but the exe's fill loop (FUN_15f4_0664 4781-4818) is part of the pass and is not
// gated on war - 0x1478 only decides whether a short charge flags the piece. Without this a 1986
// room, which OPENS in a Cold War ceasefire, sits every land piece at meter 0 and no unit can step.
export function settleMetersOnly(match) {
  if (!match || !Array.isArray(match.pieces)) return [];
  for (const side of SIDES) {
    if (!seatOf(match, side)) continue;
    billPieceMeters(match, side, Number.MAX_SAFE_INTEGER, false);
  }
  return [];
}

// One round of the budget for one side: production in, consumption out, clamped to the cap.
// The return is an event only when the side crosses into or out of "dry", so a quiet round adds
// no log line. For 1918/1942 the original rewrites the reserve to the cap every round, so the
// budget is listed but never runs short (FUN_15f4_0664 4699-4701).
//
// PB-661 r2: this early return is a STOCK write, not a bill write. Out (DS:0x1452) is written by
// FUN_15f4_0d7e for every charge in every era (4989-4993), so a free era still carries its ordered
// term in oilFlow(); only `held` is pinned to the cap here. Do not push this test back up into
// orderedPieceCost - that is the defect frodo measured at 9b66007 (room 14552).
function settleOil(match, side, spec) {
  const meter = meterOf(match, side, OIL);
  if (!meter) return null;
  const cap = Number.isFinite(Number(spec.reserveCap)) ? Number(spec.reserveCap) : Number(spec.reserve);
  if (!oilUsesReserve(oilEra(match))) {
    // PB-670: the charge primitive runs in every era (frodo 14573), so the piece meters still fill
    // here even though the stock is pinned to the cap. A free era is NOT peace: it bills its order
    // (PB-661), the pin just means the bill can never run the stock short.
    billPieceMeters(match, side, Number.MAX_SAFE_INTEGER, true);
    if (Number.isFinite(cap)) meter.held = cap;
    meter.dry = false;
    syncFuel(match, side, meter);
    return null;
  }
  const flow = oilFlow(match, side) || { in: 0, cityOut: 0, out: 0, pieces: 0, pieceOut: 0, flagOut: 0, orderOut: 0 };
  const held = Number.isFinite(Number(meter.held)) ? Number(meter.held) : 0;
  // PB-157: oil taken by a bombing run last round is not available this round. One-shot: the
  // queue is cleared here, whether or not the loss empties the pool.
  const bombed = Math.max(0, Number(meter.bombed) || 0);
  if (bombed > 0) meter.bombed = 0;
  const available = Math.max(0, held + Number(flow.in || 0) - bombed);
  // The terms are paid in the brief's order (7668 Out list: cities, then the region flags, then
  // each piece's standing 2) out of a LIVE wallet; PB-670 then charges the ordered pieces one at a
  // time against what is left, which is what the original's 15f4:0d7e does. A shortfall in any
  // term leaves the reserve at 0 rather than draining it to the floor.
  const billed = oilBills(spec, flow);
  let wallet = available;
  const paidCity = Math.min(wallet, billed.city);
  wallet -= paidCity;
  const paidFlags = Math.min(wallet, billed.flags);
  wallet -= paidFlags;
  const paidPieces = Math.min(wallet, billed.pieces);
  wallet -= paidPieces;
  const standingShort = paidCity < billed.city || paidFlags < billed.flags || paidPieces < billed.pieces;
  const orders = billPieceMeters(match, side, wallet, !peaceActive(match));
  wallet = orders.wallet;
  const floor = Number.isFinite(Number(spec.reserveFloor)) ? Number(spec.reserveFloor) : 0;
  const short = standingShort || orders.short;
  let next = short ? 0 : Math.max(wallet, floor);
  if (Number.isFinite(cap) && next > cap) next = cap;
  const wasDry = meter.dry === true;
  meter.held = next;
  meter.dry = next <= 0;
  // 0x1452 as the round ended is the divisor of next round's city-loss term (4735-4740).
  meter.lastOut = Number(flow.out || 0);
  syncFuel(match, side, meter);
  if (meter.dry && !wasDry) return { type: "dry", side, kind: OIL };
  if (!meter.dry && wasDry) return { type: "refuel", side, kind: OIL, held: meter.held };
  return null;
}

// How many cities still pay when the budget cannot cover consumption. The original takes the
// unpaid share off the city count before the payday (FUN_15f4_0664 4727-4762, 2023 scaled 3/2),
// so a short side does not lose all income at once - it loses the cities the oil did not cover.
// Returns {cities, penalty} where penalty is 0 for a side that is not short.
export function oilIncome(match, side, cities) {
  const spec = oilSpec();
  const count = Number(cities) || 0;
  if (!spec || !oilUsesReserve(oilEra(match))) return { cities: count, penalty: 0 };
  // No readout object here: pay() asks this per side per room per round, and oilReadout builds the
  // page's payload (cap, divisor, labels) that this question never reads. Same numbers, same test.
  const flow = oilFlow(match, side);
  const oilMeter = flow ? meterOf(match, side, OIL) : null;
  if (!flow || !oilMeter) return { cities: count, penalty: 0 };
  const held = Number(oilMeter.held);
  const out = Number(flow.out);
  const available = (Number.isFinite(held) ? held : 0) + (Number(flow.in) || 0);
  const short = oilMeter.dry === true || (Number.isFinite(out) && Number.isFinite(held) && held + flow.in < out);
  if (!short) return { cities: count, penalty: 0 };
  if (!Number.isFinite(out) || out <= 0) return { cities: count, penalty: 0 };
  const deficit = out - available;
  if (!(deficit > 0)) return { cities: count, penalty: 0 };
  // lost = floor(deficit x cities / lastOut), the original's 32-bit division at 4735-4740.
  // lastOut is 0x1452 as the settlement left it; fall back to this round's Out when a caller
  // asks before any settlement has stored one.
  const meter = meterOf(match, side, OIL);
  const storedOut = Number(meter && meter.lastOut);
  const lastOut = Number.isFinite(storedOut) && storedOut > 0 ? storedOut : out;
  const scaleRaw = spec.incomePenaltyEraScale && spec.incomePenaltyEraScale[oilEra(match)];
  const scale = Number.isFinite(Number(scaleRaw)) ? Number(scaleRaw) : 1;
  let lost = Math.floor((deficit * count) / lastOut);
  if (scale !== 1) lost = Math.floor(lost * scale);
  if (lost > count) lost = count;
  return { cities: Math.max(0, count - lost), penalty: deficit / out };
}

// --- one running round ---------------------------------------------------------------------



function refillKinds(spec) {
  const raw = spec && spec.refillAt;
  if (typeof raw === "string") return [raw];
  return Array.isArray(raw) ? raw.map(String) : [];
}

// Which cells carry a refill site for this kind, built once per round rather than scanned per
// piece: a full 1986 board is 84 sites and 40 pieces a side. The cells come off the site index
// the rest of the round already built.
function refillCells(match, kinds) {
  return cellsOfKinds(match.sites, kinds);
}

// One running round for every kind the scenario carries, for both sides, in place. A side
// standing on a refill site gets its reserve back; otherwise it burns. Never below zero, and
// one side's shortage never touches the other.
//
// The plan (kinds, specs, refill cells) and each side's occupied cells are built once per
// round, not once per side per kind: 1,000 rooms ticking every 5 s cannot afford an 84-site
// scan inside the kind loop, and the capacity bench is what says so.
export function upkeepResources(match) {
  if (!match || !match.sides) return [];
  const kinds = resourceKinds(match.era);
  if (kinds.length === 0) return [];
  // The oil budget's site counts, one pass per room per round, shared by the settlement and the
  // payday that follows it.
  if (Array.isArray(match.sites) && oilSpec()) summaryByMatch.set(match, buildOilSummary(match));

  const plan = [];
  for (const kind of kinds) {
    const spec = resourceSpec(kind);
    if (!spec) continue;
    plan.push({ kind, spec, cells: refillCells(match, refillKinds(spec)) });
  }

  const occupied = { blue: new Set(), red: new Set() };
  if (Array.isArray(match.pieces)) {
    for (const piece of match.pieces) {
      if (!piece || !isSide(piece.side)) continue;
      // A numeric cell, the same key the site index uses: a string key per piece per round was
      // a visible slice of the bench's garbage collector.
      occupied[piece.side].add(cellKeyOf(piece));
    }
  }

  const events = [];
  for (const side of SIDES) {
    const seat = seatOf(match, side);
    if (!seat) continue;
    for (const { kind, spec, cells } of plan) {
      const meter = meterOf(match, side, kind);
      if (!meter) continue;
      // Oil is a budget, not a burn: it settles as production minus consumption once a round,
      // ordered pieces included (PB-661: oilFlow's orderOut is part of `Out` below).
      if (kind === OIL && oilSpec()) {
        const settled = settleOil(match, side, spec);
        if (settled) events.push(settled);
        continue;
      }
      const reserve = Number(spec.reserve);
      const burn = Number(spec.burn);
      let standing = false;
      if (cells.size > 0) {
        for (const cell of occupied[side]) {
          if (cells.has(cell)) { standing = true; break; }
        }
      }

      if (standing) {
        const wasShort = meter.dry === true ||
          (Number.isFinite(reserve) && Number.isFinite(Number(meter.held)) && Number(meter.held) < reserve);
        if (Number.isFinite(reserve)) meter.held = reserve;
        meter.dry = false;
        if (wasShort) events.push({ type: "refuel", side, kind, held: meter.held });
      } else if (Number.isFinite(burn) && Number.isFinite(Number(meter.held))) {
        const left = Math.max(0, Number(meter.held) - burn);
        meter.held = left;
        if (left <= 0) {
          if (meter.dry !== true) events.push({ type: "dry", side, kind });
          meter.dry = true;
        } else {
          meter.dry = false;
        }
      }

      if (kind === "fuel") {
        seat.fuel = meter.held;
        seat.dry = meter.dry;
      }
    }
  }
  return events;
}
