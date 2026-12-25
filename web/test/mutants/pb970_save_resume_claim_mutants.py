#!/usr/bin/env python3
"""PB-970 battery (re-cut per ruling #19232 item 4): the four DARK rungs of the two-seat
resume-CLAIM lifecycle, one gate removed at a time.

Grades web/test/nodes/pb970_save_resume_claim_guard.mjs. The guard's four arms each own one
dark rung of the claim lifecycle; every mutant removes exactly one gate and must redden exactly
its named arm (exact arm-SET equality: the node prints one FAIL line per arm token, and the
mutant passes only when the red set is exactly [named arm]). M-3's collateral is MEASURED, not
swallowed: if removing the onclose drop reddens any other arm, that arm is named in the red set
or the row fails.

Control: the guard node GREEN on a clean tree (every arm passes).
M-1-cancel-keeps-claim:       lobby.mjs cancelSlotOp returns without dropPending, so a cancelled
                              claim still pairs                    -> pb970-claim-cancel-drops
M-2-expiry-never:             lobby.mjs prunePending's cutoff becomes -Infinity, so an unanswered
                              claim never expires                  -> pb970-claim-expires
M-3-disconnect-keeps-claim:   lobby.mjs peer.onclose (:1062) no longer drops the claim, so a
                              dead tab's claim still opens a room  -> pb970-claim-drops-on-disconnect
M-4-claim-not-replaced:       lobby.mjs resumeSlotOp (:1718) no longer drops the earlier claim,
                              so a fresh claim stacks on it        -> pb970-claim-replaces-prior

The expected sets above are the ruling's mapping; the battery MEASURES them (ruling #19231:
"Expected sets are the battery's to MEASURE, not to assume; declare exactly what reds"). Every
mutant: node RED on its named arm and ONLY that arm, tree restored after each mutant, md5 of
lobby.mjs printed on its own line before the run and after the restore, no marker survives,
worktree clean. Stdout is captured to the --log artifact.

Usage:  python3 web/test/mutants/pb970_save_resume_claim_mutants.py --worktree <path> [--log <path>]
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

LOBBY = WT / "web/server/lobby.mjs"
TOUCHED = (LOBBY,)
NODE_REL = "web/test/nodes/pb970_save_resume_claim_guard.mjs"

# name, path, old, new, expect, expect_suite, kind, why, expected red arm set
MUTANTS = [
    (
        "M-1-cancel-keeps-claim",
        LOBBY,
        "  function cancelSlotOp(username) {\n    dropPending(username);",
        "  function cancelSlotOp(username) {\n    // the drop is gone - a cancelled claim keeps its stake",
        "RED",
        "-",
        "behavioural",
        "cancel no longer drops the stake - the other seat's claim pairs with a cancelled claim",
        ["pb970-claim-cancel-drops"],
    ),
    (
        "M-2-expiry-never",
        LOBBY,
        "    const cutoff = Date.now() - PENDING_MINUTES * 60 * 1000;",
        "    const cutoff = -Infinity;",
        "RED",
        "-",
        "behavioural",
        "the expiry window never closes - an unanswered claim survives and the re-claim pairs with it",
        ["pb970-claim-expires"],
    ),
    (
        "M-3-disconnect-keeps-claim",
        LOBBY,
        "      // A claim to resume staked from a page that is now gone is not a selection: dropping it keeps\n      // a disconnecting seat from pairing a room it never reached.\n      dropPending(username);",
        "      // A claim to resume staked from a page that is now gone is not a selection: dropping it keeps\n      // a disconnecting seat from pairing a room it never reached.\n      // the drop is gone - a disconnecting seat keeps its claim",
        "RED",
        "-",
        "behavioural",
        "the close no longer drops the claim - a dead tab's claim still opens a room",
        ["pb970-claim-drops-on-disconnect"],
    ),
    (
        "M-4-claim-not-replaced",
        LOBBY,
        "    prunePending();\n    dropPending(username);",
        "    prunePending();\n    // the replace is gone - a fresh claim stacks on the earlier one",
        "RED",
        "-",
        "behavioural",
        "a fresh claim no longer replaces the earlier one - the pending read names the stale claim",
        ["pb970-claim-replaces-prior"],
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
    """Run the guard node in a fresh process; returns (verdict, output)."""
    uri = (WT / NODE_REL).as_uri()
    script = (
        "const m = await import(%r);"
        "try { await m.run({}); console.log('PB970_CLAIM_NODE_GREEN'); }"
        "catch (e) { console.error('PB970_CLAIM_NODE_RED: ' + (e && e.message)); process.exit(1); }"
    ) % uri
    run = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=str(WT), capture_output=True, text=True, env=os.environ.copy(),
    )
    verdict = "GREEN" if run.returncode == 0 else "RED"
    return verdict, (run.stdout + run.stderr).strip()


def failed_arms(out):
    """Every `FAIL <token> ::` line the node printed, in order, token only.

    The node's own throw summary starts with 'pb970:', not 'FAIL ', so it is not an arm."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            arms.append(line[5:].split(" :: ", 1)[0].strip())
    return arms


def main():
    clean_check("before the run")
    head = git("rev-parse", "--short", "HEAD").stdout.strip()
    print("worktree %s at %s" % (WT, head))

    md5_before = md5(LOBBY)
    print("lobby.mjs md5 before the run: %s" % md5_before)

    # Control first: the clean tree must be green with no red arm, or nothing below means anything.
    verdict, output = run_node()
    arms = failed_arms(output)
    control_verdict, control_arms = verdict, arms
    ok = verdict == "GREEN" and "PB970_CLAIM_NODE_GREEN" in output and not arms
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

    md5_after = md5(LOBBY)
    print("lobby.mjs md5 after the restore: %s" % md5_after)
    restored = md5_before == md5_after
    print("md5 restore (touched product files byte-identical): %s" % ("OK" if restored else "FAIL"))
    status = git("status", "--porcelain").stdout.strip()
    print("worktree clean after the run: %s" % ("OK" if not status else "FAIL(" + status.splitlines()[0] + ")"))

    if args.log:
        pathlib.Path(args.log).write_text(
            "lobby md5 before: %s\n" % md5_before
            + "lobby md5 after restore: %s\n" % md5_after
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
    print("PB970_CLAIM_MUTANTS_OK")


if __name__ == "__main__":
    main()