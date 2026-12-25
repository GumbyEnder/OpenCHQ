#!/usr/bin/env python3
"""PB-965 mutant battery - GUARD battery for the oil readout's BOMBED leg: pull the queued raid
out of oilReadout's available, move the era gate, or break the queue's accumulation, and the pin
must red by name and exactly.

PB-965's subject is the page's demand/supply split at resources.mjs:608-612: the readout must
subtract the oil a bombing run queued against the owner's next settlement (PB-157, FUN_1ac5_0dbe
8768-8782) exactly as settleOil does. The census (AC1, at base 25b6e1f9) measured the seam dark:
pb157/pb194 pin the settlement leg of the raid, pb368 pins the demand/supply split WITHOUT a raid
queued, and no node read `bombed` out of oilReadout. A readout that ignored the queue would print
supply the settlement never pays and the suite stayed green.

The pin that grades the seam is web/test/nodes/pb965_oil_readout_bombed.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token).

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1 readout-ignores-the-raid   the readout's available stops subtracting bombed
                                 -> (pb965-bombed-starves-the-readout
                                     + pb965-bombed-queue-accumulates)
  M-2 raid-charged-twice         the readout subtracts the queue twice
                                 -> (pb965-bombed-starves-the-readout
                                     + pb965-bombed-covered-stays-covered
                                     + pb965-bombed-queue-accumulates)
  M-3 era-gate-below-the-leg     the free-era gate stops guarding the leg
                                 -> (pb965-bombed-free-era-inert)
  M-4 queue-overwrites           queueOilLoss overwrites instead of accumulating
                                 -> (pb965-bombed-queue-accumulates)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb965_oil_readout_bombed_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb965_oil_readout_bombed_mutants", env_prefix="PB965")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb965_oil_readout_bombed.mjs"

# Anchors, each verified count==1 in web/server/resources.mjs at cut time:
# - the readout's available line is unique (settleOil's own available line reads `held +
#   Number(flow.in || 0)`, a different string).
# - the era gate `if (demand !== null) {` is unique.
# - the queue accumulation line is unique (settleOil's clear is `if (bombed > 0) meter.bombed = 0;`).
READOUT_AVAILABLE = """    const available = Math.max(0, (Number.isFinite(held) ? held : 0) + (Number(flow.in) || 0) - bombed);"""
IGNORES_RAID = """    const available = Math.max(0, (Number.isFinite(held) ? held : 0) + (Number(flow.in) || 0)); // PB-965 M-1: the readout ignores the queued raid"""
CHARGED_TWICE = """    const available = Math.max(0, (Number.isFinite(held) ? held : 0) + (Number(flow.in) || 0) - 2 * bombed); // PB-965 M-2: the raid is charged twice"""
ERA_GATE = """  if (demand !== null) {"""
GATE_BELOW = """  if (true) { // PB-965 M-3: the era gate sits below the leg"""
QUEUE_LINE = """  meter.bombed = Math.max(0, Number(meter.bombed) || 0) + Math.floor(want);"""
QUEUE_OVERWRITE = """  meter.bombed = Math.floor(want); // PB-965 M-4: the queue overwrites instead of accumulating"""

MUTANTS = [
    ("M-1-readout-ignores-the-raid", "web/server/resources.mjs", READOUT_AVAILABLE, IGNORES_RAID,
     ["pb965-bombed-starves-the-readout", "pb965-bombed-queue-accumulates"]),
    ("M-2-raid-charged-twice", "web/server/resources.mjs", READOUT_AVAILABLE, CHARGED_TWICE,
     ["pb965-bombed-starves-the-readout", "pb965-bombed-covered-stays-covered",
      "pb965-bombed-queue-accumulates"]),
    ("M-3-era-gate-below-the-leg", "web/server/resources.mjs", ERA_GATE, GATE_BELOW,
     ["pb965-bombed-free-era-inert"]),
    ("M-4-queue-overwrites", "web/server/resources.mjs", QUEUE_LINE, QUEUE_OVERWRITE,
     ["pb965-bombed-queue-accumulates"]),
]

refuse_self_mutation("pb965_oil_readout_bombed_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb965_oil_readout_bombed.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb965-[a-z0-9-]+)\)", out)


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
    print("\nPB965_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())