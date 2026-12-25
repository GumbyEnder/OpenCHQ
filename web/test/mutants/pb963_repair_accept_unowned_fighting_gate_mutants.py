#!/usr/bin/env python3
"""PB-963 mutant battery - GUARD battery for the repair door's remaining dark rungs and the
step gate's fighting term: pull one rung out, and the pin must red by name and exactly.

PB-963's subject is the census follow-ups PB-959 flagged (#19026, #19033, #19042): the BASE and
OIL FIELD accepts at order level (move.mjs repair() / repairSite()), the owner door's unowned
branch and its nameless-site fallback, and repairStep's fighting term (T-015: the original repairs
only a piece not in contact). Manual p.23: a unit repairs at a friendly city, base or oil field.

The pin that grades the seam is
web/test/nodes/pb963_repair_accept_unowned_fighting_gate.mjs; tests-only, zero product bytes -
every mutant mutates the product file and restores it byte-for-byte (AC3's md5 proof), and the
restored md5 literal is printed on its own line before the comparison (the #19018 nit shape).

Six mutants, and the arm sets they must red, as measured on this pin:

  M-1 base-kind-gone           LAND_REPAIR_KINDS loses "base"            -> (pb963-base-accept)
  M-2 oil-disjunct-gone        repairSite loses the oil-field branch     -> (pb963-oilfield-accept)
  M-3 null-owner-accept        the owner door refuses only an owner      -> (pb963-neutral-site-door
                                                                           + pb963-unnamed-site-door)
  M-4 nameless-fallback-gone   the refusal drops the "That site" wording -> (pb963-unnamed-site-door)
  M-5 fighting-gate-gone       repairStep's gate loses the fighting term -> (pb963-fighting-step-gate)
  M-6 door-gains-fighting-check  the order door grows a fighting refusal -> (pb963-fighting-order-door)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb963_repair_accept_unowned_fighting_gate_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb963_repair_accept_unowned_fighting_gate_mutants", env_prefix="PB963")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb963_repair_accept_unowned_fighting_gate.mjs"

# Anchors, each verified count==1 in web/server/move.mjs at cut time:
# - M-1's kind-set line and M-2's repairSite return are unique.
# - M-3's owner line is unique (entrench() carries no owner check); M-4's name-fallback substring
#   sits INSIDE M-3's line, but each mutant is applied to the clean tree on its own and restored
#   before the next is written, so the overlap cannot compose.
# - M-5's gate line is unique in move.mjs; combat.mjs carries a fighting term of its own for the
#   dig seam (pb906's M-3 mutates that copy) - this battery never touches combat.mjs.
# - M-6's state line is unique; the insertion grows the door - the only additive mutant in the set.
KIND_SET = """const LAND_REPAIR_KINDS = new Set(["city", "capital", "base"]);"""
KIND_SET_MUTANT = """const LAND_REPAIR_KINDS = new Set(["city", "capital"]); // PB-963 M-1: a base is not repair ground"""
OIL_RETURN = """  return LAND_REPAIR_KINDS.has(site.kind) || isOilField(site);"""
OIL_RETURN_MUTANT = """  return LAND_REPAIR_KINDS.has(site.kind); // PB-963 M-2: the oil-field branch is gone"""
OWNER_LINE = """  if (site.owner !== side) return { error: `${site.name || "That site"} is not ${side}'s.` };"""
OWNER_MUTANT = """  if (site.owner !== null && site.owner !== side) return { error: `${site.name || "That site"} is not ${side}'s.` }; // PB-963 M-3: an unowned site is repair ground"""
NAME_FALLBACK = 'site.name || "That site"'
NAME_FALLBACK_MUTANT = "site.name"
FIGHTING_GATE = """    if (!friendly || moving || fighting || dryNoRepair) {"""
FIGHTING_GATE_MUTANT = """    if (!friendly || moving || dryNoRepair) { // PB-963 M-5: the fighting term is gone"""
STATE_LINE = """  piece.repairing = true;"""
STATE_MUTANT = """  if (piece.fighting !== null && piece.fighting !== undefined) return { error: "That piece is in contact." }; // PB-963 M-6: the door grows a fighting refusal
  piece.repairing = true;"""

MUTANTS = [
    ("M-1-base-kind-gone", "web/server/move.mjs", KIND_SET, KIND_SET_MUTANT,
     ["pb963-base-accept"]),
    ("M-2-oil-disjunct-gone", "web/server/move.mjs", OIL_RETURN, OIL_RETURN_MUTANT,
     ["pb963-oilfield-accept"]),
    ("M-3-null-owner-accept", "web/server/move.mjs", OWNER_LINE, OWNER_MUTANT,
     ["pb963-neutral-site-door", "pb963-unnamed-site-door"]),
    ("M-4-nameless-fallback-gone", "web/server/move.mjs", NAME_FALLBACK, NAME_FALLBACK_MUTANT,
     ["pb963-unnamed-site-door"]),
    ("M-5-fighting-gate-gone", "web/server/move.mjs", FIGHTING_GATE, FIGHTING_GATE_MUTANT,
     ["pb963-fighting-step-gate"]),
    ("M-6-door-gains-fighting-check", "web/server/move.mjs", STATE_LINE, STATE_MUTANT,
     ["pb963-fighting-order-door"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb963_repair_accept_unowned_fighting_gate.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb963-[a-z0-9-]+)\)", out)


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
            restored_bytes = target.read_bytes()
            restored = restored_bytes == original
            restored_md5_hex = hashlib.md5(restored_bytes).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape):
            # a match backed by a visible value, not a bare token.
            print("md5 %s pre=%s restored=%s" % (rel, original_md5, restored_md5_hex))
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
    print("\nPB963_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())