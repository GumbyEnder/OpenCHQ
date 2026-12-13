// probe: PB-761 arm L / F cadence under the PB-777 gate
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { logLines } from "../../server/log.mjs";
import { settleOf } from "../../server/view.mjs";
import { activityOf } from "../../server/activity.mjs";

const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
  shots: 0, strength: 9999, maxStrength: 9999, credit: 0, transport: false, ...extra,
});

function openRun(match, width) {
  const sites = match.sites || [];
  for (let y = 5; y < 70; y += 1) {
    for (let x = 5; x < CELL_W - 20; x += 1) {
      let clear = true;
      for (let i = 0; i < width && clear; i += 1) {
        for (const site of sites) {
          if (Math.max(Math.abs(Number(site.x) - (x + i)), Math.abs(Number(site.y) - y)) <= 6) { clear = false; break; }
        }
      }
      if (clear) return { x, y };
    }
  }
  return null;
}
const at = openRun(warMatch("1942", matchSites("1942")), 24);
const board = warMatch("1942", matchSites("1942"));
seedOwners(board);
board.clock = "running";
const watcher = piece("blue:cruiser:p", "blue", "cruiser", at.x, at.y, { lastShotRound: 9999 });
const boat = piece("red:sub:p", "red", "submarine", at.x + 2, at.y, { lastShotRound: 9999 });
board.pieces = [watcher, boat];
const first = tickMatch(board);
const entry = logLines(board, "blue", first.events, board.round).filter((l) => String(l.text).includes("Enemy sub"));
console.log("entry", board.round, entry.length, "act", activityOf(boat, board.round), "settle", settleOf(boat), "reportQuiet", boat.reportQuiet, "reportRound", boat.reportRound);
for (let r = 2; r <= 14; r += 1) {
  const tick = tickMatch(board);
  boat.movedRound = board.round;
  boat.path = [{ x: Number(boat.x) + 1, y: Number(boat.y) }];
  const all = logLines(board, "blue", tick.events, board.round);
  const lines = all.filter((l) => /spot|sight/i.test(String(l.text || "")) + String(l.tag || ""));
  console.log("r" + board.round, "act", activityOf(boat, board.round), "settle", settleOf(boat), "rq", boat.reportQuiet, "lines", JSON.stringify(all.map((l) => (l.tag || "") + ":" + String(l.text).slice(0, 40))));
}
