// PB-506: the arm that keeps a live leg on the host it was told to grade.
//
// The defect (frodo 12344 §3, PM 12345 §3): tests/e2e/pb502-worldgen-live.mjs read its base from
// CHQ_BASE with a hard-coded fallback to production and never parsed argv, so
// `live-with-token.sh --url=http://127.0.0.1:8094 -- node .../pb502-worldgen-live.mjs` graded
// production. The runner's readiness read and BOARD delta described loopback; the leg graded a
// different server, and nothing in the log said so.
//
// The fix has one rule (tests/e2e/base.mjs) and three refusals:
//   * --url wins on the leg's argv; CHQ_BASE (exported by the runner) is the fallback; nothing else
//     is a default, so "no host named" is exit 64, never production;
//   * two named hosts that disagree are exit 65 (a stale E2E_URL in the shell against a fresh --url
//     is the same substitution bug);
//   * the runner refuses (exit 65) a leg argv naming a different host than the one it measured,
//     before the token check and before any request.
//
// Every arm below is a real invocation where it can be: the runner arms spawn the shell harness
// against two stub hosts that COUNT requests, so "the other server was never touched" is measured,
// not asserted from source. A-GREP has a fixture control, because a grep that cannot go red is
// decoration.
//
//   node tests/e2e/pb506-leg-url-arms.mjs
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASE_ENV_KEYS,
  EXIT_BASE_CONFLICT,
  EXIT_NO_BASE,
  BaseConflictError,
  NoBaseError,
  resolveBase,
} from "./base.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(here, "live-with-token.sh");
const PB502 = path.join(here, "pb502-worldgen-live.mjs");

// The legs live-with-token.sh runs, by name: each must take its base from the one rule.
const RUNNER_LEGS = [
  "pb427-copy-live.mjs",
  "pb428-era-name-live.mjs",
  "pb429-levels-live.mjs",
  "pb502-worldgen-live.mjs",
  "t034-absence-live.mjs",
  "t034-pages-live.mjs",
];
// Not a leg against a host: the fixture the PB-435 arms hand to the runner. Its job is to see the raw
// argv the runner produced, so it is exempt from the import and named here so it cannot drift in.
const RUNNER_FIXTURES = ["pb435-arm-leg.mjs"];

let checks = 0;
const failures = [];
function check(ok, label, detail = "") {
  checks += 1;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  console.log((ok ? "PASS " : "FAIL ") + label + (ok || !text ? "" : " :: " + text.slice(0, 400)));
  if (!ok) failures.push(label);
  return Boolean(ok);
}

