// PB-777 probe: is sightCounterUnion a usable "quiet" gate for the report arms?
// Builds PB-761's arm-G fixture (carrier vs carrier in range, never due to fire) and prints, per
// round, the union counter for the ACQUIRED piece, its settle (reportQuiet) and whether the
// acquisition re-report could ever fire under `union === 0`.
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { sightCounterUnion } from "../../server/view.mjs";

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
const ours = piece("blue:carrier:p777", "blue", "carrier", at.x, at.y, { lastShotRound: 9999 });
const foe = piece("red:carrier:p777", "red", "carrier", at.x + 3, at.y, { lastShotRound: 9999 });
board.pieces = [ours, foe];

const rows = [];
for (let r = 1; r <= 14; r += 1) {
  tickMatch(board);
  rows.push({
    round: board.round,
    oursUnion: sightCounterUnion(board, ours),
    foeUnion: sightCounterUnion(board, foe),
    foeReportQuiet: Number(foe.reportQuiet) || 0,
  });
}
const quietRounds = rows.filter((row) => row.foeUnion === 0).map((row) => row.round);
console.log("arm-G fixture, per round (union over the piece's enemy seats):");
for (const row of rows) console.log("  r" + row.round, "blue-union", row.oursUnion, "red-union", row.foeUnion, "foe.reportQuiet", row.foeReportQuiet);
console.log("rounds where the ACQUIRED piece reads union === 0:", JSON.stringify(quietRounds));
console.log("VERDICT:", quietRounds.length ? "the union can be quiet in some round" : "the union is NEVER 0 for a piece in sight - it cannot gate a re-report");
