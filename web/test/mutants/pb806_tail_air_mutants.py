#!/usr/bin/env python3
"""PB-806 mutant battery - 1ede's tail air order: its latch, its budget, its mode, its scan.

web/test/nodes/pb806_tail_air.mjs grades FUN_107e_1ede (decompiled.c 1949-1973) and the call site
that owns it (1238-1245): the tail asks the ready air slots for ONE strike after the loop, only while
the pass's air latch (bVar2) is clear and the shared counter is under three, with 22ee's mode argument
at 2 and a scan that advances past every slot 22ee declined.

Mutants:
  M-1-tail-air-ignores-latch     `!bVar2` dropped from 1241            -> PB806-tail-skip-flown
  M-2-tail-air-ignores-budget    `local_c < 3` dropped from 1241       -> PB806-tail-skip-spent
  M-3-tail-mode-one              22ee's mode 2 forced to 1 (1968)      -> PB806-tail-strike
  M-4-scan-stops-at-first-slot   1969-1970's advance stopped after one -> PB806-scan-continues
  M-5-ready-bit-ignored          1967's `0x1364 & 8` dropped           -> PB806-ready-gate
  M-6-tail-never-flies           the tail returns 0 unconditionally    -> PB806-tail-strike

"red as required" means rc != 0 AND the output carries the arm's own token. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb806_tail_air_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb806_tail_air_mutants", env_prefix="PB806")

NODE = "pb806_tail_air.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

TAIL_GATE = """  if (spent < budget && !airFired) {
    tailAirAsked = 1;"""

MUTANTS = [
    # 1241: `!bVar2` is the latch, so a pass whose loop already flew does not fly twice.
    (
        "M-1-tail-air-ignores-latch", BOT,
        TAIL_GATE,
        """  if (spent < budget) { // MUTANT M-1
    tailAirAsked = 1;""",
        "PB806-tail-skip-flown",
    ),
    # 1240: `local_c < 3` is the same counter the loop spent; without it the tail acts after the cap.
    (
        "M-2-tail-air-ignores-budget", BOT,
        TAIL_GATE,
        """  if (!airFired) { // MUTANT M-2
    tailAirAsked = 1;""",
        "PB806-tail-skip-spent",
    ),
    # 1968: the mode argument is 2, so the second admission draw admits a 1. Mode 1 refuses it. The
    # constants arm reads the same number and fires first; PB806-tail-strike is the behavioural arm
    # behind it (mode 1 leaves the tail declining on a board built to strike).
    (
        "M-3-tail-mode-one", BOT,
        "export const AIR_TAIL_MODE = 2;           // 1968: FUN_107e_22ee(local_6, 2)",
        "export const AIR_TAIL_MODE = 1;           // MUTANT M-3",
        "PB806-constants",
    ),
    # 1969-1970: a declined slot does not end the scan - `local_6 = local_6 + 1` walks on.
    (
        "M-4-scan-stops-at-first-slot", BOT,
        "    slots += 1;",
        "    slots += 1;\n    if (slots > 1) return 0; // MUTANT M-4",
        "PB806-scan-continues",
    ),
    # 1967: `0x1364 & 0xc8` needs bit 3 - an aircraft still charging is not in the table's scan.
    (
        "M-5-ready-bit-ignored", BOT,
        """    // 1967: `0x1364 & 0xc8` needs bit 3 set - an aircraft still charging its last flight is not in
    // the scan at all.
    if (inactiveRounds(piece, round) > 0) continue;""",
        "    if (false) continue; // MUTANT M-5",
        "PB806-ready-gate",
    ),
    # The arm itself: 1ede returns 1 only when 22ee answered 0xff.
    (
        "M-6-tail-never-flies", BOT,
        "export function airTailDispatch(match, side, events = []) {",
        "export function airTailDispatch(match, side, events = []) {\n  if (true) return 0; // MUTANT M-6",
        "PB806-tail-strike",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT)

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        edits = old if isinstance(old, list) else [(old, new)]
        for o, n in edits:
            if text.count(o) != 1:
                print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(o), rel))
                return 1
            text = text.replace(o, n)
        target.write_bytes(text.encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + str(LOG))
    print("\nPB806_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
