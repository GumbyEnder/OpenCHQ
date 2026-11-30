#!/usr/bin/env python3
"""PB-403 mutant battery - drop ONE victory city from the capital check, and the pin must notice.

The rule ships (tick.mjs checkWin: every capital in the era's set held by one side) and
web/test/nodes/pb403_capital_win.mjs owns the two arms the card names:

  (a) blue takes 5 of 1942's 6 victory cities (Tokyo still red) -> no win, no end
  (b) blue takes every red victory city -> over, winner blue, the end screen names the fall

The card's missing piece is the mutant. A check that silently drops a city from its loop reads
"blue holds every capital" five of six times, and only the 5-of-6 arm catches it:

  M-1  drop-one-city   Tokyo is filtered out of checkWin's loop          -> node pin red on
                       "taking 5 of 1942's 6 victory cities ended the match (Tokyo still red)"

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first, so a red that was already there cannot be credited to a mutant.

Usage:  python3 web/test/mutants/pb403_capital_win_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; the mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB403_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB403_WT", ".")).resolve()

NODE = "pb403_capital_win.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-drop-one-city", "web/server/tick.mjs",
        "  for (const capital of list) {\n    const holder = capitalHolder(match, capital);",
        "  for (const capital of list.filter((one) => Number(one && one.siteId) !== 35)) {  // MUTANT M-1: Tokyo is not checked\n    const holder = capitalHolder(match, capital);",
        "PB-403: taking 5 of 1942's 6 victory cities ended the match (Tokyo still red)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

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

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc, _ in rows:
        print(("%-" + str(width) + "s  %-40s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB403_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
