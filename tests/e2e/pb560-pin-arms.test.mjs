// PB-560 (PM 13041): the arm that grades the per-leg build pin, tests only.
//   node tests/e2e/pb560-pin-arms.test.mjs
//
// What it grades, and why each check can go red:
//
//   CENSUS   every --url leg in tests/e2e carries the pin, and the scan says so in numbers:
//            "legs N / pinned P / blind B". Baseline PM 13353 at 2fab3ad: 148 / 9 / 139 under the
//            string predicate (8 hand readers + pb296b); under this helper-only predicate 1 / 147.
//            Batch 2 pinned 27 more (28/148), batch 3 58/148, batch 4 88/148, batch 5 118/148, and
//            this final batch asserts the END state: 148/148, blind 0, with the same scan.
//            PM 13762 §5: four page legs and PB-590's live leg landed after batch 6, so the same
//            scan runs again over 153 and the four that were still blind now pin - 153/153, blind 0.
//            PIN-FIXTURE feeds a source with no reader through the same predicate, so a scan that
//            cannot see a blind leg cannot report a moved census for the right reason either.
//   ORDER    in every leg the pin call precedes the first request (fetch / page.goto / account
//            registration), so a mismatch is refused BEFORE anything is measured.
//   RUNNER   live-with-token.sh exports the --expect literal as CHQ_EXPECT, proven by running it
//            against a stub host with a stub leg that reports what it received.
//   NAMED    a real corpus leg, handed a literal the stub host does not serve, exits 2 ON THE PIN
//            LINE with BOTH shas and prints no check line. This is the check the mutant battery is
//            aimed at: make the compare always true and this line reds, not a downstream one.
//   ABSENT   with CHQ_EXPECT unset the pin is a NAMED "pin: absent SKIP <leg>", and the leg still
//            measures - never a silent pass.
//
// The stub host answers /api/version and /api/leaderboard only: no page, no account store, no match.
import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const HARNESS = path.join(here, "live-with-token.sh");
const ARM_LEG = path.join(here, "pb560-arm-leg.mjs");
const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "fedcba9876543210fedcba9876543210fedcba98";

const failures = [];
let checks = 0;
function check(ok, label, detail = "") {
  checks += 1;
  console.log((ok ? "PASS " : "FAIL ") + label + (ok || !detail ? "" : " :: " + detail));
  if (!ok) failures.push(label);
}

// The instrument's own files take --url without being legs. pb560-arm-leg.mjs is this card's stub.
const NOT_A_LEG = new Set([
  "testaccount.mjs", "pb424-live-leg-arms.test.mjs", "base.mjs",
  "pb506-leg-url-arms.mjs", "pb506-mutants.mjs",
  "pb435-arm-leg.mjs", "pb435-readiness.test.mjs", "pb508-classify-mutants.mjs",
  "pb560-arm-leg.mjs", "pb560-pin-arms.test.mjs", "pin.mjs",
]);

// A leg is pinned when it calls the one helper - module head (pinAtStartup) or its own base
// (pinOrExit). Reading CHQ_EXPECT by hand is NOT enough: eight legs did that before this card and
// four of them graded instead of reddening (pb544 marked a mismatch instead of failing).
const PIN = /pinAtStartup\(|pinOrExit\(/;
const FIRST_REQUEST = ["await fetch(", "page.goto(", "registerLegAccount("];

function corpus(dir = here) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".mjs") && !NOT_A_LEG.has(name))
    .filter((name) => /--url|E2E_URL/.test(readFileSync(path.join(dir, name), "utf8")))
    .sort();
}

function blindOf(dir = here) {
  return corpus(dir).filter((name) => !PIN.test(readFileSync(path.join(dir, name), "utf8")));
}

// ---- 1. the census ------------------------------------------------------------------------------
const legs = corpus();
const blind = blindOf();
const pinned = legs.length - blind.length;
console.log("PIN-CENSUS legs " + legs.length + " / pinned " + pinned + " / blind " + blind.length +
  " (baseline PM 13353 at 2fab3ad: 148 / 9 / 139 under the string predicate; 1 / 147 under this one)");
check(legs.length >= 145, "PIN-CENSUS the corpus is the one the card measured, not a shrinkage", "legs " + legs.length);
check(blind.length === 0 && pinned === legs.length,
  "PIN-CENSUS blind 0: every " + legs.length + " corpus legs pins, none blind", JSON.stringify(blind));

