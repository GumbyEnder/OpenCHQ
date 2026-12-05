// The leg the PB-560 arms hand to tests/e2e/live-with-token.sh, and run directly for the pin's
// "absent" arm. It checks the contract from the inside: the runner measured a host first, it handed
// the leg the token it accepted, and - PB-560 - the --expect literal reached the leg as CHQ_EXPECT,
// which the module-head pin has already compared with the served commit.
//
// The runner passes the literal through the ENVIRONMENT (CHQ_EXPECT), not through the leg's argv, so
// this leg reports both what it received and what it was told on the command line: a run that names
// --expect and a run that does not are graded differently on purpose.
//
// Not a corpus leg: it ends no war and is listed in NOT_A_LEG in pb424-live-leg-arms.test.mjs.
import { pinAtStartup } from "./pin.mjs";

const args = process.argv.slice(2);
const urlArg = args.find((a) => a.startsWith("--url="));
const expectArg = args.find((a) => a.startsWith("--expect="));
const expectLiteral = (expectArg || "").slice("--expect=".length);
const token = process.env.OPENCHQ_TEST_TOKEN || "";
const expect = String(process.env.CHQ_EXPECT || "");
const pinned = await pinAtStartup(import.meta.url);
const rows = [];
const mark = (ok, label, detail = "") => {
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
};

mark(Boolean(urlArg), "the runner handed the leg the host it measured", urlArg || "no --url");
mark(token === "arm-token", "the runner exported the token it accepted", token ? "a token is present" : "no token");
mark(!expectArg || expect === expectLiteral, "an argv --expect and CHQ_EXPECT agree when both are present",
  "CHQ_EXPECT=" + JSON.stringify(expect) + " argv=" + JSON.stringify(expectArg || ""));
mark(pinned ? expect !== "" : expect === "", "the pin and CHQ_EXPECT agree: a pinned run carries a literal, an absent one does not",
  "pinned=" + JSON.stringify(pinned) + " CHQ_EXPECT=" + JSON.stringify(expect));
if (pinned) {
  mark(pinned.startsWith(expect), "the pin compared the served commit with the literal it was given",
    pinned + " vs " + expect);
} else {
  mark(expect === "", "the pin is absent and named it, because no CHQ_EXPECT was set", "absent");
}
console.log("ARM_LEG OK " + rows.filter((r) => r.ok).length + "/" + rows.length);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
