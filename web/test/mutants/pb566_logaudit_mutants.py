#!/usr/bin/env python3
"""PB-566 mutant - plant a late room().log read and prove the static guard reds it.

The guard (web/test/nodes/pb566_log_source.mjs) is a comment, not a guard, unless a leg that reads
room().log past round 1 actually fails it. This plants the exact PB-226 shape - a
`(window.__chq.room() || {}).log` read inside a live leg's main() - runs the one-node driver, and
requires the guard's "(log source)" arm at the planted file:line. PB-962 AC2: the line is derived
from the anchor (plant = anchor line + 1), never hardcoded, so moving main() cannot stale it. The
dirty set is snapshotted before the plant and must be identical after the restore; no MUTANT
marker may survive.

Usage: python3 web/test/mutants/pb566_logaudit_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb566_logaudit_mutants", env_prefix="PB566")

NODE = "web/test/nodes/_only.mjs"
GUARD = "pb566_log_source.mjs"
LEG = "tests/e2e/pb409-reveal-live.mjs"

ANCHOR = "async function main() {\n"
PLANT = ("  const __pb566LateLog = (window.__chq.room() || {}).log; // MUTANT M-1\n")
EXPECTED = "(log source) a live leg reads room().log after round 1"


def git(*args):
    return subprocess.run(["git"] + list(args), cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)


def dirty_set():
    return sorted(line for line in git("status", "--porcelain").stdout.splitlines() if line.strip())


def run_guard():
    proc = subprocess.run(["node", NODE, GUARD], cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, timeout=120)
    return proc.returncode, proc.stdout


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_guard()
    clean_ok = rc == 0 and "PB566_LOCALOG OK" in out
    rows.append((GUARD + "-clean", clean_ok, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the battery proves nothing" % GUARD)
        print(out)

    target = WT / LEG
    original = target.read_bytes()
    text = original.decode("utf-8")
    if text.count(ANCHOR) != 1:
        print("the plant anchor was found %d times in %s - refusing to guess"
              % (text.count(ANCHOR), LEG))
        return 1
    # PB-962 AC2: the planted line is DERIVED, not hardcoded. The guard reports file:line itself
    # (pb566_log_source.mjs prints v.file + ":" + v.line, file = basename), so the battery only has
    # to know that the plant lands one line below the anchor. The old literal ":123" went stale the
    # moment any line above main() moved - deriving keeps the check exact at any anchor position.
    anchor_line = text[:text.index(ANCHOR)].count("\n") + 1
    plant_line = anchor_line + 1
    expected_cite = "%s:%d" % (LEG.rsplit("/", 1)[-1], plant_line)
    target.write_bytes(text.replace(ANCHOR, ANCHOR + PLANT).encode("utf-8"))
    try:
        rc, out = run_guard()
    finally:
        target.write_bytes(original)
    restored = target.read_bytes() == original
    drift = dirty_set() != baseline
    red_ok = rc != 0 and EXPECTED in out and expected_cite in out
    rows.append(("M-1-late-room-log", red_ok and restored and not drift, rc, out))
    print("%-36s %s" % ("M-1-late-room-log",
                        "PASS(red: %s @ %s)" % (EXPECTED, expected_cite) if red_ok and restored and not drift
                        else "FAIL(rc=%s restored=%s drift=%s)" % (rc, restored, drift)))
    if not (red_ok and restored):
        print("    expected: " + EXPECTED + " @ " + expected_cite)
        for line in out.splitlines():
            if "Error:" in line:
                print("    saw: " + line[:240])

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, ok, code, body in rows))

    wrong = [row for row in rows if not row[1]]
    print("\nPB566_LOCALAUDIT_MUTANTS " + ("OK" if not wrong else "FAIL") + " - "
          + str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    if dirty_set() != baseline:
        print("the worktree is not back where it started: " + str(dirty_set()))
        return 1
    if "MUTANT M-1" in target.read_text():
        print("a MUTANT marker survived in %s" % LEG)
        return 1
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
