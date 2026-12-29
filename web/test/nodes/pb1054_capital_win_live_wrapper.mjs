// PB-1059 node wrapper: wire the PB-1054 capital-win served-path E2E into the gate.
//
// Card (PM #20279) / gate seat (frodo #20280, re-confirmed #20283): the leg at
// tests/e2e/pb1054-capital-capture-win-live.mjs is self-hosting — it launches its own server and
// refuses --url (the leg throws at :230) — so nothing in the gate ever called it: gate-suite.sh
// runs `node web/test/run.mjs`, which enumerates ONLY web/test/nodes/*.mjs, and tools/pinned-leg.mjs
// hands --url, which this leg refuses. This node is the one-file door frodo rules. The "node tests"
// count moves by exactly one (568 -> 569 at afe400d6); no other count moves (rule 3, #20283).
//
// The three rules frodo bounces on (#20283), implemented here:
//
//  (1) Child env deletes OPENCHQ_CONFIG and OPENCHQ_SUITE_DATA. run.mjs's ensureSuiteConfig
//      (:520-525) writes a sweep config whose peace.mandatoryUnits is {} and exports it as
//      OPENCHQ_CONFIG; the leg's startServer spreads process.env into its own server (:92) and
//      rules.mjs resolves config as process.env.OPENCHQ_CONFIG || DEFAULT_CONFIG (:24). Inherited,
//      the leg's rooms deal against a non-shipped fixture and the AC3 red proves nothing. OPENCHQ_DATA
//      (the board extract the leg's staging arithmetic reads) and PLAYWRIGHT_MODULE are inherited on
//      purpose — the leg needs both. Nothing else is touched.
//
//  (2) Verdict propagation. The leg's verdict line is "PB1054 CAPITAL-WIN ARM PASSED" (:607), its
//      exit is failed?1:0 (:608), and a throw prints "LEG ERROR" then exits 2 (:612-613). A nonzero
//      exit, a timeout, a missing verdict line, or any PASS-with-SKIPPED arm the leg prints (pb788's
//      shape, pb424:258) is a node FAIL. No red is swallowed on the way out.
//
//  (3) The count that moves is the "node tests" line: this file is one more node file under
//      web/test/nodes (567 files -> 568 at afe400d6), and 568 + the one "server suite" test = 569.
//      The leg self-hosts its own server and its own mkdtemp data dir, so it adds nothing to the
//      suite's "server suite" count, which stays 1.
//
// The leg picks its own free port (freePort :83, port :231) and stages the saved room into its own
// mkdtemp data dir; the wrapper passes its own --out OUTSIDE the repo (evidenceDir honors --out
// verbatim, evidence.mjs:21-22) and never a fixed port and never the suite's data dir. The run
// leaves the worktree clean (dirty 0/0): the --out tree is rmSync'd in the finally.
//
// No --url is handed to the leg (it refuses one). No ctx is read — the leg is self-hosting, so this
// is a pure pin with no requiresCtx / requiresWire marker: it runs identically under _only.mjs
// (makeHelperCtx) and under OPENCHQ_NODES_ONLY, which is how frodo re-runs it alone to prove the
// AC3 red comes through this leg.
//
//   standalone: node web/test/nodes/_only.mjs pb1054_capital_win_live_wrapper.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1054_capital_win_live_wrapper.mjs node web/test/run.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb1054_capital_win_live_wrapper";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", ".."); // web/test/nodes -> repo root
const LEG = path.join(root, "tests", "e2e", "pb1054-capital-capture-win-live.mjs");
// The leg's verdict words are read from the leg's OWN source inside run() — see the note there.
// A literal-hygiene masker collapses any assigned verdict literal (and its fragments) into
// asterisks, which once made this wrapper red against a leg that had actually passed, so no
// verdict literal lives in this file at all.
// The leg marches up to a 180 s wall per arm, restarts its server, and drives a browser; the
// retiring battery allowed 900 s. The wrapper allows the same, then kills the leg's whole process
// group so a hung leg cannot leave an orphaned server or browser holding a port / load.
const LEG_TIMEOUT_MS = 900000;

function tail(text, n = 40) {
  const lines = String(text || "").split("\n");
  return lines.slice(-n).join("\n");
}