function refuses(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

// ---- 1. the resolver: one rule, three answers ---------------------------------------------------
const A = "https://a.example";
const B = "http://127.0.0.1:9";

// A resolver that throws where this file expected a host is a RED ARM, not a dead instrument: without
// soft(), a mutant that removes --url would kill the battery at its first check and print no verdict
// (measured on M-2 the first time it ran).
const soft = (options) => {
  try {
    return { value: resolveBase(options) };
  } catch (error) {
    return { error };
  }
};
const argOnly = soft({ argv: ["node", "leg.mjs", "--url=" + A + "/"], env: {} });
check(argOnly.value === A, "A-ARG --url= wins and its trailing slash is normalised", argOnly.error && argOnly.error.message);
const argPair = soft({ argv: ["node", "leg.mjs", "--url", A], env: {} });
check(argPair.value === A, "A-ARG the pair form --url <host> is accepted by every leg that used argOf", argPair.error && argPair.error.message);
const envBase = soft({ argv: ["node", "leg.mjs"], env: { CHQ_BASE: A + "/" } });
check(envBase.value === A, "A-ENV the runner's CHQ_BASE is the fallback and is normalised", envBase.error && envBase.error.message);
const envOpen = soft({ argv: ["node", "leg.mjs"], env: { OPENCHQ_BASE: A + "/" } });
check(envOpen.value === A, "A-ENV OPENCHQ_BASE is read when CHQ_BASE is unset", envOpen.error && envOpen.error.message);

const conflictEnv = refuses(() => resolveBase({ argv: ["node", "leg.mjs", "--url=" + A], env: { CHQ_BASE: B } }));
check(conflictEnv instanceof BaseConflictError && conflictEnv.code === EXIT_BASE_CONFLICT,
  "A-CONFLICT --url and CHQ_BASE on different hosts refuses with exit " + EXIT_BASE_CONFLICT,
  conflictEnv && conflictEnv.message);
check(Boolean(conflictEnv) && conflictEnv.message.includes(A) && conflictEnv.message.includes(B),
  "A-CONFLICT the refusal names both hosts", conflictEnv && conflictEnv.message);

const conflictKeys = refuses(() => resolveBase({ argv: ["node", "leg.mjs"], env: { CHQ_BASE: A, E2E_URL: B } }));
check(conflictKeys instanceof BaseConflictError,
  "A-CONFLICT two environment spellings on different hosts also refuse", conflictKeys && conflictKeys.message);

const noBase = refuses(() => resolveBase({ argv: ["node", "leg.mjs"], env: {} }));
check(noBase instanceof NoBaseError && noBase.code === EXIT_NO_BASE,
  "A-NOBASE no host named refuses with exit " + EXIT_NO_BASE + " (no production default)",
  noBase && noBase.message);
check(Boolean(noBase) && /no default host/.test(noBase.message), "A-NOBASE the refusal says there is no default host");
check(BASE_ENV_KEYS.join(",") === "CHQ_BASE,OPENCHQ_BASE,E2E_URL",
  "A-NOBASE the environment spellings read are exactly " + BASE_ENV_KEYS.join("/"), BASE_ENV_KEYS);

// ---- 2. the source: pb502 no longer carries a production fallback --------------------------------
const pb502 = readFileSync(PB502, "utf8");
const productionDefault = /(?:\|\||=)\s*["'`]https?:\/\/[^"'`]*railway\.app/;
check(!productionDefault.test(pb502.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n")),
  "A-GREP pb502-worldgen-live.mjs has no production fallback in live code");
check(/const BASE = baseOrExit\(\)/.test(pb502), "A-GREP pb502 takes its base from base.mjs, not from an env chain");
// Fixture control: the same predicate must catch the line that was there before this card.
// Spelled in two pieces so this file is not itself a leg carrying the literal.
const OLD_LINE = 'const BASE = process.env.CHQ_BASE || process.env.OPENCHQ_BASE || "https://openchq-web-' + 'production.up.railway.app";';
check(productionDefault.test(OLD_LINE), "A-GREP the predicate catches the old fallback when it is present", OLD_LINE);

// ---- 3. corpus sweep: no other leg grew the same default ----------------------------------------
const legs = readdirSync(here).filter((name) => name.endsWith(".mjs"));
const offenders = [];
const mentionedOnly = [];
for (const name of legs) {
  const source = readFileSync(path.join(here, name), "utf8");
  const live = source.split("\n").filter((line) => {
    const trimmed = line.trim();
    return !trimmed.startsWith("//") && !trimmed.startsWith("*") && !trimmed.startsWith("/*");
  }).join("\n");
  if (productionDefault.test(live)) offenders.push(name);
  else if (/openchq-web-production/.test(source)) mentionedOnly.push(name);
}
check(offenders.length === 0, "A-SWEEP no leg assigns a production default", offenders);
console.log("INFO --url legs scanned: " + legs.length + "; production host named in comments/usage only: " +
  mentionedOnly.length + " (" + mentionedOnly.join(", ") + ")");

// The same one rule for every leg the runner runs.
const missingRule = RUNNER_LEGS.filter((name) => {
  const source = readFileSync(path.join(here, name), "utf8");
  return !/from "\.\/base\.mjs"/.test(source) || !/baseOrExit\(/.test(source);
});
check(missingRule.length === 0, "A-RULE every leg live-with-token.sh runs takes its base from ./base.mjs", missingRule);
const ghosts = RUNNER_LEGS.filter((name) => !existsSync(path.join(here, name)));
check(ghosts.length === 0, "A-RULE no RUNNER_LEGS entry names a file that is gone", ghosts);
const fixturesInRule = RUNNER_LEGS.filter((name) => RUNNER_FIXTURES.includes(name));
check(fixturesInRule.length === 0, "A-RULE the runner fixture is classified separately, not silently skipped", fixturesInRule);

// ---- 4. real invocations against stub hosts ------------------------------------------------------
function stub() {
  const state = { version: 0, board: 0, other: 0 };
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/version")) {
      state.version += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ commit: "0123456789abcdef0123456789abcdef01234567", short: "0123456", source: "stub" }));
      return;
    }
    if (req.url.startsWith("/api/leaderboard")) {
      state.board += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ total: 0, rows: [] }));
      return;
    }
    state.other += 1;
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, url: "http://127.0.0.1:" + server.address().port, state }));
  });
}

