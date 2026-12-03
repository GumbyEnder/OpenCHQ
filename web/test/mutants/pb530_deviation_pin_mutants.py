#!/usr/bin/env python3
"""PB-530 mutant battery - the UNVERIFIED head-on deviation pin.

Subject: web/test/nodes/measured_combat.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

The pin reads config.combat.deviations DIRECTLY (not through combatKeys/combatValue) and matches on
value[] only, so both of the ways this entry can quietly stop recording the deviation red the node:

Rows:
  clean                the untouched tree: green, ONE_CTX_OK
  M-1-key-deleted      `deviations` is removed from config.combat          -> red on the pin message
                       (the hole the label loop leaves: a deleted key is not a failing key)
  M-2-value-emptied    deviations.value is [] with deviations.source intact -> red on the pin message
                       (a whole-entry match would stay green here, because source says UNVERIFIED)

Usage:  python3 web/test/mutants/pb530_deviation_pin_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; config/game.json is restored byte-for-byte.
"""
import hashlib
import json
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb530_deviation_pin_mutants", env_prefix="PB530DEV")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "measured_combat.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"

MESSAGE = "config.combat.deviations no longer records the UNVERIFIED head-on outcome"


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


def m1_key_deleted(config):
    del config["combat"]["deviations"]
    return config


def m2_value_emptied(config):
    config["combat"]["deviations"]["value"] = []
    return config


MUTANTS = [("M-1-key-deleted", m1_key_deleted), ("M-2-value-emptied", m2_value_emptied)]


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, out))
    if not clean_ok:
        for name, verdict, body in rows:
            print("%-22s %s" % (name, verdict))
        print("\nPB530DEV_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    target = ROOT_DIR / CONFIG
    original = target.read_bytes()
    before = hashlib.md5(original).hexdigest()
    pristine = json.loads(original.decode("utf-8"))

    for name, mutate in MUTANTS:
        mutated = mutate(json.loads(json.dumps(pristine)))
        target.write_text(json.dumps(mutated, indent=2) + "\n", encoding="utf-8")
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        named = MESSAGE in out
        if rc != 0 and named and restored and before == after and not drift:
            verdict = "PASS(red on the pin message)"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            if not named:
                reasons.append("the pin message did not appear")
            if not restored or before != after:
                reasons.append("config/game.json was not restored")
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
        print("%-22s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB530DEV_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
