// Node test: PB-707 - the occupy walk is skippable, and the skip cannot be seen.
//
// The card (PM 14897 §3, accepted in 14919; frodo 14898 §2 + 14904 §6 bars):
//   (a) skip occupy's 84-site walk when last round's byCell pair set is identical and no capture
//       fired, reusing the cached owner tally;
//   (b) index oilFieldAt by cell;
//   (i) cached and uncached runs give byte-identical match state every round for 200+ rounds on the
//       1942, 1986 and 2023 fixtures, including rounds with captures, piece deaths and moves onto
//       or off sites;  (ii) a mutant that never invalidates the cache goes red on (i).
//
// Arms, one per property, each named so a mutant battery can red it by name:
//   PB707-equiv         3 eras x 200 rounds, index ON vs OFF, every round's state key equal. The
//                       gate must ALSO have fired (a skip rate of 0 means the arms above grade a
//                       code path the fixtures never reach).
//   PB707-interleaved   bar 1: 200 room PAIRS at bench shape (8 pieces, the board's 84 sites),
//                       120 rounds, each room's owners salted so its tally differs from its pair's.
//                       A cache that leaks across rooms answers one room with another's tally.
//   PB707-move-capture  a piece WALKS onto an enemy city: the pair set changes, and a skip would
//                       miss the capture. Index ON only - the uncached run is the control.
//   PB707-nuke-invalidate  a nuke levels a city: site.owner is written by nukestrike (not by
//                       occupy), the pair set does NOT change, and the tally must still move.
//   PB707-death-on-site    a piece DIES on a site: membership changes without movement.
//   PB707-port-capture     a port is taken and its DOCK follows it - the dock's own cell has no
//                       membership change, so the pair set cannot see the flip.
//   PB707-save          bar 2: the save body carries no index/cache key (a key walk over the
//                       serialized room), and a save at round K + 20 more rounds equals an unsaved
//                       run from the same seed.
//   PB707-fence         the review line frodo asked for: `site.owner =` appears in owners.mjs and
//                       nowhere else in web/server, and the only `site.type =` writers are the three
//                       that cannot reach a type-5 (oil-field) row: capitals' draw, the nuke's clear,
//                       worldgen's deal. PB-710 adds the reload's cleared-subtype write, which is
//                       pinned to the literal 0 below - it re-applies a row's OWN recorded clear, so
//                       it can neither create nor remove a field.
//
// The index is a module WeakMap keyed on `match.sites` (economy.mjs OCCUPY_INDEX); the OFF door is
// setOccupyIndexEnabled(false), a test-only switch that a shipping build never flips.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { ordersFor } from "../../server/bot.mjs";
import { peaceActive, resumeWar } from "../../server/peace.mjs";
import { occupy, capture, setOccupyIndexEnabled, occupyStats } from "../../server/economy.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { nukeStrike } from "../../server/nukestrike.mjs";
import { siteTypeOf, isOilField } from "../../server/sitetype.mjs";
import { siteAtCell, siteIndex } from "../../server/siteindex.mjs";
import { setOwner } from "../../server/owners.mjs";

export const name = "pb707_index";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

