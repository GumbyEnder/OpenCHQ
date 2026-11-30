// PB-411: a seat's site table carries the fields the seat reads, and nothing else.
//
// PB-194 gave a site record a server-side marker, `oilCutRound` (the round a bomb last cut a field's
// oil, air.mjs:566-570). The seat view shipped the site table as `{ ...site }`, so the marker rode
// both seats' payloads the moment it was written - a bookkeeping key on a wire meant for a page that
// never reads it. This pin grades the wire, not the bombing:
//
//   (a) a struck field: the match's own record carries `oilCutRound`, so the arm cannot pass by the
//       marker simply being absent from the board;
//   (b) neither seat's view carries `oilCutRound` on any site - blue and red, not just the one;
//   (c) no site in either view carries a key off SITE_WIRE_FIELDS, the key set a seat's site record
//       carried before PB-194 (no marker added, none dropped);
//   (d) dropping the spread did not drop a value: for every site, every wire field the record holds
//       arrives value for value - including `readyRound` on a city captured this round.
//
// What reds what, as measured: M-1 (the spread returns) reds (b) FIRST and the node throws there, so
// (c) is unreached in that run even though a spread does put `oilCutRound` off-contract and would
// red (c) on its own; (d) stays green, because a spread loses no value. M-2 (siteKind falls off the
// list) reds (d) and leaves (b) green. The split that matters is (b)-red/(d)-green for M-1 against
// (b)-green/(d)-red for M-2: a marker escaping and a field being dropped are different failures.
//
// (d) is driven through the round's own capture path: a blue ground unit on a city its side does not
// own, then economy.occupy(). economy.capture is the oil-field door and returns nothing for a city,
// so before this the arm's `readyRound` half was described and never exercised.
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners, occupy } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { siteKindOf, siteTypeOf } from "../../server/sitetype.mjs";

export const name = "pb411_site_wire_keys";

// The seat's contract. Kept here as a literal on purpose: if someone widens the wire, this pin is
// the place the widening is argued for, not a helper that grows with the server. Twelve of the
// thirteen are written by some server path (`readyRound` only once a capture or a bomb stamps it,
// `port` only on a dock); `country` is named as a ceiling and no path writes a country name onto a
// site today, so it never rides. A field the record does not hold is never padding on the wire.
const WIRE = [
  "id", "name", "x", "y", "country_id", "country", "kind", "type", "siteKind", "region", "port",
  "owner", "readyRound",
];

function fresh(era) {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  match.clock = "running";
  match.pieces = [];
  return match;
}

function keysOf(site) {
  return Object.keys(site || {}).sort();
}

export async function run(ctx) {
  const fail = (message) => ctx.fail(name + ": " + message);
  const match = fresh("1986");

  // A field the manual's oil rule applies to (subtype 5), struck this round - the exact write
  // air.mjs:570 makes when a bomb lands on it.
  const field = (match.sites || []).find((site) => site && siteTypeOf(site) === 5);
  if (!field) fail("1986 has no type-5 field to strike");
  field.oilCutRound = match.round;
  const struck = (match.sites || []).filter((site) => Number(site.oilCutRound) === Number(match.round));
  if (struck.length !== 1) fail("the match's own record does not carry the strike: " + struck.length);

  // (a) the marker exists server-side, so (b) is not passing on an empty board.
  if (Number(field.oilCutRound) !== Number(match.round)) {
    fail("(a) the struck field carries no oilCutRound on the match's own record");
  }

  // A captured city carries `readyRound`, the other server-written key the seat DOES read. Take it
  // through the round's own path - a ground unit standing on the city - so the pin grades a real
  // second marker and not a hand-set field.
  const target = (match.sites || []).find((site) => site && siteTypeOf(site) === 4 && site.owner !== "blue");
  if (!target) fail("1986 has no city for blue to take");
  const beforeReady = target.readyRound;
  match.pieces = [{ id: "blue:infantry:pb411", side: "blue", kind: "infantry", domain: "land", x: target.x, y: target.y, path: [] }];
  occupy(match);
  match.pieces = [];
  if (target.owner !== "blue") fail("the occupy pass did not take city " + target.id + ": " + JSON.stringify(target.owner));
  if (target.readyRound === undefined || Number(beforeReady) === Number(target.readyRound)) {
    fail("the capture did not stamp readyRound on city " + target.id + ": " + JSON.stringify(target.readyRound));
  }

  const views = { blue: forSeat(match, "blue"), red: forSeat(match, "red") };

  // (b) no seat's view carries the marker.
  for (const side of ["blue", "red"]) {
    const leaked = (views[side].sites || []).filter((site) => site && site.oilCutRound !== undefined);
    if (leaked.length !== 0) {
      fail("(b) " + side + "'s view carries oilCutRound on " + leaked.length + " site(s): " +
        JSON.stringify(leaked.slice(0, 2)));
    }
  }

  // (c) the key set is the contract, on every site of both views.
  const expected = WIRE.slice().sort();
  for (const side of ["blue", "red"]) {
    for (const site of views[side].sites || []) {
      const keys = keysOf(site);
      const extra = keys.filter((key) => !expected.includes(key));
      if (extra.length !== 0) {
        fail("(c) " + side + "'s site " + site.id + " carries key(s) off the contract: " + JSON.stringify(extra));
      }
    }
  }

  // (d) no value was dropped on the way through the field list.
  const byId = new Map((match.sites || []).map((site) => [String(site.id), site]));
  for (const side of ["blue", "red"]) {
    for (const site of views[side].sites || []) {
      const source = byId.get(String(site.id));
      if (!source) { fail("(d) " + side + " sees site " + site.id + " which the match does not hold"); continue; }
      for (const key of WIRE) {
        if (source[key] === undefined) continue;
        if (String(site[key]) !== String(source[key])) {
          fail("(d) " + side + "'s site " + site.id + " reads " + key + "=" + JSON.stringify(site[key]) +
            ", the match holds " + JSON.stringify(source[key]));
        }
      }
    }
  }

  // The page's own reader still labels a served site: siteKind rides the wire and does not fall back
  // to a guessed kind. (PB-364's rule, and the reason siteKind is in the list.)
  for (const site of views.blue.sites || []) {
    const source = byId.get(String(site.id));
    if (!source) continue;
    if (site.siteKind !== siteKindOf(source) && site.siteKind !== undefined) {
      fail("the served siteKind for site " + site.id + " disagrees with the product's reader: " +
        JSON.stringify({ served: site.siteKind, reader: siteKindOf(source) }));
    }
  }

  console.log(name + ": " + views.blue.sites.length + " blue / " + views.red.sites.length +
    " red site(s), " + WIRE.length + " wire field(s), marker held server-side only, readyRound stamped on " +
    target.id);
}
