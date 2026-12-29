// pb1052_lake_tank_attrition — PB-1052: the STRENGTH CHANGE of a TANK on the one-cell inland lake
// at (78,41), characterized as the code does it at base 3368367. The card's arm (b) — "its strength
// change and transport flag while on the lake" — has two halves. The transport-flag half (a tank on
// a lake is never cargo) is owned in-tree by pb480_lake_pace.mjs arm (b) (teeth: its battery M-3 —
// at PB-1052 ship time that mutant reddened arm (a)'s rounds check first and the battery row scored
// "red without the arm" (#20176, PM #20242); PB-1057 moved pb480's parked-tank flag check ahead of
// the crossing block, and M-3 now reddens (b) with (b)'s own label — battery 5/5 at the PB-1057
// tip), cited not re-owned. The STRENGTH-CHANGE half is the dark seam this pin closes: pb813_arrival_moving
// arm (b) and pb676_attrition grade the lake drain with the probe kind defaulting to INFANTRY,
// pb230_nuke_strike grades a tank on WASTELAND (rate 1, no floor, the destroy branch — a nuke pin
// whose tank pieces are incidental), and NO pin at base seats a tank on a LAKE cell and reads its
// strength. The darkness probe (probe-facts.stdout + the seam measurement under the tank-skip
// mutant, /mnt/nas/host-ops/openchq/pb1052/) confirms the seam: a tank-skip at move.mjs:1050
// reddens this pin's arm B and pb230's wasteland tanks, and nothing else — the lake instance is dark.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; lake crossing open, not confirmed from the exe"
// rendered token-free per the standing rule (PM ruling #19893): the ledger scan
// (tools/pb719-ledger.py:300, the two scanner tokens over web/test/**) must stay at the counted
// hits, so neither token appears in this file or its battery.
//
// AC1 CENSUS — lake classification and the tank-on-lake seam at base 3368367 (every file:line read
// at this base; the probe evidence is /mnt/nas/host-ops/openchq/pb1052/probe-facts.stdout):
//   TERRAIN      board.mjs TERRAIN[3] = "lake" (board.mjs:16-31). The one-cell landlocked lake is
//     (78,41) (PB-476/PB-480 anchor). Board row 41 measured: (76,41)=8 (77,41)=8 (78,41)=3
//     (79,41)=8 (80,41)=8 (81,41)=8 — TERRAIN[8]="plain", rate 0, so the lake is a single
//     plain-surrounded cell and a crossing pays exactly one lake drain.
//   PACE         rules.mjs landPace: "lake" is in neither crawlPace.transport (config
//     terrain.crawlPace.transport = ["ocean"], PB-480 dropped lake) nor crawlPace.beats, so a lake
//     cell is plain 1 beat (pb480 arm a; config/game.json terrain.crawlPace).
//   STEP PRICE   the two tables disagree at the lake (PB-714's subject): the route byte
//     DS:0x011C[3]=0 (rules.mjs pathCostFor — the walker ROUTES through) vs the step price
//     DS:0x1976[3]=20 (rules.mjs stepCostFor, PB-696 painted-byte fold). pb714_lake_price grades
//     both (PB714-table / PB714-debit / PB714-gate).
//   STRENGTH     combat.attritionPerRound.lake = 0.5/round (config/game.json; the D-024 stand-in —
//     the exe charges 3/PASS, 0x1996 row 3, floor 0x14=20; pb813 PRINTS the gap under the named
//     token PB813-LAKE-RATE and D-017 owns the pass->round conversion). The drain is move.mjs
//     attritionStep:1040-1113; the ONLY kind gate is :1050 `if (!piece || isAircraft(piece))
//     continue;`, so a tank pays the lake rate exactly as infantry does (kind-blind except aircraft;
//     the exe's routine reads the kind code 0x906&0xf and gates bVar1<7, PB-676 header — whether the
//     exe spares a tank on a lake is not confirmed from the exe, DOSBox owed).
//   ROUTE-VS-BOARD  move.mjs isWater: WATER_MAX_ID=2, lake id 3 is NOT water, so a land unit ROUTES
//     through the lake on foot and never boards there (pb480 arms a/b; MOVEMENT.md PB-536 verdict:
//     the manual p.21 "lake = Full Sea, cross by transport" loses to the exe). Boarding is the OCEAN
//     door (transports.mjs:156+; pb480 arm c; pb625_placement_transport), not the lake door.
//   SIBLINGS     pb480_lake_pace (a route/rounds/pace, b never-cargo, c ocean control),
//     pb714_lake_price (table/debit/gate), pb813_arrival_moving (arrival word + infantry standing
//     drain), pb676_attrition (drain set + floor, infantry probes), pb230_nuke_strike (tank on
//     WASTELAND), pb1022_parked_aircraft_terrain_attrition (aircraft exemption + infantry land
//     contrast), t016_terrain (per-pass table tag), measured_combat (damage matrix), pb443_unitpath
//     (tank tip SHAPE only — "not the number, which attrition owns"). All present at base on both
//     remotes (batch-1013-1023 = 3368367); sibling branches pb480-lake / pb714-lake /
//     pb813-arrival-moving / pb676-attrition / pb443-unitpath on nas+origin (ls-remote, this census).
//   DARK SEAM   the tank-on-LAKE strength instance. pb813/pb676 seat infantry; pb230 seats a tank on
//     wasteland (nuke context, rate 1, no floor); pb480/pb714 never read strength on the lake. No pin
//     at base seats a tank on a lake cell and reads its strength. That is the arm this pin adds.
//   DARKNESS    probe-facts.stdout (board cells; crossing tank = exactly 1 lake drain at 0.5 -> 99.5;
//     parked tank = 5 drains 100 -> 97.5; infantry contrast pays the same) and the seam measurement
//     under the tank-skip mutant: the mutant reddens this pin's arm B and pb230's wasteland tanks;
//     pb480/pb714/pb813/pb676/pb1022 stay green (they grade infantry, or no strength, on the lake).
//
// Arms (the pin collects failures, so the red set is exact; pb1022/pb1051's pattern):
//   B  the tank's strength change on the lake, two readings — the card's arm (b), strength half.
//      B-i crossing: a tank ordered across the lake at (78,41), pb480's exact order (77,41)->(80,41),
//      3 rounds, pays exactly ONE lake drain (the round it stands on the lake cell), the event names
//      terrain "lake" and amount = the configured lake rate, final strength = max - rate, and it
//      reaches (80,41) never destroyed. B-ii parked: a tank seated on (78,41) pays the lake drain
//      EVERY round (ROUNDS rounds, 100 -> max - ROUNDS*rate), each event naming terrain "lake" and
//      amount = the configured rate, never destroyed. The transport-flag half of card arm (b) is
//      pb480 arm (b)'s and the lake floor is pb813/pb676's; both are cited, not re-owned.
//
// Harness note: a PURE pin — no requiresCtx, run() takes no ctx (the rates come from combatRules(),
// the same accessor the server reads). It goes ONE_OK on both harness generations and its facts are
// root-invariant (the bundled board and the extract give the same lake cell, the same drain count and
// the same strengths — measured both ways). The in-suite leg (OPENCHQ_NODES_ONLY) uses run.mjs's full
// ctx and its suite config, which copies the shipped combat keys verbatim (ensureSuiteConfig), so both
// legs grade the same rate; every expectation is computed from the runtime rules anyway.
//
// Mutants: web/test/mutants/pb1052_lake_tank_attrition_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1052_lake_tank_attrition.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1052_lake_tank_attrition.mjs node web/test/run.mjs

