// PB-873: the marine assault - a transport ordered onto a held coast cell, and the two answers
// the product gives it. Tests-only; no product byte moves.
//
// WHAT THE MANUAL SAYS (p.9 "Marine Assaults")
//   a tank army at sea (a transport) ordered atop the southernmost red infantry in India attacks
//   from the sea: "The tank, although it can still defeat the infantry, takes heavy losses", and
//   the tank background turns white when it reaches the coast. p.13: transports are fragile
//   facing subs; p.42: one sub can sink a dozen transports.
//
// WHAT THE PRODUCT DOES, MEASURED ON THIS TREE (probe 2026-12-21, non-city coast / ocean pair)
//   The walker refuses to let a tank complete-as-engage on enemy INFANTRY (move.mjs intoInfantry
//   gate), so a cargo tank ordered onto a garrison OVERUNS it from the sea: one matrix exchange
//   per shotEveryRounds (9 out on row 6, 25 in on row 1), overrun_hold between beats, and the
//   tank dies on the fourth exchange - the garrison ends at 64. A cargo tank ordered onto a TANK
//   garrison has no overrun arm, so it completes as ENGAGE and dies on the first exchange like
//   any cargo. The kill lands the cargo: when the overrun removes the garrison the tank steps
//   into the empty cell, syncTransport clears the flag, and the landed event names the kind.
//
// VERIFY-FIRST (what is already pinned, cited not repeated)
//   pb608_land_damage: the cargo ROW cells at range (18 unmodified, the kind gate, the integer
//     halve) and the cargo flank/rear (14 -> 21 -> 28). NOT pinned there: the d^2=1 assault
//     exchange, the tank cargo's row-6 fold, the return fire against cargo, the overrun seam,
//     the landing transition.
//   pb202_transport_fight / pb616_cargo_shore: cargo is a shooter and its shore numbers.
//     pb609_kind_map: which kinds board (infantry -> 5, tank -> 6; nothing else). pb613: the
//     exchange bill. pb625_placement_transport: boarding placement. pb668_escort_release: the
//     escort release. pb865 (pending branch, not in this tree): the disembark lifecycle afloat;
//     transports.mjs pins boarding and caught-at-sea, and nothing in this tree walks a piece
//     back ashore, so the landing transition is graded here.
//
// UNVERIFIED: the size of the manual's "heavy losses" (p.9). The product answers a solo marine
//   assault two ways and both are pinned below - the combat path loses the cargo WHOLE on the
//   first exchange (combat.mjs's cargo rule), and the overrun path bills 25 per exchange until
//   the tank dies on the fourth exchange with the garrison at 64 - but neither reproduces "can
//   still defeat the infantry", so which figures the original used for an assault from the sea
//   needs a Ghidra read of the cargo damage path (FUN_194c_03ba's target branch) or a DOSBox leg.
//
// UNVERIFIED: whether the manual's single tank ever fights alone. A multi-transport assault, or
//   an assault on a weakened garrison, is the only reading in which "defeats the infantry, takes
//   heavy losses" matches the product's numbers; the weakened-garrison landing arm below is the
//   product's answer to it, and the full-garrison cadence is pinned as measured, not as hoped.
//
// Arms: the cargo rows and the fold / the infantry cargo's first exchange / the tank cargo's
//   held overrun / the solo-tank cadence to death / the kill that lands / the non-infantry
//   garrison / the entrenched column / the empty-coast baseline.
import { CELL_W, boardPayload } from "../../server/board.mjs";
import { baseDamageFor, damageFor, resolve } from "../../server/combat.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb873_marine_assault";

const must = (ok, message) => {
  if (!ok) throw new Error("pb873: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb873: " + message + ": " + a + " !== " + b);
};

const cfg = combatRules();

const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: "land", kind, x, y,
  path: [], pace: 1, facing: null, fighting: null, shots: 0,
  strength: 100, maxStrength: 100, ...extra,
});
// The cargo hull: a land kind that boarded, exactly what the walker stamps (transport=true).
const cargo = (id, side, kind, x, y, extra = {}) => piece(id, side, kind, x, y, { transport: true, ...extra });
const foot = (id, side, x, y, extra = {}) => piece(id, side, "infantry", x, y, extra);

// The coast: a land cell that is no city, no mountain, no wasteland - the cover, militia and
// attrition tables stay out of the assault arithmetic - with water beside it. Scanned from the
// shipped extract like pb608's cells, never imagined.
function findCoast(cells) {
  const bad = new Set([4, 5, 6, 10]);
  for (let y = 1; y < 135; y++) {
    for (let x = 0; x < CELL_W - 1; x++) {
      const here = cells[y * CELL_W + x];
      const next = cells[y * CELL_W + x + 1];
      if (here >= 7 && !bad.has(here) && next <= 2) return { land: { x, y }, water: { x: x + 1, y } };
    }
  }
  return null;
}

