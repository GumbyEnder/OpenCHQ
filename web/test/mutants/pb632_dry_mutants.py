#!/usr/bin/env python3
"""PB-632 dry-terminal mutant battery (PM 13986 §3) - the dry exemption must be load-bearing.

pb632_dry grades the policy half of the dry terminal on frames: a side whose oil reserve is at the
dry threshold cannot walk (resources.movementBlocked), so its pieces are out of the stall clock's
watch pool, and only the side the dry record names is exempt. Each arm is taken away here, one at a
time, and the owning line in that node has to red:

  M-13-no-dry-exempt  the watch pool ignores the dry side again, so a dry side's idle scout is
                      watched and the harness's all-stalled guard fires on a leg that already ended
                      "dry"
                      -> "PB-632: a dry side's idle scout stayed in the stall clock's watch pool"
  M-14-dry-any-side   the exemption stops scoping to the dry side, so a dry RED seat excuses Blue
                      standing still
                      -> "PB-632: a dry RED seat exempted Blue's pieces from the stall clock"

Usage:  python3 web/test/mutants/pb632_dry_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb632_dry_mutants", env_prefix="PB632")

POLICY = WT / "tests/e2e/soak-policy.mjs"
NODE = "pb632_dry.mjs"

MUTANTS = [
    ("M-13-no-dry-exempt", POLICY,
     "!(drySide && p[1] === drySide)",
     "true",
     "PB-632: a dry side's idle scout stayed in the stall clock's watch pool"),
    ("M-14-dry-any-side", POLICY,
     "!(drySide && p[1] === drySide)",
     "!drySide",
     "PB-632: a dry RED seat exempted Blue's pieces from the stall clock"),
]


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, needle in MUTANTS:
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
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        print("%-40s %s" % (name, verdict))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    sys.exit(0 if not bad else 1)


if __name__ == "__main__":
    main()