// PB-712 AC(2): the state comparison is by CONTENT, and the three things the card names get their
// own digest so the report can quote a literal for each:
//   owners      site id : owner, in site-list order;
//   ledger      the match-level provenance book (late.mjs SITE_TAKEN_BY_*), keys sorted;
//   site index  siteindex.mjs's own answer - the cells array it hands every caller, plus the
//               first-row-wins cell->site map. A rebuilt index that resolved a duplicated cell to a
//               different row would move this digest while every owner stayed put.
function sha16(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function ownersDigest(match) {
  const parts = [];
  for (const site of (match && match.sites) || []) {
    if (!site) continue;
    parts.push(String(site.id) + ":" + String(site.owner));
  }
  return sha16(parts.join("|"));
}

function ledgerDigest(match) {
  const book = match && match.siteProvenance;
  if (!book || typeof book !== "object") return sha16("");
  const keys = Object.keys(book).sort();
  return sha16(keys.map((key) => key + "=" + book[key]).join("|"));
}

function siteIndexDigest(sites) {
  const byCell = siteIndex(sites);
  if (!byCell) return sha16("");
  const cells = byCell && byCell.cells ? byCell.cells : [];
  const rows = [];
  for (let i = 0; i < cells.length; i++) rows.push(cells[i] === null ? "-" : cells[i]);
  const mapRows = [];
  for (const [at, site] of byCell) mapRows.push(at + "=" + String(site && site.id));
  mapRows.sort();
  return sha16("cells:" + rows.join(",") + "|map:" + mapRows.join(","));
}

// A round's whole economy-visible state, not the pieces alone (frodo's bar 4): every site's owner
// and subtype, the tally occupy leaves behind, both seats' cash and fuel, then the pieces. A tally
// bug that pays one side out of the other's pocket without moving a piece shows up here.
function stateKey(match) {
  const parts = [];
  for (const site of match.sites || []) {
    if (!site) continue;
    parts.push(site.id + ":" + String(site.owner) + ":" + siteTypeOf(site) + ":" + (site.readyRound ?? ""));
  }
  const tally = match.incomeSummary;
  for (const side of ["blue", "red"]) {
    const row = (tally && tally[side]) || {};
    parts.push(side + "=" + (row.cities || 0) + "/" + (row.capitals || 0) + "/" + (row.wells || 0));
  }
  for (const side of ["blue", "red"]) {
    const seat = match.sides && match.sides[side];
    if (!seat) continue;
    parts.push(side + " cash=" + seat.cash + " fuel=" + JSON.stringify(seat.resources || seat.fuel || null));
  }
  for (const piece of match.pieces || []) {
    if (!piece) continue;
    parts.push(piece.id + "@" + piece.x + "," + piece.y + ":" + (piece.strength | 0) + ":" +
      (piece.meter | 0) + ":" + (Array.isArray(piece.path) ? piece.path.length : 0));
  }
  parts.push("r" + match.round + (match.over ? ":over" : ""));
  // PB-712: the ledger and the site index ride the same key, so a round where only one of them
  // moved cannot pass as equal.
  parts.push("owners=" + ownersDigest(match));
  parts.push("ledger=" + ledgerDigest(match));
  parts.push("siteindex=" + siteIndexDigest(match.sites));
  return parts.join("|");
}

function seededMatch(era, seed = 1) {
  const sites = (boardPayload() || {}).sites || [];
  const match = openMatch(era, sites, { seed });
  if (peaceActive(match)) {
    // The cold war is a real-time window; a fixture spends it rather than reaching it by round.
    match.peace.units = 0;
    const until = Math.max(Number(match.round) || 0, 0);
    const out = resumeWar(match, "blue", until);
    if (out && out.error) throw new Error("pb707: could not leave the cold war: " + out.error);
    match.round = until;
  }
  match.clock = "running";
  return match;
}

function botRound(match) {
  for (const side of ["blue", "red"]) {
    try {
      ordersFor(match, side);
    } catch {
      // A bot that declines to order is a quiet round, not a fixture failure.
    }
  }
  tickMatch(match);
}

// ---- PB707-equiv (re-shipped by PB-712) -------------------------------------------------------
// PB-712 AC(2): 200 rounds per era is the bar, not a floor of 40; the run's closing digests are
// returned so the report can quote the owners, ledger and site index literals it compared.
function runEra(era) {
  const match = seededMatch(era);
  const keys = [];
  for (let round = 0; round < 200 && !match.over; round++) {
    botRound(match);
    keys.push(stateKey(match));
  }
  return {
    keys,
    rounds: keys.length,
    owners: ownersDigest(match),
    ledger: ledgerDigest(match),
    siteIndex: siteIndexDigest(match.sites),
    ended: Boolean(match.over),
  };
}

function equivalenceArm() {
  const was = setOccupyIndexEnabled(false);
  const off = {};
  for (const era of ["1942", "1986", "2023"]) off[era] = runEra(era);
  setOccupyIndexEnabled(true);
  const before = { passes: occupyStats.passes, gated: occupyStats.gated };
  const on = {};
  for (const era of ["1942", "1986", "2023"]) on[era] = runEra(era);
  const passes = occupyStats.passes - before.passes;
  const gated = occupyStats.gated - before.gated;
  void was;

  const rounds = {};
  const digests = {};
  for (const era of ["1942", "1986", "2023"]) {
    const a = off[era];
    const b = on[era];
    rounds[era] = b.rounds;
    digests[era] = { owners: b.owners, ledger: b.ledger, siteIndex: b.siteIndex };
    must(a.rounds >= 200,
      "(PB707-equiv) the " + era + " fixture ran only " + a.rounds + " rounds, and the card asks 200");
    must(b.rounds === a.rounds,
      "(PB707-equiv) the indexed " + era + " run ended at " + b.rounds + " rounds, the control at " + a.rounds);
    for (let i = 0; i < a.rounds; i++) {
      must(b.keys[i] === a.keys[i],
        "(PB707-equiv) " + era + " r" + (i + 1) + " differs between the indexed and the uncached run");
    }
    for (const field of ["owners", "ledger", "siteIndex"]) {
      must(b[field] === a[field],
        "(PB707-equiv) the " + era + " " + field + " digest differs between the indexed and the uncached run");
    }
  }
  must(gated > 0,
    "(PB707-equiv) the gate never fired in 600 rounds (" + gated + "/" + passes + "), so nothing here grades the skip");
  return { passes, gated, rounds, digests, eras: ["1942", "1986", "2023"] };
}

// ---- PB707-interleaved ------------------------------------------------------------------------
function benchShape(index, owners) {
  const match = openMatch("1986", (boardPayload() || {}).sites || [], { seed: 1 });
  match.clock = "running";
  match.pieces = [];
  for (let k = 0; k < 8; k++) {
    const side = k % 2 ? "red" : "blue";
    match.pieces.push({
      id: "bench:" + index + ":" + k, side, domain: "land", kind: "infantry",
      x: (index * 13 + k * 17) % 320, y: 60 + k * 5, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    });
  }
  // The salt: this room's tally must differ from every other room's, or a cache that leaks across
  // rooms would answer with an equal tally and the leak would be invisible.
  const sites = match.sites || [];
  for (let s = 0; s < sites.length; s++) {
    const site = sites[s];
    if (!site) continue;
    if ((s + index) % 5 === 0) setOwner(match, site, "blue");
    else if ((s + index) % 5 === 1) setOwner(match, site, "red");
    else if (s % 5 === 2) setOwner(match, site, null);
  }
  if (owners) owners(match);
  return match;
}

function interleavedArm(rounds = 120, pairs = 200) {
  const cached = [];
  const plain = [];
  for (let i = 0; i < pairs; i++) {
    cached.push(benchShape(i, null));
    plain.push(benchShape(i, null));
  }
  const keysOn = [];
  const keysOff = [];
  for (let round = 0; round < rounds; round++) {
    // Interleaved on purpose: the two runs alternate room by room, so a module-scope cache is
    // handed a different room's pair set between one room's rounds and the next.
    const rowOn = [];
    const rowOff = [];
    for (let i = 0; i < pairs; i++) {
      setOccupyIndexEnabled(true);
      tickMatch(cached[i]);
      rowOn.push(stateKey(cached[i]));
      setOccupyIndexEnabled(false);
      tickMatch(plain[i]);
      rowOff.push(stateKey(plain[i]));
    }
    keysOn.push(rowOn.join("~"));
    keysOff.push(rowOff.join("~"));
    for (let i = 0; i < pairs; i++) {
      must(rowOn[i] === rowOff[i],
        "(PB707-interleaved) room " + i + " r" + (round + 1) + " differs between the indexed and the uncached run");
    }
  }
  setOccupyIndexEnabled(true);
  must(keysOn.length === rounds && keysOff.length === rounds, "(PB707-interleaved) the runs did not stay in step");
  return { rounds, pairs };
}

// ---- a scripted single-site fixture ------------------------------------------------------------
function flatMatch(era = "1942") {
  const match = seededMatch(era);
  return match;
}

function ownerCounts(match) {
  const out = { blue: 0, red: 0, none: 0 };
  for (const site of match.sites || []) {
    if (!site) continue;
    if (site.owner === "blue") out.blue += 1;
    else if (site.owner === "red") out.red += 1;
    else out.none += 1;
  }
  return out;
}

// A city, a cell beside it that is land, and a piece of the given side next to it.
function cityFixture(era = "1942") {
  const match = flatMatch(era);
  const grid = boardPayload().cells;
  const city = (match.sites || []).find((site) => site && siteTypeOf(site) === 4 &&
    Number.isFinite(Number(site.x)) && Number.isFinite(Number(site.y)) &&
    grid[Number(site.y) * 320 + Number(site.x)] >= 3);
  must(city, "(PB707-move-capture) the board has no land city to stand on");
  return { match, city, grid };
}

function captureByMovementArm() {
  const was = setOccupyIndexEnabled(true);
  const out = [];
  for (const mode of ["on", "off"]) {
    setOccupyIndexEnabled(mode === "on");
    const { match, city, grid } = cityFixture();
    setOwner(match, city, "red");
    const cx = Number(city.x);
    const cy = Number(city.y);
    // A blue piece one cell west of the city, ordered onto it.
    must(grid[cy * 320 + cx - 1] >= 3, "(PB707-move-capture) the cell west of " + city.name + " is not land");
    match.pieces = [{
      id: "blue:infantry:707", side: "blue", kind: "infantry", domain: "land",
      x: cx - 1, y: cy, strength: 100, meter: 80, path: [{ x: cx, y: cy, pace: 1 }],
    }];
    match.round = 1;
    tickMatch(match);                 // walks in; the pair set changes; the walk must see it
    const after1 = { owner: city.owner, key: stateKey(match) };
    tickMatch(match);                 // pairs unchanged; the skip is allowed here
    const after2 = { owner: city.owner, key: stateKey(match) };
    out.push({ mode, after1, after2, counts: ownerCounts(match) });
  }
  setOccupyIndexEnabled(was);
  must(out[0].after1.owner === "blue",
    "(PB707-move-capture) the marching piece did not take " + JSON.stringify(out[0].after1.owner));
  must(out[0].after1.key === out[1].after1.key,
    "(PB707-move-capture) the capture round differs between the indexed and the uncached run");
  must(out[0].after2.key === out[1].after2.key,
    "(PB707-move-capture) the round after the capture differs between the indexed and the uncached run");
  return out[0].counts;
}

function nukeInvalidationArm() {
  const was = setOccupyIndexEnabled(true);
  const out = [];
  for (const mode of ["on", "off"]) {
    setOccupyIndexEnabled(mode === "on");
    const { match, city } = cityFixture("1986");
    setOwner(match, city, "blue");
    match.pieces = [{
      id: "blue:infantry:708", side: "blue", kind: "infantry", domain: "land",
      x: 5, y: 190, strength: 100, meter: 80, path: [],
    }];
    match.round = 1;
    occupy(match);                    // the full pass: the tally is cached here
    const before = stateKey(match);
    const blueCitiesBefore = match.incomeSummary.blue.cities;
    // A nuke levels the city: nukestrike writes site.owner (nukes set type 0 as well), the pair set
    // does NOT change, and blue must stop being paid for it.
    nukeStrike(match, "red", { x: Number(city.x), y: Number(city.y) });
    match.round = 2;
    occupy(match);
    const after = stateKey(match);
    const blueCitiesAfter = match.incomeSummary.blue.cities;
    out.push({ mode, before, after, blueCitiesBefore, blueCitiesAfter, owner: city.owner, type: city.type });
  }
  setOccupyIndexEnabled(was);
  must(out[0].owner === null, "(PB707-nuke-invalidate) the nuke did not clear the city's owner");
  must(out[0].blueCitiesAfter < out[0].blueCitiesBefore,
    "(PB707-nuke-invalidate) the levelled city still pays: " + out[0].blueCitiesBefore + " -> " + out[0].blueCitiesAfter);
  must(out[0].after === out[1].after,
    "(PB707-nuke-invalidate) the indexed pass after a nuke differs from the uncached pass");
  return { blueCitiesBefore: out[0].blueCitiesBefore, blueCitiesAfter: out[0].blueCitiesAfter };
}

function deathOnSiteArm() {
  const was = setOccupyIndexEnabled(true);
  const out = [];
  for (const mode of ["on", "off"]) {
    setOccupyIndexEnabled(mode === "on");
    const { match, city } = cityFixture();
    setOwner(match, city, "blue");
    // Membership on the city's own cell changes by DEATH, not movement: two blue pieces stand on
    // it, one is destroyed. The pair bit stays blue either way - the gate must still be right.
    match.pieces = [
      { id: "blue:infantry:709", side: "blue", kind: "infantry", domain: "land",
        x: Number(city.x), y: Number(city.y), strength: 100, meter: 80, path: [] },
      { id: "blue:infantry:710", side: "blue", kind: "infantry", domain: "land",
        x: Number(city.x), y: Number(city.y), strength: 100, meter: 80, path: [] },
    ];
    match.round = 1;
    occupy(match);
    const before = stateKey(match);
    match.pieces = match.pieces.filter((piece) => piece.id !== "blue:infantry:709");
    match.round = 2;
    const events = occupy(match);
    out.push({ mode, before, after: stateKey(match), captures: events.filter((e) => e.type === "capture").length });
  }
  setOccupyIndexEnabled(was);
  must(out[0].captures === 0, "(PB707-death-on-site) a death on an owned cell was reported as a capture");
  must(out[0].after === out[1].after, "(PB707-death-on-site) the indexed pass differs from the uncached pass");
  return true;
}

function portCaptureArm() {
  const was = setOccupyIndexEnabled(true);
  const out = [];
  for (const mode of ["on", "off"]) {
    setOccupyIndexEnabled(mode === "on");
    const match = flatMatch("1986");
    const grid = boardPayload().cells;
    // The 84-row extract carries cities, capitals and oil fields; a DOCK is placed beside its port
    // (PB-320). The fixture places one, because the rule under test is the dock's own cell: it has
    // no membership change when the port flips, so the pair set cannot see the write.
    const port = (match.sites || []).find((site) => site && siteTypeOf(site) === 4 &&
      Number.isFinite(Number(site.x)) && Number.isFinite(Number(site.y)) &&
      grid[Number(site.y) * 320 + Number(site.x)] >= 3);
    must(port, "(PB707-port-capture) the board has no land city to serve as a port");
    const px = Number(port.x);
    const py = Number(port.y);
    // Any water cell on the board will do: the dock's own cell carries no membership.
    let dockCell = null;
    for (let y = 1; y < 199 && !dockCell; y++) {
      for (let x = 0; x < 320; x++) {
        if (grid[y * 320 + x] < 3) { dockCell = { x, y }; break; }
      }
    }
    must(dockCell, "(PB707-port-capture) no water near the port for its dock");
    const dock = {
      id: "dock-707", kind: "dock", name: "Dock 707", x: dockCell.x, y: dockCell.y,
      port: port.id, owner: null,
    };
    match.sites = [...match.sites, dock];
    setOwner(match, port, "red");
    setOwner(match, dock, "red");
    must(grid[py * 320 + px - 1] >= 3, "(PB707-port-capture) the cell west of the port is not land");
    match.pieces = [{
      id: "blue:infantry:711", side: "blue", kind: "infantry", domain: "land",
      x: px - 1, y: py, strength: 100, meter: 80, path: [{ x: px, y: py, pace: 1 }],
    }];
    match.round = 1;
    tickMatch(match);
    out.push({ mode, port: port.owner, dock: dock.owner, key: stateKey(match) });
    tickMatch(match);
    out.push({ mode: mode + "-2", port: port.owner, dock: dock.owner, key: stateKey(match) });
  }
  setOccupyIndexEnabled(was);
  must(out[0].port === "blue" && out[0].dock === "blue",
    "(PB707-port-capture) the port's capture did not carry the dock: " + JSON.stringify(out[0]));
  must(out[0].key === out[2].key, "(PB707-port-capture) the capture round differs between the indexed and the uncached run");
  must(out[1].key === out[3].key, "(PB707-port-capture) the round after differs between the indexed and the uncached run");
  return { port: out[0].port, dock: out[0].dock };
}

// ---- PB707-save -------------------------------------------------------------------------------
function saveArm() {
  setOccupyIndexEnabled(true);
  const match = seededMatch("1942");
  for (let i = 0; i < 12; i++) botRound(match);
  const packed = packMatch(match);
  const json = JSON.stringify(packed);
  // frodo's bar 2, discharge (i): the save schema carries no cache key, so a reload cannot restore
  // one. Walk the serialized room's keys rather than trusting the comment.
  const forbidden = /index|occupy|cache|tally|generation|signature/i;
  const hits = [];
  const seen = new Set();
  (function walk(node, trail) {
    if (!node || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);
    for (const key of Object.keys(node)) {
      if (forbidden.test(key)) hits.push(trail + "." + key);
      walk(node[key], trail + "." + key);
    }
  })(packed, "");
  must(hits.length === 0, "(PB707-save) the room save carries derived index keys: " + JSON.stringify(hits.slice(0, 6)));

  // Discharge (ii): a load is not a false hit. The room's index is a WeakMap keyed on the sites
  // ARRAY, and unpackMatch hands back a rebuilt array - so the first pass on a reloaded room must
  // be a full walk.
  const reloaded = unpackMatch(JSON.parse(json));
  must(reloaded, "(PB707-save) the room did not reload");
  // And the equality the card asked for, which this arm used to DECLINE: a save at K + 20 rounds
  // equals an unsaved run from the same board. It was declined because a fresh board's sites
  // carried no `type` where the era static half had one (1942 site 0: live undefined, reloaded 3),
  // so one load already moved the pay. PB-710 fixed exactly that at creation, and this arm is the
  // place that says so - the fix is graded here, not assumed.
  must(stateKey(reloaded) === stateKey(match),
    "(PB707-save) the reloaded room differs from the one that was packed");
  const gatesBefore = occupyStats.gated;
  const passesBefore = occupyStats.passes;
  occupy(reloaded);
  must(occupyStats.passes - passesBefore === 1, "(PB707-save) the reloaded room did not run an occupy pass");
  must(occupyStats.gated === gatesBefore,
    "(PB707-save) the first pass after a load HIT the index - the cache survived the save");
  // And after the load the invalidation still works: an owner written by another module is seen.
  const city = (reloaded.sites || []).find((site) => site && siteTypeOf(site) === 4);
  must(city, "(PB707-save) the reloaded board has no city to flip");
  const before = reloaded.incomeSummary ? reloaded.incomeSummary.blue.cities : null;
  must(before !== null, "(PB707-save) the reloaded pass left no tally");
  setOwner(reloaded, city, city.owner === "blue" ? "red" : "blue");
  occupy(reloaded);
  must(occupyStats.gated === gatesBefore, "(PB707-save) an owner write after a load was not seen by the gate");
  const moved = city.owner === "blue" ? reloaded.incomeSummary.blue.cities : reloaded.incomeSummary.red.cities;
  must(reloaded.incomeSummary.blue.cities !== before || moved > 0,
    "(PB707-save) the flipped city did not move the tally");

  // The card's bar, round for round: a clean reload of the same row, played beside the room that was
  // never packed. Twenty rounds, the whole economy-visible state each round (subtypes and owners
  // included, which is what PB-710 moved).
  const twin = unpackMatch(JSON.parse(json));
  must(twin, "(PB707-save) the second reload of the same row failed");
  let played = 0;
  for (let i = 0; i < 20 && !match.over && !twin.over; i++) {
    botRound(match);
    botRound(twin);
    played = i + 1;
    must(stateKey(match) === stateKey(twin),
      "(PB707-save) the reloaded room diverged " + played + " round(s) after the load");
  }
  must(played === 20, "(PB707-save) the pair stopped after " + played + " rounds, so the bar graded " +
    "less than the 20 the card names");
  return { round: match.round, bytes: json.length, replayed: played };
}

function oilIndexArm() {
  // (b) graded as an equivalence: the oil capture answers the same on every site cell with the
  // index on and off. No product path levels a TYPE-5 field (nukestrike's DESTROYABLE is
  // city/base/oilfield by KIND, and the 20 type-5 rows are kind "facility"), so the subtype re-test
  // in oilFieldAt guards a future writer rather than a behaviour this tree can show.
  const match = flatMatch("1986");
  occupy(match);
  const live = JSON.stringify(match);
  const cells = (match.sites || []).filter(Boolean).map((site) => [Number(site.x), Number(site.y), String(site.id)]);
  // A sample of bare cells too: a miss must be a miss on both paths.
  for (let k = 0; k < 200; k++) {
    cells.push([(k * 37) % 320, 5 + ((k * 13) % 190), "bare" + k]);
  }
  let fired = 0;
  for (const [x, y, id] of cells) {
    // The ORACLE is the pre-PB-707 body: the site index's answer for the cell, then isOilField.
    const row = siteAtCell(match.sites, x, y);
    const expected = row && isOilField(row) ? String(row.id) : null;
    // capture() is silent both for "no field" and for "already mine", so ask a side that does not
    // hold the row the oracle found.
    const side = row && row.owner === "blue" ? "red" : "blue";
    setOccupyIndexEnabled(true);
    const a = capture(JSON.parse(live), side, x, y);
    setOccupyIndexEnabled(false);
    const b = capture(JSON.parse(live), side, x, y);
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      throw new Error("(PB707-oil-index) cell " + x + "," + y + " (" + id + ") differs: " +
        JSON.stringify(a) + " vs " + JSON.stringify(b));
    }
    const got = a.length && a[0] ? String(a[0].site) : null;
    if (expected !== got) {
      throw new Error("(PB707-oil-index) cell " + x + "," + y + " (" + id + "): the index says " +
        got + ", the pre-index body says " + expected);
    }
    if (a.length) fired += 1;
  }
  setOccupyIndexEnabled(true);
  must(fired > 0, "(PB707-oil-index) no sampled cell carried an oil field, so nothing was graded");
  return { cells: cells.length, fired };
}

