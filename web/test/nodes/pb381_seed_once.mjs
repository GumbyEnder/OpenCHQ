// PB-381 - ownership is seeded ONCE per match, and the match is a row that gets reloaded.
//
// The defect this pins: economy.seedOwners guarded on a WeakSet of match OBJECTS. A room is written
// as JSON and loaded back through rooms.unpackMatch into a fresh object, so the guard was empty
// exactly where a resumed game needs it, and a rolled era (2023, no file owner table) re-owned every
// city an aid step had left neutral on the next purchase or round. Measured at b7f92ae before the
// fix: site 18 Seattle, country_id 0, aid -> null, save -> load -> seedOwners -> "blue" again.
//
// What fails if this node is removed:
//   (s1-once)         the second seedOwners call on one match re-owns a city an aid step neutralised;
//   (s2-resume)       a reloaded 2023 room re-owns that city on the row itself, or on one real
//                     capture after the reload;
//   (s3-row-vintage)  a row written before the once-per-match marker existed (no ownersSeeded field)
//                     is re-seeded on load instead of being trusted;
//   (s4-preseed)      a match saved BEFORE seedOwners first ran comes back marked seeded, so the
//                     board is never seeded at all.
//
// The round trip is the room's own pair, packMatch -> JSON -> unpackMatch, not a re-implementation:
// saveRoom JSON-stringifies packMatch's output and loadRooms unpacks it, so this is the same writer
// and reader, minus SQLite.

import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { capture, seedOwners } from "../../server/economy.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";

export const name = "pb381_seed_once";

function fail(message) {
  throw new Error(message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": expected " + b + ", got " + a);
}

// The row as the database holds it: one JSON round trip through the real writer and the real reader.
function rowRoundTrip(match) {
  const packed = JSON.parse(JSON.stringify(packMatch(match)));
  return { packed, match: unpackMatch(packed) };
}

function siteById(match, id) {
  const site = match.sites.find((row) => String(row.id) === String(id));
  if (!site) fail("the match has no site " + id);
  return site;
}

function blueCities(match) {
  return match.sites.filter((site) => String(site.kind) === "city" && site.owner === "blue").length;
}

// One real capture: an oil field (type-5 facility) that blue does not already hold. This is an
// economy action that calls seedOwners on the match it is handed, which is the write that used to
// re-own the aid-neutral city.
function captureOneField(match) {
  const field = match.sites.find((site) => String(site.kind) === "facility" && site.owner !== "blue");
  if (!field) fail("no oil field to capture in this era - the arm cannot sample the reload path");
  const events = capture(match, "blue", field.x, field.y);
  if (!Array.isArray(events) || events.length !== 1 || events[0].type !== "capture") {
    fail("the capture of " + field.name + " produced no capture event: " + JSON.stringify(events));
  }
  return field;
}

export async function run() {
  // A rolled era: 2023 has no file owner table, so ownership comes from the country seed and a
  // neutralised city is exactly the state the seed re-owns.
  const match = openMatch("2023", matchSites("2023"));
  seedOwners(match);

  // ---- (s1-once): the fresh seed is real, and a second call on the same match is a no-op --------
  const seededBlue = blueCities(match);
  if (seededBlue < 1) fail("(s1-once) a fresh 2023 match opened with " + seededBlue + " blue cities: the seed did not run");

  const city = match.sites.find((site) => String(site.kind) === "city" && site.owner === "blue");
  if (!city) fail("(s1-once) no blue city to neutralise");
  city.owner = null; // an aid step (PB-374) leaves a blue city of a two-sided country neutral
  seedOwners(match);
  eq("(s1-once) the second seedOwners call re-owned " + city.name, siteById(match, city.id).owner, null);
  eq("(s1-once) the second seedOwners call re-owned the board", blueCities(match), seededBlue - 1);

  // ---- (s2-resume): the saved row is already seeded, and one capture after the load keeps it -----
  const { packed, match: reloaded } = rowRoundTrip(match);
  if (!reloaded) fail("(s2-resume) the row did not come back as a match");
  eq("(s2-resume) the reloaded row re-owned " + city.name, siteById(reloaded, city.id).owner, null);
  const reloadedBlue = blueCities(reloaded);
  eq("(s2-resume) the reloaded row re-owned the board", reloadedBlue, seededBlue - 1);

  captureOneField(reloaded);
  eq("(s2-resume) one capture after the reload re-owned " + city.name, siteById(reloaded, city.id).owner, null);
  eq("(s2-resume) one capture after the reload re-owned the cities", blueCities(reloaded), reloadedBlue);

  eq("(s2-resume) the marker rides the row", packed.ownersSeeded, true);
  eq("(s2-resume) the reloaded match is marked seeded", reloaded.ownersSeeded, true);

  // ---- (s3-row-vintage): a row with no marker field is trusted, not re-seeded -------------------
  const { packed: oldPacked } = rowRoundTrip(match);
  delete oldPacked.ownersSeeded; // a row written before PB-381
  const oldRow = unpackMatch(oldPacked);
  eq("(s3-row-vintage) the old row re-owned " + city.name, siteById(oldRow, city.id).owner, null);
  captureOneField(oldRow);
  eq("(s3-row-vintage) one capture re-owned " + city.name + " from a pre-marker row", siteById(oldRow, city.id).owner, null);
  eq("(s3-row-vintage) a row with no marker is marked on load", oldRow.ownersSeeded, true);

  // ---- (s4-preseed): a match saved BEFORE seeding, then reloaded, still seeds once --------------
  // PM 10920's condition: the loader now marks loaded rows, so a row written before seedOwners first
  // ran must not carry that mark. packMatch writes no `siteOwners` for an unseeded match, so the
  // loader sees the undecided row shape and leaves it unmarked; the first seed after the reload is
  // the one that counts, and the second is the no-op.
  const fresh = openMatch("2023", matchSites("2023"));
  eq("(s4-preseed) a match opened but not seeded has no owners", blueCities(fresh), 0);
  const { packed: freshPacked, match: rawBack } = rowRoundTrip(fresh);
  eq("(s4-preseed) an unseeded row says it never decided its owners", freshPacked.ownersSeeded, false);
  eq("(s4-preseed) and it records no owner lists", [freshPacked.siteOwners.blue.length, freshPacked.siteOwners.red.length], [0, 0]);
  eq("(s4-preseed) the reloaded unseeded match is not marked", Boolean(rawBack && rawBack.ownersSeeded), false);
  const beforeSeed = blueCities(rawBack);
  seedOwners(rawBack);
  const afterSeed = blueCities(rawBack);
  if (afterSeed <= beforeSeed) fail("(s4-preseed) seedOwners did not seed the reloaded row: " + beforeSeed + " -> " + afterSeed);
  seedOwners(rawBack);
  eq("(s4-preseed) a second seed after the reload changes nothing", blueCities(rawBack), afterSeed);
  eq("(s4-preseed) the seeded row is marked", rawBack.ownersSeeded, true);

  console.log(
    "pb381: " + seededBlue + " blue cities seeded once, " + city.name + " held null across a second seed, " +
      "a save/reload and one capture, from a row written before the marker, and a pre-seed row seeded once on load"
  );
}
