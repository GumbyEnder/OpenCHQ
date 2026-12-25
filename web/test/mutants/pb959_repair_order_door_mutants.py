#!/usr/bin/env python3
"""PB-959 mutant battery - GUARD battery for the repair ORDER door: pull one rung out of
repair()'s refusal contract, and the pin must red by name and exactly.

PB-959's subject is the command-level door (move.mjs repair(), :915-937; lobby.mjs:2394 is the
single call site) below the step engine pb439/pb447/pb677/pb373 already grade. Manual p.23: a unit
repairs at a friendly city, base or oil field; sea units recover only in a city's dock spaces.
The census (#19026) measured three of the door's rungs dark at order level: land-on-dock, the
enemy-site owner refusal, and the moving refusal. This card pins them; the battery proves each
rung is load-bearing.

The pin that grades the seam is web/test/nodes/pb959_repair_order_door.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token).

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1 owner-door-gone    repair()'s owner check refuses nothing      -> (pb959-enemy-site-door)
  M-2 moving-door-gone   repair()'s moving check refuses nothing     -> (pb959-moving-door)
  M-3 kind-door-gone     repair()'s repairSite gate refuses nothing  -> (pb959-land-on-dock-door)
  M-4 state-never-set    the accepted order sets no repairing state  -> (pb959-own-city-control
                                                                       + pb959-own-dock-hull)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb959_repair_order_door_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb959_repair_order_door_mutants", env_prefix="PB959")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb959_repair_order_door.mjs"

# Anchors, each verified count==1 in web/server/move.mjs at cut time:
# - M-1's owner line is unique (entrench() carries no owner check).
# - M-2's moving line is IDENTICAL in entrench() (:891) and repair() (:921), so the anchor carries
#   repair()'s following site-lookup line, which entrench() does not have.
# - M-3's gate line and M-4's state line are unique in the file.
OWNER_LINE = """  if (site.owner !== side) return { error: `${site.name || "That site"} is not ${side}'s.` };"""
OWNER_MUTANT = """  if (false && site.owner !== side) return { error: `${site.name || "That site"} is not ${side}'s.` }; // PB-959 M-1: the owner door is gone"""
MOVING_PAIR = """  if (Array.isArray(piece.path) && piece.path.length > 0) return { error: "That piece is still moving." };
  const site = (match.sites || []).find((entry) => entry && entry.x === piece.x && entry.y === piece.y);"""
MOVING_MUTANT = """  const site = (match.sites || []).find((entry) => entry && entry.x === piece.x && entry.y === piece.y); // PB-959 M-2: a moving piece can hold a repair order"""
KIND_GATE = """  if (!repairSite(site, piece)) {"""
KIND_MUTANT = """  if (false && !repairSite(site, piece)) { // PB-959 M-3: the kind/domain door is gone"""
STATE_LINE = """  piece.repairing = true;"""
STATE_MUTANT = """  piece.repairing = false; // PB-959 M-4: the door accepts but never sets the state"""

MUTANTS = [
    ("M-1-owner-door-gone", "web/server/move.mjs", OWNER_LINE, OWNER_MUTANT,
     ["pb959-enemy-site-door"]),
    ("M-2-moving-door-gone", "web/server/move.mjs", MOVING_PAIR, MOVING_MUTANT,
     ["pb959-moving-door"]),
    ("M-3-kind-door-gone", "web/server/move.mjs", KIND_GATE, KIND_MUTANT,
     ["pb959-land-on-dock-door"]),
    ("M-4-state-never-set", "web/server/move.mjs", STATE_LINE, STATE_MUTANT,
     ["pb959-own-city-control", "pb959-own-dock-hull"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb959_repair_order_door.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb959-[a-z0-9-]+)\)", out)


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
    print("\nPB959_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())