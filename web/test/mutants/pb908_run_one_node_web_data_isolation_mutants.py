#!/usr/bin/env python3
"""PB-908 mutant battery - run-one-node.mjs's pid-scoped OPENCHQ_WEB_DATA isolation.

The claim is narrow: every arm PB-908 pins has a defect in web/test/run-one-node.mjs's store
isolation that lets a door-level node write the real dev store (~/.local/share/openchq) or leak
its throwaway dir, and the pin notices. A mutant that stays green means the arm it targets does
not exist.

Verify-first (the card's AC1/AC3): the defect is measured, not assumed - on wt-pb908 at 86b8f61
before the fix, run 1 of pb903_endgame_resign_door_guards.mjs via run-one-node exited 0 and moved
the real store's rooms table 10 -> 13; run 2 died on its own leftover ("The match is already
over."). The battery grades web/test/run-one-node.mjs through the pin
web/test/nodes/pb908_run_one_node_web_data_isolation.mjs, run via _only.mjs so the graded node is
never the edited file.

  M-1  (p908-second-run-ok)        the OPENCHQ_WEB_DATA export drops out - run 2 of the
                                   persisting node dies on the leftover run 1 wrote to the
                                   real dev store
  M-2  (p908-throwaway-torn-down)  the teardown is neutered - the pid-scoped dir outlives the run
  M-3  (p908-caller-dir-respected) the export goes unconditional - a caller-set OPENCHQ_WEB_DATA
                                   is clobbered and its rows never land in the caller's dir

Three rows against the card's floor of two. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row records the md5 of the edited file before the edit and after the restore and
requires the restore to be byte-identical, and the tree must be clean at the end (AC3/AC4).

Store state: M-1's run legitimately writes pb903-vehicle rooms to the real dev store - that
write IS the pinned defect, and it is why every row first deletes rooms whose state carries a
"p903_ username, so each row starts from the same store state and M-1's red always lands on the
consecutive-run arm instead of an earlier leftover. Only pb903-vehicle rooms are ever deleted;
the battery never touches other rows.

Usage:  python3 pb908_run_one_node_web_data_isolation_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import os
import pathlib
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb908_run_one_node_web_data_isolation_mutants", env_prefix="PB908")
RES = WT / "web" / "test" / "run-one-node.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb908_run_one_node_web_data_isolation.mjs"
REAL_DB = os.path.expanduser("~/.local/share/openchq/openchq.sqlite")

# Each old string occurs exactly once in web/test/run-one-node.mjs at 86b8f61 + the PB-908 fix;
# keep them verbatim or the row dies with NOT FOUND (the PB-836 lesson).
EXPORT = "if (ownsWebData) process.env.OPENCHQ_WEB_DATA = webDataDir;"
TEARDOWN = "  if (ownsWebData) rmSync(webDataDir, { recursive: true, force: true });"

MUTANTS = [
    ("M-1-export-removed", RES, EXPORT,
     "// MUTANT M-1: the OPENCHQ_WEB_DATA export dropped - db.mjs falls back to the real dev store",
     "(p908-second-run-ok)",
     "(p908-second-run-ok) run 2 of pb903_endgame_resign_door_guards.mjs via run-one-node must exit 0 with ONE_CTX_OK - a persisting node must not die on its own leftover, got rc="),
    ("M-2-teardown-neutered", RES, TEARDOWN,
     '  if (ownsWebData && webDataDir === "/nonexistent-pb908-m2") rmSync(webDataDir, { recursive: true, force: true }); // MUTANT M-2: teardown neutered',
     "(p908-throwaway-torn-down)",
     "(p908-throwaway-torn-down) the runner must delete the pid-scoped OPENCHQ_WEB_DATA dir it owns when run 1 exits, leftover: "),
    ("M-3-export-unconditional", RES, EXPORT,
     "process.env.OPENCHQ_WEB_DATA = webDataDir; // MUTANT M-3: clobbers a caller-set OPENCHQ_WEB_DATA",
     "(p908-caller-dir-respected)",
     "(p908-caller-dir-respected) the runner must use the caller's OPENCHQ_WEB_DATA dir, not clobber it: "),
]


def md5(p):
    return hashlib.md5(pathlib.Path(p).read_bytes()).hexdigest()


def clean_p903_rooms():
    """Delete only the rooms the pb903 vehicle creates (state carries a \"p903_ username), so
    every row starts from the same store state. M-1's red must land on the consecutive-run arm,
    not on a stale leftover from an earlier row."""
    if not os.path.exists(REAL_DB):
        return "no-store"
    con = sqlite3.connect(REAL_DB)
    try:
        cur = con.execute("DELETE FROM rooms WHERE state LIKE ? ESCAPE '\\'", ('%"p903\\_%',))
        con.commit()
        return "deleted=%d" % cur.rowcount
    finally:
        con.close()


def run_pin():
    proc = subprocess.run(
        ["node", PIN, GRADED], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def tmp_dirs():
    base = pathlib.Path(tempfile.gettempdir())
    return {p.name for p in base.glob("openchq-one-node-*") if p.is_dir()}


def sweep_leaked(seen):
    """Remove throwaway dirs a mutant row leaked (M-2's neutered teardown leaves one per run).
    Only dirs that did not exist before the row are touched."""
    swept = sorted(tmp_dirs() - seen)
    for name in swept:
        shutil.rmtree(tempfile.gettempdir() + "/" + name, ignore_errors=True)
    return len(swept)


def main():
    refuse_self_mutation("pb908_run_one_node_web_data_isolation_mutants", GRADED, MUTANTS)
    rows = []
    cleaned = clean_p903_rooms()
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out,
                 "", "", "", "", cleaned))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing (%s)" % cleaned)
    for name, path, old, new, arm, label in MUTANTS:
        cleaned = clean_p903_rooms()
        seen = tmp_dirs()
        before = md5(path)
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, "", "", "", "", "", cleaned))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
            swept = sweep_leaked(seen)
            cleaned += " swept=%d" % swept
        after = md5(path)
        restored = "byte-identical" if before == after and path.read_bytes() == original else "DIFFERS"
        arms = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        arm_ok = bool(arms) and arms.group(1) == arm.strip("()")
        label_ok = label in out
        if rc == 0:
            verdict = "FAIL(green)"
        elif not arm_ok:
            verdict = "FAIL(red without the %s arm)" % arm
        elif not label_ok:
            verdict = "FAIL(red on the wrong label, expected %r)" % label
        else:
            verdict = "PASS(red %s: %s)" % (arm, label)
        rows.append((name, verdict, rc, out, before, after, restored, label, cleaned))

    proc = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                          stdout=subprocess.PIPE, text=True)
    tree_clean = "CLEAN" if proc.stdout.strip() == "" else "DIRTY: " + proc.stdout.strip()[:200]

    print("%-64s %-9s %-4s %-16s %-16s %-14s %s" % ("row", "verdict", "rc", "md5 before", "md5 after", "restore", "store"))
    for name, verdict, rc, out, before, after, restored, label, cleaned in rows:
        print("%-64s %-9s %-4s %-16s %-16s %-14s %s" % (
            name, verdict.split("(")[0].strip() or verdict[:9], rc, before[:16] or "-",
            after[:16] or "-", restored or "-", cleaned))
    print()
    for name, verdict, rc, out, before, after, restored, label, cleaned in rows:
        print("=== %s rc=%s\n%s" % (name, rc, out))
    print("\ntree: %s" % tree_clean)
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    if tree_clean != "CLEAN":
        bad.append(("tree", tree_clean, None, "", "", "", "", "", ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())