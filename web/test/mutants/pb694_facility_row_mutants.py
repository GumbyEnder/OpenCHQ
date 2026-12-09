#!/usr/bin/env python3
"""PB-694 mutant battery - four mutations, each must red its named token.

Subject: web/test/nodes/pb694_facility_row.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                    untouched tree: green, ONE_CTX_OK
  M-1-fold-off             the port's facility id stops folding onto the exe's code 7, so the
                           site cell falls outside the six-row dig-in set
                                                                  -> PB694-dig-in
  M-2-pin-raw              the militia pin indexes DS:0x1996 by the raw port id, which is off the
                           15-byte table on a facility cell (null instead of 0xE0)
                                                                  -> PB694-pin-row
  M-3-city-dig             the dig-in set grows a `city` entry, so a city cell stops refusing the
                           order and the tick
                                                                  -> PB694-city-refused
  M-4-cover-facility       the defence set grows a `facility` entry, covering a cell the exe's
                           code-7 row leaves unprotected (7043/7048/7056)
                                                                  -> PB694-cover-row

Usage:  python3 web/test/mutants/pb694_facility_row_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb694_facility_row_mutants", env_prefix="PB694")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb694_facility_row.mjs"
RUNNER = "web/test/run-one-node.mjs"
RULES = "web/server/rules.mjs"
COMBAT = "web/server/combat.mjs"
CONFIG = "config/game.json"

FOLD_HEAD = '  return id === TERRAIN.indexOf("facility") ? TERRAIN.indexOf("oilfield") : id;\n'
FOLD_OFF = '  // MUTANT M-1: the port id is the row id\n  return id;\n'

PIN_HEAD = "  const id = Number(terrainRowId(terrainId));\n"
PIN_RAW = "  const id = Number(terrainId);\n"

GATE_HEAD = '        "jungle"\n      ],\n      "tag": "disassembly",\n'
GATE_CITY = '        "jungle",\n        "city"\n      ],\n      "tag": "disassembly",\n'

COVER_HEAD = '        "cityLike": [\n          "capital",\n'
COVER_FACILITY = '        "cityLike": [\n          "facility",\n          "capital",\n'

MUTANTS = [
    ("M-1-fold-off", RULES, FOLD_HEAD, FOLD_OFF, "PB694-dig-in"),
    ("M-2-pin-raw", COMBAT, PIN_HEAD, PIN_RAW, "PB694-pin-row"),
    ("M-3-city-dig", CONFIG, GATE_HEAD, GATE_CITY, "PB694-city-refused"),
    ("M-4-cover-facility", CONFIG, COVER_HEAD, COVER_FACILITY, "PB694-cover-row"),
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
    print("\nPB694_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
