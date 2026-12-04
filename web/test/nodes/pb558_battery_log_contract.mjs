// PB-558 node: a `--log` a battery parses must be a log file the gate can quote.
//
// The census (PB-558 note, measured at c5c5e75) found eleven mutant batteries that took `--log` and
// wrote nothing: six assigned the path and never read it again, five read only `<PREFIX>_LOG` from the
// environment that `battery()` never set. A gate row then quoted a file that did not exist, and the
// row's md5sum line came back empty.
//
// The fix is one place: `battery()` publishes the parsed path as `<PREFIX>_LOG` and installs a tee
// that also writes everything the battery prints. That covers every battery carded to the contract,
// including one copied from an offender later.
//
// This node is the guard, because the fix is invisible from any single battery's own run:
//   PB558-HARNESS-PUBLISH  battery() no longer publishes <PREFIX>_LOG  -> the env-only shape dies
//   PB558-HARNESS-TEE      battery() no longer tees stdout/stderr      -> the printed shape dies
//   PB558-NO-SELF-PARSE    a battery parses --log itself               -> a second, silent contract
//   PB558-ONE-CONTRACT     a battery names --log but skips battery()   -> a promise the flag can't keep
//   PB558-EMPIRICAL        a probe battery is run with --log and the file must hold its row
//   PB558-EXPECT-EXPORT    live-with-token.sh stops exporting CHQ_EXPECT while legs still read it
//
// The empirical arm is load-bearing: every static arm above still passes on a tee that opens the log
// and writes nothing, and that is exactly the failure the card is about.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb558_battery_log_contract";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const mutantsDir = path.join(root, "web", "test", "mutants");
const e2eDir = path.join(root, "tests", "e2e");
const runner = path.join(e2eDir, "live-with-token.sh");
const read = (dir, file) => readFileSync(path.join(dir, file), "utf8");
const fail = (message) => { throw new Error(message); };

