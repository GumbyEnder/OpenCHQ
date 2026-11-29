// PB-374 R1 provenance: which cities foreign aid may still sway, and why it may not.
//
// PM 10881 (ruling on frodo 10878) and frodo's gate bar 10886, adopted by PM 10887. Three classes:
//   1. opening-held      - the era table's owners (NO LEDGER ENTRY). Swayable at every step, which is
//                          what keeps rule (e) whole: p.30 L1201-1204 "causing hostile ones to become
//                          neutral, or neutral ones to become allied."
//   2. aid-acquired      - a previous aid step landed the city on a side. Swayable: p.30 L990 "Once a
//                          nation switches to your side, however, your opponent might try to sway it
//                          back." Whether a garrison resists the sway-back is NOT decided here: it is
//                          PB-379, verify-first and UNVERIFIED, so a garrison has no effect.
//   3. force-captured    - taken in play by a piece standing on it, or by a nuke's aftermath switch.
//                          Never swayable at any step: PORT DECISION from p.31 L1228 "the remainder of
//                          that nation" and the (f) foothold (PM 10873 §5, PM 10887 for the aftermath
//                          switch), UNVERIFIED.
//
// The ledger is MATCH-level and keyed by String(site.id), the nationSway pattern: rooms.packMatch
// folds `sites` into owner id lists and unpackMatch rebuilds the table from the era roster, so a
// per-site field does not survive the room save, while a field on the match rides packMatch's spread.
// It is SPARSE - only "aid" and "force" are ever written, and an absent entry is class 1.

// PB-374 R1 (PM 10881 ruling on 10878): how a city came to the holder it has now, which is what
// decides whether foreign aid can move it. Three provenance classes, not two:
//   1. opening-held      - the era table's owners. Swayable at every step, which is what keeps rule
//                          (e) (p.30 L1201-1204, "causing hostile ones to become neutral") whole.
//   2. aid-acquired      - a previous aid step landed the city on a side. Swayable: p.30 L990 "Once a
//                          nation switches to your side, however, your opponent might try to sway it
//                          back." Whether a garrison resists the sway-back is NOT decided here; it is
//                          PB-379 and UNVERIFIED, so a garrison has no effect in this build.
//   3. force-captured    - taken in play by a piece standing on it. Never swayable at any step: the
//                          enemy's foothold stays theirs (PORT DECISION from p.31 L1228 "the remainder
//                          of that nation" and the (f) foothold, PM 10873 §5, UNVERIFIED).
// The ledger is MATCH-level and keyed by site id, the way nationSway is: rooms.packMatch folds `sites`
// into owner id lists and rebuilds the table from the era roster, so a per-site field would not
// survive a save (measured on the room save path). A field on the match rides through packMatch's
// spread and round-trips with the room.
export const SITE_TAKEN_BY_FORCE = "force";
export const SITE_TAKEN_BY_AID = "aid";
const SITE_KEY = (site) => (site && site.id !== undefined && site.id !== null ? String(site.id) : null);

// A force capture (re-)sets the class: a city swayed over by aid and then retaken by force must not
// keep its stale "aid" mark, or the other side buys back a force-held city for one gift.
export function recordSiteProvenance(match, site, how) {
  const key = SITE_KEY(site);
  if (key === null || !match || typeof match !== "object") return null;
  if (how !== SITE_TAKEN_BY_FORCE && how !== SITE_TAKEN_BY_AID) return null;
  if (!match.siteProvenance || typeof match.siteProvenance !== "object") match.siteProvenance = {};
  match.siteProvenance[key] = how;
  return how;
}

// A site with no mark is opening-held. An unknown mark is read as opening-held too: the only value
// that changes behaviour is "force", and guessing it from a corrupt row would refuse aid forever.
export function siteProvenance(match, site) {
  const key = SITE_KEY(site);
  const book = match && match.siteProvenance;
  const how = key !== null && book && typeof book === "object" ? book[key] : null;
  if (how === SITE_TAKEN_BY_FORCE) return SITE_TAKEN_BY_FORCE;
  if (how === SITE_TAKEN_BY_AID) return SITE_TAKEN_BY_AID;
  return "opening";
}

// R1 in one predicate, so the step, the price of a refusal and the kit's own row cannot disagree.
export function siteSwayable(match, site) {
  return siteProvenance(match, site) !== SITE_TAKEN_BY_FORCE;
}

