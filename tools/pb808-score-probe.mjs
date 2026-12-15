// PB-808 probe: one hostile tank beside a real 1942 home capital, read on the tip's siteThreat and
// beside the retired strength/25 form, so the report can show the delta on the shipped site table
// rather than on a synthetic grid. Read-only; writes no product byte.
import { matchSites } from "../web/server/board.mjs";
import { openMatch } from "../web/server/match.mjs";
import { seedOwners } from "../web/server/economy.mjs";
import { siteThreat, siteScoreExe, siteShortlist } from "../web/server/bot.mjs";
import { siteTypeOf } from "../web/server/sitetype.mjs";

const m = openMatch("1942", matchSites("1942"), { seed: 8100, opponentLevel: 3 });
seedOwners(m);
const home = m.sites.find((s) => s.owner === "blue") || m.sites[0];
const enemy = home.owner === "blue" ? "red" : "blue";
m.pieces = [{
  id: enemy + ":probe", side: enemy, domain: "land", kind: "tank",
  x: Number(home.x) + 3, y: Number(home.y), strength: 100, maxStrength: 100, path: [], pace: 1,
}];
const rows = siteShortlist(m, home, home.owner);
console.log(JSON.stringify({
  site: home.name || home.id,
  owner: home.owner,
  kind: siteTypeOf(home),
  hostile: { kind: "tank", strength: 100, at: [Number(home.x) + 3, Number(home.y)] },
  shortlist: rows.map((r) => ({ route: r.route, score: r.score })),
  siteThreat: siteThreat(m, home, home.owner),
  siteScoreExe: siteScoreExe(m, home, home.owner),
  retiredStrengthOver25: -Math.floor(100 / 25),
}, null, 2));
