#!/usr/bin/env python3
"""PB-548 mutant battery - the pb376 live leg must be able to FAIL on both things the card fixed.

PB-548 (PM 12810) is tests-only: the leg already ran and could not be trusted on two arms.

  (a) it sampled the round eight times at 700 ms and could grade round 0; a bot-paced room's first
      beat may land after that window, so the round-passed precondition could read 0 and stop a
      working launch. The fix is a bounded WAIT on the round the server actually advances to.
  (b) it matched the pre-PB-521 sentence `a nuke was launched`; the firing seat's own line is
      `you (Blue) launched a nuke` (log.mjs:868), so the launch arm graded a string the host no
      longer prints.

The card asks for ONE mutant (the old regex) that goes red. M-2 is added because (a) is the other
half of the card and nothing else proves the WAIT is load-bearing: 1986 opens in the cold war, whose
counter is 129.2 s of real time, and a bot seat never presses Begin Hostilities (PB-521 a). With
PEACE_WAIT_MS at 0 the leg never waits out the window, never presses, and no round ever passes.

  M-1-old-launch-line   LAUNCH_LINE is the old /nuke was launched/i  -> "the log names the launch"
  M-2-no-peace-wait     PEACE_WAIT_MS is 0 (no wait on the window)   -> "the clock is running and
                                                                        a round has passed"

"red as required" means rc != 0 AND the output carries the arm's own FAIL line. The clean tree runs
first and must be green, so a red that was already there cannot be credited to a mutant. Every
mutation is restored byte-for-byte in a finally, and the leg runs against its OWN spawned loopback
server with a throwaway data dir, so no live host and no real account database is touched.

Usage:  python3 web/test/mutants/pb548_legregex_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited; without it the leg cannot mount a board.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb548_legregex_mutants", env_prefix="PB548")

LEG = "tests/e2e/pb376-nuke.mjs"

MUTANTS = [
    (
        "M-1-old-launch-line", LEG,
        "const LAUNCH_LINE = /you \\(Blue\\) launched a nuke/;",
        "const LAUNCH_LINE = /nuke was launched/i;  // MUTANT M-1: the pre-PB-521 sentence",
        "the log names the launch",
    ),
    (
        "M-2-no-peace-wait", LEG,
        "const PEACE_WAIT_MS = 180000;",
        "const PEACE_WAIT_MS = 0;  // MUTANT M-2: never wait out the cold war",
        "the clock is running and a round has passed",
    ),
]


def run_leg():
    assert WT is not None
    env = dict(os.environ)
    env["PB376_OUT"] = tempfile.mkdtemp(prefix="pb548-mut-evidence-")
    proc = subprocess.run(
        ["node", LEG], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def arm_red(out, arm):
    """A red counts only when the arm's OWN FAIL line is in the output.

    rc != 0 alone is not a verdict: a late crash (an undefined name in the evidence payload) also
    exits 1 and prints every mark's PASS/FAIL above it, so a phrase-presence test credits the crash
    as if the mutant had bitten. The marks print "FAIL <step> — detail", so the line has to start
    with FAIL and carry the arm's sentence.
    """
    return re.search(r"^FAIL [^\n]*" + re.escape(arm), out, re.M) is not None


def main():
    rows = []
    rc, out = run_leg()
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        # A red clean tree proves NOTHING about the mutants and must fail the battery: crediting a
        # mutant row here is how a crash becomes a "red as required".
        print("the clean tree is already red for %s - the mutants prove nothing" % LEG)
        if LOG:
            pathlib.Path(LOG).write_text("\n\n".join(
                "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
        for name, verdict, code, body in rows:
            hit = re.search(r"Error: .*", body)
            print("%-28s %s%s" % (name, verdict, "  <- " + hit.group(0)[:160] if hit else ""))
        return 1

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg()
        finally:
            target.write_bytes(original)
        bitten = rc != 0 and arm_red(out, arm)
        verdict = "PASS(red %s)" % arm if bitten else "FAIL(%s)" % (
            "green" if rc == 0 else "rc %d without the arm's own FAIL line" % rc)
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-28s %s%s" % (name, verdict, tail))
    mutated = [row for row in rows if not row[0].endswith("-clean")]
    wrong = [row for row in mutated if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(mutated), len(mutated) - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