// ---- 2. the pin runs before the first request ---------------------------------------------------
const late = legs.filter((name) => {
  const source = readFileSync(path.join(here, name), "utf8");
  const at = source.search(PIN);
  const firsts = FIRST_REQUEST.map((needle) => source.indexOf(needle)).filter((i) => i >= 0);
  return firsts.length > 0 && at > Math.min(...firsts);
});
check(late.length === 0, "PIN-ORDER the pin precedes the first request in every leg", JSON.stringify(late));

// The fixture: a source with no reader must be counted blind, or the census above is decoration.
const fixtureSource = 'import fs from "node:fs";\n// --url but no pin\nawait fetch(process.env.CHQ_BASE + "/api/version");\n';
check(!PIN.test(fixtureSource), "PIN-FIXTURE the scan sees a blind leg when one exists", JSON.stringify(fixtureSource));

// ---- 3. the runner exports the literal ----------------------------------------------------------
const runnerSource = readFileSync(HARNESS, "utf8");
check(/export CHQ_EXPECT="\$EXPECT"/.test(runnerSource), "PIN-RUNNER live-with-token.sh exports --expect as CHQ_EXPECT");

function stub() {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/version")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ commit: SHA, short: SHA.slice(0, 7), source: "stub" }));
      return;
    }
    if (req.url.startsWith("/api/leaderboard")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ total: 0, rows: [] }));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("the stub host serves no page");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    resolve({ server, base: "http://127.0.0.1:" + server.address().port });
  }));
}

function runNode(args, env, timeout = 120000, command = "node") {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...env },
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

const { server, base } = await stub();
try {
  // 3a. A real run through the runner: the leg must see the literal the probe enforced.
  const good = await runNode(
    [HARNESS, "--url=" + base, "--expect=" + SHA.slice(0, 7), "--wait=5", "--label=pb560-pin", "--", process.execPath, ARM_LEG],
    { OPENCHQ_TEST_TOKEN: "arm-token", CHQ_EXPECT: "" },
    120000, "bash",
  );
  check(good.code === 0, "PIN-RUNNER-RUN the runner hands --expect to the leg as CHQ_EXPECT (rc 0)", "rc=" + good.code + "\n" + good.out.trim());
  check(/pin: pb560-arm-leg\.mjs 0123456789abcdef/.test(good.out), "PIN-RUNNER-RUN the leg's own pin line names the served sha", good.out.trim().split("\n").slice(-6).join("\n"));

  // 3b. A named corpus leg handed a literal the host does not serve: red ON THE PIN LINE, before it
  // measures. pb157a-air-bomb is used only as a carrier here - its own body never runs in this arm.
  const named = await runNode([path.join(here, "pb157a-air-bomb.mjs"), "--url=" + base],
    { CHQ_BASE: base, CHQ_EXPECT: OTHER, E2E_URL: "" }, 90000);
  const pinLine = named.out.split("\n").find((line) => line.startsWith("PIN_FAIL pb157a-air-bomb.mjs served: " + SHA + " expect: " + OTHER));
  check(named.code === 2, "PIN-NAMED a named leg refuses the wrong build with exit 2 before it measures", "rc=" + named.code + "\n" + named.out.trim());
  check(Boolean(pinLine), "PIN-NAMED the pin line names the leg and carries both shas", named.out.trim().slice(0, 400));
  check(!/^(PASS|FAIL) /m.test(named.out), "PIN-NAMED the refused run printed no check line", named.out.trim().slice(0, 400));

  // 3c. No literal, no compare - but a NAMED skip, and the leg carries on measuring.
  const absent = await runNode([ARM_LEG, "--url=" + base],
    { CHQ_BASE: base, CHQ_EXPECT: "", E2E_URL: "", OPENCHQ_TEST_TOKEN: "arm-token" });
  check(/^pin: absent SKIP pb560-arm-leg\.mjs \(CHQ_EXPECT unset; served /m.test(absent.out),
    "PIN-ABSENT an unset pin is a named skip, never a silent pass", "rc=" + absent.code + "\n" + absent.out.trim());
  check(absent.code === 0 && /ARM_LEG OK/.test(absent.out), "PIN-ABSENT the leg still measures after the skip", absent.out.trim());
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log("");
if (failures.length) {
  console.log("PB560_PIN_ARMS FAIL " + failures.length + " (" + failures.join(", ") + ")");
  process.exit(1);
}
console.log("PB560_PIN_ARMS OK " + (checks - failures.length) + "/" + checks);
