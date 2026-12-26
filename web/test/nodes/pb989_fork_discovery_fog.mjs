// PB-989: the fork door's discovery-persistence door. The film format records no fog delta, so a
// forked concealed war carries the OPENING fog - the generator's capital presets - and re-announces
// every discovery the original war made. pb472(h) pins the room/slot-row door (a save/load does not
// re-announce); this guard pins the OTHER door: the film/fork door, where the honest reading of a
// row that recorded no fog IS that the forked war's fog is fresh.
//
// THE STRUCTURE (the census, line by line):
//  - startFilm (history.mjs:341) packs the match at round 0 and serializes it to the DB (gz blob);
//    the fork reads a fresh copy back. history.packMatch's whitelist (history.mjs:100-130) has NO
//    siteKnown slot, and appendFrame's frame (:365-382) carries {round, clock, events, strengths,
//    owners} - ownership and strength, never the per-seat known mask. The film format has no field
//    a discovery bit could ride in. (docs/re/PACKMATCH_AUDIT.md rules the row's FIELDS, not fog.)
//  - forkPackedMatch (history.mjs:274) rebuilds the war from that frozen round-0 start row plus the
//    frame's owners/strengths (:305-308 maps owners onto the start row's sites, keeping the row's
//    own `known`), and rooms.unpackMatch takes its early return for a film row (no siteOwners,
//    rooms.mjs:233-235) - the sites pass through untouched.
//  - So the forked row's mask is whatever round 0 carried: the generator's capital presets
//    (worldgen.mjs:239/246, blue 0x08 / red 0x10), never a mid-war sweep bit. A blue eye beside the
//    restored red capital finds no blue bit and announces again (discoveries.mjs:129 skip, :142
//    owner check). The re-announcement is the forked war's honest fog: this war's seat has not
//    discovered that site yet.
//  - The aliasing trap: history.packMatch does NOT clone `sites` (:106 is a live reference), so a
//    guard that packs and then plays the war on the same object carries the sweep bits into the
//    "frozen" row by reference and greens vacuously. The real door serializes at round 0; so does
//    this guard (startRowFrozen below). This is the same class of drop PB-734's film arm fell into
//    from the other side (the film packer dropping match.sight), found by measurement, not reading.
//
// WHAT IS ALREADY PINNED (cite, not re-pin): pb472(a)-(g) the sweep's era gate, once-per-site-per-
// seat, bits, aircraft, neutrals, the other seat, the literals; pb472(h) the room/slot-row door
// (pack -> unpack -> silent, stripped row re-announces); pb734 the sight memory's round trip;
// pb741 the film whitelist's FIELD set (1942/1986 - eras with no known bits at all) + the fork
// door's seed/win/purses/bought; pb753/pb755 the fork door's capital subtypes; pb754 the fork
// door's world cells (PM 15552 ruling (d)). The fork door's FOG - which known bits ride, and what
// the forked war announces - is dark on every one of them: pb741's eras have no bits, pb753/754/755
// grade capitals and cells, and pb472(h) never touches the film packer. No unmerged sibling branch
// adds a fork-door fog pin (swept nas/pb9* node guards at base 25b6e1f9).
//
// MANUAL p.20 (verified, chunk 19 of the 71-chunk pdftotext extract of the 70-page edition):
// "Enemy units are hidden from sight until they enter the scanning radius of one of your units."
// - the fog the re-announcement belongs to. The announcement literals are exe-measured (pb472:
// decompiled.c 9380-9419, catalogue 0xf3-0xf7). The fork door itself is port machinery (the film
// has no exe counterpart), graded here the way pb741/pb753/pb754/pb755 grade it - as mechanics,
// with no ledger mark: the manual is silent because the film has no original, and a mark would
// mint a ledger row for a fact the census already states.
//
// Arms (each failure names its arm):
//   pb989-fork-fog-is-the-opening-fog   the forked capital row carries the generator's preset
//                                       (red 0x10), not the original war's post-sweep mask (0x18);
//                                       owner and cell ride (the board is restored, the fog is not).
//   pb989-forked-war-reannounces        the forked war, blue eye beside the restored capital,
//                                       prints the capital's line once - key discover:blue:<id>,
//                                       Message Bar + Log, untagged, on no cell. Fresh fog.
//   pb989-original-stays-silent         control: the ORIGINAL match re-swept prints nothing - the
//                                       room-row door holds (pb472(h)'s fact), so the fork arm's
//                                       announcement is the fork's, not a sweep that re-announces.
//   pb989-rolled-era-fork-quiet         a 1942 film fork with an eye beside a red site prints
//                                       nothing: the era gate (concealed era only) holds across the
//                                       fork door, so the re-announcement is the concealed era's,
//                                       not a fork that discovers everywhere.
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { discoverSites } from "../../server/discoveries.mjs";
import { packMatch as filmPack, forkPackedMatch } from "../../server/history.mjs";
import { unpackMatch } from "../../server/rooms.mjs";

