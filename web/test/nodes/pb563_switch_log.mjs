// Node test: PB-563 — the city switch reaches the seat Log, not just the toast.
//
// PM 13102: when a nuke turns cities, the toast says "N cities switched after the strike: ..." and
// then the flash line times out. The Log must keep the same sentence so Previous Message can recall
// it. ACs:
//   1. the switch line is emitted ONCE per strike and names the cities;
//   2. no line when 0 cities switch (the wanted>0 / no-city-swayable event is not a switch);
//   3. visible at Msg level 1 and above, hidden at 0 (the PB-451/PB-460 gating: it is tagged);
//   4. live (tests/e2e/pb563-switch-log-live.mjs).
//
// The line is graded against the REAL launch path, not a hand-built event: the fixture is a 1986
// board with real owners, the launch goes through useTool (late.mjs), and the switch sentence the
// toast flashes is the event's own note. A test that composed the sentence itself would pass while
// the toast and the Log disagreed, which is the drift this card is about.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { useTool } from "../../server/late.mjs";
import { logLines } from "../../server/log.mjs";
import { blastCountries, blastDist2, cellCountry, homeCountriesOf, resolvedCapitals } from "../../server/nukestrike.mjs";
import { filterLogLines } from "../../public/messagelevel.mjs";

export const name = "pb563_switch_log";

const WATER = new Set(["ocean", "docks", "shallows"]);
const SWITCH_LINE = /^\d+ cit(y|ies) switched after the strike: .+\.$/;

function fail(message) {
  throw new Error(message);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// The launch config: a certain switch, exactly one city per strike (switchPerCity 0, no first-strike
// penalty), so the sentence names a small, checkable set of cities.
function withNukes(patch) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: true, ...patch };
  const dir = mkdtempSync(path.join(tmpdir(), "pb563s-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(custom, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  return () => {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
    rmSync(dir, { recursive: true, force: true });
  };
}

function terrainAt(grid, x, y) {
  const id = grid[Number(y) * 320 + ((Number(x) % 320) + 320) % 320];
  return id === undefined || id === null ? null : TERRAIN[Number(id)] || null;
}

// A real 1986 board with real owners and one land cell in a foreign country that holds a city.
function fixture() {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 5e9 }, red: { cash: 5e9 } };
  match.pieces = [];
  match.satellites = [];
  seedOwners(match);
  const home = homeCountriesOf(match, "blue") || new Set();
  const capitals = resolvedCapitals(match).list;
  const cityCountries = new Set(match.sites
    .filter((site) => site && site.kind === "city" && site.country_id !== undefined && site.country_id !== null)
    .map((site) => Number(site.country_id)));
  for (let y = 4; y < 132; y += 1) {
    for (let x = 4; x < 316; x += 1) {
      const t = terrainAt(payload.cells, x, y);
      if (!t || WATER.has(t)) continue;
      if (capitals.some((cap) => Math.abs(cap.x - x) <= 3 && Math.abs(cap.y - y) <= 3)) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null || home.has(here.country)) continue;
      if (!cityCountries.has(Number(here.country))) continue;
      const countries = blastCountries(match, { x, y }, blastDist2(), []);
      if (!countries.length) continue;
      return { match, at: { x, y }, countries };
    }
  }
  return null;
}

