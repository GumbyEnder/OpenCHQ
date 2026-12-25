#!/usr/bin/env python3
"""PB-969 mutant battery - one mutant per limb of the concentration-aim contract, seven arms,
seven defects (web/test/nodes/pb969_concentration_aim_guard.mjs grades the contract; this battery
proves every limb is load-bearing):

  M-1-support-inverted   the support weight is inverted: the army converges on the STRONGEST point
  M-2-weight-dropped     the *1000 weight is gone: distance outranks support
  M-3-distance-raw       the aim distance stops wrapping at the seam: raw |dx| ranks x=319 at 318
  M-4-tie-last-minimum   a later equal cost re-aims: <= instead of <
  M-5-empty-army-div     the empty-roster guard is gone: 0/0 = NaN, the aim falls to the capital
  M-6-distance-ignored   the distance term is gone: equal-support enemies tie at scan order
  M-7-friend-radius-raw  the friend radius stops wrapping: a seam-adjacent friend reads as absent

Usage:  python3 pb969_concentration_aim_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and the bot.mjs
md5 is printed per row (pre=restored) before the comparison, so the restore is measured, not
assumed. The pin runs against a throwaway OPENCHQ_WEB_DATA so the real account database is never
opened. Control (M0-clean-tree) must be green first: a red clean tree proves nothing.

M-8 (PROBED, NOT A ROW - PB-967 note (a) shape): dropping the no-enemy early return
`if (enemies.length === 0) return capital;` is a NO-OP. With no enemies the loop body never runs,
best stays null, and the trailing `return best ? ... : capital` hands back the same capital - the
early return is defense-in-depth, unreachable as a bug. Measured on this tree: all seven arms stay
green under the mutation (probe stdout kept beside this battery's log). It is recorded here so the
next reader does not read the early return as a graded limb.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb969_concentration_aim_mutants", env_prefix="PB969")
BOT = WT / "web/server/bot.mjs"
REL = "web/server/bot.mjs"
PIN = "web/test/nodes/_only.mjs"
NODE = "pb969_concentration_aim_guard.mjs"

COST_LINE = "const cost = friends(enemy) * 1000 + (mine.length ? sum / mine.length : 0);"

# (name, rel, old, new, the arm text the red must carry) - flat shape, pb904 convention,
# so the pb883 sweep counts every mutant's (rel, old) against the live file.
MUTANTS = [
    ("M-1-support-inverted", REL, COST_LINE,
     "const cost = -friends(enemy) * 1000 + (mine.length ? sum / mine.length : 0); // MUTANT M-1: support is REWARDED, the army converges on the strongest point",
     "p969-support-dominates"),
    ("M-2-weight-dropped", REL, COST_LINE,
     "const cost = friends(enemy) + (mine.length ? sum / mine.length : 0); // MUTANT M-2: the *1000 weight is gone, distance outranks support",
     "p969-support-dominates"),
    ("M-3-distance-raw", REL,
     "sum += Math.max(Math.abs(wrapDelta(piece.x, enemy.x)), Math.abs(Number(piece.y) - Number(enemy.y)));",
     "sum += Math.max(Math.abs(piece.x - enemy.x), Math.abs(Number(piece.y) - Number(enemy.y))); // MUTANT M-3: raw |dx|, the seam stops wrapping",
     "p969-wrap-seam"),
    ("M-4-tie-last-minimum", REL, "if (cost < bestCost) {",
     "if (cost <= bestCost) { // MUTANT M-4: a later equal cost re-aims the army",
     "p969-tie-first-minimum"),
    ("M-5-empty-army-div", REL, "(mine.length ? sum / mine.length : 0)",
     "(sum / mine.length) // MUTANT M-5: the empty-roster guard is gone, 0/0 = NaN",
     "p969-empty-army"),
    ("M-6-distance-ignored", REL, COST_LINE,
     "const cost = friends(enemy) * 1000; // MUTANT M-6: the distance term is gone, equal-support enemies tie at scan order",
     "p969-centroid-mean"),
    ("M-7-friend-radius-raw", REL,
     "Math.max(Math.abs(wrapDelta(other.x, cell.x)), Math.abs(Number(other.y) - Number(cell.y))) <= 1).length",
     "Math.max(Math.abs(other.x - cell.x), Math.abs(Number(other.y) - Number(cell.y))) <= 1).length // MUTANT M-7: raw |dx| in the friend radius",
     "p969-friend-radius-wrap"),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb969-mut-")
    proc = subprocess.run(
        ["node", PIN, NODE], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    pre = md5(BOT)
    print("bot.mjs md5 pre=%s" % pre)
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, rel, old, new, arm in MUTANTS:
        assert rel == "web/server/bot.mjs" and pathlib.Path(str(WT / rel)) == BOT
        original = BOT.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        BOT.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            BOT.write_bytes(original)
        post = md5(BOT)
        print("%s bot.mjs md5 pre=%s restored=%s" % (name, pre, post))
        hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        found = bool(hit) and hit.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = LOG
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-22s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())