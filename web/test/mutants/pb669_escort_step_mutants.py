#!/usr/bin/env python3
"""PB-669 mutant battery - take the 14388 rule out of the step row and watch a parked hull pass.

Subject: web/test/nodes/pb669_escort_step.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (PM 14405 §2):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-14388-rule-gone            stepRowVerdict stops requiring a step when gap > 1 and no
                                 escort_hold row is logged, so the parked afloat round (gap 7,
                                 step 0) passes again -> arm b reds ("a hull that stands still
                                 with gap 7 and no hold fails")
  M-2-release-row-vacuous        releaseVerdict's `rows === 1` loosened to `rows >= 0`, so a
                                 settle round with NO landed row passes -> arm g reds ("no landed
                                 row fails: got true, want false"). frodo's 14576 / 14578 proof
                                 request: the release row is not vacuous.

Anchor is the shipped line in tests/e2e/lib/escort-order.mjs (the kernel the live leg in
tests/e2e/full-match.mjs grades with). The restored file must be byte-identical and the worktree's
dirty set must not move.

Usage:  python3 web/test/mutants/pb669_escort_step_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb669_escort_step_mutants", env_prefix="PB669")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb669_escort_step.mjs"
RUNNER = "web/test/run-one-node.mjs"
KERNEL = "tests/e2e/lib/escort-order.mjs"

RULE = "  const mustStep = gapNow > 1 && !sample.holdLogged;\n"
RULE_MUT = "  const mustStep = false; // MUTANT M-1 (PB-669): the 14388 rule is gone\n"

RELEASE = "  const ok = Number.isFinite(rows) && rows === 1 && shipNull && cargoNull;\n"
RELEASE_MUT = ("  const ok = Number.isFinite(rows) && rows >= 0 && shipNull && cargoNull;"
               " // MUTANT M-2 (PB-669): an absent release row passes\n")

MUTANTS = [
    ("M-1-14388-rule-gone", KERNEL, RULE, RULE_MUT,
     "a hull that stands still with gap 7 and no hold fails"),
    ("M-2-release-row-vacuous", KERNEL, RELEASE, RELEASE_MUT,
     "no landed row fails"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env={**os.environ, "OPENCHQ_DEBUG": ""},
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
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE_FILE)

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
    print("\nPB669_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
