#!/usr/bin/env python3
"""PB-644 mutant battery - the x-seam hop is load-bearing.

pb644_hop_dx grades tests/e2e/soak-policy.mjs's hopCell() on frames (no browser). The card is one
line: the x component of the hop must be wrapDelta(from.x, target.x) - the SHORT way round the 320
seam, pointing at the objective. Restore the inverted call and the node's first arm has to red with
the seam pair named. dy is not mutable: PM 14005 settled that it needs no change, and the node's (c)
pins it as a check rather than a product behaviour.

  M-1-inverted-dx   hopCell goes back to wrapDelta(target.x, from.x) (from - target): on a board
                    whose seam sits between the piece and its objective every rung walks away
                    -> "PB-644: the hop crossed the x seam backward"

Usage:  python3 web/test/mutants/pb644_hop_dx_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb644_hop_dx_mutants", env_prefix="PB644")

POLICY = WT / "tests/e2e/soak-policy.mjs"
NODE = "pb644_hop_dx.mjs"

MUTANTS = [
    ("M-1-inverted-dx", POLICY,
     "  const dx = wrapDelta(from.x, target.x);",
     "  const dx = wrapDelta(target.x, from.x);",
     "PB-644: the hop crossed the x seam backward"),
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
        print("%-24s %s" % (name, verdict))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
