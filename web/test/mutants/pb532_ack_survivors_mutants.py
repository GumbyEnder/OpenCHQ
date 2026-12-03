#!/usr/bin/env python3
"""PB-532 mutant battery - the audited ack-note exemption list.

Subject: web/test/nodes/pb532_ack_survivors.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (one per entry in `ACK_NOTE_KEEPS`, plus one for the named-set wiring):
  clean                the untouched tree: green, ONE_CTX_OK
  M-1-no-transfer      "transfer" removed from the set            -> red (a)
  M-2-no-paradrop      "paradrop" removed from the set            -> red (b)
  M-3-no-cap           "cap_while_inactive" removed from the set  -> red (c)
  M-4-inline-copy      the loop goes back to an inline transfer test -> red (e)
                       (the named set stops being the single source the loop reads)

Usage:  python3 web/test/mutants/pb532_ack_survivors_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb532_ack_survivors_mutants", env_prefix="PB532ACK")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb532_ack_survivors.mjs"
RUNNER = "web/test/run-one-node.mjs"
APP = "web/public/app.js"

FULL_SET = 'const ACK_NOTE_KEEPS = new Set(["transfer", "paradrop", "cap_while_inactive"]);'
GUARD_OLD = "const keepNote = ACK_NOTE_KEEPS.has(String(event.type));\n        if (event.note && (!ownMission || keepNote)) say(String(event.note));"
GUARD_INLINE = 'if (event.note && (!ownMission || event.type === "transfer")) say(String(event.note));'

MUTANTS = [
    (
        "M-1-no-transfer", APP,
        FULL_SET,
        'const ACK_NOTE_KEEPS = new Set(["paradrop", "cap_while_inactive"]); // MUTANT M-1: transfer unkept',
        ["a"],
    ),
    (
        "M-2-no-paradrop", APP,
        FULL_SET,
        'const ACK_NOTE_KEEPS = new Set(["transfer", "cap_while_inactive"]); // MUTANT M-2: paradrop unkept',
        ["b"],
    ),
    (
        "M-3-no-cap", APP,
        FULL_SET,
        'const ACK_NOTE_KEEPS = new Set(["transfer", "paradrop"]); // MUTANT M-3: cap unkept',
        ["c"],
    ),
    (
        "M-4-inline-copy", APP,
        GUARD_OLD,
        GUARD_INLINE + " // MUTANT M-4: the set is no longer what the loop reads",
        ["e"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb532: \(([^)]+)\)", out)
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
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, out))
    if not clean_ok:
        for name, verdict, body in rows:
            print("%-20s %s" % (name, verdict))
        print("\nPB532ACK_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, arms_wanted in MUTANTS:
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
        rows.append((name, verdict, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s" % (row_name, body) for row_name, verdict, body in rows))
    for row_name, verdict, body in rows:
        print("%-20s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB532ACK_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
