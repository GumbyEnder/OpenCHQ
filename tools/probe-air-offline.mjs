#!/usr/bin/env node
// Probe: on a dealt 1942 room at a given seed, which rounds does RED file an air row in, and were
// any of red's own sites scoring negative when it did? The question it answers is whether an air row
// on an early round is reachable under the exe's loop (1bec is only asked inside 1173-1204, after a
// site scored negative at 1183) or whether it needed the old port's off-loop ask.
//
// Same deal as tools/pb801-air-starvation.mjs: openMatch + seedOwners, both seats bots, red measured.
import { matchSites } from "../web/server/board.mjs";
import { openMatch } from "../web/server/match.mjs";
import { tickMatch } from "../web/server/tick.mjs";
import { ordersFor, threatenedSites } from "../web/server/bot.mjs";
import { seedOwners } from "../web/server/economy.mjs";
import { peaceActive, resumeWar } from "../web/server/peace.mjs";

const ERA = process.argv[2] || "1942";
const SEED = Number(process.argv[3] || 32);
const ROUNDS = Number(process.argv[4] || 12);
const match = openMatch(ERA, matchSites(ERA), { seed: SEED, opponentLevel: 3 });
match.seats = { blue: { username: "Bot Blue", kind: "bot" }, red: { username: "Bot Red", kind: "bot" } };
match.clock = "running";
seedOwners(match);
if (peaceActive(match)) {
  match.peace.units = 0;
  resumeWar(match, "blue", Number(match.round) || 0);
}
for (let step = 0; step < ROUNDS; step += 1) {
  if (match.over) break;
  const round = Number(match.round) + 1;
  const threatBefore = threatenedSites(match, "red").map((row) => [Number(row.site.id), row.threat]);
  ordersFor(match, "blue", {});
  const trace = {};
  const events = ordersFor(match, "red", { trace });
  const air = events.filter((row) => row && row.type === "bot_air");
  const defends = events.filter((row) => row && row.type === "bot_defend");
  console.log([
    "r" + String(round).padStart(2),
    "air=" + air.length + (air.length ? "(" + air.map((row) => row.verb).join(",") + ")" : ""),
    "def=" + defends.length,
    "negSites@head=" + threatBefore.length,
    threatBefore.length ? "worst=" + Math.min(...threatBefore.map((row) => row[1])) : "",
    "loop=" + (trace.loopExit ? trace.loopExit.kind + "@" + trace.loopExit.localC : "-"),
    "asked=" + (trace.airAsked ?? "-"),
  ].join("  "));
  tickMatch(match);
}