export const name = "pb989_fork_discovery_fog";

const BLUE_KNOWN = 0x08;
const RED_KNOWN = 0x10;
const CAPITAL = "We discovered a capital";

// A ground scout one cell east of the site: inside the shipped sight radius, standing next to a
// site that belongs to the OTHER side (the pb472 fixture's eye, same shape).
function scoutAt(site, side) {
  return {
    id: "eye-" + side + "-" + site.id, side, domain: "land", kind: "infantry",
    x: Number(site.x) + 1, y: Number(site.y), strength: 100, path: [], pace: 1,
  };
}

function sweep(match, side) {
  const lines = [];
  discoverSites(match, side, (text, tag, key, cell, bar) => lines.push({ text, tag, key, cell, bar }));
  return lines;
}

// The film's start row, frozen the way the real door freezes it: startFilm serializes at round 0
// (history.mjs:347-358), and packMatch's `sites` is a live reference (:106), so the freeze must
// happen before the war is played or the sweep's bits ride into the row by aliasing.
function startRowFrozen(match) {
  return JSON.parse(JSON.stringify(filmPack(match)));
}

// appendFrame's exact shape (history.mjs:365-382): round, clock, events, strengths, owners.
function frameOf(match) {
  const strengths = {};
  for (const piece of Array.isArray(match.pieces) ? match.pieces : []) {
    if (piece && piece.id !== undefined) strengths[String(piece.id)] = piece.strength ?? null;
  }
  const owners = [];
  for (const site of Array.isArray(match.sites) ? match.sites : []) {
    if (site && site.id !== undefined) owners.push([site.id, site.owner ?? null]);
  }
  return { round: match.round, clock: match.clock ?? null, events: [], strengths, owners };
}

// The lobby's fork door (lobby.mjs:1522-1523): forkPackedMatch(film.start, frame, film) -> unpackMatch.
function forkFilm(start, frame) {
  const packed = forkPackedMatch(start, frame, null);
  return packed ? unpackMatch(packed) : null;
}

