#!/usr/bin/env python3
"""PB-394 mutant battery - move the bar, drop the reveal, and the pin must notice.

PB-394 made the intel bar's position readable per round (`scanRoundTrace`) and pinned the seat view
against it at every round edge. This battery breaks each of the three things that pin claims and
runs the pin under each break:

  M-1  server/scan.mjs   scanGate returns null (no bar gate: the pre-PB-158 client-trusting shape)
                         -> the "outside the bar and outside blue's sight" arm reds
  M-2  server/late.mjs   the intel use stops stamping `revealedRound`
                         -> the "sits under the bar ... but is not in blue's seat view" arm reds
  M-3  server/scan.mjs   spanCovers ignores the trailing edge (everything left of the lead is sent)
                         -> the "server's span disagrees with the pinned interval" arm reds
  M-4  public/scan.mjs   scanRoundTrace freezes its per-round x at the purchase instant
                         -> the "reports the bar where the clock puts it" arm reds

M-4 is the one that proves AC (a) is instrumented rather than decorative: with the trace frozen, the
bar is still drawn correctly and the server still gates correctly, and only the per-round answer is
wrong.

The pin runs on the clean tree first (must be green) and again under each mutation, so a red that was
already there cannot be credited to a mutant. "red as required" means rc != 0 AND the first reported
failure carries the arm's own sentence.

Usage:  python3 pb394_intel_bar_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and the pin runs
against a throwaway OPENCHQ_WEB_DATA so the real account database is never opened. OPENCHQ_DATA (the
extracted board) is inherited.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery, run_under_host_lock

WT, LOG = battery("pb394_intel_bar_mutants", env_prefix="PB394")

# (name, file, old text, mutant text, arm phrase the red must carry)
MUTANTS = [
    (
        "M-1-no-bar-gate", "web/server/scan.mjs",
        "  const active = scanStateFor(match, side, now);\n  if (!active || !unit) return null;",
        "  return null;  // MUTANT M-1: the server stops asking where the bar is",
        "outside the bar and outside blue's sight",
    ),
    (
        # PB-909 batch-5 re-anchor: PB-404 expanded the reveal loop to also stamp revealedBy;
        # the anchor follows the loop head + round stamp, the mutation still drops the round.
        "M-2-reveal-dropped", "web/server/late.mjs",
        "    for (const piece of shown) {\n      piece.revealedRound = round;",
        "    for (const piece of shown) {\n      piece.revealedRound = -1;  // MUTANT M-2: the reveal is dropped",
        "sits under the bar",
    ),
    (
        "M-3-trail-ignored", "web/server/scan.mjs",
        "  return n >= state.trail && n < state.lead;",
        "  return n < state.lead;  // MUTANT M-3: everything left of the lead is sent",
        "disagrees with the pinned interval",
    ),
    (
        "M-4-trace-frozen", "web/public/scan.mjs",
        "    const atMs = start + Math.round(k * roundMs);",
        "    const atMs = start;  // MUTANT M-4: every round reports the purchase instant",
        "reports the bar where the clock puts it",
    ),
]

NODE = "pb394_intel_bar.mjs"

# The re-cut's own arms (frodo 11162 / PM 11163). NODE2 grades the ONE producer at the hand board;
# the leg grades the hook, whose call site a node arm cannot reach.
NODE2 = "pb394_drawn_gate.mjs"
LEG = "tests/e2e/pb394-intel-bar.mjs"

DRAWN_MUTANTS = [
    # The producer stops gating: drawnEnemyIds returns the payload's enemy list, which is exactly
    # what the bounced hook did. The arm must red on "the hook's drawn ... is not the painter's set".
    (
        "M-5-producer-returns-payload", "web/public/scan.mjs",
        "  return drawnPieces(pieces, scan, own)\n    .filter((piece) => piece && piece.side !== own)\n    .map((piece) => piece.id);",
        "  return (Array.isArray(pieces) ? pieces : []).filter((piece) => piece && piece.side !== own).map((piece) => piece.id);  // MUTANT M-5",
        "the hook's drawn",
    ),
]

# M-6 reds BOTH the drawn-gate arm's CALL-SITE check (node) and the live leg's moved-clock probe.
# Why the leg needed a probe: PB-158's server gate keeps the payload bar-tight, so a hook that
# ignores the pass draws exactly the payload and every span arm stays green (measured: 23/23 green
# with mutants-recut2.log). The leg now reads the same hook a second time with the page's clock moved
# 2 s ahead - the moved span is disjoint from the real one, so a pass-blind hook keeps intel ids the
# painter has already dropped. Same mutation, two arms: the node arm grades the call shape, the leg
# grades the behaviour.
DRAWN_MUTANTS.append(
    (
        "M-6-hook-blind-to-the-pass", "web/public/app.js",
        "      drawn: drawnEnemyIds(ground, opts, own),",
        "      drawn: drawnEnemyIds(ground, null, own),  // MUTANT M-6: the hook does not read the pass",
        "the hook must call drawnEnemyIds(ground, opts, own) exactly once",
    )
)

LEG_MUTANTS = [
    (
        "M-6-leg-moved-clock", "web/public/app.js",
        "      drawn: drawnEnemyIds(ground, opts, own),",
        "      drawn: drawnEnemyIds(ground, null, own),  // MUTANT M-6 LEG: the hook does not read the pass",
        "the hook's drawn follows the bar it reports",
    ),
]


def run_pin(node=NODE):
    assert WT is not None
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb394-mut-")
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", node], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def run_leg():
    assert WT is not None
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb394-mut-leg-")
    env.setdefault("PB394_LEG_OUT", "1")
    proc = subprocess.run(
        ["node", LEG], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def run_battery():
    rows = []
    rc, out = run_pin()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name, verdict, rc, out))

    # ---- the re-cut's arms: the one producer, and the hook that reads it ---------------------
    rc, out = run_pin(NODE2)
    rows.append((NODE2 + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE2)

    for name, rel, old, new, arm in DRAWN_MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin(NODE2)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name, verdict, rc, out))

    for name, rel, old, new, arm in LEG_MUTANTS:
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
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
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
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(mutated), len(mutated) - len(wrong), len(wrong)))
    return 1 if wrong else 0


def main():
    """PB-1091: refuse a concurrent run instead of grading a load-contaminated wall window."""
    return run_under_host_lock("PB394", run_battery, why=(
        "this battery's leg grades hook samples inside a fixed 19 s wall window (tests/e2e/pb394-intel-bar.mjs:300-301) and reads the armed-pass and sweep rows from it (:355,:358-359); a concurrent run truncates the window."))

if __name__ == "__main__":
    sys.exit(main())
