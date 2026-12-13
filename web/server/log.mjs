// What the clock says. Owner: feedback node.
//
// A running round is dead time unless something reports it. The server already knows every
// event a round produced; this module turns those events into a short line per seat, and
// drops anything the seat could not have seen. The rule is the same one the view uses: an
// event at a cell is legible only if one of the seat's own pieces is within sight of it,
// and an event about the seat's own pieces always is. Nothing here invents a number — an
// amount is whatever the economy paid.

import { CELL_W } from "./board.mjs";
import { announceFromCities, insideSight, millionsPerBillion, payEvery } from "./rules.mjs";
import { isOilField, siteKindOf } from "./sitetype.mjs";
import { countryName } from "./countries.mjs";
import { unitNoun, unitPhrase } from "../public/units.mjs";
import { resourceSpec } from "./resources.mjs";
import { forSeat } from "./view.mjs";
// PB-777: the report gates read the exe's activity counter, and this file is also the writer of it
// (the exchange routine's `:7121` class and the acquisition's `:7520` class).
import { settleOf, stampSpotted } from "./view.mjs";
import { activityOf, stampActivity } from "./activity.mjs";
// PB-784: `stampExchangeWriters` uses the same wrapped squared distance the reach tests use.
import { squaredDistance } from "./combat.mjs";
import { layerOf } from "./placement.mjs";
import { peaceActive } from "./peace.mjs";
import { discoverSites } from "./discoveries.mjs";
import { actKey } from "../public/acts.mjs";

const SIDES = ["blue", "red"];

// PB-761: the original's report settle counter (`0xd16 + i`, docs/re/COMBAT.md's byte table).
// `FUN_194c_02e6` (`194c:02e6`, decompiled.c 7137-7171) emits the piece's line and then stamps
// `0xd16 = 10` (:7169); `FUN_15f4_0002` (:4578) takes one off per visit. It is ONE byte per piece
// and it gates every report that piece makes, so the port keeps one number on the piece itself:
// a Set on `match` would die at the first save (PB-196/PB-378/PB-452a all record that shape), and a
// counter rebuilt per round is the 1-round re-arm this card replaces.
const REPORT_QUIET_VISITS = 10;
const reportQuietOf = (piece) => Number(piece && piece.reportQuiet) || 0;
// A piece may report again in the round it reported: the port builds one log per SEAT, and the
// exe's single byte would otherwise let the first seat's build silence the second seat's line for
// the same exchange. Anything later than that round waits for the counter, which is `0xd16`.
function reportReady(piece, turn) {
  if (!piece) return false;
  return reportQuietOf(piece) <= 0 || Number(piece.reportRound) === Number(turn);
}
// The report stamp is also the fence's own writer: the exe's dispatch site runs at the END of a
// sweep that ended IDLE (decompiled.c 4596-4603), so a round in which any line was printed picks
// nothing. `match.reportsThisRound` counts the stamps of ONE round - only this function writes it,
// and `dispatchRoundEnd` reads and zeroes it at the round end (lobby.mjs, after the seat logs).
function stampReport(match, piece, turn) {
  if (!piece) return;
  piece.reportQuiet = REPORT_QUIET_VISITS;
  piece.reportRound = Number(turn) || 0;
  if (match) match.reportsThisRound = (Number(match.reportsThisRound) || 0) + 1;
}
// The decrement is the piece's own visit, so it runs once per round from `tickMatch` - never from
// inside a per-pair loop, where two pairs on one piece would take two visits off one round.
export function tickReportQuiet(match) {
  if (!match || !Array.isArray(match.pieces)) return;
  for (const piece of match.pieces) {
    if (!piece) continue;
    const quiet = reportQuietOf(piece);
    if (quiet > 0) piece.reportQuiet = quiet - 1;
  }
}

// PB-784: the two writes the port did not have, and WHERE they run.
//
// `FUN_194c_000e` stamps the ATTACKER's own byte when damage lands (`194c:02a7`), taking its class
// from `194c:0274`/:027f: 1, or 6 when the attacker is a submarine. `FUN_194c_141c` (`194c:14a2`)
// stamps class 1 on a piece that is NOT a submarine and has an enemy aircraft inside `d^2 < 0x191`.
//
// Both run AFTER the round's lines are built, never inside `logLines`. The exe reads the byte to gate
// the report (`194c:0284`, `:7525`) and writes it BELOW that read (`:7121` sits under the emitter
// branch of FUN_194c_000e), so a writer that ran before the lines were decided would silence the very
// round it belongs to - a submarine's own shot would clear its `activityOf` gate before "Our sub
// engaged" was built. One call per round, from lobby.mjs's round end after `deliverSeatLog` and before
// `dispatchRoundEnd`: the pick's fence is the report count, not this byte.
//
// The aircraft radius: the exe's aircraft live on a HALF-CELL grid (the coordinate is a byte and is
// doubled at the comparison, `<< 1`), so `d^2 < 0x191` in those units is `4 * d^2 < 401` on the port's
// cell grid - d^2 <= 100, ten cells.
export const AIRCRAFT_OVERFLOW_D2 = 100;

// The settle pair, written WITH the activity byte by both writers below.
//
// The exe has ONE settle byte (`0xD16`) and stamps it 10 the moment a piece is acted upon
// (`194c:1685` tests the activity low bits, `194c:168c` writes `0xD16 = 10`); the port keeps that one
// byte as two fields - `reportQuiet` (the report gate) and `settleQuiet` (the spotted stamp the pick
// reads). Every existing writer in this file writes BOTH (`stampReport` + `stampSpotted` at the
// emitter and at the acquisition), so the two fields have never disagreed. A new writer that wrote
// only the activity byte would break that: a piece fired at would be free to report next round while
// the pick still saw it as settled-free. frodo 15834 section 2 said any new writer must write both or
// the pick must be taught to read both; this is the first horn.
//
// `reportsThisRound` is deliberately NOT bumped. A stamp is not a report, and the round-end pick's
// fence counts reports (`dispatchRoundEnd` reads that counter), so a silent stamp - an enemy aircraft
// in range with nothing printed - must not fence the pick. The shot path is already fenced by the
// line the shot printed.
function stampActedUpon(piece, turn) {
  piece.reportQuiet = REPORT_QUIET_VISITS;
  piece.reportRound = Number(turn) || 0;
  stampSpotted(piece, turn);
}

export function stampExchangeWriters(match, events, turn) {
  if (!match || !Array.isArray(match.pieces)) return;
  const round = Number(turn) || 0;
  const shots = (Array.isArray(events) ? events : []).filter(
    (event) => event && event.type === "shot" && event.militia !== true
  );
  if (shots.length) {
    const byId = new Map(match.pieces.filter(Boolean).map((piece) => [String(piece.id), piece]));
    const stamped = new Set();
    for (const shot of shots) {
      const key = String(shot.pieceId);
      if (stamped.has(key)) continue;
      const attacker = byId.get(key);
      // A militia producer has no record, and a piece the exchange killed has lost its byte.
      if (!attacker) continue;
      stamped.add(key);
      stampActivity(attacker, round, attacker.kind === "submarine" ? 6 : 1);
      stampActedUpon(attacker, round);
    }
  }
  const aircraft = match.pieces.filter((piece) => piece && layerOf(piece) === "air");
  if (!aircraft.length) return;
  for (const piece of match.pieces) {
    if (!piece) continue;
    if (layerOf(piece) === "air") continue; // the exe's 0xf54 aircraft slots are never stamped
    if (piece.kind === "submarine") continue; // `(byte[0x906] & 0xf) != 7`
    for (const plane of aircraft) {
      if (plane.side === piece.side) continue;
      if (squaredDistance(piece, plane) <= AIRCRAFT_OVERFLOW_D2) {
        stampActivity(piece, round, 1);
        stampActedUpon(piece, round);
        break;
      }
    }
  }
}

function cellOf(event) {
  if (!event) return null;
  if (event.at && Number.isFinite(Number(event.at.x))) {
    return { x: Number(event.at.x), y: Number(event.at.y) };
  }
  if (Number.isFinite(Number(event.x)) && Number.isFinite(Number(event.y))) {
    return { x: Number(event.x), y: Number(event.y) };
  }
  return null;
}

// PB-123: the identity of an overrun for grouping - side plus ROUND plus cell, so two seats losing
// a unit on one cell are two lines, two losses on one cell for one seat in one round are one line
// with a count, and a future caller that hands logLines a multi-round events array cannot aggregate
// two rounds into one count. The production caller (lobby.mjs:970) passes one tick's events, so the
// round term is inert today and pins the contract for tomorrow.
// PB-202: a shot pair's identity - the two pieces and the round - so a round's exchange is one
// line and a second round is a second line.
function shotKey(event) {
  return String((event && event.side) || "?") + ":" + String(event && event.pieceId) + ":" +
    String(event && event.target) + ":" + String(event && event.round);
}

function overrunKey(event) {
  const cell = cellOf(event);
  const round = Number.isFinite(Number(event.round)) ? Number(event.round) : "?";
  return String((event && event.side) || "?") + ":" + round + ":" + (cell ? cell.x + "," + cell.y : "-");
}

// Chebyshev with the board's X wrap, the same arithmetic the sight filter uses.
function near(a, b) {
  const rawX = Math.abs(a.x - b.x);
  const dx = Math.min(rawX, CELL_W - rawX);
  return Math.max(dx, Math.abs(a.y - b.y));
}

function seenCells(match, side) {
  const cells = [];
  for (const unit of match.pieces || []) {
    if (unit.side !== side) continue;
    cells.push({ x: Number(unit.x), y: Number(unit.y) });
  }
  return cells;
}

// An event's cell is legible when a seat piece can see it: the viewer's own class radius (PB-762),
// not one radius for the whole seat.
function legible(match, side, event) {
  const cell = cellOf(event);
  if (!cell) return false;
  for (const from of seenCells(match, side)) {
    if (insideSight(from, cell)) return true;
  }
  return false;
}

