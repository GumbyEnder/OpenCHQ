#!/usr/bin/env python3
"""PB-861 mutant battery - every seam the oil reserve ledger stands on has a bite.

web/test/nodes/pb861_oil_reserve.mjs grades:
  (a)  the reserve LEDGER: held moves by production (In) minus use (demand) each settled round,
       never past the cap, a surplus side climbs to the cap and stays, a deficit side drops by
       demand - In while it can still pay;
  (b)  the seat wire's shortage reading: the first round whose demand exceeds reserve + production
       leaves held at exactly 0 (not the floor), dry on meter and seat, the dry event once on the
       transition, a surplus side reads dry false;
  (c)  the free eras: 1918/1942 hold the reserve at the cap every round even seeded at 0 with an
       ordered piece, uses false, never short; every non-free era meters the reserve;
  (d)  UNVERIFIED: the non-shortage floor (product-observed, RE docs silent).

Four mutants, all in web/server/resources.mjs:
  M-1 cap-removed              the cap clamp is gone            -> (a) red
  M-2 seat-short-inverted      syncFuel inverts the dry flag    -> (b) red
  M-3 free-era-reset-dropped   the free-era cap rewrite is gone -> (c) red
  M-4 short-drains-to-floor    a shortage pays the floor, not 0 -> (b) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte, md5 before == md5 after, and the worktree is
clean at the end.

Usage:  python3 web/test/mutants/pb861_oil_reserve_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb861_oil_reserve_mutants", env_prefix="PB861")

NODE = "pb861_oil_reserve.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-cap-removed", "web/server/resources.mjs",
        '  let next = short ? 0 : Math.max(wallet, floor);\n'
        '  if (Number.isFinite(cap) && next > cap) next = cap;',
        '  let next = short ? 0 : Math.max(wallet, floor);\n'
        '  // MUTANT M-1: the cap is gone - a surplus side climbs past the reserve cap',
        "(a)",
    ),
    (
        "M-2-seat-short-inverted", "web/server/resources.mjs",
        'function syncFuel(match, side, meter) {\n'
        '  const seat = seatOf(match, side);\n'
        '  if (!seat) return;\n'
        '  seat.fuel = meter.held;\n'
        '  seat.dry = meter.dry;\n'
        '}',
        'function syncFuel(match, side, meter) {\n'
        '  const seat = seatOf(match, side);\n'
        '  if (!seat) return;\n'
        '  seat.fuel = meter.held;\n'
        '  seat.dry = !meter.dry;  // MUTANT M-2: the seat wire\'s shortage flag is inverted\n'
        '}',
        "(b)",
    ),
    (
        "M-3-free-era-reset-dropped", "web/server/resources.mjs",
        '    billPieceMeters(match, side, Number.MAX_SAFE_INTEGER, true);\n'
        '    if (Number.isFinite(cap)) meter.held = cap;\n'
        '    meter.dry = false;',
        '    billPieceMeters(match, side, Number.MAX_SAFE_INTEGER, true);\n'
        '    // MUTANT M-3: the free-era reset is gone - 1918/1942 can drain like any other era\n'
        '    meter.dry = false;',
        "(c)",
    ),
    (
        "M-4-short-drains-to-floor", "web/server/resources.mjs",
        '  let next = short ? 0 : Math.max(wallet, floor);',
        '  let next = Math.max(wallet, floor);  // MUTANT M-4: a shortage drains to the floor instead of zero',
        "(b)",
    ),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    touched = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        touched.append((name, rel, before))
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        after = md5(target)
        if before != after:
            rows.append((name + "-restore", "FAIL(md5 %s != %s)" % (before, after), -1))
        found = arm in out
        verdict = "PASS(red %s, md5 %s restored)" % (arm, after[:8]) if (rc != 0 and found and before == after) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ", md5 " + before + " -> " + after + ")\n" + out)

    # The worktree must be clean: no mutant may leave a byte behind.
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)
    dirty = [line for line in proc.stdout.splitlines() if line.strip() and "pb861" not in line]
    rows.append(("worktree-clean", "PASS" if not dirty else "FAIL(" + "; ".join(dirty) + ")", 0 if not dirty else 1))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-64s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB861_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())