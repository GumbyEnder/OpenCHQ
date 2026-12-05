#!/usr/bin/env python3
"""PB-604 mutant battery - every arm of the listed-name contract must be able to fail.

web/test/nodes/pb604_listed_is_invitable.mjs grades, in one lobby with fake peers:
  (b) an invite addressed by the LISTED display name reaches that account (mixed case on purpose);
  (e) a marked (users.is_test) viewer is never handed an ordinary peer it can never invite, while
      the ordinary->leg list stays empty and the mixed refusal keeps PB-437's offline sentence.

M-1 one-way-filter     presence() goes back to hiding a leg from a player only   -> (e)
M-2 no-filter          presence() lists the marker population together          -> (e)

The lookup itself (accountFor over displayOf, case folded) is NOT mutated here: PM 13546 keeps
this card to the symmetric list, and frodo 13542 showed the lookup already resolved the listed
name. Arm (b) still runs, so a regression in that lookup reds the clean leg.

"red as required" means rc != 0 AND the output carries the arm's own FAIL line.
The clean tree must be green first, or the mutants prove nothing.

Usage:  python3 web/test/mutants/pb604_listed_invitable_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited; without it the lobby still opens a bot room with
no cities, which is all this pin needs.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb604_listed_invitable_mutants", env_prefix="PB604")

LEG = "web/test/nodes/pb604_listed_is_invitable.mjs"
NODE = "pb604_listed_is_invitable.mjs"  # run-one-node takes the bare file under web/test/nodes
LOBBY = "web/server/lobby.mjs"

MUTANTS = [
    (
        "M-1-one-way-filter", LOBBY,
        "      if (username !== viewer && (testOf.get(username) === true) !== (testOf.get(viewer) === true)) continue;",
        "      if (username !== viewer && testOf.get(username) === true && testOf.get(viewer) !== true) continue; // MUTANT M-1",
        "(e)",
    ),
    (
        "M-2-no-filter", LOBBY,
        "      if (username !== viewer && (testOf.get(username) === true) !== (testOf.get(viewer) === true)) continue;",
        "      // MUTANT M-2: the marker filter is gone",
        "(e)",
    ),
]


def run_leg(tag):
    out = pathlib.Path(tempfile.mkdtemp(prefix="pb604-" + tag + "-"))
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_leg("clean")
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % LEG)
    logs.append("===== clean (rc=%d)\n%s" % (rc, out))

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess"
                  % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg(name)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = ("PASS(red %s)" % arm) if (rc != 0 and found) else ("FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm))
        rows.append((name + " -> " + LEG, verdict, rc))
        logs.append("===== %s (rc=%d)\n%s" % (name, rc, out))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-56s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB604_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