function concealedWar() {
  const match = openMatch("9999", matchSites("9999", boardPayload()), {});
  seedOwners(match);
  match.clock = "running";
  match.round = 0;
  match.over = false;
  match.sides = { blue: { cash: 900000 }, red: { cash: 900000 } };
  match.pieces = [];
  match.satellites = [];
  return match;
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- the concealed war: round-0 film start, played to a round-4 discovery ----------------
  const startMatch = concealedWar();
  const start = startRowFrozen(startMatch); // frozen BEFORE the war is played (the aliasing trap)
  const redCap = startMatch.sites.find((s) => s.owner === "red" && siteTypeOf(s) === 2);
  if (!redCap) throw new Error("(pb989-fixture) the generated concealed board owns no red capital");
  startMatch.pieces = [scoutAt(redCap, "blue")];
  startMatch.round = 4;
  const firstSweep = sweep(startMatch, "blue"); // the original war's discovery
  const origRow = startMatch.sites.find((r) => String(r.id) === String(redCap.id));
  const frame = frameOf(startMatch);

  // ---- the fork door -------------------------------------------------------------------------
  const forked = forkFilm(start, frame);
  if (!forked) throw new Error("(pb989-fixture) the fork door refused the concealed film row");
  const forkedRow = forked.sites.find((r) => String(r.id) === String(redCap.id));

  // arm 1: the forked row carries the opening fog (the generator's preset), not the sweep's mask
  want(Boolean(forkedRow), "pb989-fork-fog-is-the-opening-fog", "the fork dropped the capital row");
  if (forkedRow) {
    want(Number(forkedRow.known) === RED_KNOWN, "pb989-fork-fog-is-the-opening-fog",
      "the forked capital row carries known=" + forkedRow.known + ", expected the generator's red preset "
      + RED_KNOWN + " (the original's post-sweep " + (origRow && origRow.known) + " must not ride the film)");
    want(forkedRow.owner === "red" && Number(forkedRow.x) === Number(redCap.x) && Number(forkedRow.y) === Number(redCap.y),
      "pb989-fork-fog-is-the-opening-fog", "the fork did not restore the capital's cell/owner - the board itself must ride");
  }

  // arm 2: the forked war re-announces (fresh fog for this war's seat). The sweep MARKS what it
  // discovers, so arm 1's value is captured before the sweep mutates the row (16 -> 24).
  const forkedKnownBeforeSweep = forkedRow ? Number(forkedRow.known) : null;
  forked.clock = "running";
  forked.round = 4;
  forked.over = false;
  forked.sides = { blue: { cash: 900000 }, red: { cash: 900000 } };
  forked.pieces = forkedRow ? [scoutAt(forkedRow, "blue")] : [];
  const forkLines = sweep(forked, "blue");
  const capKey = "discover:blue:" + redCap.id;
  const capLines = forkLines.filter((l) => l.key === capKey);
  want(capLines.length === 1, "pb989-forked-war-reannounces",
    "the forked war printed " + capLines.length + " capital line(s) for " + capKey
    + ", expected exactly 1 (fresh fog: the film recorded no discovery)");
  if (capLines.length === 1) {
    const line = capLines[0];
    want(line.text === CAPITAL, "pb989-forked-war-reannounces",
      "the forked line reads \"" + line.text + "\", expected \"" + CAPITAL + "\"");
    want(line.tag === null && line.cell === null && line.bar === true, "pb989-forked-war-reannounces",
      "the forked line's shape is tag=" + line.tag + " cell=" + line.cell + " bar=" + line.bar
      + ", expected untagged, no cell, Message Bar");
  }

  // arm 3: control - the original stays silent (the room-row door holds; pb472(h)'s fact)
  const origSecond = sweep(startMatch, "blue");
  want(origSecond.length === 0, "pb989-original-stays-silent",
    "the original match re-announced " + origSecond.length + " line(s) on re-sweep - the room-row door must hold");

  // ---- the rolled-era control: the era gate holds across the fork ----------------------------
  const era42 = openMatch("1942", matchSites("1942", boardPayload()), {});
  seedOwners(era42);
  era42.clock = "running";
  era42.round = 0;
  era42.over = false;
  era42.sides = { blue: { cash: 900000 }, red: { cash: 900000 } };
  era42.pieces = [];
  era42.satellites = [];
  const start42 = startRowFrozen(era42);
  const red42 = era42.sites.find((s) => s.owner === "red" && siteTypeOf(s) >= 1 && siteTypeOf(s) <= 5);
  if (!red42) throw new Error("(pb989-fixture) the 1942 board owns no red site with an announcement");
  era42.pieces = [scoutAt(red42, "blue")];
  era42.round = 4;
  const forked42 = forkFilm(start42, frameOf(era42));
  if (!forked42) throw new Error("(pb989-fixture) the fork door refused the 1942 film row");
  const row42 = forked42.sites.find((r) => String(r.id) === String(red42.id));
  forked42.clock = "running";
  forked42.round = 4;
  forked42.over = false;
  forked42.sides = { blue: { cash: 900000 }, red: { cash: 900000 } };
  forked42.pieces = row42 ? [scoutAt(row42, "blue")] : [];
  const lines42 = sweep(forked42, "blue");
  want(lines42.length === 0, "pb989-rolled-era-fork-quiet",
    "the 1942 fork printed " + lines42.length + " line(s) - the era gate (concealed era only) must hold across the fork door");

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb989 ok: forked cap known=" + forkedKnownBeforeSweep + " (preset " + RED_KNOWN
    + ", original " + (origRow && origRow.known) + ") | forked re-announce=" + capLines.length
    + " | original first-sweep=" + firstSweep.length + ", re-sweep=" + origSecond.length
    + " | 1942 fork=" + lines42.length);
}