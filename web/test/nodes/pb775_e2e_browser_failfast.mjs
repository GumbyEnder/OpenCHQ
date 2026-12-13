// PB-775 node leg: the live leg refuses to start without a browser, and says so in one sentence.
//
// What breaks without this file: `tests/e2e/run.mjs` called `chromium.launch()` bare. On a host
// whose cached browser build does not match the installed package (a fresh worktree, or a cache
// that predates `npx playwright install`), the launcher answered with its install banner and a
// stack, the process died with rc=1, and the surviving log ended on the banner - so a leg that
// never reached its first check was reported as a red leg, and the 04:26 PB-761 run was read as a
// product red instead of a setup miss.
//
// The rule: a missing browser is a SETUP miss with one cure, so the leg prints exactly
//
//   Playwright browser missing: run npx playwright install chromium
//
// and exits 2 (run.mjs's bad-invocation code), before the first fetch and before signIn. The
// launcher's own error text is classified in ONE place (tests/e2e/playwright.mjs).
//
// Arms:
//   a. spawn `node tests/e2e/run.mjs --url=...` with PLAYWRIGHT_BROWSERS_PATH pointed at an EMPTY
//      directory: rc 2, the sentence exactly once, no install banner, and no PASS/FAIL check line -
//      the run never reached the first check, which is the point.
//   b. the classifier: the launcher's banner and its direct "Executable doesn't exist" both read as
//      missing, while an unrelated launch error (a refused connection, a closed target) does not -
//      so arm (b) is the CONTROL that keeps (a) from passing on any error at all.
//
// Mutants this is built to red (battery beside it):
//   M-1-banner-passes-through   the try/catch removed; launch throws as before   -> arm a
//   M-2-exit-one                the exit code changed to 1                       -> arm a
//   M-3-classifier-eats-all     browserMissingError always true                  -> arm b

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb775_e2e_browser_failfast";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const e2eDir = path.join(root, "tests", "e2e");
const WANT = "Playwright browser missing: run npx playwright install chromium";

function fail(message) {
  throw new Error(message);
}

function must(condition, message) {
  if (!condition) fail(message);
}

// The same search playwright.mjs documents, done here only to hand the CHILD a module when the
// worktree has no local install. No absolute machine path is written down: every candidate is
// derived from this checkout or the home directory's own layout.
function playwrightModule() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    path.join(e2eDir, "node_modules", "playwright", "index.mjs"),
    path.join(root, "node_modules", "playwright", "index.mjs"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  let names = [];
  try {
    names = readdirSync(path.join(os.homedir(), "agents")).filter((n) => n.startsWith("agent-relay"));
  } catch {
    return null;
  }
  for (const dir of names.sort()) {
    const candidate = path.join(os.homedir(), "agents", dir, "node_modules", "playwright", "index.mjs");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function runLeg(env) {
  const proc = spawnSync(process.execPath, [path.join(e2eDir, "run.mjs"), "--url=http://127.0.0.1:9"], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 120000,
  });
  const out = String(proc.stdout || "") + String(proc.stderr || "");
  return { rc: typeof proc.status === "number" ? proc.status : -1, out };
}

export async function run(ctx) {
  const module = playwrightModule();
  if (!module) {
    // Not a pass and not a failure: the arm grades the launcher's error handling, and with no
    // Playwright module on this host there is no launcher to grade.
    ctx.skip("no Playwright module resolves on this host (install it in tests/e2e to grade PB-775)");
    return;
  }

  const empty = mkdtempSync(path.join(os.tmpdir(), "pb775-no-browser-"));
  let result;
  try {
    result = runLeg({ PLAYWRIGHT_MODULE: module, PLAYWRIGHT_BROWSERS_PATH: empty, CHQ_EXPECT: "" });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }

  // (a) the fail-fast: exit 2, one sentence, no banner, no check line.
  must(result.rc === 2, "a. missing browser: expected rc 2, got rc " + result.rc + " :: " + result.out.slice(-600));
  const lines = result.out.split("\n").map((line) => line.trim()).filter(Boolean);
  const said = lines.filter((line) => line === WANT);
  must(said.length === 1, "a. missing browser: the sentence appears " + said.length + " times, want once :: " + result.out.slice(-600));
  must(!/Looks like Playwright was just installed/i.test(result.out),
    "a. missing browser: the install banner still reached the log :: " + result.out.slice(-600));
  must(!/^PASS |^FAIL /m.test(result.out),
    "a. missing browser: the leg reached a check before failing fast :: " + result.out.slice(-600));

  // (b) the control: the classifier takes the launcher's own wording and refuses anything else.
  const { browserMissingError } = await import(pathToFileURL(path.join(e2eDir, "playwright.mjs")).href);
  const banner = "browserType.launch: Executable doesn't exist at /home/x/.cache/ms-playwright/" +
    "chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell\n" +
    "╔══════════════════════════════════════════════════════╗\n" +
    "║ Looks like Playwright was just installed or updated. ║\n" +
    "╚══════════════════════════════════════════════════════╝\n" +
    "Please run the following command to download new browsers:\n\n    npx playwright install\n";
  must(browserMissingError(new Error(banner)), "b. classifier: the launcher's own banner does not read as a missing browser");
  must(browserMissingError(new Error("browserType.launch: Executable doesn't exist at /nowhere")),
    "b. classifier: the direct 'Executable doesn't exist' miss is not recognized");
  must(!browserMissingError(new Error("browserType.launch: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9")),
    "b. classifier: a refused connection was swallowed as a missing browser");
  must(!browserMissingError(new Error("Target page, context or browser has been closed")),
    "b. classifier: a closed target was swallowed as a missing browser");
  must(!browserMissingError(null), "b. classifier: a null error was swallowed as a missing browser");
}