// PB-236: is the nation a gift landed in "large" enough for the manual's public announcement? The
// event carries the nation's own city count (`late.useTool` sets `cities` from `nationOf`), so the
// round log never re-counts the board and cannot disagree with the gift that made the line. A cut
// the config cannot supply returns null, and an unreadable cut announces nothing rather than
// guessing which side of it a nation sits on.
function largeNation(event) {
  const cut = announceFromCities();
  if (cut === null) return false;
  // PB-374 (PM 10873 §6): `cities` is now what moved in this gift; the nation's SIZE rides beside
  // it as `nationCities`. An older event (or a pin constructing one) carries only `cities`, which
  // then still means the size the cut was written against.
  const raw = event && event.nationCities !== undefined && event.nationCities !== null
    ? event.nationCities
    : event && event.cities;
  const cities = Number(raw);
  return Number.isFinite(cities) && cities >= cut;
}

// The nation's name for the announcement line. The baked country table is the same one the aid note
// uses, so the name a player reads here is the name the payer's own line carried.
function nationLabel(event) {
  const country = event && event.country !== null && event.country !== undefined ? Number(event.country) : null;
  const named = country === null ? null : countryName(country);
  return named || "A nation";
}

function siteOf(match, id) {
  return (match.sites || []).find((site) => site.id === id) || null;
}

// The seat a piece belongs to, by id. A shot event names the target, not its side: the first-fight
// crisis has to know whether the seat was the one firing or the one being fired at.
function sideOfPiece(match, id) {
  const piece = (match.pieces || []).find((unit) => unit.id === id);
  return piece ? piece.side : "";
}

// The three classes the manual calls crisis messages (Manual "Crisis Messages", manual_pages
// L350-354): a first engagement, an enemy in sight, a unit destroyed. Each carries its cell so the
// page can offer one action that looks at the spot. Everything else - payday, a purchase, peace
// text - carries money or a sentence about the rules and no cell, because a jump on those would
// point at a place the news is not about.
function crisisCell(event) {
  const cell = cellOf(event);
  return cell ? { x: cell.x, y: cell.y } : null;
}

// Money is integer millions inside the server and billions everywhere a player reads it (Manual
// p.27). The round log used to print the raw millions - "paid 650" for a 0.65 billion payday - which
// read as 650 billion beside a pool that shows 0.65b (T-007 AC8).
function billionsText(millions) {
  const value = Number(millions);
  if (!Number.isFinite(value)) return "";
  const per = Number(millionsPerBillion()) || 1000;
  const text = (value / per).toFixed(3).replace(/\.?0+$/, "");
  return (text === "" || text === "-0" ? "0" : text) + "b";
}

function amountOf(event) {
  const value = Number(event && event.amount);
  return Number.isFinite(value) ? value : null;
}

