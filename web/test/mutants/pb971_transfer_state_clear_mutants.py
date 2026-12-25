#!/usr/bin/env python3
"""PB-971 battery: transferPiece's state-clear block (move.mjs:712-731), one clear removed
at a time.

Grades web/test/nodes/pb971_transfer_state_clear.mjs. The guard's six arms each own one fact
a transfer must end - the dig, the repair, the pin, the order cell, the hold memory and the
still/fight counters; every mutant removes exactly one clear and must redden exactly its named
arm (exact arm-SET equality: the node prints one FAIL line per arm token, and the mutant passes
only when the red set is exactly [named arm]). Collateral is MEASURED, not swallowed (ruling
#19231): if removing one clear reddens any other arm, that arm is named in the red set or the
row fails.

Invocation rule (#19249 nit 1): the guard node is reached ONLY through
web/test/nodes/_only.mjs - never bare node, never a python-wrapped node -e.

Control: the guard node GREEN on a clean tree (every arm passes).
M-1-entrench-keeps:   transferPiece no longer ends the dig        -> pb971-transfer-ends-entrench
M-2-repair-keeps:     transferPiece no longer ends the repair     -> pb971-transfer-ends-repair
M-3-pin-keeps:        transferPiece no longer ends the pin        -> pb971-transfer-ends-pin
M-4-order-cell-kept:  transferPiece no longer drops the order cell (PB-687)
                                                                   -> pb971-transfer-ends-order-cell
M-5-hold-keeps:       transferPiece no longer clears the hold memory
                                                                   -> pb971-transfer-ends-hold
M-6-counters-keep:    transferPiece no longer zeroes still/fight  -> pb971-transfer-ends-counters

Every mutant: node RED on its named arm and ONLY that arm, tree restored after each mutant, md5
of move.mjs printed on its own line before the run and after the restore, no marker survives,
worktree clean. Stdout is captured to the --log artifact.

Usage:  python3 web/test/mutants/pb971_transfer_state_clear_mutants.py --worktree <path> [--log <path>]
"""
import argparse
import hashlib
import os
import pathlib
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument("--worktree", required=True)
parser.add_argument("--log", default=None)
args = parser.parse_args()
WT = pathlib.Path(args.worktree).resolve()

MOVE = WT / "web/server/move.mjs"
TOUCHED = (MOVE,)
NODE_REL = "web/test/nodes/pb971_transfer_state_clear.mjs"
NODE_FILE = "pb971_transfer_state_clear.mjs"
ONLY_REL = "web/test/nodes/_only.mjs"

# name, path, old, new, expect, expect_suite, kind, why, expected red arm set
MUTANTS = [
    (
        "M-1-entrench-keeps",
        MOVE,
        "  piece.detours = 0;\n  piece.entrenched = false;\n  piece.repairing = false;",
        "  piece.detours = 0;\n  // the entrench end is gone - a transferred unit keeps its old-location dig\n"
        "  piece.repairing = false;",
        "RED",
        "-",
        "behavioural",
        "the transfer no longer ends the dig - the unit keeps its old-location entrench",
        ["pb971-transfer-ends-entrench"],
    ),
    (
        "M-2-repair-keeps",
        MOVE,
        "  piece.repairing = false;\n  piece.pinned = false;\n  delete piece.orderCell;",
        "  // the repair end is gone - a transferred unit keeps repairing at the old place\n"
        "  piece.pinned = false;\n  delete piece.orderCell;",
        "RED",
        "-",
        "behavioural",
        "the transfer no longer ends the repair - the repair tick would heal at the old place",
        ["pb971-transfer-ends-repair"],
    ),
    (
        "M-3-pin-keeps",
        MOVE,
        "  piece.pinned = false;\n  delete piece.orderCell;",
        "  // the pin end is gone - a transferred unit keeps its old-location pin\n"
        "  delete piece.orderCell;",
        "RED",
        "-",
        "behavioural",
        "the transfer no longer ends the pin - a militia pin drags along to the new location",
        ["pb971-transfer-ends-pin"],
    ),
    (
        "M-4-order-cell-kept",
        MOVE,
        "  delete piece.orderCell; // PB-687: a transfer ends the order, so the pin no longer sees an arrival",
        "  // the order-cell end is gone - the pin still sees an arrival at the old cell",
        "RED",
        "-",
        "behavioural",
        "the transfer no longer drops the order cell - the garrison pin still sees an arrival (PB-687)",
        ["pb971-transfer-ends-order-cell"],
    ),
    (
        "M-5-hold-keeps",
        MOVE,
        '  piece.heldBy = null;\n  piece.heldCell = null;\n  piece.holdRounds = 0;\n'
        '  // p.31: "This does not cause air units to become unready." A plane arrives with no rounds owed,',
        "  // the hold end is gone - a transferred unit drags its old-location hold memory\n"
        '  // p.31: "This does not cause air units to become unready." A plane arrives with no rounds owed,',
        "RED",
        "-",
        "behavioural",
        "the transfer no longer clears the hold memory - a second hold at the new place stays silent",
        ["pb971-transfer-ends-hold"],
    ),
    (
        "M-6-counters-keep",
        MOVE,
        "  piece.stillRounds = 0;\n  piece.fightRounds = 0;\n  piece.heldBy = null;",
        "  // the counter end is gone - a transferred unit keeps its old-location counters\n"
        "  piece.heldBy = null;",
        "RED",
        "-",
        "behavioural",
        "the transfer no longer zeroes the still/fight counters - the old location's counts drag along",
        ["pb971-transfer-ends-counters"],
    ),
]


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def git(*a):
    return subprocess.run(["git", "-C", str(WT)] + list(a), capture_output=True, text=True)


