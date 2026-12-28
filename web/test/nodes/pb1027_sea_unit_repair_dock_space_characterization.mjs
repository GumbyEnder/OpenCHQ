// pb1027_sea_unit_repair_dock_space_characterization — PB-1027: where a damaged SEA unit
// recovers strength in the remake, characterized as the code does it. Card queued 2026-12-27,
// assigned #20034, base 3368367. Source: manual_pages.txt l.701 "Sea units can recover only in
// the dock spaces of a city" + l.703 (repair never exceeds the starting maximum). The manual
// witness file itself is not on this host, so the line citations ride with the card and PM
// #20034, which quote them verbatim; the code carries the same rule in its own comments
// (move.mjs:912 "ships only in a dock (Manual p.23)", :980-981 "Ships only in a dock (p.23);
// land and air in a city, base or oil field. Never above starting maximum").
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; manual l.701 sea dock rule"
// rendered token-free per the standing rule (PM ruling #19893): the ledger scan
// (tools/pb719-ledger.py:300, the two scanner tokens over web/test/**) must stay at the
// counted hits, so neither token appears in this file or its battery.
//
// Code read at base 3368367 (AC1 census — every place a sea unit's strength can move):
//   repairSite (move.mjs:942-946) — the site-kind decision, in one place: :941
//     LAND_REPAIR_KINDS = city/capital/base; :944 the SEA branch takes site.kind "dock" or
//     "docks" and NOTHING else; :945 the land branch takes city/capital/base or an oil field
//     (isOilField, sitetype.mjs:39, siteTypeOf === 5).
//   repairStep (move.mjs:982-1035) — the pass engine: :986-987 max/rate from combatRules();
//     :988 rate<=0 exits; :992 the air skip; :995-998 the full-bar early exit (+ cue clear, via
//     ensureStrength, combat.mjs:363, which fills a missing strength and NEVER clamps down — a
//     piece already above max stays above it, which is what the battery's cap-off mutant M-1 needs);
//     :999 moving = a live path; :1005 fighting = a contact flag; :1007-1008 the site lookup
//     and friendly = the site exists, its owner is the piece's side, and repairSite accepts
//     it; :1012 dryNoRepair (PB-670 bit 0, kind codes 1..4 only — measured: kindCodeOf puts
//     cruiser/submarine/carrier at 8/7/9, outside the band, so the dry term never suppresses
//     a sea repair); :1013 the gate !friendly || moving || fighting || dryNoRepair; :1018
//     strength = min(max, before + rate) — the cap (l.703); :1022 the cue drops at max
//     (PB-373); :1023-1032 the repair_tick event.
//   repair() (move.mjs:915-934) — the ORDER door: :921 the moving refusal, :923-924 the
//     repairSite refusal ("Repair happens at a friendly city or dock (ships only on a dock)."),
//     :926 the owner refusal. The door carries no fighting check (pb963's arm G, on the
//     sibling branch, documents that as the port's two-layer structure). This pin grades the
//     STEP engine; the door rows are pb959's and pb963's.
//   worldgen.mjs:52-53 — the generated board places NO docks ("054c places no docks ... a
//     generated board has none. Berths at sea are therefore absent in 9999"), so sea repair is
//     unreachable on a generated match and every fixture here is synthetic (the card's own
//     shape: synthetic pieces + test config).
//   config keys (quoted; the pin reads them through combatRules() at runtime and computes every
//     expectation from them, so the pin grades the key, never a hardcoded rate):
//     combat.repairPerRound (5), combat.maxStrength (100). The repairPerRound value is a
//     DOCUMENTED STAND-IN (config/game.json:567: "the runtime's repairPerRound stays STAND-IN
//     until D-017"; the exe's measured figure is +10 per eligible call of FUN_1c0d_0656, 5 per
//     pass averaged over the bit-3 toggle's every-other-call skip, T-008/T-015). This pin
//     therefore characterizes the remake's runtime config, not the exe's measured rate — the
//     card is a remake characterization, and the rate the bar moves by is the one the server runs.
//
// Existing guards — cited, NOT re-owned (the PB-803 drift rule):
//   pb373_repair_cue.mjs owns the docked-cruiser repair row, the off-dock CITY-cell row (a sea
//     unit on a friendly city cell gains nothing and does not say Repairs), and the cap clause
//     (the bar stops AT the starting maximum) — but pb373's cap arm (:98-106) is an INFANTRY
//     piece at max-2, so the cap is graded on LAND; the SEA instantiation (a cruiser in a dock
//     capping at max) is this pin's arm A, which the card's arm (a) requires (l.703).
//     pb439_repairs.mjs owns dock-vs-city through the
//     production round. pb677_repair_sites.mjs owns own-dock +rate, the MOVING-ship-in-dock
//     row, and the LAND-on-dock row; its enemy loop covers city/base/capital/facility but NOT
//     dock. pb959_repair_order_door.mjs owns the order door's sea rows (own-dock hull accept;
//     the land-on-dock refusal). pb963 (sibling branch pb963-repair-accept-unowned-fighting-
//     guard, unmerged) owns the fighting step gate for a LAND piece on a city and the door's
//     neutral/unnamed rungs. pb945/pb447 own the match.over door and the real-board base row.
//   Dark until this pin (the census found NO node grading these):
//     - a sea unit in the OPEN (no site at its cell) at step level;
//     - a sea unit on own BASE / CAPITAL / OIL-FIELD cells at step level (the land branch
//       repairs there — pb677/pb963 — the sea branch does not: the domain split);
//     - a sea unit on an ENEMY dock at step level (pb677's enemy loop has no dock row);
//     - an ENGAGED sea unit in an own dock at step level (pb963's fighting rung is land-on-city);
//     - the "docks" plural spelling at step level (pb677 grades "dock", pb373/pb439/pb959
//       grade "docks" — neither spelling alone covers the branch's both-terms contract).
//
// DARKNESS (probe at base, /mnt/nas/host-ops/openchq/pb1027/pb1027-darkness-probe.sh, census
// over the repair pins through the standalone runner; log
// /mnt/nas/host-ops/openchq/pb1027/darkness-probe.stdout):
//   P-1 sea-branch-widened (move.mjs:944 `return true` — a ship repairs on ANY own site):
//     pb373 RED (the off-dock hull row: 80 -> 85), pb439 RED (arm d: a hull on a friendly
//     city cell repaired to 65, 1 event), this pin RED on arm B (CITY/BASE/CAPITAL/oil-field
//     rows each repaired to 65). pb677, pb959, pb447, pb945 all stay GREEN — the dock-kind
//     restriction is dark in all four; it is load-bearing only where pb373/pb439/this pin
//     grade it. The open-sea, enemy-dock, engaged and moving rows did NOT red under P-1 —
//     they grade separate terms (site presence, owner gate, fighting, moving), each with
//     its own battery mutant below. Restored byte-for-byte, md5 before==after, dirty 0/0.
//
// Arms (the pin collects failures, so the battery grades the EXACT arm set through both legs,
// pb416/pb1022's pattern; the fixtures are synthetic probe rooms — pb677's probe() shape — so
// the pin makes no claim about any real scenario table):
//   A  the dock row: a damaged cruiser in an own "dock" recovers +repairPerRound with the cue
//      on; the plural "docks" spelling repairs identically; a cruiser at max-2 stops AT max
//      (never above), drops the cue, and the next pass emits nothing (l.701/l.703).
//   B  no repair ground elsewhere: the same cruiser in the OPEN (no site) and on own CITY /
//      BASE / CAPITAL / oil-field cells recovers nothing — the sea branch takes docks only,
//      while the land branch repairs on every one of those cells (pb677).
//   C  an enemy dock repairs nothing — the owner gate (move.mjs:1008), not the kind term.
//   D  an ENGAGED cruiser in an own dock repairs nothing — the fighting gate (move.mjs:1005/
//      :1013, T-015's duel: the original repairs only a piece not in contact).
//   E  a MOVING cruiser in an own dock repairs nothing — the moving gate (pb677's row,
//      consolidated into the matrix).
//
// Harness note: a PURE pin — no requiresCtx, no ctx reads at all (rates come from combatRules(),
// the same accessor the server reads, configPath() rules.mjs:22-26 = OPENCHQ_CONFIG || shipped).
// So it goes ONE_OK on both harness generations: base 3368367 hands pure pins the bare {} census
// ctx, and after PB-1020 merges makeHelperCtx hands { fail } — this pin reads neither. The
// in-suite leg (OPENCHQ_NODES_ONLY) uses run.mjs's full ctx and its suite config, which copies
// the shipped combat keys verbatim (ensureSuiteConfig, run.mjs:499-506), so both legs grade the
// same rates; every expectation is computed from the runtime rules anyway.
//
// Mutants: web/test/mutants/pb1027_sea_unit_repair_dock_space_characterization_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1027_sea_unit_repair_dock_space_characterization.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1027_sea_unit_repair_dock_space_characterization.mjs node web/test/run.mjs

