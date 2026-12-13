#!/usr/bin/env python3
"""PB-775 mutant battery - the e2e leg's missing-browser fail-fast has a bite.

web/test/nodes/pb775_e2e_browser_failfast.mjs grades the live runner's launcher:
  (a) PLAYWRIGHT_BROWSERS_PATH=<empty dir> -> rc 2, ONE sentence, no install banner, no check line
  (b) the classifier: the launcher's banner reads as missing, an unrelated launch error does not

Mutants:
  M-1-banner-passes-through   the try/catch removed, launch throws as before   -> (a) red
  M-2-exit-one                the fail-fast exit code changed from 2 to 1      -> (a) red
  M-3-classifier-eats-all     browserMissingError always true                  -> (b) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb775_e2e_browser_failfast_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb775_e2e_browser_failfast_mutants", env_prefix="PB775")

NODE = "pb775_e2e_browser_failfast.mjs"
RUNNER = "web/test/run-one-node.mjs"

GUARD = """  let browser;
  try {
    browser = await chromium.launch({ headless: !HEADED });
  } catch (err) {
    if (!browserMissingError(err)) throw err;
    console.error(BROWSER_MISSING_LINE);
    process.exit(2);
  }"""

MUTANTS = [
    (
        "M-1-banner-passes-through", "tests/e2e/run.mjs",
        GUARD,
        "  const browser = await chromium.launch({ headless: !HEADED });  // MUTANT M-1",
        "a. missing browser",
    ),
    (
        "M-2-exit-one", "tests/e2e/run.mjs",
        "    console.error(BROWSER_MISSING_LINE);\n    process.exit(2);",
        "    console.error(BROWSER_MISSING_LINE);\n    process.exit(1);  // MUTANT M-2",
        "a. missing browser",
    ),
    (
        "M-3-classifier-eats-all", "tests/e2e/playwright.mjs",
        "  return BROWSER_MISSING.some((pattern) => pattern.test(text));",
        "  return true;  // MUTANT M-3",
        "b. classifier",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB775_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
