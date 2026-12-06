#!/usr/bin/env python3
"""PB-631 mutant battery - the supply gate and the re-order must be load-bearing.

pb631_reorder grades the soak policy (tests/e2e/soak-policy.mjs) on frames. Each arm is taken
away here, one at a time, and the owning line in that node has to red:

  M-1-no-reorder          a stalled piece is no longer selected (the `row.stalled >= stallRounds`
                          half of pickOrders' filter becomes false)
                          -> "PB-631: a stalled piece was not re-ordered"
  M-2-free-buys           the buy gate answers true unconditionally
                          -> "PB-631: a piece was bought that production cannot move"
  M-3-capital-first       the fuel-short goal falls back to the enemy capital instead of a field
                          -> "PB-631: while short of oil the first order did not aim at the nearest field"
  M-4-no-park             the park step is removed: a short side orders as if it were not short
                          (pickOrders' `if (short)` branch never runs)
                          -> "PB-631: a fuel-short side ordered a piece it cannot pay to move"
  M-5-no-reserve-walker   the reserve-paid walker is removed (the `if (!keep.length)` arm never runs),
                          so a destitute side whose reserve covers one whole march parks everything
                          -> "PB-631: a destitute side whose reserve covers one whole march did not
                             send exactly one walker"

Usage:  python3 web/test/mutants/pb631_reorder_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb631_reorder_mutants", env_prefix="PB631")

POLICY = WT / "tests/e2e/soak-policy.mjs"
NODE = "pb631_reorder.mjs"

MUTANTS = [
    ("M-1-no-reorder", POLICY,
     "(Number(row.piece[7]) === 0 || row.stalled >= stallRounds)",
     "(Number(row.piece[7]) === 0 || false)",
     "PB-631: a stalled piece was not re-ordered"),
    ("M-2-free-buys", POLICY,
     "  if (after <= budget.supply) return true;",
     "  if (true) return true;",
     "PB-631: a piece was bought that production cannot move"),
    ("M-3-capital-first", POLICY,
     "  const goal = short && fields.length ? fields : capitals.length ? capitals : exploreTargets(f, seen, points, { land: opts.land || null });",
     "  const goal = capitals.length ? capitals : exploreTargets(f, seen, points, { land: opts.land || null });",
     "PB-631: while short of oil the first order did not aim at the nearest field"),
    ("M-4-no-park", POLICY,
     "  if (short && fields.length && capitals.length) {",
     "  if (false) {",
     "PB-631: a fuel-short side ordered a piece it cannot pay to move"),
    ("M-5-no-reserve-walker", POLICY,
     "    if (!keep.length) {",
     "    if (false) {",
     "PB-631: a destitute side whose reserve covers one whole march did not send exactly one walker"),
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
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
