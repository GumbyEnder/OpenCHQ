// pb1021_starting_air_strength_readiness_characterization — PB-1021: what the remake loads at
// round 0 for starting aircraft in 1942 and 1986, characterized as the code does them. Card
// queued 2026-12-27 09:20 ET, assigned #19954, base 2641689. Source: vault Open RE Questions
// Q87.2 + Q87.3 (PB-792): the starting-aircraft counts are a static read of the layout files;
// the layout's air record has no strength and no readiness, so the port opens every starting
// plane ready and at the config's maximum strength. None of this has been checked against a
// live dump of the 30 air slots at 0x1364 (DOSBox still owed).
//
// REMAKE CHARACTERIZATION, NOT A LIVE DUMP. Every arm below carries the label
//   "remake characterization; Q87.2/Q87.3 open item (not a live dump)"
// When the DOSBox answer lands, a disagreement shows up here as a deliberate, visible change:
// the pin reds on its named arm, and the card says which read moved.
//
// Code read at base 2641689 (AC1 citations):
//   data:      web/data/dispositions.json - the era/side rows. The aircraft rows carry
//              kind + domain + x + y and NO strength and NO readiness key (first 1942 blue
//              air row :629-634, cell 149,30; first 1986 blue air row :1146-1151, cell
//              155,32). The file's own strengthNote (:135) says the original carries no
//              per-piece hit points at round 0 and strength is the remake's
//              combat.maxStrength opening value.
//   reader:    web/server/dispositions.mjs:53-74 openingForce(era) - :68 maps a missing
//              strength to null (Number(row.strength) > 0 ? ... : null) and :69 stamps
//              entrenched false; no readiness key is read at all.
//   spawn:     web/server/match.mjs:93-137 openingPieces - the aircraft rows ride the same
//              loop as the army (:115-117 the PB-792 comment: it arrives ready, the original's
//              layout has no readiness byte, so inactiveUntil is simply absent; :118-123 the
//              push with strength: row.strength). piece() at :47-70 stamps the defaults:
//              max = combatRules().maxStrength (:50), strength = max when the row carries
//              none (:51), maxStrength = max (:65).
//   config:    the key is combat.maxStrength in config/game.json:438 (value 100). rules.mjs
//              combatValue (:646-650) unwraps the { value, source } entry shape and the
//              maxStrength getter (:725) takes Math.max(1, finiteNumber(..., 100));
//              configPath() (:22-26) reads OPENCHQ_CONFIG || the shipped file, the same
//              source ctx.config carries - so the expectation below moves with the file the
//              server reads and never with the accessor.
//   readiness: air.mjs:187-192 inactiveRounds reads piece.inactiveUntil; absent means 0.
//
// CENSUS (AC1) - what already grades this domain, and what is dark:
//   pb792_starting_air.mjs owns the counts, berths and readiness rungs: (a) COUNTS :47 +
//     :222-233 (1942 7/9 and 1986 6/6 pinned as literals AND equal to the per-file
//     provenance block); (b) SHAPE :88-103; (c) SPAWN :106-128 including readiness :123
//     (inactiveRounds(plane, 0) === 0); (d) BERTH :144-158 (own carrier on the cell, or a
//     city/capital/base site within one cell, D-026); (e) EMPTY ERAS :161-170; (f) the
//     licensed files :173-215. It never reads a plane's strength.
//   opening_dispositions.mjs:132: every 1942 opening piece that is not dug in must carry
//     strength === maxStrength ("opens damaged") - the 16 air rows ride this checkArmy()
//     (:96-149, air count 16 at :141-145). 1986 is NOT in checkArmy.
//   pb633_openings.mjs:78 and pb799_layout_coverage.mjs:33-35: the layout reader's army
//     rows and the file-vs-table coverage; neither reads a plane's strength or readiness.
//   dialogs.mjs:107-109 (1986 blue roster for the dialog), site_assets.mjs:174-176,
//   pb625_placement_transport.mjs, pb207_piece_ids.mjs, pb611_coldwar_setup_buy.mjs,
//   pb693_combat_leg.mjs, pb788_strike_exchange.mjs: the same census files read for other
//     seams (rosters, transport stamping, piece ids, cold-war setup, combat legs); none
//     grades a starting plane's strength or readiness.
//   Siblings checked on both remotes (ls-remote refs/heads/pb* at 2026-12-27T18:32Z: 976
//   on nas, 939 on origin; the test-only siblings since base - pb1017 b16c42a, pb1018
//   abb90d2, pb1019 52a7a0c - each touch only their own node+battery, 2 files apiece):
//   no sibling adds a starting-aircraft strength/readiness pin.
//   DARK RUNGS this pin adds (darkness probe at base 2641689 - probes P-1 drop-one-plane,
//   P-2 open-one-unready, P-3a/P-3b open-one-below-max-strength, run over the 11-file
//   census through the suite's own single-node runner; per-probe results on file at
//   /mnt/nas/host-ops/openchq/pb1021/darkness-probe.stdout):
//     (1) P-3b: a 1986 starting plane opening below the config maximum is caught by
//         NOTHING in the tree - the whole census stays green. opening_dispositions
//         grades 1942 only; pb792 never reads strength.
//     (2) the config-key tie: no pin ties a STARTING plane's strength to combat.maxStrength
//         itself - opening_dispositions:132 ties it to the piece's own maxStrength field,
//         which piece() derives from the config but which a product change could move on
//         both sides consistently while the plane sits below the config value.
//     P-1 and P-2 are corroborated in-tree (the pb792 count and spawn/readiness arms; see
//     the probe file) - those rungs are NOT dark, and this pin does not re-own them.
//
// Arms (the gaps only - counts and berths stay owned by pb792, cited above):
//   A  1942: every starting plane (a fresh match's aircraft ARE the starting planes - round
//      0, nothing bought) is ready at round 0 and at the config's maximum strength, and its
//      maxStrength field is that same config value.
//   B  1986: the same, on the 1986 opening.
// Arm failures are COLLECTED, not thrown first-fail: the battery grades the EXACT arm set
// each mutant reds through BOTH legs (standalone _only.mjs and the in-suite
// OPENCHQ_NODES_ONLY ctx), pb416's pattern.
//
// Mutants: web/test/mutants/pb1021_starting_air_strength_readiness_characterization_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1021_starting_air_strength_readiness_characterization.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1021_starting_air_strength_readiness_characterization.mjs node web/test/run.mjs

