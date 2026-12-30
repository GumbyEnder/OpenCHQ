#!/usr/bin/env python3
"""PB-383 mutant battery - the banked line cannot drift back to one number.

The claim is narrow: the copy the pin grades has a defect that puts the old reading back, and the
pin names the arm it broke. A mutant that stays green means that arm does not exist.

  M-1  (b1-banked)    the old one-number wording comes back ("is 1 of 3 gifts from turning")
  M-2  (b2-remaining) the "more to turn" number stops being needed - banked (off by one)

The final "come over" step is graded by the (b3-final) arm of pb374_aid_rules, and its defect is
already the (e) arm's: an allied step that prints a banked count fails `(e)` first, so a third
mutant here would red the wrong arm and prove nothing new.

Usage:  python3 pb383_banked_copy_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.

PB-1067 re-key: the arm is read off the runner's ONE_CTX_FAIL verdict line, the contract
run-one-node.mjs has shipped since PB-417 (`ONE_CTX_FAIL <file>: <why>`, where the pin's message
carries its own arm tag first). The old key matched the pre-PB-417 raw re-throw (`Error: (arm)`),
which that runner no longer prints, so every mutant row graded "saw no arm tag" while the pin was
red on the right arm. The mutation bodies are unchanged.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb383_banked_copy_mutants", env_prefix="PB383")

LATE = WT / "web/server/late.mjs"
NODE = "pb374_aid_rules.mjs"
PIN = WT / "web/test/run-one-node.mjs"

NEW_CLAUSE = (
    "  const left = Math.max(0, Number(needed) - Number(gifts));\n"
    "  return `Foreign aid to ${name}: ${label} has ${gifts} of ${needed} gifts banked; "
    "${left} more to turn.${tail}${broke}`;"
)

# (name, file, old, new, arm)
MUTANTS = [
    ("M-1-old-one-number-wording", LATE,
     NEW_CLAUSE,
     '  return `Foreign aid to ${name}: ${label} is ${gifts} of ${needed} gifts from turning; '
     'this gift is banked.${tail}${broke}`; // MUTANT M-1: the old reading comes back',
     "b1-banked"),
    ("M-2-remainder-off-by-one", LATE,
     "  const left = Math.max(0, Number(needed) - Number(gifts));",
     "  const left = Math.max(0, Number(needed) - Number(gifts) + 1); // MUTANT M-2",
     "b2-remaining"),
]


def run_node():
    proc = subprocess.run(
        ["node", str(PIN), str(WT), NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        hit = re.search(r"^ONE_CTX_FAIL \S+\.mjs: \(([a-z0-9-]+)\)", out, re.MULTILINE)
        ok = bool(hit) and hit.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and ok) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm (saw %s)" % (arm, hit.group(1) if hit else "no arm tag"))
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-32s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
