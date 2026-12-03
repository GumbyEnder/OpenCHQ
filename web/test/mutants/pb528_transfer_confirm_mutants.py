#!/usr/bin/env python3
"""PB-528 mutant battery - the transfer's own confirmation line.

Subject: web/test/nodes/pb528_transfer_confirm.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (one per claim the line makes):
  clean                the untouched tree: green, ONE_CTX_OK
  M-1-no-berth         the note falls back to "the base you pick" again  -> red (a)
                       (a line that names no destination)
  M-2-cost-not-result  the note quotes the config cost instead of the wait the order produced -> red (b)
                       (the stacked case: 13 left but the sentence says 8)
  M-3-suppressed       app.js drops the transfer exemption from PB-324's suppression    -> red (d)
                       (the page goes back to leaving the previous message in the bar)

Usage:  python3 web/test/mutants/pb528_transfer_confirm_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb528_transfer_confirm_mutants", env_prefix="PB528CONF")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb528_transfer_confirm.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"
APP = "web/public/app.js"

MUTANTS = [
    (
        "M-1-no-berth", AIR,
        'const berth = siteOk && where ? where : "a carrier";',
        'const berth = "the base you pick"; // MUTANT M-1: the line names no destination',
        ["a"],
    ),
    (
        "M-2-cost-not-result", AIR,
        "note: transferNote(berth, inactiveRounds(plane, now), Boolean(rider)),",
        "note: transferNote(berth, cost, Boolean(rider)), // MUTANT M-2: the config cost, not the result",
        ["b"],
    ),
    (
        "M-3-suppressed", APP,
        'if (event.note && (!ownMission || event.type === "transfer")) say(String(event.note));',
        'if (event.note && !ownMission) say(String(event.note)); // MUTANT M-3: PB-324 suppresses a transfer again',
        ["d"],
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb528: \(([^)]+)\)", out)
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
        print("\nPB528CONF_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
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
    print("\nPB528CONF_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
