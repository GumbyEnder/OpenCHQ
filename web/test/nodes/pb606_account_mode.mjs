// Node test for `pb606_account_mode` (PB-606, card in 13532/13526 order; AC from 13546).
//
// What breaks if this node is removed: tests/e2e/pb584-solo-to-two-live.mjs registers its two seats
// by hand through the page's form. Pointed at --url that mints ORDINARY, ranked accounts on the live
// board - the debt PB-422's cleanup had to remove one handle at a time. PB-606 makes the marked pair
// the default and leaves ordinary rows behind an explicit opt-in flag.
//
// The rule under test is one function, tests/e2e/testaccount.mjs legAccountMode(base, env):
//   "form"     a loopback base (the row can never reach a ranked board)
//   "marked"   any other base, by default - registerLegAccount then REQUIRES OPENCHQ_TEST_TOKEN
//   "ordinary" only when the operator sets PB606_ORDINARY=1/true/yes
// The control is arm (a): the live default must be "marked", not "ordinary", with the flag absent.

import { legAccountMode } from "../../../tests/e2e/testaccount.mjs";

export const name = "pb606_account_mode";

function fail(message) {
  throw new Error(message);
}

function eq(got, want, label) {
  if (got !== want) fail(label + ": expected " + want + ", got " + got);
}

const LIVE = "https://openchq-web-production.up.railway.app";
const NOENV = {};
const OPTIN = { PB606_ORDINARY: "1" };

export function run() {

// (a) control: a live base with no flag is marked, never ordinary.
eq(legAccountMode(LIVE, NOENV), "marked", "(a) live base, no flag -> marked (the control)");
eq(legAccountMode(LIVE, { PB606_ORDINARY: "" }), "marked", "(a) empty flag -> marked");

// (b) loopback bases keep the page form on every spelling the helper accepts.
for (const base of ["http://127.0.0.1:8094", "http://localhost:3000", "http://[::1]:8094", "https://127.0.0.1"]) {
  eq(legAccountMode(base, NOENV), "form", "(b) loopback " + base + " -> form");
  eq(legAccountMode(base, OPTIN), "form", "(b) loopback " + base + " ignores the opt-in -> form");
}

// (c) a non-loopback base is never the form, whatever the scheme or the port.
for (const base of ["https://openchq-web-production.up.railway.app", "http://192.168.1.20:8094", "https://lab.skyx.ai/openchq"]) {
  eq(legAccountMode(base, NOENV), "marked", "(c) remote " + base + " -> marked");
}

// (d) the opt-in is exact: 1/true/yes in any case, and nothing else.
for (const flag of ["1", "true", "TRUE", "yes", "Yes"]) {
  eq(legAccountMode(LIVE, { PB606_ORDINARY: flag }), "ordinary", "(d) PB606_ORDINARY=" + flag + " -> ordinary");
}
for (const flag of ["0", "false", "no", "on", "2", " ", "ordinary"]) {
  eq(legAccountMode(LIVE, { PB606_ORDINARY: flag }), "marked", "(d) PB606_ORDINARY=" + flag + " -> marked");
}

// (e) the decision is the helper's default environment when none is passed: a live base with the
// host's own environment unset stays marked. Read through a copy so this node never depends on what
// the machine actually exports.
{
  const env = { ...process.env };
  delete env.PB606_ORDINARY;
  eq(legAccountMode(LIVE, env), "marked", "(e) process-env default, flag absent -> marked");
}

console.log("pb606_account_mode: live default marked (control), loopback form on 4 spellings, " +
  "5 opt-in spellings ordinary, 7 near-misses marked, scheme/port independent");
}