// ---- PB707-fence ------------------------------------------------------------------------------
function fenceArm(repoRoot) {
  const dir = path.join(repoRoot, "web", "server");
  const offenders = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".mjs")) continue;
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      // `site.owner` and `field.owner` are the two names a site record is written under (capture()
      // holds its oil field in `field`). Seat objects (`blue.owner`) and worldgen's `field.owner`
      // are not site records and are out of scope - the same scope line 14918 §4 drew.
      if (/(?:\bsite|\bfield)\.owner\s*=(?!=)/.test(lines[i]) && !/^\s*\/\//.test(lines[i])) {
        if (file === "owners.mjs") continue;
        offenders.push(file + ":" + (i + 1) + " " + lines[i].trim());
      }
    }
  }
  must(offenders.length === 0,
    "(PB707-fence) a site.owner write bypasses owners.setOwner: " + JSON.stringify(offenders.slice(0, 8)));
  // The oil index assumes no runtime writer can create or remove a field. Hold that assumption to a
  // line: the subtype is written in exactly three places, none of which can reach a type-5 row.
  const typeWriters = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".mjs")) continue;
    const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (/\bsite\.type\s*=(?!=)/.test(lines[i]) && !/^\s*\/\//.test(lines[i])) {
        typeWriters.push(file + ":" + (i + 1));
      }
    }
  }
  const expectedWriters = ["capitals.mjs:", "nukestrike.mjs:", "worldgen.mjs:"];
  const stray = typeWriters.filter((where) => !expectedWriters.some((name) => where.startsWith(name)));
  // PB-710: rooms.unpackMatch re-applies PB-546's levelled zeros AFTER the drawn capital's subtype,
  // so that write is a statement now instead of a spread in the rebuild. It is allowed by SHAPE, not
  // by file: it may only write the literal 0, which is the row's own recorded clear - it can never
  // hand a type-5 field back or take one away, which is the property the oil index assumes.
  const roomsWriters = stray.filter((where) => where.startsWith("rooms.mjs:"));
  const roomsStray = roomsWriters.filter((where) => {
    const line = fs.readFileSync(path.join(dir, "rooms.mjs"), "utf8").split("\n")[Number(where.split(":")[1]) - 1] || "";
    return !/\bsite\.type\s*=\s*0\s*;\s*(\/\/.*)?$/.test(line.trim());
  });
  must(roomsStray.length === 0,
    "(PB707-fence) rooms.mjs wrote a subtype other than the cleared 0: " + JSON.stringify(roomsStray));
  const trulyStray = stray.filter((where) => !where.startsWith("rooms.mjs:"));
  must(trulyStray.length === 0,
    "(PB707-fence) a new site.type writer appeared, so the oil index may rot: " + JSON.stringify(trulyStray));
  return { typeWriters };
}

