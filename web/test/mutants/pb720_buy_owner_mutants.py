#!/usr/bin/env python3
"""PB-720 mutant battery - the side test is only teeth if dropping it REDs the arm by name.

Subjects, both graded on the same rule and the same fixture:
  tests/e2e/buy-credit.test.mjs         the card's own node arm (OM 15122 §1), plain node
  web/test/nodes/pb720_buy_owner.mjs    the suite's carrier, through web/test/run-one-node.mjs
No HTTP.

This card is tests-only, so the mutations break the CREDIT RULE (tests/e2e/lib/buy-credit.mjs),
which is the same code both arms and both live legs import.

Rows:
  clean                untouched tree: green on both arms
  M-1-drop-side        `p.side === side` becomes `() => true`, i.e. the pre-PB-720 credit: the first
                       new id, whoever owns it                    -> PB720-same-round (both arms)
  M-2-refusal-falls-back  the side test stays, but an empty `ours` falls back to the first new id
                       instead of refusing, so a red-only window is credited
                                                                  -> PB720-red-only (both arms)

Usage:  python3 web/test/mutants/pb720_buy_owner_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb720_buy_owner_mutants", env_prefix="PB720")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

CARD_TEST = "tests/e2e/buy-credit.test.mjs"
NODE_FILE = "pb720_buy_owner.mjs"
RUNNER = "web/test/run-one-node.mjs"
LIB = "tests/e2e/lib/buy-credit.mjs"

# (label, argv, is the suite's ONE_CTX runner, green token)
TARGETS = [
    ("card", ["node", CARD_TEST], False, "PASS"),
    ("suite", ["node", RUNNER, str(ROOT_DIR), NODE_FILE], True, "ONE_CTX_OK"),
]

OWNER_FILTER = "  const ours = fresh.filter((p) => p.side === side);\n"
OWNER_DROPPED = "  const ours = fresh.filter(() => true); // MUTANT M-1\n"

REFUSAL = "  if (!ours.length) return null; // a red buy (or a red column in sight) is a refusal\n"
REFUSAL_FALLBACK = "  if (!ours.length) return fresh[0]; // MUTANT M-2\n"

MUTANTS = [
    ("M-1-drop-side", OWNER_FILTER, OWNER_DROPPED, "PB720-same-round"),
    ("M-2-refusal-falls-back", REFUSAL, REFUSAL_FALLBACK, "PB720-red-only"),
]


def run(argv):
    proc = subprocess.run(
        argv, cwd=str(ROOT_DIR), env=dict(os.environ),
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
    for label, argv, _suite, marker in TARGETS:
        rc, out = run(argv)
        ok = rc == 0 and marker in out
        rows.append((label + "-clean", "PASS" if ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
        if not ok:
            print("the clean tree is already red for %s - the mutants prove nothing" % label)

    for name, old, new, marker in MUTANTS:
        target = ROOT_DIR / LIB
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), LIB))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        ran = []
        try:
            for label, argv, suite, _tok in TARGETS:
                rc, out = run(argv)
                ran.append((label, suite, rc, out))
        finally:
            target.write_bytes(original)
        restored = target.read_bytes() == original
        drift = dirty_set() != baseline
        for label, suite, rc, out in ran:
            named = marker in out and (("ONE_CTX_FAIL" in out) if suite else True)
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
            rows.append((name + "/" + label, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-30s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB720_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
