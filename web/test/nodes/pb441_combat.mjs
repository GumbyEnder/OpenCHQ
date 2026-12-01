// PB-441: tracked 1942 combat leg - two enemy units in contact fight on their own.
//
// Manual p.22: a unit in contact damages a single enemy unit once every other round and keeps that
// target until it dies, moves off, or a closer enemy arrives; p.23: a hit that meets or exceeds the
// remaining strength removes the unit; the Log then says which unit was lost.
//
// The card asks for the cells, the strength per round and the removal round, not for a summary. This
// leg therefore drives tickMatch - the one function a room calls once per round - on the real 1942
// board, places two tank troops in contact on plain ground (no cover, no site, no militia), gives
// them no orders and no path, and records every round's strength plus the shot/destroyed events.
//
// WHAT THE WALK MUST SHOW
//   A. contact: round 1 finds both pieces targeting each other (fighting is the other id), with no
//      order given by anybody - the fight is the resolve pass, not a command.
//   B. exchange cadence: both strengths fall on the SAME rounds, the gap between exchanges is exactly
//      config combat.shotEveryRounds, and the rounds in between carry no shot event and no loss.
//      (D-017: the original fires every pass; the port keeps p.22's "every other round" as the
//      browser pacing choice. This arm pins the CONFIGURED cadence, so the row reports the deviation
//      instead of pretending the port is per-round.)
//   C. amount: every hit is the damage matrix's tank->tank cell on plain ground - read through
//      combatRules().damageMatrix, not a literal - and the fall in strength equals the event amount.
//   D. removal: the weaker unit reaches 0 on the exchange at which its remaining strength is spent,
//      a `destroyed` event carries side/kind/by/cell/round and FIGHT_OVER_NOTE, and the piece is gone
//      from match.pieces while the survivor is not.
//   E. the Log names it: logLines for the LOSING seat says "lost a tank"; the winning seat reads
//      "an enemy unit was destroyed".
//   F. silence after death: further rounds produce no shot and no change to the survivor.
import { warMatch } from "../wartime.mjs";
import { matchSites, boardPayload, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { combatRules } from "../../server/rules.mjs";
import { damageFor, engageRange2, FIGHT_OVER_NOTE } from "../../server/combat.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb441_combat";

function tank(id, side, x, y, strength, max) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength, maxStrength: max, transport: false,
    entrenched: false, pinned: false,
  };
}

const shotsOf = (tick) => (Array.isArray(tick.events) ? tick.events : []).filter((e) => e && e.type === "shot");
const destroyedOf = (tick) => (Array.isArray(tick.events) ? tick.events : []).filter((e) => e && e.type === "destroyed");

