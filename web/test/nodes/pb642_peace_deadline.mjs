// Node test: PB-642 - the harness's peace deadline is the counter's, not the display's.
//
// AC: "a node test on the arithmetic (2023: 19115 / 59.17 = 323 s)". The subject is
// tests/e2e/peace-deadline.mjs, which is what tests/e2e/full-match.mjs now uses to size the wait for
// the mandatory-peace counter to read zero.
//
// Arms:
//   (a) 2023's opening window: 19115 units at the measured 59.17 units/s is 323 s of wall time.
//   (b) the display is NOT the clock: the same counter prints 300.0 s (divisor 63.717), and on a
//       window long enough the display + the 45 s margin is SHORTER than the real wait, which is the
//       early red the card describes. The deadline must be the larger of the two by construction.
//   (c) no units (1942 seeds 0xFFFF, no window) means no deadline at all - the arm is skipped, not
//       sized from a missing number.
//   (d) the shipped config's rate is the measured 59.17 and it is not the display divisor.
//
// Mutant that must red this file: `deadline from the display` (peaceDeadlineMs divides by 63.717).
// Battery: web/test/mutants/pb642_peace_deadline_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PEACE_DISPLAY_RATE,
  PEACE_RATE_FALLBACK,
  peaceDeadlineMs,
  peaceDisplayMs,
  peaceRate,
} from "../../../tests/e2e/peace-deadline.mjs";

export const name = "pb642_peace_deadline";

const here = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = path.join(here, "..", "..", "..", "config", "game.json");

function fail(message) {
  throw new Error(message);
}

function eq(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(what + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
}

function must(ok, message) {
  if (!ok) fail(message);
}

export async function run() {
  const config = JSON.parse(readFileSync(CONFIG, "utf8")).peace || {};

  // ---- (a) 2023's window, in wall time ---------------------------------------------------
  const units = 19115;
  const rate = 59.17;
  const deadline = peaceDeadlineMs(units, rate);
  eq("(a) 19115 units at 59.17/s is 323 s in whole seconds", Math.round(deadline / 1000), 323);
  must(deadline > 322000 && deadline < 324000, "(a) the deadline is not 323 s: " + deadline + " ms");
  eq("(a) a missing rate falls back to the measured 59.17", peaceDeadlineMs(units), peaceDeadlineMs(units, PEACE_RATE_FALLBACK));

  // ---- (b) the display is a label, not the clock ------------------------------------------
  eq("(b) the display divisor is its own number", PEACE_DISPLAY_RATE, 63.717);
  eq("(b) the same counter displays as 300 s", Math.round(peaceDisplayMs(units) / 1000), 300);
  must(deadline > peaceDisplayMs(units), "(b) the wall budget is not longer than the display: " + deadline + " vs " + peaceDisplayMs(units));
  // The card's failure shape: display + margin shorter than the real wait.
  const long = 60000;
  must(peaceDeadlineMs(long) > peaceDisplayMs(long) + 45000,
    "(b) at 60000 units the display + 45 s margin must be SHORTER than the wait: " +
    Math.round(peaceDisplayMs(long) / 1000 + 45) + " s vs " + Math.round(peaceDeadlineMs(long) / 1000) + " s");
  must(peaceDeadlineMs(units) < peaceDisplayMs(units) + 45000,
    "(b) 2023's opening is the case the old margin covered by luck - the fact this arm records");

  // ---- (c) no window, no deadline ---------------------------------------------------------
  eq("(c) a zero counter has no deadline", peaceDeadlineMs(0, rate), null);
  eq("(c) a missing counter has no deadline", peaceDeadlineMs(undefined, rate), null);
  eq("(c) a non-numeric counter has no deadline", peaceDeadlineMs("x", rate), null);
  eq("(c) a zero rate cannot size a wait", peaceDeadlineMs(units, 0), null);

  // ---- (d) the shipped config ------------------------------------------------------------
  eq("(d) the config's rate is the measured decrement", peaceRate(config), 59.17);
  must(peaceRate(config) !== PEACE_DISPLAY_RATE, "(d) the config's rate is the display divisor - the two clocks collapsed");
  eq("(d) an empty block still yields a usable rate", peaceRate({}), PEACE_RATE_FALLBACK);
}
