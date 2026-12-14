#!/usr/bin/env python3
"""PB-803 mutant battery - the floor is one pin, and the scan sees a bare assignment line.

web/test/nodes/pb785_load_floor.mjs owns the SELF_MUTATION scan: no script may set
OPENCHQ_LOAD_HEADROOM in its OWN environment, because a script that mutates the shell it was started
in is how a later suite run grades a pinned floor while printing a count nobody can attribute. Its
rules covered `export`, `os.environ[...] =`, `os.putenv(...)`, `process.env.KEY =` and
`process.env["KEY"] =`. A bare assignment LINE - the variable alone on its line, as a shell script
writes it - was the shape the scan could not see, so PB-803 adds `shell-bare-assignment` and this
battery plants that shape in two real scripts.

Mutants (the row's arm is the token the node's own failure line must carry):
  M-1-bare-floor-line         `OPENCHQ_LOAD_HEADROOM=8` alone on a line in tools/fire.sh
                              -> the offender list names tools/fire.sh [shell-bare-assignment]
  M-2-indented-bare-floor     the same line indented, with a trailing comment, in tools/abba-gated.sh
                              -> the offender list names tools/abba-gated.sh [shell-bare-assignment]

The rows are handed to _harness.refuse_self_mutation() first: neither edits
web/test/nodes/pb785_load_floor.mjs, the node this battery grades. A row that did would move the
grader (it could red by carrying the token its own edit wrote, or green by deleting the assertion),
which is why the harness refuses that shape instead of running it.

"red as required" means rc != 0 AND the output carries the row's own token. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb803_load_floor_pins_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery, refuse_self_mutation

NAME = "pb803_load_floor_pins_mutants"
WT, LOG = battery(NAME, env_prefix="PB803")

NODE = "pb785_load_floor.mjs"
NODE_REL = "web/test/nodes/" + NODE
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    # tools/fire.sh: a bare line, the shape a script writes when it means "and everything after me".
    (
        "M-1-bare-floor-line", "tools/fire.sh",
        "# Red path: node stays todo, no commit.",
        "# Red path: node stays todo, no commit.\nOPENCHQ_LOAD_HEADROOM=8",
        "shell-bare-assignment",
    ),
    # The same leak inside an if-block, indented and carrying a comment: whitespace and a trailing
    # comment must not hide it, and a rule that only fires at column 0 would pass this script.
    (
        "M-2-indented-bare-floor", "tools/abba-gated.sh",
        "#!/usr/bin/env bash",
        "#!/usr/bin/env bash\n  OPENCHQ_LOAD_HEADROOM=9  # a pinned floor",
        "shell-bare-assignment",
    ),
]

# PB-803: the guard, not a comment. Neither row above edits the node this battery grades.
refuse_self_mutation(NAME, NODE_REL, MUTANTS)


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=300,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT)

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
        print("\nlog " + str(LOG))
    print("\nPB803_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