// A round's worth of events, as one seat reads them. Order is the order things happened.
export function logLines(match, side, events, round) {
  const lines = [];
  const turn = Number.isFinite(Number(round)) ? Number(round) : Number(match && match.round) || 0;
  const every = Number(payEvery()) || 0;
  // PB-200 AC4: a line's round is the event's OWN round when the event carries one. A tool or an
  // answer is used between rounds and drained into the next one, so the frame it arrives in is one
  // round ahead of the fact it reports - the shape that made a cease fire read as event r1 / log r2.
  // Events with no round field (an escort, a scramble, an income line built by a caller) keep the
  // frame's round, which is what every earlier card pinned.
  let lineTurn = turn;
  // PB-263: `tag` marks a line as a WARNING, and only a warning. The message level (manual p.32)
  // hides tagged lines and never hides untagged ones, so a payday, a capture or a fight keeps
  // reading at every level. The values are the levels' own vocabulary: "spotted", "threat",
  // "serious".
  // `key` is the act's identity, shared with the page (public/acts.mjs): the mover's own echo and
  // this delivered line are one row, not two, whichever lands first (PB-330).
  //
  // PB-458: `bar` marks a line the Message Bar carries as well as the Log (Manual p.19 l.502-504
  // lists what that line carries: crisis messages, the opponent's typed messages, capture
  // announcements and air-mission results). A warning is already carried by its `tag`; the two kinds
  // no message level hides - a capture and an air-mission result - have no tag to travel on, so they
  // say so here. The page reads `tag || bar` and the ring filters warnings by level at ENTRY.
  const push = (text, tag, key, cell, bar) => {
    if (!text) return;
    const line = { round: lineTurn, text };
    if (tag) line.tag = tag;
    if (key) line.key = key;
    if (bar) line.bar = true;
    // PB-378: the crisis classes carry the cell they are about, so the page can offer one action
    // that looks there (Manual L350-354). A line with no cell - payday, a purchase, peace text -
    // gets no jump, and the page decides that from the payload rather than by reading the sentence.
    if (cell && Number.isFinite(Number(cell.x)) && Number.isFinite(Number(cell.y))) {
      line.x = Number(cell.x);
      line.y = Number(cell.y);
    }
    lines.push(line);
  };

  // PB-380: one destroyed piece is ONE loss line per seat, whatever produced the event and however
  // many rounds the batch takes to deliver it. The memory is kept ON THE MATCH, the same way
  // `sightSeen` is (PB-196): room.match is replaced by tickMatch's copy every round, so a
  // module-level Set would be discarded at the next tick, and a JS Set serialises to {} through the
  // room save - the exact way PB-378's per-piece stamp would have died at the first save/resume.
  // The map is keyed by PIECE ID, never by sentence or cell: two units can die on one cell in one
  // round (PB-216's overrun pair), and those are two real losses that must both read. The value is
  // the ROUND it was told, not a bare flag, because the log must stay re-buildable: a rebuild of
  // round N after round N printed is the same round, and the round-scoped indexes below (lostTold,
  // overrunCells) are what keep a rebuilt round from saying it twice (PB-346, pb123_place_prose).
  if (!match.lossTold || typeof match.lossTold !== "object" || Array.isArray(match.lossTold)) match.lossTold = {};
  const seatTold = match.lossTold[side] && typeof match.lossTold[side] === "object" && !Array.isArray(match.lossTold[side])
    ? match.lossTold[side]
    : {};
  match.lossTold[side] = seatTold;
  const toldAt = (id) => (Object.prototype.hasOwnProperty.call(seatTold, id) ? Number(seatTold[id]) : null);
  // Push a loss line unless every piece it names was already told in an EARLIER round. The ids are
  // recorded with the line's own round only when a line actually lands, so a kill the seat could
  // not see is not consumed by fog and can still be reported if the same piece is later seen.
  // PB-378: the cell rides the line like every other crisis row.
  const pushLoss = (text, ids, cell) => {
    if (!text) return false;
    const list = (Array.isArray(ids) ? ids : [ids])
      .filter((id) => id !== null && id !== undefined && id !== "")
      .map(String);
    const earlier = (id) => {
      const at = toldAt(id);
      return at !== null && at < lineTurn;
    };
    if (list.length && list.every(earlier)) return false;
    push(text, null, null, cell);
    const line = lines[lines.length - 1];
    if (list.length) {
      line.piece = list[0];
      if (list.length > 1) line.pieces = list;
    }
    for (const id of list) {
      if (!earlier(id)) seatTold[id] = lineTurn;
    }
    return true;
  };
  // PB-378 PD-4 (PM 11032/11038, frodo 11037 a-e): the manual's "whenever your units engage for
  // the first time" is PER PIECE. tick.mjs stamps match.firstFight as a plain object keyed by piece
  // id (a Set would serialise to {} through packMatch/unpackMatch and forget every unit at the
  // first save/resume), and this reader only reads it.
  const firstFight = match && match.firstFight && typeof match.firstFight === "object" && !Array.isArray(match.firstFight)
    ? match.firstFight
    : null;
  // One crisis line per piece: the engage and the shot of the same piece in the same round are one
  // event to the player, so the first line that speaks consumes the piece.
  const toldFirstFight = new Set();
  const firstFightCell = (event) => {
    if (!firstFight || !event) return null;
    const id = event.pieceId;
    if (id === undefined || id === null) return null;
    const key = String(id);
    if (Number(firstFight[key]) !== turn) return null;
    if (toldFirstFight.has(key)) return null;
    toldFirstFight.add(key);
    return crisisCell(event);
  };

  // PB-316: a mission ordered on a held clock is delivered to both seats at the ORDER
  // (lobby.mjs missionOp -> deliverSeatLog) and its copies are still queued for the round's film
  // frame. The flush hands those stamped copies here as well, so `loggedOnOrder` is what keeps the
  // strike from reading a second time; the film still renders it, because film.mjs reads the events
  // appendFrame stored and this filter is local to the seat's log.
  const rows = (Array.isArray(events) ? events : []).filter((event) => !(event && event.loggedOnOrder === true));

  // PB-123: overrun events are grouped per cell per side before the loop, so two units lost on one
  // cell in one round read as ONE line with a count (the sighting shape), and the count cannot
  // drift if this log is rebuilt for the same round.
  const overruns = new Map();
  for (const event of rows) {
    if (!event || event.type !== "overrun") continue;
    const key = overrunKey(event);
    const row = overruns.get(key) || { count: 0, ids: [] };
    row.count += 1;
    // PB-380: the group's target ids are the pieces it counts, so the count line can record every
    // one of them as told - and a re-delivered overrun for any of them is one loss, not two.
    if (event.target !== null && event.target !== undefined) row.ids.push(String(event.target));
    overruns.set(key, row);
  }
  const overrunDone = new Set();

  // PB-216: one overrun is one loss, and each seat reads it in its own voice. The event's `side`
  // is the seat that WON the overrun; `targetSide` is the seat that lost the piece. Two indexes
  // keep the round from saying it twice: the cells an overrun happened on (the winner no longer
  // also reads "an enemy unit was destroyed" for the piece it just ran over) and the losses the
  // `destroyed` event already named (the loser reads "lost an infantry" once, from that event).
  const overrunCells = new Set();
  const lostTold = new Set();
  // PB-701: a loss is told once per PIECE, not only once per cell. move.mjs writes an overrun at the
  // WINNER's cell and the `destroyed` event at the piece's own, so a tank that overruns from an
  // adjacent cell and then finishes the infantry reads two lines for one death - "lost an infantry
  // 1 cell west of Smolensk" (the tank's cell) and "... 1 cell south-west of Smolensk" (the piece's).
  // The cell key cannot see that; the piece id can.
  const lostPieces = new Set();
  const roundCellOf = (event) => {
    const cell = cellOf(event);
    if (!cell) return null;
    const at = Number.isFinite(Number(event && event.round)) ? Number(event.round) : "?";
    return at + ":" + cell.x + "," + cell.y;
  };
  for (const event of rows) {
    if (!event) continue;
    const at = roundCellOf(event);
    if (!at) continue;
    if (event.type === "overrun") overrunCells.add(at);
    else if (event.type === "destroyed") {
      lostTold.add(String(event.side) + ":" + at);
      if (event.pieceId) lostPieces.add(String(event.side) + ":" + String(event.pieceId));
    }
  }

  // PB-202 AC3: every shot used to be dropped, so a fight left no line at all. One line per pair
  // per round, with the shots counted and the strength the target is left on.
  const shots = new Map();
  for (const event of rows) {
    // PB-211 (PM 8762 §1(b), card 8745 §2 AC1): the militia is a shot like any other and is
    // aggregated here. The gate used to sit in this pass AND in the emit branch; both are out
    // together, because either one alone keeps the city's owner from reading its own militia.
    if (!event || event.type !== "shot") continue;
    const key = shotKey(event);
    const row = shots.get(key) || { event, count: 0, amount: 0, strength: event.strength };
    row.count += 1;
    row.amount += Number(event.amount) || 0;
    row.strength = event.strength;
    shots.set(key, row);
  }
  const shotDone = new Set();

  for (const event of rows) {
    if (!event || !event.type) continue;
    const mine = event.side === side;
    const theirs = SIDES.includes(event.side) && event.side !== side;
    // PB-200 AC4: this event's own round, when it names one.
    const ownRound = event.round;
    lineTurn = ownRound !== null && ownRound !== undefined && ownRound !== "" && Number.isInteger(Number(ownRound))
      ? Number(ownRound)
      : turn;

    switch (event.type) {
      case "income": {
        // Only your own payday. The enemy's purse is not yours to read.
        if (!mine) break;
        const paid = amountOf(event);
        if (paid === null) break;
        const from = Number(event.cities) || 0;
        push("paid " + billionsText(paid) + (from ? " from " + from + (from === 1 ? " city" : " cities") : ""));
        // PB-483: the shortage sentence the original prints when its count of fuel-starved cities
        // MOVED by more than one (FUN_15f4_0664 4748-4758, 1986/2023 only - the era branch itself is
        // the "only in these years" gate, decoded, not inferred). The three fragments are the
        // catalogue's own: 0x9a " of our cities ", 0x9b "is", 0x9c "are", 0x9d " short of fuel", so
        // the sentence is "<N> of our cities is/are short of fuel". N is the cities THIS payday's oil
        // penalty struck off the pay count (economy.pay computes it as oilShortCities); the producer
        // owns the once-per-pass test so the log stays a pure renderer. The seat reads only its own
        // shortage - `if (!mine) break;` above is the whole gate.
        if (event.oilShortBar) {
          const n = Number(event.oilShortCities) || 0;
          if (n > 0) push(n + " of our cities " + (n === 1 ? "is" : "are") + " short of fuel", null, null, null, true);
        }
        break;
      }
      case "threat": {
        // The alarm is for the seat whose capital is being approached, and only for it: the other
        // side gets its own alarm when the same happens to it.
        if (!mine) break;
        const name = event.name || "your capital";
        const distance = Number(event.distance);
        if (!Number.isFinite(distance)) break;
        push(distance === 0
          ? "enemy troops are on " + name
          : "enemy troops " + distance + " cell" + (distance === 1 ? "" : "s") + " from " + name,
          // PB-263: the alarm carries the level's word. A capital is the object of the war
          // (manual p.18), so every threat to one is SERIOUS; a plain threat is an approach to a
          // friendly city that is not yet on its doorstep (tick.mjs marks those `serious: false`).
          event.serious === false ? "threat" : "serious");
        break;
      }
      case "income_skipped":
        if (!mine) break;
        // PB-156: two different reasons, two different lines. A pool that is short is the side's own
        // doing; a skipped payday after detonations is the sky's, and telling a player "the pool is
        // short" when their purse is full sends them looking in the wrong dialog.
        // PB-233 AC (b): the gate's line NAMES the cities it took (economy.pay builds the note), so
        // the player learns the rule from the log instead of only seeing a purse that did not fill.
        push(event.reason === "gate"
          ? (typeof event.note === "string" && event.note.trim()
            ? event.note
            : "no pay this round: the sky gate after " + (Number(event.detonated) || 0) + " detonations")
          : "no pay this round: the pool is short");
        break;
      case "capture": {
        // A baked dock/facility is named after its own cell ("Dock 260,46"): that is a coordinate
        // wearing a place's clothes, so it is not a name a player can use (PB-123, same filter
        // landmarks() already applies to sightings). When the only name is coordinate-shaped the
        // line names the kind and puts the place in a trailing clause: "a dock changed hands 3
        // cells west of Tobruk".
        const site = siteOf(match, event.site);
        const realName = usableName(event.name) || usableName(site && site.name);
        const cell = site || cellOf(event);
        const place = placeOf(match, cell, side);
        const name = realName || unnamedSitePhrase(site, event.kind, Boolean(place));
        const where = realName || !place ? "" : " " + place;
        const visible = legible(match, side, cell);
        if (event.side === side || (event.from === side && event.side !== side)) {
          // You always know a site you took or lost, even off the map's lit part.
          // PB-458: a capture announcement is one of the four kinds Manual p.19 puts on the bar.
          // PB-459: the capturer reads the ORIGINAL's own sentence - exe_strings.txt:629, "We
          // liberated " (trailing space, it composes the place), which is the manual's own example at
          // p.19 l.505: "We liberated an oil field in Oman". The string table has no second verb
          // (grep -i captur over data/exe_strings.txt is 0 hits), so there is no "liberated vs
          // captured" split to port: every take reads "We liberated", including a site taken back.
          // The loser's and the observer's sentences are the port's own - no recovered string exists
          // for either - and they keep their wording.
          push(event.side === side ? "We liberated " + name + where : name + " was lost" + where, null, null, null, true);
        } else if (visible) {
          push(name + " changed hands" + where, null, null, null, true);
        }
        break;
      }
      case "capture_reward": {
        // PB-155: taking a city or a base pays the capturer 2 b. Only the seat that was paid reads
        // the amount; the other side already has the capture line and nothing about its cash.
        if (!mine) break;
        const paid = amountOf(event);
        if (paid === null || paid <= 0) break;
        push("capture reward +" + billionsText(paid));
        break;
      }
      case "destroyed": {
        // PB-474: an aircraft shot down in an air mission is not a generic loss. The original has two
        // sentences for it and gives each seat its own: FUN_1ac5_08d4 @ 1ac5:08d4 (:8467-8492) posts
        // id 0xe when the INTERCEPTOR dies (:8850) and 0xf when the ATTACKER dies (:8748-8759)
        // through FUN_1ac5_0968, which flips the id for the other admiral (:8503-8517). The
        // catalogue (DS:0x5052) resolves them to data/exe_strings.txt:253 `Enemy plane shot down`
        // and :455 `Our plane shot down` - so the seat that LOST the aircraft reads "Our plane shot
        // down" and the seat that did not reads "Enemy plane shot down". Same shape as PB-464/468/473:
        // the literal, Message Bar + Log, untagged, no cell (the sentence names no place). The
        // loser's own line needs no sight test; the other seat's is gated the way every enemy loss
        // is, because it is news about a cell this seat may not be able to see.
        if (event.airShootDown) {
          const key = "airkill:" + String(event.pieceId) + ":" + String(event.round);
          if (event.side === side) push("Our plane shot down", null, key, null, true);
          else if (legible(match, side, event)) push("Enemy plane shot down", null, key, null, true);
          break;
        }
        // A destroy event that names its site says why in the same line: an aircraft lost because its
        // air strip was taken reads as that, not as a bare "lost an aircraft at 80,99" (Manual p.10 is
        // the rule; economy.occupy emits the event inside the capture pass).
        // PB-123: the fallback is a PLACE, never the cell. A named event keeps its name; anything
        // else - no name, or a coordinate-shaped one - resolves through placeOf, and a board with
        // no usable landmark falls back to the bare vague sentence (D-028), which carries no digits.
        const named = usableName(event.name);
        const place = named ? null : placeOf(match, event, side);
        const where = named ? " at " + named : place ? " " + place : "";
        const why = event.cause === "capture" ? "; the air strip was captured" : "";
        // PB-346: cargo that dies at sea is the player's LAND piece. The event's `kind` is
        // "transport" (the hull the player never ordered), so a loss of an infantry they marched
        // read as "lost a transport" with nothing tying it back. Name the unit, then the hull.
        const cargo = event.cargoKind ? String(event.cargoKind) : null;
        // PB-378: a unit destroyed is one of the manual's three crisis classes, so the row carries
        // the cell whether the seat lost the piece or saw it die.
        const cell = crisisCell(event);
        if (mine && cargo) {
          pushLoss("lost your " + unitNoun(cargo) + " - it was cargo on a transport" + (where ? "," + where : "") + why, event.pieceId, cell);
        } else if (mine) pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, event.pieceId, cell);
        // PB-216: the winner reads its own overrun line for the piece it ran over, so the generic
        // "an enemy unit was destroyed" on the same cell and round would be the same loss twice.
        else if (event.note === "Overrun." && overrunCells.has(roundCellOf(event))) break;
        else if (legible(match, side, event)) {
          pushLoss("an enemy unit was destroyed" + where + why, event.pieceId, cell);
        }
        break;
      }
      case "overrun": {
        // Two overrun events on one cell in one round are ONE line with the count and the place,
        // the same shape the sighting line uses (PM answer, frodo 6701). The count is taken from
        // the round's own events, not incremented per push, so the line cannot drift if the log is
        // rebuilt twice for the same round.
        const key = overrunKey(event);
        if (overrunDone.has(key)) break;
        overrunDone.add(key);
        const group = overruns.get(key);
        const count = group ? group.count : 1;
        const ids = group && Array.isArray(group.ids) && group.ids.length
          ? group.ids
          : [event.target || event.pieceId];
        const place = placeOf(match, event, side);
        const where = place ? " " + place : "";
        // PB-216: `mine` is the seat that WON the overrun - move.mjs has always written `side` that
        // way - so the old own-side line ("a unit was lost") spoke in the loser's voice to the
        // winner. The winner now reads what it ran over. The seat that lost the piece reads its own
        // loss from the `destroyed` event of the same round; this branch only speaks for it when
        // that event is not in the batch (an overrun held in an earlier round).
        const what = event.kind ? unitNoun(event.kind) : "unit";
        // PB-378: an overrun is a unit destroyed - the same crisis class - so each arm carries the cell.
        const cell = crisisCell(event);
        if (mine) {
          pushLoss((count === 1 ? "an enemy " + what + " was overrun" : count + " enemy units were overrun") + where, ids, cell);
        } else if (event.targetSide === side) {
          if (lostTold.has(String(side) + ":" + roundCellOf(event))) break;
          // PB-701: the overrun carries the winner's cell, so the cell key above misses a death the
          // `destroyed` event already told at the piece's own cell. Drop the pieces that event named;
          // if it named every one of them, this round has nothing left to say (PB-216's two real
          // deaths on one cell still read twice - each of those pieces is named by its own event).
          const remaining = ids.filter((id) => !lostPieces.has(String(side) + ":" + String(id)));
          if (remaining.length === 0) break;
          pushLoss((remaining.length === 1 ? "lost " + unitPhrase(event.kind) : "lost " + remaining.length + " units") + where, remaining, cell);
        } else if (legible(match, side, event)) {
          pushLoss((count === 1 ? "an enemy unit was overrun" : count + " enemy units were overrun") + where, ids, cell);
        }
        break;
      }
      case "shot": {
        // PB-202 AC3: the line names both sides and the strength the target is left on. Before
        // this every shot was dropped, so a fight read as silence.
        const key = shotKey(event);
        if (shotDone.has(key)) break;
        const row = shots.get(key);
        if (!row) break;
        shotDone.add(key);
        // PB-208: a shot AT the seat's own piece is first-party news even when that piece is
        // already off the board. A killing hit removes the target before this log is built
        // (combat.mjs filters `doomed` after the exchange), and the removed piece was often the
        // only eye on its own cell, so `legible` read false and the very round that lost the unit
        // was the one round with no fight line. The event carries `targetSide` (combat.mjs) so the
        // reader is known from the shot itself, not from a board the dead piece has left.
        const onMe = row.event.targetSide === side;
        // PB-211 (PM 8762 §1(b), card 8745 §2 AC1/AC2): a city's militia is not a sighting, so the
        // sight test is DISABLED inside this branch. The two seats with first-party news are the
        // one whose city fired (`mine` - the event's `side` is the city's owner) and the one whose
        // piece took the 2 (`onMe`). Every other seat reads nothing: this is a widening of the
        // own-piece / own-action rule, never a blanket pass. The militia is what defends a city
        // (manual p.10, p.23), so its owner must read it shooting even at a cell it cannot see.
        const militia = row.event.militia === true;
        if (militia) {
          if (!mine && !onMe) break;
        } else if (!mine && !onMe && !legible(match, side, row.event)) break;
        const attackNoun = unitNoun(row.event.attackerKind);
        const targetNoun = unitNoun(row.event.targetKind);
        const who = mine ? "your " + attackNoun : "an enemy " + attackNoun;
        const whom = mine ? "an enemy " + targetNoun : "your " + targetNoun;
        const hits = row.count === 1 ? "a hit" : row.count + " hits";
        const amount = Math.round(row.amount * 100) / 100;
        const left = Number.isFinite(Number(row.strength))
          ? " (" + Math.round(Number(row.strength)) + " left)"
          : "";
        // PB-378 PD-4: this piece's first fight is the manual's first crisis class; a later fight
        // by the same piece, or a round it did not first fight in, is an ordinary row.
        push(who + " landed " + hits + " on " + whom + " for " + amount + left, null, null,
          firstFightCell(row.event));
        break;
      }
      case "escort_hold": {
        // PB-664: the escort has nowhere to stand beside its transport and says so - silence would
        // read as an escort that is working while it stands still. Once per hold, not once a round.
        if (!mine) break;
        push("an escort has no free cell beside its transport and holds station");
        break;
      }

      case "escort": {
        // Your own escort always reads; the enemy's only when one of your pieces can see the spot.
        if (!mine) break;
        // The line names what formed. It does not print a cell, a distance or a rate: none of
        // those are known for an escort, and a made-up one would be worse than the sentence.
        push("a warship is escorting a transport");
        break;
      }

      case "escort_released": {
        // PB-668: the link ended without the player asking. One line, in the owner's log only, and
        // it says WHY - a hull that quietly stops following reads as a bug, which is what it was.
        if (!mine) break;
        const why = String(event.why || "");
        const said = why === "sunk" ? " - it was sunk"
          : why === "captured" ? " - it was taken"
            : why === "landed" ? " - it landed"
              : "";
        push("a warship stopped escorting a transport" + said);
        break;
      }

      case "scramble": {
        // A scramble is your own aeroplane going up: the enemy's is only news if you can see it.
        if (!mine && !legible(match, side, event)) break;
        // PB-458: an air-mission result is one of the four kinds Manual p.19 puts on the bar.
        push(mine ? "an aircraft scrambled to intercept" : "an enemy aircraft scrambled", null, null, null, true);
        break;
      }

      case "strike": {
        if (!mine && !legible(match, side, event)) break;
        // PB-458: the strike's result rides the bar with its Log row (see `bar` above).
        push(mine ? "an aircraft flew a strike" : "an enemy strike went in", null, null, null, true);
        break;
      }

      case "air_mission_failed": {
        // PB-468 step 2 (PM 11928/11935). The attacker reads its own failure - "Our air mission
        // failed", data/exe_strings.txt:449, printed at 3f2b:4215, the entry immediately before
        // "We repelled an air mission" (3f2b:422c, :630) - and the other seat reads that repelled
        // sentence, but only when it can SEE the mission (the PB-463 sight gate). Both ride the
        // Message Bar the way PB-458 put air results there, untagged, with no cell: the sentence
        // names no place, and 11913 refused a repelled line on a zero-hit strike precisely because
        // the port could not tell "went in and missed" from "aborted". Now it can.
        const key = "air:" + String(event.pieceId) + ":" + String(event.round);
        if (mine) push("Our air mission failed", null, key, null, true);
        else if (legible(match, side, event)) push("We repelled an air mission", null, key, null, true);
        break;
      }
      case "blocked":
        if (mine) push("a unit could not step: the way was held");
        break;
      case "engage":
        // PB-097b: an attack order that reached an enemy-held cell completes here. It is the
        // player's own unit doing the closing, so only the owner reads it; the enemy arm needs
        // sight, the same as any other enemy movement.
        // PB-318 (PM room 10144): the line used to read "a unit engaged the enemy at range", which
        // named neither side nor target. It now says whose unit and what kind it closed on, in the
        // same shape as the shot line - and no cell, no distance, no piece id. `kind`/`targetKind`
        // are written by move.mjs completeAsEngage; an event from before that falls back to "unit"
        // rather than inventing a noun, and always keeps the side.
        // PB-378 PD-4: closing at range is the other half of "engaged for the first time" - the
        // engage event usually lands in the round BEFORE the piece's first shot. This piece's first
        // fight carries the cell; a later engagement by the same piece is an ordinary row. The
        // stamp is only consumed when a line is actually written.
        if (mine) {
          push("your " + unitNoun(event.kind) + " engaged an enemy " + unitNoun(event.targetKind) + " at range", null, null, firstFightCell(event));
        } else if (legible(match, side, event)) {
          push("an enemy " + unitNoun(event.kind) + " engaged your " + unitNoun(event.targetKind) + " at range", null, null, firstFightCell(event));
        }
        break;
      case "ready":
        if (mine) push("an aircraft is ready for a mission");
        break;
      case "previous_command_discarded": {
        // PB-492 (PM 12202 §3, card 0x00a): a second order replaced this piece's stored path, and the
        // original says so once per replacement. Only the mover reads it - it is the mover's own order
        // (logSeatsFor addresses the event's side) - and it rides the Message Bar with no cell and no
        // tag: catalogue[0x00a] "Previous command discarded", decoded in the node pin. No round gate:
        // the act is the seat's own and the peace already forbids the order that would discard one.
        if (mine) push("Previous command discarded", null, null, null, true);
        break;
      }
      case "transfer": {
        // PB-245 AC5: a peacetime transfer can be a ground or sea unit, not only a rebasing
        // aircraft, and at peace the other seat's units are invisible (p.31) - so the enemy arm
        // is gated on the war being on as well as on sight. A peacetime move the opponent can
        // read in the log would be the same leak the view closes.
        const air = String(event.kind ?? "") === "aircraft" || String(event.domain ?? "") === "air";
        // PB-330: the mover's own ack already wrote this act into the Log, so the delivered copy
        // carries the act's key and the page keeps the first of the two (one order, one row). The
        // enemy arm keeps no key: it never had an echo to collide with.
        if (mine) push(air ? "an aircraft rebased" : "a unit transferred", null, actKey("transfer", event.pieceId, event));
        else if (!peaceActive(match) && legible(match, side, event)) {
          push(air ? "an enemy aircraft rebased" : "an enemy unit transferred");
        }
        break;
      }
      case "embarked":
        // PB-346: this was the ONLY notice a player got, and it said neither which unit went aboard
        // nor what boarding costs. Name the unit and say what it is now: one hit sinks it.
        if (mine) {
          push("your " + unitNoun(event.kind || "unit") +
            " boarded a transport - cargo until it lands, and one hit sinks it");
        }
        break;
      case "landed":
        if (mine) push("your " + unitNoun(event.kind || "unit") + " landed");
        break;
      case "retired":
        break;
      case "oil_hold":
        // A side that ran the budget dry stops where it stands (T-033). PB-661: the stop is
        // SIDE-level - the port holds one meter per side - so the sentence must not name a unit.
        // The order stays live, so this is a stall, not a refusal, said once per episode.
        if (mine) push("out of oil: your ordered units stop");
        break;
      case "dry": {
        // Name the resource that actually ran out, rather than a fixed one.
        if (!mine) break;
        const kind = String(event.kind || "fuel");
        const spec = resourceSpec(kind);
        // A kind the config does not define is not a resource in this game. A stale event naming
        // one has no sentence to print.
        if (!spec) break;
        const stops = spec.blocksMovement !== false;
        push("out of " + kind + (stops ? ": units are not moving" : ""));
        break;
      }
      case "refuel":
        if (mine) push("refuelled");
        break;
      case "intel":
        if (mine) push("intel revealed " + (Number(event.reveals) || 0) + " enemy unit(s); they know");
        break;
      case "intel_seen":
        if (mine) push("the enemy read your positions");
        break;
      case "satellite":
        if (mine) push("a satellite pass revealed " + (Number(event.reveals) || 0) + " enemy unit(s)");
        break;
      case "satellite_down":
        // PB-224 AC4: the satellite that spent its last booster fuel falls out of orbit, and the log
        // says so - a unit that disappears with no line is the kind of absence a player cannot read.
        // PB-377: a killer takes satellites down, and the two causes are not the same news. The
        // manual's own string is "Recon satellite killed" (docs/re/SYSTEMS.md), so the burst reads as
        // a kill and the fuel fall keeps its old sentence.
        if (String(event.reason) === "killer") {
          if (mine) push("your recon satellite was destroyed by a killer satellite");
          else push("an enemy recon satellite was destroyed by a killer satellite");
          break;
        }
        if (mine) push("a recon satellite has burned its last booster fuel and fallen out of orbit");
        else if (legible(match, side, event)) push("an enemy satellite fell out of orbit");
        break;
      // PB-377: the burst itself. Both sides watch the orbital picture (p.12 shows both satellites),
      // so the explosion is public news; what each seat reads about its own losses comes from the
      // per-satellite `satellite_down` events the same tick wrote.
      case "killer_exploded": {
        const killed = Array.isArray(event.killed) ? event.killed : [];
        const who = mine ? "your killer satellite exploded" : "an enemy killer satellite exploded";
        if (!killed.length) {
          push(who + "; nothing was in range");
          break;
        }
        const own = killed.filter((sat) => sat && sat.side === side).length;
        // The firer reads its own losses too: p.12 L476-478 warns that its own satellite dies if it
        // is too close to the kill point.
        push(who + (mine
          ? "; you lost " + own + " of your recon satellites, the enemy lost " + (killed.length - own)
          : "; " + killed.length + " recon satellites destroyed"));
        break;
      }
      case "peace_elapsed":
        // PB-521 (c): the cold war's counter reached zero. PORT TEXT - the archive's catalogue
        // (modern/extracted/data/exe_strings.txt) names "Cold War" (id 203) as a label and has no
        // expiry message. Both seats read the same neutral sentence: the window expired, which is a
        // public fact, and the ONE seat that presses Begin Hostilities gets the "you began
        // hostilities" line above.
        push("the mandatory peace has run out; either side may begin hostilities");
        break;
      case "ceasefire": // an event written before PB-200: the old tool accepted on the spot
        if (mine) push("cease fire accepted; the war is over");
        break;
      // PB-200: an offer, a refusal and an agreement are three different facts, and each seat reads
      // them in its own voice. The offer is public (it was made to the other seat), so both sides get
      // a line; only the proposer reads the refusal as a refusal of its own offer.
      case "ceasefire_proposed":
        if (mine) push("cease fire proposed; your opponent must agree");
        else push("the enemy proposed a cease fire; answer it in the kit");
        break;
      case "ceasefire_declined":
        // `mine` is the seat reading the log; the event's `side` is the DECLINER (late.mjs files it
        // with side = the answering seat, by = the proposer). So the decliner owns the act.
        if (mine) push("you declined the cease fire; the war goes on");
        else push("your cease fire was declined; the war goes on");
        break;
      case "ceasefire_accepted":
        // PB-245: the war is at peace, not over (manual p.31).
        push("cease fire agreed; the war is at peace");
        break;
      case "peace_broken":
        // PB-245b AC2 (p.31-32): the seat that pressed Begin Hostilities reads what it did; the OTHER
        // seat reads the sentence naming the breaker, which is the one line p.31's "one message to
        // the other player" owes it. The sentence is carried on the event (peace.mjs), so the two
        // seats cannot read two different accounts of the same act.
        if (mine) push("you began hostilities; the war is on again");
        else push(String(event.note || "the peace is broken; the war is on again"));
        break;
      case "destination_set":
        // PB-245b AC4: only the owner reads the destination. The enemy is invisible at peace (p.31),
        // and a stored destination printed to the other seat would be the intent behind that
        // invisibility, which is the leak the view closes.
        // PB-330: same key as the mover's own echo (which carries the walk's round count), so the
        // two lines are one row.
        if (mine) push("a destination is set; it moves when the war begins", null, actKey("destination", event.pieceId, event));
        break;
      case "destination_launched": {
        // The war has begun, so the usual sight rule applies: the owner always reads its unit's
        // start, the other seat only when it can see the cell the unit starts from.
        const air = String(event.kind ?? "") === "aircraft";
        if (mine) push(air ? "an aircraft set off for its peacetime destination" : "a unit set off for its peacetime destination");
        else if (legible(match, side, event)) push("an enemy unit set off toward its peacetime destination");
        break;
      }
      case "destination_dropped":
        if (mine) push("a peacetime destination could not be walked and was dropped");
        break;
      case "aid":
        // PB-228: a gift buys a step for the city's nation, and it can be banked without turning
        // anything, so the line names the step it bought instead of implying a flip.
        //
        // PB-464: the step that turns a nation ALLIED reads the ORIGINAL's own sentence -
        // data/exe_strings.txt:628 `We gained an ally` (no trailing space: the exe composes no
        // argument, so the line carries none), on the city's own cell, bar + Log, untagged. It
        // REPLACES the port's own wording for that step - the parenthetical this build used to append
        // to "aid reached" - which named in the build's own words a step the original already has a
        // sentence for. Every other aid step keeps today's line: a gift that only banks a step, and the
        // hostile -> neutral step, both still read "aid reached <city>" because no recovered string
        // exists for either.
        if (mine) {
          if (event.turned === "allied") {
            push("We gained an ally", null, null, cellOf(event), true);
          } else {
            const step = event.turned === "neutral" ? " (its nation went neutral)" : "";
            push("aid reached " + (event.name || "a city") + step);
          }
          // PB-483: the step that actually moved cities also prints the ORIGINAL's alignment
          // announcement, once per pass. FUN_1eb5_0eae (decompiled.c 12181-12190) flips the owner
          // bits and then calls FUN_259b_055e(0xb9, 0xea, 0x0d, local_4 + 0xf, 4, 1) - 0xb9 " ",
          // 0xea "city", 0x0d " changed alignment" from the catalogue at DS:0x5052 - only when
          // local_4 (the count that moved) is non-zero. The port names the city that moved instead
          // of the exe's numeric fourth word: the picked city when it moved (that is the city the
          // player chose), otherwise the first city the walk moved. UNVERIFIED, as PM 12202 §4 asked
          // marked: whether that fourth word is the count or a level is not settled statically, so
          // nothing here depends on it - the sentence carries a name, not a number.
          const movedCities = Array.isArray(event.moved) ? event.moved : [];
          if (Number(event.cities) > 0 && movedCities.length > 0) {
            const picked = movedCities.find((site) => site && String(site.id) === String(event.site));
            const named = picked || movedCities[0];
            const label = named && named.name ? String(named.name) : "";
            if (label) push(label + " city changed alignment", null, null, null, true);
          }
        } else if (event.turned === "allied") {
          // PB-473: the OTHER seat's twin of that sentence, and it exists in the original. PM 11948
          // amends PB-464 AC (d), which kept this seat silent.
          //
          // THE BRANCH. FUN_1eb5_156a @ 1eb5:156a (decompiled.c 12268-12401) resolves one aid step;
          // its own seat test is at :12387-12398 - the admiral whose id is 0xdb02 gets message 0xe2,
          // every other seat gets 0xe3, both through FUN_259b_055e (:12391 / :12397) with a 0 token
          // where the argument would be, so neither sentence takes one.
          //
          // THE STRINGS. The message catalogue is the word table at DS:0x5052, read by the bar
          // renderer at :18942 (`*(int *)(iVar1 * 2 + 0x5052)` is a segment offset into the table at
          // 3f2b). Decoded from CHQ_unpacked.EXE this turn (seg 3f2b base = file 0x328b0, from
          // 3f2b:4e12 "We discovered " and 3f2b:4215 "Our air mission failed"): 0xe2 -> 0x4cd1
          // data/exe_strings.txt:628 `We gained an ally` (PB-464, the acting seat) and 0xe3 -> 0x4ce3
          // :583 `The enemy got a crony` (this seat). Same adjacent-id seat pair as 0x14/0x15, the
          // air mission's own two sentences.
          //
          // THE SHAPE, identical to PB-464's line: the literal, Message Bar + Log, untagged, and NO
          // cell - the exe composes no argument, the sentence names no place, and a cell here would
          // pin a city on a line the other seat is not guaranteed to see.
          //
          // PORT DECISION: this REPLACES the PB-236 announcement for this one step instead of
          // stacking on it. One act, one sentence, and the sentence the code prints is this one; a
          // gift that only banks a step, and the hostile -> neutral step, keep PB-236 as it was.
          push("The enemy got a crony", null, null, null, true);
        } else if (largeNation(event) && legible(match, side, event)) {
          // PB-236 (manual p.30: "only large countries make it known that they have received
          // foreign aid"). A gift into a nation at or above the size cut is public, and the line
          // names the NATION and nothing else: not the giver, not the amount, not the standing it
          // moved. A gift into a smaller nation says nothing at all to the other seat, which is
          // the whole of the rule. The size test is deliberately independent of `cancelled` and
          // `turned`: a gift that cancelled a rival's banked one is announced by the nation's SIZE,
          // not by the cancel, so the log cannot leak a counter that the manual keeps quiet.
          //
          // Fog is the other gate and it is unchanged: `legible()` still decides whether this seat
          // knows the city at all, so "large and unseen" stays silent.
          push(nationLabel(event) + " reports receiving foreign aid");
        }
        break;
      case "bomb_hit": {
        // PB-478: a bombing run's result is one of the exe's OWN four sentences, picked by the
        // target's kind and by which seat is reading it. FUN_1ac5_0dbe @ 1ac5:0dbe (:8780-8795)
        // tests the site type (`local_4 & 7`, 5 = an oil field) and posts id 0x10 for every other
        // kind and 0x12 for a type-5 site through FUN_1ac5_0968 (:8496-8520), which prints the id
        // as given for the admiral who flew the mission and `param_1 ^ 1` for the other one. The
        // catalogue at DS:0x5052 resolves the four ids to exe_strings.txt:249 "Enemy city bombed",
        // :451 "Our city bombed", :252 "Enemy oil site bombed" and :454 "Our oil site bombed".
        // So the raider - it flew the run - reads the "Enemy ..." half and the site's owner reads
        // the "Our ..." half; the pair is 0x10/0x12 and 0x11/0x13 exactly as the flip produces it.
        //
        // Shape (the port's air-line shape, PB-458/463/468/473/474): the literal first, then the
        // site it is about as prose (the exe flashes the site on the map instead of naming it),
        // then the figures PB-157/PB-194 already print. Untagged, no cell argument, one row per
        // site per round, and on the Message Bar.
        //
        // The raider's own line needs no gate, and neither does the owner's: PB-157's rule stands,
        // a city you own is a city you know. The seat that is NEITHER (the port can seat more than
        // the exe's two admirals) keeps the port's sight gate and keeps the generic sentence - the
        // exe has no id to give a third admiral, and inventing one would be worse than the shape.
        const where = event.name ? " at " + event.name : "";
        const oilSite = event.bombTarget === "oil";
        // PB-478 gate 12074: the key is the RUN, not the site. A site-scoped key collapsed a
        // second aircraft's strike on the same site in the same round - PB-194's "already cut
        // this round" wording and a second, differently-sized city take both vanished before
        // the page saw them (logview's key dedupe). Siblings key the same way: air:<pieceId>.
        const key = "bomb:" + String(event.pieceId) + ":" + String(event.round);
        if (mine) {
          const bits = [];
          if (Number(event.cash) > 0) bits.push(billionsText(event.cash) + " taken");
          if (Number(event.unready) > 0) bits.push("unready " + Number(event.unready) + " rounds");
          if (Number(event.oil) > 0) bits.push("oil loss queued");
          // PB-194: a second strike on a field already cut for this settlement queues nothing.
          else if (event.kind === "facility") bits.push("already cut this round");
          push((oilSite ? "Enemy oil site bombed" : "Enemy city bombed") + where
            + (bits.length ? ": " + bits.join(", ") : ""), null, key, null, true);
        } else if (event.owner === side) {
          const bits = [];
          if (Number(event.cash) > 0) bits.push("lost " + billionsText(event.cash));
          if (Number(event.unready) > 0) bits.push("unready " + Number(event.unready) + " rounds");
          if (Number(event.oil) > 0) bits.push("oil cut next round");
          else if (event.kind === "facility") bits.push("already cut this round");
          push((oilSite ? "Our oil site bombed" : "Our city bombed") + where
            + (bits.length ? ": " + bits.join(", ") : ""), null, key, null, true);
        } else if (legible(match, side, event)) {
          push((oilSite ? "an enemy oil site was bombed" : "an enemy city was bombed") + where,
            null, key, null, true);
        }
        break;
      }
      case "nuke": {
        // PB-389 (PM 10984): the strike's own line names the side that FIRED. It used to read "a
        // nuke was launched" to the firing seat and "an enemy nuke was launched" to the other one,
        // so the actor's identity had to be inferred from the peace line, and a seat reading its own
        // history (or anyone reading both panes) could not tell who launched at all. The name is the
        // ACTOR's - late.mjs files the nuke event with `side` = the launcher - never the reader's:
        // the firing seat reads "you (Blue)", every other seat reads "Blue". Voice and name are two
        // different questions and this line answers both.
        const who = event.side === "blue" ? "Blue" : event.side === "red" ? "Red" : "the other side";
        push(mine ? "you (" + who + ") launched a nuke" : who + " launched a nuke");
        break;
      }
      case "nuke_switch": {
        // PB-563 (PM 13102): the city switch is the one thing a strike changes that the toast says
        // once and then forgets. The Log keeps it, so Previous Message can recall it after the flash
        // line has timed out.
        //
        // The sentence is the TOAST's own, read off the event's note rather than composed a second
        // time here: `late.mjs` builds it once, the page flashes `event.note` verbatim, and a
        // second composition is exactly how the two would drift apart. The event fires for two
        // shapes - cities moved, or wanted>0 with no city in the world swayable - and the second is
        // not a switch: it carries an empty list and is NOT logged (PM 13102 AC2).
        const turned = Array.isArray(event.switched) ? event.switched.filter(Boolean) : [];
        const text = typeof event.note === "string" ? event.note.trim() : "";
        if (!turned.length || !text) break;
        // PB-451/PB-460 gating (PM 13102 AC3): the line is warning-class news, and level 1 is the
        // strictest rung that still shows a warning, so it rides "serious" - levels 3, 2 and 1 keep
        // it and level 0 silences it, one rule read from showsLineAt. The key is the detonation's
        // own, so a re-delivered event (the order path, then the round's drain) stays one row.
        push(text, "serious", "switch:" + String(event.side) + ":" + String(event.detonated));
        break;
      }
      case "nuke_warning":
        // Global news: the count is shared, so both seats read the same warning.
        push("the sky is dimming: " + (Number(event.detonated) || 0) + " detonations");
        break;
      case "nuclear_winter":
        push("nuclear winter: the war is over and neither side holds anything");
        break;
      case "win": {
        // The set is the era's, not two fixed seats: 1918 is won by holding London, Berlin and
        // Paris, and neither of those last two is 62 or 63. Report the size the match actually
        // decided on, so the last line the player reads agrees with the rule that ended it.
        const size = match && match.capitalSet && Array.isArray(match.capitalSet.list)
          ? match.capitalSet.list.length
          : 0;
        const set = size ? "every capital (" + size + " of " + size + ")" : "every capital";
        // The reason travels with the fact. The tick records the capital whose fall completed the
        // set; a win line that leaves it out is the sentence that made a real win look like an
        // accident in the T-010 sweep.
        const last = event.name
          ? "; " + event.name + " fell" + (Number.isInteger(Number(event.round)) ? " at round " + Number(event.round) : "") + " last"
          : "";
        push((event.side === side ? "you hold " : "the enemy holds ") + set + last);
        break;
      }
      default:
        break;
    }
  }

  // Contact is the line that teaches the sight rule: an enemy piece the seat may see is
  // reported by PLACE, never by map coordinate (PB-121; PB-044 / T-021 AC8: player text names
  // places, and a bare "at 1,64" is a map-internal fact a player cannot use). The filter is not
  // repeated here — the seat view already decided what this side can see, concealing era
  // included, so a hidden enemy cannot leak through the log.
  //
  // PB-393: the sighting is about a PIECE entering sight, not about a cell being stepped on.
  // PB-196 stopped the per-round heartbeat for a piece that held still, but the memory was keyed
  // by CELL, so every cell an enemy walked onto inside sight raised a fresh "spotted" crisis: a
  // live 1942 seat read 101 such lines in 20 rounds, which is about one per moving enemy per
  // round. The manual (L351) raises this crisis "whenever … you spot an enemy" - an ENTRY, not a
  // step. So the memory is the previous round's visible enemy PIECE IDS, and a line is raised only
  // for a piece that was not visible in the round before.
  //
  // Two enemies on one cell are still ONE line that says how many (PB-123 / T-021 AC8), so the
  // entries are grouped by the cell they entered on. The key names the pieces whose entry raised
  // the line and the round it was raised in: the page dedupes keyed rows on the key across the
  // whole buffer (logview.mjs appendLog), so a bare "sight:<id>" - or the old "sight:<x>,<y>" -
  // would be swallowed on a SECOND entry, which is exactly the r6-out/r8-back case (AC b).
  //
  // The memory is kept ON THE MATCH: room.match is replaced by tickMatch's copy every round, so a
  // module-level Set would be discarded. It is refreshed on every round, including a round with no
  // events (the caller runs this builder for the clock, not only for events), so "absent last
  // round" really does mean "out of sight last round". A plain array of ids, never a Set: a Set
  // serialises to {} through the room save (PB-378's stamp died that way).
  if (!match.sightSeen || typeof match.sightSeen !== "object") match.sightSeen = {};
  const reported = Array.isArray(match.sightSeen[side]) ? match.sightSeen[side] : [];
  const reportedIds = new Set(reported.map(String));
  const seenIds = new Set();
  // PB-761: the real piece behind a view row. `forSeat` sends copies, and the settle counter lives
  // on the piece, so every report below resolves the id back to `match.pieces`.
  const pieceById = new Map();
  for (const unit of match.pieces || []) {
    if (unit && unit.id !== undefined && unit.id !== null) pieceById.set(String(unit.id), unit);
  }
  const visible = forSeat(match, side).pieces || [];
  // Grouping key only, never player text: the cell is where the entry happened, and the line a
  // player reads comes from sightText(), which resolves a place through placeOf. Classified here
  // so it is not an unclassified coordinate producer (PB-123 / frodo 6969 item 4).
  const entries = new Map(); // "x,y" -> { cell, ids } for the pieces that entered this round
  for (const unit of visible) {
    if (unit.side === side) continue;
    const cell = { x: wrapX(unit.x), y: Number(unit.y) };
    // The piece id is the sighting's identity. An object with no id - a probe, not a board piece -
    // falls back to its cell, which is PB-196's reading for the only case that can produce one.
    const fallback = "cell:" + cell.x + "," + cell.y;
    const id = unit.id === undefined || unit.id === null || unit.id === "" ? fallback : String(unit.id);
    seenIds.add(id);
    // PB-761 (b): `0xd16` gates the report, not the sight. The piece is still SEEN this round (it
    // stays in `seenIds`), but a sub or carrier that reported less than ten visits ago does not
    // announce itself again - which is the 1-round re-arm this card replaces, and the reason a
    // contact that holds still no longer re-warns every other round.
    const reportedPiece = pieceById.get(id);
    if (reportedPiece && (reportedPiece.kind === "submarine" || reportedPiece.kind === "carrier")
        && !reportReady(reportedPiece, turn)) {
      continue;
    }
    if (reportedIds.has(id)) continue;
    const cellKey = cell.x + "," + cell.y;
    const slot = entries.get(cellKey) || { cell, ids: [] };
    slot.ids.push(id);
    entries.set(cellKey, slot);
  }
  for (const { cell, ids } of entries.values()) {
    // Sorted so a rebuilt round composes the same key it printed the first time (PB-346).
    ids.sort();
    const group = visible.filter(
      (other) => other.side !== side && wrapX(other.x) === cell.x && Number(other.y) === cell.y
    );
    const count = group.length;
    lines.push({
      round: turn,
      key: "sight:" + ids.join("+") + ":" + turn,
      // PB-404b: the line names the door the piece came through, the same `source` the badge hover
      // reads, so an intel-only sighting stops saying "in sight".
      // PB-408: a stacked group is named by the doors its pieces came through as well. A group sold
      // entirely by a paid tool says so, and a mixed group splits the sentence so a revealed piece
      // never hides behind a plain sighting's word while still counting the pieces actually seen.
      text: sightText(match, side, cell, group),
      tag: "spotted",
      // PB-378: an enemy spotted is a crisis class. The cell carried here is the sighting cell -
      // the last cell the message itself already tells the seat about - never where the unit might
      // be heading, so a jump cannot reveal a cell the seat cannot see (AC d).
      x: cell.x,
      y: cell.y,
    });
    // PB-761: the line IS the report, so the pieces it names take the exe's stamp (`0xd16 = 10`,
    // :7169). Only the two classes the emitter can name - kind 7 and kind 9 - carry a counter.
    // PB-777: and the acquisition's own class goes on the candidate at the same moment (`:7520`,
    // class 6 for a submarine sighting, 5 on the general acquire path) - that write is what keeps
    // the contact out of the next six rounds of re-reports.
    for (const id of ids) {
      const piece = pieceById.get(id);
      if (!piece || (piece.kind !== "submarine" && piece.kind !== "carrier")) continue;
      stampReport(match, piece, turn);
      stampActivity(piece, turn, piece.kind === "submarine" ? 6 : 5);
      stampSpotted(piece, turn);
    }
  }
  match.sightSeen[side] = [...seenIds];

  // PB-472: the sight sweep's other sentence. FUN_1c0d_08e4 (:9380-9419) reveals what a piece's
  // sweep finds and, for an enemy site, posts "We discovered " + its subtype (0xf3 + 0xf4..0xf7,
  // catalogue DS:0x5052). MEASURED: both callers sit inside `3 < *(uint*)0x19e` (decompiled.c
  // :9146/:9153 and :4823/:4824), so it fires only in era index 4, the concealed start; the once-only
  // mark is the site's own 0x1102 known bit (:9392 writes it, :6780 filters it). Fired from HERE
  // because this builder already runs per seat against that seat's own sight; see discoveries.mjs.
  discoverSites(match, side, push);

  // PB-761 (a): "Our carrier engaged", on the original's trigger. decompiled.c 7123 fires the
  // report when a carrier is the ATTACKER and 7126 when it is the TARGET of the exchange, both gated
  // on the carrier's own settle counter (`0xd16 == 0`); proximity is not a trigger at all. The
  // string and its manual reading are PB-452a's:
  //   "Our carrier engaged in the " (exe_strings.txt:450; manual p.44 l.1280: "Don't ignore 'Carrier
  //   Engaged' warning messages. This can sometimes mean that an enemy sub, not yet spotted, has
  //   been detected somewhere in the area.")
  // The port's combat pass already emits one `shot` event per landed shot, carrying the attacker's
  // `pieceId` and the `target`, so the pass is read here rather than re-deriving contact. A sub or
  // ship that merely sits inside the pair table's range now raises nothing - that is the false
  // positive docs/re/COMBAT.md's carrier-engaged GAP row recorded.
  //
  // The cell is the seat's OWN carrier cell, never the enemy's: a sighting already carries the
  // enemy's cell, and this line must not add a cell the view withheld.
  const passShots = (Array.isArray(events) ? events : []).filter(
    (event) => event && event.type === "shot" && event.militia !== true
  );
  const firedIn = (id) => passShots.some((shot) => String(shot.pieceId) === String(id));
  const hitIn = (id, seat) => passShots.some(
    (shot) => String(shot.target) === String(id) && (shot.targetSide === undefined || shot.targetSide === seat)
  );
  const carriers = (match.pieces || []).filter((unit) => unit && unit.side === side && unit.kind === "carrier");
  if (carriers.length && !peaceActive(match)) {
    const engaged = carriers.filter(
      (carrier) => reportReady(carrier, turn) && (firedIn(carrier.id) || hitIn(carrier.id, side))
    );
    if (engaged.length) {
      const first = engaged[0];
      lines.push({
        round: turn,
        key: "carrier:" + engaged.map((unit) => String(unit.id)).sort().join("+") + ":" + turn,
        text: engaged.length === 1 ? "Our carrier engaged" : "Our carriers engaged",
        // PB-452a AC3: the manual's p.32 l.1031 scale puts this warning at level three, the same
        // rung as "enemy units spotted". A tag the level vocabulary does not admit at 2, 1 or 0 is
        // exactly that: showsLineAt keeps it at 3 and silences it everywhere below.
        tag: "engaged",
        x: wrapX(first.x),
        y: Number(first.y),
      });
      for (const carrier of engaged) stampReport(match, carrier, turn);
    }
  }

  // PB-761 (a): "Our sub engaged", on the original's own gate. decompiled.c 7116 fires the report
  // only when the submarine is the ATTACKER (`uVar5 == 7`), its move state is still 0 (`bVar2 & 7 ==
  // 0` - a boat that moved this pass does not announce itself), and its stay-quiet byte `0xd16` is
  // zero. A sub that is merely in range, or that is being shot at, says nothing here. The string and
  // the PM's SHORT form are PB-461's:
  //   "Our sub engaged in the " (exe_strings.txt:457 = table index 216; carrier is :450), sea half
  //   PB-455's, so the port prints "Our sub engaged" and never the dangling "in the ".
  // PB-777 (a''): the three tests are the exe's, not a move state. `194c:0284` reads the piece's
  // ACTIVITY counter (`0xC46 & 7` - nothing has happened to this boat in the last six tick steps,
  // activity.mjs) and `194c:028a` its settle byte. PB-761's "a boat that moved does not announce
  // itself" was the port's `movedRound` reading; the byte is written by events, never by a step
  // (frodo 15770), so a submarine that stepped AND fires announces itself, and a wedged, ordered boat
  // still does if something happened to it. The cell is the seat's OWN submarine cell, never the
  // enemy's.
  //
  // SINGULAR, ALWAYS (PM 11896/11900): the exe carries only "Our sub engaged in the " (exe_strings.txt:457, table index 216) and no plural form anywhere, so the port does not invent one. Two of our boats engaged in the same round print ONE line, exactly "Our sub engaged" - the message is about the engagement, not a census of our submarines - and one boat in range of two enemies is likewise one line.
  const submarines = (match.pieces || []).filter((unit) => unit && unit.side === side && unit.kind === "submarine");
  if (submarines.length && !peaceActive(match)) {
    const engagedSubs = submarines.filter(
      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && settleOf(sub) === 0
        && firedIn(sub.id)
    );
    if (engagedSubs.length) {
      const first = engagedSubs[0];
      lines.push({
        round: turn,
        key: "sub:" + engagedSubs.map((unit) => String(unit.id)).sort().join("+") + ":" + turn,
        // PM 11896: the singular, once, whatever the count - the exe has no plural for this line.
        text: "Our sub engaged",
        // PB-461 AC: the level-3 rung. The same "engaged" tag PB-452a put on the carrier warning,
        // so showsLineAt keeps it at 3 and silences it at 2, 1 and 0 - never a second threshold.
        tag: "engaged",
        x: wrapX(first.x),
        y: Number(first.y),
      });
      // PB-777: the emitter's own two writes - the report stamp (`:7169`) and the activity class
      // (`:7121`, class 6 because the attacker is a submarine). Together they are why a boat that
      // fires two passes running reports ONCE: the second pass reads a counter it wrote itself.
      for (const sub of engagedSubs) {
        stampReport(match, sub, turn);
        stampActivity(sub, turn, 6);
        stampSpotted(sub, turn);
      }
    }
  }

  // PB-761 (c): the acquisition report, decompiled.c 7525 - inside FUN_194c_0832's sweep and only on
  // its normal pass (`param_2 == 0`), so the re-acquisition sweep (8050) is excluded. The exe's
  // emitter names the piece that was just acquired, and its enemy-side words are the two SPOTTED
  // strings, not a second "engaged" pair: `0xb + 0xbb = 0xc6` "Enemy sub spotted in the " and
  // `0x44 + 0xbb = 0xff` "Enemy carrier spotted in the " (docs/re/COMBAT.md's id table). The entry
  // rule above already prints those on a first sighting, so this block owns the RE-report: a target
  // still in sight, STILL, and quiet-expired after ten visits.
  //
  // PB-770: the state 7525 tests is the ACQUIRED piece's own, never the acquirer's. `local_8` is
  // `byte[local_1e + 0xc46]` for the target record (`local_1e`, :7498), and the kind beside it is
  // read off the same record at :7488 and again at :7526; the piece that did the acquiring never
  // appears in the window (FUN_194c_1636 :8026-8057, PB-768's research). So `(local_8 & 7) == 0` is
  // the TARGET's move state and the TARGET's `0xd16` is the quiet gate - both kept below - and the
  // viewer is not a condition at all: a piece under way that holds a still, quiet-expired enemy
  // kind 7 or kind 9 in sight re-announces it. PB-761 shipped a still-VIEWER gate as well, which
  // read the port's per-seat sight union as if it were one observer; that narrowing is retired here
  // (PM 15737). `insideSight` is still asked because the port has no exe-local viewer to test - it
  // is the same "this seat can see it" test the entry rule above already made.
  // One counter, the same `0xd16`, governs this report and the two above (COMBAT.md: "one
  // byte per piece, gates every report that piece makes").
  const seenNow = new Set((Array.isArray(match.sightSeen[side]) ? match.sightSeen[side] : []).map(String));
  // NOT a stillness test: "this seat still has a piece that can see", so a side whose pieces are
  // gone cannot report on a contact its own sight union no longer carries.
  const watchers = (match.pieces || []).filter((unit) => unit && unit.side === side);
  if (watchers.length) {
    for (const id of seenNow) {
      const target = pieceById.get(id);
      if (!target || target.side === side) continue;
      if (target.kind !== "submarine" && target.kind !== "carrier") continue;
      // A piece that reported earlier in THIS round (the entry path above) has already been
      // announced; the acquisition report is the re-report, so it waits for a later round.
      if (Number(target.reportRound) === turn) continue;
      // PB-777 (a''): the exe's two terms on the ACQUIRED piece, in the exe's order - its activity
      // counter (`(local_8 & 7) == 0`, :7498/:7525) and its settle byte (`0xD16 == 0`). The counter
      // is written by events (a shot at it, an acquisition, a claim), so a contact that is merely
      // IN SIGHT is quiet here and the settle byte is what spaces the re-report ten rounds apart.
      // `movedRound` is retired: a boat that stepped is not "not quiet" in the exe.
      if (activityOf(target, turn) !== 0) continue;
      if (settleOf(target) !== 0) continue;
      if (!reportReady(target, turn)) continue;
      if (!watchers.some((unit) => insideSight(unit, target))) continue;
      lines.push({
        round: turn,
        key: "acquired:" + String(target.id) + ":" + turn,
        text: target.kind === "carrier" ? "Enemy carrier spotted" : "Enemy sub spotted",
        tag: "spotted",
        x: wrapX(target.x),
        y: Number(target.y),
      });
      stampReport(match, target, turn);
      // `:7520`: the acquisition plants its class on the candidate - 6 for a submarine sighting, 5 on
      // the general acquire/claim path. It is what silences the next six rounds of this contact.
      stampActivity(target, turn, target.kind === "submarine" ? 6 : 5);
      stampSpotted(target, turn);
    }
  }

  return lines;
}

