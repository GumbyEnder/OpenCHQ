#!/usr/bin/env python3
"""PB-975 mutant battery - GUARD battery for the AIR BERTH rule in air.mjs: pull one rung out of
the berth doors (or the carrier acceptances), and the pin must red by name and exactly.

PB-975's subject is the berth rule the manual states once and the code implements three times:
transferPlane's generic berth door (air.mjs:466 - "air units go only to a friendly city, base or
carrier"), its interpolated enemy/neutral sibling (:465 - "<site> is not yours"), and sendMission's
no-base door (:910 - "No friendly city, base or carrier within reach."), plus the two ACCEPTANCES
on the same rule: the unloaded transfer that lands ON a carrier's cell (the carrier branch of the
berth search, :459-462) and the mission whose baseFor answer is a carrier (:257-260's fallback,
read by the door at :910). The census measured all three refusal sentences dark at cut time: zero
test references under web/test (air_missions grades the no-base door's error PRESENCE only, and
pb244 grades the carrier transfer NOTE as a pure function - neither asserts these sentences or the
order-side events). The note/charge/stacking family, the loaded-transfer doors, baseFor's
briefing-side rule and the bombing/interception/capture families are cited not re-graded (pb244,
pb526, pb528, pb296a, pb296b, pb540, pb325, pb954, pb157, pb468, t021, pb911, ...).

The pin that grades the seam is web/test/nodes/pb975_air_berth_doors.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule.

Five mutants, and the arm sets they must red, as measured on this pin:

  M-1-water-door-gone        the generic berth door refuses nothing    -> (p975-water-door)
  M-2-enemy-berth-door-gone  the interpolated door falls to the generic -> (p975-enemy-berth-door)
  M-3-mission-door-gone      the no-base mission door refuses nothing   -> (p975-mission-no-base-door)
  M-4-carrier-berth-gone     the carrier branch of the berth search never matches
                                                              -> (p975-carrier-berth-transfer)
  M-5-base-carrier-gone      baseFor's carrier fallback never matches   -> (p975-carrier-base-mission)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb975_air_berth_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb975_air_berth_doors_mutants", env_prefix="PB975")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb975_air_berth_doors.mjs"
TARGET = "web/server/air.mjs"

# Anchors, each verified count==1 in web/server/air.mjs at cut time. The carrier berth search's
# kind line alone occurs twice (basedOnCarrier :394 and transferPlane :460), so M-4's anchor is
# the wx/y comparison line, which occurs once (:461 - basedOnCarrier compares at.x/at.y).
WATER_LINE = """    return { error: "Can't transfer there: air units go only to a friendly city, base or carrier." };"""
ENEMY_LINE = """    if (site && site.owner !== side) return { error: "Can't transfer there: " + where + " is not yours." };"""
NOBASE_LINE = """  if (!base) return { error: "No friendly city, base or carrier within reach." };"""
BERTH_XY = """      Number(unit.x) === wx && Number(unit.y) === y,"""
BASE_CARRIER = """    (unit) => unit && unit.side === side && unit.kind === "carrier" && candidate(unit),"""

MUTANTS = [
    ("M-1-water-door-gone", TARGET, WATER_LINE,
     """    if (false) return { error: "Can't transfer there: air units go only to a friendly city, base or carrier." }; // PB-975 M-1: the water door is gone""",
     ["p975-water-door"]),
    ("M-2-enemy-berth-door-gone", TARGET, ENEMY_LINE,
     """    if (false && site && site.owner !== side) return { error: "Can't transfer there: " + where + " is not yours." }; // PB-975 M-2: the enemy-berth door is gone""",
     ["p975-enemy-berth-door"]),
    ("M-3-mission-door-gone", TARGET, NOBASE_LINE,
     """  if (false && !base) return { error: "No friendly city, base or carrier within reach." }; // PB-975 M-3: the no-base mission door is gone""",
     ["p975-mission-no-base-door"]),
    ("M-4-carrier-berth-gone", TARGET, BERTH_XY,
     """      Number(unit.x) === wx - 1000 && Number(unit.y) === y, // PB-975 M-4: the carrier berth is never found""",
     ["p975-carrier-berth-transfer"]),
    ("M-5-base-carrier-gone", TARGET, BASE_CARRIER,
     """    (unit) => unit && unit.side === side && false && unit.kind === "carrier" && candidate(unit), // PB-975 M-5: the carrier base fallback is gone""",
     ["p975-carrier-base-mission"]),
]

refuse_self_mutation("pb975_air_berth_doors", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb975_air_berth_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p975-[a-z0-9-]+)\)", out)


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
    print("\nPB975_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())