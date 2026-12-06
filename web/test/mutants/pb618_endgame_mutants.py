#!/usr/bin/env python3
"""PB-618 mutant battery - one mutant on each side of the endgame pin.

Subject: web/test/nodes/pb618_endgame.mjs, driven through web/test/run-one-node.mjs with the
NODE argv shape the runner actually takes (`<repo-root> <node-file>`). No HTTP.

Rows (PM 13741: "a mutant on each side must go red"):
  clean              the untouched tree: green, ONE_CTX_OK
  M-1-file-predicate the port's file predicate stops requiring a nonzero byte
                     (`type <= 2` counts absent subtype-0 rows as capitals), so capitalRows no
                     longer equals the exe's `byte != 0 && (byte&7) < 3`            -> a
  M-2-draw-subtype   applyCapitalSubtypes writes subtype 2 for blue and 1 for red, so the drawn
                     sites no longer carry the exe's side+1                       -> b

Usage:  python3 web/test/mutants/pb618_endgame_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb618_endgame_mutants", env_prefix="PB618")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb618_endgame.mjs"
RUNNER = "web/test/run-one-node.mjs"
CAPITALS = "web/server/capitals.mjs"

FILE_PREDICATE = "  return type === 1 || type === 2;"
FILE_MUTANT = "  return type <= 2; // MUTANT M-1: subtype 0 counted as a capital"

DRAW_LINE = '    const type = row.drawnBy === "blue" ? 1 : row.drawnBy === "red" ? 2 : 0;'
DRAW_MUTANT = '    const type = row.drawnBy === "blue" ? 2 : row.drawnBy === "red" ? 1 : 0; // MUTANT M-2'

MUTANTS = [
    ("M-1-file-predicate", CAPITALS, FILE_PREDICATE, FILE_MUTANT, ["a"]),
    ("M-2-draw-subtype", CAPITALS, DRAW_LINE, DRAW_MUTANT, ["b"]),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+([a-z]):", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, rc, out))
    if not clean_ok:
        for name, verdict, code, body in rows:
            print("%-42s %s" % (name, verdict))
        print("\nPB618_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and before == after and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB618_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
