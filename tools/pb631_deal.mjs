// PB-631 re-cut: re-open a deal through the path capital_open pins, and print the capitals.
//
//   OPENCHQ_DATA=/path/to/extracted node tools/pb631_deal.mjs --era 2023 --seed 3141592653
//   node tools/pb631_deal.mjs --era 2023 --pin notes/soak-2023-.../run/deal-pin.json
//
// The soak's report carries {era, source, capitalSeed, capitals:[{siteId,name,x,y,owner}]}. This
// tool takes that pin back through openMatch + seedOwners - the same two calls web/test/nodes/
// capital_open.mjs grades - and prints the capitals it deals, plus whether they are the pinned ones.
// It writes nothing and serves nothing: a rolled board is replayable from its seed alone, and this
// is the shortest path that proves it.
import { readFileSync } from "node:fs";
import { matchSites } from "../web/server/board.mjs";
import { openMatch } from "../web/server/match.mjs";
import { seedOwners } from "../web/server/economy.mjs";

function arg(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) return process.argv[index + 1];
  return fallback;
}

const era = String(arg("era", "2023"));
const pinFile = String(arg("pin", ""));
let pin = null;
if (pinFile) {
  try {
    pin = JSON.parse(readFileSync(pinFile, "utf8"));
  } catch (err) {
    console.error("pb631_deal: cannot read the pin " + pinFile + ": " + (err && err.message ? err.message : err));
    process.exit(2);
  }
}
const seed = Number(arg("seed", pin && pin.capitalSeed !== null && pin.capitalSeed !== undefined ? pin.capitalSeed : "")) || null;

const sites = matchSites(era);
if (!sites.length) {
  console.error("pb631_deal: no sites for era " + era + " (is OPENCHQ_DATA set?)");
  process.exit(2);
}
const match = openMatch(era, sites, seed === null ? {} : { seed });
seedOwners(match);
const capitals = ((match.capitalSet && match.capitalSet.list) || []).map((capital) => {
  const site = (match.sites || []).find((row) => String(row.id) === String(capital.siteId));
  return {
    siteId: capital.siteId,
    name: capital.name,
    x: Number(site ? site.x : capital.x),
    y: Number(site ? site.y : capital.y),
    owner: capital.owner ?? null,
  };
});

const same = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
  a.every((row, i) => String(row.siteId) === String(b[i].siteId) && Number(row.x) === Number(b[i].x) && Number(row.y) === Number(b[i].y));

const out = {
  era: String(match.era),
  source: match.capitalSet ? match.capitalSet.source : null,
  seed: match.capitalSeed ?? null,
  capitals,
};
if (pin) out.matchesPin = same(capitals, pin.capitals);
console.log(JSON.stringify(out, null, 2));
process.exit(pin && out.matchesPin === false ? 1 : 0);
