#!/usr/bin/env python3
"""PB-632 mutant battery - the concealed-start arms must be load-bearing.

pb632_explore grades the soak policy (tests/e2e/soak-policy.mjs) on frames. Each arm is taken
away here, one at a time, and the owning line in that node has to red:

  M-1-no-explore     with no enemy capital in the seat frame the goal becomes the empty capital
                     list again, so pickOrders returns nothing
                     -> "PB-632: with no enemy capital in the seat frame the policy returned no order at all"
  M-2-unseen-ignored the explore goal stops filtering on the sight map, so the sweep re-aims at
                     ground it has already looked at
                     -> "PB-632: the policy aimed at a waypoint whose ground the army had already seen"
  M-3-leak-open      the r0 leak guard always answers false, so a seat frame that names red's
                     capital at round 0 is not flagged (PB-490 failing open)
                     -> "PB-632: a 9999 seat frame that names the enemy capital at round 0 was not flagged"

Usage:  python3 web/test/mutants/pb632_fog_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb632_fog_mutants", env_prefix="PB632")

POLICY = WT / "tests/e2e/soak-policy.mjs"
NODE = "pb632_explore.mjs"

MUTANTS = [
    ("M-1-no-explore", POLICY,
     "  const goal = oilFirst ? fields : capitals.length ? capitals : exploreTargets(f, seen, points, { land: opts.land || null });",
     "  const goal = oilFirst ? fields : capitals.length ? capitals : [];",
     "PB-632: with no enemy capital in the seat frame the policy returned no order at all"),
    ("M-2-unseen-ignored", POLICY,
     "    if (seen && seen[index]) continue;",
     "    if (false) continue;",
     "PB-632: the policy aimed at a waypoint whose ground the army had already seen"),
    ("M-3-leak-open", POLICY,
     "  return (f.capitals || []).some((row) => row[2] !== f.you);",
     "  return false;",
     "PB-632: a 9999 seat frame that names the enemy capital at round 0 was not flagged"),
    ("M-6-no-fuel-first", POLICY,
     "  const oilFirst = Boolean(reserve && reserve.fires && fields.length);",
     "  const oilFirst = false;",
     "a low reserve (14.9 rounds < K=30) with a well in view did not take the oil arm"),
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
