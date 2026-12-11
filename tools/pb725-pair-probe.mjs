// PB-725 probe: find a real 1942 tank-into-infantry overrun pair at full strength and print what
// one pass does to strengths, meters and the exchange's move bill. Not a test; a lens.
import { openMatch } from "../web/server/match.mjs";
import { advance, issueOrder } from "../web/server/move.mjs";
import { damageFor } from "../web/server/combat.mjs";

const era = process.argv[2] || "1942";
const match = openMatch(era, []);
match.pieces.length = 0;
const mk = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
  strength: 100, maxStrength: 100, meter: 80, shots: 0, lastShotRound: -99,
  ...extra,
});
// pick a plain-ish pair: find two adjacent land cells inside the board
const probe = mk("blue:t", "blue", "tank", 0, 0);
const foot0 = mk("red:f", "red", "infantry", 0, 0);
const combat = undefined;
const dmg = damageFor(probe, foot0, combat);
const back = damageFor(foot0, probe, combat);
console.log("open ground raw bytes: tank->inf", JSON.stringify({ base: dmg.base, amount: dmg.amount, covered: dmg.covered, entrenched: dmg.entrenched, flank: dmg.flank, rear: dmg.rear }));
console.log("open ground raw bytes: inf->tank", JSON.stringify({ base: back.base, amount: back.amount, covered: back.covered, entrenched: back.entrenched, flank: back.flank, rear: back.rear }));

// place the pair mid-board on cells the board owns
const tank = mk("blue:t", "blue", "tank", 60, 40);
const foot = mk("red:f", "red", "infantry", 61, 40);
match.pieces.push(tank, foot);
const order = issueOrder(match, "blue", "blue:t", 63, 40);
console.log("order:", JSON.stringify(order));
const events = advance(match);
console.log("events:", JSON.stringify(events.map((e) => ({ t: e.type, p: e.pieceId, by: e.by, s: e.strength, base: e.base, amount: e.amount, round: e.round }))));
console.log("after r" + match.round + ":", JSON.stringify({
  tankStrength: tank.strength, footStrength: foot ? foot.strength : null,
  tankMoveDebt: tank.moveDebt, tankMoveDebtRound: tank.moveDebtRound,
  footMoveDebt: foot ? foot.moveDebt : null, footMoveDebtRound: foot ? foot.moveDebtRound : null,
  tankMeter: tank.meter, footMeter: foot ? foot.meter : null,
  tankPos: [tank.x, tank.y], footAlive: match.pieces.some((p) => p.id === "red:f"),
  tankHeldBy: tank.overrunBy || null, tankPath: tank.path,
}));