def clean_check(stage):
    out = git("status", "--porcelain").stdout.strip()
    if out:
        print("ABORT: tree not clean %s:\n%s" % (stage, out))
        sys.exit(2)


def run_node():
    """Run the guard node through the house driver _only.mjs (#19249 nit 1: the only
    invocation). Returns (verdict, output)."""
    run = subprocess.run(
        ["node", ONLY_REL, NODE_FILE],
        cwd=str(WT), capture_output=True, text=True, env=os.environ.copy(),
    )
    verdict = "GREEN" if run.returncode == 0 else "RED"
    return verdict, (run.stdout + run.stderr).strip()


def failed_arms(out):
    """Every `FAIL <token> ::` line the node printed, in order, token only.

    The node's own throw summary starts with 'pb971:', not 'FAIL ', so it is not an arm."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            arms.append(line[5:].split(" :: ", 1)[0].strip())
    return arms


def main():
    clean_check("before the run")
    head = git("rev-parse", "--short", "HEAD").stdout.strip()
    print("worktree %s at %s" % (WT, head))
    print("invocation: node %s %s (house driver, #19249 nit 1)" % (ONLY_REL, NODE_FILE))

    md5_before = md5(MOVE)
    print("move.mjs md5 before the run: %s" % md5_before)

    # Control first: the clean tree must be green with no red arm, or nothing below means anything.
    verdict, output = run_node()
    arms = failed_arms(output)
    control_verdict, control_arms = verdict, arms
    ok = verdict == "GREEN" and "ONE_OK" in output and not arms
    print("control (clean tree)                 %-5s expected GREEN  %-2s arms=%s"
          % (verdict, "OK" if ok else "!!", arms))
    if not ok:
        print(output[:1200])
        print("MISMATCH control: the clean tree is not green - the guard or its ground is broken")
        sys.exit(1)

    rows = []
    for name, path, old, new, expect, expect_suite, kind, why, expect_arms in MUTANTS:
        src = path.read_text()
        if src.count(old) != 1:
            print("ABORT: %s: anchor occurs %d times in %s" % (name, src.count(old), path.name))
            sys.exit(2)
        path.write_text(src.replace(old, new))
        try:
            verdict, output = run_node()
        finally:
            path.write_text(src)
        arms = failed_arms(output)
        good = verdict == expect and arms == expect_arms
        print("%-38s %-5s expected %-5s %-2s %-11s red-set %s expected %s"
              % (name, verdict, expect, "OK" if good else "!!", kind, arms, expect_arms))
        first = output.splitlines()[0][:300] if output.splitlines() else "(no output)"
        print("    %s" % first)
        if not good:
            print(output[:1200])
        rows.append((name, verdict, expect, good))

    md5_after = md5(MOVE)
    print("move.mjs md5 after the restore: %s" % md5_after)
    restored = md5_before == md5_after
    print("md5 restore (touched product files byte-identical): %s" % ("OK" if restored else "FAIL"))
    status = git("status", "--porcelain").stdout.strip()
    print("worktree clean after the run: %s" % ("OK" if not status else "FAIL(" + status.splitlines()[0] + ")"))

    if args.log:
        pathlib.Path(args.log).write_text(
            "move.mjs md5 before: %s\n" % md5_before
            + "move.mjs md5 after restore: %s\n" % md5_after
            + "invocation: node %s %s\n" % (ONLY_REL, NODE_FILE)
            + "control: %s arms=%s\n" % (control_verdict, control_arms)
            + "".join("=== %s %s expected=%s\n" % (n, v, e) for n, v, e, _ in rows)
        )

    bad = [r for r in rows if not r[3]]
    print()
    print("%d mutants, %d as expected, %d mismatched" % (len(rows), len(rows) - len(bad), len(bad)))
    if bad or not restored or status:
        for name, verdict, expect, good in bad:
            print("  MISMATCH %s: verdict %s (expected %s)" % (name, verdict, expect))
        sys.exit(1)
    print("PB971_STATE_CLEAR_MUTANTS_OK")


if __name__ == "__main__":
    main()