// Compass words for the direction from a landmark to the sighting. Y grows south on this board.
const COMPASS = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];

function wrapX(x) {
  return ((Number(x) % CELL_W) + CELL_W) % CELL_W;
}

// A baked dock/facility is named after its own cell ("Dock 260,46"): a map coordinate wearing a
// place's clothes. PB-121 rejected those for sightings; PB-123 rejects them for every emitter.
const COORDINATE_SHAPED = /\d+\s*,\s*\d+/;
// PB-186: the extract names the sites it has no string for after their own row ("site_72"). That is
// an internal id wearing a name's clothes, the same defect as a coordinate, so it is not a name a
// player can use - and the type-5 oil fields have no name in the original at all (PB-153).
const PLACEHOLDER_NAMED = /^site[_\s-]*\d+$/i;

function usableName(name) {
  if (name === null || name === undefined) return null;
  const text = String(name).trim();
  if (!text || COORDINATE_SHAPED.test(text) || PLACEHOLDER_NAMED.test(text)) return null;
  return text;
}

// The phrase for a site that has no usable name. Type 5 is the oil field (PB-153, one predicate in
// sitetype.mjs); "the" when a place clause follows ("the oil field 2 cells west of Jerusalem"),
// "an" when the board offers no landmark. Before this, an unnamed oil field read as "a facility",
// and the extract's placeholder row name reached the player as "took site_72".
function unnamedSitePhrase(site, kind, placed) {
  // PB-364: the subtype names the site, the asset list's word does not. The two disagree on 14 of
  // 84 sites at 1986 (era.mjs) - a type-3 base is drawn as a `city` in the asset list - and a
  // capture line that called Sevastopol "a city" is the same confusion that made its 2 b reward
  // look like a city's income (PB-360). sitetype.siteKindOf is the reader the purse uses.
  const subtype = siteKindOf(site);
  const word = String(subtype || (site && site.kind) || kind || "site");
  if (subtype === "oil" || isOilField(site) || word === "oilfield" || word === "well") {
    return (placed ? "the" : "an") + " oil field";
  }
  if (word === "docks" || word === "dock") return "a dock";
  return "a " + word;
}