import { repairStep } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb1027_sea_unit_repair_dock_space_characterization";

const LABEL = "remake characterization; manual l.701 sea dock rule";

const failures = [];
function armFail(arm, message) { failures.push(arm + ": " + message); }
function must(arm, ok, message) { if (!ok) armFail(arm, message); }

// pb677's probe shape: a synthetic room, one cruiser, one optional site at its cell.
function probe({ kind = "dock", owner = "red", site = true, strength = 60, moving = false, fighting = null } = {}) {
  const match = {
    round: 3,
    sites: site ? [{ id: 7, name: "Berghaven", kind, x: 10, y: 10, owner }] : [],
    pieces: [{
      id: "red:cruiser:1", side: "red", domain: "sea", kind: "cruiser",
      x: 10, y: 10, strength, path: moving ? [{ x: 11, y: 10 }] : [], fighting,
    }],
  };
  const events = repairStep(match);
  return { piece: match.pieces[0], strength: match.pieces[0].strength, events, match };
}

// Arm A — the dock row itself: the repair, the plural spelling, and the cap.
function armA(rate, max) {
  const docked = probe({});
  must("A", docked.events.length === 1,
    `dock: a damaged cruiser in an own dock emitted ${docked.events.length} repair events, expected 1 - ${LABEL}`);
  must("A", docked.strength === 60 + rate,
    `dock: a damaged cruiser in an own dock repaired 60 -> ${docked.strength}, expected ${60 + rate} (rate ${rate}) - ${LABEL}`);
  must("A", docked.piece.repairing === true,
    `dock: a cruiser repairing in a dock must carry the repairing cue - ${LABEL}`);

  const docks = probe({ kind: "docks" });
  must("A", docks.events.length === 1 && docks.strength === 60 + rate,
    `docks: the plural spelling emitted ${docks.events.length} events / strength ${docks.strength}, expected 1 / ${60 + rate} - the branch takes both spellings - ${LABEL}`);

  const capped = probe({ strength: max - 2 });
  must("A", capped.strength === max,
    `cap: a cruiser at max-2 in a dock must stop AT max, got ${capped.strength} (max ${max}, rate ${rate}) - l.703 - ${LABEL}`);
  must("A", capped.piece.repairing === false,
    `cap: a piece that reached max on this pass must drop the cue (PB-373) - ${LABEL}`);
  const second = repairStep(capped.match);
  must("A", second.length === 0 && capped.strength === max,
    `cap: a full-strength cruiser in a dock emitted ${second.length} events on the next pass, strength ${capped.strength} - ${LABEL}`);
}