// The 1942 board is the one the card names. Two adjacent PLAIN cells (terrain 0) that carry no site:
// plain means coverDamage is a no-op, so the fall is the matrix cell exactly; no site means no
// militia and no capture, so the only thing that can move strength is resolve().
function contactCells(board) {
  const cells = boardPayload().cells;
  const siteCells = new Set((board.sites || []).map((s) => Number(s.y) * CELL_W + Number(s.x)));
  if (!Array.isArray(cells)) return null;
  for (let y = 1; y < 20; y += 1) {
    for (let x = 1; x < 40; x += 1) {
      const a = Number(cells[y * CELL_W + x]);
      const b = Number(cells[y * CELL_W + (x + 1)]);
      if (a !== 0 || b !== 0) continue;
      if (siteCells.has(y * CELL_W + x) || siteCells.has(y * CELL_W + (x + 1))) continue;
      return { x, y, terrain: a };
    }
  }
  return null;
}

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = combatRules();
  const max = Number(cfg.maxStrength);
  const beat = Number(cfg.shotEveryRounds);
  if (!(beat >= 1)) fail("pb441: combat.shotEveryRounds is not positive: " + beat);

  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  const at = contactCells(board);
  if (!at) fail("pb441: the 1942 board carries no two adjacent plain cells away from every site");
  const cell = { x: at.x, y: at.y };
  const enemyCell = { x: at.x + 1, y: at.y };

  const blue = tank("blue:tank:441", "blue", cell.x, cell.y, max, max);
  const red = tank("red:tank:441", "red", enemyCell.x, enemyCell.y, 60, max);
  board.pieces = [blue, red];

  // C's expected amount, read off the matrix the server itself indexes, and compared with what
  // damageFor would deal on this ground before any shot has landed.
  const kindCode = { infantry: 1, tank: 2, cruiser: 7, carrier: 9, submarine: 8 }[blue.kind];
  const matrixCell = cfg.damageMatrix && cfg.damageMatrix[kindCode] ? cfg.damageMatrix[kindCode][kindCode] : null;
  const opening = damageFor(blue, red, cfg);
  if (!(Number(opening.amount) > 0)) fail("pb441: tank->tank on plain ground deals " + opening.amount + " damage");
  if (matrixCell !== null && Number(opening.amount) !== Number(matrixCell)) {
    fail("pb441: damageFor reads " + opening.amount + " but the matrix cell tank->tank is " + matrixCell);
  }
  if (engageRange2(blue, red, cfg) < 1) {
    fail("pb441 (a) contact: the range matrix gives tank->tank no engage threshold ("
      + engageRange2(blue, red, cfg) + "), so neither troop can ever acquire the other");
  }
  if (Number(blue.x) === Number(red.x) && Number(blue.y) === Number(red.y)) fail("pb441: both troops occupy one cell");

  // ---- A/B/C/D: the walk ---------------------------------------------------------------------
  const MAX_ROUNDS = 12;
  const rows = [];
  let removal = null;
  for (let i = 0; i < MAX_ROUNDS; i += 1) {
    const hadRed = board.pieces.some((p) => p.id === red.id);
    const tick = tickMatch(board);
    const round = Number(board.round);
    const shots = shotsOf(tick);
    const downs = destroyedOf(tick);
    rows.push({
      round,
      blue: Number(blue.strength),
      red: hadRed ? Number(red.strength) : null,
      blueFighting: blue.fighting,
      redFighting: red.fighting,
      shots: shots.map((s) => ({ from: s.side, amount: s.amount, at: s.target, strength: s.strength })),
      destroyed: downs.map((d) => ({ side: d.side, kind: d.kind, by: d.by, round: d.round, note: d.note, x: d.x, y: d.y })),
    });
    if (!removal && downs.length) removal = { round, tick, events: tick.events, downs };
    if (removal && downs.length === 0 && round > removal.round) {
      // F is graded below; keep walking a few rounds after the removal.
      if (round >= removal.round + 3) break;
    }
  }

  if (rows.length === 0) fail("pb441: no round was run");
  const first = rows[0];
  if (first.blueFighting !== red.id || first.redFighting !== blue.id) {
    fail("pb441 (a) contact: after round 1 blue.fighting=" + first.blueFighting + " red.fighting=" + first.redFighting
      + "; two troops one cell apart with a reachable enemy must target each other");
  }
  if (first.shots.length !== 2) {
    fail("pb441 (a) contact: round 1 landed " + first.shots.length + " shot events, expected one per side; "
      + JSON.stringify(first.shots));
  }
  const firstShotBlue = first.shots.find((s) => s.from === "blue");
  const firstShotRed = first.shots.find((s) => s.from === "red");
  if (!firstShotBlue || !firstShotRed) fail("pb441 (a): round 1 is missing one side's shot: " + JSON.stringify(first.shots));

  // B: every exchange round moves BOTH strengths, in-between rounds move neither.
  const exchangeRounds = rows.filter((r) => r.shots.length > 0).map((r) => r.round);
  if (exchangeRounds[0] !== 1) fail("pb441 (b): the first exchange is round " + exchangeRounds[0] + ", expected 1");
  let previous = exchangeRounds[0];
  for (const round of exchangeRounds.slice(1)) {
    if (round - previous !== beat) {
      fail("pb441 (b): exchanges at rounds " + JSON.stringify(exchangeRounds) + "; the gap " + previous + " -> "
        + round + " is " + (round - previous) + ", expected combat.shotEveryRounds=" + beat);
    }
    previous = round;
  }
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const exchanged = row.shots.length > 0;
    const prior = index > 0 ? rows[index - 1] : null;
    if (!exchanged && prior && row.red !== null && prior.red !== null && row.red !== prior.red) {
      fail("pb441 (b): round " + row.round + " carried no shot but red strength moved " + prior.red + " -> " + row.red);
    }
    if (!exchanged && prior && row.blue !== prior.blue) {
      fail("pb441 (b): round " + row.round + " carried no shot but blue strength moved " + prior.blue + " -> " + row.blue);
    }
    if (removal && index < rows.findIndex((r) => r.round === removal.round) && row.red === null) {
      fail("pb441 (b): red is off the board at round " + row.round + " before the flagged removal round " + removal.round);
    }
  }
  const oddExchanges = rows.filter((r) => r.shots.length > 0 && r.shots.length !== 2);
  if (oddExchanges.length) {
    fail("pb441 (b): an exchange round carried more than one shot per side: "
      + JSON.stringify(oddExchanges.map((r) => [r.round, r.shots])));
  }

  // C: amount and fall.
  const amount = Number(opening.amount);
  for (const row of rows) {
    for (const shot of row.shots) {
      if (Number(shot.amount) !== amount) {
        fail("pb441 (c): round " + row.round + " " + shot.from + " hit for " + shot.amount + ", expected the matrix cell " + amount);
      }
    }
    const index = rows.indexOf(row);
    if (index > 0) {
      const prior = rows[index - 1];
      // A strength at 0 is (d)'s business (removal), not (c)'s: keep the fall arm about live pieces
      // so a mutant that never removes the dead reds the removal sentence, not a fall mismatch.
      if (row.shots.length > 0 && prior.blue > 0 && (prior.red === null || prior.red > 0)) {
        if (prior.blue - row.blue !== amount) {
          fail("pb441 (c): round " + row.round + " blue fell " + (prior.blue - row.blue) + ", expected " + amount);
        }
        if (prior.red !== null && row.red !== null && prior.red - row.red !== amount) {
          fail("pb441 (c): round " + row.round + " red fell " + (prior.red - row.red) + ", expected " + amount);
        }
        if (row.blue <= 0 && row.red !== null) fail("pb441 (c): blue reached 0 in the same round red survived");
      }
    }
  }
  const finalBlue = rows[rows.length - 1].blue;

  // D: removal literal.
  if (!removal) fail("pb441 (d): red never reached 0 over " + rows.length + " rounds; strengths "
    + JSON.stringify(rows.map((r) => [r.round, r.blue, r.red])));
  if (removal.downs.length !== 1) {
    fail("pb441 (d): removal round " + removal.round + " carried " + removal.downs.length + " destroyed events, expected 1");
  }
  const down = removal.downs[0];
  if (down.side !== "red" || down.kind !== "tank" || down.by !== blue.id) {
    fail("pb441 (d): the destroyed event names side=" + down.side + " kind=" + down.kind + " by=" + down.by
      + "; expected red tank by " + blue.id);
  }
  if (Number(down.x) !== enemyCell.x || Number(down.y) !== enemyCell.y) {
    fail("pb441 (d): the destroyed event is at " + down.x + "," + down.y + ", expected the contact cell "
      + enemyCell.x + "," + enemyCell.y);
  }
  if (Number(down.round) !== removal.round) fail("pb441 (d): destroyed round " + down.round + " != " + removal.round);
  if (down.note !== FIGHT_OVER_NOTE) fail("pb441 (d): destroyed note is \"" + down.note + "\", expected \"" + FIGHT_OVER_NOTE + "\"");
  const beforeRemoval = rows[rows.findIndex((r) => r.round === removal.round) - 1];
  if (!beforeRemoval || Number(beforeRemoval.red) !== amount) {
    fail("pb441 (d): the round before removal left red at " + (beforeRemoval && beforeRemoval.red)
      + ", expected exactly one hit's worth (" + amount + ") so the next exchange spends it");
  }
  if (board.pieces.some((p) => p.id === red.id)) fail("pb441 (d): red still rides match.pieces after its removal");
  if (!board.pieces.some((p) => p.id === blue.id)) fail("pb441 (d): blue was removed too, but its strength never reached 0");
  // The removal round's own shot list must show red's last hit leaving 0.
  const removalRow = rows.find((r) => r.round === removal.round);
  const killingShot = removalRow.shots.find((s) => s.from === "blue");
  if (!killingShot || Number(killingShot.strength) !== 0) {
    fail("pb441 (d): the killing shot's strength field is " + (killingShot && killingShot.strength) + ", expected 0");
  }

  // E: the Log names the loss.
  const redLines = logLines(board, "red", removal.events, removal.round);
  const blueLines = logLines(board, "blue", removal.events, removal.round);
  const redText = redLines.map((line) => line.text).join(" | ");
  const blueText = blueLines.map((line) => line.text).join(" | ");
  if (!/lost a tank/.test(redText)) {
    fail("pb441 (e) log: the losing seat's log does not name the loss; read: " + redText);
  }
  if (!/an enemy unit was destroyed/.test(blueText)) {
    fail("pb441 (e) log: the winning seat's log does not name the enemy loss; read: " + blueText);
  }

  // F: silence after death.
  const afterRounds = [];
  for (let i = 0; i < 3; i += 1) {
    const tick = tickMatch(board);
    const shots = shotsOf(tick);
    const downs = destroyedOf(tick);
    afterRounds.push({ round: Number(board.round), shots: shots.length, downs: downs.length, blue: Number(blue.strength) });
    if (shots.length || downs.length) {
      fail("pb441 (f): round " + board.round + " after red's removal still carried " + shots.length
        + " shot(s) and " + downs.length + " destroyed event(s)");
    }
    if (Number(blue.strength) !== finalBlue) {
      fail("pb441 (f): the survivor's strength moved from " + finalBlue + " to " + blue.strength + " on a silent round");
    }
  }

  console.log("pb441 (a) contact: blue tank at " + cell.x + "," + cell.y + " (plain, terrain "
    + at.terrain + "), red tank at " + enemyCell.x + "," + enemyCell.y + "; no order, no path; round 1 fighting blue->"
    + red.id + " red->" + blue.id);
  console.log("pb441 (b)/(c): exchanges on rounds " + JSON.stringify(exchangeRounds) + " (combat.shotEveryRounds="
    + beat + "), each side hit for " + amount + " (matrix tank->tank); rows "
    + JSON.stringify(rows.map((r) => [r.round, r.blue, r.red])));
  console.log("pb441 (d): red spent its last " + amount + " at round " + removal.round + " (destroyed side=" + down.side
    + " kind=" + down.kind + " by=" + down.by + " note=\"" + down.note + "\"); blue survives at " + finalBlue);
  console.log("pb441 (e): red log \"" + redText + "\" | blue log \"" + blueText + "\"");
  console.log("pb441 (f): three quiet rounds after removal " + JSON.stringify(afterRounds));
}