// The seat's own cities and capitals are the landmarks a player reads first. When the enemy is
// nearer a named site the seat does not hold (the board draws every site's name), that site is the
// better answer - "3 cells east of Moscow" says more than "90 cells east of Boston" - so all named
// sites are candidates and an own city wins a tie. A board with no names gets a bare sighting.
function landmarks(match, side) {
  const out = [];
  for (const site of match.sites || []) {
    // PB-186: the same name predicate, so a placeholder row ("site_64") is never a landmark either -
    // otherwise the fix moves the token from the capture line into "3 cells east of site_64".
    if (!site || !usableName(site.name)) continue;
    // PB-546: a levelled site keeps its row and kind; the cleared type stops it counting as ours.
    out.push({ site, own: site.owner === side && site.type !== 0 && (site.kind === "city" || site.kind === "capital") });
  }
  return out;
}

// PB-408: the doors of a stacked group, counted from the same `source` PB-404 stamped. A missing
// source is a plain sighting: pre-PB-404 fixtures and hand-built groups carry no key, and for them
// the old wording is the truthful one. Never a `Set` or a Map here - this is a sentence helper that
// must stay serialisable-free and pure (PB-378).
function doorCounts(group) {
  const counts = { sight: 0, intel: 0, satellite: 0 };
  for (const unit of group) {
    const source = unit && unit.source;
    if (source === "intel") counts.intel += 1;
    else if (source === "satellite") counts.satellite += 1;
    else counts.sight += 1;
  }
  return counts;
}

