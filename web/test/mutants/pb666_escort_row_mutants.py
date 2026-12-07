#!/usr/bin/env python3
"""PB-666 mutant battery - the Escort row must not be gated on the era's late-war kit.

Subject: web/test/nodes/pb666_escort_row.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP, no browser.

Rows:

  clean                 the untouched tree: green, ONE_CTX_OK
  M-666-kit-early-return restores toolRow's `if (!wanted.length) return null;` - the exact shape of
                        the 1942/1918 dead end this card removes -> arm a reds
                        ("the 1918 room painted no tools row at all")
  M-666b-land-can-escort drops the `selected.domain === "sea"` gate -> arm d reds
                        ("a land piece selected painted 1 Escort button(s)")

Every mutant is applied to one file, run, and restored byte-identically; the worktree's dirty set
must not move.

Usage:  python3 web/test/mutants/pb666_escort_row_mutants.py [--worktree PATH] [--log PATH]
"""
import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[3]
NODE_FILE = "pb666_escort_row.mjs"
RUNNER = "web/test/run-one-node.mjs"
APP = "web/public/app.js"

GATE = "  if (!wanted.length && !escortOnly) return null;\n"
GATE_MUT = ("  // MUTANT M-666 (PB-666): the kit early-return is restored - 1918/1942 have no row\n"
            "  if (!wanted.length) return null;\n")

SEA = "    if (unscreened.length && selected.domain === \"sea\" && selected.transport !== true) {\n"
SEA_MUT = ("    // MUTANT M-666b (PB-666): any own piece can take the escort station\n"
           "    if (unscreened.length && selected.transport !== true) {\n")

MUTANTS = [
    ("M-666-kit-early-return", APP, GATE, GATE_MUT, "painted no tools row at all"),
    ("M-666b-land-can-escort", APP, SEA, SEA_MUT, "a land piece selected painted 1 Escort button"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env={**os.environ, "OPENCHQ_DEBUG": ""},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    global ROOT_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", default=str(ROOT_DIR))
    ap.add_argument("--log", default="")
    args = ap.parse_args()
    ROOT_DIR = Path(args.worktree).resolve()
    if not (ROOT_DIR / "web").is_dir():
        print("not a worktree: " + str(ROOT_DIR))
        sys.exit(64)

    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, want in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(ANCHOR: %d matches)" % text.count(old), None, ""))
            continue
        try:
            target.write_text(text.replace(old, new, 1), encoding="utf-8")
            rc, out = run_node()
            restored = target.read_bytes() == original
            if not restored:
                target.write_bytes(original)
            red = rc != 0 and want in out
            rows.append((name, ("PASS(red: %s)" % want) if red else "FAIL(%s)" % ("green" if rc == 0 else "red, wrong text"), rc, out))
        finally:
            target.write_bytes(original)

    moved = dirty_set() != baseline
    print("worktree=%s HEAD=%s" % (ROOT_DIR, subprocess.run(["git", "rev-parse", "HEAD"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE, text=True).stdout.strip()))
    for name, verdict, rc, out in rows:
        print("%-34s %s" % (name, verdict))
    if moved:
        print("DIRTY SET MOVED - a mutant was not restored")
    if args.log:
        Path(args.log).parent.mkdir(parents=True, exist_ok=True)
        with open(args.log, "w", encoding="utf-8") as handle:
            for name, verdict, rc, out in rows:
                handle.write("%s %s rc=%s\n%s\n" % (name, verdict, rc, out))
    ok = len(rows) == len(MUTANTS) + 1 and all("PASS" in r[1] for r in rows) and not moved
    print("\nPB666_MUTANTS %s - %d/%d rows as required" % ("OK" if ok else "FAIL", sum(1 for r in rows if r[1].startswith("PASS")), len(MUTANTS) + 1))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
