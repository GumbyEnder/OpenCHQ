// The 2023 opening deal: the sites each seat starts with are DEALT from the match seed.
//
// PB-656 (PM 14220 §2, on frodo's census 14215/14216). The 2023 scenario is the manual's "a
// balanced but randomly selected mix of cities and oil fields ... millions of possible starting
// setups" (p.16), and frodo's two DOSBox legs read the original's 2023 round 0 twice: it has NO
// fixed owner table, it deals ownership per match. The port shipped the opposite - economy's
// HOME_SIDE fallback (USA blue, USSR red, everything else neutral) - which is wrong for this year
// and gave a 2023 room a country-shaped board the original never deals.
//
// What a 2023 seat starts with, per the card:
//   its capital (the existing seeded pick, capitals.mjs rollCapitals - how capitals are PICKED is
//   a separate question and is not changed here)
//   + 5 coastal cities, 4 inland cities and 6 facilities (subtype-5 records) rolled from the match
//     seed; the two seats' sets do not overlap
//   and the 52 sites left over are neutral: 84 typed sites - 2 capitals - 30 dealt = 52.
//
// A city's coast is the server's own artifact, not a new guess: a city is COASTAL when a dock
// serves it (the terrain painter lays a dock on every water neighbour of a site, so "has a dock"
// and "touches water" are the same set; the node test pins that equivalence). Washington and
// Moscow are subtype-4 records like any other 2023 city, so they are in the pool and can be dealt.
//
// Deterministic: one mulberry32 stream seeded from the match's own seed (PB-486), blue draws
// first, and each class is drawn without replacement from a shared pool. Same seed, same deal;
// a different seed changes it.
//
// Era-scoped: only the year the tunables file names. 1918/1942/1986 keep their file owners, and
// the concealed year keeps its generator, byte for byte.
import { matchSeedOf, mulberry32, seedOf } from "./rng.mjs";
import { rules } from "./rules.mjs";
import { siteTypeOf } from "./sitetype.mjs";

// Docks are the asset list's painted water cells (economy.mjs carries the same pair; it is a
// two-string test, not a rule worth a module edge).
function isDockKind(kind) {
  return kind === "dock" || kind === "docks";
}

export const DEAL_SALT = "opening-deal:";

// The quotas, from the tunables file. A year with no entry is not dealt by this module.
export function openingDealSpec(era) {
  const deals = rules().openingDeal;
  if (!deals || typeof deals !== "object" || Array.isArray(deals)) return null;
  const spec = deals[String(era)];
  if (!spec || typeof spec !== "object") return null;
  const quota = {
    coastal: Number(spec.coastalCities),
    inland: Number(spec.inlandCities),
    facilities: Number(spec.facilities),
  };
  const slots = [quota.coastal, quota.inland, quota.facilities];
  if (!slots.every((n) => Number.isInteger(n) && n >= 0)) return null;
  return quota;
}

// The dock ports of a site list: a city in this set is coastal.
export function dockPorts(sites) {
  const ports = new Set();
  for (const site of sites || []) {
    if (!site || !isDockKind(site.kind)) continue;
    if (site.port === undefined || site.port === null) continue;
    ports.add(String(site.port));
  }
  return ports;
}

// The three pools the deal draws from, over the sites as they stand (capitals are subtype 1/2 by
// the time this runs, so a drawn capital is never in a pool).
export function dealPools(sites) {
  const ports = dockPorts(sites);
  const coastal = [];
  const inland = [];
  const facilities = [];
  for (const site of sites || []) {
    if (!site) continue;
    const type = siteTypeOf(site);
    if (type === 5) {
      facilities.push(site);
      continue;
    }
    if (type !== 4) continue;
    if (ports.has(String(site.id))) coastal.push(site);
    else inland.push(site);
  }
  return { coastal, inland, facilities, ports };
}

function take(random, list, count) {
  const picked = [];
  for (let i = 0; i < count; i += 1) {
    if (!list.length) break;
    const index = Math.floor(random() * list.length) % list.length;
    picked.push(list.splice(index, 1)[0]);
  }
  return picked;
}

// The deal itself: which site ids each seat gets, and how many typed sites are left neutral. Pure
// over (sites, seed) - it writes nothing - so a node test can hold the seed still.
export function rollOpeningDeal(sites, seed, quota) {
  if (!quota) return null;
  const pools = dealPools(sites);
  const random = mulberry32(seedOf(DEAL_SALT + String(seed)));
  const deal = { blue: [], red: [], neutral: 0, quota };
  for (const side of ["blue", "red"]) {
    for (const key of ["coastal", "inland", "facilities"]) {
      for (const site of take(random, pools[key], quota[key])) {
        deal[side].push({ siteId: Number(site.id), name: site.name, class: key, x: Number(site.x), y: Number(site.y) });
      }
    }
  }
  const owned = new Set([...deal.blue, ...deal.red].map((row) => row.siteId));
  deal.neutral = (sites || []).filter((site) => site && site.type !== undefined && !owned.has(Number(site.id))).length;
  return deal;
}

const SIDE_OWNER = Object.freeze({ blue: "blue", red: "red" });

// Write the deal onto a match's site records. Everything the deal does not name goes neutral -
// including the subtype-3 bases and the eight facilities nobody drew - and the capitals keep the
// side that drew them. Docks are re-synced by the caller (economy.seedOwners), because a dock's
// owner IS its port's owner and is never dealt.
export function applyOpeningDeal(match) {
  const era = match && match.era;
  const quota = openingDealSpec(era);
  if (!quota || !match || !Array.isArray(match.sites)) return null;
  const capitals = new Map();
  for (const row of (match.capitalSet && match.capitalSet.list) || []) {
    if (!row) continue;
    capitals.set(Number(row.siteId), row.drawnBy === "red" ? "red" : "blue");
  }
  const deal = rollOpeningDeal(match.sites, matchSeedOf(match), quota);
  if (!deal) return null;
  for (const site of match.sites) {
    if (!site) continue;
    const capitalSide = capitals.get(Number(site.id));
    if (capitalSide) {
      site.owner = capitalSide;
      continue;
    }
    site.owner = null;
  }
  for (const side of ["blue", "red"]) {
    for (const row of deal[side]) {
      const site = match.sites.find((place) => place && Number(place.id) === row.siteId);
      if (site) site.owner = SIDE_OWNER[side];
    }
  }
  deal.capitals = [...capitals.entries()].map(([siteId, side]) => ({ siteId, side }));
  return deal;
}
