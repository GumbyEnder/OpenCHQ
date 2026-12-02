#!/usr/bin/env python3
"""PB-479 mutant battery - the concealed year's 3/2 fuel-shortage scale stands on three seams.

web/test/nodes/pb479_concealed_oil_scale.mjs grades the line at FUN_15f4_0664 :4737
(`if ((3 < *(uint *)0x19e) && (local_14 = local_14 * 3 >> 1, local_e < local_14))`) through
resources.oilIncome, which economy.pay calls:

  (a) the era order the exe's 0x19e addresses: 2023 is index 3, 9999 is index 4, so `> 3` is 9999;
  (b) the config carries the scale on 9999 and nowhere else;
  (c) on one dry board, for counts 1..20, the concealed year loses exactly
      min(count, floor(lost2023 * 3 / 2)) cities and 2023/1986 lose `lost2023`;
  (d) the clamp holds.

Four mutants:
  M-1 key-back-to-2023     the shipped off-by-one (index 3) is restored   -> (b) red
  M-2 scale-nullified      the 9999 factor becomes 1                      -> (b) red
  M-3 scale-line-dropped   `if (scale !== 1) lost = ...` deleted          -> (c) red
  M-4 floor-to-round       the exe's integer `* 3 >> 1` becomes rounding  -> (c) red

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb479_concealed_oil_scale_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb479_concealed_oil_scale_mutants", env_prefix="PB479")

NODE = "pb479_concealed_oil_scale.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
RES = "web/server/resources.mjs"

MUTANTS = [
    (
        "M-1-key-back-to-2023", CONFIG,
        '"9999": 1.5',
        '"2023": 1.5',    # MUTANT M-1: the shipped index-3 key (JSON must stay valid)
        "pb479: (b)",
    ),
    (
        "M-2-scale-nullified", CONFIG,
        '"9999": 1.5',
        '"9999": 1',      # MUTANT M-2: the factor nullified
        "pb479: (b)",
    ),
    (
        "M-3-scale-line-dropped", RES,
        "  if (scale !== 1) lost = Math.floor(lost * scale);",
        "  // MUTANT M-3: the concealed year's 3/2 is never applied",
        "pb479: (c)",
    ),
    (
        "M-4-floor-to-round", RES,
        "  if (scale !== 1) lost = Math.floor(lost * scale);",
        "  if (scale !== 1) lost = Math.round(lost * scale);  // MUTANT M-4",
        "pb479: (c)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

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
        print("\nlog " + LOG)
    print("\nPB479_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