import { matchSites, boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { isAircraft, inactiveRounds } from "../../server/air.mjs";

export const name = "pb1021_starting_air_strength_readiness_characterization";
// The arms read ctx.config.combat.maxStrength - the key the product reads through
// combatValue - so the bare {} census ctx cannot grade it. requiresCtx hands _only.mjs's
// pin run.mjs's makeContext: config, no server - nothing here touches the wire.
export const requiresCtx = true;

const LABEL = "remake characterization; Q87.2/Q87.3 open item (not a live dump)";
// The census the pin grades against, so a count change in the data shows up as a red
// arm here instead of a silently-vacuous pass. The 7/9 and 6/6 split itself is owned by
// pb792_starting_air.mjs arm (a); this is the plane total both eras' rows add up to.
const PLANES = { 1942: 16, 1986: 12 };
const failures = [];

function armFail(arm, message) { failures.push(arm + ": " + message); }
function must(arm, ok, message) { if (!ok) armFail(arm, message); }

// The config's maximum, read the way the file carries it: combat.maxStrength is a
// { value, source } entry in config/game.json (rules.mjs combatValue unwraps it); a bare
// number is accepted too so the pin grades the key, not the wrapper.
function configMaxStrength(config) {
  const entry = config && config.combat ? config.combat.maxStrength : undefined;
  const value = entry && typeof entry === "object" && !Array.isArray(entry)
    && Object.hasOwn(entry, "value") ? entry.value : entry;
  return Number(value);
}

// The board the fresh matches are opened on: pb792's shape - the bundled payload, with
// the cell count checked so a boot without a usable board reds instead of grading air.
function board() {
  const payload = boardPayload();
  if (!payload || !Array.isArray(payload.cells) || payload.cells.length !== 320 * 136) {
    throw new Error("(boot) no usable board (" + (payload && payload.cells ? payload.cells.length : "null") + " cells)");
  }
  return payload;
}

function fresh(era, grid) {
  const sites = JSON.parse(JSON.stringify(matchSites(era, grid)));
  const match = openMatch(era, sites, { board: grid });
  seedOwners(match);
  return match;
}

function gradeEra(arm, era, cfgMax, grid, report) {
  const match = fresh(era, grid);
  // A fresh round-0 match has bought nothing: every aircraft it holds IS a starting
  // plane, straight from the layout read.
  const planes = (match.pieces || []).filter((unit) => isAircraft(unit));
  must(arm, planes.length === PLANES[era],
    `${era} spawned ${planes.length} starting aircraft, the census holds ${PLANES[era]} - the arm grades nothing (the counts are owned by pb792 arm (a))`);
  must(arm, Number.isInteger(cfgMax) && cfgMax > 0,
    `combat.maxStrength is not a positive integer in the config the node reads: ${JSON.stringify(cfgMax)}`);
  for (const plane of planes) {
    must(arm, inactiveRounds(plane, 0) === 0,
      `${era}: ${plane.id} opens unready (${inactiveRounds(plane, 0)} rounds inactive) - ${LABEL}`);
    must(arm, Number(plane.strength) === cfgMax,
      `${era}: ${plane.id} opens at strength ${plane.strength}, the config's combat.maxStrength is ${cfgMax} - ${LABEL}`);
    must(arm, Number(plane.maxStrength) === cfgMax,
      `${era}: ${plane.id} carries maxStrength ${plane.maxStrength}, the config's combat.maxStrength is ${cfgMax} - ${LABEL}`);
  }
  report.push(`${arm} ${era}: ${planes.length} starting aircraft ready at round 0, strength ${cfgMax} = combat.maxStrength (config/game.json) - ${LABEL}`);
}

export async function run(ctx) {
  const cfgMax = configMaxStrength(ctx && ctx.config ? ctx.config : null);
  const grid = board();
  const report = [];
  gradeEra("A", "1942", cfgMax, grid, report);
  gradeEra("B", "1986", cfgMax, grid, report);
  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
  for (const line of report) console.log("pb1021 " + line);
  console.log("PB1021_STARTING_AIR_ROUND0_OK 1942=" + PLANES[1942] + " 1986=" + PLANES[1986]
    + " maxStrength=" + cfgMax);
  return report;
}