const match = (pieces, round = 1) => {
  const m = openMatch("1986", []);
  m.clock = "running";
  m.round = round;
  m.pieces = pieces;
  return m;
};
const shotsAt = (events, from, to) =>
  events.filter((e) => e.type === "shot" && e.pieceId === from && e.target === to);
const ofType = (events, type) => events.filter((e) => e.type === type);

export async function run() {
  const cells = (() => {
    try {
      return boardPayload().cells || null;
    } catch {
      return null;
    }
  })();
  must(cells && cells.length > CELL_W * 8, "the extract serves no board cells: this pin needs the shipped board");
  const coast = findCoast(cells);
  must(coast, "the board has no non-city land cell with water beside it for the assault");
  const { land, water } = coast;

  // ---- the cargo rows and the fold (AC1: which cargo kinds assault, and what each side deals) --
  // The sea cargo rows at the values 0x18f0 holds, read directly: row 5 (infantry cargo) is
  // 18/16/14 against the land columns, row 6 (tank cargo) is 9/8/7. pb608 pins row 5's range
  // cells and flank; the tank cargo's row and the return fire against cargo are graded here.
  eq(baseDamageFor(5, foot("r:a", "red", land.x, land.y)), 18, "cargo infantry reads the sea row: 18 against infantry");
  eq(baseDamageFor(5, piece("r:b", "red", "tank", land.x, land.y)), 16, "cargo infantry reads the sea row: 16 against a tank");
  eq(baseDamageFor(5, foot("r:c", "red", land.x, land.y, { entrenched: true })), 14,
    "cargo infantry reads the sea row: 14 against the entrenched column");
  eq(baseDamageFor(6, foot("r:d", "red", land.x, land.y)), 9, "cargo tank reads row 6: 9 against infantry");
  eq(baseDamageFor(6, piece("r:e", "red", "tank", land.x, land.y)), 8, "cargo tank reads row 6: 8 against a tank");
  eq(baseDamageFor(6, foot("r:f", "red", land.x, land.y, { entrenched: true })), 7,
    "cargo tank reads row 6: 7 against the entrenched column");
  eq(baseDamageFor(1, cargo("r:g", "red", "infantry", water.x, water.y)), 25,
    "infantry's return fire against cargo is 25: the cargo hull never lowers the land rows");
  eq(baseDamageFor(2, cargo("r:h", "red", "tank", water.x, water.y)), 25,
    "a tank's return fire against cargo is 25 too");
  // The fold, end to end: a tank cargo's damageFor reads row 6, not its land kind's row.
  eq(damageFor(cargo("b:fold", "blue", "tank", water.x, water.y),
    foot("r:fold", "red", land.x, land.y), cfg).amount,
    9, "the tank cargo's fold reads row 6 end to end: 9, not its land row's 26");

  // ---- a1: the infantry cargo's first exchange from the sea (AC1/AC2) --------------------------
  {
    const m = match([cargo("b:boat", "blue", "infantry", water.x, water.y),
      foot("r:foot", "red", land.x, land.y)]);
    const order = issueOrder(m, "blue", "b:boat", land.x, land.y);
    must(order.ok, "the cargo order onto the held coast cell is accepted");
    const ev = advance(m);
    must(ofType(ev, "engage").some((e) => e.pieceId === "b:boat" && e.target === "r:foot"),
      "cargo ordered onto a held coast cell engages from the sea");
    const boat = m.pieces.find((p) => p.id === "b:boat");
    must(boat.transport === true && boat.x === water.x && boat.y === water.y,
      "the engaging cargo has not landed: it is still a transport in the water");
    eq(boat.path, [], "the engage clears the path");
    const cev = resolve(m);
    const out = shotsAt(cev, "b:boat", "r:foot");
    must(out.length === 1, "the cargo fires exactly one shot at the garrison");
    eq(out[0].amount, 18, "the cargo's shot reads 18, its sea row");
    const back = shotsAt(cev, "r:foot", "b:boat");
    must(back.length === 1, "the garrison returns fire against the cargo");
    eq(back[0].amount, 100, "the return fire reads the full strength against cargo: 100, the cargo rule");
    must(ofType(cev, "destroyed").some((e) => e.pieceId === "b:boat"),
      "the cargo is destroyed on the first exchange");
    eq(m.pieces.find((p) => p.id === "r:foot").strength, 82,
      "the garrison took 18 and stands at 82");
    must(!ofType(ev.concat(cev), "landed").length && !ofType(ev.concat(cev), "embarked").length,
      "an assault that does not kill does not land the cargo");
  }

  // ---- a2: the tank cargo's held overrun, first exchange (AC1/AC2 + the seam) ------------------
  {
    const m = match([cargo("b:tank", "blue", "tank", water.x, water.y),
      foot("r:foot", "red", land.x, land.y)]);
    const order = issueOrder(m, "blue", "b:tank", land.x, land.y);
    must(order.ok, "the cargo tank's order onto the garrison is accepted");
    m.round = 1;
    const ev = advance(m);
    const out = shotsAt(ev, "b:tank", "r:foot");
    must(out.length === 1, "the overrun's first exchange reads the cargo row both ways: 9 dealt");
    eq(out[0].amount, 9, "the cargo tank deals 9, row 6 against infantry");
    const back = shotsAt(ev, "r:foot", "b:tank");
    must(back.length === 1, "the garrison returns fire inside the overrun");
    eq(back[0].amount, 25, "the garrison deals 25 against the cargo hull");
    must(ofType(ev, "overrun_hold").some((e) => e.pieceId === "b:tank"),
      "the held overrun reports a hold and keeps the order");
    const tank = m.pieces.find((p) => p.id === "b:tank");
    must(tank.transport === true && tank.x === water.x && tank.y === water.y,
      "the held cargo tank is still a transport in the water");
    must(tank.path.length > 0, "the held tank keeps its order and presses again next round");
    eq(tank.strength, 75, "the tank took 25 and stands at 75");
    eq(m.pieces.find((p) => p.id === "r:foot").strength, 91, "the garrison took 9 and stands at 91");
    const cev = resolve(m);
    must(!ofType(cev, "shot").length,
      "the overrun consumes the pair's beat: resolve fires no second shot");
  }

  // ---- a3: the solo tank's cadence to death (AC2's size, pinned as measured) -------------------
  {
    const m = match([cargo("b:tank", "blue", "tank", water.x, water.y),
      foot("r:foot", "red", land.x, land.y)]);
    const order = issueOrder(m, "blue", "b:tank", land.x, land.y);
    must(order.ok, "the solo tank's order is accepted");
    const rounds = [];
    let deathRound = null;
    let landedAny = false;
    let lastExchangeFires = false;
    for (let r = 1; r <= 8; r++) {
      m.round = r;
      const ev = advance(m);
      const cev = resolve(m);
      must(!ofType(cev, "shot").length,
        "the overrun consumes the pair's beat every round: resolve fires no second shot");
      landedAny = landedAny || ofType(ev.concat(cev), "landed").length > 0;
      const dead = ofType(ev, "destroyed").find((e) => e.pieceId === "b:tank");
      if (ofType(ev, "shot").some((e) => e.pieceId === "b:tank" && e.target === "r:foot")) {
        rounds.push(r);
        if (dead) {
          deathRound = r;
          lastExchangeFires = true; // the dying tank's own shot is in this round's events
          eq(dead.note, "Overrun. The tank was lost.", "the tank dies to the overrun, named as such");
        }
      }
      if (dead) break;
    }
    eq(rounds, [1, 3, 5, 7], "the solo cargo tank exchanges on rounds 1, 3, 5 and 7, every other round");
    must(lastExchangeFires, "the dying tank's last exchange still fires before it dies");
    eq(deathRound, 7, "the solo tank dies on the fourth exchange, round 7");
    eq(m.pieces.find((p) => p.id === "r:foot")?.strength, 64,
      "the garrison ends the duel at 64: the manual's 'can still defeat' is not this product's solo answer");
    must(!landedAny, "the cargo never lands: it dies at sea still a transport");
  }

  // ---- a4: the kill lands the cargo (AC3) -------------------------------------------------------
  {
    const m = match([cargo("b:tank", "blue", "tank", water.x, water.y),
      foot("r:foot", "red", land.x, land.y, { strength: 9 })]);
    const order = issueOrder(m, "blue", "b:tank", land.x, land.y);
    must(order.ok, "the weakened-garrison order is accepted");
    m.round = 1;
    const ev = advance(m);
    must(shotsAt(ev, "b:tank", "r:foot").length === 1 && shotsAt(ev, "r:foot", "b:tank").length === 1,
      "the killing exchange reads both directions");
    must(ofType(ev, "destroyed").some((e) => e.pieceId === "r:foot" && e.note === "Overrun."),
      "the weakened garrison is overrun and removed");
    const landed = ofType(ev, "landed");
    must(landed.length === 1, "the kill lands the cargo: one landed event for the assault");
    eq(landed[0].kind, "tank", "the landed event names the cargo kind that went ashore: the tank");
    const tank = m.pieces.find((p) => p.id === "b:tank");
    must(tank && tank.transport === false && tank.x === land.x && tank.y === land.y,
      "the landed tank is a land unit again on the coast cell");
    eq(tank.kind, "tank", "the landed cargo keeps its kind");
    eq(tank.domain, "land", "the landed cargo keeps the land domain");
    eq(tank.strength, 75, "the landed tank took the exchange's 25 on the way ashore");
    eq(tank.path, [], "the landing consumes the order");
    const cev = resolve(m);
    must(!ofType(cev, "shot").length, "the killing exchange consumed the beat: resolve adds nothing");
  }

  // ---- a5: no overrun without infantry (AC1's boundary) -----------------------------------------
  {
    const m = match([cargo("b:boat", "blue", "infantry", water.x, water.y),
      piece("r:tank", "red", "tank", land.x, land.y)]);
    issueOrder(m, "blue", "b:boat", land.x, land.y);
    m.round = 1;
    const ev = advance(m);
    must(ofType(ev, "engage").some((e) => e.pieceId === "b:boat"),
      "a tank garrison takes the combat path: the cargo completes as engage, no overrun");
    must(!ofType(ev, "overrun_hold").length && !ofType(ev, "overrun").length,
      "no overrun event exists against a tank garrison");
    const cev = resolve(m);
    const out = shotsAt(cev, "b:boat", "r:tank");
    must(out.length === 1, "the cargo infantry fires at the tank garrison");
    eq(out[0].amount, 16, "the cargo infantry's shot reads 16 against the tank");
    eq(shotsAt(cev, "r:tank", "b:boat")[0].amount, 100, "the tank's return fire reads 100 against cargo");
    must(ofType(cev, "destroyed").some((e) => e.pieceId === "b:boat"),
      "the cargo infantry dies on the first exchange");
    eq(m.pieces.find((p) => p.id === "r:tank").strength, 84, "the tank garrison stands at 84");
    must(!ofType(ev.concat(cev), "landed").length, "no cargo lands from an assault that kills nothing");
  }
  {
    const m = match([cargo("b:tank", "blue", "tank", water.x, water.y),
      piece("r:tank", "red", "tank", land.x, land.y)]);
    issueOrder(m, "blue", "b:tank", land.x, land.y);
    m.round = 1;
    const ev = advance(m);
    must(ofType(ev, "engage").some((e) => e.pieceId === "b:tank"),
      "a cargo tank ordered onto a tank garrison completes as engage, not overrun");
    const cev = resolve(m);
    eq(shotsAt(cev, "b:tank", "r:tank")[0].amount, 8, "the cargo tank deals 8 against the tank garrison");
    eq(shotsAt(cev, "r:tank", "b:tank")[0].amount, 100, "the tank garrison's return fire reads 100 against cargo");
    must(ofType(cev, "destroyed").some((e) => e.pieceId === "b:tank"),
      "the cargo tank dies on the first exchange");
    eq(m.pieces.find((p) => p.id === "r:tank").strength, 92, "the tank garrison stands at 92");
  }

  // ---- a6: the entrenched column reads 14, and the return fire is still 25 (AC1) ----------------
  {
    const m = match([cargo("b:boat", "blue", "infantry", water.x, water.y),
      foot("r:foot", "red", land.x, land.y, { entrenched: true, dugRound: 0 })]);
    issueOrder(m, "blue", "b:boat", land.x, land.y);
    m.round = 1;
    const ev = advance(m);
    must(ofType(ev, "engage").some((e) => e.pieceId === "b:boat"),
      "an entrenched garrison takes the combat path like any infantry");
    const cev = resolve(m);
    eq(shotsAt(cev, "b:boat", "r:foot")[0].amount, 14,
      "the entrenched column reads 14 for the cargo infantry, the same cell row 5 carries");
    eq(shotsAt(cev, "r:foot", "b:boat")[0].amount, 100,
      "the entrenched garrison's return fire is still 100 against cargo: entrenchment does not soften it");
    must(ofType(cev, "destroyed").some((e) => e.pieceId === "b:boat"),
      "the cargo dies against the entrenched garrison");
    eq(m.pieces.find((p) => p.id === "r:foot").strength, 86, "the entrenched garrison stands at 86");
  }

  // ---- a7: the empty-coast baseline (AC3's landing transition, without the fight) ---------------
  // pb865's pending branch owns the full disembark lifecycle afloat; transports.mjs pins
  // boarding. This arm is the assault card's baseline: the same transition the kill in a4 uses.
  {
    const m = match([cargo("b:boat", "blue", "infantry", water.x, water.y)]);
    const order = issueOrder(m, "blue", "b:boat", land.x, land.y);
    must(order.ok, "the empty-coast order is accepted");
    m.round = 1;
    const ev = advance(m);
    const landed = ofType(ev, "landed");
    must(landed.length === 1, "an empty coast still lands the cargo: the baseline the assault's kill rides");
    const boat = m.pieces.find((p) => p.id === "b:boat");
    must(boat.transport === false && boat.x === land.x && boat.y === land.y,
      "the landed baseline clears the flag on the coast cell");
  }
}