export async function run(ctx) {
  const skip = (ctx && ctx.skip) || ((reason) => { throw new Error("SKIP " + reason); });
  let base;
  try {
    base = fixture();
  } catch (err) {
    skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
    return;
  }
  must(Boolean(base), "no 1986 foreign cell with a city-bearing country was found");

  const restore = withNukes({ switchChance: 100, switchPerCity: 0, switchPerLoss: 0, firstStrikePenalty: 0 });
  try {
    // ---- 1 + 3. one line per strike, naming the cities, at the warning levels ---------------
    const { match, at } = base;
    const result = useTool(match, "blue", "nuke", at);
    if (result.error) fail("the launch was refused: " + result.error);
    const event = (result.events || []).find((entry) => entry.type === "nuke_switch");
    must(Boolean(event), "the launch emitted no nuke_switch event");
    must(event.switched.length === 1, "the fixture switched " + event.switched.length + " cities, expected 1");
    must(SWITCH_LINE.test(String(event.note)), "the toast sentence is not the switch sentence: " + event.note);

    for (const seat of ["blue", "red"]) {
      const lines = logLines(match, seat, result.events, match.round);
      const hits = lines.filter((line) => /switched after the strike/.test(String(line.text)));
      must(hits.length === 1, seat + " logged " + hits.length + " switch lines for one strike");
      must(hits[0].text === event.note,
        seat + " logged a different sentence than the toast:\n  log:   " + hits[0].text + "\n  toast: " + event.note);
      for (const row of event.switched) {
        const name = row && (row.name || (row.x + "," + row.y));
        must(String(hits[0].text).includes(name), seat + " switch line does not name " + name + ": " + hits[0].text);
      }
      must(hits[0].tag === "serious", seat + " switch line is untagged, so Msg level 0 would paint it");
      // PB-244: nothing maintenance-facing may ride a player line, and no ledger field either.
      must(!/UNVERIFIED|UNMEASURED|STAND-IN|\bencode\b|\bstatement\b/.test(String(hits[0].text)),
        seat + " switch line carries a maintainer tag: " + hits[0].text);
      const fields = Object.keys(hits[0]).sort();
      must(fields.every((key) => ["key", "round", "tag", "text"].includes(key)),
        seat + " switch line carries a ledger field: " + fields.join(","));
      // AC3: PB-451/PB-460 gating - every warning level keeps it, level 0 hides it.
      for (const level of [3, 2, 1]) {
        must(filterLogLines(hits, level).length === 1, seat + " switch line is hidden at Msg level " + level);
      }
      must(filterLogLines(hits, 0).length === 0, seat + " switch line survives Msg level 0");
    }

    // The same event delivered twice (the order path, then the round's drain) is ONE strike: both
    // copies carry the detonation's key, which is what lets the page's Log dedupe them to one row.
    const twice = logLines(match, "blue", [event, { ...event }], match.round)
      .filter((line) => /switched after the strike/.test(String(line.text)));
    must(twice.length === 2, "a re-delivered switch event did not log twice before dedupe: " + twice.length);
    must(twice[0].key === twice[1].key && /^switch:/.test(String(twice[0].key)),
      "a re-delivered switch event has no stable key, so the page cannot dedupe it: "
        + JSON.stringify(twice.map((line) => line.key)));

    // ---- 2. a strike that switches no city leaves no line -----------------------------------
    // The reachable zero-switch shape: wanted>0 and every city already enemy-held, which makes
    // switchCities return an empty list and late.mjs emit the "turned no city" sentence instead.
    const held = fixture();
    must(Boolean(held), "no 1986 foreign cell was found for the zero-switch arm");
    for (const site of held.match.sites) {
      if (site && String(site.kind) === "city") site.owner = "red";
    }
    const heldResult = useTool(held.match, "blue", "nuke", held.at);
    if (heldResult.error) fail("the zero-switch launch was refused: " + heldResult.error);
    const heldEvent = (heldResult.events || []).find((entry) => entry.type === "nuke_switch");
    must(Boolean(heldEvent), "the zero-switch launch emitted no nuke_switch event");
    must(heldEvent.wanted > 0 && heldEvent.switched.length === 0,
      "the zero-switch arm did not reach the wanted>0 / no-city shape: "
        + JSON.stringify({ wanted: heldEvent.wanted, switched: heldEvent.switched.length }));
    const heldLines = logLines(held.match, "blue", heldResult.events, held.match.round);
    must(!heldLines.some((line) => /switched after the strike/.test(String(line.text))),
      "a strike that switched no city still logged a switch line");
    must(!heldLines.some((line) => line.text === heldEvent.note),
      "the no-city sentence was filed as a switch line");
  } finally {
    restore();
  }
}
