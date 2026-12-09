#!/usr/bin/env python3
"""PB-676 mutant battery - one mutation per ruling, each must red the named token.

Subject: web/test/nodes/pb676_attrition.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                 untouched tree: green, ONE_CTX_OK
  M-1-no-floor          the 20% floor is dropped from the 0x80-CLEAR rows (PB-676 AC c, ruling B)
                                                                   -> PB676-floor
  M-2-oilfield-rate     the oilfield stand-in key is put back in config (ruling A)
                                                                   -> PB676-oilfield
  M-3-site-floor        the floor is applied to every row, 0xF4 sites included (the pre-fix port)
                                                                   -> PB676-site-floor

Usage:  python3 web/test/mutants/pb676_attrition_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb676_attrition_mutants", env_prefix="PB676")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb676_attrition.mjs"
RUNNER = "web/test/run-one-node.mjs"
MOVES = "web/server/move.mjs"
CONFIG = "config/game.json"

FLOOR_HEAD = ("    const floored = name !== \"wasteland\" && (tableByte & 0x80) === 0;\n")
FLOOR_NONE = "    const floored = false; // MUTANT M-1: no 20% floor at all\n"
FLOOR_ALL = "    const floored = name !== \"wasteland\"; // MUTANT M-3: the pre-fix floor on every row\n"

RATES_HEAD = "\"dock\": 0.5, \"docks\": 0.5 },"
RATES_OIL = "\"dock\": 0.5, \"docks\": 0.5, \"oilfield\": 0.5 },"

MUTANTS = [
    ("M-1-no-floor", MOVES, FLOOR_HEAD, FLOOR_NONE, "PB676-floor"),
    ("M-2-oilfield-rate", CONFIG, RATES_HEAD, RATES_OIL, "PB676-oilfield"),
    ("M-3-site-floor", MOVES, FLOOR_HEAD, FLOOR_ALL, "PB676-site-floor"),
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
    print("\nPB676_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
