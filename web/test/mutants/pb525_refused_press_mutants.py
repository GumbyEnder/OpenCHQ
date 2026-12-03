#!/usr/bin/env python3
"""PB-525 mutant battery - a refused Begin Hostilities press must red on the sentence, not the clock.

Subject: pb172_mission_replay, pb205_save_slots, pb235_pre_game_aid and pb305_film_to_game. These four
press the war open across the wire, so they cannot be driven by run-one-node (that runner has no server
behind it by design). The battery therefore runs the SUITE twice - clean, then with one mutant - and
grades the four node lines out of the run that produced them.

Rows:
  clean        the untouched tree: all four nodes print `node test ok` and the suite is WEB_OK
  M-1/pb172,
  M-1/pb205,
  M-1/pb235,
  M-1/pb305    the peace window never runs out, so the server refuses every press with its own
               sentence. Each node must FAIL naming that sentence ("The mandatory peace has not
               elapsed"), and none of the four may fail with the wait's own "missing" (a timeout),
               which is exactly what the card forbids.

PB-172's rider (PM 12671 s4): that node used to wait for ANY room frame after the press, so the stale
opening frame satisfied it and a refused press only surfaced later as an air-door refusal. It now waits
for a frame indexed after the press whose peace.active is false, or for the server's own refusal.

Usage:  python3 web/test/mutants/pb525_refused_press_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; the mutant is restored byte-for-byte.
A full suite run costs a few minutes on this host, so this battery is two of them, not six.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb525_refused_press_mutants", env_prefix="PB525PRESS")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODES = ["pb172_mission_replay", "pb205_save_slots", "pb235_pre_game_aid", "pb305_film_to_game"]
PEACE = "web/server/peace.mjs"

# The window never empties, so resumeWar takes its own refusal path and hands back its own sentence.
MUTANT_OLD = "  const left = unitsOf(match.peace.units);"
MUTANT_NEW = "  const left = Math.max(1, unitsOf(match.peace.units)); // MUTANT M-1: the window never runs out"

SENTENCE = "The mandatory peace has not elapsed"
DATA = os.environ.get("OPENCHQ_DATA", "/mnt/nas/projects/Command HQ/modern/extracted")


def run_suite():
    env = dict(os.environ)
    env["OPENCHQ_DATA"] = DATA
    proc = subprocess.run(
        ["node", "test/run.mjs"], cwd=str(ROOT_DIR / "web"), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1800,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_line(out, node):
    """The `node test failed:` line this node produced, or ''."""
    hit = re.search(r"^node test failed: %s: .*$" % re.escape(node), out, re.M)
    return hit.group(0) if hit else ""


def main():
    baseline = dirty_set()
    rows = []

    rc, clean = run_suite()
    missing = [n for n in NODES if ("node test ok: " + n) not in clean]
    if rc == 0 and not missing and "WEB_OK" in clean:
        rows.append(("clean", "PASS(%d nodes ok, WEB_OK)" % len(NODES), clean))
    else:
        rows.append(("clean", "FAIL(rc=%s, missing=%s)" % (rc, ",".join(missing) or "none"), clean))
        for row_name, verdict, body in rows:
            print("%-16s %s" % (row_name, verdict))
        print("\nPB525PRESS_MUTANTS FAIL - the clean suite is not green, no mutant is meaningful")
        return 1

    target = ROOT_DIR / PEACE
    original = target.read_bytes()
    before = hashlib.md5(original).hexdigest()
    text = original.decode("utf-8")
    if text.count(MUTANT_OLD) != 1:
        print("PB525PRESS_MUTANTS FAIL - the anchor occurs %d times" % text.count(MUTANT_OLD))
        return 1
    target.write_bytes(text.replace(MUTANT_OLD, MUTANT_NEW).encode("utf-8"))
    try:
        rc, dirty = run_suite()
    finally:
        target.write_bytes(original)
        restored = target.read_bytes() == original
        after = hashlib.md5(target.read_bytes()).hexdigest()
        drift = dirty_set() != baseline

    for node in NODES:
        line = failed_line(dirty, node)
        if not line:
            rows.append(("M-1/" + node, "FAIL(no failure line - the node stayed green)", dirty))
        elif SENTENCE not in line:
            rows.append(("M-1/" + node, "FAIL(red, but not on the sentence: " + line[:160] + ")", dirty))
        elif "missing" in line:
            rows.append(("M-1/" + node, "FAIL(red on the wait's clock, not the refusal)", dirty))
        else:
            rows.append(("M-1/" + node, "PASS(red on the sentence)", dirty))

    if not restored or before != after or drift:
        rows.append(("restore", "FAIL(the file was not restored / the dirty set moved)", ""))

    if LOG:
        import pathlib
        # A missing log directory must not eat a finished run: this battery is two full suites, and
        # the first version died at this line after 14 minutes of work.
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text(
            "=== clean suite\n" + clean + "\n\n=== M-1 suite\n" + dirty)
    for row_name, verdict, body in rows:
        print("%-16s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB525PRESS_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
