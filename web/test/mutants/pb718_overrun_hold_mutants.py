#!/usr/bin/env python3
"""PB-718 mutant battery - the held-overrun node is only teeth if a cost on the hold REDs it.

Subject: web/test/nodes/pb718_overrun_hold_cost.mjs, driven through web/test/run-one-node.mjs with
the NODE argv shape the runner takes (`<repo-root> <node-file>`). No HTTP.

The product rule (docs/re/OVERRUN_HOLD_COST.md) is that a held beat costs NOTHING: the blocked step
never reaches the meter debit (FUN_15f4_0002 :4526-4529) and no readiness routine runs. Both mutants
put a cost on the hold - the exact shape of the deviation this card exists to rule on.

Rows:
  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-hold-readiness    the held beat stamps an `inactiveUntil`, i.e. the walker becomes unready
                        for failing to enter                                   -> "unready"
  M-2-hold-bill         the held beat bills the walker 5 move points, which
                        the pass spends out of the meter, so the pass's own
                        debit is 5 where it must be the beat's 13           -> "13-point bill"

Usage:  python3 web/test/mutants/pb718_overrun_hold_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb718_overrun_hold_mutants", env_prefix="PB718")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb718_overrun_hold_cost.mjs"
RUNNER = "web/test/run-one-node.mjs"
MOVE = "web/server/move.mjs"

# The held beat in the "beat not due" branch. The plain push line is not unique: ten of its leading
# spaces also match inside the both-survived branch's twelve. The field line above it is at ten
# spaces in this branch and twelve in the other, so the pair is the unique anchor.
HOLD_ANCHOR = (
    '\n          piece.overrunSide = occupant.side;\n'
    '          events.push({ type: "overrun_hold", pieceId: piece.id, by: occupant.id, x: nx, y: ny, round: onRound });\n'
)
HOLD_HEAD = '\n          piece.overrunSide = occupant.side;\n'

MUTANTS = [
    ("M-1-hold-readiness",
     HOLD_HEAD + '          piece.inactiveUntil = onRound + 4; // MUTANT M-1: a held overrun costs readiness\n'
     '          events.push({ type: "overrun_hold", pieceId: piece.id, by: occupant.id, x: nx, y: ny, round: onRound });\n',
     "unready"),
    ("M-2-hold-bill",
     HOLD_HEAD + '          piece.moveDebt = 5; piece.moveDebtRound = onRound - 1; // MUTANT M-2: a held beat bills move points\n'
     '          events.push({ type: "overrun_hold", pieceId: piece.id, by: occupant.id, x: nx, y: ny, round: onRound });\n',
     # PB-725: the node's held-pass bar now names the bill it expects (80 -> 67, the beat's 13),
     # so a mutant that bills 5 reds with "13-point bill", not with the old "meter" token.
     "13-point bill"),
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
    argv = ["node", RUNNER, str(ROOT_DIR), NODE_FILE]
    rows = []

    rc, out = run(argv)
    ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not ok:
        print("the clean tree is already red - the mutants prove nothing")

    for label, replacement, marker in MUTANTS:
        target = ROOT_DIR / MOVE
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(HOLD_ANCHOR) != 1:
            print("the held-beat anchor was found %d times in %s - refusing to guess" % (text.count(HOLD_ANCHOR), MOVE))
            return 1
        target.write_bytes(text.replace(HOLD_ANCHOR, replacement).encode("utf-8"))
        try:
            rc, out = run(argv)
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
        rows.append((label, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-24s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB718_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
