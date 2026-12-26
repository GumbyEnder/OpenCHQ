#!/usr/bin/env python3
"""PB-985 mutant battery - break ONE conjunct of the first-foothold sway door at a time, and the
pin must red by name and exactly.

PB-985's subject is the sway door inside occupy()'s capture walk (economy.mjs:611):

    if (from === null && String(kind) === "city" && countryWasNeutral(sites, site)) {
      recordNationSway(match, site, side, match.round);
    }

Manual p.31 "Violating Neutrality" (L1227-1230, verified against the 70-page edition): the
remainder of a neutral country is cheap to sway once the enemy captures a city within it. The
AC1 census (base 25b6e1f9, unmerged siblings scanned per #19219 item 3) measured the door dark:
pb374 (f) pins the positive first foothold and the discount's consumer side, but its two
negative controls are entangled - "held" sets BOTH the from signal and the country signal, so
removing either conjunct alone leaves it green, and "lonely" pins the country-less city, a
different door. No node asserted the absence of a sway record for a base take, an enemy-city
take in an otherwise neutral country, a take whose sister city is held by the other side, or
the city-only filter of countryWasNeutral (:475).

The pin that grades the seam is web/test/nodes/pb985_neutral_takeover_sway_doors.mjs (five
arms: one control + four doors); tests-only, zero product bytes - every mutant mutates the
product file and restores it byte-for-byte, the restored md5 literal is printed on its own line
before the comparison (the #19018 nit shape: a match backed by a visible value, not a bare
token), and the header carries the shipped sha and the pre-run dirty count per the
#19283/#19284 rule, with the post-run dirty count printed so the "dirty=0" claim is a value on
the record, not a bare token.

Four mutants, and the arm set each one must red, as measured on this pin:

  M-1-kind-door-open    the `String(kind) === "city"` conjunct is dropped from the gate
                        -> (pb985-kind-door-closes-on-base)
                        a base take in a fully neutral country now writes the record; the
                        control, the from-door, the country-door and the filter arms all keep
                        their doors shut for their own reasons and stay green.
  M-2-from-door-open    the `from === null` conjunct is dropped from the gate
                        -> (pb985-from-door-closes-on-enemy-city)
                        re-taking an enemy city whose country's other cities are neutral now
                        writes a fresh record; the kind, country and filter arms stay green
                        (the kind conjunct and the sister-city owner byte still block them).
  M-3-country-door-open the `countryWasNeutral(sites, site)` conjunct is dropped from the gate
                        -> (pb985-country-door-closes-on-held-sister)
                        a foothold in a country the OTHER side already holds a city of now
                        writes a record; the kind and from arms stay green (their conjuncts
                        still block), and the control and filter arms expect their records.
  M-4-city-filter-off   the `String(other.kind) !== "city"` filter inside countryWasNeutral is
                        dropped
                        -> (pb985-city-only-filter-ignores-base)
                        an enemy-owned BASE in the captured city's country now disqualifies the
                        nation, so the neutral-city take writes nothing; the gate's own conjuncts
                        still block the kind and from arms, and the control's sister city is a
                        neutral city either way, so it stays green.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output, because
a battery that credits a substring signs a mutant that reds every arm.

The pin runs strictly through web/test/nodes/_only.mjs (the census driver), never bare node.

Usage:  python3 web/test/mutants/pb985_neutral_takeover_sway_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb985_neutral_takeover_sway_doors_mutants", env_prefix="PB985")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb985_neutral_takeover_sway_doors.mjs"
ECONOMY = "web/server/economy.mjs"

# The sway door, one line with its 6-space indent (economy.mjs:611). Unique in its file
# (asserted by the count check below): `countryWasNeutral` is called exactly once.
GATE = '      if (from === null && String(kind) === "city" && countryWasNeutral(sites, site)) {'
GATE_M1 = '      if (from === null && countryWasNeutral(sites, site)) { // PB-985 M-1: the kind conjunct is gone'
GATE_M2 = '      if (String(kind) === "city" && countryWasNeutral(sites, site)) { // PB-985 M-2: the from conjunct is gone'
GATE_M3 = '      if (from === null && String(kind) === "city") { // PB-985 M-3: the country conjunct is gone'

# The city-only filter inside countryWasNeutral (economy.mjs:475), 4-space indent. Unique: the
# only other kind compare in the walk keys on `kind` directly, not `other.kind`.
FILTER = '    if (String(other.kind) !== "city") continue;'
FILTER_M4 = '    if (false) continue; // PB-985 M-4: the city-only filter is gone'

MUTANTS = [
    ("M-1-kind-door-open", ECONOMY, GATE, GATE_M1,
     ["pb985-kind-door-closes-on-base"]),
    ("M-2-from-door-open", ECONOMY, GATE, GATE_M2,
     ["pb985-from-door-closes-on-enemy-city"]),
    ("M-3-country-door-open", ECONOMY, GATE, GATE_M3,
     ["pb985-country-door-closes-on-held-sister"]),
    ("M-4-city-filter-off", ECONOMY, FILTER, FILTER_M4,
     ["pb985-city-only-filter-ignores-base"]),
]

refuse_self_mutation("pb985_neutral_takeover_sway_doors_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb985_neutral_takeover_sway_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb985-[a-z0-9-]+)\)", out)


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
            # the restored literal on its own line BEFORE the comparison (#19283/#19284 rule):
            # a match backed by a visible value, not a bare token.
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

    after = dirty_set()
    print("dirty(after)=%d" % len(after))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB985_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())