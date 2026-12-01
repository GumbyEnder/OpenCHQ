// Node pin: PB-440 — the two debug dumps are flag AND a test credential, not flag alone.
//
// Room 11663 (the AC): the flag test stays FIRST so a flag-off host still answers 404 on every
// route; the credential test comes SECOND. On a debug-on server with OPENCHQ_TEST_TOKEN set:
// no cookie 403, garbage cookie 403, a well-formed cookie for a dead session 403, a real
// is_test=0 cookie 403, a real is_test=1 cookie 200. No Authorization-header arm.
//
// The credential is either the host's own test secret in `x-openchq-test-account` (the header the
// register path already uses, which is how the loopback legs that read the dumps authenticate) or
// a session cookie whose account carries users.is_test. PM 11679: a header that is PRESENT but does
// not match the host's set, non-empty secret short-circuits to 403 before the cookie is read, so a
// wrong secret cannot ride a marked cookie in; that pair is graded below.
//
// full-match.mjs (tests/e2e) also reads /api/debug/room, but only from its stall dump, and it
// tolerates !ok ("no debug endpoint on this host") - on a debug-on host with no credential that read
// records 403 instead of the payload, and that is accepted as is (PM 11679).
//
// This node starts its OWN servers, because the suite's harness server must stay flag-off:
// debug_room.mjs grades that default and refuses to run when the flag is set. Two phases:
//   A) OPENCHQ_DEBUG unset -> both routes 404 with the "debug is off" sentence, with and without
//      a credential (the credential alone must not open a dark host);
//   B) OPENCHQ_DEBUG=1 and OPENCHQ_TEST_TOKEN set -> the five cookie arms, the secret arm, and the
//      mixed arms that pin the short-circuit (wrong header + any cookie = 403);
// The inventory is asserted from the source in this leg: exactly two /api/debug/* routes, and in
// each one the flag test precedes the credential test.
//
// What fails if this node is removed:
//   - the credential check is dropped and the flag alone lets the census out (403 -> 200);
//   - a garbage secret falls through to the cookie branch instead of being refused;
//   - an ordinary player's own session is accepted because "signed in" was mistaken for "test";
//   - a dead session is accepted because a well-formed cookie was mistaken for a live one;
//   - a third debug route lands unbilled, or the credential gate is moved above the flag.
export const name = "pb440_debug_token";

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const TOKEN = "openchq-local-debug-token-pin-1";
const HEADER = "x-openchq-test-account";
const ROUTES = ["/api/debug/presence", "/api/debug/room"];

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

// one-shot server: start on a free port, run, kill. `flag` decides whether the debug routes are on;
// `token` is the host's test secret (undefined = the host holds none at all).
async function withServer(flag, dataDir, fn, token = TOKEN) {
  const port = await freePort();
  const env = {
    ...process.env,
    OPENCHQ_WEB_HOST: "127.0.0.1",
    OPENCHQ_WEB_PORT: String(port),
    OPENCHQ_WEB_DATA: dataDir,
  };
  if (token === null) delete env.OPENCHQ_TEST_TOKEN;
  else env.OPENCHQ_TEST_TOKEN = token;
  if (flag) env.OPENCHQ_DEBUG = "1";
  else delete env.OPENCHQ_DEBUG;
  const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("server did not start: " + log));
      }, 8000);
      child.stdout.on("data", (chunk) => {
        log += chunk.toString();
        if (log.includes("OpenCHQ web shell")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on("data", (chunk) => { log += chunk.toString(); });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error("server exited " + code + ": " + log));
      });
    });
    return await fn("http://127.0.0.1:" + port);
  } finally {
    child.kill("SIGTERM");
  }
}

async function probe(base, pathName, headers = {}) {
  const res = await fetch(base + pathName, { headers });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

async function register(base, username, headers = {}) {
  const res = await fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ username, password: "pin-test-pass" }),
  });
  const body = await res.json().catch(() => null);
  const cookie = res.headers.get("set-cookie") || "";
  const session = (cookie.match(/openchq_session=([^;]+)/) || [])[1] || "";
  return { status: res.status, body, session, cookie };
}

