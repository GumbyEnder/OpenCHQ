#!/usr/bin/env python3
"""PB-406 mutant battery - drop ONE victory capital from the win loop, per era, and the pin must notice.

The rule ships (tick.mjs checkWin: every capital in the era's set held by one side) and
web/test/nodes/pb406_capital_win_eras.mjs owns PB-403's two arms on the 1986 and 2023 lists:

  (a) all but one held -> no win (1986: blue holds 3 of 4; 2023: blue holds 1 of 2)
  (b) all held -> over, winner blue, the end screen names the capital whose fall decided it

The card's missing piece is one mutant per era. A check that silently skips a city reads "blue
holds every capital" while that city is still red - which is exactly arm (a)'s state at the opening:

  M-1  1986-drops-Moscow  checkWin's loop skips site 63  -> red on
                         "1986 opens holding 3 of 4 and reads blue - all but one is not a victory"
  M-2  2023-drops-Kiev    checkWin's loop skips site 14  -> red on
                         "2023 opens holding 1 of 2 and reads blue - all but one is not a victory"
                         (1986 still passes under M-2, so the red is the 2023 arm's own)

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first, so a red that was already there cannot be credited to a mutant. The tree must be clean
before and after; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb406_capital_eras_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB406_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB406_WT", ".")).resolve()

NODE = "pb406_capital_win_eras.mjs"
RUNNER = "web/test/run-one-node.mjs"

ANCHOR = "  for (const capital of list) {\n    const holder = capitalHolder(match, capital);"

MUTANTS = [
    (
        "M-1-1986-drops-Moscow", "web/server/tick.mjs",
        ANCHOR,
        "  for (const capital of list.filter((one) => Number(one && one.siteId) !== 63)) {"
        "  // MUTANT M-1: 1986's Moscow is not checked\n    const holder = capitalHolder(match, capital);",
        "1986 opens holding 3 of 4 and reads blue - all but one is not a victory",
    ),
    (
        "M-2-2023-drops-Kiev", "web/server/tick.mjs",
        ANCHOR,
        "  for (const capital of list.filter((one) => Number(one && one.siteId) !== 14)) {"
        "  // MUTANT M-2: 2023's Kiev is not checked\n    const holder = capitalHolder(match, capital);",
        "2023 opens holding 1 of 2 and reads blue - all but one is not a victory",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def dirty():
    out = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"], capture_output=True, text=True)
    return [line for line in out.stdout.splitlines() if line.strip()]


def main():
    rows = []
    logs = []

    before = dirty()
    if before:
        print("BOUNCE: worktree is dirty before the battery")
        for line in before:
            print("   " + line)
        return 2

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, ""))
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
        rows.append((name + " -> node", verdict, rc, ""))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    after = dirty()
    if after:
        print("BOUNCE: worktree is dirty after the battery (a mutant was left in the tree)")
        for line in after:
            print("   " + line)
        rows.append(("dirty-after", "FAIL", 1, ""))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc, _ in rows:
        print(("%-" + str(width) + "s  %-40s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB406_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
