// PB-358: the hand-check's cell frame test. No browser, no match - the shipped fight is computed on
// the baked board (the grid a public host serves) and graded the way the live leg grades it.
//
//   node tests/e2e/combat-handcheck-cell.test.mjs
//
// Exits 1 on any case that does not behave as named. The mutant row is the one that matters: an
// instrument that puts the raw matrix cell back in place of the shipped fight reds A2/A3 by name.
//
// OPENCHQ_NO_EXTRACT is forced so the test describes one board on every host: a developer machine
// with the extract beside the checkout and the public host must grade the same cells.
process.env.OPENCHQ_NO_EXTRACT = "1";
const { damageFor } = await import("../../web/server/combat.mjs");
const { boardPayload, TERRAIN } = await import("../../web/server/board.mjs");
const { boardDigest, gradeFight, terrainAt } = await import("./combat-handcheck-cell.mjs");

const board = boardPayload();
if (board.source !== "bundled" || !Array.isArray(board.cells)) {
  throw new Error("PB-358 frame test wants the baked board (source=bundled); got " + board.source);
}
const WIDTH = Number(board.width) || 320;
const HEIGHT = Number(board.height) || 136;
const cellOf = (ids) => {
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (ids.includes(board.cells[y * WIDTH + x])) return { x, y, id: board.cells[y * WIDTH + x] };
    }
  }
  return null;
};
const CITY = cellOf([6]);
const MOUNTAIN = cellOf([10]);
const PLAIN = cellOf([8]);
for (const [name, cell] of [["city", CITY], ["mountain", MOUNTAIN], ["plain", PLAIN]]) {
  if (!cell) throw new Error("the baked board carries no " + name + " cell; the frame test cannot pin a cover class");
}

// The raw matrix cell the leg used to compare against: row 2 (tank) x column 3 (entrenched
// infantry), straight out of config - the number that is NOT the fight once cover applies.
const config = JSON.parse((await import("node:fs")).readFileSync(new URL("../../config/game.json", import.meta.url), "utf8"));
const RAW = Number(config.combat.measured.value.damageMatrix.rows["2"][3]);
const ATTACKER = "blue:tank:1";

const attackerAt = (cell, extra = {}) => ({
  id: ATTACKER, side: "blue", domain: "land", kind: "tank", x: cell.x, y: cell.y - 1,
  strength: 100, maxStrength: 100, facing: "s", fighting: "red:infantry:9", ...extra,
});
const defenderAt = (cell, extra = {}) => ({
  id: "red:infantry:9", side: "red", domain: "land", kind: "infantry", x: cell.x, y: cell.y,
  strength: 100, maxStrength: 100, entrenched: true, facing: null, fighting: null, ...extra,
});

let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed++;
  console.log((ok ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail));
}

// A. A city fight. The raw cell is 20; the ship is 13, and 13 is what the leg must compare against.
{
  const fight = damageFor(attackerAt(CITY), defenderAt(CITY));
  check("A1 raw matrix cell for tank vs entrenched infantry is 20", RAW === 20, { raw: RAW });
  check("A2 the shipped city fight is 13 of 20", fight.base === 20 && fight.covered === 13 && fight.amount === 13,
    { base: fight.base, covered: fight.covered, amount: fight.amount, terrain: TERRAIN[CITY.id] });
  const ships = gradeFight({ fight, observed: 13, rawCell: RAW });
  check("A3 a city fight that ships 13 is compared to 13", ships.ok === true && ships.shipped === 13
    && ships.rawCell === 20 && ships.cover && ships.cover.covered === 13, ships);
  const rawDelta = gradeFight({ fight, observed: 20, rawCell: RAW });
  check("A4 a raw-matrix delta of 20 is refused in the city", rawDelta.ok === false && rawDelta.shipped === 13
    && /RAW matrix cell/.test(rawDelta.note), rawDelta);
}

