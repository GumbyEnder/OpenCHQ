// The leg the PB-435 arms hand to tests/e2e/live-with-token.sh. It checks the contract from the
// inside: the runner must have measured a host before it started the leg, and it must have handed
// the token it accepted to the leg's environment.
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const urlArg = args.find((a) => a.startsWith("--url="));
const token = process.env.OPENCHQ_TEST_TOKEN || "";
const rows = [];
const mark = (ok, label, detail = "") => {
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
};

mark(Boolean(urlArg), "the runner handed the leg the host it measured", urlArg || "no --url");
mark(token === "arm-token", "the runner exported the token it accepted", token ? "a token is present" : "no token");

if (process.env.PB435_ARM_STATE) {
  writeFileSync(process.env.PB435_ARM_STATE, JSON.stringify({ urlArg: urlArg || null, token: Boolean(token), rows }, null, 2));
}
console.log("ARM_LEG OK " + rows.filter((r) => r.ok).length + "/" + rows.length);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
