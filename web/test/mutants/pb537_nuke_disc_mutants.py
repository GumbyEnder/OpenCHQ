#!/usr/bin/env python3
"""PB-537 R1a mutant battery - the nuke's kill zone must be the decoded disc, on one predicate.

Subject: web/test/nodes/pb537_nuke_disc.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP, no board server: the node builds the 1986 rooms itself.

Rows:
  clean                the untouched tree: green, ONE_CTX_OK
  M-1-corners-in       inDisc's strict `< 8` becomes `<= 8`        -> red on the corner arm
  M-2-pieces-square    blastHits' disc branch falls back to inSquare -> red on the killed set
  M-3-no-seam          inDisc stops wrapping X                     -> red on the seam arm

Usage:  python3 web/test/mutants/pb537_nuke_disc_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb537_nuke_disc_mutants", env_prefix="PB537DISC")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb537_nuke_disc.mjs"
RUNNER = "web/test/run-one-node.mjs"
BLAST = "web/server/blast.mjs"

STRICT_OLD = "  return dx * dx + dy * dy < Number(dist2);"
STRICT_NEW = "  return dx * dx + dy * dy <= Number(dist2); // MUTANT M-1: the d^2 = 8 corners are back"
CAUGHT_OLD = ("  const caught = (piece) => (shape === \"disc\"\n"
              "    ? inDisc(cell, piece, dist2)\n"
              "    : inSquare(cell, piece, radius));")
CAUGHT_NEW = ("  const caught = (piece) => (shape === \"disc\"\n"
              "    ? inSquare(cell, piece, discSpan(dist2)) // MUTANT M-2: pieces read the old square\n"
              "    : inSquare(cell, piece, radius));")
SEAM_OLD = "  const dx = wrapDx(ax, cx);\n  const dy = cy - ay;"
SEAM_NEW = "  const dx = cx - ax; // MUTANT M-3: the X seam stops wrapping\n  const dy = cy - ay;"

MUTANTS = [
    ("M-1-corners-in", BLAST, STRICT_OLD, STRICT_NEW,
     "the disc admits the (2,2) corner"),
    ("M-2-pieces-square", BLAST, CAUGHT_OLD, CAUGHT_NEW,
     "the disc kills the pairs and spares every d^2 >= 8"),
    ("M-3-no-seam", BLAST, SEAM_OLD, SEAM_NEW,
     "x=318 is 2 cells across the seam and must be inside"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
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

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, out))
    if not clean_ok:
        for name, verdict, body in rows:
            print("%-18s %s" % (name, verdict))
        print("\nPB537DISC_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, expect in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        if rc != 0 and expect in out and restored and before == after and not drift:
            verdict = "PASS(red: " + expect + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif expect not in out:
                reasons.append("red, but not on the card's arm")
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s" % (row_name, body) for row_name, verdict, body in rows))
    for row_name, verdict, body in rows:
        print("%-18s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB537DISC_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
