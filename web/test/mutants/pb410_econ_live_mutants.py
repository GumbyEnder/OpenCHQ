#!/usr/bin/env python3
"""PB-410 mutant battery - break one number in the payday, and exactly one arm of the live leg must red.

PB-410's subject is what a 1942 Blue seat is PAID on a served build: the Log's "paid 1.55b from 31
cities", the purse strip's "+1.55b/rd", and the board's own count, all the same number, with a city
taken or lost moving all three together (manual p.27). The leg that owns those arms is
tests/e2e/pb410-economy-live.mjs.

The arms are three different readings of one payday, so a mutant has to sit in the code path that
feeds ONLY its arm:

  arm (b) the Log line's own arithmetic   <- pay(): the amount it credits and reports
  arm (c) the purse strip's income leg    <- payoutFor(): the figure the chip is drawn from
  arm (d) the paying count is the board's <- payoutFor(): the `cities` field the seat payload carries

A mutant on payoutFor's locals moves the chip AND the census together (both derive from `cities`),
which is why the earlier battery could not split (c) from (d). Each mutant below is anchored where it
bites one reading, and a verdict is not "the named arm went red somewhere in the output": it is
rc != 0 AND the output carries "FAIL <that arm>" AND that is the ONLY FAIL line in the run. A
substring-anywhere credit signs a mutant that reds every arm, which is the shape this file refuses.

  M-1 the-log-pays-one-city-more    pay():     amount += 50           -> (b) red, (c)/(d)/(f) green
  M-2 the-chip-pays-one-city-more   payoutFor: gross += 50            -> (c) red, (b)/(d)/(f) green
  M-3 the-census-counts-one-more    payoutFor: cities: cities + 1     -> (d) red, (b)/(c)/(f) green

The clean tree is graded first (must be green, with no FAIL line).

Usage:  python3 web/test/mutants/pb410_econ_live_mutants.py [--worktree <path>] [--log <path>]
The worktree's dirty set is snapshotted before the first plant and must be identical after every
restore, and no MUTANT marker may survive, so an interrupted run that leaves a plant behind is named
instead of passing silently. OPENCHQ_DATA (the extracted board) and PLAYWRIGHT_MODULE are inherited.
The leg starts its own server with its own throwaway OPENCHQ_WEB_DATA, so the real account database
is never opened.
"""
import os
import pathlib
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
if not (WT / ".git").exists():
    raise SystemExit("not a git worktree: " + str(WT))

LEG = "tests/e2e/pb410-economy-live.mjs"
ECON = "web/server/economy.mjs"

MUTANTS = [
    (
        "M-1-the-log-pays-one-city-more", ECON,
        "    const amount = Math.round(cities * perCity);\n",
        "    const amount = Math.round(cities * perCity) + 50;  // MUTANT M-1: the line pays a city it never names\n",
        "(b) every payday line is 0.05b x the cities it names",
    ),
    (
        "M-2-the-chip-pays-one-city-more", ECON,
        "  const gross = cities * perCity;\n",
        "  const gross = cities * perCity + 50;  // MUTANT M-2: the chip pays a city the line never names\n",
        "(c) the purse strip's income leg is the same payday",
    ),
    (
        "M-3-the-census-counts-one-more", ECON,
        "    cities, wells, cashWells: 0, amount: gross, gross, perCity,\n",
        "    cities: cities + 1, wells, cashWells: 0, amount: gross, gross, perCity,  // MUTANT M-3: the payload counts a city the board does not\n",
        "(d) the paying count is the board's own count",
    ),
]

MUTANT_MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3")


def git(*args):
    return subprocess.run(["git"] + list(args), cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)


def dirty_set():
    proc = git("status", "--porcelain")
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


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


def failed_arms(out):
    """Every `FAIL <arm>` line the leg printed, in order, arm text only.

    The leg's own summary starts with `PB410_E2E`, not `FAIL `, so it is not an arm."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            arms.append(line[5:].split(" :: ", 1)[0].strip())
    return arms


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_leg()
    clean_fails = failed_arms(out)
    clean_ok = rc == 0 and not clean_fails
    rows.append((LEG + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) +
                 " fails=" + str(clean_fails) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the battery proves nothing" % LEG)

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
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        red_ok = rc != 0 and arm in arms
        alone = arms == [arm]
        if red_ok and alone and restored and not drift:
            verdict = "PASS(red %s only)" % arm
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not red_ok:
                reasons.append("no FAIL line for: " + arm)
            if red_ok and not alone:
                reasons.append("also red: " + ", ".join(a for a in arms if a != arm))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> leg", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
        for line in body.splitlines():
            if line.startswith("FAIL "):
                print("    " + line[:240])
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB410_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    if dirty_set() != baseline:
        print("the worktree is not back where it started: " + str(dirty_set()))
        return 1
    leftover = [rel for rel in {row[1] for row in MUTANTS}
                if any(marker in (WT / rel).read_text() for marker in MUTANT_MARKERS)]
    if leftover:
        print("a MUTANT marker survived in: " + ", ".join(sorted(leftover)))
        return 1
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
