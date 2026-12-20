#!/usr/bin/env python3
"""PB-860 mutant battery - every seam the capital-win end and its lock stand on has a bite.

web/test/nodes/pb860_match_over_lock.mjs grades:
  (1)  the victory check: all-but-one capitals hold nothing, the last capital decides - blue and red;
  (2)  the match-over lock: orders/transfers/destinations/entrench/buy are refused with their exact
       sentences, the clock does not run, and the board, sites, purses and winner are unchanged;
  (3)  seat symmetry: both seats read over, the same winner and the same last capital.

Six mutants:
  M-1 victory-never-fires        the tick stops stamping over/winner        -> (1) red
  M-2 victory-on-all-but-one     mixed capital holders stop blocking        -> (1) red
  M-3 lock-drop-orders           planOrder's over guard removed             -> (2) red
  M-4 lock-drop-buy              buy's over guard removed                   -> (2) red
  M-5 lock-drop-tick-freeze      the tick's over/clock early returns gone   -> (2) red
  M-6 lock-drop-entrench         entrench's over guard removed              -> (2) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte, md5 before == md5 after, and the worktree is
clean at the end.

Usage:  python3 web/test/mutants/pb860_match_over_lock_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb860_match_over_lock_mutants", env_prefix="PB860")

NODE = "pb860_match_over_lock.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-victory-never-fires", "web/server/tick.mjs",
        '  const winner = capitalCaptures.length ? checkWin(match) : null;\n  if (winner) {',
        '  const winner = capitalCaptures.length ? checkWin(match) : null;\n  if (winner && false) {  // MUTANT M-1: no ending is ever stamped',
        "(1)",
    ),
    (
        "M-2-victory-on-all-but-one", "web/server/tick.mjs",
        "    else if (winner !== holder) return null;",
        "    // MUTANT M-2: a side holding SOME capitals already wins",
        "(1)",
    ),
    (
        "M-3-lock-drop-orders", "web/server/move.mjs",
        '  if (match.over) return { error: "This match is over." };\n  const piece = match.pieces.find((unit) => unit.id === pieceId);',
        '  // MUTANT M-3: the order gate is gone\n  const piece = match.pieces.find((unit) => unit.id === pieceId);',
        "(2)",
    ),
    (
        "M-4-lock-drop-buy", "web/server/economy.mjs",
        '  if (match.over) return { error: "The match is over." };\n\n  const unitKind = String(kind ?? "");',
        '  // MUTANT M-4: the buy gate is gone\n\n  const unitKind = String(kind ?? "");',
        "(2)",
    ),
    (
        "M-5-lock-drop-tick-freeze", "web/server/tick.mjs",
        '  if (match.over) return { match, events: [] };\n  if (match.clock !== "running") return { match, events: [] };',
        '  if (match.clock === "impossible-never") return { match, events: [] };  // MUTANT M-5: the frozen tick runs',
        "(2)",
    ),
    (
        "M-6-lock-drop-entrench", "web/server/move.mjs",
        '  if (match.over) return { error: "The match is over." };\n  const piece = match.pieces.find((unit) => unit && unit.id === String(pieceId));',
        '  // MUTANT M-6: the entrench gate is gone\n  const piece = match.pieces.find((unit) => unit && unit.id === String(pieceId));',
        "(2)",
    ),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    touched = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        touched.append((name, rel, before))
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        after = md5(target)
        if before != after:
            rows.append((name + "-restore", "FAIL(md5 %s != %s)" % (before, after), -1))
        found = arm in out
        verdict = "PASS(red %s, md5 %s restored)" % (arm, after[:8]) if (rc != 0 and found and before == after) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ", md5 " + before + " -> " + after + ")\n" + out)

    # The worktree must be clean: no mutant may leave a byte behind.
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)
    dirty = [line for line in proc.stdout.splitlines() if line.strip() and "pb860" not in line]
    rows.append(("worktree-clean", "PASS" if not dirty else "FAIL(" + "; ".join(dirty) + ")", 0 if not dirty else 1))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-64s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB860_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())