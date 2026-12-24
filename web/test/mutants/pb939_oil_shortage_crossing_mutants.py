#!/usr/bin/env python3
"""PB-939 mutant battery - break the oil-shortage CROSSING, one defect per named arm.

Subject: web/test/nodes/pb939_oil_shortage_crossing.mjs, driven through web/test/run-one-node.mjs
in the worktree under test. No HTTP.

The claim is narrow: for every arm PB-939 pins, there is a one-line defect in settleOil /
movementBlocked that puts the shortage state machine back to a state the manual does not describe
(p.6, p.27), and the pin notices it. A mutant that stays green means the arm it targets does not
exist.

Verify-first (the card's rule): the static crunch state and its four effects are pb366's; the
budget's accounting (rates, cap clamp, owner-blind count, the refuel guard) is pb899's; the piece
meters are t033's; the per-era seeds are pb496/pb651's; the order bill and the retired oil_hold
copy are pb661's; the dry-terminal exemption is pb632's. This battery's rows therefore edit only
the CROSSING mechanics - the short-round zeroing, the dry flip, the dry event's transition guard,
movementBlocked's dry gate, and the free-era branch - and cite the nodes above instead of
re-pinning them. pb899's M-3 mutates the refuel guard line; the dry guard line beside it had no
mutant anywhere in the tree before this file.

Rows (the declared red set is the arm letter the node's first failing line names):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-dry-flag-late              `next <= 0` becomes `< 0`: held is 0 but the side reads funded
                                 - movement and the air bill keep going            -> (a)
  M-2-dry-event-every-round      the dry event's `!wasDry` guard goes: the crunch line repeats
                                 every dry round (log spam)                        -> (b)
  M-3-movement-ignores-dry       movementBlocked gates on `dry === false`: the funded side is
                                 "blocked" and the dry side walks                  -> (c)
  M-4-free-era-branch-disabled   the free-era branch never runs: 1942 drains and crosses like
                                 1986, the era control dies                        -> (e)

Each row records the md5 of the edited file before the edit and after the restore and requires
the restore to be byte-identical (pb899 discipline), plus a dirty-set drift check (pb496).

Usage:  python3 web/test/mutants/pb939_oil_shortage_crossing_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb939_oil_shortage_crossing_mutants", env_prefix="PB939")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb939_oil_shortage_crossing.mjs"
RUNNER = "web/test/run-one-node.mjs"
RESOURCES = "web/server/resources.mjs"

# (name, relative path, old, new, declared first-failing arm letters)
MUTANTS = [
    (
        "M-1-dry-flag-late", RESOURCES,
        "  meter.dry = next <= 0;\n",
        "  meter.dry = next < 0; // MUTANT M-1: the crossing round leaves the side dry=false\n",
        ["a"],
    ),
    (
        "M-2-dry-event-every-round", RESOURCES,
        '  if (meter.dry && !wasDry) return { type: "dry", side, kind: OIL };\n',
        '  if (meter.dry) return { type: "dry", side, kind: OIL }; // MUTANT M-2: the dry event repeats every dry round\n',
        ["b"],
    ),
    (
        "M-3-movement-ignores-dry", RESOURCES,
        "    if (meter && meter.dry === true) return kind;\n",
        "    if (meter && meter.dry === false) return kind; // MUTANT M-3: movementBlocked gates on the wrong dry state\n",
        ["c"],
    ),
    (
        "M-4-free-era-branch-disabled", RESOURCES,
        "  if (!oilUsesReserve(oilEra(match))) {\n",
        "  if (false) { // MUTANT M-4: the free era runs the budget path and crosses like 1986\n",
        ["e"],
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+\(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out, "", "", ""))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        before = md5(target)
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
        after = md5(target)
        restored = target.read_bytes() == original and before == after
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
                reasons.append("the file was not restored byte-identically")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out, before, after, "byte-identical" if restored else "DIFFERS"))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, code, body, *_ in
            [(r[0], r[2], r[3]) for r in rows]))
    print("%-46s %-40s %-34s %-34s %s" % ("row", "verdict", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored in rows:
        print("%-46s %-40s %-34s %-34s %s" % (name, verdict, before or "-", after or "-", restored or "-"))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB939_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())