// Arm B — no repair ground elsewhere: open sea and the own non-dock cells.
function armB() {
  const open = probe({ site: false });
  must("B", open.events.length === 0 && open.strength === 60 && open.piece.repairing !== true,
    `open sea: a cruiser with no site at its cell must repair nothing (got ${open.events.length} events, strength ${open.strength}) - ${LABEL}`);

  for (const [kind, label] of [["city", "CITY"], ["base", "BASE"], ["capital", "CAPITAL"], ["facility", "oil field"]]) {
    const ashore = probe({ kind });
    must("B", ashore.events.length === 0 && ashore.strength === 60 && ashore.piece.repairing !== true,
      `${label}: a cruiser on an own ${label} cell must repair nothing - the sea branch takes docks only, the land branch repairs there (pb677) (got ${ashore.events.length} events, strength ${ashore.strength}) - ${LABEL}`);
  }
}

// Arm C — the owner gate: an enemy dock is not a repair ground for the enemy's hull either.
function armC() {
  const enemyDock = probe({ owner: "blue" });
  must("C", enemyDock.events.length === 0 && enemyDock.strength === 60 && enemyDock.piece.repairing !== true,
    `enemy dock: a cruiser on an ENEMY dock must repair nothing - the owner gate, not the kind term (got ${enemyDock.events.length} events, strength ${enemyDock.strength}) - ${LABEL}`);
}

// Arm D — the fighting gate: contact withholds the bar even in a dock (T-015).
function armD() {
  const engaged = probe({ fighting: "red:enemy:1" });
  must("D", engaged.events.length === 0 && engaged.strength === 60 && engaged.piece.repairing !== true,
    `engaged: an ENGAGED cruiser in an own dock must repair nothing (gate move.mjs:1005/:1013; got ${engaged.events.length} events, strength ${engaged.strength}) - ${LABEL}`);
}

// Arm E — the moving gate: a live path withholds the bar even in a dock (pb677's row).
function armE() {
  const moving = probe({ moving: true });
  must("E", moving.events.length === 0 && moving.strength === 60 && moving.piece.repairing !== true,
    `moving: a MOVING cruiser in an own dock must repair nothing (got ${moving.events.length} events, strength ${moving.strength}) - ${LABEL}`);
}

export async function run() {
  const rules = combatRules();
  const rate = Number(rules.repairPerRound);
  const max = Number(rules.maxStrength);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error("(boot) combat.repairPerRound is not a positive number: " + JSON.stringify(rate));
  }
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error("(boot) combat.maxStrength is not a positive integer: " + JSON.stringify(max));
  }
  armA(rate, max);
  armB();
  armC();
  armD();
  armE();
  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
  const report = [
    `A dock row: +${rate}/round in an own "dock" (and "docks" alike), the bar stops AT max ${max}, cue drops, next pass silent - l.701/l.703 - ${LABEL}`,
    `B no ground elsewhere: open sea and own city/base/capital/oil-field cells repair nothing - the sea branch takes docks only - ${LABEL}`,
    `C enemy dock, D engaged, E moving: each repairs nothing - owner gate and the :1013 gates - ${LABEL}`,
  ];
  for (const line of report) console.log("pb1027 " + line);
  console.log("PB1027_SEA_REPAIR_DOCK_ONLY_OK rate=" + rate + " maxStrength=" + max);
  return report;
}