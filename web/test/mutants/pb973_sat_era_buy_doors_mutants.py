#!/usr/bin/env python3
"""PB-973 mutant battery - GUARD battery for the satellite era doors on the BUY path: pull one
rung out of the two era refusals, and the pin must red by name and exactly.

PB-973's subject is the buy path's era doors (satellite.mjs:220 buySatellite, :314 buyKiller) -
the only thing between a 1918/1942 POST and a satellite that era's roster does not field, because
lobby.buyOp routes satellite kinds by kind alone (lobby.mjs:3078-3082). The census measured both
era sentences dark at cut time: zero test references under web/test. The hazard is pb523's,
satellite edition - on a tree where the era gate is short-circuited the POST walks straight into
the buy, and the 1918 pool is exactly the recon price, so the piece is funded.

The pin that grades the seam is web/test/nodes/pb973_sat_era_buy_doors.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule.

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1-recon-era-door-gone      buySatellite's era gate refuses nothing    -> (p973-recon-era-door)
  M-2-killer-era-door-gone     buyKiller's roster gate refuses nothing    -> (p973-killer-era-door)
  M-3-recon-door-always-shut   buySatellite's era gate refuses every era  -> (p973-era-door-control)
  M-4-killer-sentence-swapped  the killer door speaks the recon sentence  -> (p973-killer-era-door)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb973_sat_era_buy_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb973_sat_era_buy_doors_mutants", env_prefix="PB973")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb973_sat_era_buy_doors.mjs"
TARGET = "web/server/satellite.mjs"

# Anchors, each verified count==1 in web/server/satellite.mjs at cut time (:220 and :314).
RECON_LINE = """  if (!eraHasSatellites(match)) return { error: "There are no satellites in this era." };"""
KILLER_LINE = """  if (!rosterFor(match.era).includes(KILLER)) return { error: "There are no satellite killers in this era." };"""

MUTANTS = [
    ("M-1-recon-era-door-gone", TARGET, RECON_LINE,
     """  if (false && !eraHasSatellites(match)) return { error: "There are no satellites in this era." }; // PB-973 M-1: the recon era door is gone""",
     ["p973-recon-era-door"]),
    ("M-2-killer-era-door-gone", TARGET, KILLER_LINE,
     """  if (false && !rosterFor(match.era).includes(KILLER)) return { error: "There are no satellite killers in this era." }; // PB-973 M-2: the killer era door is gone""",
     ["p973-killer-era-door"]),
    ("M-3-recon-door-always-shut", TARGET, RECON_LINE,
     """  if (true || !eraHasSatellites(match)) return { error: "There are no satellites in this era." }; // PB-973 M-3: the recon door refuses every era""",
     ["p973-era-door-control"]),
    ("M-4-killer-sentence-swapped", TARGET, KILLER_LINE,
     """  if (!rosterFor(match.era).includes(KILLER)) return { error: "There are no satellites in this era." }; // PB-973 M-4: the killer door speaks the recon sentence""",
     ["p973-killer-era-door"]),
]

refuse_self_mutation("pb973_sat_era_buy_doors_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb973_sat_era_buy_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p973-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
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
            restored_bytes = target.read_bytes()
            restored = restored_bytes == original
            restored_md5_hex = hashlib.md5(restored_bytes).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape), with
            # the comparison itself printed on the line (#19283/#19284 rule): a match backed by a
            # visible value, not a bare token.
            print("md5 %s pre=%s restored=%s equal=%s" % (rel, original_md5, restored_md5_hex,
                                                          str(restored_md5_hex == original_md5).lower()))
            restored_md5 = restored_md5_hex == original_md5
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
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB973_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())