#!/usr/bin/env python3
"""PB-716 mutant battery - dropping the per-round flush must RED the crash arm, by name.

Subject: web/test/nodes/pb716_crash_reload.mjs, driven through web/test/run-one-node.mjs with the
NODE argv shape the runner takes (`<repo-root> <node-file>`). No HTTP.

Rows:
  clean            the untouched tree: green, ONE_CTX_OK
  M-1-drop-flush   rooms.flushRooms() keeps its signature and its return shape but writes nothing
                   (the dirty set is emptied before the slice is taken). Every completed round then
                   reports `written 0`, and the row must fail on that sentence - which is exactly
                   the property AC(2) grades (a round that completed is a round that reached disk).

Usage:  python3 web/test/mutants/pb716_flush_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; the mutant is restored byte-for-byte.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb716_flush_mutants", env_prefix="PB716")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb716_crash_reload.mjs"
RUNNER = "web/test/run-one-node.mjs"
ROOMS = "web/server/rooms.mjs"

FLUSH_ANCHOR = "  const dirty = list.filter((room) => room && room.dirty);\n"
FLUSH_DROPPED = "  const dirty = []; // MUTANT M-1: the flush writes nothing\n"

MUTANTS = [
    ("M-1-drop-flush", FLUSH_ANCHOR, FLUSH_DROPPED, "empty flush"),
]


def run(argv):
    proc = subprocess.run(
        argv, cwd=str(ROOT_DIR), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    argv = ["node", RUNNER, str(ROOT_DIR), NODE_FILE]
    rows = []

    rc, out = run(argv)
    ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not ok:
        print("the clean tree is already red - the mutant proves nothing")

    for label, old, new, marker in MUTANTS:
        target = ROOT_DIR / ROOMS
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), ROOMS))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run(argv)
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
        rows.append((label, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-24s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB716_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