export async function run(ctx) {
  const batteryFiles = readdirSync(mutantsDir).filter((f) => f.endsWith(".py") && f !== "_harness.py").sort();
  const harness = read(mutantsDir, "_harness.py");

  // ---- 1. the harness publishes the path and tees the rows --------------------------------------
  if (!/os\.environ\[prefix \+ "_LOG"\] = log/.test(harness)) {
    fail("PB558-HARNESS-PUBLISH _harness.battery no longer sets <PREFIX>_LOG, so every battery that " +
      "reads only the environment silently drops --log");
  }
  if (!/def start_log\(log\)/.test(harness) || !/sys\.stdout = tee/.test(harness)) {
    fail("PB558-HARNESS-TEE _harness no longer installs the stdout/stderr tee, so a battery that only " +
      "prints leaves an empty --log");
  }

  // ---- 2. no battery keeps a private --log parser ------------------------------------------------
  // The contract is battery()'s. A file that parses --log itself can exit 0 while writing nothing, and
  // that is the exact shape this card exists to remove.
  const selfParsers = batteryFiles.filter((file) => {
    const src = read(mutantsDir, file);
    return /startswith\(\s*"--log/.test(src) || /"--log="/.test(src) ||
      /add_argument\(\s*"--log/.test(src) || /"--log"\s+in\s+/.test(src);
  });
  if (selfParsers.length) {
    fail("PB558-NO-SELF-PARSE " + selfParsers.length + " battery file(s) parse --log outside " +
      "battery(): " + JSON.stringify(selfParsers));
  }

  // ---- 3. every battery that promises --log is inside the fix -------------------------------------
  // A file that never mentions --log is out of scope (and a caller that hands it one gets the harness's
  // exit-64 bad invocation, which is loud). A file that DOES mention --log must speak the contract: a
  // usage line promising --log on a battery that parses its own argv is the silent shape here.
  const mentionsLog = batteryFiles.filter((file) => /--log/.test(read(mutantsDir, file)));
  const outsiders = mentionsLog.filter((file) => {
    const src = read(mutantsDir, file);
    return !/from _harness import [^\n]*\bbattery\b/.test(src) || !/\bbattery\(/.test(src);
  });
  if (outsiders.length) {
    fail("PB558-ONE-CONTRACT " + outsiders.length + " battery file(s) name --log but never go through " +
      "_harness.battery(), so the flag does nothing for them: " + JSON.stringify(outsiders));
  }
  const outsideContract = batteryFiles.filter((file) => !mentionsLog.includes(file));

  // ---- 4. empirical: a probe battery run with --log leaves the file it promised --------------------
  const tmp = mkdtempSync(path.join(tmpdir(), "pb558-log-"));
  try {
    const probe = path.join(tmp, "pb558_probe_battery.py");
    const logPath = path.join(tmp, "nested", "probe.log");
    writeFileSync(probe,
      "import os\n" +
      "import sys\n" +
      "sys.path.insert(0, " + JSON.stringify(mutantsDir) + ")\n" +
      "from _harness import battery\n" +
      "WT, LOG = battery(\"pb558_probe\", env_prefix=\"PB558\")\n" +
      "print(\"PROBE_ROW log=%s env=%s\" % (LOG, os.environ.get(\"PB558_LOG\", \"(none)\")))\n" +
      "sys.stderr.write(\"PROBE_ERR one line on the failing stream\\n\")\n");
    let rc = 0;
    let out = "";
    try {
      out = execFileSync("python3", [probe, "--worktree", root, "--log", logPath],
        { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 });
    } catch (err) {
      rc = (err && err.status) || 1;
      out = String((err && err.stdout) || "") + String((err && err.stderr) || "");
    }
    if (rc !== 0) fail("PB558-EMPIRICAL the probe battery exited " + rc + ": " + out.trim());
    if (!existsSync(logPath)) {
      fail("PB558-EMPIRICAL --log " + logPath + " was parsed and no file was written (the verdict " +
        "was: rc=0 and an empty md5sum line in the gate row)");
    }
    const logged = readFileSync(logPath, "utf8");
    if (!/^worktree=.*HEAD=[0-9a-f]{7,40}$/m.test(logged)) {
      fail("PB558-EMPIRICAL the log does not open with the battery head line: " + JSON.stringify(logged.slice(0, 200)));
    }
    if (!logged.includes("PROBE_ROW log=" + logPath + " env=" + logPath)) {
      fail("PB558-EMPIRICAL the printed row is not in the log: " + JSON.stringify(logged.slice(0, 400)));
    }
    if (!logged.includes("PROBE_ERR one line on the failing stream")) {
      fail("PB558-EMPIRICAL stderr is not in the log, so a red battery's own FAIL line would be lost");
    }
    if (!out.includes("PROBE_ROW")) {
      fail("PB558-EMPIRICAL the tee swallowed stdout instead of duplicating it: " + JSON.stringify(out.slice(0, 200)));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // ---- 5. the runner forwards the pin its legs read ------------------------------------------------
  const expectReaders = readdirSync(e2eDir)
    .filter((f) => f.endsWith(".mjs"))
    .filter((f) => /process\.env\.CHQ_EXPECT/.test(read(e2eDir, f)))
    .sort();
  if (!existsSync(runner)) fail("PB558-EXPECT-EXPORT live-with-token.sh is gone from tests/e2e");
  const runnerSrc = readFileSync(runner, "utf8");
  if (expectReaders.length && !/\[ -n "\$EXPECT" \] && export CHQ_EXPECT="\$EXPECT"/.test(runnerSrc)) {
    fail("PB558-EXPECT-EXPORT live-with-token.sh does not export CHQ_EXPECT, so " +
      expectReaders.length + " leg(s) grade with the pin unset: " + JSON.stringify(expectReaders));
  }
  if (/^\s*export CHQ_EXPECT="\$EXPECT"\s*$/m.test(runnerSrc) && !/\[ -n "\$EXPECT" \]/.test(runnerSrc)) {
    fail("PB558-EXPECT-EXPORT the runner exports an empty CHQ_EXPECT, which turns the legs' " +
      "\"expect (none)\" label into a lie");
  }

  console.log("INFO PB558 batteries=" + batteryFiles.length + " log-contract=" + mentionsLog.length +
    " expect-readers=" + expectReaders.length + " (" + expectReaders.join(", ") + ")" +
    (outsideContract.length ? " no-log-flag=" + JSON.stringify(outsideContract) : ""));
}
