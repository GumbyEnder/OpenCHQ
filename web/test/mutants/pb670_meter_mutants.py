#!/usr/bin/env python3
"""PB-670 mutant battery - one mutation per rule, each must red the named token.

Subject: web/test/nodes/pb670_meter.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                     untouched tree: green, ONE_CTX_OK
  M-1-assign-fill           the fill assigned instead of added (75 + 12 -> 12, not 80)
                                                                   -> PB670-fill
  M-2-dry-fills             the dry gate dropped: a piece with no oil fills anyway
                                                                   -> PB670-dry
  M-3-step-ignores-cost     the step gate reduced to "any credit at all"
                                                                   -> PB670-step
  M-4-two-land-steps        a land kind allowed the old multi-step round
                                                                   -> PB670-landcap
  M-5-reset-zeroes-all      the free reset forgetting the kind >= 5 allowance
                                                                   -> PB670-reset
  M-6-bit0-tops-up          bit 0 ignored by the unowned-site top-up
                                                                   -> PB670-bit0

Usage:  python3 web/test/mutants/pb670_meter_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb670_meter_mutants", env_prefix="PB670")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb670_meter.mjs"
RUNNER = "web/test/run-one-node.mjs"
RESOURCES = "web/server/resources.mjs"
MOVE = "web/server/move.mjs"

FILL_HEAD = ("    }\n    piece.meter = Math.min(cap, meter + allow);\n")
FILL_ANCHOR = FILL_HEAD
FILL_MUTANT = "    }\n    piece.meter = allow; // MUTANT M-1: assignment, not an additive fill\n"

DRY_HEAD = "      if (wallet <= 0) {\n        piece.meterDry = true;\n"
DRY_MUTANT = "      if (false && wallet <= 0) { // MUTANT M-2: a dry piece fills\n        piece.meterDry = true;\n"

STEP_HEAD = ("      const stepCost = metered\n"
             "        ? Math.max(1, stepCostFor(terrainAt(piece.x, piece.y)))\n"
             "        : Math.max(1, Number(next.pace) || 1);\n"
             "      const pace = stepCost;\n"
             "      if (credit < pace) break;\n")
STEP_MUTANT = ("      const stepCost = metered\n"
               "        ? Math.max(1, stepCostFor(terrainAt(piece.x, piece.y)))\n"
               "        : Math.max(1, Number(next.pace) || 1);\n"
               "      const pace = stepCost;\n"
               "      if (credit < 1) break; // MUTANT M-3: the terrain cost is ignored\n")

LANDCAP_HEAD = "    const maxSteps = landKind ? 1 : (metered ? Number.POSITIVE_INFINITY : rate);\n"
LANDCAP_MUTANT = "    const maxSteps = Number.POSITIVE_INFINITY; // MUTANT M-4: land loses its one-step cap\n"

RESET_HEAD = "      piece.meter = code < 5 ? 0 : allow;\n"
RESET_MUTANT = "      piece.meter = 0; // MUTANT M-5: the reset forgets the kind >= 5 allowance\n"

BIT0_HEAD = "          if (piece.meterDry !== true) piece.meter = 20;\n"
BIT0_MUTANT = "          piece.meter = 20; // MUTANT M-6: bit 0 ignored by the top-up\n"

MUTANTS = [
    ("M-1-assign-fill", RESOURCES, FILL_HEAD, FILL_MUTANT, "PB670-fill"),
    ("M-2-dry-fills", RESOURCES, DRY_HEAD, DRY_MUTANT, "PB670-dry"),
    ("M-3-step-ignores-cost", MOVE, STEP_HEAD, STEP_MUTANT, "PB670-step"),
    ("M-4-two-land-steps", MOVE, LANDCAP_HEAD, LANDCAP_MUTANT, "PB670-landcap"),
    ("M-5-reset-zeroes-all", RESOURCES, RESET_HEAD, RESET_MUTANT, "PB670-reset"),
    ("M-6-bit0-tops-up", MOVE, BIT0_HEAD, BIT0_MUTANT, "PB670-bit0"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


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

    for name, rel, old, new, marker in MUTANTS:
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
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB670_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