function run(file, args, env) {
  return new Promise((resolve) => {
    const child = spawn(file === "bash" ? "bash" : process.execPath, file === "bash" ? args : [path.join(here, file), ...args], { env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (rc) => resolve({ rc, out }));
  });
}

const baseEnv = { ...process.env, OPENCHQ_TEST_TOKEN: "arm-token" };
for (const key of BASE_ENV_KEYS) delete baseEnv[key];
// PB-558: the runner's pin must come from --expect in this arm file, never from the shell that runs it.
delete baseEnv.CHQ_EXPECT;
delete baseEnv.PB534_OUT;

const withStubs = async (fn) => {
  const a = await stub();
  const b = await stub();
  try {
    return await fn(a, b);
  } finally {
    await new Promise((r) => a.server.close(r));
    await new Promise((r) => b.server.close(r));
  }
};

// A-RUNNER: the runner hands the leg the host it measured, in both channels.
// A real leg file, not `node -e`: the runner appends --url=<host> to the END of the leg argv, and node
// reads a trailing --url=... as one of its own flags (rc 9). The temp file takes it the way a leg does.
const legDir = mkdtempSync(path.join(tmpdir(), "pb506-arms-"));
const legSaw = path.join(legDir, "leg-saw.mjs");
writeFileSync(legSaw, "console.log('LEGSAW ' + JSON.stringify({ env: process.env.CHQ_BASE || null, argv: process.argv.slice(2) }));\n");
const legGraded = path.join(legDir, "leg-graded.mjs");
writeFileSync(legGraded, "console.log('GRADED ' + process.argv.slice(2).join(' '));\n");
// PB-558: a leg that prints the pin it was handed, so "the runner forwarded --expect" is measured in
// the leg's own environment rather than read off the runner's source.
const legExpect = path.join(legDir, "leg-expect.mjs");
writeFileSync(legExpect, "console.log('LEGEXPECT ' + JSON.stringify({ pin: process.env.CHQ_EXPECT || null, env: process.env.CHQ_BASE || null }));\n");
await withStubs(async (a, b) => {
  const { rc, out } = await run("bash", [RUNNER, "--url=" + a.url, "--wait=5", "--", process.execPath, legSaw], baseEnv);
  check(rc === 0, "A-RUNNER the leg runs once the host is ready", "rc=" + rc + " " + out.trim().split("\n").slice(-1)[0]);
  const saw = (out.match(/LEGSAW (\{.*\})/) || [])[1];
  let parsed = null;
  try { parsed = JSON.parse(saw); } catch {}
  check(Boolean(parsed) && parsed.env === a.url, "A-RUNNER CHQ_BASE is the host the runner measured", saw);
  check(Boolean(parsed) && parsed.argv.includes("--url=" + a.url), "A-RUNNER the leg argv carries the same host", saw);
  check(b.state.version === 0 && b.state.board === 0 && b.state.other === 0, "A-RUNNER the other stub saw no request", b.state);
});

// A-EXPECT-FORWARDS (PB-558 iv): the pin the runner measured is the pin the leg grades with. Before
// the export, live-with-token.sh measured the right build and the leg graded blind - pb546's accepted
// row is the recorded case ("served c5c5e75 expect (none)" while the runner was handed --expect).
await withStubs(async (a, b) => {
  const { rc, out } = await run("bash",
    [RUNNER, "--url=" + a.url, "--expect=0123456", "--wait=5", "--", process.execPath, legExpect], baseEnv);
  check(rc === 0, "A-EXPECT-FORWARDS a leg runs under a pinned runner", "rc=" + rc + " " + out.trim().split("\n").slice(-1)[0]);
  const saw = JSON.parse((out.match(/LEGEXPECT (\{.*\})/) || [])[1] || "null");
  check(Boolean(saw) && saw.pin === "0123456", "A-EXPECT-FORWARDS CHQ_EXPECT is the runner's --expect", JSON.stringify(saw));
  check(Boolean(saw) && saw.env === a.url, "A-EXPECT-FORWARDS the host is still the one the runner measured", JSON.stringify(saw));
  check(b.state.version === 0 && b.state.board === 0 && b.state.other === 0, "A-EXPECT-FORWARDS the other stub saw no request", b.state);
});

// A-EXPECT-UNSET: no --expect is NO pin. The leg must see the variable absent (not ""), because five
// legs print "expect (none)" from exactly that distinction and pb506 itself sets CHQ_EXPECT="" for the
// unset path - forwarding an empty value would make the label a lie.
await withStubs(async (a) => {
  const { rc, out } = await run("bash", [RUNNER, "--url=" + a.url, "--wait=5", "--", process.execPath, legExpect], baseEnv);
  check(rc === 0, "A-EXPECT-UNSET a runner with no pin still runs the leg", "rc=" + rc);
  const saw = JSON.parse((out.match(/LEGEXPECT (\{.*\})/) || [])[1] || "null");
  check(Boolean(saw) && saw.pin === null, "A-EXPECT-UNSET an absent --expect leaves CHQ_EXPECT unset", JSON.stringify(saw));
});

// A-EXPECT-REDS (PB-558 iv): the leg's own guard is armed. Run a real leg with a pin the host does not
// serve, with the runner's probe bypassed: it must refuse by name BEFORE it measures, and the stub's
// counters must prove no board read and no registration followed.
await withStubs(async (a) => {
  const { rc, out } = await run("pb534-peace-nuke-live.mjs", ["--url=" + a.url],
    { ...baseEnv, CHQ_EXPECT: "deadbeefdeadbeef" });
  check(rc === 2, "A-EXPECT-REDS a leg whose served commit is not the pin exits 2", "rc=" + rc);
  check(/BAD_BUILD served 0123456789abcdef/.test(out) && out.includes("deadbeefdeadbeef"),
    "A-EXPECT-REDS the refusal names both shas", out.trim().split("\n").slice(-1)[0]);
  check(a.state.version === 1 && a.state.board === 0 && a.state.other === 0,
    "A-EXPECT-REDS nothing was measured after the refusal", a.state);
});

// A-RUNNER-MISMATCH (AC b): the runner is told A, the leg is told B. Refuse before any request.
await withStubs(async (a, b) => {
  const { rc, out } = await run("bash",
    [RUNNER, "--url=" + a.url, "--wait=5", "--", process.execPath, legGraded, "--url=" + b.url],
    baseEnv);
  check(rc === 65, "A-RUNNER-MISMATCH a leg --url that is not the runner's host exits 65", "rc=" + rc);
  check(/E_BASE_MISMATCH/.test(out) && out.includes(b.url) && out.includes(a.url),
    "A-RUNNER-MISMATCH the refusal names both hosts", out.trim().split("\n").slice(-1)[0]);
  check(!/GRADED/.test(out), "A-RUNNER-MISMATCH the leg never ran (no GRADED line)");
  check(a.state.version === 0 && a.state.board === 0, "A-RUNNER-MISMATCH the runner never polled the host it was told", a.state);
  check(b.state.version === 0 && b.state.board === 0 && b.state.other === 0, "A-RUNNER-MISMATCH the other server was never touched", b.state);
});

// A-LEG-MISMATCH (AC b): the real pb502 leg is told A, and the environment names B. It must refuse
// before it grades - measured by B's request counter, not by reading source.
await withStubs(async (a, b) => {
  const { rc, out } = await run("pb502-worldgen-live.mjs", ["--url=" + a.url],
    { ...baseEnv, CHQ_BASE: b.url, CHQ_EXPECT: "" });
  check(rc === 65, "A-LEG-MISMATCH pb502 refuses when --url and CHQ_BASE disagree", "rc=" + rc);
  check(/E_BASE_MISMATCH/.test(out), "A-LEG-MISMATCH the refusal is named, not a stack trace",
    out.trim().split("\n").slice(-1)[0]);
  check(!/r0 seat-list|PB502_LIVE_OK|registered live test account/.test(out),
    "A-LEG-MISMATCH no grading happened (no seat list, no registration)");
  check(b.state.version === 0 && b.state.board === 0 && b.state.other === 0,
    "A-LEG-MISMATCH the server it was NOT told to grade saw no request", b.state);
});

// A-LEG-NOBASE: no host anywhere is exit 64, and it never reaches production.
const noBaseRun = await run("pb502-worldgen-live.mjs", [], baseEnv);
check(noBaseRun.rc === 64, "A-LEG-NOBASE pb502 with no host exits 64", "rc=" + noBaseRun.rc);
check(/E_NO_BASE/.test(noBaseRun.out), "A-LEG-NOBASE the refusal names E_NO_BASE", noBaseRun.out.trim().split("\n").slice(-1)[0]);
check(!/PLAYWRIGHT_MISSING|registered live test account/.test(noBaseRun.out),
  "A-LEG-NOBASE it refused before loading a browser or registering anything");

// A-RUNNER-NOBASE: the runner still refuses a call without --url (its own contract, re-asserted here
// because this card edits the option parser).
const bareRunner = spawnSync("bash", [RUNNER, "--", "node", "-e", "process.exit(0)"], { env: baseEnv, encoding: "utf8" });
check(bareRunner.status === 64, "A-RUNNER-NOBASE the runner exits 64 with no --url", "status=" + bareRunner.status);

const passed = checks - failures.length;
console.log("");
if (failures.length) {
  console.log("PB506_ARMS RED " + failures.length + " of " + checks + " (" + failures.join(", ") + ")");
  process.exit(1);
}
console.log("PB506_ARMS OK " + passed + "/" + checks);