import { CELL_W, boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder, attritionStep } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb1052_lake_tank_attrition";

const LABEL = "remake characterization; lake crossing open, not confirmed from the exe";
const LAKE = { x: 78, y: 41 }; // the one-cell landlocked lake PB-476/PB-480 anchor on
const ROUNDS = 5;

const failures = [];
function armFail(arm, message) { failures.push(arm + ": " + message); }
function must(arm, ok, message) { if (!ok) armFail(arm, message); }

// pb480/pb813's probe shape: a synthetic-id land piece on the real board, strength 100, meter 80.
function tank(id, x, y) {
  return {
    id, side: "blue", domain: "land", kind: "tank", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, meter: 80,
  };
}

export async function run() {
  const rules = combatRules();
  const max = Number(rules.maxStrength);
  const rate = Number((rules.attritionPerRound || {}).lake || 0);
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error("(boot) combat.maxStrength is not a positive integer: " + JSON.stringify(max));
  }
  if (!(rate > 0)) {
    throw new Error("(boot) combat.attritionPerRound.lake is not positive, so the arm proves nothing: " + rate);
  }

  const board = boardPayload();
  must("B", Array.isArray(board.cells), "the map extract is missing, so (78,41) cannot be read");
  const cellAt = (x, y) => Number(board.cells[y * CELL_W + ((x % CELL_W) + CELL_W) % CELL_W]);
  must("B", cellAt(LAKE.x, LAKE.y) === 3,
    `(78,41) is terrain ${cellAt(LAKE.x, LAKE.y)}, not class 3 lake`);

  // ---- B-i crossing: the card's arm (a) order, graded for strength (pb480 grades route/rounds) ----
  const m = openMatch("1986", []);
  m.clock = "running";
  const t = tank("blue:t", LAKE.x - 1, LAKE.y);
  m.pieces = [t];
  const order = issueOrder(m, "blue", t.id, LAKE.x + 2, LAKE.y);
  must("B", !order.error, "the tank was refused a plain-ground order over the lake: " + (order.error || ""));
  let drains = 0;
  let dead = 0;
  for (let r = 1; r <= 4 && t.path.length > 0; r += 1) {
    m.round = r;
    advance(m);
    const ev = attritionStep(m);
    drains += ev.filter((e) => e.type === "attrition" && e.pieceId === t.id && e.terrain === "lake").length;
    dead += ev.filter((e) => e.type === "destroyed" && e.pieceId === t.id).length;
  }
  must("B", drains === 1,
    `the crossing tank paid ${drains} lake drains, not exactly 1 (the round it stands on the lake cell)`);
  must("B", dead === 0, "the crossing tank was destroyed by lake attrition");
  must("B", Number(t.strength) === max - rate,
    `the crossing tank's strength is ${t.strength}, not max - rate = ${max - rate}`);
  must("B", t.x === LAKE.x + 2 && t.y === LAKE.y,
    `the crossing tank stopped at (${t.x},${t.y}), not (${LAKE.x + 2},${LAKE.y})`);

  // ---- B-ii parked: the standing charge, every round, the pb813 sitter shape at tank kind ----
  const p = openMatch("1986", []);
  p.clock = "running";
  const s = tank("blue:s", LAKE.x, LAKE.y);
  p.pieces = [s];
  let pd = 0;
  let pdead = 0;
  for (let r = 1; r <= ROUNDS; r += 1) {
    p.round = r;
    advance(p);
    const ev = attritionStep(p);
    pd += ev.filter((e) => e.type === "attrition" && e.pieceId === s.id && e.terrain === "lake").length;
    pdead += ev.filter((e) => e.type === "destroyed" && e.pieceId === s.id).length;
  }
  must("B", pd === ROUNDS,
    `the parked tank paid ${pd} lake drains in ${ROUNDS} rounds, not ${ROUNDS} (a standing charge, not a one-off)`);
  must("B", pdead === 0, "the parked tank was destroyed by lake attrition");
  must("B", Number(s.strength) === max - ROUNDS * rate,
    `the parked tank's strength is ${s.strength}, not max - ${ROUNDS}*rate = ${max - ROUNDS * rate}`);

  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
  console.log(
    `pb1052 B crossing (77,41)->(80,41): exactly 1 lake drain, strength ${max} -> ${max - rate}; ` +
    `parked (78,41): ${ROUNDS} standing drains, strength ${max} -> ${max - ROUNDS * rate}; ` +
    `the tank pays the lake rate kind-blind (only aircraft are exempt at move.mjs:1050) - ${LABEL}`,
  );
  console.log("PB1052_LAKE_TANK_ATTRITION_OK rate=" + rate + " max=" + max + " rounds=" + ROUNDS);
}