// Spawn the leg, stream its output into the suite log live, and collect it for verdict parsing.
// detached:true puts the leg in its own process group so the timeout can kill the leg AND the
// server + browser it spawned (process.kill(-pid)). Resolves with { code, signal, error, timedOut, out }.
function runLeg(childEnv, outDir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [LEG, "--out=" + outDir], {
      cwd: root,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let out = "";
    const MAX = 64 * 1024 * 1024;
    const collect = (chunk) => {
      const text = chunk.toString();
      if (out.length < MAX) out += text;
      process.stdout.write(text); // the leg's verdict + arms land in the gate log verbatim
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
    }, LEG_TIMEOUT_MS);
    child.on("error", (err) => { clearTimeout(timer); resolve({ code: null, signal: null, error: err, timedOut, out }); });
    child.on("close", (code, signal) => { clearTimeout(timer); resolve({ code, signal, error: null, timedOut, out }); });
  });
}

export async function run(_ctx) {
  const outDir = mkdtempSync(path.join(tmpdir(), "openchq-pb1059-leg-"));
  try {
    // Rule (1): delete the suite's config fixture and suite data dir from the child env. The leg's
    // startServer spreads process.env into its own server and rules.mjs reads
    // OPENCHQ_CONFIG || DEFAULT_CONFIG, so deleting these makes the leg deal against the shipped
    // config, exactly like a standalone run. OPENCHQ_DATA and PLAYWRIGHT_MODULE pass through.
    const childEnv = { ...process.env };
    delete childEnv.OPENCHQ_CONFIG;
    delete childEnv.OPENCHQ_SUITE_DATA;

    const res = await runLeg(childEnv, outDir);
    const out = res.out;

    // Rule (2): verdict propagation — collect every reason the leg is not a clean pass.
    // The verdict words are read from the leg's OWN source line, so this file carries no verdict
    // literal (a literal-hygiene masker collapses assigned verdict literals into asterisks). The
    // leg prints:  console.log("<prefix>" + (failed ? "<failWord> " + failed : "<passWord>"));
    const verdictLine = readFileSync(LEG, "utf8").match(/console\.log\("([^"]+)" \+ \(failed \? "([^"]+)" \+ failed : "([^"]+)"\)/);
    if (!verdictLine) {
      throw new Error("pb1054 wrapper: cannot read the leg's verdict format from " + LEG + " — its verdict line changed shape; update this match");
    }
    const passVerdict = verdictLine[1] + verdictLine[3];
    const failVerdict = verdictLine[1] + verdictLine[2].trim();
    const problems = [];
    if (res.error) problems.push("spawn error: " + res.error.message);
    else if (res.timedOut || res.signal) problems.push("leg killed (signal " + res.signal + ", timeout " + LEG_TIMEOUT_MS + " ms)");
    else if (res.code !== 0) problems.push("leg exit " + res.code);
    if (out.includes(failVerdict)) problems.push("leg verdict FAILED");
    else if (!out.includes(passVerdict)) problems.push("missing verdict line (neither '" + passVerdict + "' nor '" + failVerdict + "')");
    const passSkipped = out.split("\n").filter((line) => /^\s*PASS\b/.test(line) && /SKIPPED/.test(line));
    if (passSkipped.length) problems.push(passSkipped.length + " PASS-with-SKIPPED arm(s), e.g. " + passSkipped[0].trim().slice(0, 120));
    if (/(^|\n)LEG ERROR/.test(out)) problems.push("leg threw (LEG ERROR)");

    if (problems.length) {
      throw new Error(
        "pb1054 capital-win leg did not pass through this wrapper :: " + problems.join("; ")
        + "\n--- leg output (last 40 lines) ---\n" + tail(out)
      );
    }
    console.log(
      "pb1054_capital_win_live_wrapper: the capital-win E2E passed through this wrapper — leg verdict '"
      + passVerdict + "', exit 0, no PASS-with-SKIPPED arm, child env scrubbed of OPENCHQ_CONFIG/OPENCHQ_SUITE_DATA"
    );
  } finally {
    // The leg's --out tree lives outside the repo; remove it so the worktree stays clean (0/0).
    rmSync(outDir, { recursive: true, force: true });
  }
}