function mixedReveal(counts) {
  const hidden = counts.intel + counts.satellite;
  const verb = hidden === 1 ? "is" : "are";
  if (counts.intel > 0 && counts.satellite > 0) {
    return hidden + " " + verb + " revealed (" + counts.intel + " by Intel, " + counts.satellite + " by satellite)";
  }
  return hidden + " " + verb + " revealed by " + (counts.intel > 0 ? "Intel" : "satellite");
}

function sightText(match, side, cell, group) {
  const place = placeOf(match, cell, side);
  const count = group.length;
  if (count === 1) {
    // PB-404b: a single enemy the seat can only see because a paid tool looked says which door.
    // The words match the badge hover ("seen by intel scan" / "seen by satellite") in intent but
    // stay a log sentence: "an enemy is revealed by Intel 10 cells east of Reykjavik".
    const source = group[0] && group[0].source;
    if (source === "intel") {
      return "an enemy is revealed by Intel" + (place ? " " + place : "");
    }
    if (source === "satellite") {
      return "an enemy is revealed by satellite" + (place ? " " + place : "");
    }
    // PB-452a: a submarine is the original's own crisis line, not a generic sighting. The exe's
    // string is "Enemy sub spotted in the " (exe_strings.txt:255) and the manual's message-bar
    // example is "Enemy sub spotted in the North Atlantic" (p.19 l.504). The sea half of that
    // sentence is PB-455's to earn: until cell->sea exists, the line stops at the part the port can
    // prove. A city-relative landmark would be a GUESSED REGION, which PB-452a forbids by name, so
    // a sub sighting carries no place clause at all and no digits.
    if (String((group[0] && group[0].kind) || "") === "submarine") return "Enemy sub spotted";
    // PB-460: a carrier gets the original's other crisis wording, string-table entry 274
    // "Enemy carrier spotted in the " - the mirror of the sub line, and the fourth of the four
    // message strings PB-455 measured (216/217 sub pair, 273/274 carrier pair). Same rule as the
    // sub line: the sea half is PB-455's to earn, so the port prints the part it can prove and
    // never a city-relative guess at a region. A carrier is called out by KIND because the original
    // calls it out by kind; every other hull keeps the generic sighting sentence.
    if (String((group[0] && group[0].kind) || "") === "carrier") return "Enemy carrier spotted";
    return place ? "an enemy is in sight " + place : "an enemy is in sight";
  }
  // PB-408: a stacked group names every door its pieces came through. All-paid says so; a group
  // mixing own eyes with a paid reveal counts both halves, so "in sight" is never said over a
  // piece a tool handed the seat.
  const counts = doorCounts(group);
  const hidden = counts.intel + counts.satellite;
  let sentence;
  if (hidden === 0) {
    sentence = count + " enemy units are in sight";
  } else if (counts.sight === 0) {
    sentence = count + " enemy units are " + (counts.intel > 0 && counts.satellite > 0
      ? "revealed (" + counts.intel + " by Intel, " + counts.satellite + " by satellite)"
      : "revealed by " + (counts.intel > 0 ? "Intel" : "satellite"));
  } else {
    sentence = counts.sight + (counts.sight === 1 ? " enemy unit is" : " enemy units are") +
      " in sight and " + mixedReveal(counts);
  }
  return place ? sentence + " " + place : sentence;
}