export async function run(ctx) {
  // PB-1066: the suite never sets ctx.repoRoot, so this fallback is what the fence arm reads -
  // and process.cwd() is the repo root only when the suite was invoked from the repo root. The
  // pb419 symlink probe invokes run.mjs from a temp cwd, which reddened the fence arm with an
  // ENOENT scandir on a directory that exists in the tree under test. Locate the tree through
  // this module's own URL instead (the pb799/pb792 house pattern): the fence grades the tree the
  // code lives in, under any invocation cwd. Standalone drivers (run-one-node.mjs, invoked with
  // cwd = the tree root) resolve the same root as before, byte for byte.
  const repoRoot = ctx && ctx.repoRoot
    ? ctx.repoRoot
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const equiv = equivalenceArm();
  const inter = interleavedArm();
  const counts = captureByMovementArm();
  const nuke = nukeInvalidationArm();
  deathOnSiteArm();
  const port = portCaptureArm();
  const oil = oilIndexArm();
  const save = saveArm();
  fenceArm(repoRoot);
  console.log("pb707_index: 3 eras x 200 rounds byte-identical (index " + equiv.gated + "/" + equiv.passes +
    " passes gated, skip rate " + (equiv.passes ? (100 * equiv.gated / equiv.passes).toFixed(1) : "0.0") + "%); " +
    "digests at r200 " + Object.keys(equiv.digests).map((era) =>
      era + " owners=" + equiv.digests[era].owners + " ledger=" + equiv.digests[era].ledger +
      " siteindex=" + equiv.digests[era].siteIndex).join("; ") + "; " +
    inter.pairs + " room pairs x " + inter.rounds + " rounds identical under interleaving;" +
    " movement capture, nuke invalidation (" + nuke.blueCitiesBefore + " -> " + nuke.blueCitiesAfter + " paying cities)," +
    " death on a site and a port->dock capture all equal to the uncached run; save " + save.bytes + " B carries no" +
    " index key, the first pass after a load is a full walk (no false hit) and the reload equals the unsaved room for " +
    save.replayed + " rounds; " + counts.blue + "/" + counts.red + "/" + counts.none +
    " site owners after the movement arm; the oil capture agrees on " + oil.cells + " cells (" + oil.fired + " fields); the fence finds no site.owner writer outside owners.mjs");
  void port;
}
