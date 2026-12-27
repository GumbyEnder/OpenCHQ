#!/usr/bin/env python3
"""PB-1017 mutant battery - the nuke capital guard's edge set.

Subject: web/test/nodes/pb1017_nuke_capital_guard_edge_set.mjs, driven through
web/test/run-one-node.mjs in the worktree under test. No HTTP.

Rows (the declared red set is the arm label the node's first failing line names):

  clean                    the untouched tree: green, ONE_CTX_OK
  M-0-no-shield            shieldedCapital() always answers null               -> a
                           (the first arm to notice is the refused edge: the enemy band's
                           helper assertion; the file is restored byte-identical)
  M-1-inclusive-25         the strict `< 0x19` becomes `<= 0x19`                -> c
                           (five tiles exactly is refused, which the archive does not do;
                           arm a survives because 20/17/4 are inside under either compare,
                           and arm b survives because the capital-only cell's nearest
                           capital is at d^2 58, clear of both)
  M-2-threshold-16         CAPITAL_SHIELD_DIST2 0x19 -> 0x10                    -> a
                           ((4,2) = 20 is no longer shielded, so the refused-edge arm
                           reds before the offset it stands in for is even reached)
  M-3-threshold-4          CAPITAL_SHIELD_DIST2 0x19 -> 0x04                    -> a
                           ((4,2) = 20 and (4,1) = 17 and (2,0) = 4 all go unshielded;
                           (4,2) is the first assertion in arm a to fail)
  M-4-chebyshev            distanceSquared -> max(|dx|,|dy|) at the compare     -> b
                           (the capital-only cell four tiles north of Smolensk is
                           max(3,7) = 7 from Moscow under Chebyshev, so it shields and
                           arm b's null assertion reds; arm a survives because every
                           refused offset is also < 25 under Chebyshev)
  M-5-city-widening        the shield walk widens from the resolved capital set
                           to every kind-"city" site                            -> b
                           (Smolensk is 16 from the capital-only cell, so the cell
                           shields and arm b reds; the widening adds every kind-"city"
                           site - the non-capital cities become shield sources, while
                           London (10) and Tokyo (35), kind "city" yet already in the
                           capital set, re-enter as no-op duplicates. M-5's teeth and
                           its {b} red set stand.)

The dominance note the card asks for lives in the pin header and the census: any
single-comparison mutation of the guard that accepts (4,1) = 17 or (2,0) = 4 must
also accept (4,2) = 20 (a threshold that admits 17 admits 20, and vice versa for 4),
so arm a's (4,2) assertion reds first - M-2/M-3 measure exactly that. The offsets
themselves are pinned behaviorally by arm (a)/(d) on the clean tree.

Usage:  python3 web/test/mutants/pb1017_nuke_capital_guard_edge_set_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; the mutant is restored byte-for-byte.
"""
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1017_nuke_capital_guard_edge_set_mutants", env_prefix="PB1017EG")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb1017_nuke_capital_guard_edge_set.mjs"
RUNNER = "web/test/run-one-node.mjs"
NUKES = "web/server/nukestrike.mjs"

COMPARE = "    if (distanceSquared(capital, cell) < CAPITAL_SHIELD_DIST2) return capital;"
CONST = "export const CAPITAL_SHIELD_DIST2 = 0x19;"
WALK = "  for (const capital of resolvedCapitals(match).list) {"

MUTANTS = [
    (
        "M-0-no-shield", NUKES, COMPARE,
        "    if (false && distanceSquared(capital, cell) < CAPITAL_SHIELD_DIST2) return capital; // MUTANT M-0: the shield is dropped",
        ["a"],
    ),
    (
        "M-1-inclusive-25", NUKES, COMPARE,
        "    if (distanceSquared(capital, cell) <= CAPITAL_SHIELD_DIST2) return capital; // MUTANT M-1: the strict compare is flipped",
        ["c"],
    ),
    (
        "M-2-threshold-16", NUKES, CONST,
        "export const CAPITAL_SHIELD_DIST2 = 0x10; // MUTANT M-2: threshold 16",
        ["a"],
    ),
    (
        "M-3-threshold-4", NUKES, CONST,
        "export const CAPITAL_SHIELD_DIST2 = 0x04; // MUTANT M-3: threshold 4",
        ["a"],
    ),
    (
        "M-4-chebyshev", NUKES, COMPARE,
        "    if (Math.max(Math.abs(capital.x - cell.x), Math.abs(capital.y - cell.y)) < CAPITAL_SHIELD_DIST2) return capital; // MUTANT M-4: Chebyshev, no wrap",
        ["b"],
    ),
    (
        "M-5-city-widening", NUKES, WALK,
        "  const widened = [...resolvedCapitals(match).list, ...(((match && match.sites) || []).filter((s) => s && s.kind === \"city\")).map((s) => ({ x: s.x, y: s.y, siteId: s.id, name: s.name, side: null }))]; // MUTANT M-5: every city shields, not only capitals\n  for (const capital of widened) {",
        ["b"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb1017:\s+\(([^)]+)\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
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
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB1017EG_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())