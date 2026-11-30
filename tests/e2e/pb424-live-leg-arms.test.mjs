// PB-424: the arm that keeps live legs off the plain registration form.
//
//   node tests/e2e/pb424-live-leg-arms.test.mjs
//
// AC (a) is a grep, and a grep is only evidence when the same predicate can go red: A6 is the
// control that feeds a plain-form fixture through scan() and demands it be caught. AC (c) is the
// throw arm: a live base with no token must fail before the page is touched, which A4 proves with a
// page stub that would explode if registerLegAccount reached it.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { registerLegAccount, isLoopback } from "./testaccount.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const failures = [];
let checks = 0;
function check(ok, label, detail = "") {
  checks += 1;
  console.log((ok ? "PASS " : "FAIL ") + label + (ok || !detail ? "" : " :: " + detail));
  if (!ok) failures.push(label);
}

// A plain-form registration is any page.fill/click against #register. The only place it may appear is
// testaccount.mjs's loopback branch; a leg file must have none.
const FORM = /#register\b/;
function scan(source) {
  return source.split("\n").filter((line) => FORM.test(line));
}

const legs = {
  "run.mjs": readFileSync(path.join(here, "run.mjs"), "utf8"),
  "full-match.mjs": readFileSync(path.join(here, "full-match.mjs"), "utf8"),
};
for (const [file, source] of Object.entries(legs)) {
  const hits = scan(source);
  check(hits.length === 0, "A1 " + file + " registers through no plain form", JSON.stringify(hits));
  check(
    /import\s*\{[^}]*registerLegAccount[^}]*\}\s*from\s*"\.\/testaccount\.mjs"/.test(source),
    "A2 " + file + " imports registerLegAccount from ./testaccount.mjs"
  );
  check(
    /await registerLegAccount\(page, \{ username: name, password, base: BASE \}\)/.test(source),
    "A3 " + file + " calls it with the leg's own base"
  );
}

// AC (c): a live base with no token thrown before any page work. The stub has no methods at all, so
// reaching the form path (or the token fetch) would raise a TypeError instead of this message.
const realToken = process.env.OPENCHQ_TEST_TOKEN;
delete process.env.OPENCHQ_TEST_TOKEN;
let thrown = null;
try {
  await registerLegAccount({}, { username: "x", password: "y", base: "https://openchq-web-production.up.railway.app" });
} catch (error) {
  thrown = error;
}
if (realToken !== undefined) process.env.OPENCHQ_TEST_TOKEN = realToken;
check(Boolean(thrown), "A4 a live leg with no token throws instead of registering");
check(
  Boolean(thrown) && /OPENCHQ_TEST_TOKEN/.test(thrown.message) && /live-with-token\.sh/.test(thrown.message),
  "A5 the throw names the token and the runner",
  thrown && thrown.message
);

// Loopback is the one base class allowed to use the form, and it must not swallow a live host.
check(isLoopback("http://127.0.0.1:8094"), "A6 127.0.0.1 is loopback");
check(isLoopback("http://localhost:8094/"), "A7 localhost is loopback");
check(!isLoopback("https://openchq-web-production.up.railway.app"), "A8 the live host is not loopback");
check(!isLoopback("https://127.0.0.1.example.com"), "A9 a lookalike host is not loopback");

// A10: the control. If scan cannot see a plain form, A1 is decoration.
check(scan('await page.fill("#register input[name=username]", name);').length === 1, "A10 the grep sees a plain form when one exists");

// INFO (not an assert): the ticket's scope is the two legs above. The rest of the hand-check corpus
// still carries the form and several of them are run with --url, so this number is the residual debt
// a sweep has to retire - printed every run so it cannot be mistaken for zero.
const residual = readdirSync(here)
  .filter((name) => name.endsWith(".mjs") && name !== "testaccount.mjs")
  .filter((name) => {
    const source = readFileSync(path.join(here, name), "utf8");
    return FORM.test(source) && /--url/.test(source);
  });
console.log("INFO residual leg files that mention #register and --url (outside this ticket's scope): " + residual.length);

console.log("");
if (failures.length) {
  console.log("PB424_ARMS FAIL " + failures.length + " (" + failures.join(", ") + ")");
  process.exit(1);
}
console.log("PB424_ARMS OK " + (checks - failures.length) + "/" + checks);
