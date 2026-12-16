#!/usr/bin/env python3
"""PB-819 mutant battery - the post-30 army pass is a WITNESSED refusal, and the pin says so.

Subject: web/test/nodes/pb819_late_army.mjs, driven through web/test/run-one-node.mjs. No HTTP, no
lobby: the node deals real matches and grades the pass's own decision and the row it leaves.

Rows:
  clean                     untouched tree: green, ONE_CTX_OK
  M-1-silent                the refusal stops leaving a row, so a pass above round 30 is the silent
                            `return false` this card exists to replace.
                                                          -> PB819-late-arm
  M-2-open                  the post-30 gate is dropped, so the kind-0 fallback buys above round 30
                            where 3269/3372 put the force and tank arms back in play.
                                                          -> PB819-late-arm
  M-3-census-flip           the census swaps the two seats, so the `reader` reading no longer puts the
                            acting seat at 0xc3b6..b8 - the exact contradiction the row discloses.
                                                          -> PB819-late-census
  M-4-era-off               the era gate is dropped, so the concealed year's post-30 witness is filed
                            on 1942 and 1986, naming the wrong routine.
                                                          -> PB819-late-era

Usage:  python3 web/test/mutants/pb819_late_army_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import re
import subprocess
import pathlib

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb819_late_army_mutants", env_prefix="PB819")

NODE_FILE = "pb819_late_army.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

PUSH_ROW = "    sink.push(armyLateArmRow(match, side, round));"
PUSH_NONE = "    // MUTANT M-1: the refusal leaves no row"

LATE_GATE = "  if (round > 0x1e) {                                        // 3269 / 3372: the other arms are live"
LATE_OPEN = "  if (false) { // MUTANT M-2: the post-30 window is claimed as open"

CENSUS_READER = ("    reader: { c3b6: own.land, c3b7: own.hull, c3b8: own.air, c3b9: other.land,"
                 " c3ba: other.hull, c3bb: other.air },")
CENSUS_FLIP = ("    reader: { c3b6: other.land, c3b7: other.hull, c3b8: other.air, c3b9: own.land,"
               " c3ba: own.hull, c3bb: own.air }, // MUTANT M-3")

ERA_GATE = "  if (eraIndexOf(match) !== 4) return false;                 // concealed year only (0x19e == 4)"
ERA_OPEN = "  if (false) return false; // MUTANT M-4: the era gate is dropped"

MUTANTS = [
    ("M-1-silent", BOT, PUSH_ROW, PUSH_NONE, "PB819-late-arm"),
    ("M-2-open", BOT, LATE_GATE, LATE_OPEN, "PB819-late-arm"),
    ("M-3-census-flip", BOT, CENSUS_READER, CENSUS_FLIP, "PB819-late-census"),
    ("M-4-era-off", BOT, ERA_GATE, ERA_OPEN, "PB819-late-era"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE_FILE], cwd=str(WT),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    refuse_self_mutation("pb819_late_army_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%s)" % rc, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arm in MUTANTS:
        path = WT / rel
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d in %s)" % (text.count(old), rel), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        hit = re.search(r"ONE_CTX_FAIL [^:]+: ([A-Za-z0-9-]+)", out) or re.search(r"Error: ([A-Za-z0-9-]+)", out)
        saw = hit.group(1) if hit else "no arm tag"
        ok = rc != 0 and saw == arm
        rows.append((name, "PASS(red %s)" % arm if ok else "FAIL(%s)" % ("green" if rc == 0 else "red on %s" % saw), rc, out))

    after = dirty_set()
    restore_ok = after == baseline
    rows.append(("restore", "PASS(tree byte-identical)" if restore_ok else "FAIL(tree dirty: %s)" % after, 0, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join("=== %s rc=%s\n%s" % (name, rc, out) for name, _, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"ONE_CTX_FAIL .*|Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-28s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    red_ok = len([row for row in rows if row[1].startswith("PASS(red")])
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), red_ok, len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
