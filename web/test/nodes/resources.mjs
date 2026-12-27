// resources — the kind table is data, and no rate is invented.
//
// What fails if this is removed:
//   - a resource kind exists only as a row of config                      -> adding a second kind
//     would mean editing the economy module again, which is the one-off oil code this node
//     exists to remove
//   - a kind is held and consumed per side, generically                   -> a reserve would go
//     back to being an `if (kind === "oil")` field on the seat
//   - a kind names the scenarios it belongs to                            -> a gated kind would
//     appear in the eras its row does not name
//   - a kind with no `rate` is refused, not paid                          -> the first invented
//     yield would become the game's lore the moment the page drew it
//   - the seat view and the player's purse carry the kind                 -> the model could be
//     right and still be invisible
//
// The last one is the important one. This project's rule is that nothing unknown gets a number
// by default; `produce` returning an error instead of paying 1 is that rule as code.
//
// The SHIPPED table carries oil only: D-003's second kind was removed on 2026-12-04 and follows
// the original (Manual p.27: cities make cash, oilfields make oil, nothing else). A second kind
// is still proven to be data by configuring one here at runtime (`tin`, which appears nowhere in
// web/): the same hold/consume/refuse functions serve it without a line of new code.

import path from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

import { configPath, resetRules } from "../../server/rules.mjs";
import {
  consume,
  hold,
  knownKinds,
  meterOf,
  metersFor,
  oilFlow,
  produce,
  rateOf,
  regionFlagsOf,
  resourceKinds,
  resourceSpec,
  upkeepResources,
} from "../../server/resources.mjs";
import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { purseText } from "../../public/command.mjs";

export const name = "resources";

