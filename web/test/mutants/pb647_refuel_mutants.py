#!/usr/bin/env python3
"""PB-647 re-order funding mutant battery (PM 14065 §4b-d) - each arm must be load-bearing.

pb647_refuel grades the three arms on frames: the measurement (80 held against an 87 cheapest hop),
the fuelShort park (an unfunded re-order parks, is counted, and leaves the stall watch pool), and
the clock (a re-order that moves no cell does not reset the stall clock). Each arm is taken away
here, one at a time, and the owning line in that node has to red:

  M-1-no-refuel-gate   the gate is removed, so an unfunded re-order is sent again (the 2023 leg)
                       -> "PB-647: a re-order whose cheapest hop is 87 against 80 was sent as an order"
  M-2-reset-on-reorder a re-order resets the stall clock, so a piece standing still reads 0 rounds
                       forever and the harness never closes the leg
                       -> "PB-647: a re-order 6 rounds after the last cell change reported 0"
  M-3-park-first-order the gate stops exempting first orders, so a short side can never put a piece
                       on the board at all
                       -> "PB-647: the gate parked a FIRST order"

Usage:  python3 web/test/mutants/pb647_refuel_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import subprocess

from _harness import battery

WT, LOG = battery("pb647_refuel_mutants", env_prefix="PB647")

POLICY = WT / "tests/e2e/soak-policy.mjs"
NODE = "pb647_refuel.mjs"

MUTANTS = [
    ("M-1-no-refuel-gate", POLICY,
     "if (!bill || !bill.short) return true;",
     "return true;",
     "PB-647: a re-order whose cheapest hop is 87 against 80 was sent as an order"),
    ("M-2-reset-on-reorder", POLICY,
     "stalled: Number(p[7]) > 0 ? stalledFor(p, f.round, seenAt) : 0,",
     "stalled: Number(p[7]) > 0 ? (() => { const s = stalledFor(p, f.round, seenAt); seenAt.set(p[0], { key: Number(p[4]) + \",\" + Number(p[5]), round: Number(f.round) }); return s; })() : 0,",
     "PB-647: a re-order that moved no cell reset the stall clock"),
    ("M-3-park-first-order", POLICY,
     "if (!(Number(row.piece[7]) > 0)) return true;",
     "if (!(Number(row.piece[7]) > 0)) { fuelPark.push({ ...row, again: false, park: true, why: \"fuelShort\" }); return false; }",
     "PB-647: the gate parked a FIRST order"),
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
        try:
            path.write_text(text.replace(old, new), encoding="utf-8")
            mrc, mout = run_node()
            red = mrc != 0 and needle in mout
            rows.append((name, "PASS(red: %s)" % needle if red else "WRONG(%s)" % ("green" if mrc == 0 else "red, other line"), mrc, mout))
        finally:
            path.write_bytes(original)
    wrong = [r for r in rows if not r[1].startswith("PASS")]
    lines = []
    for name, verdict, mrc, out in rows:
        lines.append("%-24s %s" % (name, verdict))
        if mrc is not None and out:
            tail = [ln for ln in out.splitlines() if ln.strip()][-3:]
            lines.extend("    " + ln for ln in tail)
    lines.append("%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(MUTANTS) - len(wrong), len(wrong)))
    report = "\n".join(lines) + "\n"
    if LOG:
        pathlib.Path(LOG).write_text(report, encoding="utf-8")
    print(report)
    raise SystemExit(1 if wrong else 0)


if __name__ == "__main__":
    main()
