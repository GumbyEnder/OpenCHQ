// PB-422: register a live leg's account so the SERVER marks it as a test account.
//
// The marker is not a name pattern and not a field the caller can set: the leg sends the token the
// host holds (OPENCHQ_TEST_TOKEN) in `x-openchq-test-account`, the server compares it with its own
// secret, and writes `users.is_test = 1`. A host with no secret refuses the token, so a leg can never
// fall through to "registered, ranked anyway" - registerTestAccount throws with the server's sentence.
//
// Why a fetch and not the page's register form: the form posts only the two fields, and adding a
// hidden test field to the page would put the token in front of every player. The fetch is same-origin,
// so the session cookie the server sets is the page's cookie; one reload boots the SPA signed in.
//
//   const token = GIVEN ? liveTestToken() : LOCAL_TEST_TOKEN;   // the two modes
//   await registerTestAccount(page, { username: name, password, token });

// The token a leg's OWN server holds. A fixture, not a secret: it only ever reaches a server the leg
// spawned itself with its own throwaway data dir.
export const LOCAL_TEST_TOKEN = "openchq-local-leg-token-1";

// The token the deployed host holds. Required for --url runs: an empty value is a FAIL line in the
// leg, never a quiet ordinary account.
export function liveTestToken(env = process.env) {
  return String(env.OPENCHQ_TEST_TOKEN || "");
}

// Spread into the leg's own server spawn: both sides of the comparison then hold the same fixture.
export function localServerEnv(extra = {}) {
  return { ...extra, OPENCHQ_TEST_TOKEN: LOCAL_TEST_TOKEN };
}

// PB-424: the ONE way a leg registers an account. A leg that points at a live host must go through
// the token path above; a leg that points at a loopback server (its own throwaway data dir) may use
// the page's form, because that row can never reach a ranked board. There is deliberately no third
// branch: a live base with no token throws here, before the page is touched.
export function isLoopback(base) {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(String(base || ""));
}

export async function registerLegAccount(page, { username, password, base, test = false }) {
  // PB-650: a leg that needs the TEST DOOR on its own loopback server (the pinned-deal soak) asks
  // for it here and gets the token path even on 127.0.0.1. The runner already exports the host's own
  // token (OPENCHQ_TEST_TOKEN) when it spawns the server with it, so the two sides hold one value;
  // without it the leg fails loudly rather than running a seed it cannot honour.
  if (isLoopback(base) && !test) {
    await page.fill("#register input[name=username]", username);
    await page.fill("#register input[name=password]", password);
    await page.click("#register button[type=submit]");
    return { test: false, local: true };
  }
  const token = liveTestToken();
  if (!token) {
    // AC (c): FAIL the leg loudly. Registering through the form here would mint an ordinary,
    // ranked account on a live host - the exact debt PB-422's cleanup had to remove by hand.
    throw new Error(
      "registerLegAccount: " + (isLoopback(base) ? "this leg asked for the test door on its own server"
        : "live leg " + base) + " and has no OPENCHQ_TEST_TOKEN, so it refuses to register an unmarked account"
        + (isLoopback(base) ? " (start the server with OPENCHQ_TEST_TOKEN, as run-soak.sh does)"
          : " (run it through live-with-token.sh)")
    );
  }
  const body = await registerTestAccount(page, { username, password, token });
  return { test: true, local: isLoopback(base), body };
}

export async function registerTestAccount(page, { username, password, token }) {
  if (!token) throw new Error("registerTestAccount: no test token (set OPENCHQ_TEST_TOKEN for a live host)");
  const result = await page.evaluate(async ({ username, password, token }) => {
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "content-type": "application/json", "x-openchq-test-account": token },
      body: JSON.stringify({ username, password }),
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }, { username, password, token });
  if (result.status !== 200) {
    throw new Error("test registration refused (" + result.status + "): " + JSON.stringify(result.body));
  }
  if (!result.body || !result.body.test) {
    throw new Error("the server accepted the registration but did not mark it as a test account: " + JSON.stringify(result.body));
  }
  // Behind the SPA's back: reload so the page boots with the session cookie the server just set.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  return result.body;
}
