// One running round, and the end of the match. Owner: A1.
//
// One call to tickMatch is one round: advance, resolve fights, take the sites the pieces stand
// on, run upkeep and pay, then look
// for a winner. Nothing here reads a clock, a timer or the wall time - the caller decides when
// a round happens, and roundSeconds lives in config/game.json. A held clock or a finished
// match returns before any module runs, so a held room cannot drift, burn fuel or pay income.
//
// The win condition is the archive's (1c0d:000c): the side that owns every capital in the era's
// set has won. The set is `match.capitalSet`, the file's subtype-1/2 rows joined to the live sites
// - not the two seats the page labels - and the holder is the site record's owner, which
// `economy.occupy` writes when troops take a capital's cell. The check runs when a capital changes
// hands, not every round: a capture is the only event that can complete the set, and that is what
// the original calls its routine from.

import { advance, attritionStep, repairStep } from "./move.mjs";
import { resolve, tickEntrench } from "./combat.mjs";
import { occupy, pay, upkeep } from "./economy.mjs";
import { tickAir } from "./air.mjs";
import { followEscorts } from "./escort.mjs";
import { holderOf as capitalHolder } from "./capitals.mjs";
import { CELL_W } from "./board.mjs";
import { siteAtCell } from "./siteindex.mjs";
// PB-224: the recon satellites fly, look and fall in their own pass. They never enter advance():
// they are above the board, so no cell, no fight and no capture belongs to them.
import { tickSatellites } from "./satellite.mjs";
// PB-230: a nuke paints wasteland on the MATCH, not on the shared grid; the attrition step reads it
// through a lookup (see the tick order below).
import { wastelandTerrain } from "./nukestrike.mjs";
// PB-734: the sighting memory's two call sites. The exe reaches the same `+1 & 7` tick from the
// war-room pass (`FUN_194c_1636 :8054`) and from the round hook (`FUN_15f4_0664 :4697`); mirroring
// both is the ruling, even though one port round is one pass today (see the note at each call).
import { tickSightMemory } from "./view.mjs";
// PB-761: the report settle counter's one decrement per round (`0xd16`, FUN_15f4_0002 :4578). It
// runs once here, on the piece's own visit, and never inside a per-pair loop.
import { tickReportQuiet } from "./log.mjs";
// PB-774: the round-end dispatch pick (FUN_1c0d_0b8a / FUN_1c0d_0c40).
import { dispatchPicks } from "./dispatch.mjs";

// The alarm speaks when enemy troops are this close to a capital. Eight cells is the sight rule's
// own radius: inside it, the player can see them coming, so the log should not be quieter than the
// board.
const ALARM_CELLS = 8;

// PB-263: the city index. This lives in a WeakMap keyed by the match's `sites` array: it is derived
// data that never enters the saved room, and a reloaded room simply rebuilds it.
const CITY_THREAT_INDEX = new WeakMap();
// A shared empty memory, frozen: a side with no threat this round stores no keys at all.
const EMPTY_CITY_ALARM = Object.freeze({});

function wrapCellX(x) {
  return ((Number(x) % CELL_W) + CELL_W) % CELL_W;
}

function cityThreatIndex(match, rebuild) {
  const sites = match.sites;
  if (!Array.isArray(sites)) return null;
  const cached = CITY_THREAT_INDEX.get(sites);
  if (cached && !rebuild) return cached;
  const capitals = new Set(
    ((match.capitalSet && match.capitalSet.list) || []).map((row) => String(row && row.siteId))
  );
  const index = { blue: buildCitySide(sites, "blue", capitals), red: buildCitySide(sites, "red", capitals) };
  CITY_THREAT_INDEX.set(sites, index);
  return index;
}

