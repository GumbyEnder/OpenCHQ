#!/usr/bin/env python3
"""PB-870 mutant battery - naval bombardment and the coastal fire guard.

pb870_naval_bombardment.mjs grades the hull-vs-land reach columns, the shore's one-space return
window, the resolve-layer bombardment values, the d2 > 2 cap gate and the strength-cap floor. This
battery takes each away and requires the arm that owns it to go red.

  M-1-sub-bombards            config: the sub's land column goes 0 -> 5 AND damage row 7 col 1 goes
                              0 -> 12, so a sub beside a shore target fires
                              -> "B3 the submarine bombarded"
  M-2-cap-removed             combat.mjs: the `amount = min(amount, max(0, cap))` floor line is gone,
                              so the ladder runs under the cap
                              -> "B5 a shore target dropped below the floor"
  M-3-refusal-removed         combat.mjs: PB-347's non-positive shore refusal is gone, so the cap-0
                              shot lands as a 0-damage event instead of no shot
                              -> "B5 a shot landed on a target at the floor"
  M-4-coastal-fire-zeroed     config: infantry -> cruiser (row 1 col 8) goes 35 -> 0, so the adjacent
                              shore never fires back
                              -> "B4 the shore did not fire back"

M-1 is the only two-edit mutant: the sub's silence sits behind BOTH tables (range 0 and damage 0),
so removing one alone leaves the other refusing the shot. M-2's ladder arm and M-3's refusal arm are
the same rounds read two ways: one reds the amount, the other reds the shot count.

Every mutant's restore is proven by md5: the touched file's digest before the edit and after the
restore must match, and the worktree must come back clean.

Usage:  python3 web/test/mutants/pb870_shore_fire_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb870_shore_fire_mutants", env_prefix="PB870")

COMBAT_MJS = WT / "web/server/combat.mjs"
CONFIG_JSON = WT / "config/game.json"


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


# config/game.json, measured.damageMatrix + rangeMatrix anchors (each unique in the file).
SUB_DAMAGE_OLD = '"7": [5, 0, 0, 0, 0, 100, 100, 25, 34]'
SUB_DAMAGE_NEW = '"7": [5, 12, 0, 0, 0, 100, 100, 25, 34]'
SUB_RANGE_OLD = "[0, 5, 5, 5, 5, 17]"
SUB_RANGE_NEW = "[5, 5, 5, 5, 5, 17]"
SHORE_FIRE_OLD = '"1": [0, 20, 17, 15, 0, 25, 25, 35, 35]'
SHORE_FIRE_NEW = '"1": [0, 20, 17, 15, 0, 25, 25, 35, 0]'

# web/server/combat.mjs anchors (each unique in the file).
CAP_LINE = "    amount = Math.min(amount, Math.max(0, cap));"
CAP_GONE = "    // MUTANT M-2: the floor line is gone"
REFUSAL_LINE = "      if (hit.shoreFire === true && !(Number(hit.amount) > 0)) continue;"
REFUSAL_GONE = "      // MUTANT M-3: the refusal is gone"

MUTANTS = [
    ("M-1-sub-bombards", [
        (CONFIG_JSON, SUB_RANGE_OLD, SUB_RANGE_NEW),
        (CONFIG_JSON, SUB_DAMAGE_OLD, SUB_DAMAGE_NEW),
    ], "the submarine bombarded"),
    ("M-2-cap-removed", [
        (COMBAT_MJS, CAP_LINE, CAP_GONE),
    ], "dropped below the floor"),
    ("M-3-refusal-removed", [
        (COMBAT_MJS, REFUSAL_LINE, REFUSAL_GONE),
    ], "a shot landed on a target at the floor"),
    ("M-4-coastal-fire-zeroed", [
        (CONFIG_JSON, SHORE_FIRE_OLD, SHORE_FIRE_NEW),
    ], "the shore did not fire back"),
]

MARKERS = ("MUTANT M-2", "MUTANT M-3")

NODE = "pb870_naval_bombardment.mjs"


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    digests = {}  # path -> md5 before the whole battery
    for path in (COMBAT_MJS, CONFIG_JSON):
        digests[path] = md5(path)

    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")

    for name, edits, needle in MUTANTS:
        originals = {}
        texts = {}
        missing = None
        for path, old, new in edits:
            if path not in originals:
                originals[path] = path.read_bytes()
                texts[path] = originals[path].decode("utf-8")
            if texts[path].count(old) != 1:
                missing = (old, texts[path].count(old))
                break
            texts[path] = texts[path].replace(old, new)
        if missing:
            rows.append((name, "FAIL(NOT FOUND x%d: %s)" % (missing[1], missing[0][:40]), None, ""))
            continue
        for path in originals:
            path.write_bytes(texts[path].encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            for path, original in originals.items():
                path.write_bytes(original)
        restored = all(md5(path) == digests[path] for path in originals)
        ok = rc != 0 and needle in out and restored
        verdict = "PASS(red: %s; md5 restored)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else
            "restore not byte-identical" if not restored else
            "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for marker in MARKERS:
        if marker in COMBAT_MJS.read_text(encoding="utf-8", errors="replace"):
            rows.append(("M-markers-gone", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

    for path in (COMBAT_MJS, CONFIG_JSON):
        if md5(path) != digests[path]:
            rows.append(("M-final-md5", "FAIL(%s drifted: %s -> %s)" % (path.name, digests[path], md5(path)), None, ""))
    status = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                            stdout=subprocess.PIPE, text=True, timeout=30).stdout.strip()
    if status:
        rows.append(("M-clean-worktree", "FAIL(dirty: %s)" % status.splitlines()[0], None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    print("md5 combat.mjs %s" % digests[COMBAT_MJS])
    print("md5 game.json  %s" % digests[CONFIG_JSON])
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())