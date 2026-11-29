#!/usr/bin/env python3
"""PB-375 mutant battery - one mutant per arm of the held-pointer line and the nation table.

The claim is narrow: for every arm PB-375 pins, there is a code defect that puts the old behaviour
back and the pin notices it. A mutant that stays green means the arm it targets does not exist.

  M-1  (p3-names) the room snapshot stops carrying the country table
  M-2  (p3-line) the held-pointer line loses the nation name
  M-3  (p3-terrain-ink) every site gets a bar, owned or not

Usage:  python3 pb375_hover_nations_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

args = [a for a in sys.argv[1:] if not a.startswith("--")]
WT = pathlib.Path(args[0] if args else os.environ.get("PB375_WT", ".")).resolve()
VIEW = WT / "web/server/view.mjs"
CMD = WT / "web/public/command.mjs"
RENDER = WT / "web/public/render.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-snapshot-drops-the-table", VIEW,
     '    // the end of the table says "that nation" instead of a guess.\n    countries: countries(),',
     '    // the end of the table says "that nation" instead of a guess.',
     "(p3-names)"),
    ("M-2-line-drops-the-nation", CMD,
     '  const nation = typeof named === "string" && named ? named : null;',
     '  const nation = null; // MUTANT M-2: the held-pointer line loses the nation name',
     "(p3-line)"),
    ("M-3-mark-unheld-sites", RENDER,
     '    if (owner !== "blue" && owner !== "red") continue;',
     '    if (false) continue; // MUTANT M-3: every site gets a bar, owned or not',
     "(p3-terrain-ink)"),
]


def run_pin():
    proc = subprocess.run(
        ["node", PIN, "pb375_hover_nations.mjs"], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_pin()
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
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        reds = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        hit = bool(reds) and reds.group(1) == arm.strip("()")
        verdict = "PASS(red %s)" % arm if (rc != 0 and hit) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = os.environ.get("PB375_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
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
    sys.exit(main())