// B. No cover: the shipped fight IS the raw matrix cell, so the same comparison still passes and says
// "no cover" rather than pretending a modifier applied.
{
  const fight = damageFor(attackerAt(PLAIN), defenderAt(PLAIN));
  const graded = gradeFight({ fight, observed: RAW, rawCell: RAW });
  check("B1 a no-cover cell still compares to the raw matrix value", graded.ok === true
    && graded.shipped === RAW && graded.covered === RAW && graded.cover === null && graded.base === RAW,
    { shipped: graded.shipped, raw: RAW, terrain: TERRAIN[PLAIN.id], compared: graded.compared });
  const short = gradeFight({ fight, observed: 13, rawCell: RAW });
  check("B2 and a covered-looking delta is refused on open ground", short.ok === false && short.shipped === RAW, short.note);
}

// C. A second cover class: a mountain is 15 of 20, so "city" is not a special case in the instrument.
{
  const fight = damageFor(attackerAt(MOUNTAIN), defenderAt(MOUNTAIN));
  const graded = gradeFight({ fight, observed: 15, rawCell: RAW });
  check("C1 a mountain fight is compared to 15", graded.ok === true && graded.shipped === 15
    && graded.covered === 15, { shipped: graded.shipped, terrain: TERRAIN[MOUNTAIN.id] });
  check("C2 a raw 20 is refused on the mountain too", gradeFight({ fight, observed: RAW, rawCell: RAW }).ok === false,
    gradeFight({ fight, observed: RAW, rawCell: RAW }).note);
}

// D. The other shipped modifiers travel with it: a rear hit on a defender already fighting a third
// piece doubles the covered cell (13 -> 26). A leg that compared only the covered cell would accept
// 13 here and call a correct fight wrong.
{
  const fight = damageFor(attackerAt(CITY), defenderAt(CITY, { facing: "s", fighting: "red:infantry:7" }));
  check("D1 the rear hit ships 26 (2 x the covered 13)", fight.covered === 13 && fight.rear === true && fight.amount === 26,
    { covered: fight.covered, amount: fight.amount, rear: fight.rear, flank: fight.flank });
  const graded = gradeFight({ fight, observed: 26, rawCell: RAW });
  check("D2 a rear hit is compared to 26", graded.ok === true && graded.shipped === 26
    && graded.modifiers.rear === true, { shipped: graded.shipped, compared: graded.compared });
  check("D3 the covered cell alone is refused for a rear hit", gradeFight({ fight, observed: 13, rawCell: RAW }).ok === false,
    gradeFight({ fight, observed: 13, rawCell: RAW }).note);
}

// E. The board the leg names the cell off. The digest must tell two terrains apart, or the "instrument
// board is the board live serves" arm can never be red.
{
  const copy = board.cells.slice();
  const one = boardDigest(board.cells);
  const same = boardDigest(copy);
  copy[CITY.y * WIDTH + CITY.x] = 8;
  const changed = boardDigest(copy);
  check("E1 the digest of the same cells agrees", one !== null && one === same, { one, same });
  check("E2 one changed cell changes the digest", changed !== one, { one, changed });
  check("E3 an absent board has no digest", boardDigest(null) === null && boardDigest([]) === null, boardDigest(null));
}

// F. Terrain lookup: X wraps at the row edge (the board's own rule), Y does not, and a missing board
// answers null instead of silently naming open ground.
{
  check("F1 x=-1 is the last column", terrainAt(board.cells, -1, CITY.y) === board.cells[CITY.y * WIDTH + (WIDTH - 1)],
    { wrapped: terrainAt(board.cells, -1, CITY.y) });
  check("F2 the fight cell names its own terrain", terrainAt(board.cells, CITY.x, CITY.y) === CITY.id, CITY);
  check("F3 off the bottom edge is unnamed", terrainAt(board.cells, CITY.x, HEIGHT) === null, terrainAt(board.cells, CITY.x, HEIGHT));
  check("F4 no board is unnamed, not open ground", terrainAt(null, CITY.x, CITY.y) === null, terrainAt(null, CITY.x, CITY.y));
}

console.log("\nhand-check cell frames: " + (failed ? failed + " failed" : "all pass"));
process.exit(failed ? 1 : 0);
