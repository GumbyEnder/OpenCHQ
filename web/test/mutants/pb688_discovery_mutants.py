#!/usr/bin/env python3
"""PB-688 mutant battery - each mutation must red the named token of the served discovery leg.

Subject: web/test/nodes/pb688_discovery_leg.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                  untouched tree: green, ONE_CTX_OK
  M-1-sight-off          the sweep's range test never matches, so no site is ever found
                                                                      -> PB688-line
  M-2-mark-off           the site's known bit no longer stops a second announcement
                                                                      -> PB688-once
  M-3-literal-off        the subtype-2 argument is drawn as a city, so the sentence is the wrong
                         literal for the site it names                          -> PB688-line

Usage:  python3 web/test/mutants/pb688_discovery_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb688_discovery_mutants", env_prefix="PB688")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb688_discovery_leg.mjs"
RUNNER = "web/test/run-one-node.mjs"
DISCOVERIES = "web/server/discoveries.mjs"

# PB-914 batch-6 re-anchor: PB-762 replaced the sweep's inline 8-cell Chebyshev box
# (Math.max(dx, dy) <= sightCells()) with the shared seat-view predicate insideSight()
# (the viewer's own class radius in dist2, rules.insideSight). The anchor follows the
# live withinSight body; the mutation still makes the sweep's range test never match.
SIGHT_HEAD = "  return insideSight(from, site);\n"
SIGHT_MUTANT = "  return false; // MUTANT M-1: the sweep finds nothing\n"

MARK_HEAD = "    if ((known & bit) !== 0) continue;\n"
MARK_MUTANT = "    if (false && (known & bit) !== 0) continue; // MUTANT M-2: no once-only mark\n"

ARGUMENT_HEAD = 'const ARGUMENT = [null, "a capital", "a capital", "a base", "a city", "an oilfield"];\n'
ARGUMENT_MUTANT = 'const ARGUMENT = [null, "a capital", "a city", "a base", "a city", "an oilfield"]; // MUTANT M-3: subtype 2 read as a city\n'

MUTANTS = [
    ("M-1-sight-off", DISCOVERIES, SIGHT_HEAD, SIGHT_MUTANT, "PB688-line"),
    ("M-2-mark-off", DISCOVERIES, MARK_HEAD, MARK_MUTANT, "PB688-once"),
    ("M-3-literal-off", DISCOVERIES, ARGUMENT_HEAD, ARGUMENT_MUTANT, "PB688-line"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1200,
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
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, marker in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB688_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    sys.exit(main())