export async function run(ctx) {
  const { fail } = ctx;
  const must = (ok, why) => {
    if (!ok) fail(why);
  };
  const eq = (actual, expected, label) => {
    if (actual !== expected) fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  };
  const same = (actual, expected, label) => eq(JSON.stringify(actual), JSON.stringify(expected), label);
  const meter = (match, side, kind) => metersFor(match, side).find((entry) => entry.kind === kind) || null;

  // ---- the shipped table is oil only (D-003, removed 2026-12-04) --------------------------
  const kinds = knownKinds();
  same(kinds, ["fuel"], "the shipped table carries more than oil");
  for (const era of ["1918", "1942", "1986", "2023", "9999"]) {
    same(resourceKinds(era), ["fuel"], era + " does not carry exactly oil");
  }
  // A retired kind is not in the table at all, so every entry point refuses it by name rather
  // than by an era gate or a per-kind branch.
  must(!resourceSpec("steel"), "the retired kind is still a config row");
  const shipped = openMatch("1986", []);
  for (const attempt of [
    consume(shipped, "blue", "steel", 1),
    hold(shipped, "blue", "steel", 1),
    produce(shipped, "blue", "steel", 1),
  ]) {
    must(attempt && /No such resource/i.test(String(attempt.error)),
      "a retired kind was still an operation: " + JSON.stringify(attempt));
  }

  // ---- a configured second kind proves the table is data ----------------------------------
  const customConfig = JSON.parse(readFileSync(configPath(), "utf8"));
  customConfig.resources.tin = { reserve: 7, burn: 2, eras: ["1986"] };
  const customPath = path.join(ctx.dataDir, "game-tin.json");
  mkdirSync(ctx.dataDir, { recursive: true });
  writeFileSync(customPath, JSON.stringify(customConfig, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = customPath;
  resetRules();
  try {
    must(knownKinds().includes("tin"), "a configured kind is not known: " + JSON.stringify(knownKinds()));
    must(!resourceKinds("1942").includes("tin"), "the configured kind ignored its era gate");

    const tinMatch = openMatch("1986", []);
    eq(meterOf(tinMatch, "blue", "tin").held, 7, "a configured kind's reserve");

    // held and consumed, per side, with no code per kind
    const spent = consume(tinMatch, "blue", "tin", 3);
    must(spent && spent.ok === true, "a side could not spend its configured kind: " + JSON.stringify(spent));
    eq(spent.held, 4, "the configured kind after spending 3");
    eq(meterOf(tinMatch, "red", "tin").held, 7, "one side's spending must not touch the other's reserve");
    const topped = hold(tinMatch, "blue", "tin", 2);
    must(topped && topped.ok === true, "a side could not hold its configured kind: " + JSON.stringify(topped));
    eq(topped.held, 6, "the configured kind after holding 2");

    // a dry kind is a flag, and zero is the floor
    const drained = consume(tinMatch, "red", "tin", 7);
    must(drained && drained.ok === true, "a side could not spend its whole reserve: " + JSON.stringify(drained));
    eq(drained.held, 0, "a reserve must reach zero");
    eq(drained.dry, true, "an empty reserve must be flagged dry");
    const over = consume(tinMatch, "red", "tin", 1);
    must(over && over.error, "a side spent a kind it did not have");
    must(/Not enough tin/.test(over.error), "wrong refusal for an empty reserve: " + over.error);
    eq(meterOf(tinMatch, "red", "tin").held, 0, "a refused spend must not go below zero");

    // the rate nobody recovered is refused, never defaulted
    eq(rateOf("tin"), null, "the configured kind has no recovered rate and must report null");
    eq(rateOf("fuel"), null, "fuel has no recovered rate and must report null");
    const before = meterOf(tinMatch, "blue", "tin").held;
    const paid = produce(tinMatch, "blue", "tin", 3);
    must(paid && paid.error, "a kind with no rate paid something anyway: " + JSON.stringify(paid));
    must(/no rate is recorded/i.test(paid.error), "an unknown rate must say so plainly: " + paid.error);
    // PB-244 (frodo 9108 §7): the refusal is the player's sentence and nothing else. "was never
    // recovered" is a note about the port, so it lives at the kind's own config note.
    must(!/recovered|archive|STAND-IN|UNVERIFIED|UNMEASURED/i.test(paid.error),
      "the refusal hands the player a maintainer's note: " + paid.error);
    eq(meterOf(tinMatch, "blue", "tin").held, before, "a refused payout must not change the reserve");

    // a round burns every kind the scenario carries
    upkeepResources(tinMatch);
    eq(meterOf(tinMatch, "blue", "tin").held, 4, "a configured kind must burn what config says");

    // shown: the seat view and the player's own purse
    const shownMatch = openMatch("1986", []);
    consume(shownMatch, "blue", "tin", 1);
    const seat = forSeat(shownMatch, "blue").seat;
    must(seat && Array.isArray(seat.reserves), "the seat view carries no resource list");
    const shown = (seat.reserves || []).find((entry) => entry.kind === "tin");
    must(shown, "the seat view dropped the configured kind: " + JSON.stringify(seat.reserves));
    eq(shown.held, 6, "the seat view's configured holding");
    eq(shown.rate, null, "the seat view must report an unrecovered rate as null, not a number");
    const purse = purseText(seat);
    must(purse.includes("tin 6"), "the purse does not show the configured kind: " + purse);
    must(!purse.includes("$"), "the purse is written as money: " + purse);
  } finally {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
  }

  // ---- fuel kept its old seat fields, and fuel is now one kind like any other -------------
  const fuelMatch = openMatch("1986", []);
  upkeepResources(fuelMatch);
  const fuelSpec = resourceSpec("fuel");
  // T-033: the budget settles In - Out. The board has no sites, so In is the 200 minimum. PB-659:
  // a freshly opened room is the OPENING frame (FUN_15f4_0e7a), which bills the base plus 20 x that
  // seat's own region flags and NO per-piece term - the roster's pieces are only charged from round
  // 1 on (FUN_15f4_0664). Derive every term from the flow, never from an assumed 200/200.
  const fuelFlow = oilFlow(fuelMatch, "blue");
  const fuelFlags = regionFlagsOf("1986");
  eq(fuelFlow.in, Number(fuelSpec.inPerWell), "empty-board In is the minimum, not zero");
  eq(fuelFlow.roundFrame, false, "a freshly opened room is the opening frame");
  eq(fuelFlow.out, Number(fuelSpec.outBase) + 20 * fuelFlags.blue,
    "empty-board Out is the base plus 20 x own flags, with no per-piece term");
  eq(fuelMatch.sides.blue.fuel, Number(fuelSpec.reserve) + fuelFlow.in - fuelFlow.out,
    "fuel's old seat field");
  eq(fuelMatch.sides.blue.resources.fuel.held, fuelMatch.sides.blue.fuel, "the fuel meter and the old field disagree");
}

// PB-1020: requiresCtx is declared at end-of-file on purpose - a line inserted above the RE
// anchor inside run() would shift that anchor's line number and stale the checked-in ledger.
export const requiresCtx = true;
