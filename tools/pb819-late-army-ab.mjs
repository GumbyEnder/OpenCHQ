// pb819-late-army-ab — the PB-819 A/B probe: the army pass past round 0x1e.
//
// It runs ONE scenario per era with both seats botting, one pass each per round (the room's tickRooms
// shape: orders are decided on a snapshot, then applied), and prints one JSON line per (era, round)
// sample with the piece census by side and by kind, plus the buys each seat filed, by ARM.
//
// It imports only exports that exist on the base tree (ordersFor / armyInfantryBuy / seatAirBuyGate),
// so the SAME file runs on base 8ba70dc and on the tip - the A/B is the diff of its two logs, not a
// re-derivation.
//
//   node tools/pb819-late-army-ab.mjs 9999 1942        # both eras, samples at r30/r40/r60
//
// Every number printed is read from the match the probe just played.
import { boardPayload, matchSites } from "../web/server/board.mjs";
import { openMatch } from "../web/server/match.mjs";
import { tickMatch } from "../web/server/tick.mjs";
import { buy } from "../web/server/economy.mjs";
import { issueOrder } from "../web/server/move.mjs";
import { warMatch } from "../web/test/wartime.mjs";
import { ordersFor } from "../web/server/bot.mjs";

const SEED = 32;
const LEVEL = 3;
const SAMPLES = [30, 40, 60];
const MAX_STEPS = 900;

const clone = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
const alive = (match, side) => (match.pieces || []).filter((piece) => piece && piece.side === side && Number(piece.strength) > 0);

function census(match, side) {
  const byKind = {};
  for (const piece of alive(match, side)) {
    const kind = String(piece.kind);
    byKind[kind] = (byKind[kind] || 0) + 1;
  }
  return { total: alive(match, side).length, byKind };
}

function deal(era) {
  const sites = matchSites(era);
  const match = era === "9999" ? openMatch(era, sites, { seed: SEED }) : warMatch(era, sites, { seed: SEED });
  match.opponentLevel = LEVEL;
  match.clock = "running";
  return match;
}

// One seat's pass, filed on a clone and applied to the real match. Returns nothing; the tally counts
// the buys by ARM and the pass's own skip rows by ARM, so the A/B can name which arm fired - or
// refused - on each side of the fence.
function pass(match, side, tally) {
  const rows = ordersFor(clone(match), side, {}) || [];
  for (const row of rows) {
    if (!row) continue;
    if (row.type === "bot_buy") {
      const at = row.at || {};
      const result = buy(match, side, row.kind || "infantry", at.x, at.y, boardPayload(), LEVEL);
      const arm = String(row.arm || "defender");
      tally[arm] = (tally[arm] || 0) + 1;
      if (!result || !result.ok) tally[arm + ":refused"] = (tally[arm + ":refused"] || 0) + 1;
    } else if (row.type === "bot_order" || row.type === "bot_defend") {
      const to = row.to || {};
      try {
        issueOrder(match, side, row.pieceId, to.x, to.y);
      } catch {
        // a refused order is not this probe's subject
      }
    } else if (row.type === "bot_skip") {
      // The pass's own refusals, by arm. A skip row with no arm is filed under its first word, so
      // the floor's line (pb797) and the kind-0 arm's own notes stay apart.
      const arm = String(row.arm || String(row.reason || "").split(":")[0].trim() || "unnamed");
      tally["skip:" + arm] = (tally["skip:" + arm] || 0) + 1;
    }
  }
}

function play(era, fund) {
  const match = deal(era);
  const tally = { blue: {}, red: {} };
  const pending = new Set(SAMPLES);
  for (let step = 0; step < MAX_STEPS && pending.size > 0; step++) {
    const round = Number(match.round) || 0;
    // `--fund`: put the banks above 3260's post-30 floor (0x14 = 20 billions, PB-797), because a
    // real concealed room sits UNDER it and the loop ends there before any arm is asked. The arm
    // gate only becomes reachable on a seat that can still pay.
    if (fund && round > 0x1e) {
      for (const side of ["blue", "red"]) match.sides[side].cash = 200000;
    }
    for (const side of ["blue", "red"]) pass(match, side, tally[side]);
    tickMatch(match);
    const after = Number(match.round) || 0;
    if (pending.has(after)) {
      pending.delete(after);
      console.log(JSON.stringify({
        era, round: after, fund: Boolean(fund),
        blue: census(match, "blue"), red: census(match, "red"),
        buys: { blue: { ...tally.blue }, red: { ...tally.red } },
        cash: {
          blue: Math.round(Number(match.sides.blue.cash) || 0),
          red: Math.round(Number(match.sides.red.cash) || 0),
        },
      }));
    }
    if (after > Math.max(...SAMPLES)) break;
  }
  if (pending.size) console.log(JSON.stringify({ era, fund: Boolean(fund), error: "rounds " + [...pending].join(",") + " never reached" }));
}

const args = process.argv.slice(2);
const fund = args.includes("--fund");
const eras = args.filter((arg) => arg === "9999" || arg === "1942" || arg === "1986" || arg === "1918");
for (const era of eras.length ? eras : ["9999", "1942"]) play(era, fund);