function buildCitySide(sites, side, capitals) {
  const cities = [];
  for (const site of sites) {
    // PB-546: a levelled site keeps its row and kind; the cleared type says it is no longer one.
    if (!site || site.owner !== side || site.kind !== "city" || site.type === 0) continue;
    if (capitals.has(String(site.id))) continue;
    const x = Number(site.x);
    const y = Number(site.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    cities.push({ id: String(site.id), name: usableName(site.name) || "a city", x: wrapCellX(x), y });
  }
  return { cities };
}

// A baked dock/facility name is a coordinate wearing a place's clothes (PB-121/PB-123); a city the
// board names that way is "a city" in a warning line, never "Dock 174,41".
function usableName(name) {
  if (name === null || name === undefined) return "";
  const text = String(name).trim();
  if (!text || /\d+\s*,\s*\d+/.test(text)) return "";
  return text;
}

function capitalName(match, cell) {
  // Indexed, not searched: this ran a 84-row find twice per room per round inside the alarm.
  const site = siteAtCell(match.sites, cell.x, cell.y);
  if (!site) return null;
  // PB-127: membership, not kind. 1918's Washington and Moscow are subtype 4 that year, so
  // applyEra demotes them to city and `kind === "capital"` would stop naming the real capitals
  // from the alarm. capitalSet is the same set the win check reads; the two seat cells are the
  // fallback for a match built without sites (a fixture, or a room older than the set).
  const set = match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list : null;
  if (set && set.length) {
    return set.some((capital) => Number(capital && capital.siteId) === Number(site.id)) ? site.name : null;
  }
  const seats = match.capitals || {};
  for (const side of ["blue", "red"]) {
    const seat = seats[side];
    if (seat && Number(seat.x) === Number(cell.x) && Number(seat.y) === Number(cell.y)) return site.name;
  }
  return null;
}

// The winner, or null. Read off the era's set alone: every capital owned by one side. A neutral
// capital blocks both sides, and a set the site list only partly carries decides nothing - the
// alternative is a win that is easier than the original's because a capital went missing.
// The caller reports the result; this does not change the match.
export function checkWin(match) {
  if (!match || !match.capitalSet) return null;
  const list = match.capitalSet.list;
  if (!Array.isArray(list) || !list.length) return null;
  if (Array.isArray(match.capitalSet.missing) && match.capitalSet.missing.length) return null;
  let winner = null;
  for (const capital of list) {
    const holder = capitalHolder(match, capital);
    if (!holder) return null;
    if (winner === null) winner = holder;
    else if (winner !== holder) return null;
  }
  return winner;
}

// Which of this round's capital captures actually completed the set.
//
// A round can take two capitals (measured: Paris and Tokyo fell in the same round of the T-010
// sweep), and the site loop visits them in id order, not in capture order. Naming the last one the
// loop happened to emit would blame a capital whose fall changed nothing. So walk the round's
// captures backwards from the finished board: restore the side a capture took the capital from and
// ask whether the winner still holds every capital. The first restore that leaves the winner short
// is the capture that decided the match.
function decisiveCapture(match, captures, winner) {
  const list = (match.capitalSet && Array.isArray(match.capitalSet.list)) ? match.capitalSet.list : [];
  const owners = new Map(list.map((capital) => [String(capital.siteId), capitalHolder(match, capital)]));
  let decisive = captures.length ? captures[captures.length - 1] : null;
  for (let i = captures.length - 1; i >= 0; i--) {
    const event = captures[i];
    const before = event.from === "blue" || event.from === "red" ? event.from : null;
    owners.set(String(event.site), before);
    const complete = list.every((capital) => owners.get(String(capital.siteId)) === winner);
    if (!complete) {
      decisive = event;
      break;
    }
  }
  return decisive;
}

export function tickMatch(match) {
  if (!match) return { match, events: [] };
  // A finished match is frozen: no movement, no income, no fuel. A held clock is paused the
  // same way. Both return the match untouched, before any module can mutate it.
  if (match.over) return { match, events: [] };
  if (match.clock !== "running") return { match, events: [] };

  match.round = Number.isInteger(match.round) ? match.round + 1 : 1;

  const events = [];
  // An escort order is given between rounds; its line belongs to the round that follows it.
  if (Array.isArray(match.pendingEvents) && match.pendingEvents.length) {
    events.push(...match.pendingEvents);
    match.pendingEvents = [];
  }
  // An escort holds station before its transport moves, so the ship trails the transport rather
  // than chasing the cell it just left. Its own events (PB-668: a link whose cargo is gone) land in
  // this round's log, not a round later - the seat has to be told while it can still act.
  const escortEvents = followEscorts(match);
  if (Array.isArray(escortEvents)) events.push(...escortEvents);
  // Modules that are still stubs return [] (or nothing). A round does not depend on them
  // producing events; it only depends on them being called in this order: advance, attrition,
  // combat, entrench, repair, capture, air, upkeep, pay (T-003's order, from Manual p.20-25).
  for (const step of [advance, tickSatellites]) {
    const produced = step(match);
    if (Array.isArray(produced)) events.push(...produced);
  }
  // PB-734: the PASS call site (`FUN_194c_1636 :8054`). It runs after `advance` because the exe's
  // writer paints during the walk (`FUN_194c_0832 :7500-7502`) and the tick ages what was written in
  // the same pass - seed then age, once, which is what makes a re-sighting re-seed at 2, never 3.
  tickSightMemory(match);
  // PB-230: wasteland painted by a nuke belongs to THIS match, not to the shared board grid, so
  // attrition reads it through the lookup seam move.attritionStep already had. A room with no
  // wasteland gets null back and takes the same grid path it always did.
  const scorched = wastelandTerrain(match);
  const burned = attritionStep(match, scorched);
  if (Array.isArray(burned)) events.push(...burned);
  // PB-761: one report visit per round, before the exchange that may consume it. The counter is on
  // the piece, so this is the whole of its clock; a piece that reported last round is still quiet
  // when combat runs, and ten rounds of visits empty it (0xd16's 10 -> 0).
  tickReportQuiet(match);
  // PB-774: the round-end dispatch pick. The exe's call site (decompiled.c 4596-4603) runs at the
  // END of a sweep that ended idle, immediately after the settle decrement above; the port has no
  // sweep, so one call per round is the honest mapping (Dev Tasks/PB-773 §5). It reads the movement
  // flag `advance` wrote earlier in this same round, stamps `reportQuiet = 10` on one unit per side
  // and prints nothing.
  dispatchPicks(match);
  for (const step of [resolve, tickEntrench, repairStep, occupy, tickAir, upkeep, pay]) {
    const produced = step(match);
    if (Array.isArray(produced)) events.push(...produced);
  }

  // The alarm: enemy troops closing on a capital. A match can now be won, and the last ten rounds
  // of one used to be silent - the first news was the loss. This notices a new closest approach
  // and says so once, in that seat's own log. One pass over the pieces answers both seats: the
  // bench pays this on every room every round, and a per-side walk was half of it twice over.
  const capBlue = match.capitals && match.capitals.blue;
  const capRed = match.capitals && match.capitals.red;
  if (capBlue || capRed) {
    const bx = capBlue ? Number(capBlue.x) : 0;
    const by = capBlue ? Number(capBlue.y) : 0;
    const rx = capRed ? Number(capRed.x) : 0;
    const ry = capRed ? Number(capRed.y) : 0;
    let nearBlue = null; // nearest enemy of blue = nearest red land piece
    let nearRed = null;
    for (const piece of match.pieces || []) {
      if (!piece || piece.domain !== "land") continue;
      const px = Number(piece.x);
      const py = Number(piece.y);
      if (capBlue && piece.side !== "blue") {
        const dx = Math.abs(px - bx);
        const dist = Math.max(dx > CELL_W / 2 ? CELL_W - dx : dx, Math.abs(py - by));
        if (nearBlue === null || dist < nearBlue) nearBlue = dist;
      }
      if (capRed && piece.side !== "red") {
        const dx = Math.abs(px - rx);
        const dist = Math.max(dx > CELL_W / 2 ? CELL_W - dx : dx, Math.abs(py - ry));
        if (nearRed === null || dist < nearRed) nearRed = dist;
      }
    }
    const approaches = [["blue", capBlue, nearBlue], ["red", capRed, nearRed]];
    for (const [side, cell, nearest] of approaches) {
      if (!cell) continue;
      const name = capitalName(match, cell) || (side === "blue" ? "your capital" : "the enemy capital");
      if (nearest === null) continue;
      if (!match.alarm) match.alarm = {};
      const was = match.alarm[side];
      // Quiet at the far end of the board, and each new close approach is said once, not every round.
      if (nearest > ALARM_CELLS) {
        if (was) match.alarm[side] = null;
        continue;
      }
      if (was && was.distance <= nearest) continue;
      match.alarm[side] = { distance: nearest, round: match.round, name };
      // `serious: true` is explicit: the log tags a capital threat "serious" at every level above 0
      // (manual p.18 - the capitals are the object of the war). PB-263.
      events.push({ type: "threat", side, name, distance: nearest, serious: true });
    }
  }

  // PB-263: the manual's level-three promise is "all threats to FRIENDLY CITIES" (p.32), not only
  // capitals, and its levels need two weights of threat - level 2 shows all of them, level 1 only
  // the "serious" ones. This pass raises the same `threat` event for a friendly city that is not a
  // capital when an enemy land piece comes within the alarm radius, once per new closer approach.
  // A city's threat is SERIOUS when the enemy is standing on it or next to it - the port's reading
  // of the manual's undefined word (PORT DECISION, UNVERIFIED: docs/re/SYSTEMS.md §21 recovers the
  // "message level" string and the warning sentences, not the comparison behind "serious").
  //
  // Cost: the room's city list is built ONCE per match (WeakMap keyed by the match's own sites
  // array, so nothing is serialised into the saved room) and rebuilt only in a round that captured a
  // site, because that is the only thing that changes an owner. Each city then looks at the enemy
  // land pieces - a city count of tens, not the site table's hundreds.
  if (capBlue || capRed) {
    const captured = events.some((event) => event && event.type === "capture");
    const index = cityThreatIndex(match, captured);
    if (!match.cityAlarm || typeof match.cityAlarm !== "object") match.cityAlarm = {};
    const foe = { blue: [], red: [] };
    for (const piece of match.pieces || []) {
      if (!piece || piece.domain !== "land") continue;
      if (piece.side !== "blue" && piece.side !== "red") continue;
      const y = Number(piece.y);
      if (!Number.isFinite(y)) continue;
      foe[piece.side].push({ x: wrapCellX(piece.x), y });
    }
    for (const side of ["blue", "red"]) {
      const own = index ? index[side] : null;
      const foes = foe[side === "blue" ? "red" : "blue"];
      if (!own || !own.cities.length || !foes.length) {
        match.cityAlarm[side] = EMPTY_CITY_ALARM;
        continue;
      }
      const was = match.cityAlarm[side] && typeof match.cityAlarm[side] === "object" ? match.cityAlarm[side] : {};
      let next = null;
      for (const site of own.cities) {
        let nearest = -1;
        for (const piece of foes) {
          const rawX = Math.abs(piece.x - site.x);
          const distance = Math.max(rawX > CELL_W / 2 ? CELL_W - rawX : rawX, Math.abs(piece.y - site.y));
          if (distance > ALARM_CELLS) continue;
          if (nearest < 0 || distance < nearest) nearest = distance;
        }
        if (nearest < 0) continue;
        if (!next) next = {};
        next[site.id] = nearest;
        if (was[site.id] !== undefined && was[site.id] <= nearest) continue;
        events.push({
          type: "threat",
          side,
          name: site.name,
          distance: nearest,
          site: site.id,
          serious: nearest <= 1,
        });
      }
      match.cityAlarm[side] = next || EMPTY_CITY_ALARM;
    }
  }

  // The win is checked when a capital changes hands, not every round: the original calls its
  // check from the capture handler, and only a capture can complete the set. economy.occupy
  // writes the owner byte before it emits the event, so the check reads the new holder.
  //
  // Membership, not site kind, decides what counts: the file's capitals are subtype-1/2 rows, and
  // two of 1986's four capitals sit on sites the asset list calls a city (London, Tokyo), so a
  // capture of London emits kind "city" and still has to be able to end the match.
  const set = (match.capitalSet && match.capitalSet.list) || [];
  const capitalCaptures = events.filter((event) =>
    event && event.type === "capture" &&
    set.some((capital) => Number(capital.siteId) === Number(event.site))
  );
  const winner = capitalCaptures.length ? checkWin(match) : null;
  if (winner) {
    // The reason, not only the fact. A player who is told "you won" but not which capital fell
    // cannot check the claim against the board, and a match that ends without a nameable cause is
    // the same as a match that ends by accident. `winReason` is written onto the match, so a
    // reload and a reconnect read the same sentence the tick that ended it did.
    const last = decisiveCapture(match, capitalCaptures, winner);
    match.winner = winner;
    match.over = true;
    match.clock = "held";
    match.winReason = {
      kind: "capitals",
      side: winner,
      siteId: last ? Number(last.site) : null,
      name: last ? String(last.name || "") : "",
      from: last ? (last.from || null) : null,
      round: match.round,
    };
    events.push({
      type: "win",
      side: winner,
      site: match.winReason.siteId,
      name: match.winReason.name,
      from: match.winReason.from,
      round: match.round,
    });
  }

  // PB-378: the manual's first crisis is "whenever your units engage for the first time", which is
  // PER PIECE (PM 11032, PD-4), not once per match. Stamped here, not in log.mjs: the log is a
  // reading of the round, never a mutation of it.
  stampFirstFights(match, events);

  // PB-734: the ROUND call site (`FUN_15f4_0664 :4697`). Both this and the pass tick above run in
  // one port round, so a non-sub's six drawn values age in three rounds here - the count is in
  // docs/re/SUB_VISIBILITY.md and its round figure is UNVERIFIED until R-02's DOSBox cadence leg
  // says how many passes an original round holds.
  tickSightMemory(match);

  return { match, events };
}

// PB-378 PD-4 (PM 11032/11038, frodo 11037 a-e): the round each PIECE first fought, keyed by piece
// id. A plain object, never a Set: a match round-trips through slots.mjs packMatch/unpackMatch
// (JSON), and a Set serialises to {} - every unit's memory would die at the first save/resume,
// invisibly to any pin that never reloads.
//
// PD-4 (f): only a piece that is ON THE BOARD at the stamp is "your unit engaging". combat.mjs:695
// fires a militia shot under a synthetic "militia:<site>" id, so a per-piece map would otherwise
// raise a fresh crisis for every city's militia. Ids that are not board pieces never stamp.
export function stampFirstFights(match, events) {
  if (!match || typeof match !== "object") return;
  if (!match.firstFight || typeof match.firstFight !== "object" || Array.isArray(match.firstFight)) {
    match.firstFight = {};
  }
  const onBoard = new Set((match.pieces || []).map((piece) => String(piece.id)));
  const round = Number(match.round) || 0;
  for (const event of events || []) {
    if (!event || (event.type !== "engage" && event.type !== "shot")) continue;
    const id = event.pieceId;
    if (id === undefined || id === null) continue;
    const key = String(id);
    if (!onBoard.has(key)) continue;
    if (match.firstFight[key] === undefined) match.firstFight[key] = round;
  }
}
