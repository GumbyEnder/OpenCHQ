#!/usr/bin/env python3
"""PB-410 mutant battery - break the payroll by one city, and the live economy leg must red.

PB-410's subject is what a 1942 Blue seat is PAID on a served build: the Log's "paid 1.55b from 31
cities", the purse strip's "+1.55b/rd", and the board's own count, all the same number, with a city
taken or lost moving all three together (manual p.27). The leg that owns those arms is
tests/e2e/pb410-economy-live.mjs.

Two mutants, each owning a DIFFERENT arm - a battery where every mutant reds every arm cannot tell
"the count is wrong" from "the pin is red whatever happens":

  M-1 payroll-off-by-one-city   payoutFor counts one city more than the board   -> (d) red,
                                while the line stays self-consistent (1.6b from 32 cities) so
                                (b)/(c) stay GREEN
  M-2 payday-amount-only        payoutFor pays one extra city's worth of cash    -> (b) and (c) red,
                                the count unchanged so (d) stays GREEN

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the output
carries the arm's own sentence.

Usage:  python3 web/test/mutants/pb410_econ_live_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte. OPENCHQ_DATA (the
extracted board) and PLAYWRIGHT_MODULE are inherited. The leg starts its own server with its own
throwaway OPENCHQ_WEB_DATA, so the real account database is never opened.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB410_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB410_WT", ".")).resolve()

LEG = "tests/e2e/pb410-economy-live.mjs"

MUTANTS = [
    (
        "M-1-payroll-off-by-one-city", "web/server/economy.mjs",
        "  const cities = row.paying;",
        "  const cities = row.paying + 1;  // MUTANT M-1: the payroll counts one city more than the board",
        "(d) the paying count is the board's own count",
    ),
    (
        "M-2-payday-amount-only", "web/server/economy.mjs",
        "  const gross = cities * perCity;",
        "  const gross = cities * perCity + 50;  // MUTANT M-2: one extra city's worth of cash, count unchanged",
        "(b) every payday line is 0.05b x the cities it names",
    ),
]


def run_leg():
    assert WT is not None
    env = dict(os.environ)
    env.setdefault("PLAYWRIGHT_MODULE", "")
    if not env["PLAYWRIGHT_MODULE"]:
        env.pop("PLAYWRIGHT_MODULE")
    out_dir = tempfile.mkdtemp(prefix="pb410-mut-leg-")
    proc = subprocess.run(
        ["node", LEG, "--out=" + out_dir], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_leg()
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % LEG)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg()
        finally:
            target.write_bytes(original)
        found = arm in out
        if rc != 0 and found:
            hit = re.search(r"FAIL .*", out)
            redline = hit.group(0)[:200] if hit else ""
            verdict = "PASS(red %s)" % arm
        else:
            redline = ""
            verdict = "FAIL(%s)" % ("green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> leg", verdict + (("  <- " + redline) if redline else ""), rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB410_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
