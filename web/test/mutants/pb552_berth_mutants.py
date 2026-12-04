#!/usr/bin/env python3
"""PB-552 / PB-557 mutant battery - the pb296b berth precondition must be able to FAIL.

PB-552 (PM 12816, PB-557 folded by PM 12906) is tests-only. The leg used to pick its berth by blue
density in a city's two-cell ring, then bet the aircraft's placement on whatever the mask had left
after the infantry took a cell. On a 9999 start whose single friendly site's footprint held one cell
that aborted the leg at check 6 - "0 free legal cells within 2 of 157,15 (1 legal in all)" - before
any cost arm ran.

Three rows, each a shape the card names:

  clean                 no fixture: the leg must be green, 22/22, rc=0.
  seeded-skip           PB552_FIXTURE_MAX_CELLS=1: the leg must report SKIP with its reason, rc=3
                        and rcClass=skipped - never rc=0 (a silent pass) and never rc=1 (a red that
                        blames the product for a start the leg cannot use).
  M-1-density-only      the old density berth restored on the SAME seeded start: it must be RED on
                        its own sentence, because a berth the plan never checked takes the only
                        cell for the infantry and leaves the aircraft nowhere.

The fixture is a COUNT applied to the mask the LEG reads, after the server sent it: every cell kept
is a cell the product really offers, so it can make a berth look worse and never makes a click the
product refuses look legal. The leg spawns its own loopback server with a throwaway data dir, so no
live host and no real account database is touched.

A row is credited only on its own words: a green clean tree first, the skip row on rc=3 plus
"rcClass=skipped", the mutant on rc!=0 plus its own FAIL line (an unrelated crash cannot supply it).

Usage:  python3 web/test/mutants/pb552_berth_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited; without it the leg cannot mount a board.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb552_berth_mutants", env_prefix="PB552")

LEG = "tests/e2e/pb296b-paradrop.mjs"
FIXTURE = "PB552_FIXTURE_MAX_CELLS"

# The old berth, restored in one line: the densest friendly site by blue pieces in two cells, with
# no mask cells planned - exactly what the card asks the mutant to put back.
DENSITY_OLD = "    const plan = berthPlan(armedInf.cells, armedInf.taken, strips);"
DENSITY_NEW = (
    "    const plan = { site: strips.slice().sort((a, b) => roomAt(a, cur) - roomAt(b, cur))[0] || null,"
    " inf: null, air: null, free: 1, maskAll: (armedInf.cells || []).length };"
    "  // MUTANT M-1: the density-only berth"
)


def run_leg(fixture=None):
    assert WT is not None
    env = dict(os.environ)
    env.pop(FIXTURE, None)
    if fixture is not None:
        env[FIXTURE] = str(fixture)
    out_dir = tempfile.mkdtemp(prefix="pb552-mut-evidence-")
    proc = subprocess.run(
        ["node", LEG, "--out=" + out_dir], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def fail_line(out, sentence):
    """The arm's OWN sentence, on a FAIL line. A crash elsewhere cannot supply it."""
    return re.search(r"^FAIL [^\n]*" + re.escape(sentence), out, re.M) is not None


def main():
    rows = []
    rc, out = run_leg()
    clean_ok = rc == 0 and "LEG_VERDICT pb296b rc=0" in out and "checks=22 expected=22" in out
    rows.append((LEG + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED rc=%d)" % rc, rc, out))
    if not clean_ok:
        # A red clean tree proves NOTHING about the mutants and must fail the battery.
        print("the clean tree is not green - the mutants prove nothing")
        if LOG:
            pathlib.Path(LOG).write_text("\n\n".join(
                "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
        for name, verdict, code, body in rows:
            hit = re.search(r"(Error|LEG_VERDICT).*", body)
            print("%-28s %s%s" % (name, verdict, "  <- " + hit.group(0)[:160] if hit else ""))
        return 1

    # ---- the seeded start: one legal cell, so no berth can hold two units
    rc, out = run_leg(fixture=1)
    skip_ok = (rc == 3 and "rcClass=skipped" in out
               and re.search(r"^SKIP the mask offers a berth[^\n]*", out, re.M) is not None
               and "LEG_VERDICT pb296b rc=3" in out)
    rows.append(("seeded-skip-1-cell", "PASS(skip rc=3)" if skip_ok else "FAIL(rc=%d, wanted a SKIP)" % rc, rc, out))

    # ---- M-1: the old density berth, on the same seeded start
    target = WT / LEG
    original = target.read_bytes()
    text = original.decode("utf-8")
    if text.count(DENSITY_OLD) != 1:
        print("the M-1 anchor was found %d times in %s - refusing to guess" % (text.count(DENSITY_OLD), LEG))
        return 1
    target.write_bytes(text.replace(DENSITY_OLD, DENSITY_NEW).encode("utf-8"))
    try:
        rc, out = run_leg(fixture=1)
    finally:
        target.write_bytes(original)
    arm = "the berth's aircraft cell was refused after a planned berth"
    bitten = rc != 0 and fail_line(out, arm)
    verdict = "PASS(red %s)" % arm if bitten else "FAIL(%s)" % (
        "green" if rc == 0 else "rc %d without the arm's own FAIL line" % rc)
    rows.append(("M-1-density-only", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, 3):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-28s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d rows, %d as required, %d wrong" % (len(rows), len(rows) - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
