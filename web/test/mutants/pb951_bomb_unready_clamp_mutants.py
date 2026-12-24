#!/usr/bin/env python3
"""PB-951 mutant battery - GUARD battery for the bomb-hit unready clamp and the facility
no-write arm: pull one piece out of the site-side bookkeeping, and the pin must red by name.

PB-951's subject is the mutation side of the bombing rule's site bookkeeping (Manual p.25: a
bombing run adds to the site's timer, FUN_1ac5_0dbe @ 1ac5:0dbe, decompiled.c 8768-8782; the
archive's stacked-setter principle is ledger row R-05 - "a plane already unready keeps the
longer wait instead of having it shortened"). air.mjs:1117-1120 carries the clamp
`base = Math.max(round, readyRoundOf(bombTarget))` behind the `!facility` gate at :1117, and
:1093/:1134 carry the facility split. Nothing in the tree graded the clamp or the facility
no-write before this card (verify-first census in the pin header): pb157's readyRound arms are
all first-bomb, pb194 pins the event's unready:0 for a field but never reads the field's
readyRound, and no node test asserts a readyRound beyond the first window.

The pin that grades the seam is web/test/nodes/pb951_bomb_unready_clamp.mjs; every anchor below
is a string the shipped code carries, so each mutant mutates the product file and restores it
byte-for-byte (AC3's md5 proof). Tests-only card: zero product bytes are committed, and the
battery puts every mutated line back.

Three mutants, and the arm set each must red, as measured on this pin:

  M-1 clamp-reset       the clamp resets from the current round (`base = round`)
                        -> (pb951-clamp-extend): the repeat bomb at round 12 lands 17 instead
                           of 20 - the open window is shortened, the R-05 principle broken.
  M-2 clamp-stale       the clamp reads only the stale mark (`base = readyRoundOf(...)`)
                        -> (pb951-first-window) + (pb951-window-restarts): the first bomb on a
                           ready city lands 5 instead of 15 (the window opens in the past), and
                           a bomb at round 20 on a city whose stale mark is 15 lands 20 instead
                           of 25 - the window never restarts.
  M-3 facility-gate     the `!facility` no-write gate is dropped
                        -> (pb951-facility-no-write): the bombed type-5 field takes a
                           readyRound write (15) - oil loss becomes production loss.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output, because
a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb951_bomb_unready_clamp_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore. The pin drives the
match in-process (openMatch + sendMission, pb157's pattern): no server, no real store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb951_bomb_unready_clamp_mutants", env_prefix="PB951")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb951_bomb_unready_clamp.mjs"

# The clamp line and the gate line, each unique in air.mjs (verified at compose: count 1).
CLAMP_ANCHOR = "      const base = Math.max(round, readyRoundOf(bombTarget));"
GATE_ANCHOR = "    if (!facility && bomb.unreadyRounds > 0) {"

MUTANTS = [
    ("M-1-clamp-reset", "web/server/air.mjs", CLAMP_ANCHOR,
     "      const base = round; // PB-951 M-1: the clamp resets from the current round",
     ["pb951-clamp-extend"]),
    ("M-2-clamp-stale", "web/server/air.mjs", CLAMP_ANCHOR,
     "      const base = readyRoundOf(bombTarget); // PB-951 M-2: the clamp reads only the stale mark",
     ["pb951-first-window", "pb951-window-restarts"]),
    ("M-3-facility-gate", "web/server/air.mjs", GATE_ANCHOR,
     "    if (bomb.unreadyRounds > 0) { // PB-951 M-3: the facility no-write gate is gone",
     ["pb951-facility-no-write"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb951_bomb_unready_clamp.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb951-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB951_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())