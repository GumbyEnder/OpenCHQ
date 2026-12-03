#!/usr/bin/env python3
"""PB-530 mutant battery - the pin on combat.deviations (D-032 head-on sentence).

Subject: web/test/nodes/measured_combat.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

The clean row runs the node on the untouched tree: green, ONE_CTX_OK. Each mutant removes the
deviation one way and the declared red is the pin's own message.

Rows:
  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-key-gone          config.combat.deviations is deleted                 -> the pin's message
                        (the combatKeys() loop leaves a missing key; only the direct read reds)
  M-2-value-empty       deviations.value = [] with source intact            -> the pin's message
                        (source still carries "UNVERIFIED", so an entry-wide match stays green)

Usage:  python3 web/test/mutants/pb530_deviation_pin_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import json
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb530_deviation_pin_mutants", env_prefix="PB530PIN")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "measured_combat.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
EXPECT = "config.combat.deviations no longer records the UNVERIFIED head-on outcome"


def drop_key(doc):
    combat = doc.get("combat") or {}
    if "deviations" not in combat:
        raise SystemExit("the clean tree has no combat.deviations to delete")
    del combat["deviations"]


def empty_value(doc):
    dev = (doc.get("combat") or {}).get("deviations")
    if not isinstance(dev, dict) or not isinstance(dev.get("value"), list):
        raise SystemExit("the clean tree's combat.deviations has no value[] to empty")
    dev["value"] = []


MUTANTS = [
    ("M-1-key-gone", drop_key),
    ("M-2-value-empty", empty_value),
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
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, rc, out))
    if not clean_ok:
        for name, verdict, code, body in rows:
            print("%-42s %s" % (name, verdict))
        print("\nPB530PIN_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    target = ROOT_DIR / CONFIG
    for name, mutate in MUTANTS:
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        doc = json.loads(original.decode("utf-8"))
        mutate(doc)
        target.write_bytes((json.dumps(doc, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        named = EXPECT in out
        if rc != 0 and named and restored and before == after and not drift:
            verdict = "PASS(red, the pin's message)"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("red without the pin's message")
            if not restored or before != after:
                reasons.append("the config was not restored")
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
    print("\nPB530PIN_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