// The AC pins the inventory as a count, not a list: a third route must red this leg.
function gradeSource({ fail }) {
  const src = readFileSync(path.join(root, "web", "server", "main.mjs"), "utf8");
  const seen = new Map();
  const re = /url\.pathname === "(\/api\/debug\/[a-z]+)"/g;
  let m;
  while ((m = re.exec(src))) {
    const route = m[1];
    const from = m.index;
    const tryAt = src.indexOf("try {", from);
    const head = src.slice(from, tryAt >= 0 ? tryAt : src.length);
    seen.set(route, {
      flagFirst: head.includes("OPENCHQ_DEBUG") && head.includes("debugCaller") &&
        head.indexOf("OPENCHQ_DEBUG") < head.indexOf("debugCaller"),
    });
  }
  const routes = [...seen.keys()].sort();
  if (routes.length !== 2 || routes.join(",") !== ROUTES.slice().sort().join(",")) {
    fail("the /api/debug route inventory is " + JSON.stringify(routes) + ", expected exactly " + JSON.stringify(ROUTES));
  }
  for (const [route, shape] of seen) {
    if (!shape.flagFirst) fail(route + " does not run the OPENCHQ_DEBUG test before the credential test");
  }
}

export async function run(ctx) {
  const { fail } = ctx;
  gradeSource(ctx);
  const stamp = Date.now().toString(36).slice(-6);

  // ---- phase A: flag off, with and without a credential, is 404 on every route ----------------
  const darkDir = mkdtempSync(path.join(tmpdir(), "openchq-pb440dark-"));
  try {
    await withServer(false, darkDir, async (base) => {
      for (const route of ROUTES) {
        for (const [label, headers] of [["no credential", {}], ["with the host secret", { [HEADER]: TOKEN }]]) {
          const res = await probe(base, route + (route.endsWith("/room") ? "?id=none" : ""), headers);
          if (res.status !== 404) fail("flag-off " + route + " (" + label + "): expected 404, got " + res.status);
          if (!/debug is off/i.test(String(res.body && res.body.error))) {
            fail("flag-off " + route + " (" + label + ") did not answer with the flag sentence: " + JSON.stringify(res.body));
          }
        }
      }
    });
  } finally {
    rmSync(darkDir, { recursive: true, force: true });
  }

  // ---- phase B: flag on, the five cookie arms plus the host secret ------------------------------
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb440-"));
  try {
    await withServer(true, dataDir, async (base) => {
      // no credential at all
      for (const route of ROUTES) {
        const res = await probe(base, route + (route.endsWith("/room") ? "?id=none" : ""));
        if (res.status !== 403) fail("no credential on " + route + ": expected 403, got " + res.status);
        if (!/test secret|test account/i.test(String(res.body && res.body.error))) {
          fail("the refusal on " + route + " does not say what a caller must send: " + JSON.stringify(res.body));
        }
      }

      // a garbage secret: refused, and it does not fall through to the cookie branch
      for (const route of ROUTES) {
        const res = await probe(base, route + (route.endsWith("/room") ? "?id=none" : ""), { [HEADER]: "not-this-host's-secret" });
        if (res.status !== 403) fail("a garbage secret on " + route + ": expected 403, got " + res.status);
      }

      // a garbage cookie, and a well-formed cookie no session owns
      const garbage = await probe(base, ROUTES[0], { cookie: "openchq_session=garbage" });
      if (garbage.status !== 403) fail("a garbage cookie: expected 403, got " + garbage.status);
      const forged = "9f".repeat(24);
      const unknown = await probe(base, ROUTES[0], { cookie: "openchq_session=" + forged });
      if (unknown.status !== 403) fail("a well-formed cookie for no session: expected 403, got " + unknown.status);

      // the host's own secret: allowed, and the route runs past the gate on its own terms
      const census = await probe(base, "/api/debug/presence", { [HEADER]: TOKEN });
      if (census.status !== 200) fail("the host's test secret was refused: " + census.status + " " + JSON.stringify(census.body));
      if (!census.body || !Array.isArray(census.body.online)) fail("the census body lost its shape: " + JSON.stringify(census.body));
      const room = await probe(base, "/api/debug/room?id=none", { [HEADER]: TOKEN });
      if (room.status !== 404 || String(room.body && room.body.error) !== "no such room") {
        fail("an authorized room read of a missing room: " + room.status + " " + JSON.stringify(room.body));
      }

      // an ordinary player's session: signed in is not the same as test
      const ordinary = await register(base, "pinord" + stamp);
      if (ordinary.status !== 200 || !ordinary.session) fail("an ordinary account did not register: " + JSON.stringify(ordinary.body));
      if (ordinary.body && ordinary.body.test !== false) fail("an ordinary registration came back marked: " + JSON.stringify(ordinary.body));
      for (const route of ROUTES) {
        const res = await probe(base, route + (route.endsWith("/room") ? "?id=none" : ""), { cookie: "openchq_session=" + ordinary.session });
        if (res.status !== 403) fail("an ordinary session on " + route + ": expected 403, got " + res.status);
      }

      // a test account's session: the other half of the same rule
      const marked = await register(base, "pintest" + stamp, { [HEADER]: TOKEN });
      if (marked.status !== 200 || marked.body.test !== true || !marked.session) {
        fail("a marked registration did not come back marked with a session: " + JSON.stringify(marked.body));
      }
      const asTest = await probe(base, "/api/debug/presence", { cookie: "openchq_session=" + marked.session });
      if (asTest.status !== 200) fail("a marked session was refused: " + asTest.status + " " + JSON.stringify(asTest.body));

      // PM 11679: a header that is present and wrong short-circuits to 403 BEFORE the cookie is read,
      // so it cannot ride a marked cookie in, and it is not silently ignored for a marked caller.
      const mixedMarked = await probe(base, "/api/debug/presence", { [HEADER]: "not-this-host's-secret", cookie: "openchq_session=" + marked.session });
      if (mixedMarked.status !== 403) {
        fail("a wrong secret with a marked session: expected 403 (the header short-circuits), got " + mixedMarked.status + " " + JSON.stringify(mixedMarked.body));
      }
      const mixedOrdinary = await probe(base, "/api/debug/presence", { [HEADER]: "not-this-host's-secret", cookie: "openchq_session=" + ordinary.session });
      if (mixedOrdinary.status !== 403) {
        fail("a wrong secret with an ordinary session: expected 403, got " + mixedOrdinary.status + " " + JSON.stringify(mixedOrdinary.body));
      }
      // The matching secret with an ordinary cookie is still a pass: the header IS the credential.
      const secretOrdinary = await probe(base, "/api/debug/presence", { [HEADER]: TOKEN, cookie: "openchq_session=" + ordinary.session });
      if (secretOrdinary.status !== 200) {
        fail("the host secret with an ordinary session: expected 200, got " + secretOrdinary.status + " " + JSON.stringify(secretOrdinary.body));
      }

      // a well-formed cookie for a DEAD session: the account still exists, the session does not
      const dead = await register(base, "pindead" + stamp, { [HEADER]: TOKEN });
      if (dead.status !== 200 || dead.body.test !== true || !dead.session) {
        fail("the dead-session account did not register marked: " + JSON.stringify(dead.body));
      }
      const out = await fetch(base + "/api/logout", { method: "POST", headers: { cookie: "openchq_session=" + dead.session } });
      if (out.status !== 200) fail("the logout that should kill the session answered " + out.status);
      for (const route of ROUTES) {
        const res = await probe(base, route + (route.endsWith("/room") ? "?id=none" : ""), { cookie: "openchq_session=" + dead.session });
        if (res.status !== 403) fail("a dead session on " + route + ": expected 403, got " + res.status);
      }
    });
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }

  // ---- phase C: flag on, but the host holds NO test secret: the secret branch cannot open --------
  // PM 11673: if OPENCHQ_TEST_TOKEN is unset or empty, that branch must reject, so an empty header
  // (or any header) never matches and does not fall through to a cookie it did not supply.
  for (const [state, secret] of [["unset", null], ["empty", ""]]) {
    const bareDir = mkdtempSync(path.join(tmpdir(), "openchq-pb440nosecret" + state + "-"));
    try {
      await withServer(true, bareDir, async (base) => {
        for (const [label, headers] of [["empty header", { [HEADER]: "" }], ["any header", { [HEADER]: TOKEN }], ["no header", {}]]) {
          const res = await probe(base, "/api/debug/presence", headers);
          if (res.status !== 403) fail("a host with " + state + " OPENCHQ_TEST_TOKEN let " + label + " through: expected 403, got " + res.status);
        }
        // And the registration path agrees: that host cannot mint a marked account from a header.
        const mint = await register(base, "pinnosecret" + state + stamp, { [HEADER]: TOKEN });
        if (mint.status !== 400 || !/no test-account secret/i.test(String(mint.body && mint.body.error))) {
          fail("a host with " + state + " OPENCHQ_TEST_TOKEN did not refuse a test registration outright: " + mint.status + " " + JSON.stringify(mint.body));
        }
      }, secret);
    } finally {
      rmSync(bareDir, { recursive: true, force: true });
    }
  }
}
