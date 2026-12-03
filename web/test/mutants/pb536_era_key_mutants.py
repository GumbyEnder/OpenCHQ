#!/usr/bin/env python3
"""PB-536 mutant battery - the air table's era key names a bad era instead of flying 1986.

web/test/nodes/pb_era_key_throw.mjs grades, through airBriefing:
  unknown-era-throws   era "1944" throws, and the message names the raw value
  known-eras-resolve   the five ERAS keys still answer a positive reach and restrictedReach
  absent-era-throws    a match carrying NO era throws too (PM 12761's condition on the rider)

Each mutant turns ONE rule off. "red as required" means rc != 0, the expected arm appears in the
run, and the named CONTROL arm is still ok - so a mutant cannot pass by reddening everything.

Usage:  python3 web/test/mutants/pb536_era_key_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb536_era_key_mutants", env_prefix="PB536")

NODE = "pb_era_key_throw.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"

ARMS = {
    "known": "pb_era_key_throw arm known-eras-resolve ok",
    "unknown_red": "arm unknown-era-throws:",
    "unknown_ok": "pb_era_key_throw arm unknown-era-throws ok",
    "absent_red": "arm absent-era-throws:",
    "absent_ok": "pb_era_key_throw arm absent-era-throws ok",
}

# (name, expected red arm, control arm that must stay ok, old text, new text)
MUTANTS = [
    (
        "M-1-unknown-era-falls-to-1986", ARMS["unknown_red"], ARMS["absent_ok"],
        "  const raw = String(value);\n  if (!ERA_KEYS.includes(raw)) {",
        "  const raw = String(value); // MUTANT M-1\n  if (false) {",
    ),
    (
        "M-2-absent-era-defaults-1986", ARMS["absent_red"], ARMS["unknown_ok"],
        "  if (value === undefined || value === null) {\n"
        "    throw new Error(\"air.mjs eraKeyOf: this match carries no era (known: \" + ERA_KEYS.join(\", \") + \")\");\n"
        "  }\n"
        "  const raw = String(value);",
        "  const raw = String(value ?? \"1986\"); // MUTANT M-2",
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

    for name, want_red, control, old, new in MUTANTS:
        target = WT / AIR
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), AIR))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = want_red in out and control in out
        verdict = "PASS(red %s)" % want_red if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm/control: " + want_red)
        rows.append((name, verdict, rc))
        logs.append("===== " + name + " (rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB536_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