// PB-123: ONE place predicate, called where a name is produced rather than where it is printed, so
// a fourth emitter inherits the rule instead of repeating the defect. It returns a digit-free
// locative phrase ("at Smolensk", "3 cells east of Tobruk") or null when the board has no usable
// landmark - never a cell, never "the front". Callers that need a bare name strip the "at ".
export function placeOf(match, target, side) {
  const cell = cellOf(target);
  if (!cell) return null;
  let best = null;
  for (const { site, own } of landmarks(match, side)) {
    const rawX = wrapX(cell.x) - wrapX(site.x);
    const dx = rawX > CELL_W / 2 ? rawX - CELL_W : rawX < -CELL_W / 2 ? rawX + CELL_W : rawX;
    const dy = Number(cell.y) - Number(site.y);
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    if (!best || distance < best.distance || (distance === best.distance && own && !best.own)) {
      best = { site, dx, dy, distance, own };
    }
  }
  if (!best) return null;
  if (best.distance === 0) {
    // The landmark list already refuses unusable names, so this cannot be null on the shipped path;
    // it is the guard that keeps a future caller from printing "at null" if that filter moves.
    const at = usableName(best.site.name);
    return at ? "at " + at : null;
  }
  const turn = ((Math.atan2(best.dy, best.dx) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4);
  const direction = COMPASS[Math.round(turn) % 8];
  return best.distance + " cell" + (best.distance === 1 ? "" : "s") + " " + direction + " of " +
    usableName(best.site.name);
}
