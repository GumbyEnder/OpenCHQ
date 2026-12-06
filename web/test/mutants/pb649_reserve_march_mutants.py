#!/usr/bin/env python3
"""PB-649 mutant battery - the reserve's capital rung is what unparks the 52663281 leg.

PB-649 adds `reserveMover` (tests/e2e/soak-policy.mjs) and wires it into pickOrders' bill-short
branch for the WAR arm. `pb649_reserve_march` grades it: one walker aimed at Khabarovsk, priced at
the order's rung, the reserve still covering rung + a round of the fixed bill, the replayed leg
clearing PB-648's floor, and the 9999 explore arm still marching. This battery takes the arm away in
the three shapes the card has to refuse:

  M-1 (capital-arm-off) is RETIRED by the re-cut: the bill-short round now spends its rung on the
  well arm first, so the capital fallback is unreachable on every fixture here and a mutant of it
  would be green. M-4 is its successor - it removes the well arm and puts the capital first again.
  M-2-whole-march-price   the reserve must cover the whole capital march instead of the rung, which
                          refuses every order on the 107-cell 52663281 deal (3,103 + 800 > 3,000)
                          -> "the reserve covered no rung at all"
  M-3-reserve-ignored     the reserve is not checked at all, so one barrel under the rung still walks
                          -> "one barrel under the rung plus the bill parks"
  M-4-capital-first       the re-cut is removed: a bill-short side with a well and a capital in reach
                          spends its rung on the CAPITAL again (the pinned leg's r49 floor red)
                          -> "the walker is the reserve's well rung, not the capital's"

Usage:  python3 web/test/mutants/pb649_reserve_march_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb649_reserve_march_mutants", env_prefix="PB649")

POLICY = WT / "tests/e2e/soak-policy.mjs"

CAPITAL_ARM = """        const paid = why === "oil"
          ? reserveWalker(f, orderable, { stallRounds })
          : reserveMover(f, orderable, { stallRounds, goal });"""
CAPITAL_OFF = """        const paid = why === "oil"
          ? reserveWalker(f, orderable, { stallRounds })
          : null; // MUTANT M-1: the reserve is oil-only again"""

RUNG_PRICE = """      const rung = hopCells(from, row.near.target)[0] || row.near.target;
      return { ...row, pathCost: cheb(from, rung) * MOVE_COST(row.piece[3]) };"""
WHOLE_MARCH = """      const rung = row.near.target; // MUTANT M-2: price the whole march, not the rung
      return { ...row, pathCost: row.near.d * MOVE_COST(row.piece[3]) };"""

MOVER_TAIL = """    .filter((row) => Number(row.piece[7]) === 0 || row.stalled >= stallRounds)
    .sort((a, b) => a.pathCost - b.pathCost);
  const pick = priced[0];
  if (!pick) return null;
  return budget.held >= pick.pathCost + budget.fixed ? pick : null;
}"""
MOVER_FREE = """    .filter((row) => Number(row.piece[7]) === 0 || row.stalled >= stallRounds)
    .sort((a, b) => a.pathCost - b.pathCost);
  const pick = priced[0];
  if (!pick) return null;
  return pick; // MUTANT M-3: the reserve is never checked
}"""

WELL_ARM = """      const wellPaid = reserveMover(f, wellRows, { stallRounds, goal: fields });"""
WELL_OFF = """      const wellPaid = null; // MUTANT M-4: the rung goes to the capital first"""

MUTANTS = [
    ("M-2-whole-march-price", RUNG_PRICE, WHOLE_MARCH, "the reserve covered no rung at all"),
    ("M-3-reserve-ignored", MOVER_TAIL, MOVER_FREE, "a 40-reserve side walks nothing"),
    ("M-4-capital-first", WELL_ARM, WELL_OFF, "the walker is the reserve's well rung"),
]

NODE = "pb649_reserve_march.mjs"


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
    for name, old, new, needle in MUTANTS:
        original = POLICY.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        POLICY.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            POLICY.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
