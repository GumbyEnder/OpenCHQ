// PB-906 — entrenchment TICK-path guard (Manual p.9, p.21-23: an infantry entrenches on arrival;
// armor does not entrench).
//
// VERIFY-FIRST (the card's rule): the ORDER path of entrenchment — entrench() in move.mjs, where
// infantry digs, a tank is refused "Only infantry can entrench.", a move order clears the state —
// is combat_depth.mjs's and combat_rules.mjs AC7's. The terrain cost / crawl-pace rows are
// t016_terrain's, the per-step cost row is pb615/pb696/pb877's, the metered walk is pb670/pb675's,
// and boarding/disembarking is transports/pb873/pb346/pb625/pb202's. What NONE of those pins is the
// per-round TICK path — tickEntrench in combat.mjs — and specifically its exclusions and its
// stillness requirement. That is the unguarded ground this node grades; the survey that found it is
// in the PB-906 report.
//
// The arms call tickEntrench DIRECTLY (unit level, no full match, no server), so they grade the
// tick's own logic instead of re-running the server that combat_rules already runs. Each arm names
// the contract it pins, and the mutation battery kills each one by name:
//
//   p906-infantry-digs     a still infantry on dig-in ground entrenches after entrenchRounds rounds
//   p906-armor-never-digs  armor never digs in, however long it stands on dig-in ground
//   p906-moving-resets     a piece with a live route has its dig counter reset every round
//   p906-fighting-resets   a piece in combat does not accumulate dig-in rounds
//
// The board is the real served board: the cell is FOUND by scanning for a terrain that carries the
// dig-in bit (DS:0x1996 bit 0x20, via config's digIn list) rather than trusting a remembered
// coordinate — the same discipline move_massed uses, so the guard follows the extract on this host.

import { boardPayload, CELL_W, CELL_H } from "../../server/board.mjs";
import { tickEntrench } from "../../server/combat.mjs";
import { combatRules, digInIds, terrainRowId } from "../../server/rules.mjs";

export const name = "pb906_entrench_tick_guards";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

// The served board's first dig-in terrain cell, found by scanning. terrainIdAt reads the same grid
// (cells[y * CELL_W + x]), so a cell found here is a cell tickEntrench will read as dig-in ground.
function findDigInCell() {
  const board = boardPayload();
  const cells = board && board.cells;
  must(
    cells && cells.length === CELL_W * CELL_H,
    "(p906-board) the served board must carry a full 320x136 cell grid for the tick guard to grade",
  );
  const dug = digInIds();
  for (let y = 0; y < CELL_H; y += 1) {
    for (let x = 0; x < CELL_W; x += 1) {
      const raw = cells[y * CELL_W + x];
      if (raw !== null && raw !== undefined && dug.has(Number(terrainRowId(raw)))) {
        return { x, y, terrain: Number(raw) };
      }
    }
  }
  must(false, "(p906-board) the served board carries no dig-in terrain cell to grade on");
  return null;
}

function unit(id, side, kind, x, y, extra = {}) {
  return {
    id,
    side,
    domain: "land",
    kind,
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    meter: 80,
    ...extra,
  };
}

function matchOf(pieces) {
  return {
    era: "1986",
    round: 1,
    clock: "running",
    pieces,
    sites: [],
    capitals: {},
    sides: { blue: {}, red: {} },
    airRng: { state: 10359 },
    foughtRound: -1,
    over: false,
    winner: null,
  };
}

export async function run() {
  const rounds = Math.max(1, Number(combatRules().entrenchRounds) || 0);
  const cell = findDigInCell();

  // p906-infantry-digs — the positive baseline. A still infantry on dig-in ground entrenches after
  // entrenchRounds still rounds. Without this arm the three negative arms would pass vacuously, and
  // the counter-never-advances mutant would have nothing to die to.
  {
    const foot = unit("blue:f", "blue", "infantry", cell.x, cell.y);
    const match = matchOf([foot]);
    for (let r = 1; r <= rounds; r += 1) {
      match.round = r;
      tickEntrench(match);
    }
    must(
      foot.entrenched === true,
      "(p906-infantry-digs) an idle infantry on dig-in ground must entrench after " +
        rounds +
        " still rounds",
    );
  }

  // p906-armor-never-digs — armor never digs in, even standing still on dig-in ground for longer
  // than the window. The tick's kind exclusion is the only thing between a tank and the dug-in flag.
  {
    const tank = unit("blue:t", "blue", "tank", cell.x, cell.y);
    const match = matchOf([tank]);
    for (let r = 1; r <= rounds + 1; r += 1) {
      match.round = r;
      tickEntrench(match);
    }
    must(
      tank.entrenched !== true,
      "(p906-armor-never-digs) armor must never dig in, however long it stands on dig-in ground",
    );
  }

  // p906-moving-resets — entrenchment is earned by standing still. A piece with a live route has
  // its dig counter reset every round, so it can never reach the window.
  {
    const foot = unit("blue:f", "blue", "infantry", cell.x, cell.y, {
      path: [{ x: cell.x + 1, y: cell.y }],
    });
    const match = matchOf([foot]);
    for (let r = 1; r <= rounds + 1; r += 1) {
      match.round = r;
      tickEntrench(match);
    }
    must(
      foot.stillRounds === 0,
      "(p906-moving-resets) a piece with a live route must have its dig counter reset every round",
    );
    must(
      foot.entrenched !== true,
      "(p906-moving-resets) a moving piece must never entrench",
    );
  }

  // p906-fighting-resets — a piece in combat does not accumulate dig-in rounds. Digging in is for a
  // unit that has neither moved nor fought.
  {
    const foot = unit("blue:f", "blue", "infantry", cell.x, cell.y, { fighting: "red:foe" });
    const match = matchOf([foot]);
    for (let r = 1; r <= rounds + 1; r += 1) {
      match.round = r;
      tickEntrench(match);
    }
    must(
      foot.stillRounds === 0,
      "(p906-fighting-resets) a piece in combat must not accumulate dig-in rounds",
    );
    must(
      foot.entrenched !== true,
      "(p906-fighting-resets) a piece in combat must never entrench",
    );
  }
}
