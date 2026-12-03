#!/usr/bin/env python3
"""PB-535 mutant battery - the oil chip must flash exactly when In < Out and the reserve can fall.

Subject: web/test/nodes/pb535_oil_flash_1986.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP, no board server: the node builds the 1986 rooms itself.

Rows:
  clean              the untouched tree: green, ONE_CTX_OK
  M-1-never-flashes  app.js draws no oilshort class                  -> red on the chip arm
  M-2-always-flashes the server's `<` becomes `<=` (in == out warns) -> red on the level-flow arm
  M-3-no-red         the oilshort rule loses its warning red         -> red on the red arm

Usage:  python3 web/test/mutants/pb535_oil_flash_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb535_oil_flash_mutants", env_prefix="PB535OIL")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb535_oil_flash_1986.mjs"
RUNNER = "web/test/run-one-node.mjs"
APP = "web/public/app.js"
CSS = "web/public/app.css"
RES = "web/server/resources.mjs"

TOGGLE_OLD = 'el.classList.toggle("oilshort", Boolean(budget && budget.short === true));'
GLYPH = 'el.classList.toggle("oilshort", false); // MUTANT M-1: the chip never flashes'
FLOW_OLD = "&& Number.isFinite(flow.in) && Number.isFinite(flow.out) && flow.in < flow.out;"
FLOW_NEW = "&& Number.isFinite(flow.in) && Number.isFinite(flow.out) && flow.in <= flow.out; // MUTANT M-2"
RED_OLD = ".pursechip.oilshort,\nbody.in-match .pursechip.oilshort {\n  color: #ff6b5e;"
RED_NEW = ".pursechip.oilshort,\nbody.in-match .pursechip.oilshort {\n  color: inherit; /* MUTANT M-3 */"

MUTANTS = [
    ("M-1-never-flashes", APP, TOGGLE_OLD, GLYPH,
     "app.js no longer toggles oilshort from the server's own short flag"),
    ("M-2-always-flashes", RES, FLOW_OLD, FLOW_NEW,
     "1986 at in == out is quiet, even with a reserve in hand"),
    ("M-3-no-red", CSS, RED_OLD, RED_NEW,
     "the oilshort chip lost its warning red"),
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
        print("\nPB535OIL_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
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
    print("\nPB535OIL_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
