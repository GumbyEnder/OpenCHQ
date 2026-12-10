// The ONE writer of `site.owner`, and the ONE invalidation point for the occupy pass's derived
// index. Owner: PB-707 (PM 14897 §3 as accepted in 14919, frodo 14898/14904 bars).
//
// economy.occupy() may skip its 84-site walk when nothing the walk reads has changed since the last
// full pass. That skip is only sound if EVERY write to `site.owner` is visible to it. Rather than a
// counter that a seventh writer could forget to bump (a counter that is written but not read is
// decoration), the write itself marks the match's site list: there is nothing to remember and
// nothing to serialize, and a new writer that wants to change hands has to call this function to
// change hands at all.
//
// The mark is a WeakSet keyed on `match.sites`, so it never enters the saved room: a reloaded room
// is a fresh array, starts cold and rebuilds its index on the first pass - the same shape as
// tick.mjs's CITY_THREAT_INDEX.
//
// What this does NOT cover: `site.type`. Three writers touch it (worldgen.mjs:207 sets 3 at
// generation, capitals.mjs:154 writes the drawn subtype at setup, nukestrike.mjs:463 sets 0 on a
// levelled site) and the oil index in economy.mjs re-tests the subtype on every hit, so a levelled
// field answers null exactly as it did before the index existed.
//
// Sites are plain objects, so `site.owner` stays a plain property: no getter/setter, no hidden
// class change on the object the store serializes 1000 times a round.

const stale = new WeakSet();

// Write a site's owner. `side` is "blue", "red" or anything else (which means nobody). Returns the
// value written, so a caller can keep reading the byte it just set.
export function setOwner(match, site, side) {
  if (!site) return null;
  const next = side === "blue" || side === "red" ? side : null;
  if (site.owner === next) return next;
  site.owner = next;
  const sites = match && match.sites;
  if (Array.isArray(sites)) stale.add(sites);
  return next;
}

// Has any site's owner been written since the last full occupy pass over this list?
export function ownerWritesSince(sites) {
  return Array.isArray(sites) && stale.has(sites);
}

// The full pass has just re-read every site, so the list is clean again.
export function clearOwnerWrites(sites) {
  if (Array.isArray(sites)) stale.delete(sites);
}
